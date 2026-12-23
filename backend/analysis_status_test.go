package backend

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func setupAnalysisStatusFixture(t *testing.T) (*App, string, EditSource) {
	t.Helper()
	cacheDir := t.TempDir()
	libDir := t.TempDir()
	app := NewTestApp(cacheDir)
	app.config.Folders = []string{libDir}
	app.analysisService = newAnalysisService(app)
	app.analysis = app.analysisService.queue

	videoPath := filepath.Join(libDir, "clip.mp4")
	if err := os.WriteFile(videoPath, []byte("fake video content for status tests"), 0o644); err != nil {
		t.Fatalf("write fixture video: %v", err)
	}
	info, err := os.Stat(videoPath)
	if err != nil {
		t.Fatalf("stat fixture video: %v", err)
	}
	canonPath, err := canonicalizePath(videoPath)
	if err != nil {
		t.Fatalf("canonicalize fixture video: %v", err)
	}
	src := EditSource{
		Path:        canonPath,
		Revision:    editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano()),
		DurationMs:  editPauseMinDurationMs * 4,
		Size:        info.Size(),
		AudioTracks: 1,
	}
	return app, videoPath, src
}

func TestAnalysisStatus_EmptyAndBatchLimit(t *testing.T) {
	app, _, _ := setupAnalysisStatusFixture(t)

	rows, err := app.GetAnalysisRows(nil)
	if err != nil {
		t.Fatalf("expected nil/empty batch to succeed, got %v", err)
	}
	if rows == nil || len(rows) != 0 {
		t.Fatalf("expected empty non-nil slice, got %#v", rows)
	}

	tooMany := make([]string, maxAnalysisRowBatch+1)
	for i := range tooMany {
		tooMany[i] = "/nonexistent.mp4"
	}
	if _, err := app.GetAnalysisRows(tooMany); err == nil {
		t.Fatal("expected batch > 200 to return an error")
	}
}

func TestAnalysisStatus_DistinguishesMissingZeroReadyAndCorrupt(t *testing.T) {
	app, videoPath, src := setupAnalysisStatusFixture(t)

	// Initially missing (no cache, no probe).
	rows, err := app.GetAnalysisRows([]string{videoPath, filepath.Join(t.TempDir(), "vanished.mp4")})
	if err != nil {
		t.Fatalf("GetAnalysisRows failed: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("expected 2 rows, got %d", len(rows))
	}
	if rows[0].Path != videoPath || rows[0].State != "missing" || rows[0].HasPauses || rows[0].HasWaveform {
		t.Fatalf("expected missing row with input display path, got %+v", rows[0])
	}
	if rows[1].State != "missing" {
		t.Fatalf("expected vanished entry to be item-local missing, got %+v", rows[1])
	}

	// Write corrupt pause cache -> must stay missing, never ready with zero suggestions.
	pausePath := editPauseCachePath(app.cacheDir, src.Revision)
	if err := os.MkdirAll(filepath.Dir(pausePath), 0o755); err != nil {
		t.Fatalf("mkdir pause cache: %v", err)
	}
	if err := os.WriteFile(pausePath, []byte("{corrupt"), 0o644); err != nil {
		t.Fatalf("write corrupt pause cache: %v", err)
	}
	rows, err = app.GetAnalysisRows([]string{videoPath})
	if err != nil {
		t.Fatalf("GetAnalysisRows on corrupt cache failed: %v", err)
	}
	if rows[0].State != "missing" || rows[0].HasPauses {
		t.Fatalf("corrupt cache must not be labeled ready, got %+v", rows[0])
	}
	cached, err := app.GetCachedPauses(videoPath, src.Revision)
	if err != nil {
		t.Fatalf("GetCachedPauses on corrupt cache failed: %v", err)
	}
	if cached.Hit {
		t.Fatalf("corrupt cache must not be a hit, got %+v", cached)
	}

	// Manual cache write with ZERO pause suggestions (no index entry written!).
	if err := writePauseCache(context.Background(), app.cacheDir, src, []PauseCandidate{}); err != nil {
		t.Fatalf("write empty pause cache: %v", err)
	}
	rows, err = app.GetAnalysisRows([]string{videoPath})
	if err != nil {
		t.Fatalf("GetAnalysisRows on empty valid cache failed: %v", err)
	}
	if rows[0].State != "ready" || !rows[0].HasPauses || rows[0].PauseCount != 0 || rows[0].PauseMs != 0 {
		t.Fatalf("expected ready with zero suggestions, got %+v", rows[0])
	}
	cached, err = app.GetCachedPauses(videoPath, src.Revision)
	if err != nil {
		t.Fatalf("GetCachedPauses on empty valid cache failed: %v", err)
	}
	if !cached.Hit || cached.Items == nil || len(cached.Items) != 0 {
		t.Fatalf("expected cache hit with empty slice, got %+v", cached)
	}

	// Write valid pause cache with suggestions + waveform cache + index entry.
	items := []PauseCandidate{
		{
			ID:      formatPauseCandidateID(src.Revision, 1000, 1000+editPauseMinDurationMs),
			StartMs: 1000,
			EndMs:   1000 + editPauseMinDurationMs,
			Reason:  editPauseReasonLowMotion,
		},
		{
			ID:      formatPauseCandidateID(src.Revision, 2000+editPauseMinDurationMs, 2000+editPauseMinDurationMs*2+5000),
			StartMs: 2000 + editPauseMinDurationMs,
			EndMs:   2000 + editPauseMinDurationMs*2 + 5000,
			Reason:  editPauseReasonLowMotion,
		},
	}
	wantPauseMs := editPauseMinDurationMs*2 + 5000
	if err := writePauseCache(context.Background(), app.cacheDir, src, items); err != nil {
		t.Fatalf("write pause cache: %v", err)
	}
	bucketMs, bucketCount := computeWaveformBucketLayout(src.DurationMs)
	wf := EditWaveform{BucketMs: bucketMs, Peaks: make([]float64, bucketCount)}
	wfPath := editWaveformCachePath(app.cacheDir, src.Revision, bucketMs)
	if err := writeEditWaveformCacheAtomic(context.Background(), wfPath, src.Revision, wf); err != nil {
		t.Fatalf("write waveform cache: %v", err)
	}
	app.analysisService.recordIndexEntry(src)

	rows, err = app.GetAnalysisRows([]string{videoPath})
	if err != nil {
		t.Fatalf("GetAnalysisRows on ready cache failed: %v", err)
	}
	got := rows[0]
	if got.State != "ready" || !got.HasWaveform || !got.HasPauses || got.PauseCount != 2 || got.PauseMs != wantPauseMs {
		t.Fatalf("unexpected ready row: %+v", got)
	}

	cached, err = app.GetCachedPauses(videoPath, src.Revision)
	if err != nil {
		t.Fatalf("GetCachedPauses failed: %v", err)
	}
	if !cached.Hit || len(cached.Items) != 2 {
		t.Fatalf("expected 2 cached pause items, got %+v", cached)
	}
}

func TestAnalysisStatus_StaleRevisionReturnsError(t *testing.T) {
	app, videoPath, src := setupAnalysisStatusFixture(t)
	if err := writePauseCache(context.Background(), app.cacheDir, src, []PauseCandidate{}); err != nil {
		t.Fatalf("write pause cache: %v", err)
	}

	// Mutate file slightly to make original revision stale.
	newTime := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(videoPath, newTime, newTime); err != nil {
		t.Fatalf("chtimes: %v", err)
	}
	if _, err := app.GetCachedPauses(videoPath, src.Revision); err == nil {
		t.Fatal("expected stale revision lookup to return an error")
	}
}

func TestAnalysisStatus_QueueStatesFailedAndSkipped(t *testing.T) {
	app, videoPath, src := setupAnalysisStatusFixture(t)
	app.analysis.mu.Lock()
	key := analysisKey{path: normalizeAnalysisPath(src.Path), revision: src.Revision}
	app.analysis.entries[key] = &analysisEntry{
		key:   key,
		item:  analysisItem{Path: src.Path, Revision: src.Revision},
		state: analysisStateFailed,
	}
	app.analysis.mu.Unlock()

	rows, err := app.GetAnalysisRows([]string{videoPath})
	if err != nil {
		t.Fatalf("GetAnalysisRows failed: %v", err)
	}
	if rows[0].State != "failed" {
		t.Fatalf("expected failed state, got %+v", rows[0])
	}

	app.analysis.mu.Lock()
	app.analysis.entries[key].state = analysisStateSkipped
	app.analysis.mu.Unlock()

	rows, err = app.GetAnalysisRows([]string{videoPath})
	if err != nil {
		t.Fatalf("GetAnalysisRows failed: %v", err)
	}
	if rows[0].State != "skipped" {
		t.Fatalf("expected skipped state, got %+v", rows[0])
	}
}
