package backend

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func inspectTestEditSource(t *testing.T, root, path string) EditSource {
	t.Helper()
	app := newTestAppForRender(t, root)
	src, err := app.InspectEditSource(path)
	if err != nil {
		t.Fatalf("InspectEditSource(%q) failed: %v", path, err)
	}
	return src
}

func fileSHA256Hex(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %q: %v", path, err)
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func probeJSONForTest(t *testing.T, path string) probeOutputFull {
	t.Helper()
	cmd := exec.Command("ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path)
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("ffprobe(%q) failed: %v", path, err)
	}
	var parsed probeOutputFull
	if err := json.Unmarshal(out, &parsed); err != nil {
		t.Fatalf("parse ffprobe(%q): %v", path, err)
	}
	return parsed
}

func extractFrameRGBMean(t *testing.T, path string, atSec float64) (r, g, b float64) {
	t.Helper()
	cmd := exec.Command(
		"ffmpeg", "-v", "error",
		"-ss", fmt.Sprintf("%.3f", atSec),
		"-i", path,
		"-frames:v", "1",
		"-f", "rawvideo",
		"-pix_fmt", "rgb24",
		"-",
	)
	hideWindow(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("extract frame at %.3fs from %q failed: %v (%s)", atSec, path, err, stderr.String())
	}
	buf := stdout.Bytes()
	if len(buf) < 3 {
		t.Fatalf("empty raw frame at %.3fs from %q", atSec, path)
	}
	n := len(buf) / 3
	for i := 0; i < n; i++ {
		r += float64(buf[i*3])
		g += float64(buf[i*3+1])
		b += float64(buf[i*3+2])
	}
	return r / float64(n), g / float64(n), b / float64(n)
}

func detectAudioOnsetSec(t *testing.T, path string, audioIdx int, threshold float64) (float64, float64) {
	t.Helper()
	const sampleRate = 48000

	// Probe audio stream start_time so we align decoded sample 0 to the container clock.
	probe := probeJSONForTest(t, path)
	var streamStart float64
	found := 0
	for _, s := range probe.Streams {
		if s.CodecType == "audio" {
			if found == audioIdx {
				if v, err := strconv.ParseFloat(strings.TrimSpace(s.StartTime), 64); err == nil {
					streamStart = v
				}
				break
			}
			found++
		}
	}

	cmd := exec.Command(
		"ffmpeg", "-v", "error",
		"-i", path,
		"-map", fmt.Sprintf("0:a:%d", audioIdx),
		"-ac", "1",
		"-ar", strconv.Itoa(sampleRate),
		"-f", "f32le",
		"-",
	)
	hideWindow(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("decode audio %d from %q failed: %v (%s)", audioIdx, path, err, stderr.String())
	}

	raw := stdout.Bytes()
	nSamples := len(raw) / 4
	if nSamples == 0 {
		t.Fatalf("audio %d from %q decoded 0 samples", audioIdx, path)
	}

	for i := 0; i < nSamples; i++ {
		bits := binary.LittleEndian.Uint32(raw[i*4 : i*4+4])
		sample := math.Abs(float64(math.Float32frombits(bits)))
		if sample >= threshold {
			return streamStart, streamStart + float64(i)/float64(sampleRate)
		}
	}
	return streamStart, -1
}

// generateDelayedSecondAudioFixture creates a 6-second MKV where:
// - video: 320x240 30fps red [0,2), green [2,4), blue [4,6)
// - audio 0: 440Hz sine starting at 0ms
// - audio 1: 660Hz sine muxed with -itsoffset 0.250 so its stream starts at +250ms (NOT encoded silence)
func generateDelayedSecondAudioFixture(t *testing.T, outPath string) {
	t.Helper()
	tmpDir := t.TempDir()
	videoAndA0 := filepath.Join(tmpDir, "v_a0.mkv")
	a1Only := filepath.Join(tmpDir, "a1.mkv")

	runFFmpegFixture(t,
		"-f", "lavfi", "-i", "color=c=red:s=320x240:r=30:d=2",
		"-f", "lavfi", "-i", "color=c=green:s=320x240:r=30:d=2",
		"-f", "lavfi", "-i", "color=c=blue:s=320x240:r=30:d=2",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6",
		"-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
		"-map", "[v]", "-map", "3:a",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
		"-c:a", "pcm_s16le",
		videoAndA0,
	)
	runFFmpegFixture(t,
		"-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=5.75",
		"-c:a", "pcm_s16le",
		a1Only,
	)
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		t.Fatalf("mkdir fixture dir: %v", err)
	}
	runFFmpegFixture(t,
		"-i", videoAndA0,
		"-itsoffset", "0.250",
		"-i", a1Only,
		"-map", "0:v:0", "-map", "0:a:0", "-map", "1:a:0",
		"-c", "copy",
		outPath,
	)
}

func TestVerifyEdit_ExpectedDurationCalculation_TwoHourExample(t *testing.T) {
	kept := []EditRange{
		{StartMs: 0, EndMs: 1800000},
		{StartMs: 3600000, EndMs: 7200000},
	}
	totalMs, err := validateKeptRanges(kept, 7200000)
	if err != nil {
		t.Fatalf("validateKeptRanges failed: %v", err)
	}
	if totalMs != 5400000 {
		t.Fatalf("expected 5400000 ms for two-hour example, got %d", totalMs)
	}
}

func TestVerifyEdit_AcceptsValidMultiCutNoAudioAndDualTrack(t *testing.T) {
	requireFFmpegAndFFprobe(t)

	cases := []struct {
		name        string
		audioTracks int
		kept        []EditRange
		wantMs      int64
	}{
		{
			name:        "multi-cut single audio",
			audioTracks: 1,
			kept:        []EditRange{{StartMs: 0, EndMs: 2000}, {StartMs: 4000, EndMs: 6000}},
			wantMs:      4000,
		},
		{
			name:        "no audio",
			audioTracks: 0,
			kept:        []EditRange{{StartMs: 0, EndMs: 2000}, {StartMs: 4000, EndMs: 6000}},
			wantMs:      4000,
		},
		{
			name:        "dual track",
			audioTracks: 2,
			kept:        []EditRange{{StartMs: 0, EndMs: 2000}, {StartMs: 4000, EndMs: 6000}},
			wantMs:      4000,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			srcPath := filepath.Join(root, "fixture.mkv")
			generateThreeSceneFixture(t, srcPath, tc.audioTracks)

			src := inspectTestEditSource(t, root, srcPath)
			staged := stagedDestPath(t, srcPath, "staged.mkv")

			if err := renderPrecise(context.Background(), src, tc.kept, staged, nil); err != nil {
				t.Fatalf("renderPrecise failed: %v", err)
			}

			verified, err := verifyEdit(context.Background(), src, tc.kept, staged)
			if err != nil {
				t.Fatalf("verifyEdit failed on valid fixture: %v", err)
			}
			if verified.Size <= 0 {
				t.Fatalf("expected positive Size, got %d", verified.Size)
			}
			if math.Abs(float64(verified.DurationMs-tc.wantMs)) > 80 {
				t.Fatalf("expected DurationMs near %d, got %d", tc.wantMs, verified.DurationMs)
			}
			wantDigest := fileSHA256Hex(t, staged)
			if verified.Digest != wantDigest {
				t.Fatalf("digest mismatch: got %q, want %q", verified.Digest, wantDigest)
			}
			if verified.Path == "" {
				t.Fatalf("expected non-empty verified Path")
			}
		})
	}
}

func TestVerifyEdit_RejectsInvalidOutputs(t *testing.T) {
	requireFFmpegAndFFprobe(t)

	root := t.TempDir()
	srcPath := filepath.Join(root, "source.mkv")
	generateThreeSceneFixture(t, srcPath, 2)
	src := inspectTestEditSource(t, root, srcPath)
	kept := []EditRange{{StartMs: 0, EndMs: 2000}, {StartMs: 4000, EndMs: 6000}}

	validStaged := stagedDestPath(t, srcPath, "valid.mkv")
	if err := renderPrecise(context.Background(), src, kept, validStaged, nil); err != nil {
		t.Fatalf("renderPrecise failed: %v", err)
	}

	t.Run("rejects staged path pointing back to source", func(t *testing.T) {
		if _, err := verifyEdit(context.Background(), src, kept, srcPath); err == nil {
			t.Fatal("expected error when staged equals source")
		}
	})

	t.Run("rejects mismatched extension", func(t *testing.T) {
		badExt := stagedDestPath(t, srcPath, "wrong.mp4")
		data, _ := os.ReadFile(validStaged)
		if err := os.WriteFile(badExt, data, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := verifyEdit(context.Background(), src, kept, badExt); err == nil {
			t.Fatal("expected error for mismatched extension")
		}
	})

	t.Run("rejects outside workspace", func(t *testing.T) {
		outside := filepath.Join(root, "outside.mkv")
		data, _ := os.ReadFile(validStaged)
		if err := os.WriteFile(outside, data, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := verifyEdit(context.Background(), src, kept, outside); err == nil {
			t.Fatal("expected error for staged file outside workspace")
		}
	})

	t.Run("rejects zero byte staged file", func(t *testing.T) {
		empty := stagedDestPath(t, srcPath, "empty.mkv")
		if err := os.WriteFile(empty, nil, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := verifyEdit(context.Background(), src, kept, empty); err == nil {
			t.Fatal("expected error for zero-byte file")
		}
	})

	t.Run("rejects truncated output", func(t *testing.T) {
		trunc := stagedDestPath(t, srcPath, "truncated.mkv")
		data, err := os.ReadFile(validStaged)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(trunc, data[:len(data)/2], 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := verifyEdit(context.Background(), src, kept, trunc); err == nil {
			t.Fatal("expected error for truncated output")
		}
	})

	t.Run("rejects silent loss of audio track", func(t *testing.T) {
		missingAudio := stagedDestPath(t, srcPath, "missing_audio.mkv")
		runFFmpegFixture(t,
			"-i", validStaged,
			"-map", "0:v:0", "-map", "0:a:0",
			"-c", "copy",
			missingAudio,
		)
		if _, err := verifyEdit(context.Background(), src, kept, missingAudio); err == nil {
			t.Fatal("expected error when audio track is silently dropped")
		}
	})

	t.Run("rejects old full duration", func(t *testing.T) {
		fullCopy := stagedDestPath(t, srcPath, "full_copy.mkv")
		data, err := os.ReadFile(srcPath)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(fullCopy, data, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := verifyEdit(context.Background(), src, kept, fullCopy); err == nil {
			t.Fatal("expected error when staged file retains old full duration")
		}
	})

	t.Run("rejects changed source revision", func(t *testing.T) {
		stale := src
		stale.Revision = "deadbeef"
		if _, err := verifyEdit(context.Background(), stale, kept, validStaged); err == nil {
			t.Fatal("expected error for changed source revision")
		}
	})

	t.Run("honors cancelled context", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		if _, err := verifyEdit(ctx, src, kept, validStaged); err == nil {
			t.Fatal("expected error for cancelled context")
		}
	})

	t.Run("rejects corrupt container missing probe output", func(t *testing.T) {
		garbage := stagedDestPath(t, srcPath, "garbage.mkv")
		if err := os.WriteFile(garbage, []byte("not a real video container"), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := verifyEdit(context.Background(), src, kept, garbage); err == nil {
			t.Fatal("expected error for unprobeable file")
		}
	})
}

func TestVerifyEdit_DelayedAudioTrackPreservesOnset(t *testing.T) {
	requireFFmpegAndFFprobe(t)

	root := t.TempDir()
	srcPath := filepath.Join(root, "delayed.mkv")
	generateDelayedSecondAudioFixture(t, srcPath)

	srcProbe := probeJSONForTest(t, srcPath)
	var srcVideoStart, srcA1Start float64
	audioSeen := 0
	for _, s := range srcProbe.Streams {
		switch s.CodecType {
		case "video":
			srcVideoStart, _ = strconv.ParseFloat(strings.TrimSpace(s.StartTime), 64)
		case "audio":
			if audioSeen == 1 {
				srcA1Start, _ = strconv.ParseFloat(strings.TrimSpace(s.StartTime), 64)
			}
			audioSeen++
		}
	}
	srcDelayMs := (srcA1Start - srcVideoStart) * 1000
	if math.Abs(srcDelayMs-250) > 40 {
		t.Fatalf("fixture sanity check failed: expected track 1 muxed delay ~250ms, got %.1fms (v=%.3f a1=%.3f)", srcDelayMs, srcVideoStart, srcA1Start)
	}

	src := inspectTestEditSource(t, root, srcPath)
	kept := []EditRange{{StartMs: 0, EndMs: 2000}, {StartMs: 4000, EndMs: 6000}}
	staged := stagedDestPath(t, srcPath, "delayed_staged.mkv")

	if err := renderPrecise(context.Background(), src, kept, staged, nil); err != nil {
		t.Fatalf("renderPrecise failed: %v", err)
	}

	// Verify decoded signal onset of track 1 against the video clock.
	_, a1OnsetSec := detectAudioOnsetSec(t, staged, 1, 0.01)
	if a1OnsetSec < 0 {
		t.Fatalf("track 1 in staged output is completely silent")
	}
	stagedProbe := probeJSONForTest(t, staged)
	var stagedVideoStart float64
	for _, s := range stagedProbe.Streams {
		if s.CodecType == "video" {
			stagedVideoStart, _ = strconv.ParseFloat(strings.TrimSpace(s.StartTime), 64)
			break
		}
	}
	onsetDelayMs := (a1OnsetSec - stagedVideoStart) * 1000
	t.Logf("delayed audio track 1 onset relative to video clock: %.1f ms", onsetDelayMs)
	if math.Abs(onsetDelayMs-250) > 40 {
		t.Fatalf("track 1 lost its muxed 250ms delay: got %.1f ms onset relative to video clock", onsetDelayMs)
	}

	if _, err := verifyEdit(context.Background(), src, kept, staged); err != nil {
		t.Fatalf("verifyEdit rejected valid delayed-audio staged output: %v", err)
	}
}

func TestVerifyEdit_NonZeroTimestampOriginMatchesControl(t *testing.T) {
	requireFFmpegAndFFprobe(t)

	root := t.TempDir()
	controlPath := filepath.Join(root, "control.mkv")
	shiftedPath := filepath.Join(root, "shifted.mkv")
	generateThreeSceneFixture(t, controlPath, 2)

	// Remux control to start at +5s.
	runFFmpegFixture(t,
		"-itsoffset", "5",
		"-i", controlPath,
		"-c", "copy",
		shiftedPath,
	)

	shiftedProbe := probeJSONForTest(t, shiftedPath)
	originSec, _ := strconv.ParseFloat(strings.TrimSpace(shiftedProbe.Format.StartTime), 64)
	if math.Abs(originSec-5.0) > 0.25 {
		t.Fatalf("fixture sanity check failed: expected shifted start_time ~5s, got %.3fs", originSec)
	}

	kept := []EditRange{{StartMs: 0, EndMs: 2000}, {StartMs: 4000, EndMs: 6000}}

	ctrlSrc := inspectTestEditSource(t, root, controlPath)
	ctrlStaged := stagedDestPath(t, controlPath, "ctrl_staged.mkv")
	if err := renderPrecise(context.Background(), ctrlSrc, kept, ctrlStaged, nil); err != nil {
		t.Fatalf("renderPrecise control failed: %v", err)
	}

	shiftSrc := inspectTestEditSource(t, root, shiftedPath)
	shiftStaged := stagedDestPath(t, shiftedPath, "shift_staged.mkv")
	if err := renderPrecise(context.Background(), shiftSrc, kept, shiftStaged, nil); err != nil {
		t.Fatalf("renderPrecise shifted failed: %v", err)
	}

	// Verify scenes match control: ~1.0s should be red, ~3.0s should be blue.
	cr, cg, cb := extractFrameRGBMean(t, ctrlStaged, 1.0)
	sr, sg, sb := extractFrameRGBMean(t, shiftStaged, 1.0)
	if math.Abs(cr-sr) > 20 || math.Abs(cg-sg) > 20 || math.Abs(cb-sb) > 20 {
		t.Fatalf("first scene mismatch at 1.0s: ctrl=(%.0f,%.0f,%.0f) shifted=(%.0f,%.0f,%.0f)", cr, cg, cb, sr, sg, sb)
	}
	cr2, cg2, cb2 := extractFrameRGBMean(t, ctrlStaged, 3.0)
	sr2, sg2, sb2 := extractFrameRGBMean(t, shiftStaged, 3.0)
	if math.Abs(cr2-sr2) > 20 || math.Abs(cg2-sg2) > 20 || math.Abs(cb2-sb2) > 20 {
		t.Fatalf("second scene mismatch at 3.0s: ctrl=(%.0f,%.0f,%.0f) shifted=(%.0f,%.0f,%.0f)", cr2, cg2, cb2, sr2, sg2, sb2)
	}

	verified, err := verifyEdit(context.Background(), shiftSrc, kept, shiftStaged)
	if err != nil {
		t.Fatalf("verifyEdit rejected valid shifted-origin staged output: %v", err)
	}
	if math.Abs(float64(verified.DurationMs-4000)) > 80 {
		t.Fatalf("expected ~4000ms retained duration for shifted origin, got %d", verified.DurationMs)
	}

	// Verify truncated shifted output is rejected.
	truncPath := stagedDestPath(t, shiftedPath, "shift_trunc.mkv")
	data, err := os.ReadFile(shiftStaged)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(truncPath, data[:len(data)/2], 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := verifyEdit(context.Background(), shiftSrc, kept, truncPath); err == nil {
		t.Fatal("expected verifyEdit to reject truncated shifted-origin output")
	}
}
