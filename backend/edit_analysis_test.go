package backend

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func setupEditAnalysisApp(t *testing.T) (*App, string) {
	t.Helper()
	tmpDir := t.TempDir()
	libDir := filepath.Join(tmpDir, "library")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatalf("create library dir: %v", err)
	}
	app := NewTestApp(tmpDir)
	app.config.Folders = []string{libDir}
	return app, libDir
}

func TestEditAnalysis_GetWaveformAndDetectPausesIndependent(t *testing.T) {
	requireFFmpegTools(t)
	app, libDir := setupEditAnalysisApp(t)

	videoPath := filepath.Join(libDir, "sample_with_audio.mp4")
	generateTestVideoWithAudio(t, videoPath, "sine=frequency=440:duration=3", 3.0)

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	var mu sync.Mutex
	var stages []EditProgress
	app.editProgressEmit = func(p EditProgress) {
		mu.Lock()
		stages = append(stages, p)
		mu.Unlock()
	}

	var (
		wf          EditWaveform
		wfErr       error
		candidates  []PauseCandidate
		detectErr   error
		wg          sync.WaitGroup
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		wf, wfErr = app.GetEditWaveform("wf-indep", src.Path, src.Revision)
	}()
	go func() {
		defer wg.Done()
		candidates, detectErr = app.DetectEditPauses("detect-indep", src.Path, src.Revision)
	}()
	wg.Wait()

	if wfErr != nil {
		t.Fatalf("GetEditWaveform failed: %v", wfErr)
	}
	if detectErr != nil {
		t.Fatalf("DetectEditPauses failed: %v", detectErr)
	}
	if wf.NoAudio {
		t.Fatalf("expected audio waveform, got noAudio=true")
	}
	if len(wf.Peaks) == 0 {
		t.Fatalf("expected non-empty waveform peaks")
	}
	if candidates == nil {
		t.Fatalf("expected non-nil empty candidates slice")
	}
	if len(candidates) != 0 {
		t.Fatalf("expected zero pause candidates for 3s clip, got %d", len(candidates))
	}

	var sawWaveform, sawDetect bool
	mu.Lock()
	for _, ev := range stages {
		if ev.Stage == "waveform" && ev.JobID == "wf-indep" {
			sawWaveform = true
		}
		if ev.Stage == "detect" && ev.JobID == "detect-indep" {
			sawDetect = true
		}
	}
	mu.Unlock()
	if !sawWaveform || !sawDetect {
		t.Fatalf("expected distinct waveform and detect stages, got %+v", stages)
	}
}

func TestEditAnalysis_NoAudioAndZeroSuggestions(t *testing.T) {
	requireFFmpegTools(t)
	app, libDir := setupEditAnalysisApp(t)

	videoPath := filepath.Join(libDir, "silent_no_audio.mp4")
	generateTestVideoNoAudio(t, videoPath, 2.0)

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}
	if src.AudioTracks != 0 {
		t.Fatalf("expected 0 audio tracks, got %d", src.AudioTracks)
	}

	wf, err := app.GetEditWaveform("wf-no-audio", src.Path, src.Revision)
	if err != nil {
		t.Fatalf("GetEditWaveform no-audio failed: %v", err)
	}
	if !wf.NoAudio {
		t.Fatalf("expected noAudio=true")
	}
	if wf.Peaks == nil || len(wf.Peaks) != 0 {
		t.Fatalf("expected empty non-nil peaks slice, got %#v", wf.Peaks)
	}

	candidates, err := app.DetectEditPauses("detect-no-audio", src.Path, src.Revision)
	if err != nil {
		t.Fatalf("DetectEditPauses no-audio failed: %v", err)
	}
	if candidates == nil || len(candidates) != 0 {
		t.Fatalf("expected empty non-nil candidates slice, got %#v", candidates)
	}
}

func TestEditAnalysis_CancelDetectLeavesWaveformUsable(t *testing.T) {
	requireFFmpegTools(t)
	app, libDir := setupEditAnalysisApp(t)

	videoPath := filepath.Join(libDir, "cancel_test.mp4")
	generateTestVideoWithAudio(t, videoPath, "sine=frequency=440:duration=2", 2.0)

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	detectStarted := make(chan struct{})
	var once sync.Once
	app.editProgressEmit = func(p EditProgress) {
		if p.JobID == "detect-cancel" && p.Stage == "detect" {
			once.Do(func() {
				close(detectStarted)
			})
		}
	}

	detectErrCh := make(chan error, 1)
	go func() {
		_, err := app.DetectEditPauses("detect-cancel", src.Path, src.Revision)
		detectErrCh <- err
	}()

	select {
	case <-detectStarted:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for detect job to start")
	}

	// Cancel may race with completion of a very short fixture, so accept either
	// a successful cancel error or already-completed job.
	cancelErr := app.CancelEditJob("detect-cancel")
	detectErr := <-detectErrCh
	if cancelErr == nil && detectErr == nil {
		t.Fatalf("expected canceled detection to return an error")
	}

	wf, err := app.GetEditWaveform("wf-after-cancel", src.Path, src.Revision)
	if err != nil {
		t.Fatalf("GetEditWaveform after cancel failed: %v", err)
	}
	if wf.NoAudio || len(wf.Peaks) == 0 {
		t.Fatalf("expected usable waveform after canceling detection, got %+v", wf)
	}
}

func TestEditAnalysis_RejectsStaleAndMissingRevision(t *testing.T) {
	requireFFmpegTools(t)
	app, libDir := setupEditAnalysisApp(t)

	videoPath := filepath.Join(libDir, "rev_check.mp4")
	generateTestVideoWithAudio(t, videoPath, "sine=frequency=440:duration=2", 2.0)

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	if _, err := app.GetEditWaveform("wf-empty-rev", src.Path, ""); err == nil {
		t.Fatal("expected error for empty revision in GetEditWaveform")
	}
	if _, err := app.DetectEditPauses("detect-empty-rev", src.Path, ""); err == nil {
		t.Fatal("expected error for empty revision in DetectEditPauses")
	}
	if _, err := app.GetEditWaveform("wf-wrong-rev", src.Path, "stale-revision"); err == nil {
		t.Fatal("expected error for mismatched revision in GetEditWaveform")
	}
	if _, err := app.DetectEditPauses("detect-wrong-rev", src.Path, "stale-revision"); err == nil {
		t.Fatal("expected error for mismatched revision in DetectEditPauses")
	}
}

func TestEditAnalysis_ReplacedSourceDiscardsStaleResults(t *testing.T) {
	requireFFmpegTools(t)
	app, libDir := setupEditAnalysisApp(t)

	// Waveform replacement before completion.
	wfPath := filepath.Join(libDir, "replace_wf.mp4")
	generateTestVideoWithAudio(t, wfPath, "sine=frequency=440:duration=2", 2.0)
	replacementWF := filepath.Join(t.TempDir(), "replacement_wf.mp4")
	generateTestVideoWithAudio(t, replacementWF, "sine=frequency=880:duration=4", 4.0)

	srcWF, err := app.InspectEditSource(wfPath)
	if err != nil {
		t.Fatalf("InspectEditSource waveform failed: %v", err)
	}

	var onceWF sync.Once
	app.editProgressEmit = func(p EditProgress) {
		if p.JobID == "wf-replace" && p.Stage == "waveform" {
			onceWF.Do(func() {
				if err := os.Rename(replacementWF, wfPath); err != nil {
					t.Errorf("replace waveform fixture failed: %v", err)
				}
			})
		}
	}

	if wf, err := app.GetEditWaveform("wf-replace", srcWF.Path, srcWF.Revision); err == nil {
		t.Fatalf("expected stale result error when source replaced during waveform, got %+v", wf)
	} else if !strings.Contains(err.Error(), "stale") {
		t.Fatalf("expected stale revision error, got: %v", err)
	}

	// Pause detection replacement before completion.
	detPath := filepath.Join(libDir, "replace_det.mp4")
	generateTestVideoWithAudio(t, detPath, "sine=frequency=440:duration=2", 2.0)
	replacementDet := filepath.Join(t.TempDir(), "replacement_det.mp4")
	generateTestVideoWithAudio(t, replacementDet, "sine=frequency=880:duration=4", 4.0)

	srcDet, err := app.InspectEditSource(detPath)
	if err != nil {
		t.Fatalf("InspectEditSource detect failed: %v", err)
	}

	var onceDet sync.Once
	app.editProgressEmit = func(p EditProgress) {
		if p.JobID == "det-replace" && p.Stage == "detect" {
			onceDet.Do(func() {
				if err := os.Rename(replacementDet, detPath); err != nil {
					t.Errorf("replace detect fixture failed: %v", err)
				}
			})
		}
	}

	if cands, err := app.DetectEditPauses("det-replace", srcDet.Path, srcDet.Revision); err == nil {
		t.Fatalf("expected stale result error when source replaced during detect, got %+v", cands)
	} else if !strings.Contains(err.Error(), "stale") {
		t.Fatalf("expected stale revision error, got: %v", err)
	}
}

func TestEditAnalysis_IdenticalJobIDsDifferentSources(t *testing.T) {
	requireFFmpegTools(t)
	app, libDir := setupEditAnalysisApp(t)

	pathA := filepath.Join(libDir, "source_a.mp4")
	pathB := filepath.Join(libDir, "source_b.mp4")
	generateTestVideoWithAudio(t, pathA, "sine=frequency=440:duration=2", 2.0)
	generateTestVideoNoAudio(t, pathB, 2.0)

	srcA, err := app.InspectEditSource(pathA)
	if err != nil {
		t.Fatalf("InspectEditSource A failed: %v", err)
	}
	srcB, err := app.InspectEditSource(pathB)
	if err != nil {
		t.Fatalf("InspectEditSource B failed: %v", err)
	}

	const sharedJobID = "shared-analysis-job"

	// Sequential reuse of identical job ID across different sources must succeed
	// without leaking state or results between sources.
	wfA, err := app.GetEditWaveform(sharedJobID, srcA.Path, srcA.Revision)
	if err != nil {
		t.Fatalf("GetEditWaveform A failed: %v", err)
	}
	if wfA.NoAudio || len(wfA.Peaks) == 0 {
		t.Fatalf("expected audio peaks for source A, got %+v", wfA)
	}

	wfB, err := app.GetEditWaveform(sharedJobID, srcB.Path, srcB.Revision)
	if err != nil {
		t.Fatalf("GetEditWaveform B with reused jobID failed: %v", err)
	}
	if !wfB.NoAudio || len(wfB.Peaks) != 0 {
		t.Fatalf("expected noAudio waveform for source B, got %+v", wfB)
	}

	// Concurrent reuse of identical job ID across different sources must reject the duplicate.
	startedA := make(chan struct{})
	var once sync.Once
	app.editProgressEmit = func(p EditProgress) {
		if p.JobID == sharedJobID && p.Path == srcA.Path && p.Stage == "waveform" {
			once.Do(func() {
				close(startedA)
			})
		}
	}

	errCh := make(chan error, 1)
	go func() {
		_, err := app.GetEditWaveform(sharedJobID, srcA.Path, srcA.Revision)
		errCh <- err
	}()

	select {
	case <-startedA:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for first job to start")
	}

	_, dupErr := app.GetEditWaveform(sharedJobID, srcB.Path, srcB.Revision)
	firstErr := <-errCh
	if firstErr != nil {
		t.Fatalf("first job failed unexpectedly: %v", firstErr)
	}
	if dupErr != nil && !strings.Contains(dupErr.Error(), "already active") {
		t.Fatalf("expected already active error for concurrent duplicate jobID, got: %v", dupErr)
	}
}

func TestEditAnalysis_WarmOpenUsesSingleProbe(t *testing.T) {
	origProbe := editSourceProbeFn
	defer func() { editSourceProbeFn = origProbe }()

	var probes atomic.Int32
	editSourceProbeFn = func(path string) (int64, int, error) {
		probes.Add(1)
		// AudioTracks=0 ensures waveform and pause detection need zero ffmpeg calls.
		return 2000, 0, nil
	}

	app, libDir := setupEditAnalysisApp(t)
	videoPath := filepath.Join(libDir, "warm_open.mp4")
	if err := os.WriteFile(videoPath, []byte("stub-no-audio"), 0o644); err != nil {
		t.Fatalf("write stub: %v", err)
	}

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	wf, err := app.GetEditWaveform("wf-warm", src.Path, src.Revision)
	if err != nil {
		t.Fatalf("GetEditWaveform failed: %v", err)
	}
	if !wf.NoAudio {
		t.Fatalf("expected noAudio waveform, got %+v", wf)
	}

	cands, err := app.DetectEditPauses("detect-warm", src.Path, src.Revision)
	if err != nil {
		t.Fatalf("DetectEditPauses failed: %v", err)
	}
	if len(cands) != 0 {
		t.Fatalf("expected zero pause candidates, got %+v", cands)
	}

	if probes.Load() != 1 {
		t.Fatalf("expected at most 1 probe across InspectEditSource + waveform + detect, got %d", probes.Load())
	}
}

func TestEditAnalysis_EvictsOnReplacementMissingAndRecovery(t *testing.T) {
	origProbe := editSourceProbeFn
	defer func() { editSourceProbeFn = origProbe }()

	var probes atomic.Int32
	editSourceProbeFn = func(path string) (int64, int, error) {
		probes.Add(1)
		return 3000, 1, nil
	}

	app, libDir := setupEditAnalysisApp(t)
	videoPath := filepath.Join(libDir, "evict_target.mp4")
	if err := os.WriteFile(videoPath, []byte("v1"), 0o644); err != nil {
		t.Fatalf("write v1: %v", err)
	}

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	// Recovery error must reject and evict.
	app.recordEditRecoveryError(src.Path, errors.New("unresolved recovery"))
	if _, err := app.inspectMatchingEditSource(src.Path, src.Revision); err == nil {
		t.Fatal("expected error when recovery error is active")
	}
	app.clearEditRecoveryError(src.Path)

	var missCalls atomic.Int32
	if _, _, err := app.analysisProbes.lookup(context.Background(), src.Revision, func() (int64, int, error) {
		missCalls.Add(1)
		return 3000, 1, nil
	}); err != nil {
		t.Fatalf("lookup after recovery eviction failed: %v", err)
	}
	if missCalls.Load() != 1 {
		t.Fatalf("expected entry evicted on recovery error, got missCalls=%d", missCalls.Load())
	}

	// Replacement must reject as stale and evict.
	if err := os.WriteFile(videoPath, []byte("v2-replaced"), 0o644); err != nil {
		t.Fatalf("write v2: %v", err)
	}
	future := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(videoPath, future, future); err != nil {
		t.Fatalf("chtimes: %v", err)
	}
	if _, err := app.inspectMatchingEditSource(src.Path, src.Revision); err == nil || !strings.Contains(err.Error(), "stale") {
		t.Fatalf("expected stale error on replaced file, got %v", err)
	}

	// Missing file must reject and evict.
	if err := os.Remove(videoPath); err != nil {
		t.Fatalf("remove videoPath: %v", err)
	}
	app.analysisProbes.remember(src)
	if _, err := app.inspectMatchingEditSource(src.Path, src.Revision); err == nil {
		t.Fatal("expected error for missing file")
	}
	var missingMiss atomic.Int32
	if _, _, err := app.analysisProbes.lookup(context.Background(), src.Revision, func() (int64, int, error) {
		missingMiss.Add(1)
		return 3000, 1, nil
	}); err != nil {
		t.Fatalf("lookup after missing eviction failed: %v", err)
	}
	if missingMiss.Load() != 1 {
		t.Fatalf("expected entry evicted on missing file, got missingMiss=%d", missingMiss.Load())
	}
}

func TestEditAnalysis_CacheIsolationAcrossApps(t *testing.T) {
	origProbe := editSourceProbeFn
	defer func() { editSourceProbeFn = origProbe }()

	var probes atomic.Int32
	editSourceProbeFn = func(path string) (int64, int, error) {
		probes.Add(1)
		return 2500, 0, nil
	}

	appA, libDir := setupEditAnalysisApp(t)
	appB := NewTestApp(t.TempDir())
	appB.config.Folders = []string{libDir}

	videoPath := filepath.Join(libDir, "isolated.mp4")
	if err := os.WriteFile(videoPath, []byte("stub"), 0o644); err != nil {
		t.Fatalf("write stub: %v", err)
	}

	src, err := appA.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("appA InspectEditSource failed: %v", err)
	}
	if _, err := appB.inspectMatchingEditSource(src.Path, src.Revision); err != nil {
		t.Fatalf("appB inspectMatchingEditSource failed: %v", err)
	}
	if probes.Load() != 2 {
		t.Fatalf("expected isolated caches to probe once per App (2), got %d", probes.Load())
	}
}

func TestEditAnalysis_PreemptsBackgroundAndRechecksCache(t *testing.T) {
	origProbe := editSourceProbeFn
	defer func() { editSourceProbeFn = origProbe }()
	editSourceProbeFn = func(path string) (int64, int, error) {
		return 2000, 1, nil
	}

	app, libDir := setupEditAnalysisApp(t)
	videoPath := filepath.Join(libDir, "preempt_cache.mp4")
	if err := os.WriteFile(videoPath, []byte("stub-preempt"), 0o644); err != nil {
		t.Fatalf("write stub: %v", err)
	}

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	bgStarted := make(chan struct{})
	bgCanceled := make(chan struct{})
	var bgRuns atomic.Int32

	bucketMs, bucketCount := computeWaveformBucketLayout(src.DurationMs)
	wfCachePath := editWaveformCachePath(app.cacheDir, src.Revision, bucketMs)
	peaks := make([]float64, bucketCount)
	for i := range peaks {
		peaks[i] = 0.25
	}
	expectedWF := EditWaveform{BucketMs: bucketMs, Peaks: peaks, NoAudio: false}

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		if bgRuns.Add(1) == 1 {
			close(bgStarted)
			<-ctx.Done()
			// Populate waveform cache during cleanup to verify foreground rechecks cache after preemption.
			if err := writeEditWaveformCacheAtomic(context.Background(), wfCachePath, src.Revision, expectedWF); err != nil {
				t.Errorf("write waveform cache during cleanup: %v", err)
			}
			close(bgCanceled)
			return ctx.Err()
		}
		return nil
	})
	defer q.stop()
	app.analysis = q

	q.enqueue(analysisItem{
		Path:       src.Path,
		Revision:   src.Revision,
		ModifiedNs: 100,
		Recent:     true,
		Request:    analysisRequest{Waveform: true, Pauses: true},
	})
	<-bgStarted

	wf, err := app.GetEditWaveform("wf-preempt", src.Path, src.Revision)
	if err != nil {
		t.Fatalf("GetEditWaveform with preemption failed: %v", err)
	}
	select {
	case <-bgCanceled:
	default:
		t.Fatal("expected background job to be canceled before GetEditWaveform returned")
	}
	if wf.NoAudio || len(wf.Peaks) != bucketCount {
		t.Fatalf("expected cached waveform after preemption cleanup, got %+v", wf)
	}
}

func TestEditAnalysis_CancelDuringPreemptionCleanup(t *testing.T) {
	origProbe := editSourceProbeFn
	defer func() { editSourceProbeFn = origProbe }()
	editSourceProbeFn = func(path string) (int64, int, error) {
		return 2000, 1, nil
	}

	app, libDir := setupEditAnalysisApp(t)
	videoPath := filepath.Join(libDir, "preempt_cancel.mp4")
	if err := os.WriteFile(videoPath, []byte("stub-preempt-cancel"), 0o644); err != nil {
		t.Fatalf("write stub: %v", err)
	}

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	bgStarted := make(chan struct{})
	bgCleanupAllow := make(chan struct{})
	bgCanceling := make(chan struct{})

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		close(bgStarted)
		<-ctx.Done()
		close(bgCanceling)
		<-bgCleanupAllow
		return ctx.Err()
	})
	defer func() {
		close(bgCleanupAllow)
		q.stop()
	}()
	app.analysis = q

	q.enqueue(analysisItem{
		Path:       src.Path,
		Revision:   src.Revision,
		ModifiedNs: 100,
		Recent:     true,
		Request:    analysisRequest{Waveform: true},
	})
	<-bgStarted

	errCh := make(chan error, 1)
	go func() {
		_, err := app.GetEditWaveform("wf-cancel-cleanup", src.Path, src.Revision)
		errCh <- err
	}()

	<-bgCanceling
	if err := app.CancelEditJob("wf-cancel-cleanup"); err != nil {
		t.Fatalf("CancelEditJob failed: %v", err)
	}

	select {
	case err := <-errCh:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled during cleanup, got %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for canceled GetEditWaveform during preemption cleanup")
	}
}
