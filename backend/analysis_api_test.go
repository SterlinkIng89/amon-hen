package backend

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func setupAnalysisAPIFixture(t *testing.T) (*App, string, string) {
	t.Helper()
	cacheDir := t.TempDir()
	libDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{libDir}
	app.analysisService = newAnalysisService(app)
	app.analysis = app.analysisService.queue
	app.analysisService.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		return editPauseMinDurationMs * 2, 1, nil
	}
	app.analysisService.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
		progress(50)
		if err := writePauseCache(ctx, app.cacheDir, src, []PauseCandidate{}); err != nil {
			return err
		}
		progress(100)
		return nil
	}
	app.analysisService.quietPeriod = time.Millisecond
	app.analysisService.busyCheckInterval = 10 * time.Millisecond
	return app, cacheDir, libDir
}

func TestAnalysisAPI_UnknownActionAndDisabledState(t *testing.T) {
	app, _, _ := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	if err := app.ControlAnalysis("bogus"); err == nil {
		t.Fatal("expected unknown command to fail")
	}

	if err := app.SetAnalysisSettings(AnalysisSettings{Waveform: false, Pauses: false, Paused: false}); err != nil {
		t.Fatalf("SetAnalysisSettings failed: %v", err)
	}
	st := app.GetAnalysisStatus()
	if st.State != "disabled" {
		t.Fatalf("expected disabled state when automation off and idle, got %+v", st)
	}
}

func TestAnalysisAPI_PausePersistsAndCancelPersistsPaused(t *testing.T) {
	app, cacheDir, _ := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	if err := app.SetAnalysisSettings(AnalysisSettings{Waveform: true, Pauses: true, Paused: false}); err != nil {
		t.Fatalf("SetAnalysisSettings failed: %v", err)
	}
	if err := app.ControlAnalysis("pause"); err != nil {
		t.Fatalf("pause failed: %v", err)
	}
	persisted, err := readAnalysisSettings(cacheDir)
	if err != nil {
		t.Fatalf("readAnalysisSettings failed: %v", err)
	}
	if !persisted.Paused {
		t.Fatal("expected pause to persist paused=true")
	}
	if st := app.GetAnalysisStatus(); st.State != "paused" {
		t.Fatalf("expected paused status, got %+v", st)
	}

	// Resume clears paused and persists.
	if err := app.ControlAnalysis("resume"); err != nil {
		t.Fatalf("resume failed: %v", err)
	}
	persisted, err = readAnalysisSettings(cacheDir)
	if err != nil {
		t.Fatalf("readAnalysisSettings failed: %v", err)
	}
	if persisted.Paused {
		t.Fatal("expected resume to persist paused=false")
	}

	// Cancel clears pending work and persists paused=true.
	app.analysis.pause()
	app.analysis.enqueue(analysisItem{Path: filepath.Join(t.TempDir(), "pending.mp4"), Revision: "rev-p", ModifiedNs: 1, Request: analysisRequest{Waveform: true}})
	app.analysis.resume()
	if err := app.ControlAnalysis("cancel"); err != nil {
		t.Fatalf("cancel failed: %v", err)
	}
	persisted, err = readAnalysisSettings(cacheDir)
	if err != nil {
		t.Fatalf("readAnalysisSettings failed: %v", err)
	}
	if !persisted.Paused {
		t.Fatal("expected cancel to persist paused=true so next poll cannot refill it")
	}
}

func TestAnalysisAPI_AnalyzeMissingWhileAutomationOff(t *testing.T) {
	app, _, libDir := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	videoPath := filepath.Join(libDir, "clip.mp4")
	if err := os.WriteFile(videoPath, []byte("video bytes for manual backfill"), 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	var mu sync.Mutex
	var gotReq analysisRequest
	done := make(chan struct{}, 1)
	app.analysisService.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
		mu.Lock()
		gotReq = req
		mu.Unlock()
		progress(100)
		select {
		case done <- struct{}{}:
		default:
		}
		return nil
	}

	// Automation is off (Waveform=false, Pauses=false, Paused=false).
	if err := app.ControlAnalysis("analyze-missing"); err != nil {
		t.Fatalf("analyze-missing failed: %v", err)
	}

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for manual analyze-missing run")
	}

	mu.Lock()
	defer mu.Unlock()
	if !gotReq.Waveform || !gotReq.Pauses {
		t.Fatalf("expected analyze-missing to request both products, got %+v", gotReq)
	}
}

func TestAnalysisAPI_AnalyzeMissingRespectsPausedQueue(t *testing.T) {
	app, _, libDir := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	videoPath := filepath.Join(libDir, "paused-clip.mp4")
	if err := os.WriteFile(videoPath, []byte("video bytes while paused"), 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	var ran atomic.Int32
	done := make(chan struct{}, 1)
	app.analysisService.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
		ran.Add(1)
		select {
		case done <- struct{}{}:
		default:
		}
		return nil
	}

	if err := app.ControlAnalysis("pause"); err != nil {
		t.Fatalf("pause failed: %v", err)
	}
	if err := app.ControlAnalysis("analyze-missing"); err != nil {
		t.Fatalf("analyze-missing while paused failed: %v", err)
	}
	time.Sleep(150 * time.Millisecond)
	if ran.Load() != 0 {
		t.Fatalf("expected paused queue not to execute manual backfill until resumed, got %d runs", ran.Load())
	}

	if err := app.ControlAnalysis("resume"); err != nil {
		t.Fatalf("resume failed: %v", err)
	}
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for resumed manual backfill")
	}
}

func TestAnalysisAPI_ClearCacheRequiresPausedAndTargetsOwnedOnly(t *testing.T) {
	app, cacheDir, libDir := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	// Create owned artifacts and unrelated non-owned artifacts.
	wfDir := filepath.Join(cacheDir, editWaveformDirName)
	pauseDir := filepath.Join(cacheDir, editPauseCacheDirName)
	thumbsDir := filepath.Join(cacheDir, "thumbs")
	sourceFile := filepath.Join(libDir, "keep-me.mp4")
	if err := os.MkdirAll(wfDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(pauseDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(wfDir, "a.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pauseDir, "b.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cacheDir, analysisIndexFileName), []byte(`{"version":1,"entries":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	thumbKeep := filepath.Join(thumbsDir, "keep.jpg")
	if err := os.WriteFile(thumbKeep, []byte("thumb"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(sourceFile, []byte("source"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Must fail when not paused.
	if err := app.ControlAnalysis("clear-cache"); err == nil {
		t.Fatal("expected clear-cache to fail when queue is not paused")
	}

	// Pause and clear.
	if err := app.ControlAnalysis("pause"); err != nil {
		t.Fatalf("pause failed: %v", err)
	}
	if err := app.ControlAnalysis("clear-cache"); err != nil {
		t.Fatalf("clear-cache failed: %v", err)
	}

	// Owned artifacts removed.
	for _, p := range []string{wfDir, pauseDir, filepath.Join(cacheDir, analysisIndexFileName)} {
		if _, err := os.Stat(p); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("expected owned artifact %q to be deleted, stat err=%v", p, err)
		}
	}
	// Non-owned artifacts untouched.
	for _, p := range []string{thumbKeep, sourceFile} {
		if _, err := os.Stat(p); err != nil {
			t.Fatalf("expected non-owned file %q to remain intact, err=%v", p, err)
		}
	}
}

func TestAnalysisAPI_ClearCacheRejectsSymlink(t *testing.T) {
	app, cacheDir, _ := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	outsideDir := t.TempDir()
	outsideFile := filepath.Join(outsideDir, "important.txt")
	if err := os.WriteFile(outsideFile, []byte("do not delete"), 0o644); err != nil {
		t.Fatal(err)
	}
	wfLink := filepath.Join(cacheDir, editWaveformDirName)
	if err := os.Symlink(outsideDir, wfLink); err != nil {
		t.Skipf("symlink creation not permitted in this environment: %v", err)
	}

	if err := app.ControlAnalysis("pause"); err != nil {
		t.Fatalf("pause failed: %v", err)
	}
	if err := app.ControlAnalysis("clear-cache"); err == nil {
		t.Fatal("expected clear-cache to reject symlinked analysis directory")
	}
	if _, err := os.Stat(outsideFile); err != nil {
		t.Fatalf("outside file must remain untouched, err=%v", err)
	}
}

func TestAnalysisAPI_RetryFailedAndThrottledMonotoneEvents(t *testing.T) {
	app, _, libDir := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	var (
		mu     sync.Mutex
		events []AnalysisStatus
	)
	app.analysisService.onEvent = func(st AnalysisStatus) {
		mu.Lock()
		events = append(events, st)
		mu.Unlock()
	}

	videoPath := filepath.Join(libDir, "retry.mp4")
	if err := os.WriteFile(videoPath, []byte("retry video bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	var attempts atomic.Int32
	done := make(chan struct{}, 2)
	app.analysisService.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
		n := attempts.Add(1)
		if n == 1 {
			progress(20)
			done <- struct{}{}
			return errors.New("transient failure")
		}
		progress(80)
		progress(100)
		done <- struct{}{}
		return nil
	}

	if err := app.SetAnalysisSettings(AnalysisSettings{Waveform: true, Pauses: false, Paused: false}); err != nil {
		t.Fatal(err)
	}
	if err := app.ControlAnalysis("analyze-missing"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for initial failing attempt")
	}
	// Wait briefly for failed state to commit.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if app.GetAnalysisStatus().Failed > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if st := app.GetAnalysisStatus(); st.Failed == 0 {
		t.Fatalf("expected failed count > 0, got %+v", st)
	}

	if err := app.ControlAnalysis("retry-failed"); err != nil {
		t.Fatalf("retry-failed failed: %v", err)
	}
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for retried attempt")
	}

	mu.Lock()
	defer mu.Unlock()
	if len(events) == 0 {
		t.Fatal("expected analysis:changed events to be emitted")
	}
	for i := 1; i < len(events); i++ {
		if events[i].Sequence <= events[i-1].Sequence {
			t.Fatalf("expected strictly increasing sequence, got %d after %d", events[i].Sequence, events[i-1].Sequence)
		}
	}
}

func TestAnalysisAPI_DisablingAutomationDoesNotPauseQueue(t *testing.T) {
	app, _, libDir := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	videoPath := filepath.Join(libDir, "manual-after-disable.mp4")
	if err := os.WriteFile(videoPath, []byte("video bytes after disable"), 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	if err := app.SetAnalysisSettings(AnalysisSettings{Waveform: false, Pauses: false, Paused: false}); err != nil {
		t.Fatalf("SetAnalysisSettings failed: %v", err)
	}

	status := app.GetAnalysisStatus()
	if status.State == "paused" {
		t.Fatalf("expected disabling automation not to pause queue, got status=%+v", status)
	}
	if status.Settings.Paused {
		t.Fatalf("expected settings.paused to remain false, got %+v", status.Settings)
	}

	done := make(chan struct{}, 1)
	app.analysisService.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
		select {
		case done <- struct{}{}:
		default:
		}
		return nil
	}

	if err := app.ControlAnalysis("analyze-missing"); err != nil {
		t.Fatalf("analyze-missing failed: %v", err)
	}
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for analyze-missing after disabling automation")
	}
}

func TestAnalysisAPI_ManualAnalyzeMissingSurvivesPlayback(t *testing.T) {
	app, _, libDir := setupAnalysisAPIFixture(t)
	defer app.analysisService.stop()

	videoPath := filepath.Join(libDir, "playback-clip.mp4")
	if err := os.WriteFile(videoPath, []byte("video bytes during playback"), 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	if err := app.SetAnalysisSettings(AnalysisSettings{Waveform: false, Pauses: false, Paused: false}); err != nil {
		t.Fatalf("SetAnalysisSettings failed: %v", err)
	}

	done := make(chan struct{}, 1)
	app.analysisService.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
		select {
		case done <- struct{}{}:
		default:
		}
		return nil
	}

	app.analysisService.playback("lp-1", true)
	if err := app.ControlAnalysis("analyze-missing"); err != nil {
		t.Fatalf("analyze-missing failed: %v", err)
	}
	time.Sleep(100 * time.Millisecond)

	// Stop playback — deferred manual work should automatically resume and finish.
	app.analysisService.playback("lp-1", false)

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for manual analyze-missing after playback stopped; status=%+v", app.GetAnalysisStatus())
	}
}
