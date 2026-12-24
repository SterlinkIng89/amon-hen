package backend

import (
	"context"
	"errors"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func makeFixtureEditSource(t *testing.T, path string, revision string) EditSource {
	t.Helper()
	app := &App{}
	durMs, tracks, err := app.probeEditSourceWithLimit(path)
	if err != nil {
		t.Fatalf("probe fixture %s: %v", path, err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat fixture %s: %v", path, err)
	}
	return EditSource{
		Path:        path,
		Revision:    revision,
		DurationMs:  durMs,
		Size:        info.Size(),
		AudioTracks: tracks,
	}
}

func assertWaveformsEqual(t *testing.T, got, want EditWaveform) {
	t.Helper()
	if got.BucketMs != want.BucketMs {
		t.Fatalf("bucketMs = %d, want %d", got.BucketMs, want.BucketMs)
	}
	if got.NoAudio != want.NoAudio {
		t.Fatalf("noAudio = %v, want %v", got.NoAudio, want.NoAudio)
	}
	if len(got.Peaks) != len(want.Peaks) {
		t.Fatalf("peaks len = %d, want %d", len(got.Peaks), len(want.Peaks))
	}
	for i := range got.Peaks {
		if math.Abs(got.Peaks[i]-want.Peaks[i]) > 1e-12 {
			t.Fatalf("peak[%d] = %.15f, want %.15f", i, got.Peaks[i], want.Peaks[i])
		}
	}
}

func assertNoSpoolDirsLeft(t *testing.T, cacheDir string) {
	t.Helper()
	entries, err := os.ReadDir(cacheDir)
	if err != nil {
		t.Fatalf("read cacheDir: %v", err)
	}
	for _, entry := range entries {
		if len(entry.Name()) >= len(analysisSpoolDirPrefix) && entry.Name()[:len(analysisSpoolDirPrefix)] == analysisSpoolDirPrefix {
			t.Fatalf("leaked spool dir: %s", entry.Name())
		}
	}
}

func TestAnalysisExtractMatchesIndependentPaths(t *testing.T) {
	requireFFmpeg(t)

	fixtures := []struct {
		name  string
		build func(t *testing.T, dir string) string
	}{
		{
			name: "mp4_standard",
			build: func(t *testing.T, dir string) string {
				out := filepath.Join(dir, "standard.mp4")
				generateTestVideoWithAudio(t, out, "sine=frequency=440:sample_rate=16000", 5.0)
				return out
			},
		},
		{
			name: "mkv_standard",
			build: func(t *testing.T, dir string) string {
				out := filepath.Join(dir, "standard.mkv")
				generateTestVideoWithAudio(t, out, "sine=frequency=660:sample_rate=16000", 5.0)
				return out
			},
		},
		{
			name: "offset_audio",
			build: func(t *testing.T, dir string) string {
				out := filepath.Join(dir, "offset.mkv")
				cmd := exec.Command("ffmpeg",
					"-y", "-v", "error",
					"-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=5",
					"-itsoffset", "0.75",
					"-f", "lavfi", "-i", "sine=frequency=520:sample_rate=16000:duration=4",
					"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
				if b, err := cmd.CombinedOutput(); err != nil {
					t.Fatalf("generate offset fixture: %v\n%s", err, string(b))
				}
				return out
			},
		},
		{
			name: "multiple_audio_tracks",
			build: func(t *testing.T, dir string) string {
				out := filepath.Join(dir, "multi_audio.mkv")
				cmd := exec.Command("ffmpeg",
					"-y", "-v", "error",
					"-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=4",
					"-f", "lavfi", "-i", "sine=frequency=330:sample_rate=16000:duration=4",
					"-f", "lavfi", "-i", "sine=frequency=880:sample_rate=16000:duration=4",
					"-map", "0:v:0", "-map", "1:a:0", "-map", "2:a:0",
					"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
				if b, err := cmd.CombinedOutput(); err != nil {
					t.Fatalf("generate multi-audio fixture: %v\n%s", err, string(b))
				}
				return out
			},
		},
		{
			name: "silence",
			build: func(t *testing.T, dir string) string {
				out := filepath.Join(dir, "silence.mp4")
				generateTestVideoWithAudio(t, out, "anullsrc=r=16000:cl=mono", 4.0)
				return out
			},
		},
		{
			name: "short_file",
			build: func(t *testing.T, dir string) string {
				out := filepath.Join(dir, "short.mp4")
				generateTestVideoWithAudio(t, out, "sine=frequency=440:sample_rate=16000", 1.2)
				return out
			},
		},
		{
			name: "vfr",
			build: func(t *testing.T, dir string) string {
				out := filepath.Join(dir, "vfr.mkv")
				cmd := exec.Command("ffmpeg",
					"-y", "-v", "error",
					"-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=4",
					"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=4",
					"-vf", "setpts='if(lt(N,20),N/(10*TB),2+(N-20)/(5*TB))'",
					"-vsync", "vfr",
					"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
				if b, err := cmd.CombinedOutput(); err != nil {
					t.Fatalf("generate vfr fixture: %v\n%s", err, string(b))
				}
				return out
			},
		},
	}

	for _, tc := range fixtures {
		t.Run(tc.name, func(t *testing.T) {
			tmp := t.TempDir()
			cacheCombined := filepath.Join(tmp, "combined")
			cacheIndep := filepath.Join(tmp, "indep")
			if err := os.MkdirAll(cacheCombined, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll(cacheIndep, 0o755); err != nil {
				t.Fatal(err)
			}

			mediaPath := tc.build(t, tmp)
			src := makeFixtureEditSource(t, mediaPath, "rev-"+tc.name)

			combinedApp := &App{cacheDir: cacheCombined, thumbSem: make(chan struct{}, 1)}
			indepApp := &App{cacheDir: cacheIndep, thumbSem: make(chan struct{}, 1)}

			var maxPct int
			got, err := combinedApp.extractBoth(context.Background(), src, func(pct int) {
				if pct > maxPct {
					maxPct = pct
				}
			})
			if err != nil {
				t.Fatalf("extractBoth failed: %v", err)
			}
			if got.Waveform == nil {
				t.Fatalf("extractBoth returned nil waveform")
			}
			if maxPct >= 100 {
				t.Fatalf("extractBoth emitted progress %d, expected < 100 (reserved for publication)", maxPct)
			}
			if len(combinedApp.thumbSem) != 0 {
				t.Fatalf("thumbSem still occupied after extractBoth")
			}
			assertNoSpoolDirsLeft(t, cacheCombined)

			wantWF, err := indepApp.editWaveform(context.Background(), src, nil)
			if err != nil {
				t.Fatalf("independent editWaveform failed: %v", err)
			}
			wantPauses, err := indepApp.detectEditPauses(context.Background(), src, nil)
			if err != nil {
				t.Fatalf("independent detectEditPauses failed: %v", err)
			}

			assertWaveformsEqual(t, *got.Waveform, wantWF)
			if !reflect.DeepEqual(got.Pauses, wantPauses) {
				t.Fatalf("pauses mismatch: got %+v, want %+v", got.Pauses, wantPauses)
			}
		})
	}
}

func TestAnalysisExtractTrailingMenuMatchesIndependent(t *testing.T) {
	requireFFmpeg(t)

	tmp := t.TempDir()
	cacheCombined := filepath.Join(tmp, "combined")
	cacheIndep := filepath.Join(tmp, "indep")
	if err := os.MkdirAll(cacheCombined, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(cacheIndep, 0o755); err != nil {
		t.Fatal(err)
	}

	// 10s moving video followed by 125s static non-black menu frame (total 135s).
	mediaPath := filepath.Join(tmp, "trailing_menu.mp4")
	cmd := exec.Command("ffmpeg",
		"-y", "-v", "error",
		"-f", "lavfi", "-i", "testsrc=size=160x120:rate=1:duration=10",
		"-f", "lavfi", "-i", "color=c=0x406080:size=160x120:rate=1:duration=125",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=8000:duration=135",
		"-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
		"-map", "[v]", "-map", "2:a:0",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-ar", "8000", "-ac", "1",
		mediaPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("generate trailing menu fixture: %v\n%s", err, string(out))
	}

	src := makeFixtureEditSource(t, mediaPath, "rev-trailing-menu")
	canonPath, err := canonicalizePath(mediaPath)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(canonPath)
	if err != nil {
		t.Fatal(err)
	}
	src.Path = canonPath
	src.Revision = editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano())

	combinedApp := NewTestApp(tmp)
	combinedApp.cacheDir = cacheCombined
	combinedApp.config.Folders = []string{tmp}
	combinedApp.thumbSem = make(chan struct{}, 1)

	indepApp := NewTestApp(tmp)
	indepApp.cacheDir = cacheIndep
	indepApp.config.Folders = []string{tmp}
	indepApp.thumbSem = make(chan struct{}, 1)

	got, err := combinedApp.extractBoth(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("extractBoth failed: %v", err)
	}
	assertNoSpoolDirsLeft(t, cacheCombined)

	wantWF, err := indepApp.editWaveform(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("independent editWaveform failed: %v", err)
	}
	wantPauses, err := indepApp.detectEditPauses(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("independent detectEditPauses failed: %v", err)
	}

	assertWaveformsEqual(t, *got.Waveform, wantWF)
	if len(wantPauses) == 0 {
		t.Fatalf("expected trailing menu fixture to produce at least one pause candidate")
	}
	if !reflect.DeepEqual(got.Pauses, wantPauses) {
		t.Fatalf("pauses mismatch: got %+v, want %+v", got.Pauses, wantPauses)
	}
}

func TestAnalysisExtractRejectsSpoolBudgetAndTruncatedFrames(t *testing.T) {
	tmp := t.TempDir()
	cacheDir := filepath.Join(tmp, "cache")
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		t.Fatal(err)
	}

	app := &App{cacheDir: cacheDir, thumbSem: make(chan struct{}, 1)}
	src := EditSource{
		Path:        filepath.Join(tmp, "missing.mp4"),
		Revision:    "rev-budget",
		DurationMs:  10_000,
		AudioTracks: 1,
	}

	// Estimated spool is 10 * 14400 = 144000 bytes; set budget below it.
	_, err := app.extractBothWithBudget(context.Background(), src, 1024, nil)
	if !errors.Is(err, errAnalysisSpoolBudgetExceeded) {
		t.Fatalf("expected errAnalysisSpoolBudgetExceeded, got %v", err)
	}
	if len(app.thumbSem) != 0 {
		t.Fatalf("thumbSem still occupied after budget error")
	}
	assertNoSpoolDirsLeft(t, cacheDir)

	// Truncated frame validation.
	truncPath := filepath.Join(tmp, "trunc.gray")
	if err := os.WriteFile(truncPath, make([]byte, editPauseFrameSize+10), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := validateAnalysisSpoolFile(truncPath, 1000, analysisSpoolMaxBytes); err == nil {
		t.Fatalf("expected error for truncated frame")
	}

	// Significant duration drift validation (45s expects 9 frames at 5s interval, got 2).
	driftPath := filepath.Join(tmp, "drift.gray")
	if err := os.WriteFile(driftPath, make([]byte, editPauseFrameSize*2), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := validateAnalysisSpoolFile(driftPath, 45_000, analysisSpoolMaxBytes); err == nil {
		t.Fatalf("expected error for significant duration drift")
	}
}

func TestAnalysisExtractCancellationReapsAndCleansSpool(t *testing.T) {
	requireFFmpeg(t)

	tmp := t.TempDir()
	cacheDir := filepath.Join(tmp, "cache")
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		t.Fatal(err)
	}
	mediaPath := filepath.Join(tmp, "cancel.mp4")
	generateTestVideoWithAudio(t, mediaPath, "sine=frequency=440:sample_rate=16000", 15.0)
	src := makeFixtureEditSource(t, mediaPath, "rev-cancel")

	app := &App{cacheDir: cacheDir, thumbSem: make(chan struct{}, 1)}
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(15 * time.Millisecond)
		cancel()
	}()

	_, err := app.extractBoth(ctx, src, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
	if len(app.thumbSem) != 0 {
		t.Fatalf("thumbSem still occupied after cancellation")
	}
	assertNoSpoolDirsLeft(t, cacheDir)
}

func TestAnalysisExtractRejectsNoAudioAndChildFailure(t *testing.T) {
	tmp := t.TempDir()
	cacheDir := filepath.Join(tmp, "cache")
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		t.Fatal(err)
	}
	app := &App{cacheDir: cacheDir, thumbSem: make(chan struct{}, 1)}

	_, err := app.extractBoth(context.Background(), EditSource{
		Path:        filepath.Join(tmp, "silent.mp4"),
		Revision:    "rev-no-audio",
		DurationMs:  5000,
		AudioTracks: 0,
	}, nil)
	if err == nil {
		t.Fatalf("expected error for no-audio source in extractBoth")
	}

	requireFFmpeg(t)
	_, err = app.extractBoth(context.Background(), EditSource{
		Path:        filepath.Join(tmp, "does-not-exist.mp4"),
		Revision:    "rev-missing",
		DurationMs:  5000,
		AudioTracks: 1,
	}, nil)
	if err == nil {
		t.Fatalf("expected error for missing media file")
	}
	if len(app.thumbSem) != 0 {
		t.Fatalf("thumbSem still occupied after child failure")
	}
	assertNoSpoolDirsLeft(t, cacheDir)
}

func TestBuildCombinedSparseExtractArgs(t *testing.T) {
	got := buildCombinedSparseExtractArgs("video.mp4", "spool.gray")
	want := []string{
		"-v", "error",
		"-nostdin",
		"-skip_frame", "nokey",
		"-i", "video.mp4",
		"-map", "0:a:0",
		"-vn", "-sn", "-dn",
		"-af", "aresample=async=1:first_pts=0",
		"-ac", "1",
		"-ar", "8000",
		"-f", "s16le",
		"pipe:1",
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-fps_mode", "passthrough",
		"-vf", "scale=160:90,format=gray",
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"-y",
		"spool.gray",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("buildCombinedSparseExtractArgs mismatch:\ngot:  %v\nwant: %v", got, want)
	}
}

func TestValidateSparseSpoolFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "frames.gray")

	// Exact size passes.
	exact := make([]byte, 3*editPauseFrameSize)
	if err := os.WriteFile(path, exact, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := validateSparseSpoolFile(path, 3, int64(len(exact))); err != nil {
		t.Fatalf("expected exact sparse spool to pass, got %v", err)
	}

	// Wrong frame count fails.
	if err := validateSparseSpoolFile(path, 4, int64(4*editPauseFrameSize)); err == nil {
		t.Fatalf("expected mismatch error when expectedFrames differs")
	}

	// Exceeds budget fails.
	if err := validateSparseSpoolFile(path, 3, int64(len(exact))-1); !errors.Is(err, errAnalysisSpoolBudgetExceeded) {
		t.Fatalf("expected errAnalysisSpoolBudgetExceeded, got %v", err)
	}
}

func TestAnalysisExtractSparseMatchesIndependent(t *testing.T) {
	requireFFmpeg(t)
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}

	tmp := t.TempDir()
	cacheCombined := filepath.Join(tmp, "combined")
	cacheIndep := filepath.Join(tmp, "indep")
	if err := os.MkdirAll(cacheCombined, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(cacheIndep, 0o755); err != nil {
		t.Fatal(err)
	}

	// 150s static menu + 30s moving video at 30fps with -g 60 and continuous audio tone.
	mediaPath := filepath.Join(tmp, "sparse_gop60_with_audio.mp4")
	cmd := exec.Command("ffmpeg",
		"-y", "-v", "error",
		"-f", "lavfi", "-i", "color=c=0x406080:size=160x90:rate=30:duration=150",
		"-f", "lavfi", "-i", "testsrc=size=160x90:rate=30:duration=30",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=8000:duration=180",
		"-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
		"-map", "[v]", "-map", "2:a:0",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-g", "60", "-keyint_min", "60", "-sc_threshold", "0",
		"-c:a", "aac", "-ar", "8000", "-ac", "1",
		mediaPath,
	)
	hideWindow(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("generate sparse combined fixture: %v\n%s", err, string(out))
	}

	canonPath, err := canonicalizePath(mediaPath)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(canonPath)
	if err != nil {
		t.Fatal(err)
	}
	src := EditSource{
		Path:        canonPath,
		Revision:    editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano()),
		DurationMs:  180_000,
		Size:        info.Size(),
		AudioTracks: 1,
	}

	combinedApp := NewTestApp(tmp)
	combinedApp.cacheDir = cacheCombined
	combinedApp.config.Folders = []string{tmp}
	combinedApp.thumbSem = make(chan struct{}, 1)

	indepApp := NewTestApp(tmp)
	indepApp.cacheDir = cacheIndep
	indepApp.config.Folders = []string{tmp}
	indepApp.thumbSem = make(chan struct{}, 1)

	got, err := combinedApp.extractBoth(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("extractBoth failed: %v", err)
	}
	assertNoSpoolDirsLeft(t, cacheCombined)

	wantWF, err := indepApp.editWaveform(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("independent editWaveform failed: %v", err)
	}
	wantPauses, err := indepApp.detectEditPauses(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("independent detectEditPauses failed: %v", err)
	}

	assertWaveformsEqual(t, *got.Waveform, wantWF)
	if len(wantPauses) == 0 {
		t.Fatalf("expected at least one pause candidate")
	}
	if !reflect.DeepEqual(got.Pauses, wantPauses) {
		t.Fatalf("pauses mismatch: got %+v, want %+v", got.Pauses, wantPauses)
	}
}

func TestBuildCombinedExtractArgsUsesFiveSecondFPS(t *testing.T) {
	got := buildCombinedExtractArgs("video.mp4", "spool.gray")
	want := []string{
		"-v", "error",
		"-nostdin",
		"-i", "video.mp4",
		"-map", "0:a:0",
		"-vn", "-sn", "-dn",
		"-af", "aresample=async=1:first_pts=0",
		"-ac", "1",
		"-ar", "8000",
		"-f", "s16le",
		"pipe:1",
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-vf", "fps=1/5,scale=160:90,format=gray",
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"-y",
		"spool.gray",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("buildCombinedExtractArgs mismatch:\ngot:  %v\nwant: %v", got, want)
	}
}