package backend

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
)

const (
	variantBoundaryTolMs    = int64(1000)
	variantPeakTol          = 1e-12
	variantMaxSafeGapMs     = int64(15_000)
	variantKeyframeFallback = 0.85
	variantMaxConfirmRanges = 4
)

var showinfoPTSRe = regexp.MustCompile(`pts_time:([0-9]+(?:\.[0-9]+)?)`)

type variantName string

const (
	variantSWRef    variantName = "sw_ref"
	variantGPUCUDA  variantName = "gpu_cuda"
	variantKFHybrid variantName = "keyframe_hybrid"
)

type variantFixture struct {
	name      string
	ext       string
	target    bool
	expectGap bool
	build     func(tb testing.TB, path string)
}

type variantTimeRange struct {
	startMs int64
	endMs   int64
}

type variantRunResult struct {
	variant      variantName
	candidates   []PauseCandidate
	waveform     EditWaveform
	wall         time.Duration
	childCount   int
	fallbackUsed bool
	fallbackWhy  string
	confirmedCnt int
	keyframeCnt  int
	maxGapMs     int64
	skipped      bool
	skipReason   string
}

type variantAccuracy struct {
	falsePositives int
	falseNegatives int
	maxStartErrMs  int64
	maxEndErrMs    int64
	maxPeakDiff    float64
	wfMismatch     string
	passQuality    bool
}

type variantSampleFrame struct {
	ptsMs int64
	data  []byte
}

func buildSandwichedPauseFixture(tb testing.TB, out, size string, fps, leadSec, staticSec int, staticColor string, encArgs ...string) {
	tb.Helper()
	totalSec := leadSec*2 + staticSec
	args := []string{
		"-f", "lavfi", "-i", fmt.Sprintf("testsrc=size=%s:rate=%d:duration=%d", size, fps, leadSec),
		"-f", "lavfi", "-i", fmt.Sprintf("color=c=%s:size=%s:rate=%d:duration=%d", staticColor, size, fps, staticSec),
		"-f", "lavfi", "-i", fmt.Sprintf("testsrc=size=%s:rate=%d:duration=%d", size, fps, leadSec),
		"-f", "lavfi", "-i", fmt.Sprintf("sine=frequency=440:sample_rate=16000:duration=%d", totalSec),
		"-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
		"-map", "[v]", "-map", "3:a:0",
		"-c:v", "libx264", "-preset", "ultrafast", "-sc_threshold", "0",
	}
	args = append(args, encArgs...)
	args = append(args, "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "16000", "-ac", "1", out)
	runVariantFFmpeg(tb, args...)
}

func variantFixtures() []variantFixture {
	return []variantFixture{
		{
			name:   "short_gop",
			ext:    ".mp4",
			target: true,
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "320x180", 10, 10, 125, "0x406080", "-g", "10", "-keyint_min", "10")
			},
		},
		{
			name:      "long_gop",
			ext:       ".mp4",
			target:    true,
			expectGap: true,
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "320x180", 10, 10, 125, "0x406080", "-g", "200", "-keyint_min", "200")
			},
		},
		{
			name:      "irregular_kf",
			ext:       ".mp4",
			expectGap: true,
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "320x180", 10, 10, 125, "0x406080",
					"-g", "1500", "-keyint_min", "1500", "-force_key_frames", "0,10,12,25,60,115,134,140")
			},
		},
		{
			name: "vfr",
			ext:  ".mkv",
			build: func(tb testing.TB, out string) {
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=4",
					"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=4",
					"-vf", "setpts='if(lt(N,20),N/(10*TB),2+(N-20)/(5*TB))'",
					"-vsync", "vfr",
					"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
		{
			name: "dark_scene",
			ext:  ".mp4",
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "160x120", 5, 10, 125, "black", "-g", "10", "-keyint_min", "10")
			},
		},
		{
			name:   "hidden_motion",
			ext:    ".mp4",
			target: true,
			build: func(tb testing.TB, out string) {
				// Keyframes at every 10s are identical; inter-frames carry a bright moving band.
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "color=c=0x406080:size=320x180:rate=10:duration=145",
					"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=145",
					"-vf", "drawbox=x=0:y=0:w=iw:h=ih/2:color=white:t=fill:enable='gt(mod(t,10),1)*lt(mod(t,10),9)'",
					"-c:v", "libx264", "-preset", "ultrafast", "-g", "100", "-keyint_min", "100", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
		{
			name: "cursor_change",
			ext:  ".mp4",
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
			name: "offset_audio",
			ext:  ".mkv",
			build: func(tb testing.TB, out string) {
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=5",
					"-itsoffset", "0.75",
					"-f", "lavfi", "-i", "sine=frequency=520:sample_rate=16000:duration=4",
					"-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
		{
			name:   "trailing_menu",
			ext:    ".mp4",
			target: true,
			build: func(tb testing.TB, out string) {
				runVariantFFmpeg(tb,
					"-f", "lavfi", "-i", "testsrc=size=320x180:rate=5:duration=10",
					"-f", "lavfi", "-i", "color=c=0x406080:size=320x180:rate=5:duration=125",
					"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=135",
					"-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
					"-map", "[v]", "-map", "2:a:0",
					"-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-keyint_min", "10", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
					"-c:a", "aac", "-ar", "16000", "-ac", "1",
					out,
				)
			},
		},
		{
			name: "interval_119s",
			ext:  ".mp4",
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "160x120", 5, 5, 119, "0x406080", "-g", "10", "-keyint_min", "10")
			},
		},
		{
			name: "interval_120s",
			ext:  ".mp4",
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "160x120", 5, 5, 120, "0x406080", "-g", "10", "-keyint_min", "10")
			},
		},
		{
			name: "interval_121s",
			ext:  ".mp4",
			build: func(tb testing.TB, out string) {
				buildSandwichedPauseFixture(tb, out, "160x120", 5, 5, 121, "0x406080", "-g", "10", "-keyint_min", "10")
			},
		},
	}
}

func runVariantFFmpeg(tb testing.TB, args ...string) {
	tb.Helper()
	full := append([]string{"-y", "-v", "error", "-nostdin"}, args...)
	cmd := exec.Command("ffmpeg", full...)
	if out, err := cmd.CombinedOutput(); err != nil {
		tb.Fatalf("ffmpeg generate fixture failed: %v\n%s", err, string(out))
	}
}

func probeVariantCUDASupport(dir string) (bool, string) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		return false, "ffmpeg not found in PATH"
	}
	probePath := filepath.Join(dir, "cuda_probe.mp4")
	gen := exec.Command("ffmpeg",
		"-y", "-v", "error", "-nostdin",
		"-f", "lavfi", "-i", "testsrc=size=320x180:rate=10:duration=1",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		probePath,
	)
	if out, err := gen.CombinedOutput(); err != nil {
		return false, fmt.Sprintf("cuda probe fixture failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	defer os.Remove(probePath)

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ffmpeg",
		"-v", "error", "-nostdin",
		"-hwaccel", "cuda",
		"-i", probePath,
		"-f", "null", "-",
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return false, fmt.Sprintf("cuda hardware decode unavailable: %s", msg)
	}
	return true, "ok"
}

func makeVariantSource(tb testing.TB, path string) EditSource {
	tb.Helper()
	canonPath, err := canonicalizePath(path)
	if err != nil {
		tb.Fatalf("canonicalize fixture %s: %v", filepath.Base(path), err)
	}
	durMs, tracks, err := (&App{}).probeEditSourceWithLimit(canonPath)
	if err != nil {
		tb.Fatalf("probe fixture %s: %v", filepath.Base(path), err)
	}
	info, err := os.Stat(canonPath)
	if err != nil {
		tb.Fatalf("stat fixture %s: %v", filepath.Base(path), err)
	}
	return EditSource{
		Path:        canonPath,
		Revision:    editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano()),
		DurationMs:  durMs,
		Size:        info.Size(),
		AudioTracks: tracks,
	}
}

func runPauseDecodeFFmpeg(ctx context.Context, src EditSource, extraInputArgs []string, startOffsetMs int64) ([]PauseCandidate, error) {
	args := append([]string{"-v", "error", "-nostdin"}, extraInputArgs...)
	args = append(args,
		"-i", src.Path,
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-vf", fmt.Sprintf("fps=%s,scale=%d:%d,format=gray", editPauseSampleFPSExpr, editPauseWidth, editPauseHeight),
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	)
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	hideWindow(cmd)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("stdout pipe: %w", err)
	}
	stderr := &boundedStderrBuffer{max: editPauseMaxStderr}
	cmd.Stderr = stderr
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start ffmpeg: %w", err)
	}

	candidates, scoreErr := scorePauseStreamFromOffset(ctx, stdout, src.Revision, src.DurationMs, startOffsetMs)
	if scoreErr != nil {
		_ = stdout.Close()
		_ = cmd.Wait()
		return nil, scoreErr
	}
	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("ffmpeg failed: %s: %w", stderr.String(), err)
	}
	return candidates, nil
}

func scorePauseStreamFromOffset(ctx context.Context, r io.Reader, revision string, durationMs, startOffsetMs int64) ([]PauseCandidate, error) {
	if startOffsetMs == 0 {
		return scorePauseFrameStream(ctx, r, revision, durationMs, nil)
	}
	curFrame := make([]byte, editPauseFrameSize)
	prevFrame := make([]byte, editPauseFrameSize)
	refFrame := make([]byte, editPauseFrameSize)
	hasPrev := false
	tracker := newPauseRunTracker(revision, durationMs)
	for frameIdx := 0; ; frameIdx++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		_, err := io.ReadFull(r, curFrame)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("read confirm frame: %w", err)
		}
		tsMs := startOffsetMs + int64(frameIdx)*editPauseFrameMs
		black := isBlackPauseFrame(curFrame)
		if !hasPrev {
			copy(prevFrame, curFrame)
			hasPrev = true
			continue
		}
		adjDiff := comparePauseFrames(prevFrame, curFrame)
		var refDiff editPauseFrameDiff
		if tracker.inRun {
			refDiff = comparePauseFrames(refFrame, curFrame)
		}
		if tracker.addSample(tsMs, black, adjDiff, refDiff) {
			copy(refFrame, prevFrame)
		}
		copy(prevFrame, curFrame)
	}
	return tracker.finish(), nil
}

func extractKeyframesWithPTS(ctx context.Context, path string) ([]variantSampleFrame, error) {
	cmd := exec.CommandContext(ctx, "ffmpeg",
		"-v", "info", "-nostdin",
		"-skip_frame", "nokey",
		"-i", path,
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-vf", fmt.Sprintf("showinfo,scale=%d:%d,format=gray", editPauseWidth, editPauseHeight),
		"-fps_mode", "passthrough",
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	)
	hideWindow(cmd)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("keyframe stdout pipe: %w", err)
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return nil, fmt.Errorf("keyframe stderr pipe: %w", err)
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start keyframe scan: %w", err)
	}

	var ptsList []int64
	ptsDone := make(chan struct{})
	go func() {
		defer close(ptsDone)
		scanner := bufio.NewScanner(stderrPipe)
		for scanner.Scan() {
			if m := showinfoPTSRe.FindStringSubmatch(scanner.Text()); len(m) == 2 {
				if sec, err := strconv.ParseFloat(m[1], 64); err == nil {
					ptsList = append(ptsList, int64(math.Round(sec*1000.0)))
				}
			}
		}
	}()

	var rawFrames [][]byte
	for {
		if err := ctx.Err(); err != nil {
			_ = stdout.Close()
			_ = cmd.Wait()
			<-ptsDone
			return nil, err
		}
		buf := make([]byte, editPauseFrameSize)
		_, err := io.ReadFull(stdout, buf)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			_ = stdout.Close()
			_ = cmd.Wait()
			<-ptsDone
			return nil, fmt.Errorf("read keyframe stream: %w", err)
		}
		rawFrames = append(rawFrames, buf)
	}

	waitErr := cmd.Wait()
	<-ptsDone
	if waitErr != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("keyframe scan failed: %w", waitErr)
	}
	if len(rawFrames) != len(ptsList) {
		return nil, fmt.Errorf("keyframe count mismatch: frames=%d pts=%d", len(rawFrames), len(ptsList))
	}

	out := make([]variantSampleFrame, len(rawFrames))
	for i := range rawFrames {
		out[i] = variantSampleFrame{ptsMs: ptsList[i], data: rawFrames[i]}
	}
	return out, nil
}

func maxKeyframeGapMs(kfs []variantSampleFrame, durationMs int64) int64 {
	if len(kfs) == 0 {
		return durationMs
	}
	maxGap := kfs[0].ptsMs
	for i := 1; i < len(kfs); i++ {
		if gap := kfs[i].ptsMs - kfs[i-1].ptsMs; gap > maxGap {
			maxGap = gap
		}
	}
	if tailGap := durationMs - kfs[len(kfs)-1].ptsMs; tailGap > maxGap {
		maxGap = tailGap
	}
	return maxGap
}

func mergeVariantRanges(ranges []variantTimeRange, joinGapMs int64) []variantTimeRange {
	var merged []variantTimeRange
	for _, r := range ranges {
		if len(merged) > 0 && r.startMs <= merged[len(merged)-1].endMs+joinGapMs {
			if r.endMs > merged[len(merged)-1].endMs {
				merged[len(merged)-1].endMs = r.endMs
			}
			continue
		}
		merged = append(merged, r)
	}
	return merged
}

func findSuspiciousKeyframeRanges(kfs []variantSampleFrame, durationMs, maxGapMs int64) []variantTimeRange {
	if len(kfs) < 2 {
		return nil
	}
	var raw []variantTimeRange
	for i := 1; i < len(kfs); i++ {
		prev, cur := kfs[i-1], kfs[i]
		if isBlackPauseFrame(prev.data) && isBlackPauseFrame(cur.data) {
			continue
		}
		diff := comparePauseFrames(prev.data, cur.data)
		if isLowMotionDiff(diff, editPauseAdjacentDiffMax*2, editPauseChangedFracMax*2) {
			raw = append(raw, variantTimeRange{startMs: prev.ptsMs, endMs: cur.ptsMs})
		}
	}
	if len(raw) == 0 {
		return nil
	}

	var kept []variantTimeRange
	for _, r := range mergeVariantRanges(raw, editPauseFrameMs) {
		if r.endMs-r.startMs+2*maxGapMs < editPauseMinDurationMs {
			continue
		}
		startSec := max(int64(0), (r.startMs-maxGapMs)/1000)
		endMs := min(durationMs, ((r.endMs+maxGapMs+999)/1000)*1000)
		kept = append(kept, variantTimeRange{startMs: startSec * 1000, endMs: endMs})
	}
	if len(kept) == 0 {
		return nil
	}
	return mergeVariantRanges(kept, 0)
}

func runKeyframeHybrid(ctx context.Context, src EditSource) (variantRunResult, error) {
	if src.DurationMs < editPauseMinDurationMs {
		return variantRunResult{candidates: []PauseCandidate{}}, nil
	}
	res := variantRunResult{childCount: 1}
	kfs, err := extractKeyframesWithPTS(ctx, src.Path)
	if err != nil {
		return res, err
	}
	res.keyframeCnt = len(kfs)
	res.maxGapMs = maxKeyframeGapMs(kfs, src.DurationMs)

	fallbackToFull := func(reason string) (variantRunResult, error) {
		res.fallbackUsed = true
		res.fallbackWhy = reason
		res.childCount++
		c, err := runPauseDecodeFFmpeg(ctx, src, nil, 0)
		res.candidates = c
		return res, err
	}

	if len(kfs) < 2 {
		return fallbackToFull("sparse_keyframes")
	}
	if res.maxGapMs > variantMaxSafeGapMs {
		return fallbackToFull(fmt.Sprintf("unsafe_gap_%dms", res.maxGapMs))
	}

	ranges := findSuspiciousKeyframeRanges(kfs, src.DurationMs, res.maxGapMs)
	if len(ranges) == 0 {
		res.candidates = []PauseCandidate{}
		return res, nil
	}
	var coveredMs int64
	for _, r := range ranges {
		coveredMs += r.endMs - r.startMs
	}
	if len(ranges) > variantMaxConfirmRanges || float64(coveredMs) >= float64(src.DurationMs)*variantKeyframeFallback {
		return fallbackToFull("high_coverage_fallback")
	}

	res.candidates = []PauseCandidate{}
	for _, r := range ranges {
		res.childCount++
		res.confirmedCnt++
		seekArgs := []string{
			"-ss", fmt.Sprintf("%.3f", float64(r.startMs)/1000.0),
			"-t", fmt.Sprintf("%.3f", float64(r.endMs-r.startMs)/1000.0),
		}
		c, err := runPauseDecodeFFmpeg(ctx, src, seekArgs, r.startMs)
		if err != nil {
			return res, err
		}
		res.candidates = append(res.candidates, c...)
	}
	return res, nil
}

func runVariant(ctx context.Context, variant variantName, src EditSource, cacheDir string, cudaOK bool, cudaReason string) (variantRunResult, error) {
	if err := os.RemoveAll(cacheDir); err != nil {
		return variantRunResult{}, err
	}
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		return variantRunResult{}, err
	}
	app := &App{
		cacheDir: cacheDir,
		thumbSem: make(chan struct{}, 1),
		config:   Config{Folders: []string{filepath.Dir(src.Path)}},
	}

	if variant == variantGPUCUDA && !cudaOK {
		return variantRunResult{variant: variant, skipped: true, skipReason: cudaReason}, nil
	}

	start := time.Now()
	var res variantRunResult
	var err error

	switch variant {
	case variantSWRef:
		if src.DurationMs >= editPauseMinDurationMs {
			res.childCount++
		}
		res.candidates, err = app.detectEditPauses(ctx, src, nil)
	case variantGPUCUDA:
		if src.DurationMs >= editPauseMinDurationMs {
			res.childCount++
			res.candidates, err = runPauseDecodeFFmpeg(ctx, src, []string{"-hwaccel", "cuda"}, 0)
		} else {
			res.candidates = []PauseCandidate{}
		}
	case variantKFHybrid:
		res, err = runKeyframeHybrid(ctx, src)
	}
	if err != nil {
		return variantRunResult{}, err
	}

	if src.AudioTracks > 0 {
		res.childCount++
	}
	wf, err := app.editWaveform(ctx, src, nil)
	if err != nil {
		return variantRunResult{}, err
	}

	res.variant = variant
	res.waveform = wf
	res.wall = time.Since(start)
	return res, nil
}

func compareVariantAccuracy(ref, got variantRunResult) variantAccuracy {
	acc := variantAccuracy{}
	if got.waveform.BucketMs != ref.waveform.BucketMs ||
		got.waveform.NoAudio != ref.waveform.NoAudio ||
		len(got.waveform.Peaks) != len(ref.waveform.Peaks) {
		acc.wfMismatch = fmt.Sprintf("bucket=%d/%d noAudio=%v/%v len=%d/%d",
			got.waveform.BucketMs, ref.waveform.BucketMs,
			got.waveform.NoAudio, ref.waveform.NoAudio,
			len(got.waveform.Peaks), len(ref.waveform.Peaks))
	} else {
		for i := range ref.waveform.Peaks {
			if d := math.Abs(got.waveform.Peaks[i] - ref.waveform.Peaks[i]); d > acc.maxPeakDiff {
				acc.maxPeakDiff = d
			}
		}
	}

	used := make([]bool, len(got.candidates))
	for _, rc := range ref.candidates {
		bestIdx := -1
		var bestErr int64 = math.MaxInt64
		for j, gc := range got.candidates {
			if used[j] || min(gc.EndMs, rc.EndMs) <= max(gc.StartMs, rc.StartMs) {
				continue
			}
			if totalErr := absInt64(gc.StartMs-rc.StartMs) + absInt64(gc.EndMs-rc.EndMs); totalErr < bestErr {
				bestErr = totalErr
				bestIdx = j
			}
		}
		if bestIdx < 0 {
			acc.falseNegatives++
			continue
		}
		used[bestIdx] = true
		gc := got.candidates[bestIdx]
		acc.maxStartErrMs = max(acc.maxStartErrMs, absInt64(gc.StartMs-rc.StartMs))
		acc.maxEndErrMs = max(acc.maxEndErrMs, absInt64(gc.EndMs-rc.EndMs))
	}
	for _, u := range used {
		if !u {
			acc.falsePositives++
		}
	}

	acc.passQuality = acc.falsePositives == 0 &&
		acc.falseNegatives == 0 &&
		acc.maxStartErrMs <= variantBoundaryTolMs &&
		acc.maxEndErrMs <= variantBoundaryTolMs &&
		acc.wfMismatch == "" &&
		acc.maxPeakDiff <= variantPeakTol
	return acc
}

func medianVariantDuration(vals []time.Duration) time.Duration {
	cp := make([]time.Duration, len(vals))
	copy(cp, vals)
	sort.Slice(cp, func(i, j int) bool { return cp[i] < cp[j] })
	return cp[len(cp)/2]
}

func TestAnalysisVariants(t *testing.T) {
	requireFFmpeg(t)

	tmp := t.TempDir()
	cudaOK, cudaReason := probeVariantCUDASupport(tmp)
	if !cudaOK {
		t.Logf("gpu_cuda unsupported on this host: %s", cudaReason)
	} else {
		t.Logf("gpu_cuda probe: supported")
	}

	t.Run("failure_cleanup", func(t *testing.T) {
		cacheDir := filepath.Join(tmp, "cleanup-cache")
		missing := EditSource{
			Path:        filepath.Join(tmp, "does-not-exist.mp4"),
			Revision:    "rev-missing",
			DurationMs:  130_000,
			AudioTracks: 1,
		}
		if _, err := runVariant(context.Background(), variantSWRef, missing, cacheDir, cudaOK, cudaReason); err == nil {
			t.Fatalf("expected sw_ref error for missing file")
		}
		if _, err := runVariant(context.Background(), variantKFHybrid, missing, cacheDir, cudaOK, cudaReason); err == nil {
			t.Fatalf("expected keyframe_hybrid error for missing file")
		}
		assertNoSpoolDirsLeft(t, cacheDir)

		canceledCtx, cancel := context.WithCancel(context.Background())
		cancel()
		if _, err := runVariant(canceledCtx, variantSWRef, missing, cacheDir, cudaOK, cudaReason); !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled from sw_ref, got %v", err)
		}
		if _, err := runVariant(canceledCtx, variantKFHybrid, missing, cacheDir, cudaOK, cudaReason); !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled from keyframe_hybrid, got %v", err)
		}
	})

	for _, fx := range variantFixtures() {
		t.Run(fx.name, func(t *testing.T) {
			mediaPath := filepath.Join(tmp, fx.name+fx.ext)
			fx.build(t, mediaPath)
			src := makeVariantSource(t, mediaPath)
			cacheDir := filepath.Join(tmp, "cache-"+fx.name)

			ref, err := runVariant(context.Background(), variantSWRef, src, cacheDir, cudaOK, cudaReason)
			if err != nil {
				t.Fatalf("sw_ref failed: %v", err)
			}
			t.Logf("fixture=%s dur=%dms ref_candidates=%d ref_wall=%v ref_children=%d",
				fx.name, src.DurationMs, len(ref.candidates), ref.wall, ref.childCount)

			if fx.name == "dark_scene" && len(ref.candidates) != 0 {
				t.Fatalf("dark_scene must produce 0 pause candidates, got %+v", ref.candidates)
			}

			for _, v := range []variantName{variantGPUCUDA, variantKFHybrid} {
				res, err := runVariant(context.Background(), v, src, cacheDir, cudaOK, cudaReason)
				if err != nil {
					t.Fatalf("%s failed: %v", v, err)
				}
				if res.skipped {
					t.Logf("  variant=%s SKIPPED (%s)", v, res.skipReason)
					continue
				}
				acc := compareVariantAccuracy(ref, res)
				t.Logf("  variant=%s wall=%v children=%d kfs=%d maxGap=%dms confirmed=%d fallback=%v(%s) FP=%d FN=%d startErr=%dms endErr=%dms peakDiff=%.3g qualityPass=%v",
					v, res.wall, res.childCount, res.keyframeCnt, res.maxGapMs, res.confirmedCnt,
					res.fallbackUsed, res.fallbackWhy,
					acc.falsePositives, acc.falseNegatives, acc.maxStartErrMs, acc.maxEndErrMs, acc.maxPeakDiff, acc.passQuality)

				if v == variantKFHybrid && fx.expectGap && !res.fallbackUsed {
					t.Fatalf("expected unsafe-gap fallback on %s (maxGap=%dms)", fx.name, res.maxGapMs)
				}
				if !acc.passQuality {
					t.Fatalf("quality regression for %s on %s: FP=%d FN=%d startErr=%dms endErr=%dms wfMismatch=%q peakDiff=%.3g",
						v, fx.name, acc.falsePositives, acc.falseNegatives, acc.maxStartErrMs, acc.maxEndErrMs, acc.wfMismatch, acc.maxPeakDiff)
				}
			}
		})
	}
}

func BenchmarkAnalysisVariants(b *testing.B) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		b.Skip("ffmpeg not available in PATH")
	}

	b.StopTimer()
	tmp := b.TempDir()
	cudaOK, cudaReason := probeVariantCUDASupport(tmp)
	b.Logf("gpu_cuda_supported=%v reason=%s", cudaOK, cudaReason)

	var targets []variantFixture
	for _, fx := range variantFixtures() {
		if fx.target {
			targets = append(targets, fx)
		}
	}

	sources := make(map[string]EditSource, len(targets))
	for _, fx := range targets {
		mediaPath := filepath.Join(tmp, fx.name+fx.ext)
		fx.build(b, mediaPath)
		sources[fx.name] = makeVariantSource(b, mediaPath)
	}

	orders := [][]variantName{
		{variantSWRef, variantGPUCUDA, variantKFHybrid},
		{variantGPUCUDA, variantKFHybrid, variantSWRef},
		{variantKFHybrid, variantSWRef, variantGPUCUDA},
	}

	for i := 0; i < b.N; i++ {
		cacheDir := filepath.Join(tmp, "bench-cache")
		b.Logf("| Fixture | Variant | First (ms) | Median(3) (ms) | vs sw_ref | Children | Fallback | Quality |")
		b.Logf("|---|---|---:|---:|---:|---:|---|---|")

		for _, fx := range targets {
			src := sources[fx.name]
			first := make(map[variantName]variantRunResult)
			repeats := map[variantName][]time.Duration{
				variantSWRef:    {},
				variantGPUCUDA:  {},
				variantKFHybrid: {},
			}
			lastRes := make(map[variantName]variantRunResult)

			for roundIdx, order := range orders {
				for _, v := range order {
					res, err := runVariant(context.Background(), v, src, cacheDir, cudaOK, cudaReason)
					if err != nil {
						b.Fatalf("bench %s/%s failed: %v", fx.name, v, err)
					}
					if roundIdx == 0 {
						first[v] = res
					}
					repeats[v] = append(repeats[v], res.wall)
					lastRes[v] = res
				}
			}

			refMed := medianVariantDuration(repeats[variantSWRef])
			refRes := lastRes[variantSWRef]
			for _, v := range []variantName{variantSWRef, variantGPUCUDA, variantKFHybrid} {
				lr := lastRes[v]
				if lr.skipped {
					b.Logf("| %s | %s | n/a | n/a | skipped | 0 | %s | n/a |", fx.name, v, lr.skipReason)
					continue
				}
				med := medianVariantDuration(repeats[v])
				deltaPct := (1.0 - float64(med)/float64(refMed)) * 100.0
				quality := "pass"
				if v != variantSWRef {
					acc := compareVariantAccuracy(refRes, lr)
					if !acc.passQuality {
						quality = fmt.Sprintf("FAIL(FP=%d,FN=%d,se=%d,ee=%d)", acc.falsePositives, acc.falseNegatives, acc.maxStartErrMs, acc.maxEndErrMs)
					}
				}
				fb := "no"
				if lr.fallbackUsed {
					fb = lr.fallbackWhy
				}
				b.Logf("| %s | %s | %.1f | %.1f | %+.1f%% | %d | %s | %s |",
					fx.name, v,
					float64(first[v].wall.Microseconds())/1000.0,
					float64(med.Microseconds())/1000.0,
					deltaPct,
					lr.childCount,
					fb,
					quality,
				)
				b.ReportMetric(float64(med.Microseconds())/1000.0, fmt.Sprintf("%s_%s_median_ms", fx.name, v))
			}
		}
	}
}
