package backend

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math"
	"math/bits"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"
	"time"
)

const (
	dhashGridWidth  = 9
	dhashGridHeight = 8
	dhashLongEnvVar = "AMON_HEN_DHASH_LONG_MEDIA"
)

type dhashVariant string

const (
	dhashVarPixelRef  dhashVariant = "pixel_ref"
	dhashVarOnly      dhashVariant = "dhash_only"
	dhashVarPrefilter dhashVariant = "dhash_prefilter"
)

type dhashEvalResult struct {
	variant          dhashVariant
	threshold        int
	candidates       []PauseCandidate
	scoreWall        time.Duration
	totalWall        time.Duration
	decoderStarts    int
	frameCount       int
	inputSHA256      string
	pixelChecks      int
	dhashFastRejects int
}

type dhashLabeledFixture struct {
	name        string
	calibration bool
	truth       []variantTimeRange
	build       func(tb testing.TB, out string)
}

type dhashAccuracy struct {
	falsePositives int
	falseNegatives int
	maxStartErrMs  int64
	maxEndErrMs    int64
}

// computePauseDHash9x8 reduces a width x height grayscale frame to 9x8 using
// deterministic integer box-averaging and emits a 64-bit horizontal difference hash.
func computePauseDHash9x8(frame []byte, width, height int) uint64 {
	if len(frame) < width*height || width < dhashGridWidth || height < dhashGridHeight {
		return 0
	}
	var grid [dhashGridWidth * dhashGridHeight]uint8
	for gy := 0; gy < dhashGridHeight; gy++ {
		y0 := gy * height / dhashGridHeight
		y1 := (gy + 1) * height / dhashGridHeight
		for gx := 0; gx < dhashGridWidth; gx++ {
			x0 := gx * width / dhashGridWidth
			x1 := (gx + 1) * width / dhashGridWidth
			var sum int
			var cnt int
			for y := y0; y < y1; y++ {
				rowOff := y * width
				for x := x0; x < x1; x++ {
					sum += int(frame[rowOff+x])
					cnt++
				}
			}
			if cnt > 0 {
				grid[gy*dhashGridWidth+gx] = uint8(sum / cnt)
			}
		}
	}

	var hash uint64
	var bit uint
	for gy := 0; gy < dhashGridHeight; gy++ {
		row := gy * dhashGridWidth
		for gx := 0; gx < dhashGridWidth-1; gx++ {
			if grid[row+gx] > grid[row+gx+1] {
				hash |= 1 << bit
			}
			bit++
		}
	}
	return hash
}

func pauseDHashHamming(a, b uint64) int {
	return bits.OnesCount64(a ^ b)
}

func dhashSyntheticDiff(still bool) editPauseFrameDiff {
	if still {
		return editPauseFrameDiff{meanDiff: 0, changedFrac: 0}
	}
	return editPauseFrameDiff{meanDiff: 255, changedFrac: 1}
}

func scorePauseStreamVariant(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	variant dhashVariant,
	hammingThreshold int,
) (dhashEvalResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return dhashEvalResult{}, err
	}

	start := time.Now()
	curFrame := make([]byte, editPauseFrameSize)
	prevFrame := make([]byte, editPauseFrameSize)
	refFrame := make([]byte, editPauseFrameSize)
	tracker := newPauseRunTracker(revision, durationMs)
	hasher := sha256.New()

	var (
		hasPrev      bool
		prevHash     uint64
		refHash      uint64
		frameIdx     int
		pixelChecks  int
		fastRejects  int
		scoreElapsed time.Duration
		worstDiff    = worstPauseRegionDiff()
	)

	for {
		if err := ctx.Err(); err != nil {
			return dhashEvalResult{}, err
		}
		_, err := io.ReadFull(r, curFrame)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return dhashEvalResult{}, fmt.Errorf("read frame %d: %w", frameIdx, err)
		}
		hasher.Write(curFrame)

		tsMs := int64(frameIdx) * editPauseFrameMs
		frameIdx++

		s0 := time.Now()
		if !hasPrev {
			copy(prevFrame, curFrame)
			if variant != dhashVarPixelRef {
				prevHash = computePauseDHash9x8(curFrame, editPauseWidth, editPauseHeight)
			}
			tracker.prevTsMs = tsMs
			hasPrev = true
			scoreElapsed += time.Since(s0)
			continue
		}

		black := isBlackPauseFrame(curFrame)
		switch variant {
		case dhashVarPixelRef:
			pixelChecks++
			adjDiff := comparePauseFrameRegions(prevFrame, curFrame)
			var refDiff editPauseRegionDiff
			if tracker.inRun {
				refDiff = comparePauseFrameRegions(refFrame, curFrame)
			}
			if tracker.addSampleRegions(tsMs, black, adjDiff, refDiff) {
				copy(refFrame, prevFrame)
			}
		case dhashVarOnly:
			curHash := computePauseDHash9x8(curFrame, editPauseWidth, editPauseHeight)
			adjStill := pauseDHashHamming(prevHash, curHash) <= hammingThreshold
			refStill := !tracker.inRun || pauseDHashHamming(refHash, curHash) <= hammingThreshold
			if tracker.addSample(tsMs, black, dhashSyntheticDiff(adjStill), dhashSyntheticDiff(refStill)) {
				refHash = prevHash
			}
			prevHash = curHash
		case dhashVarPrefilter:
			curHash := computePauseDHash9x8(curFrame, editPauseWidth, editPauseHeight)
			adjHashOK := pauseDHashHamming(prevHash, curHash) <= hammingThreshold
			refHashOK := !tracker.inRun || pauseDHashHamming(refHash, curHash) <= hammingThreshold
			if (!tracker.inRun && !adjHashOK) || (tracker.inRun && !refHashOK && !adjHashOK) {
				fastRejects++
				if tracker.addSampleRegions(tsMs, black, worstDiff, worstDiff) {
					copy(refFrame, prevFrame)
					refHash = prevHash
				}
			} else {
				pixelChecks++
				adjDiff := comparePauseFrameRegions(prevFrame, curFrame)
				var refDiff editPauseRegionDiff
				if tracker.inRun {
					refDiff = comparePauseFrameRegions(refFrame, curFrame)
				}
				if tracker.addSampleRegions(tsMs, black, adjDiff, refDiff) {
					copy(refFrame, prevFrame)
					refHash = prevHash
				}
			}
			prevHash = curHash
		default:
			return dhashEvalResult{}, fmt.Errorf("unknown dhash variant %q", variant)
		}
		copy(prevFrame, curFrame)
		scoreElapsed += time.Since(s0)
	}

	if durationMs >= editPauseMinDurationMs && frameIdx == 0 {
		return dhashEvalResult{}, fmt.Errorf("no frames decoded for pause detection")
	}

	return dhashEvalResult{
		variant:          variant,
		threshold:        hammingThreshold,
		candidates:       tracker.finish(),
		scoreWall:        scoreElapsed,
		totalWall:        time.Since(start),
		frameCount:       frameIdx,
		inputSHA256:      hex.EncodeToString(hasher.Sum(nil)),
		pixelChecks:      pixelChecks,
		dhashFastRejects: fastRejects,
	}, nil
}

func runDHashEndToEndFFmpeg(
	ctx context.Context,
	src EditSource,
	variant dhashVariant,
	hammingThreshold int,
) (dhashEvalResult, error) {
	if src.DurationMs < editPauseMinDurationMs {
		return dhashEvalResult{
			variant:    variant,
			threshold:  hammingThreshold,
			candidates: []PauseCandidate{},
		}, nil
	}

	args := buildLegacyPauseArgs(src.Path)
	start := time.Now()
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	hideWindow(cmd)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return dhashEvalResult{}, fmt.Errorf("stdout pipe: %w", err)
	}
	stderr := &boundedStderrBuffer{max: editPauseMaxStderr}
	cmd.Stderr = stderr
	if err := cmd.Start(); err != nil {
		return dhashEvalResult{}, fmt.Errorf("start ffmpeg: %w", err)
	}

	res, scoreErr := scorePauseStreamVariant(ctx, stdout, src.Revision, src.DurationMs, variant, hammingThreshold)
	if scoreErr != nil {
		_ = stdout.Close()
		_ = cmd.Wait()
		return dhashEvalResult{}, scoreErr
	}
	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return dhashEvalResult{}, ctx.Err()
		}
		return dhashEvalResult{}, fmt.Errorf("ffmpeg failed: %s: %w", stderr.String(), err)
	}
	res.decoderStarts = 1
	res.totalWall = time.Since(start)
	return res, nil
}

func evalDHashAccuracy(truth []variantTimeRange, got []PauseCandidate) dhashAccuracy {
	var acc dhashAccuracy
	used := make([]bool, len(got))
	for _, tr := range truth {
		bestIdx := -1
		var bestErr int64 = math.MaxInt64
		for j, gc := range got {
			if used[j] || min(gc.EndMs, tr.endMs) <= max(gc.StartMs, tr.startMs) {
				continue
			}
			errSum := absInt64(gc.StartMs-tr.startMs) + absInt64(gc.EndMs-tr.endMs)
			if errSum < bestErr {
				bestErr = errSum
				bestIdx = j
			}
		}
		if bestIdx < 0 {
			acc.falseNegatives++
			continue
		}
		used[bestIdx] = true
		gc := got[bestIdx]
		acc.maxStartErrMs = max(acc.maxStartErrMs, absInt64(gc.StartMs-tr.startMs))
		acc.maxEndErrMs = max(acc.maxEndErrMs, absInt64(gc.EndMs-tr.endMs))
	}
	for _, u := range used {
		if !u {
			acc.falsePositives++
		}
	}
	return acc
}

func dhashLabeledFixtures() []dhashLabeledFixture {
	return []dhashLabeledFixture{
		{
			name:        "cal_static_pause",
			calibration: true,
			truth:       []variantTimeRange{{startMs: 10_000, endMs: 135_000}},
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "320x180", 5, 10, 125, "0x406080", "-g", "10", "-keyint_min", "10")
			},
		},
		{
			name:        "cal_quiet_moving",
			calibration: true,
			truth:       nil,
			build: func(tb testing.TB, out string) {
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=150",
					"-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=150",
					"-map", "0:v:0", "-map", "1:a:0",
					"-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
		{
			name:        "cal_hud_animation",
			calibration: true,
			truth:       []variantTimeRange{{startMs: 10_000, endMs: 135_000}},
			build: func(tb testing.TB, out string) {
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=10",
					"-f", "lavfi", "-i", "color=c=0x406080:size=320x180:rate=5:duration=125",
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=10",
					"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=145",
					"-filter_complex", "[1:v]drawbox=x='mod(t*40,iw-12)':y='mod(t*20,ih-12)':w=10:h=10:color=white:t=fill[s];[0:v][s][2:v]concat=n=3:v=1:a=0[v]",
					"-map", "[v]", "-map", "3:a:0",
					"-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-keyint_min", "10", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
		{
			name:        "cal_flat_scene_switch",
			calibration: true,
			truth:       nil,
			build: func(tb testing.TB, out string) {
				// Distinct flat color scenes alternate every 65s; both share dHash=0.
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=10",
					"-f", "lavfi", "-i", "color=c=0x305070:size=320x180:rate=5:duration=65",
					"-f", "lavfi", "-i", "color=c=0x907050:size=320x180:rate=5:duration=65",
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=10",
					"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=150",
					"-filter_complex", "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]",
					"-map", "[v]", "-map", "4:a:0",
					"-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-keyint_min", "10", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
		{
			name:        "hold_static_with_audio",
			calibration: false,
			truth:       []variantTimeRange{{startMs: 10_000, endMs: 150_000}},
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "320x180", 5, 10, 140, "0x507090", "-g", "25", "-keyint_min", "25")
			},
		},
		{
			name:        "hold_quiet_moving",
			calibration: false,
			truth:       nil,
			build: func(tb testing.TB, out string) {
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "mandelbrot=size=320x180:rate=5",
					"-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono",
					"-t", "145",
					"-map", "0:v:0", "-map", "1:a:0",
					"-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
		{
			name:        "hold_two_pauses",
			calibration: false,
			truth:       []variantTimeRange{{startMs: 10_000, endMs: 140_000}, {startMs: 155_000, endMs: 285_000}},
			build: func(tb testing.TB, out string) {
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=10",
					"-f", "lavfi", "-i", "color=c=0x406080:size=320x180:rate=5:duration=130",
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=15",
					"-f", "lavfi", "-i", "color=c=0x604080:size=320x180:rate=5:duration=130",
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=10",
					"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=295",
					"-filter_complex", "[0:v][1:v][2:v][3:v][4:v]concat=n=5:v=1:a=0[v]",
					"-map", "[v]", "-map", "5:a:0",
					"-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-keyint_min", "25", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
	}
}

func makeHorizontalGradientFrame(brightToDark bool) []byte {
	buf := make([]byte, editPauseFrameSize)
	for y := 0; y < editPauseHeight; y++ {
		row := y * editPauseWidth
		for x := 0; x < editPauseWidth; x++ {
			v := byte(x * 255 / (editPauseWidth - 1))
			if brightToDark {
				v = 255 - v
			}
			buf[row+x] = v
		}
	}
	return buf
}

func shiftFrameBrightness(base []byte, delta int) []byte {
	out := make([]byte, len(base))
	for i, px := range base {
		v := int(px) + delta
		if v < 0 {
			v = 0
		} else if v > 255 {
			v = 255
		}
		out[i] = byte(v)
	}
	return out
}

func shiftFrameHorizontal(base []byte, shiftX int) []byte {
	out := make([]byte, len(base))
	for y := 0; y < editPauseHeight; y++ {
		row := y * editPauseWidth
		for x := 0; x < editPauseWidth; x++ {
			sx := (x + shiftX) % editPauseWidth
			if sx < 0 {
				sx += editPauseWidth
			}
			out[row+x] = base[row+sx]
		}
	}
	return out
}

func buildSyntheticOneHourPauseStream() ([]byte, int64) {
	const (
		totalSec   = 3600
		frameCount = totalSec / 5 // 720 frames @ 1/5 fps
	)
	staticA := makeHorizontalGradientFrame(false)
	staticB := makeHorizontalGradientFrame(true)
	var stream bytes.Buffer
	stream.Grow(frameCount * editPauseFrameSize)
	for i := 0; i < frameCount; i++ {
		sec := i * 5
		if sec >= 1200 && sec < 1800 {
			stream.Write(staticA)
		} else if i%2 == 0 {
			stream.Write(staticA)
		} else {
			stream.Write(staticB)
		}
	}
	return stream.Bytes(), totalSec * 1000
}

func TestPauseDHash(t *testing.T) {
	t.Run("constant_and_flat_scenes_collide", func(t *testing.T) {
		dark := makeGrayFrame(40)
		bright := makeGrayFrame(210)
		hDark := computePauseDHash9x8(dark, editPauseWidth, editPauseHeight)
		hBright := computePauseDHash9x8(bright, editPauseWidth, editPauseHeight)
		if hDark != 0 || hBright != 0 {
			t.Fatalf("expected flat frames to hash to 0, got dark=0x%x bright=0x%x", hDark, hBright)
		}
		if d := pauseDHashHamming(hDark, hBright); d != 0 {
			t.Fatalf("expected Hamming distance 0 between distinct flat scenes, got %d", d)
		}
		diff := comparePauseFrames(dark, bright)
		if isLowMotionDiff(diff, editPauseAdjacentDiffMax, editPauseChangedFracMax) {
			t.Fatalf("pixel scorer must distinguish flat 40 vs 210, got %+v", diff)
		}
		t.Logf("collision verified: flat(40) and flat(210) share dHash=0x%x while pixel meanDiff=%.1f", hDark, diff.meanDiff)
	})

	t.Run("brightness_shift_preserves_hash", func(t *testing.T) {
		gradA := makeHorizontalGradientFrame(false)
		gradB := shiftFrameBrightness(gradA, 35)
		hA := computePauseDHash9x8(gradA, editPauseWidth, editPauseHeight)
		hB := computePauseDHash9x8(gradB, editPauseWidth, editPauseHeight)
		if d := pauseDHashHamming(hA, hB); d != 0 {
			t.Fatalf("expected uniform brightness shift to preserve dHash on non-clipped gradient, got dist=%d (0x%x vs 0x%x)", d, hA, hB)
		}
		diff := comparePauseFrames(gradA, gradB)
		if diff.meanDiff < 20 {
			t.Fatalf("expected substantial pixel difference for brightness shift, got meanDiff=%.2f", diff.meanDiff)
		}
		t.Logf("brightness shift: dHash dist=0 (hA=0x%x hB=0x%x), pixel meanDiff=%.2f changedFrac=%.3f", hA, hB, diff.meanDiff, diff.changedFrac)
	})

	t.Run("opposite_gradients_max_distance", func(t *testing.T) {
		l2r := makeHorizontalGradientFrame(false)
		r2l := makeHorizontalGradientFrame(true)
		hL2R := computePauseDHash9x8(l2r, editPauseWidth, editPauseHeight)
		hR2L := computePauseDHash9x8(r2l, editPauseWidth, editPauseHeight)
		dist := pauseDHashHamming(hL2R, hR2L)
		if dist != 64 {
			t.Fatalf("expected Hamming distance 64 for opposite gradients, got %d (0x%x vs 0x%x)", dist, hL2R, hR2L)
		}
	})

	t.Run("small_hud_animation_and_camera_motion", func(t *testing.T) {
		base := makeHorizontalGradientFrame(false)
		withHUD := cloneFrameWithBoxChange(base, 8, 8, 255)
		hudDist := pauseDHashHamming(
			computePauseDHash9x8(base, editPauseWidth, editPauseHeight),
			computePauseDHash9x8(withHUD, editPauseWidth, editPauseHeight),
		)
		panned := shiftFrameHorizontal(base, 24)
		panDist := pauseDHashHamming(
			computePauseDHash9x8(base, editPauseWidth, editPauseHeight),
			computePauseDHash9x8(panned, editPauseWidth, editPauseHeight),
		)
		if panDist == 0 {
			t.Fatalf("expected horizontal camera motion to change dHash")
		}
		t.Logf("small 8x8 HUD dist=%d, 24px horizontal pan dist=%d", hudDist, panDist)
	})

	t.Run("synthetic_one_hour_bounded_memory", func(t *testing.T) {
		raw, totalDurMs := buildSyntheticOneHourPauseStream()

		var refHash string
		for _, v := range []dhashVariant{dhashVarPixelRef, dhashVarOnly, dhashVarPrefilter} {
			runtime.GC()
			var mBefore, mAfter runtime.MemStats
			runtime.ReadMemStats(&mBefore)
			res, err := scorePauseStreamVariant(context.Background(), bytes.NewReader(raw), "rev-1h", totalDurMs, v, 2)
			runtime.ReadMemStats(&mAfter)
			if err != nil {
				t.Fatalf("%s 1h stream failed: %v", v, err)
			}
			if refHash == "" {
				refHash = res.inputSHA256
			} else if res.inputSHA256 != refHash {
				t.Fatalf("input frame mismatch for %s", v)
			}
			if len(res.candidates) != 1 {
				t.Fatalf("expected 1 candidate on 1h synthetic stream for %s, got %+v", v, res.candidates)
			}
			deltaHeap := int64(mAfter.TotalAlloc - mBefore.TotalAlloc)
			t.Logf("1h synthetic variant=%s frames=%d score=%v totalAllocBytes=%d liveHeapDelta=%d pixelChecks=%d fastRejects=%d cands=%+v",
				v, res.frameCount, res.scoreWall, deltaHeap, int64(mAfter.HeapAlloc)-int64(mBefore.HeapAlloc), res.pixelChecks, res.dhashFastRejects, res.candidates)
		}
	})

	t.Run("calibration_and_heldout_sweep", func(t *testing.T) {
		requireFFmpeg(t)
		tmp := t.TempDir()
		thresholds := []int{0, 2, 4, 8}

		var calFixtures, holdFixtures []dhashLabeledFixture
		for _, fx := range dhashLabeledFixtures() {
			if fx.calibration {
				calFixtures = append(calFixtures, fx)
			} else {
				holdFixtures = append(holdFixtures, fx)
			}
		}

		decodeAll := func(fxs []dhashLabeledFixture) map[string]EditSource {
			out := make(map[string]EditSource, len(fxs))
			for _, fx := range fxs {
				p := filepath.Join(tmp, fx.name+".mp4")
				fx.build(t, p)
				out[fx.name] = makeVariantSource(t, p)
			}
			return out
		}
		calSrcs := decodeAll(calFixtures)
		holdSrcs := decodeAll(holdFixtures)

		t.Logf("Calibration threshold sweep (Hamming 0, 2, 4, 8):")
		lockedThr := 0
		bestScore := math.MaxInt
		for _, thr := range thresholds {
			totalFP, totalFN := 0, 0
			for _, fx := range calFixtures {
				src := calSrcs[fx.name]
				res, err := runDHashEndToEndFFmpeg(context.Background(), src, dhashVarPrefilter, thr)
				if err != nil {
					t.Fatalf("cal %s thr=%d failed: %v", fx.name, thr, err)
				}
				acc := evalDHashAccuracy(fx.truth, res.candidates)
				totalFP += acc.falsePositives
				totalFN += acc.falseNegatives
				t.Logf("  cal fixture=%s thr=%d variant=dhash_prefilter wall=%v score=%v pixelChecks=%d fastRejects=%d FP=%d FN=%d startErr=%dms endErr=%dms",
					fx.name, thr, res.totalWall, res.scoreWall, res.pixelChecks, res.dhashFastRejects,
					acc.falsePositives, acc.falseNegatives, acc.maxStartErrMs, acc.maxEndErrMs)
			}
			score := totalFP*10 + totalFN*10
			if score < bestScore {
				bestScore = score
				lockedThr = thr
			}
		}
		t.Logf("Locked threshold from calibration: %d", lockedThr)

		for _, fx := range holdFixtures {
			src := holdSrcs[fx.name]
			var refSHA string
			for _, v := range []dhashVariant{dhashVarPixelRef, dhashVarOnly, dhashVarPrefilter} {
				res, err := runDHashEndToEndFFmpeg(context.Background(), src, v, lockedThr)
				if err != nil {
					t.Fatalf("hold %s %s failed: %v", fx.name, v, err)
				}
				if refSHA == "" {
					refSHA = res.inputSHA256
				} else if res.inputSHA256 != refSHA {
					t.Fatalf("frame stream SHA-256 mismatch on %s for %s", fx.name, v)
				}
				acc := evalDHashAccuracy(fx.truth, res.candidates)
				t.Logf("  hold fixture=%s variant=%s thr=%d wall=%v score=%v frames=%d pixelChecks=%d fastRejects=%d FP=%d FN=%d startErr=%dms endErr=%dms",
					fx.name, v, lockedThr, res.totalWall, res.scoreWall, res.frameCount, res.pixelChecks, res.dhashFastRejects,
					acc.falsePositives, acc.falseNegatives, acc.maxStartErrMs, acc.maxEndErrMs)
			}
		}
	})

	t.Run("optional_real_hour_plus_media", func(t *testing.T) {
		path := strings.TrimSpace(os.Getenv(dhashLongEnvVar))
		if path == "" {
			t.Skipf("no hour-plus local recording provided; set %s to include a real long recording", dhashLongEnvVar)
		}
		requireFFmpeg(t)
		src := makeVariantSource(t, path)
		if src.DurationMs < 3600_000 {
			t.Skipf("%s duration %dms is under 1 hour", path, src.DurationMs)
		}
		var refSHA string
		for _, v := range []dhashVariant{dhashVarPixelRef, dhashVarOnly, dhashVarPrefilter} {
			res, err := runDHashEndToEndFFmpeg(context.Background(), src, v, 0)
			if err != nil {
				t.Fatalf("long media %s failed: %v", v, err)
			}
			if refSHA == "" {
				refSHA = res.inputSHA256
			} else if res.inputSHA256 != refSHA {
				t.Fatalf("frame stream mismatch on long media for %s", v)
			}
			t.Logf("real_1h variant=%s dur=%dms wall=%v score=%v frames=%d pixelChecks=%d fastRejects=%d cands=%d",
				v, src.DurationMs, res.totalWall, res.scoreWall, res.frameCount, res.pixelChecks, res.dhashFastRejects, len(res.candidates))
		}
	})
}

func BenchmarkPauseDHash(b *testing.B) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		b.Skip("ffmpeg not available in PATH")
	}

	b.StopTimer()
	tmp := b.TempDir()
	lockedThreshold := 0

	// Generate held-out fixtures for end-to-end FFmpeg decode + score comparison.
	var fixtures []dhashLabeledFixture
	for _, fx := range dhashLabeledFixtures() {
		if !fx.calibration {
			fixtures = append(fixtures, fx)
		}
	}
	sources := make(map[string]EditSource, len(fixtures))
	for _, fx := range fixtures {
		p := filepath.Join(tmp, fx.name+".mp4")
		fx.build(b, p)
		sources[fx.name] = makeVariantSource(b, p)
	}

	// Build a deterministic 1-hour (720 frame) raw stream for isolated scoring cost.
	synthRaw, synthDurMs := buildSyntheticOneHourPauseStream()

	variants := []dhashVariant{dhashVarPixelRef, dhashVarOnly, dhashVarPrefilter}
	orders := [][]dhashVariant{
		{dhashVarPixelRef, dhashVarOnly, dhashVarPrefilter},
		{dhashVarOnly, dhashVarPrefilter, dhashVarPixelRef},
		{dhashVarPrefilter, dhashVarPixelRef, dhashVarOnly},
	}

	b.StartTimer()
	for i := 0; i < b.N; i++ {
		b.StopTimer()
		// 1. Isolated scoring benchmark on 1-hour synthetic stream (no FFmpeg I/O).
		b.Logf("Isolated 1h scoring (720 frames @ 1/5 fps, threshold=%d):", lockedThreshold)
		b.Logf("| Variant | Median score (us) | Total (us) | Allocs (TotalAlloc B) | LiveHeapDelta (B) | PixelChecks | FastRejects |")
		b.Logf("|---|---:|---:|---:|---:|---:|---:|")
		for _, v := range variants {
			var scoreTimes []time.Duration
			var lastRes dhashEvalResult
			var lastAlloc uint64
			var lastLive int64
			for r := 0; r < 3; r++ {
				runtime.GC()
				var mBefore, mAfter runtime.MemStats
				runtime.ReadMemStats(&mBefore)
				res, err := scorePauseStreamVariant(context.Background(), bytes.NewReader(synthRaw), "bench-1h", synthDurMs, v, lockedThreshold)
				runtime.ReadMemStats(&mAfter)
				if err != nil {
					b.Fatalf("isolated %s failed: %v", v, err)
				}
				scoreTimes = append(scoreTimes, res.scoreWall)
				lastRes = res
				lastAlloc = mAfter.TotalAlloc - mBefore.TotalAlloc
				lastLive = int64(mAfter.HeapAlloc) - int64(mBefore.HeapAlloc)
			}
			sort.Slice(scoreTimes, func(a, c int) bool { return scoreTimes[a] < scoreTimes[c] })
			med := scoreTimes[len(scoreTimes)/2]
			b.Logf("| %s | %.1f | %.1f | %d | %d | %d | %d |",
				v,
				float64(med.Nanoseconds())/1000.0,
				float64(lastRes.totalWall.Nanoseconds())/1000.0,
				lastAlloc,
				lastLive,
				lastRes.pixelChecks,
				lastRes.dhashFastRejects,
			)
			b.ReportMetric(float64(med.Nanoseconds())/1000.0, fmt.Sprintf("synth1h_%s_score_us", v))
		}

		// 2. Rotated 3-round end-to-end FFmpeg decode + score benchmark.
		b.Logf("End-to-end FFmpeg decode+score (3 rotated rounds, threshold=%d):", lockedThreshold)
		b.Logf("| Fixture | Variant | First (ms) | Median(3) (ms) | Med score (us) | vs pixel_ref | DecoderStarts | FP | FN | StartErr(ms) | EndErr(ms) |")
		b.Logf("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
		for _, fx := range fixtures {
			src := sources[fx.name]
			first := make(map[dhashVariant]dhashEvalResult)
			walls := map[dhashVariant][]time.Duration{}
			scores := map[dhashVariant][]time.Duration{}
			last := make(map[dhashVariant]dhashEvalResult)
			var refSHA string

			for roundIdx, order := range orders {
				for _, v := range order {
					res, err := runDHashEndToEndFFmpeg(context.Background(), src, v, lockedThreshold)
					if err != nil {
						b.Fatalf("bench %s/%s failed: %v", fx.name, v, err)
					}
					if refSHA == "" {
						refSHA = res.inputSHA256
					} else if res.inputSHA256 != refSHA {
						b.Fatalf("frame SHA-256 mismatch %s/%s", fx.name, v)
					}
					if roundIdx == 0 {
						first[v] = res
					}
					walls[v] = append(walls[v], res.totalWall)
					scores[v] = append(scores[v], res.scoreWall)
					last[v] = res
				}
			}

			refMed := medianVariantDuration(walls[dhashVarPixelRef])
			for _, v := range variants {
				medWall := medianVariantDuration(walls[v])
				medScore := medianVariantDuration(scores[v])
				deltaPct := (1.0 - float64(medWall)/float64(refMed)) * 100.0
				acc := evalDHashAccuracy(fx.truth, last[v].candidates)
				b.Logf("| %s | %s | %.1f | %.1f | %.1f | %+.1f%% | %d | %d | %d | %d | %d |",
					fx.name, v,
					float64(first[v].totalWall.Microseconds())/1000.0,
					float64(medWall.Microseconds())/1000.0,
					float64(medScore.Nanoseconds())/1000.0,
					deltaPct,
					last[v].decoderStarts,
					acc.falsePositives,
					acc.falseNegatives,
					acc.maxStartErrMs,
					acc.maxEndErrMs,
				)
				b.ReportMetric(float64(medWall.Microseconds())/1000.0, fmt.Sprintf("%s_%s_median_ms", fx.name, v))
			}
		}
		b.StartTimer()
	}
}
