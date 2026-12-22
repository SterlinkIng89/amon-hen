package backend

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func TestAnalysisDiscoveryMixedLibraryLimits(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	outsideDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}
	app.config.FolderSettings = map[string]FolderConfig{
		rootDir: {
			Recursive:       true,
			MaxDurationSecs: 300,
		},
	}

	// Create 46 short clips (< 120_000 ms) and 16 long clips (>= 120_000 ms).
	// Total eligible = 62. Half of short clips have no audio to verify audio gating.
	durations := make(map[string]int64)
	audioCounts := make(map[string]int)
	for i := 0; i < 46; i++ {
		p := filepath.Join(rootDir, fmt.Sprintf("short_%02d.mp4", i))
		if err := os.WriteFile(p, []byte("short-video"), 0o644); err != nil {
			t.Fatalf("write %s: %v", p, err)
		}
		canon, _ := canonicalizePath(p)
		durations[canon] = 119_999
		if i%2 == 0 {
			audioCounts[canon] = 1
		} else {
			audioCounts[canon] = 0
		}
	}
	for i := 0; i < 16; i++ {
		sub := filepath.Join(rootDir, "long")
		_ = os.MkdirAll(sub, 0o755)
		p := filepath.Join(sub, fmt.Sprintf("long_%02d.mkv", i))
		if err := os.WriteFile(p, []byte("long-video"), 0o644); err != nil {
			t.Fatalf("write %s: %v", p, err)
		}
		canon, _ := canonicalizePath(p)
		durations[canon] = 120_000
		audioCounts[canon] = 1
	}

	// Oversize duration file (excluded: > 300s).
	oversize := filepath.Join(rootDir, "oversize.mp4")
	if err := os.WriteFile(oversize, []byte("oversize"), 0o644); err != nil {
		t.Fatalf("write oversize: %v", err)
	}
	if canon, err := canonicalizePath(oversize); err == nil {
		durations[canon] = 300_001
		audioCounts[canon] = 1
	}

	// Internal edit backup directory file (excluded).
	internalDir := filepath.Join(rootDir, reservedEditDirName)
	_ = os.MkdirAll(internalDir, 0o755)
	_ = os.WriteFile(filepath.Join(internalDir, "backup.mp4"), []byte("backup"), 0o644)

	// Partial download / temp files (excluded).
	_ = os.WriteFile(filepath.Join(rootDir, "partial.mp4.part"), []byte("partial"), 0o644)
	_ = os.WriteFile(filepath.Join(rootDir, "temp.mp4.tmp"), []byte("temp"), 0o644)
	_ = os.WriteFile(filepath.Join(rootDir, ".hidden.mp4"), []byte("hidden"), 0o644)

	// Outside-root symlink (best effort; skipped on Windows without privilege).
	outsideFile := filepath.Join(outsideDir, "outside.mp4")
	_ = os.WriteFile(outsideFile, []byte("outside"), 0o644)
	_ = os.Symlink(outsideFile, filepath.Join(rootDir, "link_outside.mp4"))

	// Duplicate root entry should deduplicate.
	app.config.Folders = []string{rootDir, rootDir}

	svc := newAnalysisService(app)
	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		canon, _ := canonicalizePath(path)
		return durations[canon], audioCounts[canon], nil
	}
	svc.queue.pause()

	settings := AnalysisSettings{Waveform: true, Pauses: true, Paused: false}
	if err := svc.reconcile(context.Background(), settings, ""); err != nil {
		t.Fatalf("reconcile failed: %v", err)
	}

	svc.queue.mu.Lock()
	queued := len(svc.queue.entries)
	var queuedWF, queuedPauses int
	for _, entry := range svc.queue.entries {
		if entry.item.Request.Waveform {
			queuedWF++
		}
		if entry.item.Request.Pauses {
			queuedPauses++
		}
	}
	svc.queue.mu.Unlock()

	if queuedPauses != 16 {
		t.Fatalf("expected at most 16 pause scans, got %d", queuedPauses)
	}
	expectedWF := 23 + 16 // 23 short with audio + 16 long with audio
	if queuedWF != expectedWF {
		t.Fatalf("expected %d waveform scans (audio present), got %d", expectedWF, queuedWF)
	}
	if queued != 39 {
		t.Fatalf("expected 39 queued entries (23 audio-only + 16 visual+audio), got %d", queued)
	}
	svc.stop()
}

func TestAnalysisDiscoverySkipsValidatedCompletedWithoutProbing(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}

	videoPath := filepath.Join(rootDir, "done.mp4")
	if err := os.WriteFile(videoPath, []byte("done-video-content"), 0o644); err != nil {
		t.Fatalf("write video: %v", err)
	}
	canon, err := canonicalizePath(videoPath)
	if err != nil {
		t.Fatalf("canonicalize: %v", err)
	}
	info, err := os.Stat(canon)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	rev := editSourceRevision(canon, info.Size(), info.ModTime().UnixNano())
	src := EditSource{
		Path:        canon,
		Revision:    rev,
		DurationMs:  120_000,
		Size:        info.Size(),
		AudioTracks: 1,
	}

	// Write valid waveform and pause caches.
	bucketMs, bucketCount := computeWaveformBucketLayout(src.DurationMs)
	wfPath := editWaveformCachePath(cacheDir, rev, bucketMs)
	if err := writeEditWaveformCacheAtomic(context.Background(), wfPath, rev, EditWaveform{
		BucketMs: bucketMs,
		Peaks:    make([]float64, bucketCount),
	}); err != nil {
		t.Fatalf("write waveform cache: %v", err)
	}
	if err := writePauseCache(context.Background(), cacheDir, src, []PauseCandidate{}); err != nil {
		t.Fatalf("write pause cache: %v", err)
	}

	var probes atomic.Int32
	svc := newAnalysisService(app)
	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		probes.Add(1)
		return src.DurationMs, src.AudioTracks, nil
	}
	svc.recordIndexEntry(src)

	settings := AnalysisSettings{Waveform: true, Pauses: true}
	if err := svc.reconcile(context.Background(), settings, ""); err != nil {
		t.Fatalf("reconcile failed: %v", err)
	}
	if probes.Load() != 0 {
		t.Fatalf("expected 0 probes for validated completed file, got %d", probes.Load())
	}

	// Corrupt/remove the pause cache: reconcile should detect it and re-queue pauses.
	if err := os.Remove(editPauseCachePath(cacheDir, rev)); err != nil {
		t.Fatalf("remove pause cache: %v", err)
	}
	svc.queue.pause()
	if err := svc.reconcile(context.Background(), settings, ""); err != nil {
		t.Fatalf("reconcile after cache loss failed: %v", err)
	}
	svc.queue.mu.Lock()
	entry, ok := svc.queue.entries[analysisKey{path: normalizeAnalysisPath(canon), revision: rev}]
	svc.queue.mu.Unlock()
	if !ok || !entry.item.Request.Pauses || entry.item.Request.Waveform {
		t.Fatalf("expected only pauses re-queued after pause cache loss, got ok=%v entry=%+v", ok, entry)
	}
	svc.stop()
}

func TestAnalysisDiscoveryRecentOutranksBackfillAndMissingRootDefers(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	missingRoot := filepath.Join(t.TempDir(), "does-not-exist")
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{missingRoot, rootDir}

	oldFile := filepath.Join(rootDir, "old.mp4")
	newFile := filepath.Join(rootDir, "new.mp4")
	_ = os.WriteFile(oldFile, []byte("old-data"), 0o644)
	_ = os.WriteFile(newFile, []byte("new-data"), 0o644)
	past := time.Now().Add(-2 * time.Hour)
	_ = os.Chtimes(oldFile, past, past)
	_ = os.Chtimes(newFile, past.Add(time.Minute), past.Add(time.Minute))

	svc := newAnalysisService(app)
	svc.stabilityInterval = 1 * time.Millisecond
	svc.stabilitySamples = 3
	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		return 60_000, 1, nil
	}
	svc.queue.pause()

	settings := AnalysisSettings{Waveform: true}
	if err := svc.reconcile(context.Background(), settings, newFile); err != nil {
		t.Fatalf("reconcile failed: %v", err)
	}

	svc.queue.mu.Lock()
	next := svc.queue.pickNextLocked()
	svc.queue.mu.Unlock()
	if next == nil {
		t.Fatalf("expected queued item")
	}
	canonNew, _ := canonicalizePath(newFile)
	if normalizeAnalysisPath(next.item.Path) != normalizeAnalysisPath(canonNew) || !next.item.Recent {
		t.Fatalf("expected recent file %s picked first, got %+v", canonNew, next.item)
	}
	svc.stop()
}

func TestAnalysisDiscoveryBoundedTransientRetries(t *testing.T) {
	cacheDir := t.TempDir()
	rootDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{rootDir}

	p := filepath.Join(rootDir, "flaky.mp4")
	_ = os.WriteFile(p, []byte("flaky"), 0o644)

	now := time.Now()
	var probes atomic.Int32
	svc := newAnalysisService(app)
	svc.nowFn = func() time.Time { return now }
	svc.retryBackoff = func(attempt int) time.Duration { return time.Second }
	svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
		probes.Add(1)
		return 0, 0, fmt.Errorf("transient probe error")
	}

	settings := AnalysisSettings{Waveform: true}
	for i := 0; i < 5; i++ {
		_ = svc.reconcile(context.Background(), settings, "")
		now = now.Add(2 * time.Second)
	}
	if got := probes.Load(); got != analysisMaxTransientRetries {
		t.Fatalf("expected retries bounded to %d, got %d", analysisMaxTransientRetries, got)
	}
	svc.stop()
}
