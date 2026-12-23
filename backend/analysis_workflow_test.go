package backend

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// generateAnalysisWorkflowMainFixture creates a 270s low-res H.264 MP4 with:
//   - [0, 5s): motion (testsrc)
//   - [5, 130s): 125s static non-black green span
//   - [130, 140s): 10s motion separator (testsrc)
//   - [140, 265s): 125s static non-black blue span
//   - [265, 270s): 5s motion tail (testsrc)
//   - first-track AAC audio throughout.
func generateAnalysisWorkflowMainFixture(t *testing.T, outPath string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		t.Fatalf("mkdir fixture dir: %v", err)
	}
	args := []string{
		"-f", "lavfi", "-i", "testsrc=size=160x120:rate=5:duration=5",
		"-f", "lavfi", "-i", "color=c=0x11aa44:s=160x120:r=5:d=125",
		"-f", "lavfi", "-i", "testsrc=size=160x120:rate=5:duration=10",
		"-f", "lavfi", "-i", "color=c=0x2266cc:s=160x120:r=5:d=125",
		"-f", "lavfi", "-i", "testsrc=size=160x120:rate=5:duration=5",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=270",
		"-filter_complex", "[0:v][1:v][2:v][3:v][4:v]concat=n=5:v=1:a=0[v]",
		"-map", "[v]",
		"-map", "5:a:0",
		"-c:v", "libx264", "-preset", "ultrafast", "-crf", "35", "-pix_fmt", "yuv420p", "-g", "10",
		"-c:a", "aac", "-b:a", "32k",
		"-movflags", "+faststart",
		outPath,
	}
	runFFmpegFixture(t, args...)
}

func generateShortAudioFixture(t *testing.T, outPath string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		t.Fatalf("mkdir fixture dir: %v", err)
	}
	args := []string{
		"-f", "lavfi", "-i", "testsrc=size=160x120:rate=5:duration=5",
		"-f", "lavfi", "-i", "sine=frequency=520:sample_rate=48000:duration=5",
		"-map", "0:v:0",
		"-map", "1:a:0",
		"-c:v", "libx264", "-preset", "ultrafast", "-crf", "35", "-pix_fmt", "yuv420p", "-g", "10",
		"-c:a", "aac", "-b:a", "32k",
		"-movflags", "+faststart",
		outPath,
	}
	runFFmpegFixture(t, args...)
}

func generateNoAudioFixture(t *testing.T, outPath string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		t.Fatalf("mkdir fixture dir: %v", err)
	}
	args := []string{
		"-f", "lavfi", "-i", "color=c=0x337755:s=160x120:r=5:d=6",
		"-map", "0:v:0",
		"-an",
		"-c:v", "libx264", "-preset", "ultrafast", "-crf", "35", "-pix_fmt", "yuv420p", "-g", "10",
		"-movflags", "+faststart",
		outPath,
	}
	runFFmpegFixture(t, args...)
}

func attachTestAnalysisService(t *testing.T, app *App) *analysisService {
	t.Helper()
	svc := newAnalysisService(app)
	svc.quietPeriod = 10 * time.Millisecond
	svc.busyCheckInterval = 15 * time.Millisecond
	svc.stabilityInterval = 10 * time.Millisecond
	svc.stabilitySamples = 2
	svc.reconcileInterval = 200 * time.Millisecond
	app.analysisService = svc
	app.analysis = svc.queue
	t.Cleanup(func() {
		svc.stop()
	})
	return svc
}

func waitForAnalysisCondition(t *testing.T, timeout time.Duration, desc string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("timed out after %v waiting for %s", timeout, desc)
}

func TestAnalysisWorkflow(t *testing.T) {
	t.Run("RealMediaDisabledToEnableRestartAndSaveRestore", func(t *testing.T) {
		requireFFmpegAndFFprobe(t)

		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)

		mainPath := filepath.Join(libDir, "long-two-pauses.mp4")
		shortPath := filepath.Join(libDir, "short-clip.mp4")
		noAudioPath := filepath.Join(libDir, "no-audio.mp4")
		generateAnalysisWorkflowMainFixture(t, mainPath)
		generateShortAudioFixture(t, shortPath)
		generateNoAudioFixture(t, noAudioPath)

		origTime := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
		if err := os.Chtimes(mainPath, origTime, origTime); err != nil {
			t.Fatalf("chtimes main: %v", err)
		}
		origDigest := sha256File(t, mainPath)

		canonMain, err := canonicalizePath(mainPath)
		if err != nil {
			t.Fatalf("canonicalize main: %v", err)
		}
		protectedMeta := VideoMeta{
			Game:         "Hollow Knight",
			YouTubeTitle: "Hollow Knight - Session 1",
			Episode:      7,
			ContentType:  "vod",
			DurationSecs: 270,
			YouTubeID:    "yt-analysis-428",
		}
		app.config.VideoMetadata[canonMain] = protectedMeta
		app.config.VideoGames[canonMain] = "Hollow Knight"
		if err := app.saveConfig(); err != nil {
			t.Fatalf("saveConfig: %v", err)
		}

		svc := attachTestAnalysisService(t, app)

		// 1. Before svc.start(), in-memory settings start zeroed; reloadSettings loads enabled defaults.
		if _, err := svc.reloadSettings(); err != nil {
			t.Fatalf("reloadSettings failed: %v", err)
		}
		if st := app.GetAnalysisStatus(); !st.Settings.Waveform || !st.Settings.Pauses || st.Settings.Paused {
			t.Fatalf("expected initial settings enabled by default, got %+v", st)
		}

		// 2. Explicitly enable both waveform and pause detection.
		if err := app.SetAnalysisSettings(AnalysisSettings{
			Waveform: true,
			Pauses:   true,
			Paused:   false,
		}); err != nil {
			t.Fatalf("SetAnalysisSettings failed: %v", err)
		}

		// Advance clock past quietPeriod so real discovery runs immediately.
		svc.start()
		// Duplicate observations must coalesce into a single revision entry.
		svc.observe(mainPath)
		svc.observe(mainPath)
		svc.observe(shortPath)
		svc.observe(noAudioPath)
		svc.nowFn = func() time.Time { return time.Now().Add(30 * time.Second) }
		svc.signalWake()

		waitForAnalysisCondition(t, 45*time.Second, "main, short, and no-audio analysis rows ready/indexed", func() bool {
			rows, err := app.GetAnalysisRows([]string{mainPath, shortPath, noAudioPath})
			if err != nil || len(rows) != 3 {
				return false
			}
			mainReady := rows[0].HasWaveform && rows[0].HasPauses && rows[0].State == "ready"
			shortReady := rows[1].HasWaveform
			return mainReady && shortReady
		})

		rows, err := app.GetAnalysisRows([]string{mainPath, shortPath, noAudioPath})
		if err != nil {
			t.Fatalf("GetAnalysisRows failed: %v", err)
		}
		mainRow := rows[0]
		shortRow := rows[1]
		noAudioRow := rows[2]

		if mainRow.State != "ready" || !mainRow.HasWaveform || !mainRow.HasPauses {
			t.Fatalf("expected main row ready with waveform and pauses, got %+v", mainRow)
		}
		if mainRow.PauseCount < 2 {
			t.Fatalf("expected at least 2 detected static spans in main fixture, got %+v", mainRow)
		}
		if !shortRow.HasWaveform || shortRow.HasPauses {
			t.Fatalf("expected short clip to have waveform only (no pause detection), got %+v", shortRow)
		}
		if noAudioRow.HasWaveform {
			t.Fatalf("expected no-audio clip to skip waveform, got %+v", noAudioRow)
		}

		// Duplicate observations should not create duplicate queue entries for mainPath.
		svc.queue.mu.Lock()
		mainEntries := 0
		for key := range svc.queue.entries {
			if strings.EqualFold(key.path, canonMain) {
				mainEntries++
			}
		}
		svc.queue.mu.Unlock()
		if mainEntries != 1 {
			t.Fatalf("expected exactly 1 queue entry for main fixture, got %d", mainEntries)
		}

		// Verify GetCachedPauses hits for exact revision without spawning FFmpeg.
		cachedBefore, err := app.GetCachedPauses(mainPath, mainRow.Revision)
		if err != nil {
			t.Fatalf("GetCachedPauses failed: %v", err)
		}
		if !cachedBefore.Hit || len(cachedBefore.Items) < 2 {
			t.Fatalf("expected cached pause hit with >=2 items, got %+v", cachedBefore)
		}
		savedRev := mainRow.Revision

		// 3. Simulate restart with a new App instance over the same cache & library.
		svc.stop()
		app2 := newWorkflowTestApp(t, cacheDir, libDir)
		svc2 := attachTestAnalysisService(t, app2)
		loadedSettings, err := svc2.reloadSettings()
		if err != nil {
			t.Fatalf("reloadSettings after restart failed: %v", err)
		}
		if !loadedSettings.Waveform || !loadedSettings.Pauses || loadedSettings.Paused {
			t.Fatalf("expected persisted enabled settings after restart, got %+v", loadedSettings)
		}

		var restartProbes atomic.Int32
		svc2.probeFn = func(ctx context.Context, path string) (int64, int, error) {
			restartProbes.Add(1)
			return 0, 0, fmt.Errorf("unexpected probe during cache-only lookup")
		}

		rowsAfter, err := app2.GetAnalysisRows([]string{mainPath})
		if err != nil {
			t.Fatalf("GetAnalysisRows after restart failed: %v", err)
		}
		if rowsAfter[0].Revision != savedRev || !rowsAfter[0].HasWaveform || !rowsAfter[0].HasPauses {
			t.Fatalf("expected cache identity preserved after restart: before=%s after=%+v", savedRev, rowsAfter[0])
		}
		cachedAfter, err := app2.GetCachedPauses(mainPath, savedRev)
		if err != nil {
			t.Fatalf("GetCachedPauses after restart failed: %v", err)
		}
		if !cachedAfter.Hit || len(cachedAfter.Items) != len(cachedBefore.Items) {
			t.Fatalf("expected cached pauses preserved after restart: before=%d after=%+v", len(cachedBefore.Items), cachedAfter)
		}
		if restartProbes.Load() != 0 {
			t.Fatalf("expected zero probes on cache-only restart reads, got %d", restartProbes.Load())
		}

		// 4. Save an edit removing the first detected suggestion and verify stale-cache protection.
		firstCut := cachedAfter.Items[0]
		srcBeforeEdit, err := app2.InspectEditSource(mainPath)
		if err != nil {
			t.Fatalf("InspectEditSource failed: %v", err)
		}
		app2.config.VideoMetadata[canonMain] = protectedMeta
		app2.config.VideoGames[canonMain] = "Hollow Knight"
		if err := app2.saveConfig(); err != nil {
			t.Fatalf("saveConfig app2: %v", err)
		}

		resEdit, err := app2.SaveVideoEdit("analysis-wf-save", EditRequest{
			Path:     srcBeforeEdit.Path,
			Revision: srcBeforeEdit.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: firstCut.StartMs, EndMs: firstCut.EndMs}},
		})
		if err != nil {
			t.Fatalf("SaveVideoEdit failed: %v", err)
		}
		if !resEdit.HasOriginal {
			t.Fatalf("expected HasOriginal=true after save")
		}
		// Original digest preserved in backup.
		backupPath := findBackupFileForSource(t, srcBeforeEdit.Path)
		if gotBackupDigest := sha256File(t, backupPath); gotBackupDigest != origDigest {
			t.Fatalf("backup digest mismatch: got %s want %s", gotBackupDigest, origDigest)
		}
		// Unrelated metadata preserved.
		metaAfterSave := app2.config.VideoMetadata[canonMain]
		if metaAfterSave.Episode != 7 || metaAfterSave.YouTubeID != "yt-analysis-428" || metaAfterSave.ContentType != "vod" {
			t.Fatalf("unrelated metadata changed after save: %+v", metaAfterSave)
		}
		// Obsolete revision is rejected.
		if _, err := app2.GetCachedPauses(mainPath, savedRev); err == nil {
			t.Fatalf("expected stale revision error for pre-edit revision %s", savedRev)
		}
		// New edited revision has no obsolete pause cache hit.
		cachedEdited, err := app2.GetCachedPauses(mainPath, resEdit.Revision)
		if err != nil {
			t.Fatalf("GetCachedPauses edited revision failed: %v", err)
		}
		if cachedEdited.Hit {
			t.Fatalf("expected edited revision cache miss, got %+v", cachedEdited)
		}

		// 5. Restore original and verify exact digest recovery.
		resRestore, err := app2.RestoreVideoOriginal("analysis-wf-restore", resEdit.Path, resEdit.Revision)
		if err != nil {
			t.Fatalf("RestoreVideoOriginal failed: %v", err)
		}
		if gotRestoredDigest := sha256File(t, resRestore.Path); gotRestoredDigest != origDigest {
			t.Fatalf("restored digest mismatch: got %s want %s", gotRestoredDigest, origDigest)
		}
		metaAfterRestore := app2.config.VideoMetadata[canonMain]
		if metaAfterRestore.Episode != 7 || metaAfterRestore.YouTubeID != "yt-analysis-428" {
			t.Fatalf("unrelated metadata changed after restore: %+v", metaAfterRestore)
		}
	})

	t.Run("CancelPauseResumeAndRemovedRoot", func(t *testing.T) {
		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)
		svc := attachTestAnalysisService(t, app)

		videoPath := filepath.Join(libDir, "cancel-target.mp4")
		if err := os.WriteFile(videoPath, []byte("synthetic-cancel-bytes"), 0o644); err != nil {
			t.Fatalf("write fixture: %v", err)
		}

		started := make(chan struct{}, 1)
		canceled := make(chan struct{}, 1)
		svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
			return editPauseMinDurationMs * 2, 1, nil
		}
		svc.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
			select {
			case started <- struct{}{}:
			default:
			}
			<-ctx.Done()
			select {
			case canceled <- struct{}{}:
			default:
			}
			return ctx.Err()
		}

		if err := app.SetAnalysisSettings(AnalysisSettings{Waveform: true, Pauses: true, Paused: false}); err != nil {
			t.Fatalf("SetAnalysisSettings: %v", err)
		}

		// Queue directly for deterministic cancellation during active work.
		info, err := os.Stat(videoPath)
		if err != nil {
			t.Fatalf("stat: %v", err)
		}
		canon, err := canonicalizePath(videoPath)
		if err != nil {
			t.Fatalf("canonicalize videoPath: %v", err)
		}
		rev := editSourceRevision(canon, info.Size(), info.ModTime().UnixNano())
		svc.queue.enqueue(analysisItem{
			Path:       canon,
			Revision:   rev,
			ModifiedNs: info.ModTime().UnixNano(),
			Request:    analysisRequest{Waveform: true, Pauses: true},
		})

		select {
		case <-started:
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for background job start")
		}

		if err := app.ControlAnalysis("cancel"); err != nil {
			t.Fatalf("ControlAnalysis cancel failed: %v", err)
		}
		select {
		case <-canceled:
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for background job cancellation")
		}
		waitForAnalysisCondition(t, 3*time.Second, "paused state after cancel", func() bool {
			st := app.GetAnalysisStatus()
			return st.State == "paused" && st.Settings.Paused
		})

		// Pause / resume transitions.
		if err := app.ControlAnalysis("resume"); err != nil {
			t.Fatalf("ControlAnalysis resume failed: %v", err)
		}
		if st := app.GetAnalysisStatus(); st.Settings.Paused {
			t.Fatalf("expected paused=false after resume, got %+v", st)
		}
		if err := app.ControlAnalysis("pause"); err != nil {
			t.Fatalf("ControlAnalysis pause failed: %v", err)
		}
		if st := app.GetAnalysisStatus(); st.State != "paused" || !st.Settings.Paused {
			t.Fatalf("expected paused state after pause, got %+v", st)
		}

		// Removing root marks rows missing cleanly without error.
		app.configMu.Lock()
		app.config.Folders = []string{}
		app.configMu.Unlock()
		rows, err := app.GetAnalysisRows([]string{videoPath})
		if err != nil {
			t.Fatalf("GetAnalysisRows after root removal failed: %v", err)
		}
		if len(rows) != 1 || rows[0].State != "missing" {
			t.Fatalf("expected missing row after root removal, got %+v", rows)
		}
	})

	t.Run("Schedule62ItemsWith16VisualEligible", func(t *testing.T) {
		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)
		svc := attachTestAnalysisService(t, app)

		const totalItems = 62
		const visualEligible = 16
		var mu sync.Mutex
		visualPaths := make(map[string]bool)
		var processed atomic.Int32
		var visualRuns atomic.Int32

		paths := make([]string, totalItems)
		for i := 0; i < totalItems; i++ {
			p := filepath.Join(libDir, fmt.Sprintf("item-%02d.mp4", i))
			if err := os.WriteFile(p, []byte(fmt.Sprintf("fixture-%02d", i)), 0o644); err != nil {
				t.Fatalf("write item %d: %v", i, err)
			}
			canon, err := canonicalizePath(p)
			if err != nil {
				t.Fatalf("canonicalize item %d: %v", i, err)
			}
			paths[i] = canon
			if i < visualEligible {
				visualPaths[strings.ToLower(canon)] = true
			}
		}

		svc.probeFn = func(ctx context.Context, path string) (int64, int, error) {
			mu.Lock()
			isVisual := visualPaths[strings.ToLower(path)]
			mu.Unlock()
			if isVisual {
				return editPauseMinDurationMs * 2, 1, nil
			}
			return 5000, 1, nil
		}
		svc.prepareFn = func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
			processed.Add(1)
			if req.Pauses {
				visualRuns.Add(1)
			}
			progress(100)
			return nil
		}

		if err := app.SetAnalysisSettings(AnalysisSettings{Waveform: true, Pauses: true, Paused: false}); err != nil {
			t.Fatalf("SetAnalysisSettings: %v", err)
		}

		for i, canon := range paths {
			info, err := os.Stat(canon)
			if err != nil {
				t.Fatalf("stat item %d: %v", i, err)
			}
			req := analysisRequest{Waveform: true, Pauses: i < visualEligible}
			svc.queue.enqueue(analysisItem{
				Path:       canon,
				Revision:   editSourceRevision(canon, info.Size(), info.ModTime().UnixNano()),
				ModifiedNs: info.ModTime().UnixNano(),
				Request:    req,
			})
		}

		waitForAnalysisCondition(t, 15*time.Second, "all 62 scheduled items processed", func() bool {
			return processed.Load() == totalItems
		})

		if got := visualRuns.Load(); got != visualEligible {
			t.Fatalf("expected %d visual-eligible runs, got %d", visualEligible, got)
		}
		st := app.GetAnalysisStatus()
		if st.Failed != 0 || st.Completed != totalItems {
			t.Fatalf("expected completed=%d failed=0, got %+v", totalItems, st)
		}
	})
}
