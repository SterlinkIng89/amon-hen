package backend

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
)

type probeStreamInfo struct {
	Index          int               `json:"index"`
	CodecType      string            `json:"codec_type"`
	CodecName      string            `json:"codec_name"`
	PixFmt         string            `json:"pix_fmt"`
	Width          int               `json:"width"`
	Height         int               `json:"height"`
	RFrameRate     string            `json:"r_frame_rate"`
	AvgFrameRate   string            `json:"avg_frame_rate"`
	StartTime      string            `json:"start_time"`
	Duration       string            `json:"duration"`
	ColorTransfer  string            `json:"color_transfer"`
	ColorPrimaries string            `json:"color_primaries"`
	Tags           map[string]string `json:"tags"`
	Disposition    struct {
		AttachedPic int `json:"attached_pic"`
	} `json:"disposition"`
}

type probeOutputFull struct {
	Streams []probeStreamInfo `json:"streams"`
	Format  struct {
		FormatName string `json:"format_name"`
		Duration   string `json:"duration"`
		StartTime  string `json:"start_time"`
	} `json:"format"`
	Chapters []json.RawMessage `json:"chapters"`
}

func requireFFmpegAndFFprobe(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not found in PATH")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not found in PATH")
	}
}

func newTestAppForRender(t *testing.T, root string) *App {
	t.Helper()
	return &App{
		config: Config{
			Folders: []string{root},
		},
	}
}

func stagedDestPath(t *testing.T, srcPath, name string) string {
	t.Helper()
	ws, err := editWorkspace(srcPath)
	if err != nil {
		t.Fatalf("editWorkspace(%q) failed: %v", srcPath, err)
	}
	return filepath.Join(ws, name)
}

func runFFmpegFixture(t *testing.T, args ...string) {
	t.Helper()
	cmd := exec.Command("ffmpeg", append([]string{"-y", "-v", "error"}, args...)...)
	hideWindow(cmd)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("ffmpeg fixture failed: %v\noutput: %s", err, string(out))
	}
}

// generateThreeSceneFixture creates a 6-second CFR 30fps video:
//   - [0, 2s): red   (#ff0000), audio 440Hz (track 0: eng), optional 330Hz (track 1: spa)
//   - [2, 4s): green (#00ff00), audio 880Hz (track 0: eng), optional 660Hz (track 1: spa)
//   - [4, 6s): blue  (#0000ff), audio 1320Hz (track 0: eng), optional 990Hz (track 1: spa)
func generateThreeSceneFixture(t *testing.T, outPath string, audioTracks int) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		t.Fatalf("mkdir fixture dir: %v", err)
	}

	args := []string{
		"-f", "lavfi", "-i", "color=c=red:s=320x240:r=30:d=2",
		"-f", "lavfi", "-i", "color=c=green:s=320x240:r=30:d=2",
		"-f", "lavfi", "-i", "color=c=blue:s=320x240:r=30:d=2",
	}

	filterParts := []string{"[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]"}
	mapArgs := []string{"-map", "[v]"}

	if audioTracks >= 1 {
		args = append(args,
			"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
			"-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=2",
			"-f", "lavfi", "-i", "sine=frequency=1320:sample_rate=48000:duration=2",
		)
		filterParts = append(filterParts, "[3:a][4:a][5:a]concat=n=3:v=0:a=1[a0]")
		mapArgs = append(mapArgs, "-map", "[a0]")
	}
	if audioTracks >= 2 {
		args = append(args,
			"-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=2",
			"-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=2",
			"-f", "lavfi", "-i", "sine=frequency=990:sample_rate=48000:duration=2",
		)
		filterParts = append(filterParts, "[6:a][7:a][8:a]concat=n=3:v=0:a=1[a1]")
		mapArgs = append(mapArgs, "-map", "[a1]")
	}

	args = append(args, "-filter_complex", strings.Join(filterParts, ";"))
	args = append(args, mapArgs...)
	args = append(args,
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "30",
	)
	if audioTracks >= 1 {
		args = append(args, "-c:a", "aac", "-b:a", "128k", "-metadata:s:a:0", "language=eng")
	}
	if audioTracks >= 2 {
		args = append(args, "-metadata:s:a:1", "language=spa")
	}
	args = append(args, outPath)

	runFFmpegFixture(t, args...)
}

func probeFull(t *testing.T, path string) probeOutputFull {
	t.Helper()
	cmd := exec.Command("ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-show_chapters", path)
	hideWindow(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("ffprobe failed for %s: %v\nstderr: %s", path, err, stderr.String())
	}
	var out probeOutputFull
	if err := json.Unmarshal(stdout.Bytes(), &out); err != nil {
		t.Fatalf("parse ffprobe json: %v", err)
	}
	return out
}

func probeFramePTS(t *testing.T, path, streamSpec string) []float64 {
	t.Helper()
	cmd := exec.Command("ffprobe", "-v", "error", "-select_streams", streamSpec, "-show_entries", "frame=pts_time", "-of", "csv=p=0", path)
	hideWindow(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("ffprobe packets failed: %v\nstderr: %s", err, stderr.String())
	}
	lines := strings.Split(strings.TrimSpace(stdout.String()), "\n")
	pts := make([]float64, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimRight(strings.TrimSpace(line), ",")
		if line == "" || line == "N/A" {
			continue
		}
		v, err := strconv.ParseFloat(line, 64)
		if err != nil {
			t.Fatalf("parse pts_time %q: %v", line, err)
		}
		pts = append(pts, v)
	}
	return pts
}

func sampleFrameRGBAt(t *testing.T, path string, sec float64) (r, g, b uint8) {
	t.Helper()
	cmd := exec.Command(
		"ffmpeg", "-v", "error",
		"-ss", fmt.Sprintf("%.3f", sec),
		"-i", path,
		"-frames:v", "1",
		"-vf", "crop=4:4:158:118,scale=1:1",
		"-f", "rawvideo", "-pix_fmt", "rgb24",
		"pipe:1",
	)
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil || len(out) < 3 {
		t.Fatalf("sample frame at %.3fs failed: err=%v len=%d", sec, err, len(out))
	}
	return out[0], out[1], out[2]
}

func assertMonotonicPTS(t *testing.T, label string, pts []float64) {
	t.Helper()
	if len(pts) < 2 {
		t.Fatalf("%s: expected at least 2 packets, got %d", label, len(pts))
	}
	for i := 1; i < len(pts); i++ {
		if pts[i] < pts[i-1]-1e-6 {
			t.Fatalf("%s: non-monotonic PTS at index %d: %f -> %f", label, i, pts[i-1], pts[i])
		}
	}
}

func parseFrameDurationSec(t *testing.T, rFrameRate string) float64 {
	t.Helper()
	parts := strings.Split(rFrameRate, "/")
	if len(parts) != 2 {
		t.Fatalf("unexpected r_frame_rate %q", rFrameRate)
	}
	num, err1 := strconv.ParseFloat(parts[0], 64)
	den, err2 := strconv.ParseFloat(parts[1], 64)
	if err1 != nil || err2 != nil || num <= 0 || den <= 0 {
		t.Fatalf("invalid r_frame_rate %q", rFrameRate)
	}
	return den / num
}

func TestRenderPrecise_RemoveMiddle_NeighborsMonotonicAndAVAligned(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()
	srcPath := filepath.Join(root, "middle_cut.mp4")
	generateThreeSceneFixture(t, srcPath, 1)

	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	dest := stagedDestPath(t, src.Path, "staged_middle.mp4")
	kept := []EditRange{
		{StartMs: 0, EndMs: 2000},
		{StartMs: 4000, EndMs: src.DurationMs},
	}

	var mu sync.Mutex
	var progressValues []int
	err = renderPrecise(context.Background(), src, kept, dest, func(p int) {
		mu.Lock()
		progressValues = append(progressValues, p)
		mu.Unlock()
	})
	if err != nil {
		t.Fatalf("renderPrecise failed: %v", err)
	}

	info := probeFull(t, dest)
	if len(info.Chapters) != 0 {
		t.Fatalf("expected no chapters, got %d", len(info.Chapters))
	}

	var videos, audios []probeStreamInfo
	for _, s := range info.Streams {
		switch s.CodecType {
		case "video":
			videos = append(videos, s)
		case "audio":
			audios = append(audios, s)
		}
	}
	if len(videos) != 1 || len(audios) != 1 {
		t.Fatalf("expected 1 video and 1 audio stream, got v=%d a=%d", len(videos), len(audios))
	}
	if videos[0].Width != 320 || videos[0].Height != 240 {
		t.Fatalf("expected 320x240, got %dx%d", videos[0].Width, videos[0].Height)
	}
	if videos[0].CodecName != "h264" || audios[0].CodecName != "aac" {
		t.Fatalf("expected h264/aac, got %s/%s", videos[0].CodecName, audios[0].CodecName)
	}
	if audios[0].Tags["language"] != "eng" {
		t.Fatalf("expected audio language eng, got %q", audios[0].Tags["language"])
	}

	dur, _ := strconv.ParseFloat(info.Format.Duration, 64)
	if math.Abs(dur-4.0) > 0.1 {
		t.Fatalf("expected ~4.0s duration, got %.3fs", dur)
	}

	// Neighboring frames across the join at 2.0s: red before, blue after (no green).
	r1, g1, b1 := sampleFrameRGBAt(t, dest, 1.90)
	if r1 < 180 || g1 > 80 || b1 > 80 {
		t.Fatalf("expected red frame before join, got rgb(%d,%d,%d)", r1, g1, b1)
	}
	r2, g2, b2 := sampleFrameRGBAt(t, dest, 2.10)
	if b2 < 180 || g2 > 80 || r2 > 80 {
		t.Fatalf("expected blue frame after join, got rgb(%d,%d,%d)", r2, g2, b2)
	}

	vPTS := probeFramePTS(t, dest, "v:0")
	aPTS := probeFramePTS(t, dest, "a:0")
	assertMonotonicPTS(t, "video", vPTS)
	assertMonotonicPTS(t, "audio", aPTS)

	frameDur := parseFrameDurationSec(t, videos[0].RFrameRate)
	if math.Abs(vPTS[0]-aPTS[0]) > frameDur+0.005 {
		t.Fatalf("A/V start PTS mismatch: v=%.4f a=%.4f (frameDur=%.4f)", vPTS[0], aPTS[0], frameDur)
	}
	vEnd := vPTS[len(vPTS)-1]
	aEnd := aPTS[len(aPTS)-1]
	if math.Abs(vEnd-aEnd) > frameDur+0.03 {
		t.Fatalf("A/V end PTS mismatch: v=%.4f a=%.4f (frameDur=%.4f)", vEnd, aEnd, frameDur)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(progressValues) == 0 || progressValues[len(progressValues)-1] != 100 {
		t.Fatalf("expected progress to reach 100, got %v", progressValues)
	}
}

func TestRenderPrecise_StartTrimEndTrimAndMultipleCuts(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()
	srcPath := filepath.Join(root, "multi_cut.mp4")
	generateThreeSceneFixture(t, srcPath, 1)

	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	// Start trim (skip 0..500), nonadjacent cut (skip 1500..2500), end trim (skip 4500..end).
	kept := []EditRange{
		{StartMs: 500, EndMs: 1500},
		{StartMs: 2500, EndMs: 4500},
	}
	dest := stagedDestPath(t, src.Path, "staged_multi.mp4")
	if err := renderPrecise(context.Background(), src, kept, dest, nil); err != nil {
		t.Fatalf("renderPrecise failed: %v", err)
	}

	info := probeFull(t, dest)
	dur, _ := strconv.ParseFloat(info.Format.Duration, 64)
	if math.Abs(dur-3.0) > 0.1 {
		t.Fatalf("expected ~3.0s duration, got %.3fs", dur)
	}
	// First second should be red, middle (1.0..2.5) green, last (2.5..3.0) blue.
	r1, g1, b1 := sampleFrameRGBAt(t, dest, 0.50)
	if r1 < 180 || g1 > 80 || b1 > 80 {
		t.Fatalf("expected red at 0.5s, got rgb(%d,%d,%d)", r1, g1, b1)
	}
	r2, g2, b2 := sampleFrameRGBAt(t, dest, 1.50)
	if g2 < 100 || r2 > 60 || b2 > 60 {
		t.Fatalf("expected green at 1.5s, got rgb(%d,%d,%d)", r2, g2, b2)
	}
	r3, g3, b3 := sampleFrameRGBAt(t, dest, 2.75)
	if b3 < 180 || r3 > 80 || g3 > 80 {
		t.Fatalf("expected blue at 2.75s, got rgb(%d,%d,%d)", r3, g3, b3)
	}

	vPTS := probeFramePTS(t, dest, "v:0")
	aPTS := probeFramePTS(t, dest, "a:0")
	assertMonotonicPTS(t, "video", vPTS)
	assertMonotonicPTS(t, "audio", aPTS)
}

func TestRenderPrecise_NoAudio(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()
	srcPath := filepath.Join(root, "silent.mp4")
	generateThreeSceneFixture(t, srcPath, 0)

	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	dest := stagedDestPath(t, src.Path, "staged_silent.mp4")
	kept := []EditRange{
		{StartMs: 0, EndMs: 1500},
		{StartMs: 4000, EndMs: 5500},
	}
	if err := renderPrecise(context.Background(), src, kept, dest, nil); err != nil {
		t.Fatalf("renderPrecise failed: %v", err)
	}

	info := probeFull(t, dest)
	audioCount := 0
	for _, s := range info.Streams {
		if s.CodecType == "audio" {
			audioCount++
		}
	}
	if audioCount != 0 {
		t.Fatalf("expected 0 audio tracks, got %d", audioCount)
	}
	dur, _ := strconv.ParseFloat(info.Format.Duration, 64)
	if math.Abs(dur-3.0) > 0.1 {
		t.Fatalf("expected ~3.0s duration, got %.3fs", dur)
	}
}

func TestRenderPrecise_TwoAudioTracksAndLanguagePreserved(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()
	srcPath := filepath.Join(root, "two_tracks.mkv")
	generateThreeSceneFixture(t, srcPath, 2)

	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	dest := stagedDestPath(t, src.Path, "staged_two_tracks.mkv")
	kept := []EditRange{
		{StartMs: 0, EndMs: 2000},
		{StartMs: 4000, EndMs: src.DurationMs},
	}
	if err := renderPrecise(context.Background(), src, kept, dest, nil); err != nil {
		t.Fatalf("renderPrecise failed: %v", err)
	}

	info := probeFull(t, dest)
	var audios []probeStreamInfo
	for _, s := range info.Streams {
		if s.CodecType == "audio" {
			audios = append(audios, s)
		}
	}
	if len(audios) != 2 {
		t.Fatalf("expected 2 audio tracks, got %d", len(audios))
	}
	if audios[0].Tags["language"] != "eng" || audios[1].Tags["language"] != "spa" {
		t.Fatalf("expected languages [eng, spa], got [%q, %q]", audios[0].Tags["language"], audios[1].Tags["language"])
	}
}

func TestRenderPrecise_SpacesInPath(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := filepath.Join(t.TempDir(), "my recordings folder")
	srcPath := filepath.Join(root, "my test recording 01.mov")
	generateThreeSceneFixture(t, srcPath, 1)

	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	dest := stagedDestPath(t, src.Path, "staged output file.mov")
	kept := []EditRange{{StartMs: 1000, EndMs: 3000}}
	if err := renderPrecise(context.Background(), src, kept, dest, nil); err != nil {
		t.Fatalf("renderPrecise failed: %v", err)
	}
	if _, err := os.Stat(dest); err != nil {
		t.Fatalf("expected staged output to exist: %v", err)
	}
}

func TestRenderPrecise_RejectsInvalidDestinationsAndContainers(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()
	srcPath := filepath.Join(root, "source.mp4")
	generateThreeSceneFixture(t, srcPath, 1)

	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}
	kept := []EditRange{{StartMs: 0, EndMs: 1000}}

	// Outside editWorkspace.
	outsideDest := filepath.Join(root, "outside.mp4")
	if err := renderPrecise(context.Background(), src, kept, outsideDest, nil); err == nil {
		t.Fatalf("expected error for destination outside editWorkspace")
	}

	// Different container extension.
	wrongExt := stagedDestPath(t, src.Path, "staged.mkv")
	if err := renderPrecise(context.Background(), src, kept, wrongExt, nil); err == nil {
		t.Fatalf("expected error for mismatched container extension")
	}

	// Existing file must NOT be overwritten or deleted.
	existing := stagedDestPath(t, src.Path, "existing.mp4")
	sentinel := []byte("keep-me")
	if err := os.WriteFile(existing, sentinel, 0o600); err != nil {
		t.Fatalf("write existing file: %v", err)
	}
	if err := renderPrecise(context.Background(), src, kept, existing, nil); err == nil {
		t.Fatalf("expected error when destination already exists")
	}
	got, err := os.ReadFile(existing)
	if err != nil || string(got) != string(sentinel) {
		t.Fatalf("existing destination was modified or deleted: err=%v content=%q", err, string(got))
	}
}

func TestRenderPrecise_RejectsUnsupportedContainerAndStreams(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()

	// Unsupported container extension (.avi).
	aviPath := filepath.Join(root, "clip.avi")
	runFFmpegFixture(t,
		"-f", "lavfi", "-i", "color=c=red:s=160x120:r=15:d=1",
		"-c:v", "mpeg4", aviPath,
	)
	app := newTestAppForRender(t, root)
	aviSrc, err := app.InspectEditSource(aviPath)
	if err != nil {
		t.Fatalf("InspectEditSource avi failed: %v", err)
	}
	aviDest := stagedDestPath(t, aviSrc.Path, "out.avi")
	if err := renderPrecise(context.Background(), aviSrc, []EditRange{{StartMs: 0, EndMs: 500}}, aviDest, nil); err == nil {
		t.Fatalf("expected error for unsupported .avi container")
	}

	// MKV with subtitle stream should fail explicitly instead of silently dropping content.
	srtPath := filepath.Join(root, "sub.srt")
	if err := os.WriteFile(srtPath, []byte("1\n00:00:00,000 --> 00:00:01,000\nhello\n"), 0o644); err != nil {
		t.Fatalf("write srt: %v", err)
	}
	mkvSubPath := filepath.Join(root, "with_subs.mkv")
	runFFmpegFixture(t,
		"-f", "lavfi", "-i", "color=c=red:s=160x120:r=15:d=2",
		"-i", srtPath,
		"-c:v", "libx264", "-pix_fmt", "yuv420p",
		"-c:s", "srt", mkvSubPath,
	)
	mkvSrc, err := app.InspectEditSource(mkvSubPath)
	if err != nil {
		t.Fatalf("InspectEditSource mkv failed: %v", err)
	}
	mkvDest := stagedDestPath(t, mkvSrc.Path, "out.mkv")
	if err := renderPrecise(context.Background(), mkvSrc, []EditRange{{StartMs: 0, EndMs: 1000}}, mkvDest, nil); err == nil {
		t.Fatalf("expected error for unsupported subtitle stream")
	}
}

func TestRenderPrecise_CanceledCleansUpOnlyOwnedOutput(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()
	srcPath := filepath.Join(root, "cancel_src.mp4")
	generateThreeSceneFixture(t, srcPath, 1)

	origData, err := os.ReadFile(srcPath)
	if err != nil {
		t.Fatalf("read original: %v", err)
	}

	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	dest := stagedDestPath(t, src.Path, "canceled.mp4")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	err = renderPrecise(ctx, src, []EditRange{{StartMs: 0, EndMs: 2000}}, dest, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
	if _, statErr := os.Stat(dest); !os.IsNotExist(statErr) {
		t.Fatalf("expected canceled staged output to be removed, statErr=%v", statErr)
	}

	afterData, err := os.ReadFile(srcPath)
	if err != nil || !bytes.Equal(origData, afterData) {
		t.Fatalf("original recording was modified after cancel")
	}
}

func TestRenderPrecise_EncoderErrorAndENOSPCLeavePrimaryUntouched(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()
	srcPath := filepath.Join(root, "err_src.mp4")
	generateThreeSceneFixture(t, srcPath, 1)

	origData, err := os.ReadFile(srcPath)
	if err != nil {
		t.Fatalf("read original: %v", err)
	}

	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	// Simulate encoder absence.
	origEncCheck := checkPreciseEncoderAvailable
	checkPreciseEncoderAvailable = func(_ context.Context, encoder string) error {
		return fmt.Errorf("required encoder %q is not available", encoder)
	}
	t.Cleanup(func() { checkPreciseEncoderAvailable = origEncCheck })

	dest1 := stagedDestPath(t, src.Path, "missing_encoder.mp4")
	if err := renderPrecise(context.Background(), src, []EditRange{{StartMs: 0, EndMs: 2000}}, dest1, nil); err == nil {
		t.Fatalf("expected error for missing encoder")
	}
	if _, statErr := os.Stat(dest1); !os.IsNotExist(statErr) {
		t.Fatalf("expected incomplete output to be removed after encoder error")
	}

	// Restore encoder check and simulate ENOSPC from ffmpeg runner.
	checkPreciseEncoderAvailable = origEncCheck
	origRunner := runPreciseFFmpegCmd
	runPreciseFFmpegCmd = func(_ context.Context, _ []string, dest string, _ int64, _ func(int)) error {
		_ = os.WriteFile(dest, []byte("partial"), 0o600)
		return errors.New("No space left on device")
	}
	t.Cleanup(func() { runPreciseFFmpegCmd = origRunner })

	dest2 := stagedDestPath(t, src.Path, "enospc.mp4")
	if err := renderPrecise(context.Background(), src, []EditRange{{StartMs: 0, EndMs: 2000}}, dest2, nil); err == nil {
		t.Fatalf("expected ENOSPC error")
	}
	if _, statErr := os.Stat(dest2); !os.IsNotExist(statErr) {
		t.Fatalf("expected partial output to be removed after ENOSPC")
	}

	afterData, err := os.ReadFile(srcPath)
	if err != nil || !bytes.Equal(origData, afterData) {
		t.Fatalf("original recording was modified after errors")
	}
}
