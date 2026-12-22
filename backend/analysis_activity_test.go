package backend

import (
	"context"
	"os"
	"path/filepath"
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
