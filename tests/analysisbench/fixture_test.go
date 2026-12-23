package analysisbench

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

const (
	fixtureDurationSecs = 150
	fixtureWidth        = 320
	fixtureHeight       = 180
	fixtureFPS          = 10
	fixtureToneOnsetSec = 5.0
	fixtureMaxStderr    = 64 * 1024
	requireToolsEnv     = "ANALYSISBENCH_REQUIRE_TOOLS"
)

type boundedBuffer struct {
	limit     int
	buf       bytes.Buffer
	truncated bool
}

func newBoundedBuffer(limit int) *boundedBuffer {
	return &boundedBuffer{limit: limit}
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	origLen := len(p)
	if b.limit <= 0 {
		b.truncated = true
		return origLen, nil
	}
	if len(p) >= b.limit {
		b.buf.Reset()
		b.buf.Write(p[len(p)-b.limit:])
		b.truncated = true
		return origLen, nil
	}
	if b.buf.Len()+len(p) > b.limit {
		overflow := b.buf.Len() + len(p) - b.limit
		b.buf.Next(overflow)
		b.truncated = true
	}
	b.buf.Write(p)
	return origLen, nil
}

func (b *boundedBuffer) String() string {
	s := strings.TrimSpace(b.buf.String())
	if b.truncated {
		return "...(truncated)...\n" + s
	}
	return s
}

func requireMediaTools(tb testing.TB) (string, string) {
	tb.Helper()

	ffmpegPath, ffmpegErr := exec.LookPath("ffmpeg")
	ffprobePath, ffprobeErr := exec.LookPath("ffprobe")
	if ffmpegErr == nil && ffprobeErr == nil {
		return ffmpegPath, ffprobePath
	}

	var missing []string
	if ffmpegErr != nil {
		missing = append(missing, "ffmpeg")
	}
	if ffprobeErr != nil {
		missing = append(missing, "ffprobe")
	}
	msg := fmt.Sprintf("analysisbench prerequisite missing (%s not found in PATH); skipped fixture cannot count as measured evidence", strings.Join(missing, ", "))
	if os.Getenv(requireToolsEnv) == "1" {
		tb.Fatal(msg)
	}
	tb.Skip(msg)
	return "", ""
}

func getFFmpegVersion(tb testing.TB, ffmpegPath string) string {
	tb.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, ffmpegPath, "-version")
	var out bytes.Buffer
	cmd.Stdout = &out
	stderr := newBoundedBuffer(fixtureMaxStderr)
	cmd.Stderr = stderr

	if err := cmd.Run(); err != nil {
		tb.Fatalf("ffmpeg -version failed: %v\nstderr:\n%s", err, stderr.String())
	}
	firstLine, _, _ := strings.Cut(out.String(), "\n")
	return strings.TrimSpace(firstLine)
}

func buildFixtureArgs(outPath string) []string {
	// Video timeline (150 s total at 10 fps, 320x180, non-black static scene #335577):
	//   0–10 s:   motion (testsrc2)
	//   10–135 s: static non-black (125 s, >= 120 s requirement)
	//   135–145 s: motion (testsrc2)
	//   145–150 s: static non-black (5 s)
	filterComplex := strings.Join([]string{
		fmt.Sprintf("testsrc2=size=%dx%d:rate=%d:duration=10,format=yuv420p,setsar=1[v0]", fixtureWidth, fixtureHeight, fixtureFPS),
		fmt.Sprintf("color=c=0x335577:size=%dx%d:rate=%d:duration=125,format=yuv420p,setsar=1[v1]", fixtureWidth, fixtureHeight, fixtureFPS),
		fmt.Sprintf("testsrc2=size=%dx%d:rate=%d:duration=10,format=yuv420p,setsar=1[v2]", fixtureWidth, fixtureHeight, fixtureFPS),
		fmt.Sprintf("color=c=0x335577:size=%dx%d:rate=%d:duration=5,format=yuv420p,setsar=1[v3]", fixtureWidth, fixtureHeight, fixtureFPS),
		"[v0][v1][v2][v3]concat=n=4:v=1:a=0[vout]",
		// Track 0 (0:a:0): 5 s silence followed by 440 Hz tone until 150 s (sine defaults to 1/8 amplitude; 4x -> 0.5 peak).
		fmt.Sprintf("sine=frequency=440:sample_rate=48000:duration=%d,volume='if(lt(t,%.1f),0,4.0)':eval=frame[a0]", fixtureDurationSecs, fixtureToneOnsetSec),
		// Track 1 (0:a:1): continuous 880 Hz tone throughout to catch wrong track selection.
		fmt.Sprintf("sine=frequency=880:sample_rate=48000:duration=%d,volume=4.0[a1]", fixtureDurationSecs),
	}, ";")

	return []string{
		"-y",
		"-hide_banner",
		"-loglevel", "error",
		"-filter_complex", filterComplex,
		"-map", "[vout]",
		"-map", "[a0]",
		"-map", "[a1]",
		"-t", strconv.Itoa(fixtureDurationSecs),
		"-c:v", "libx264",
		"-preset", "ultrafast",
		"-crf", "28",
		"-g", strconv.Itoa(fixtureFPS),
		"-pix_fmt", "yuv420p",
		"-c:a", "aac",
		"-b:a", "64k",
		"-f", "matroska",
		outPath,
	}
}

func makeFixture(tb testing.TB) string {
	tb.Helper()

	ffmpegPath, _ := requireMediaTools(tb)
	outPath := filepath.Join(tb.TempDir(), "analysis_fixture.mkv")

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	cmd := exec.CommandContext(ctx, ffmpegPath, buildFixtureArgs(outPath)...)
	cmd.Stdout = io.Discard
	stderr := newBoundedBuffer(fixtureMaxStderr)
	cmd.Stderr = stderr

	if err := cmd.Run(); err != nil {
		tb.Fatalf("failed to generate analysis fixture: %v\nstderr:\n%s", err, stderr.String())
	}

	info, err := os.Stat(outPath)
	if err != nil {
		tb.Fatalf("generated fixture missing: %v", err)
	}
	if info.Size() == 0 {
		tb.Fatal("generated fixture is empty")
	}

	return outPath
}

type ffprobeResult struct {
	Format struct {
		FormatName string `json:"format_name"`
		Duration   string `json:"duration"`
	} `json:"format"`
	Streams []struct {
		Index        int    `json:"index"`
		CodecType    string `json:"codec_type"`
		CodecName    string `json:"codec_name"`
		Width        int    `json:"width"`
		Height       int    `json:"height"`
		AvgFrameRate string `json:"avg_frame_rate"`
		RFrameRate   string `json:"r_frame_rate"`
		SampleRate   string `json:"sample_rate"`
		Channels     int    `json:"channels"`
	} `json:"streams"`
}

func probeFixture(tb testing.TB, ffprobePath, path string) ffprobeResult {
	tb.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, ffprobePath,
		"-v", "error",
		"-of", "json",
		"-show_format",
		"-show_streams",
		path,
	)
	var out bytes.Buffer
	cmd.Stdout = &out
	stderr := newBoundedBuffer(fixtureMaxStderr)
	cmd.Stderr = stderr

	if err := cmd.Run(); err != nil {
		tb.Fatalf("ffprobe failed: %v\nstderr:\n%s", err, stderr.String())
	}

	var parsed ffprobeResult
	if err := json.Unmarshal(out.Bytes(), &parsed); err != nil {
		tb.Fatalf("failed to parse ffprobe JSON: %v", err)
	}
	return parsed
}

func parseFrameRate(rate string) (float64, error) {
	numStr, denStr, ok := strings.Cut(rate, "/")
	if !ok {
		return strconv.ParseFloat(rate, 64)
	}
	num, err := strconv.ParseFloat(numStr, 64)
	if err != nil {
		return 0, err
	}
	den, err := strconv.ParseFloat(denStr, 64)
	if err != nil || den == 0 {
		return 0, fmt.Errorf("invalid frame rate denominator in %q", rate)
	}
	return num / den, nil
}

func TestAnalysisFixture(t *testing.T) {
	_, ffprobePath := requireMediaTools(t)
	fixturePath := makeFixture(t)
	probe := probeFixture(t, ffprobePath, fixturePath)

	if !strings.Contains(probe.Format.FormatName, "matroska") {
		t.Fatalf("expected matroska container, got %q", probe.Format.FormatName)
	}

	dur, err := strconv.ParseFloat(strings.TrimSpace(probe.Format.Duration), 64)
	if err != nil {
		t.Fatalf("failed to parse fixture duration %q: %v", probe.Format.Duration, err)
	}
	if dur < fixtureDurationSecs-0.5 || dur > fixtureDurationSecs+0.5 {
		t.Fatalf("expected duration ~%ds, got %.3fs", fixtureDurationSecs, dur)
	}

	var videoCount, audioCount int
	for _, s := range probe.Streams {
		switch s.CodecType {
		case "video":
			videoCount++
			if s.CodecName != "h264" {
				t.Errorf("video stream codec = %q, want h264", s.CodecName)
			}
			if s.Width != fixtureWidth || s.Height != fixtureHeight {
				t.Errorf("video dimensions = %dx%d, want %dx%d", s.Width, s.Height, fixtureWidth, fixtureHeight)
			}
			fps, err := parseFrameRate(s.RFrameRate)
			if err != nil {
				t.Errorf("failed to parse video r_frame_rate %q: %v", s.RFrameRate, err)
			} else if fps < fixtureFPS-0.1 || fps > fixtureFPS+0.1 {
				t.Errorf("video fps = %.3f, want %d", fps, fixtureFPS)
			}
		case "audio":
			audioCount++
			if s.CodecName != "aac" {
				t.Errorf("audio stream %d codec = %q, want aac", s.Index, s.CodecName)
			}
		}
	}

	if videoCount != 1 {
		t.Fatalf("expected 1 video stream, got %d", videoCount)
	}
	if audioCount != 2 {
		t.Fatalf("expected 2 audio streams, got %d", audioCount)
	}

	info, err := os.Stat(fixturePath)
	if err != nil {
		t.Fatalf("stat fixture: %v", err)
	}
	t.Logf("fixture ok: %s duration=%.3fs bytes=%d video=%d audio=%d", filepath.Base(fixturePath), dur, info.Size(), videoCount, audioCount)
}
