package backend

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestAnalysisActivityBusyChecksAllSubsystems(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}
	now := time.Now()
	svc := newAnalysisService(app)
	svc.nowFn = func() time.Time { return now }
	svc.quietPeriod = 15 * time.Second

	if svc.busy() {
		t.Fatalf("expected idle initially")
	}

	// Upload active.
	app.uploads["u1"] = func() {}
	if !svc.busy() {
		t.Fatalf("expected busy during upload")
	}
	delete(app.uploads, "u1")

	// Editor job active.
	app.editJobs = map[string]*editJobEntry{"j1": {id: "j1"}}
	if !svc.busy() {
		t.Fatalf("expected busy during edit job")
	}
	delete(app.editJobs, "j1")

	// Lease active.
	app.editGuardLeases = map[string]*editPathLease{"p1": {writers: 1}}
	if !svc.busy() {
		t.Fatalf("expected busy during active lease")
	}
	delete(app.editGuardLeases, "p1")

	// Recent write within 15s quiet period.
	vid := filepath.Join(rootDir, "recording.mp4")
	_ = os.WriteFile(vid, []byte("abc"), 0o644)
	svc.observe(vid)
	if !svc.busy() {
		t.Fatalf("expected busy immediately after observe")
	}

	now = now.Add(14 * time.Second)
	if !svc.busy() {
		t.Fatalf("expected still busy at 14s")
	}

	now = now.Add(2 * time.Second)
	if svc.busy() {
		t.Fatalf("expected idle after 16s quiet period")
	}
	svc.stop()
}

func TestAnalysisActivityCancelsAndDefersWhenBusy(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}

	vid := filepath.Join(rootDir, "clip.mp4")
	_ = os.WriteFile(vid, []byte("clip-data"), 0o644)
	canon, _ := canonicalizePath(vid)
	info, _ := os.Stat(canon)
	rev := editSourceRevision(canon, info.Size(), info.ModTime().UnixNano())

	svc := newAnalysisService(app)
	svc.busyCheckInterval = 15 * time.Millisecond
	svc.settings = AnalysisSettings{Waveform: true}
	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		return 60_000, 1, nil
	}

	started := make(chan struct{})
	var canceled atomic.Bool
	svc.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
		close(started)
		<-ctx.Done()
		canceled.Store(true)
		return ctx.Err()
	}

	done := make(chan error, 1)
	go func() {
		done <- svc.runItem(context.Background(), analysisItem{
			Path:     canon,
			Revision: rev,
			Request:  analysisRequest{Waveform: true},
		}, nil)
	}()

	<-started
	// Trigger foreground activity via an active upload.
	app.uploadsMu.Lock()
	app.uploads["active"] = func() {}
	app.uploadsMu.Unlock()

	err := <-done
	if !canceled.Load() {
		t.Fatalf("expected background work context to be canceled")
	}
	if err != errAnalysisDeferred {
		t.Fatalf("expected errAnalysisDeferred, got %v", err)
	}
	svc.stop()
}

func TestAnalysisActivityObserveResetsFailureOnRevisionChange(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}

	vid := filepath.Join(rootDir, "retry.mp4")
	_ = os.WriteFile(vid, []byte("v1"), 0o644)
	canon, _ := canonicalizePath(vid)
	key := analysisCanonKey(canon)

	svc := newAnalysisService(app)
	svc.failures[key] = &analysisFailureState{
		revision:  "old-revision",
		attempts:  analysisMaxTransientRetries,
		nextRetry: time.Now().Add(time.Hour),
	}

	// Changing the file content produces a new revision, so observe clears the failure entry.
	_ = os.WriteFile(vid, []byte("v2-longer"), 0o644)
	svc.observe(vid)

	svc.mu.Lock()
	_, stillPresent := svc.failures[key]
	svc.mu.Unlock()
	if stillPresent {
		t.Fatalf("expected failure state to reset on revision change")
	}
	svc.stop()
}

func TestAnalysisPlaybackLeaseExpiryOverlapAndValidation(t *testing.T) {
	app := NewTestApp(t.TempDir())
	now := time.Now()
	svc := newAnalysisService(app)
	svc.nowFn = func() time.Time { return now }
	defer svc.stop()

	// Invalid / path-like / oversized IDs are ignored.
	for _, badID := range []string{
		"",
		"   ",
		"player with spaces",
		"C:\\videos\\clip.mp4",
		"/home/user/clip.mp4",
		strings.Repeat("a", 129),
	} {
		svc.playback(badID, true)
	}
	if svc.busy() {
		t.Fatalf("expected invalid playback ids to be ignored")
	}

	// Malformed event payloads are ignored.
	svc.handlePlaybackEvent()
	svc.handlePlaybackEvent("only-one")
	svc.handlePlaybackEvent(123, true)
	svc.handlePlaybackEvent("lp-bad", "true")
	svc.handlePlaybackEvent("lp-extra", true, "extra")
	if svc.busy() {
		t.Fatalf("expected malformed playback events to be ignored")
	}

	// Two overlapping players; late stop from p1 cannot clear p2.
	svc.handlePlaybackEvent("lp-1", true)
	if !svc.busy() {
		t.Fatalf("expected busy after player 1 starts")
	}
	now = now.Add(5 * time.Second)
	svc.handlePlaybackEvent("lp-2", true)
	svc.handlePlaybackEvent("lp-1", false)
	if !svc.busy() {
		t.Fatalf("expected busy while player 2 is still active")
	}

	// Player 2 expires lazily after 15 seconds.
	now = now.Add(14 * time.Second)
	if !svc.busy() {
		t.Fatalf("expected player 2 lease still active at 14s")
	}
	now = now.Add(1 * time.Second)
	if svc.busy() {
		t.Fatalf("expected player 2 lease expired at 15s")
	}

	// Bounded to 32 entries; expired slots are reclaimed.
	for i := 0; i < 40; i++ {
		svc.playback(fmt.Sprintf("lp-cap-%d", i), true)
	}
	svc.mu.Lock()
	count := len(svc.playbackLeases)
	svc.mu.Unlock()
	if count != 32 {
		t.Fatalf("expected playback leases capped at 32, got %d", count)
	}
	now = now.Add(16 * time.Second)
	svc.playback("lp-after-expire", true)
	svc.mu.Lock()
	count = len(svc.playbackLeases)
	svc.mu.Unlock()
	if count != 1 {
		t.Fatalf("expected expired leases pruned leaving 1 active, got %d", count)
	}

	// User pause state survives playback release.
	svc.mu.Lock()
	svc.settings.Paused = true
	svc.mu.Unlock()
	svc.playback("lp-after-expire", false)
	if svc.busy() {
		t.Fatalf("expected idle after releasing last playback lease")
	}
	svc.mu.Lock()
	paused := svc.settings.Paused
	svc.mu.Unlock()
	if !paused {
		t.Fatalf("expected user pause state to survive playback release")
	}
}

func TestAnalysisPlaybackNoRuntimeAndShutdownRelease(t *testing.T) {
	app := NewTestApp(t.TempDir())
	app.ctx = context.Background() // non-Wails context without "events"
	now := time.Now()
	svc := newAnalysisService(app)
	svc.nowFn = func() time.Time { return now }

	// start() must not panic or fatally exit without a live Wails events runtime.
	svc.start()

	var unsubCalled atomic.Bool
	svc.mu.Lock()
	svc.playbackUnsub = func() { unsubCalled.Store(true) }
	svc.mu.Unlock()

	svc.playback("lp-shutdown", true)
	if !svc.busy() {
		t.Fatalf("expected busy while active playback lease exists")
	}

	svc.stop()

	if !unsubCalled.Load() {
		t.Fatalf("expected playback event listener to unsubscribe during stop")
	}
	if svc.busy() {
		t.Fatalf("expected playback leases released during shutdown")
	}

	// Events after stop are ignored.
	svc.playback("lp-late", true)
	if svc.busy() {
		t.Fatalf("expected late playback event after stop to be ignored")
	}
}
