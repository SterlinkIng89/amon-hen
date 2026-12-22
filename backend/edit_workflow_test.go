package backend

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

func newWorkflowTestApp(t *testing.T, cacheDir, libDir string) *App {
	t.Helper()
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		t.Fatalf("failed to create cache dir: %v", err)
	}
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatalf("failed to create library dir: %v", err)
	}
	dbPath := filepath.Join(cacheDir, "workflow.db")
	conn, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("failed to open sqlite db: %v", err)
	}
	db := &DB{conn: conn}
	if err := db.migrate(); err != nil {
		_ = conn.Close()
		t.Fatalf("failed to migrate workflow db: %v", err)
	}

	app := NewTestApp(cacheDir)
	app.db = db
	app.config = Config{
		Folders:       []string{libDir},
		VideoMetadata: make(map[string]VideoMeta),
		VideoGames:    make(map[string]string),
	}
	if err := app.saveConfig(); err != nil {
		_ = conn.Close()
		t.Fatalf("failed to save initial workflow config: %v", err)
	}
	t.Cleanup(func() {
		app.stopEditJobs()
		_ = conn.Close()
	})
	return app
}

// generateWorkflowFixture creates a 9-second CFR 30fps MP4 containing:
//   - [0, 3s): moving test pattern (440 Hz tone)
//   - [3, 6s): static green span (880 Hz tone)
//   - [6, 9s): loading-style dark slate span (1320 Hz tone)
func generateWorkflowFixture(t *testing.T, outPath string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		t.Fatalf("mkdir fixture dir: %v", err)
	}

	args := []string{
		"-f", "lavfi", "-i", "testsrc=size=320x240:rate=30:duration=3",
		"-f", "lavfi", "-i", "color=c=0x11aa44:s=320x240:r=30:d=3",
		"-f", "lavfi", "-i", "color=c=0x181820:s=320x240:r=30:d=3",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=3",
		"-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=3",
		"-f", "lavfi", "-i", "sine=frequency=1320:sample_rate=48000:duration=3",
		"-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v];[3:a][4:a][5:a]concat=n=3:v=0:a=1[a]",
		"-map", "[v]",
		"-map", "[a]",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "30",
		"-c:a", "aac", "-b:a", "128k",
		"-movflags", "+faststart",
		outPath,
	}
	runFFmpegFixture(t, args...)
}

func sha256File(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read file for digest %q: %v", path, err)
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func probeMediaSummary(t *testing.T, path string) probeOutputFull {
	t.Helper()
	cmd := exec.Command("ffprobe",
		"-v", "error",
		"-show_streams",
		"-show_format",
		"-of", "json",
		path,
	)
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("ffprobe %q failed: %v", path, err)
	}
	var parsed probeOutputFull
	if err := json.Unmarshal(out, &parsed); err != nil {
		t.Fatalf("parse ffprobe JSON for %q: %v", path, err)
	}
	return parsed
}

func countTopLevelVideos(t *testing.T, dir string) int {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("readdir %q: %v", dir, err)
	}
	count := 0
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		ext := strings.ToLower(filepath.Ext(entry.Name()))
		if ext == ".mp4" || ext == ".mkv" || ext == ".mov" || ext == ".webm" {
			count++
		}
	}
	return count
}

func findBackupFileForSource(t *testing.T, srcPath string) string {
	t.Helper()
	wsDir, _, err := editOriginalWorkspaceForLookup(srcPath)
	if err != nil {
		t.Fatalf("editOriginalWorkspaceForLookup(%q): %v", srcPath, err)
	}
	if wsDir == "" {
		t.Fatalf("expected backup workspace for %q", srcPath)
	}
	manifest, found, err := readEditOriginalManifest(wsDir)
	if err != nil || !found {
		t.Fatalf("readEditOriginalManifest(%q): found=%v err=%v", wsDir, found, err)
	}
	return manifest.OriginalPath
}

func countAudioStreams(info probeOutputFull) int {
	count := 0
	for _, s := range info.Streams {
		if s.CodecType == "audio" {
			count++
		}
	}
	return count
}

func assertApproxDurationMs(t *testing.T, label string, gotMs, wantMs, toleranceMs int64) {
	t.Helper()
	diff := gotMs - wantMs
	if diff < 0 {
		diff = -diff
	}
	if diff > toleranceMs {
		t.Fatalf("%s duration mismatch: got %dms, want %dms (±%dms)", label, gotMs, wantMs, toleranceMs)
	}
}

func TestEditWorkflow(t *testing.T) {
	requireFFmpegAndFFprobe(t)

	t.Run("PreciseSaveSecondEditRestartAndRestore", func(t *testing.T) {
		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)

		videoPath := filepath.Join(libDir, "session-ep3.mp4")
		generateWorkflowFixture(t, videoPath)

		origTime := time.Date(2026, 6, 15, 19, 30, 0, 0, time.UTC)
		if err := os.Chtimes(videoPath, origTime, origTime); err != nil {
			t.Fatalf("chtimes: %v", err)
		}
		origDigest := sha256File(t, videoPath)

		src, err := app.InspectEditSource(videoPath)
		if err != nil {
			t.Fatalf("InspectEditSource failed: %v", err)
		}
		videoPath = src.Path
		app.config.VideoMetadata[videoPath] = VideoMeta{
			Game:           "Hades",
			YouTubeTitle:   "Hades - Episode 3",
			Episode:        3,
			ContentType:  "vod",
			DurationSecs: 9,
			YouTubeID:    "yt-orig-390",
		}
		app.config.VideoGames[videoPath] = "Hades"
		if err := app.saveConfig(); err != nil {
			t.Fatalf("saveConfig: %v", err)
		}

		initialCount := countTopLevelVideos(t, libDir)
		if src.HasOriginal {
			t.Fatalf("expected HasOriginal=false before first edit")
		}
		if src.AudioTracks != 1 {
			t.Fatalf("expected 1 audio track, got %d", src.AudioTracks)
		}
		assertApproxDurationMs(t, "initial source", src.DurationMs, 9000, 200)

		// Pass 1: precise save removing static middle [3000, 6000)
		res1, err := app.SaveVideoEdit("wf-save-1", EditRequest{
			Path:     videoPath,
			Revision: src.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 3000, EndMs: 6000}},
		})
		if err != nil {
			t.Fatalf("first SaveVideoEdit failed: %v", err)
		}
		if !res1.HasOriginal {
			t.Fatalf("expected HasOriginal=true after first save")
		}
		assertApproxDurationMs(t, "after first save", res1.DurationMs, 6000, 250)

		probe1 := probeMediaSummary(t, videoPath)
		if countAudioStreams(probe1) != 1 {
			t.Fatalf("expected 1 audio stream after first save, got %d", countAudioStreams(probe1))
		}
		backupPath := findBackupFileForSource(t, videoPath)
		if gotBackupDigest := sha256File(t, backupPath); gotBackupDigest != origDigest {
			t.Fatalf("backup digest mismatch after first save: got %s, want %s", gotBackupDigest, origDigest)
		}
		meta1 := app.config.VideoMetadata[videoPath]
		if meta1.Episode != 3 || meta1.YouTubeID != "yt-orig-390" || meta1.ContentType != "vod" {
			t.Fatalf("metadata identity changed after first save: %+v", meta1)
		}
		if info, err := os.Stat(videoPath); err != nil || info.ModTime().UnixNano() != origTime.UnixNano() {
			t.Fatalf("mtime not preserved after first save: err=%v", err)
		}
		if gotCount := countTopLevelVideos(t, libDir); gotCount != initialCount {
			t.Fatalf("expected %d top-level videos after first save, got %d", initialCount, gotCount)
		}

		// Pass 2: second precise save removing [0, 1500)
		res2, err := app.SaveVideoEdit("wf-save-2", EditRequest{
			Path:     videoPath,
			Revision: res1.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 0, EndMs: 1500}},
		})
		if err != nil {
			t.Fatalf("second SaveVideoEdit failed: %v", err)
		}
		assertApproxDurationMs(t, "after second save", res2.DurationMs, 4500, 250)

		// Original backup MUST remain untouched bytes from the very first recording.
		if gotBackupDigest := sha256File(t, backupPath); gotBackupDigest != origDigest {
			t.Fatalf("original backup altered after second save: got %s, want %s", gotBackupDigest, origDigest)
		}
		meta2 := app.config.VideoMetadata[videoPath]
		if meta2.Episode != 3 || meta2.YouTubeID != "yt-orig-390" || meta2.ContentType != "vod" {
			t.Fatalf("metadata identity changed after second save: %+v", meta2)
		}
		if gotCount := countTopLevelVideos(t, libDir); gotCount != initialCount {
			t.Fatalf("expected %d top-level videos after second save, got %d", initialCount, gotCount)
		}

		// Simulate restart with a fresh App instance loading the same config and running recovery.
		app2 := newWorkflowTestApp(t, cacheDir, libDir)
		app2.config.VideoMetadata = map[string]VideoMeta{videoPath: meta2}
		if err := app2.saveConfig(); err != nil {
			t.Fatalf("app2 saveConfig: %v", err)
		}
		if err := app2.recoverVideoEdits(); err != nil {
			t.Fatalf("recoverVideoEdits after restart failed: %v", err)
		}
		srcRestart, err := app2.InspectEditSource(videoPath)
		if err != nil {
			t.Fatalf("InspectEditSource after restart failed: %v", err)
		}
		if !srcRestart.HasOriginal {
			t.Fatalf("expected HasOriginal=true after restart")
		}
		if srcRestart.Revision != res2.Revision {
			t.Fatalf("revision mismatch after restart: got %s, want %s", srcRestart.Revision, res2.Revision)
		}

		// Restore original recording.
		restored, err := app2.RestoreVideoOriginal("wf-restore-1", videoPath, srcRestart.Revision)
		if err != nil {
			t.Fatalf("RestoreVideoOriginal failed: %v", err)
		}
		assertApproxDurationMs(t, "after restore", restored.DurationMs, 9000, 200)
		if gotRestoredDigest := sha256File(t, videoPath); gotRestoredDigest != origDigest {
			t.Fatalf("restored bytes mismatch: got %s, want %s", gotRestoredDigest, origDigest)
		}
		if gotBackupDigest := sha256File(t, backupPath); gotBackupDigest != origDigest {
			t.Fatalf("backup altered after restore: got %s, want %s", gotBackupDigest, origDigest)
		}
		if info, err := os.Stat(videoPath); err != nil || info.ModTime().UnixNano() != origTime.UnixNano() {
			t.Fatalf("mtime not preserved after restore: err=%v", err)
		}
		finalCount := countTopLevelVideos(t, libDir)
		if finalCount != initialCount {
			t.Fatalf("expected %d top-level videos after restore, got %d", initialCount, finalCount)
		}

		t.Logf("workflow durations: initial=%dms pass1=%dms pass2=%dms restored=%dms files=%d",
			src.DurationMs, res1.DurationMs, res2.DurationMs, restored.DurationMs, finalCount)
	})

	t.Run("CancelSaveLeavesSourceAndBackupUntouched", func(t *testing.T) {
		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)

		videoPath := filepath.Join(libDir, "cancel-target.mp4")
		generateWorkflowFixture(t, videoPath)
		origDigest := sha256File(t, videoPath)

		src, err := app.InspectEditSource(videoPath)
		if err != nil {
			t.Fatalf("InspectEditSource failed: %v", err)
		}

		var cancelOnce sync.Once
		app.editProgressEmit = func(p EditProgress) {
			if p.JobID == "wf-cancel-1" && p.Stage == "render" {
				cancelOnce.Do(func() {
					_ = app.CancelEditJob(p.JobID)
				})
			}
		}

		_, err = app.SaveVideoEdit("wf-cancel-1", EditRequest{
			Path:     src.Path,
			Revision: src.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 2000, EndMs: 4000}},
		})
		if err == nil {
			t.Fatalf("expected canceled SaveVideoEdit to return an error")
		}
		if got := sha256File(t, videoPath); got != origDigest {
			t.Fatalf("source bytes changed after canceled save: got %s, want %s", got, origDigest)
		}
		wsDir, _, lookupErr := editOriginalWorkspaceForLookup(videoPath)
		if lookupErr != nil || wsDir == "" {
			return
		}
		entries, readErr := os.ReadDir(wsDir)
		if readErr != nil {
			t.Fatalf("read workspace after cancel: %v", readErr)
		}
		for _, e := range entries {
			if strings.HasPrefix(e.Name(), editStagedPrefix) {
				t.Fatalf("expected no lingering staged file after cancel, found %q", e.Name())
			}
		}
	})

	t.Run("DualAudioAndNoAudioFixtures", func(t *testing.T) {
		for _, tc := range []struct {
			name        string
			audioTracks int
		}{
			{name: "DualAudio", audioTracks: 2},
			{name: "NoAudio", audioTracks: 0},
		} {
			t.Run(tc.name, func(t *testing.T) {
				tmpDir := t.TempDir()
				cacheDir := filepath.Join(tmpDir, "cache")
				libDir := filepath.Join(tmpDir, "library")
				app := newWorkflowTestApp(t, cacheDir, libDir)

				videoPath := filepath.Join(libDir, tc.name+".mp4")
				generateThreeSceneFixture(t, videoPath, tc.audioTracks)

				src, err := app.InspectEditSource(videoPath)
				if err != nil {
					t.Fatalf("InspectEditSource failed: %v", err)
				}
				if src.AudioTracks != tc.audioTracks {
					t.Fatalf("expected %d audio tracks, got %d", tc.audioTracks, src.AudioTracks)
				}

				res, err := app.SaveVideoEdit("wf-"+tc.name, EditRequest{
					Path:     src.Path,
					Revision: src.Revision,
					Mode:     "precise",
					Removed:  []EditRange{{StartMs: 2000, EndMs: 4000}},
				})
				if err != nil {
					t.Fatalf("SaveVideoEdit failed for %s: %v", tc.name, err)
				}
				assertApproxDurationMs(t, tc.name, res.DurationMs, 4000, 250)

				probe := probeMediaSummary(t, videoPath)
				if got := countAudioStreams(probe); got != tc.audioTracks {
					t.Fatalf("%s audio track count mismatch: got %d, want %d", tc.name, got, tc.audioTracks)
				}
			})
		}
	})

	t.Run("UnsupportedFastModeReturnsPreciseRequired", func(t *testing.T) {
		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)

		videoPath := filepath.Join(libDir, "aac-fast.mp4")
		generateWorkflowFixture(t, videoPath)
		origDigest := sha256File(t, videoPath)

		src, err := app.InspectEditSource(videoPath)
		if err != nil {
			t.Fatalf("InspectEditSource failed: %v", err)
		}

		_, err = app.SaveVideoEdit("wf-fast-fallback", EditRequest{
			Path:     src.Path,
			Revision: src.Revision,
			Mode:     "fast",
			Removed:  []EditRange{{StartMs: 3000, EndMs: 6000}},
		})
		if !errors.Is(err, errPreciseRequired) {
			t.Fatalf("expected errPreciseRequired for unsupported Fast mode, got: %v", err)
		}
		if got := sha256File(t, videoPath); got != origDigest {
			t.Fatalf("source bytes modified after rejected Fast edit")
		}
	})

	t.Run("MissingBackupFailsRestoreSafely", func(t *testing.T) {
		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)

		videoPath := filepath.Join(libDir, "missing-backup.mp4")
		generateWorkflowFixture(t, videoPath)

		src, err := app.InspectEditSource(videoPath)
		if err != nil {
			t.Fatalf("InspectEditSource failed: %v", err)
		}
		res, err := app.SaveVideoEdit("wf-missing-backup-save", EditRequest{
			Path:     src.Path,
			Revision: src.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 3000, EndMs: 6000}},
		})
		if err != nil {
			t.Fatalf("SaveVideoEdit failed: %v", err)
		}
		editedDigest := sha256File(t, videoPath)

		backupPath := findBackupFileForSource(t, videoPath)
		if err := os.Remove(backupPath); err != nil {
			t.Fatalf("remove backup failed: %v", err)
		}

		_, err = app.RestoreVideoOriginal("wf-missing-backup-restore", src.Path, res.Revision)
		if err == nil {
			t.Fatalf("expected RestoreVideoOriginal to fail when backup file is missing")
		}
		if got := sha256File(t, videoPath); got != editedDigest {
			t.Fatalf("edited primary file changed after failed restore")
		}
	})

	t.Run("InterruptedUploadGuardBlocksEdit", func(t *testing.T) {
		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)

		videoPath := filepath.Join(libDir, "uploading-session.mp4")
		generateWorkflowFixture(t, videoPath)

		src, err := app.InspectEditSource(videoPath)
		if err != nil {
			t.Fatalf("InspectEditSource failed: %v", err)
		}

		if err := app.db.SaveUploadSession(UploadSession{
			VideoPath:  videoPath,
			UploadURL:  "https://example.invalid/upload",
			TotalBytes: src.Size,
			Status:     "interrupted",
			UpdatedAt:  time.Now().Unix(),
		}); err != nil {
			t.Fatalf("SaveUploadSession failed: %v", err)
		}

		_, err = app.SaveVideoEdit("wf-upload-guard", EditRequest{
			Path:     src.Path,
			Revision: src.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
		})
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "interrupted") {
			t.Fatalf("expected interrupted upload guard error, got: %v", err)
		}
	})

	t.Run("CreateVideoClipStillCreatesSeparateOutput", func(t *testing.T) {
		tmpDir := t.TempDir()
		cacheDir := filepath.Join(tmpDir, "cache")
		libDir := filepath.Join(tmpDir, "library")
		app := newWorkflowTestApp(t, cacheDir, libDir)

		videoPath := filepath.Join(libDir, "parent-vod.mp4")
		generateWorkflowFixture(t, videoPath)
		origDigest := sha256File(t, videoPath)

		clipPath, err := app.CreateVideoClip(videoPath, 1.0, 3.0, "Workflow Highlight")
		if err != nil {
			t.Fatalf("CreateVideoClip failed: %v", err)
		}
		if sameEditPath(clipPath, videoPath) {
			t.Fatalf("expected clip output to be separate from source recording")
		}
		if got := sha256File(t, videoPath); got != origDigest {
			t.Fatalf("source recording changed after clip creation")
		}
		dur, err := app.GetVideoDuration(clipPath)
		if err != nil {
			t.Fatalf("GetVideoDuration(clip) failed: %v", err)
		}
		if math.Abs(dur-2.0) > 1.5 {
			t.Fatalf("unexpected clip duration: %.2fs", dur)
		}
		if countTopLevelVideos(t, libDir) != 2 {
			t.Fatalf("expected parent + clip = 2 top-level videos, got %d", countTopLevelVideos(t, libDir))
		}
	})
}

func TestEditWorkflowCancelContext(t *testing.T) {
	// Ensure context cancellation propagates cleanly through edit job error handling.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := setEditJobStage(ctx, "render", 10); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
}
