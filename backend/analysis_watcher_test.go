package backend

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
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

func TestAnalysisPathReconcileLifecycleGrowingTempRenameAndReplace(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}

	now := time.Now()
	svc := newAnalysisService(app)
	defer svc.stop()
	svc.nowFn = func() time.Time { return now }
	svc.quietPeriod = 10 * time.Second
	svc.stabilityInterval = 1 * time.Millisecond
	svc.stabilitySamples = 2
	svc.settings = AnalysisSettings{Waveform: true, Pauses: true}

	var mu sync.Mutex
	var prepared []string
	var probes atomic.Int32
	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		probes.Add(1)
		return editPauseMinDurationMs * 2, 1, nil
	}
	svc.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
		mu.Lock()
		prepared = append(prepared, fmt.Sprintf("%s|wf=%t|p=%t", src.Revision, req.Waveform, req.Pauses))
		mu.Unlock()
		return nil
	}

	// Temporary file create/rename is ignored.
	tmpFile := filepath.Join(rootDir, "recording.mp4.tmp")
	if err := os.WriteFile(tmpFile, []byte("part-1"), 0o644); err != nil {
		t.Fatalf("write tmp: %v", err)
	}
	svc.observe(tmpFile)
	if svc.hasPendingPaths() {
		t.Fatalf("expected temp file not to enter pending paths")
	}

	// Finalize by renaming into place, then simulate repeated writes (growing fixture).
	finalPath := filepath.Join(rootDir, "recording.mp4")
	if err := os.Rename(tmpFile, finalPath); err != nil {
		t.Fatalf("rename tmp to final: %v", err)
	}
	svc.observe(finalPath)

	// While within quietPeriod, reconcilePaths must defer and retain the path without probing.
	err := svc.reconcilePaths(context.Background(), svc.settings)
	if err != errAnalysisDeferred {
		t.Fatalf("expected errAnalysisDeferred while growing/in quiet period, got %v", err)
	}
	if !svc.hasPendingPaths() {
		t.Fatalf("expected deferred path retained in pendingPaths")
	}
	if probes.Load() != 0 {
		t.Fatalf("expected 0 probes while file is in quiet period, got %d", probes.Load())
	}

	// Advance clock past quietPeriod while file is stable: single probe, single preparation (wf+pauses).
	now = now.Add(15 * time.Second)
	if err := svc.reconcilePaths(context.Background(), svc.settings); err != nil {
		t.Fatalf("reconcilePaths after finalize failed: %v", err)
	}
	if svc.fullWalkCount.Load() != 0 {
		t.Fatalf("expected 0 full walks for path-specific reconcile, got %d", svc.fullWalkCount.Load())
	}
	waitForAnalysisCondition(t, 3*time.Second, "first revision prepared", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(prepared) == 1
	})

	// Replacement with new content produces a new revision and prepares once more.
	if err := os.WriteFile(finalPath, []byte("replaced-content-v2-longer"), 0o644); err != nil {
		t.Fatalf("replace file: %v", err)
	}
	svc.observe(finalPath)
	now = now.Add(15 * time.Second)
	if err := svc.reconcilePaths(context.Background(), svc.settings); err != nil {
		t.Fatalf("reconcilePaths after replace failed: %v", err)
	}
	waitForAnalysisCondition(t, 3*time.Second, "second revision prepared", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(prepared) == 2
	})
	if svc.fullWalkCount.Load() != 0 {
		t.Fatalf("expected 0 full walks after replacement, got %d", svc.fullWalkCount.Load())
	}
	mu.Lock()
	if prepared[0] == prepared[1] {
		t.Fatalf("expected distinct revisions prepared, got %v", prepared)
	}
	mu.Unlock()
}

func TestAnalysisPathReconcileModesBusyRecoveryAndStaleProbe(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}

	now := time.Now()
	svc := newAnalysisService(app)
	defer svc.stop()
	svc.nowFn = func() time.Time { return now }
	svc.quietPeriod = 10 * time.Second
	svc.stabilityInterval = 1 * time.Millisecond
	svc.stabilitySamples = 2
	svc.queue.pause()

	vid := filepath.Join(rootDir, "modes.mp4")
	if err := os.WriteFile(vid, []byte("initial-bytes"), 0o644); err != nil {
		t.Fatalf("write vid: %v", err)
	}
	canon, err := canonicalizePath(vid)
	if err != nil {
		t.Fatalf("canonicalize: %v", err)
	}

	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		return editPauseMinDurationMs * 2, 1, nil
	}

	// Disabled mode does not queue or drop pending paths.
	svc.observe(vid)
	now = now.Add(15 * time.Second)
	if err := svc.reconcilePaths(context.Background(), AnalysisSettings{}); err != nil {
		t.Fatalf("disabled reconcilePaths failed: %v", err)
	}
	if !svc.hasPendingPaths() {
		t.Fatalf("expected pending path retained when disabled")
	}

	// Paused mode does not enqueue work.
	if err := svc.reconcilePaths(context.Background(), AnalysisSettings{Waveform: true, Pauses: true, Paused: true}); err != errAnalysisDeferred {
		t.Fatalf("expected deferred when paused, got %v", err)
	}
	if !svc.hasPendingPaths() {
		t.Fatalf("expected pending path retained when paused")
	}

	// Busy (upload active) retains deferred path and recovers when idle.
	app.uploadsMu.Lock()
	app.uploads["u1"] = func() {}
	app.uploadsMu.Unlock()
	if err := svc.reconcilePaths(context.Background(), AnalysisSettings{Waveform: true, Pauses: false}); err != errAnalysisDeferred {
		t.Fatalf("expected deferred while upload active, got %v", err)
	}
	if !svc.hasPendingPaths() {
		t.Fatalf("expected pending path retained during upload")
	}
	app.uploadsMu.Lock()
	delete(app.uploads, "u1")
	app.uploadsMu.Unlock()

	// Waveform only.
	if err := svc.reconcilePaths(context.Background(), AnalysisSettings{Waveform: true, Pauses: false}); err != nil {
		t.Fatalf("waveform-only reconcilePaths failed: %v", err)
	}
	info, _ := os.Stat(canon)
	rev := editSourceRevision(canon, info.Size(), info.ModTime().UnixNano())
	svc.queue.mu.Lock()
	entry := svc.queue.entries[analysisKey{path: normalizeAnalysisPath(canon), revision: rev}]
	svc.queue.mu.Unlock()
	if entry == nil || !entry.item.Request.Waveform || entry.item.Request.Pauses {
		t.Fatalf("expected waveform-only queued request, got %+v", entry)
	}

	// Pauses only merges onto the same revision entry without duplicating.
	svc.observe(vid)
	now = now.Add(15 * time.Second)
	if err := svc.reconcilePaths(context.Background(), AnalysisSettings{Waveform: false, Pauses: true}); err != nil {
		t.Fatalf("pauses-only reconcilePaths failed: %v", err)
	}
	svc.queue.mu.Lock()
	entry = svc.queue.entries[analysisKey{path: normalizeAnalysisPath(canon), revision: rev}]
	svc.queue.mu.Unlock()
	if entry == nil || !entry.item.Request.Waveform || !entry.item.Request.Pauses {
		t.Fatalf("expected merged waveform+pauses request, got %+v", entry)
	}

	// File replaced mid-probe: must NOT enqueue stale revision and must retain path for next pass.
	replaceVid := filepath.Join(rootDir, "replaced-mid-probe.mp4")
	if err := os.WriteFile(replaceVid, []byte("v1"), 0o644); err != nil {
		t.Fatalf("write replaceVid: %v", err)
	}
	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		_ = os.WriteFile(replaceVid, []byte("v2-modified-during-probe"), 0o644)
		return editPauseMinDurationMs * 2, 1, nil
	}
	svc.observe(replaceVid)
	now = now.Add(15 * time.Second)
	if err := svc.reconcilePaths(context.Background(), AnalysisSettings{Waveform: true, Pauses: true}); err != errAnalysisDeferred {
		t.Fatalf("expected errAnalysisDeferred when revision changes during probe, got %v", err)
	}
	if !svc.hasPendingPaths() {
		t.Fatalf("expected replaced path retained for follow-up reconcile")
	}
	svc.queue.mu.Lock()
	for k := range svc.queue.entries {
		if k.path == normalizeAnalysisPath(replaceVid) {
			t.Fatalf("expected stale pre-probe revision not to be enqueued, got %+v", k)
		}
	}
	svc.queue.mu.Unlock()
}

func TestAnalysisWriteBurstBoundedPendingNoFullWalkAndOverflowRecovery(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}

	// Build a larger fixture directory so a full walk would be noticeably wasteful.
	const existingFiles = 300
	for i := 0; i < existingFiles; i++ {
		sub := filepath.Join(rootDir, fmt.Sprintf("dir-%02d", i%10))
		_ = os.MkdirAll(sub, 0o755)
		p := filepath.Join(sub, fmt.Sprintf("clip-%03d.mp4", i))
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatalf("write fixture %d: %v", i, err)
		}
	}

	target := filepath.Join(rootDir, "dir-00", "clip-000.mp4")
	canonTarget, _ := canonicalizePath(target)
	info, _ := os.Stat(canonTarget)
	rev := editSourceRevision(canonTarget, info.Size(), info.ModTime().UnixNano())
	src := EditSource{
		Path:        canonTarget,
		Revision:    rev,
		DurationMs:  120_000,
		Size:        info.Size(),
		AudioTracks: 1,
	}
	bucketMs, bucketCount := computeWaveformBucketLayout(src.DurationMs)
	wfPath := editWaveformCachePath(cacheDir, rev, bucketMs)
	if err := writeEditWaveformCacheAtomic(context.Background(), wfPath, rev, EditWaveform{
		BucketMs: bucketMs,
		Peaks:    make([]float64, bucketCount),
	}); err != nil {
		t.Fatalf("write wf cache: %v", err)
	}
	if err := writePauseCache(context.Background(), cacheDir, src, []PauseCandidate{}); err != nil {
		t.Fatalf("write pause cache: %v", err)
	}

	now := time.Now()
	svc := newAnalysisService(app)
	defer svc.stop()
	svc.nowFn = func() time.Time { return now }
	svc.quietPeriod = 10 * time.Second
	svc.stabilityInterval = 1 * time.Millisecond
	svc.stabilitySamples = 2
	svc.maxPendingPaths = 32
	svc.recordIndexEntry(src)

	var probes atomic.Int32
	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		probes.Add(1)
		return 60_000, 1, nil
	}

	// Burst of 1000 writes to the same canonical path.
	for i := 0; i < 1000; i++ {
		svc.observe(target)
	}
	svc.mu.Lock()
	pendingLen := len(svc.pendingPaths)
	overflow := svc.pendingOverflow
	svc.mu.Unlock()
	if pendingLen != 1 || overflow {
		t.Fatalf("expected coalesced pendingLen=1 overflow=false, got len=%d overflow=%v", pendingLen, overflow)
	}

	now = now.Add(15 * time.Second)
	settings := AnalysisSettings{Waveform: true, Pauses: true}
	if err := svc.reconcilePaths(context.Background(), settings); err != nil {
		t.Fatalf("reconcilePaths after cached burst failed: %v", err)
	}
	if svc.fullWalkCount.Load() != 0 {
		t.Fatalf("expected 0 full walks for 1000 writes burst, got %d", svc.fullWalkCount.Load())
	}
	if probes.Load() != 0 {
		t.Fatalf("expected 0 probes for stable cached revision, got %d", probes.Load())
	}

	// Burst of > maxPendingPaths distinct files triggers bounded overflow and full-walk recovery.
	for i := 0; i < 100; i++ {
		p := filepath.Join(rootDir, fmt.Sprintf("dir-%02d", i%10), fmt.Sprintf("clip-%03d.mp4", i))
		svc.observe(p)
	}
	svc.mu.Lock()
	pendingLen = len(svc.pendingPaths)
	overflow = svc.pendingOverflow
	svc.mu.Unlock()
	if pendingLen > svc.maxPendingPaths {
		t.Fatalf("expected pendingPaths bounded to %d, got %d", svc.maxPendingPaths, pendingLen)
	}
	if !overflow {
		t.Fatalf("expected pendingOverflow=true after exceeding cap")
	}

	// Full reconcile clears overflow flag and processes library.
	now = now.Add(15 * time.Second)
	if err := svc.reconcile(context.Background(), settings, ""); err != nil {
		t.Fatalf("recovery reconcile failed: %v", err)
	}
	svc.mu.Lock()
	overflowAfter := svc.pendingOverflow
	svc.mu.Unlock()
	if overflowAfter {
		t.Fatalf("expected pendingOverflow cleared after full recovery reconcile")
	}
	if svc.fullWalkCount.Load() != 1 {
		t.Fatalf("expected exactly 1 full walk for overflow recovery, got %d", svc.fullWalkCount.Load())
	}
}
