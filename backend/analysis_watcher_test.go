package backend

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAnalysisWatcherDisabledAndNilServiceSafe(t *testing.T) {
	cacheDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.WatchFolderEnabled = false
	app.analysisService = nil

	// Must be a clean no-op.
	app.startWatcher()
	if app.watcher != nil {
		t.Fatalf("expected no watcher when disabled")
	}
	app.stopWatcher()
}

func TestAnalysisWatcherForwardsAcceptedEventsWithoutBlocking(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.WatchFolderEnabled = true
	app.config.Folders = []string{rootDir}

	svc := newAnalysisService(app)
	svc.quietPeriod = 15 * time.Second
	app.analysisService = svc
	app.analysis = svc.queue

	app.startWatcher()
	defer app.stopWatcher()
	defer svc.stop()

	vid := filepath.Join(rootDir, "rapid.mp4")
	for i := 0; i < 3; i++ {
		if err := os.WriteFile(vid, []byte("data-"+string(rune('a'+i))), 0o644); err != nil {
			t.Fatalf("write failed: %v", err)
		}
	}

	// Wait briefly for fsnotify to deliver the event.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if svc.busy() {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if !svc.busy() {
		t.Fatalf("expected watcher to forward write/create event to analysisService.observe")
	}

	// Temp files must not trigger observe.
	now := time.Now().Add(20 * time.Second)
	svc.nowFn = func() time.Time { return now }
	if svc.busy() {
		t.Fatalf("expected idle after advancing clock")
	}
	svc.observe(filepath.Join(rootDir, "partial.mp4.part"))
	if svc.busy() {
		t.Fatalf("expected temp file to be ignored by observe")
	}
}
