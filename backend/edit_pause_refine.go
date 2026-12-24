package backend

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"sort"
)

const (
	editPauseRefineIntervalMs    = int64(1000)
	editPauseRefineFPSExpr       = "1"
	editPauseRefineMaxBudgetFrac = 0.10
	editPauseRefineMaxWindows    = 32
)

type pauseCandidateBounds struct {
	candidate     PauseCandidate
	startPrevMs   int64
	startStableMs int64
	endStableMs   int64
	endChangedMs  int64
}

type pauseRefineWindow struct {
	startMs int64
	endMs   int64
}

type pauseRefineSample struct {
	tsMs  int64
	frame []byte
}

type pauseRefineStats struct {
	windows      int
	decodedMs    int64
	ffmpegStarts int
	skipped      bool
	skipReason   string
}

func clampPauseMs(ms, durationMs int64) int64 {
	if ms < 0 {
		return 0
	}
	if durationMs > 0 && ms > durationMs {
		return durationMs
	}
	return ms
}

// planPauseRefineWindows builds sorted, merged, clamped refinement windows around
// candidate starts and ends. Returns a non-empty skipReason if refinement exceeds
// the window count or decoded duration budget.
func planPauseRefineWindows(bounds []pauseCandidateBounds, durationMs int64) ([]pauseRefineWindow, string) {
	if len(bounds) == 0 || durationMs <= 0 {
		return nil, ""
	}

	raw := make([]pauseRefineWindow, 0, len(bounds)*2)
	for _, b := range bounds {
		s0 := clampPauseMs(b.startPrevMs, durationMs)
		s1 := clampPauseMs(b.startStableMs, durationMs)
		if s1 > s0 {
			raw = append(raw, pauseRefineWindow{startMs: s0, endMs: s1})
		}
		e0 := clampPauseMs(b.endStableMs, durationMs)
		e1 := clampPauseMs(b.endChangedMs, durationMs)
		if e1 > e0 {
			raw = append(raw, pauseRefineWindow{startMs: e0, endMs: e1})
		}
	}
	if len(raw) == 0 {
		return nil, ""
	}

	sort.Slice(raw, func(i, j int) bool {
		if raw[i].startMs != raw[j].startMs {
			return raw[i].startMs < raw[j].startMs
		}
		return raw[i].endMs < raw[j].endMs
	})

	merged := make([]pauseRefineWindow, 0, len(raw))
	for _, w := range raw {
		if len(merged) > 0 && w.startMs <= merged[len(merged)-1].endMs {
			if w.endMs > merged[len(merged)-1].endMs {
				merged[len(merged)-1].endMs = w.endMs
			}
			continue
		}
		merged = append(merged, w)
	}

	if len(merged) > editPauseRefineMaxWindows {
		return nil, fmt.Sprintf("window_count_%d_exceeds_limit_%d", len(merged), editPauseRefineMaxWindows)
	}

	var totalMs int64
	for _, w := range merged {
		totalMs += w.endMs - w.startMs
	}
	budgetMs := int64(float64(durationMs) * editPauseRefineMaxBudgetFrac)
	if totalMs > budgetMs {
		return nil, fmt.Sprintf("budget_%dms_exceeds_limit_%dms", totalMs, budgetMs)
	}

	return merged, ""
}

func filterSamplesInRange(samples []pauseRefineSample, startMs, endMs int64) []pauseRefineSample {
	var out []pauseRefineSample
	for _, s := range samples {
		if s.tsMs < startMs {
			continue
		}
		if s.tsMs > endMs {
			break
		}
		out = append(out, s)
	}
	return out
}

func refineStartBoundary(b pauseCandidateBounds, samples []pauseRefineSample, durationMs int64) int64 {
	winStart := clampPauseMs(b.startPrevMs, durationMs)
	winEnd := clampPauseMs(b.startStableMs, durationMs)
	fallback := clampPauseMs(b.candidate.StartMs, durationMs)
	if winEnd <= winStart {
		return fallback
	}

	in := filterSamplesInRange(samples, winStart, winEnd)
	if len(in) < 2 {
		return fallback
	}

	anchorIdx := len(in) - 1
	refFrame := in[anchorIdx].frame
	refinedStart := in[anchorIdx].tsMs
	var unionMask uint16
	for i := anchorIdx - 1; i >= 0; i-- {
		if isBlackPauseFrame(in[i].frame) {
			break
		}
		adjDiff := comparePauseFrameRegions(in[i].frame, in[i+1].frame)
		refDiff := comparePauseFrameRegions(in[i].frame, refFrame)
		still, nextUnion := evaluatePauseRunStill(false, adjDiff, refDiff, true, 0, unionMask)
		if still {
			unionMask = nextUnion
			refinedStart = in[i].tsMs
			continue
		}
		break
	}

	return clampPauseMs(refinedStart, durationMs)
}

func refineEndBoundary(b pauseCandidateBounds, samples []pauseRefineSample, durationMs int64) int64 {
	winStart := clampPauseMs(b.endStableMs, durationMs)
	winEnd := clampPauseMs(b.endChangedMs, durationMs)
	fallback := clampPauseMs(b.candidate.EndMs, durationMs)
	if winEnd <= winStart {
		return fallback
	}

	in := filterSamplesInRange(samples, winStart, winEnd)
	if len(in) < 2 {
		return fallback
	}

	anchorIdx := 0
	refFrame := in[anchorIdx].frame
	refinedEnd := in[anchorIdx].tsMs
	broken := false
	var unionMask uint16
	for i := anchorIdx + 1; i < len(in); i++ {
		if isBlackPauseFrame(in[i].frame) {
			refinedEnd = in[i].tsMs
			broken = true
			break
		}
		adjDiff := comparePauseFrameRegions(in[i-1].frame, in[i].frame)
		refDiff := comparePauseFrameRegions(in[i].frame, refFrame)
		still, nextUnion := evaluatePauseRunStill(false, adjDiff, refDiff, true, 0, unionMask)
		if still {
			unionMask = nextUnion
			refinedEnd = in[i].tsMs
			continue
		}
		refinedEnd = in[i].tsMs
		broken = true
		break
	}

	// If no change occurred before EOF inside a partial tail, extend to media duration.
	if !broken && b.endChangedMs >= durationMs && durationMs-refinedEnd <= editPauseRefineIntervalMs {
		refinedEnd = durationMs
	}

	return clampPauseMs(refinedEnd, durationMs)
}

func extractCandidatesFromBounds(bounds []pauseCandidateBounds) []PauseCandidate {
	out := make([]PauseCandidate, 0, len(bounds))
	for _, b := range bounds {
		out = append(out, b.candidate)
	}
	return out
}

func refinePauseCandidatesWithDecoder(
	ctx context.Context,
	revision string,
	durationMs int64,
	bounds []pauseCandidateBounds,
	decodeWindow func(context.Context, pauseRefineWindow) ([]pauseRefineSample, error),
	progress func(int),
) ([]PauseCandidate, pauseRefineStats, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, pauseRefineStats{}, err
	}
	if len(bounds) == 0 {
		if progress != nil {
			progress(100)
		}
		return []PauseCandidate{}, pauseRefineStats{}, nil
	}

	windows, skipReason := planPauseRefineWindows(bounds, durationMs)
	if skipReason != "" {
		if progress != nil {
			progress(100)
		}
		return extractCandidatesFromBounds(bounds), pauseRefineStats{
			skipped:    true,
			skipReason: skipReason,
		}, nil
	}
	if len(windows) == 0 {
		if progress != nil {
			progress(100)
		}
		return extractCandidatesFromBounds(bounds), pauseRefineStats{}, nil
	}

	// Assign each candidate's start and end boundary to its covering merged window.
	startWinIdx := make([]int, len(bounds))
	endWinIdx := make([]int, len(bounds))
	for i, b := range bounds {
		startWinIdx[i] = findCoveringWindow(windows, clampPauseMs(b.startPrevMs, durationMs), clampPauseMs(b.startStableMs, durationMs))
		endWinIdx[i] = findCoveringWindow(windows, clampPauseMs(b.endStableMs, durationMs), clampPauseMs(b.endChangedMs, durationMs))
	}

	refinedStarts := make([]int64, len(bounds))
	refinedEnds := make([]int64, len(bounds))
	for i, b := range bounds {
		refinedStarts[i] = b.candidate.StartMs
		refinedEnds[i] = b.candidate.EndMs
	}

	stats := pauseRefineStats{windows: len(windows)}
	for wIdx, w := range windows {
		if err := ctx.Err(); err != nil {
			return nil, stats, err
		}
		stats.ffmpegStarts++
		stats.decodedMs += w.endMs - w.startMs

		samples, err := decodeWindow(ctx, w)
		if err != nil {
			if ctx.Err() != nil {
				return nil, stats, ctx.Err()
			}
			return nil, stats, err
		}
		sort.Slice(samples, func(i, j int) bool { return samples[i].tsMs < samples[j].tsMs })

		// Immediately apply samples to matching boundaries and drop the window buffer.
		for i, b := range bounds {
			if startWinIdx[i] == wIdx {
				refinedStarts[i] = refineStartBoundary(b, samples, durationMs)
			}
			if endWinIdx[i] == wIdx {
				refinedEnds[i] = refineEndBoundary(b, samples, durationMs)
			}
		}

		if progress != nil {
			pct := (wIdx + 1) * 100 / len(windows)
			if pct > 100 {
				pct = 100
			}
			progress(pct)
		}
	}

	out := make([]PauseCandidate, 0, len(bounds))
	for i := range bounds {
		startMs := clampPauseMs(refinedStarts[i], durationMs)
		endMs := clampPauseMs(refinedEnds[i], durationMs)
		if len(out) > 0 && startMs < out[len(out)-1].EndMs {
			startMs = out[len(out)-1].EndMs
		}
		if endMs-startMs < editPauseMinDurationMs {
			continue
		}
		out = append(out, PauseCandidate{
			ID:      formatPauseCandidateID(revision, startMs, endMs),
			Reason:  editPauseReasonLowMotion,
			StartMs: startMs,
			EndMs:   endMs,
		})
	}

	return out, stats, nil
}

func refineAndValidatePauseCandidates(
	ctx context.Context,
	caller string,
	src EditSource,
	bounds []pauseCandidateBounds,
	progress func(int),
) ([]PauseCandidate, error) {
	candidates, stats, err := refinePauseCandidatesWithDecoder(
		ctx,
		src.Revision,
		src.DurationMs,
		bounds,
		func(rctx context.Context, w pauseRefineWindow) ([]pauseRefineSample, error) {
			return runPauseRefineWindowFFmpeg(rctx, src.Path, w)
		},
		progress,
	)
	if err != nil {
		if ctx != nil && ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, err
	}
	if stats.skipped {
		appLog("[%s] skipped boundary refinement for %s: %s", caller, src.Path, stats.skipReason)
	}
	if err := validatePauseCandidates(src.Revision, src.DurationMs, candidates); err != nil {
		return nil, fmt.Errorf("invalid refined pause candidates: %w", err)
	}
	return candidates, nil
}

func findCoveringWindow(windows []pauseRefineWindow, startMs, endMs int64) int {
	if endMs <= startMs {
		return -1
	}
	for i, w := range windows {
		if w.startMs <= startMs && endMs <= w.endMs {
			return i
		}
	}
	return -1
}

func buildPauseRefineArgs(srcPath string, w pauseRefineWindow) []string {
	durMs := w.endMs - w.startMs
	return []string{
		"-v", "info",
		"-nostdin",
		"-ss", fmt.Sprintf("%.3f", float64(w.startMs)/1000.0),
		"-t", fmt.Sprintf("%.3f", float64(durMs)/1000.0),
		"-i", srcPath,
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-vf", fmt.Sprintf("fps=%s,scale=%d:%d,format=gray,showinfo", editPauseRefineFPSExpr, editPauseWidth, editPauseHeight),
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	}
}

func runPauseRefineWindowFFmpeg(ctx context.Context, srcPath string, w pauseRefineWindow) ([]pauseRefineSample, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	cmd := exec.CommandContext(runCtx, "ffmpeg", buildPauseRefineArgs(srcPath, w)...)
	hideWindow(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("create ffmpeg refine stdout pipe: %w", err)
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return nil, fmt.Errorf("create ffmpeg refine stderr pipe: %w", err)
	}

	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start ffmpeg pause refinement: %w", err)
	}

	tsCh := make(chan int64, 64)
	stderrBuf := &boundedStderrBuffer{max: editPauseMaxStderr}
	stderrDone := make(chan struct{})
	go func() {
		defer close(stderrDone)
		defer close(tsCh)
		reader := bufio.NewReader(stderrPipe)
		for {
			line, readErr := reader.ReadString('\n')
			if len(line) > 0 {
				if tsMs, ok := parseShowinfoPtsMs(line); ok {
					select {
					case tsCh <- tsMs:
					case <-runCtx.Done():
						return
					}
				} else {
					_, _ = stderrBuf.Write([]byte(line))
				}
			}
			if readErr != nil {
				return
			}
		}
	}()

	var samples []pauseRefineSample
	var readErr error
	for {
		if err := ctx.Err(); err != nil {
			readErr = err
			break
		}
		frame := make([]byte, editPauseFrameSize)
		_, err := io.ReadFull(stdout, frame)
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			if errors.Is(err, io.ErrUnexpectedEOF) {
				readErr = fmt.Errorf("incomplete pause refinement frame: %w", err)
			} else {
				readErr = fmt.Errorf("read pause refinement frame: %w", err)
			}
			break
		}
		relTsMs, ok := <-tsCh
		if !ok {
			readErr = fmt.Errorf("missing showinfo timestamp for refinement frame at window [%d, %d)", w.startMs, w.endMs)
			break
		}
		samples = append(samples, pauseRefineSample{
			tsMs:  w.startMs + relTsMs,
			frame: frame,
		})
	}

	drainDone := make(chan struct{})
	go func() {
		defer close(drainDone)
		for range tsCh {
		}
	}()

	if readErr != nil {
		cancel()
		_ = stdout.Close()
		<-stderrDone
		<-drainDone
		_ = cmd.Wait()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, readErr
	}

	<-stderrDone
	<-drainDone
	if waitErr := cmd.Wait(); waitErr != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if msg := stderrBuf.String(); msg != "" {
			return nil, fmt.Errorf("ffmpeg pause refinement failed: %s: %w", msg, waitErr)
		}
		return nil, fmt.Errorf("ffmpeg pause refinement failed: %w", waitErr)
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return samples, nil
}
