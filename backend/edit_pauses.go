package backend

import (
	"bufio"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"math"
	"os/exec"
	"strconv"
	"strings"
)

const (
	editPauseWidth               = 160
	editPauseHeight              = 90
	editPauseFrameSize           = editPauseWidth * editPauseHeight
	editPauseSampleIntervalMs    = int64(5000)
	editPauseSampleFPSExpr       = "1/5"
	editPauseFrameMs             = editPauseSampleIntervalMs
	editPauseMinDurationMs       = int64(120_000)
	editPauseReasonLowMotion     = "low-motion"
	editPauseMaxStderr           = 16 * 1024

	// Named thresholds on the 0..255 grayscale luma scale.
	editPauseAdjacentDiffMax     = 3.0
	editPauseRefDiffMax          = 6.0
	editPausePixelDeltaThreshold = 18
	editPauseChangedFracMax      = 0.03
	editPauseBlackMeanMax        = 12.0
	editPauseBlackStdMax         = 8.0
	editPauseChangeConfirmFrames = 1
	editPauseMinSampleGapMs      = editPauseSampleIntervalMs
)

var errPauseSparseMismatch = errors.New("sparse pause scan frame count mismatch")

// PauseCandidate represents a suggested sustained low-motion interval for manual review.
type PauseCandidate struct {
	ID      string `json:"id"`
	Reason  string `json:"reason"`
	StartMs int64  `json:"startMs"`
	EndMs   int64  `json:"endMs"`
}

type editPauseFrameDiff struct {
	meanDiff    float64
	changedFrac float64
}

func formatPauseCandidateID(revision string, startMs, endMs int64) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("%s|%d|%d|%s", revision, startMs, endMs, editPauseReasonLowMotion)))
	return fmt.Sprintf("pause-%x", sum[:8])
}

func isBlackPauseFrame(frame []byte) bool {
	if len(frame) == 0 {
		return true
	}
	var sum float64
	for _, px := range frame {
		sum += float64(px)
	}
	mean := sum / float64(len(frame))
	if mean > editPauseBlackMeanMax {
		return false
	}
	var sqSum float64
	for _, px := range frame {
		d := float64(px) - mean
		sqSum += d * d
	}
	std := math.Sqrt(sqSum / float64(len(frame)))
	return std <= editPauseBlackStdMax
}

func comparePauseFrames(a, b []byte) editPauseFrameDiff {
	n := len(a)
	if n == 0 || n != len(b) {
		return editPauseFrameDiff{meanDiff: 255, changedFrac: 1}
	}
	var diffSum int64
	var changed int64
	for i := 0; i < n; i++ {
		d := int(a[i]) - int(b[i])
		if d < 0 {
			d = -d
		}
		diffSum += int64(d)
		if d > editPausePixelDeltaThreshold {
			changed++
		}
	}
	return editPauseFrameDiff{
		meanDiff:    float64(diffSum) / float64(n),
		changedFrac: float64(changed) / float64(n),
	}
}

func isLowMotionDiff(diff editPauseFrameDiff, meanMax, changedFracMax float64) bool {
	return diff.meanDiff <= meanMax && diff.changedFrac <= changedFracMax
}

func sparseSampleWindow(anchorTs, tsMs, windowMs int64) int64 {
	if windowMs <= 0 || tsMs <= anchorTs {
		return 0
	}
	return (tsMs - anchorTs) / windowMs
}

type pauseFrameScorer struct {
	tracker    *pauseRunTracker
	prevFrame  []byte
	refFrame   []byte
	hasPrev    bool
	windowMs   int64
	anchorTs   int64
	lastWindow int64
}

func newPauseFrameScorer(revision string, durationMs, windowMs int64) *pauseFrameScorer {
	return &pauseFrameScorer{
		tracker:    newPauseRunTracker(revision, durationMs),
		prevFrame:  make([]byte, editPauseFrameSize),
		refFrame:   make([]byte, editPauseFrameSize),
		windowMs:   windowMs,
		lastWindow: -1,
	}
}

func (s *pauseFrameScorer) score(tsMs int64, frame []byte) {
	if !s.hasPrev {
		copy(s.prevFrame, frame)
		s.hasPrev = true
		s.tracker.prevTsMs = tsMs
		s.anchorTs = tsMs
		s.lastWindow = 0
		return
	}
	var window int64
	if s.windowMs > 0 {
		window = sparseSampleWindow(s.anchorTs, tsMs, s.windowMs)
		if window <= s.lastWindow {
			return
		}
	}
	black := isBlackPauseFrame(frame)
	adjDiff := comparePauseFrameRegions(s.prevFrame, frame)
	var refDiff editPauseRegionDiff
	if s.tracker.inRun {
		refDiff = comparePauseFrameRegions(s.refFrame, frame)
	}
	if s.tracker.addSampleRegions(tsMs, black, adjDiff, refDiff) {
		copy(s.refFrame, s.prevFrame)
	}
	copy(s.prevFrame, frame)
	if s.windowMs > 0 {
		s.lastWindow = window
	}
}

type pauseRunTracker struct {
	revision        string
	durationMs      int64
	inRun           bool
	runStartMs      int64
	runLastEndMs    int64
	runStartPrevMs  int64
	runStartStableMs int64
	runLastStableMs int64
	changeStreak    int
	regionUnionMask uint16
	prevTsMs        int64
	prevPrevTsMs    int64
	recentTsMs      []int64
	candidates      []PauseCandidate
	bounds          []pauseCandidateBounds
}

func newPauseRunTracker(revision string, durationMs int64) *pauseRunTracker {
	return &pauseRunTracker{
		revision:     revision,
		durationMs:   durationMs,
		prevTsMs:     -1,
		prevPrevTsMs: -1,
		candidates:   []PauseCandidate{},
		bounds:       []pauseCandidateBounds{},
	}
}

func (t *pauseRunTracker) clampMs(ms int64) int64 {
	if ms < 0 {
		return 0
	}
	if t.durationMs > 0 && ms > t.durationMs {
		return t.durationMs
	}
	return ms
}

func (t *pauseRunTracker) closeRun(endChangedMs int64) {
	if !t.inRun {
		return
	}
	startMs := t.clampMs(t.runStartMs)
	endMs := t.clampMs(t.runLastEndMs)
	if endMs-startMs >= editPauseMinDurationMs {
		cand := PauseCandidate{
			ID:      formatPauseCandidateID(t.revision, startMs, endMs),
			Reason:  editPauseReasonLowMotion,
			StartMs: startMs,
			EndMs:   endMs,
		}
		t.candidates = append(t.candidates, cand)
		startPrev := t.runStartPrevMs
		if startPrev < 0 {
			startPrev = 0
		}
		t.bounds = append(t.bounds, pauseCandidateBounds{
			candidate:     cand,
			startPrevMs:   t.clampMs(startPrev),
			startStableMs: t.clampMs(t.runStartStableMs),
			endStableMs:   t.clampMs(t.runLastStableMs),
			endChangedMs:  t.clampMs(endChangedMs),
		})
	}
	t.inRun = false
	t.changeStreak = 0
	t.regionUnionMask = 0
}

// addSample processes one sample using global-only frame diffs and returns true
// if the caller should capture the preceding frame as the new run reference.
func (t *pauseRunTracker) addSample(timestampMs int64, isBlack bool, adjDiff, refDiff editPauseFrameDiff) bool {
	return t.addSampleWithPolicy(
		timestampMs,
		isBlack,
		editPauseRegionDiff{global: adjDiff},
		editPauseRegionDiff{global: refDiff},
		false,
	)
}

// addSampleRegions processes one sample using global and 4x4 regional frame
// diffs and returns true if the caller should capture the preceding frame as
// the fixed run reference.
func (t *pauseRunTracker) addSampleRegions(timestampMs int64, isBlack bool, adjDiff, refDiff editPauseRegionDiff) bool {
	return t.addSampleWithPolicy(timestampMs, isBlack, adjDiff, refDiff, true)
}

func (t *pauseRunTracker) addSampleWithPolicy(
	timestampMs int64,
	isBlack bool,
	adjDiff, refDiff editPauseRegionDiff,
	hasRegions bool,
) bool {
	step := editPauseFrameMs
	if t.prevTsMs >= 0 {
		step = timestampMs - t.prevTsMs
	}
	frameStep := step
	if frameStep > editPauseFrameMs {
		frameStep = editPauseFrameMs
	}
	if frameStep < 0 {
		frameStep = 0
	}

	t.recentTsMs = append(t.recentTsMs, timestampMs)
	if len(t.recentTsMs) > editPauseChangeConfirmFrames {
		t.recentTsMs = t.recentTsMs[len(t.recentTsMs)-editPauseChangeConfirmFrames:]
	}
	prevTs := t.prevTsMs
	prevPrevTs := t.prevPrevTsMs
	defer func() {
		t.prevPrevTsMs = t.prevTsMs
		t.prevTsMs = timestampMs
	}()

	frameEnd := t.clampMs(timestampMs + frameStep)

	enterRunStart := func() int64 {
		if prevTs >= 0 {
			return t.clampMs(prevTs)
		}
		return t.clampMs(timestampMs - editPauseFrameMs)
	}

	if !t.inRun {
		if adjStill, adjMask := evaluatePauseAdjStill(isBlack, adjDiff, hasRegions); adjStill {
			t.inRun = true
			t.runStartMs = enterRunStart()
			t.runStartPrevMs = prevPrevTs
			t.runStartStableMs = timestampMs
			t.runLastStableMs = timestampMs
			t.runLastEndMs = frameEnd
			t.changeStreak = 0
			t.regionUnionMask = adjMask
			return true
		}
		return false
	}

	if still, nextUnion := evaluatePauseRunStill(isBlack, adjDiff, refDiff, hasRegions, t.changeStreak, t.regionUnionMask); still {
		t.changeStreak = 0
		t.regionUnionMask = nextUnion
		t.runLastStableMs = timestampMs
		t.runLastEndMs = frameEnd
		return false
	}

	t.changeStreak++
	if t.changeStreak >= editPauseChangeConfirmFrames {
		t.closeRun(timestampMs)
		if adjStill, adjMask := evaluatePauseAdjStill(isBlack, adjDiff, hasRegions); adjStill {
			t.inRun = true
			if len(t.recentTsMs) == editPauseChangeConfirmFrames {
				t.runStartMs = t.clampMs(t.recentTsMs[0])
			} else {
				t.runStartMs = t.clampMs(timestampMs - int64(editPauseChangeConfirmFrames-1)*editPauseFrameMs)
			}
			t.runStartPrevMs = prevTs
			t.runStartStableMs = timestampMs
			t.runLastStableMs = timestampMs
			t.runLastEndMs = frameEnd
			t.changeStreak = 0
			t.regionUnionMask = adjMask
			return true
		}
	}
	return false
}

func (t *pauseRunTracker) finish() []PauseCandidate {
	t.closeRun(t.durationMs)
	return t.candidates
}

func (t *pauseRunTracker) finishBounds() []pauseCandidateBounds {
	t.closeRun(t.durationMs)
	return t.bounds
}

func scorePauseFramesLoopBounds(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	totalFrames int,
	exactCount bool,
	minGapMs int64,
	tsAt func(idx int) int64,
	progress func(int),
) ([]pauseCandidateBounds, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	curFrame := make([]byte, editPauseFrameSize)
	scorer := newPauseFrameScorer(revision, durationMs, minGapMs)

	if totalFrames <= 0 {
		totalFrames = 1
	}
	lastPct := -1
	reportProgress := func(frameIdx int) {
		if progress == nil {
			return
		}
		pct := (frameIdx + 1) * 100 / totalFrames
		if pct > 100 {
			pct = 100
		}
		if pct > lastPct {
			lastPct = pct
			progress(pct)
		}
	}

	var frameIdx int

	for {
		if exactCount && frameIdx >= totalFrames {
			break
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		_, err := io.ReadFull(r, curFrame)
		if err != nil {
			if errors.Is(err, io.EOF) {
				if exactCount {
					return nil, fmt.Errorf("%w: got %d frames, expected %d", errPauseSparseMismatch, frameIdx, totalFrames)
				}
				break
			}
			if errors.Is(err, io.ErrUnexpectedEOF) {
				if exactCount {
					return nil, fmt.Errorf("%w: incomplete frame at index %d: %w", errPauseSparseMismatch, frameIdx, err)
				}
				return nil, fmt.Errorf("incomplete pause detection frame: %w", err)
			}
			return nil, fmt.Errorf("read pause detection frame: %w", err)
		}

		tsMs := tsAt(frameIdx)
		scorer.score(tsMs, curFrame)

		reportProgress(frameIdx)
		frameIdx++
	}

	if exactCount {
		var extra [1]byte
		_, err := io.ReadFull(r, extra[:])
		if err == nil {
			return nil, fmt.Errorf("%w: trailing bytes after %d expected frames", errPauseSparseMismatch, totalFrames)
		}
		if !errors.Is(err, io.EOF) {
			return nil, fmt.Errorf("%w: verify EOF after %d frames: %w", errPauseSparseMismatch, totalFrames, err)
		}
	}

	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if durationMs >= editPauseMinDurationMs && frameIdx == 0 {
		return nil, fmt.Errorf("no frames decoded for pause detection")
	}

	return scorer.tracker.finishBounds(), nil
}

func scorePauseFramesLoop(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	totalFrames int,
	exactCount bool,
	minGapMs int64,
	tsAt func(idx int) int64,
	progress func(int),
) ([]PauseCandidate, error) {
	bounds, err := scorePauseFramesLoopBounds(ctx, r, revision, durationMs, totalFrames, exactCount, minGapMs, tsAt, progress)
	if err != nil {
		return nil, err
	}
	return extractCandidatesFromBounds(bounds), nil
}

func scorePauseFrameStreamBounds(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	progress func(int),
) ([]pauseCandidateBounds, error) {
	totalFrames := int((durationMs + editPauseFrameMs - 1) / editPauseFrameMs)
	return scorePauseFramesLoopBounds(
		ctx,
		r,
		revision,
		durationMs,
		totalFrames,
		false,
		0,
		func(idx int) int64 { return int64(idx) * editPauseFrameMs },
		progress,
	)
}

func scorePauseFrameStream(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	progress func(int),
) ([]PauseCandidate, error) {
	bounds, err := scorePauseFrameStreamBounds(ctx, r, revision, durationMs, progress)
	if err != nil {
		return nil, err
	}
	return extractCandidatesFromBounds(bounds), nil
}

func scorePauseFramesTimedBounds(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	timestampsMs []int64,
	progress func(int),
) ([]pauseCandidateBounds, error) {
	if len(timestampsMs) == 0 {
		if durationMs >= editPauseMinDurationMs {
			return nil, fmt.Errorf("%w: empty keyframe timestamp list", errPauseSparseMismatch)
		}
		return []pauseCandidateBounds{}, nil
	}
	return scorePauseFramesLoopBounds(
		ctx,
		r,
		revision,
		durationMs,
		len(timestampsMs),
		true,
		editPauseMinSampleGapMs,
		func(idx int) int64 { return timestampsMs[idx] },
		progress,
	)
}

// scorePauseFramesTimed reads exactly len(timestampsMs) gray frames from r;
// frame i is at timestampsMs[i]. Within each editPauseSampleIntervalMs window
// anchored at timestampsMs[0], only the first keyframe is scored.
func scorePauseFramesTimed(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	timestampsMs []int64,
	progress func(int),
) ([]PauseCandidate, error) {
	bounds, err := scorePauseFramesTimedBounds(ctx, r, revision, durationMs, timestampsMs, progress)
	if err != nil {
		return nil, err
	}
	return extractCandidatesFromBounds(bounds), nil
}

func buildLegacyPauseArgs(srcPath string) []string {
	return []string{
		"-v", "error",
		"-nostdin",
		"-i", srcPath,
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-vf", fmt.Sprintf("fps=%s,scale=%d:%d,format=gray", editPauseSampleFPSExpr, editPauseWidth, editPauseHeight),
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	}
}

func parseShowinfoPtsMs(line string) (int64, bool) {
	if !strings.Contains(line, "Parsed_showinfo") {
		return 0, false
	}
	idx := strings.Index(line, "pts_time:")
	if idx < 0 {
		return 0, false
	}
	rest := line[idx+len("pts_time:"):]
	if end := strings.IndexAny(rest, " \t\r\n"); end >= 0 {
		rest = rest[:end]
	}
	secs, err := strconv.ParseFloat(rest, 64)
	if err != nil || math.IsNaN(secs) || math.IsInf(secs, 0) {
		return 0, false
	}
	ms := int64(math.Round(secs * 1000))
	if ms < 0 {
		ms = 0
	}
	return ms, true
}

func buildSparsePauseArgsWithAccel(srcPath string, hwaccel bool) []string {
	args := []string{
		"-v", "info",
		"-nostdin",
	}
	if hwaccel {
		args = append(args, "-hwaccel", "auto")
	}
	args = append(args,
		"-skip_frame", "nokey",
		"-i", srcPath,
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-fps_mode", "passthrough",
		"-vf", fmt.Sprintf("scale=%d:%d,format=gray,showinfo", editPauseWidth, editPauseHeight),
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	)
	return args
}

func buildSparsePauseArgs(srcPath string) []string {
	return buildSparsePauseArgsWithAccel(srcPath, true)
}

func runPauseFFmpegBounds(
	ctx context.Context,
	args []string,
	score func(io.Reader) ([]pauseCandidateBounds, error),
) ([]pauseCandidateBounds, error) {
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	hideWindow(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("create ffmpeg stdout pipe: %w", err)
	}
	stderr := &boundedStderrBuffer{max: editPauseMaxStderr}
	cmd.Stderr = stderr

	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start ffmpeg pause detection: %w", err)
	}

	bounds, scoreErr := score(stdout)
	if scoreErr != nil {
		_ = stdout.Close()
		_ = cmd.Wait()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, scoreErr
	}

	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		msg := stderr.String()
		if msg != "" {
			return nil, fmt.Errorf("ffmpeg pause detection failed: %s: %w", msg, err)
		}
		return nil, fmt.Errorf("ffmpeg pause detection failed: %w", err)
	}

	if err := ctx.Err(); err != nil {
		return nil, err
	}

	return bounds, nil
}

func runPauseFFmpeg(
	ctx context.Context,
	args []string,
	score func(io.Reader) ([]PauseCandidate, error),
) ([]PauseCandidate, error) {
	bounds, err := runPauseFFmpegBounds(ctx, args, func(r io.Reader) ([]pauseCandidateBounds, error) {
		cands, err := score(r)
		if err != nil {
			return nil, err
		}
		out := make([]pauseCandidateBounds, len(cands))
		for i, c := range cands {
			out[i] = pauseCandidateBounds{candidate: c}
		}
		return out, nil
	})
	if err != nil {
		return nil, err
	}
	return extractCandidatesFromBounds(bounds), nil
}

func runSinglePassSparsePauseFFmpegBounds(
	ctx context.Context,
	args []string,
	revision string,
	durationMs int64,
	progress func(int),
) ([]pauseCandidateBounds, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	cmd := exec.CommandContext(runCtx, "ffmpeg", args...)
	hideWindow(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("create ffmpeg stdout pipe: %w", err)
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return nil, fmt.Errorf("create ffmpeg stderr pipe: %w", err)
	}

	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start ffmpeg sparse pause detection: %w", err)
	}

	tsCh := make(chan int64, 128)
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

	curFrame := make([]byte, editPauseFrameSize)
	scorer := newPauseFrameScorer(revision, durationMs, editPauseMinSampleGapMs)
	lastSeenTs := int64(0)
	lastPct := -1
	frameIdx := 0

	var scoreErr error
	for {
		if err := ctx.Err(); err != nil {
			scoreErr = err
			break
		}
		_, err := io.ReadFull(stdout, curFrame)
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			if errors.Is(err, io.ErrUnexpectedEOF) {
				scoreErr = fmt.Errorf("incomplete sparse pause frame: %w", err)
			} else {
				scoreErr = fmt.Errorf("read sparse pause frame: %w", err)
			}
			break
		}

		tsMs, ok := <-tsCh
		if !ok {
			scoreErr = fmt.Errorf("%w: missing showinfo timestamp for frame %d", errPauseSparseMismatch, frameIdx)
			break
		}
		if frameIdx == 0 && tsMs > editPauseMaxKeyframeGapMs {
			scoreErr = fmt.Errorf("%w: first keyframe gap %dms exceeds limit %dms", errPauseSparseMismatch, tsMs, editPauseMaxKeyframeGapMs)
			break
		}
		if frameIdx > 0 && tsMs-lastSeenTs > editPauseMaxKeyframeGapMs {
			scoreErr = fmt.Errorf("%w: keyframe gap %dms exceeds limit %dms", errPauseSparseMismatch, tsMs-lastSeenTs, editPauseMaxKeyframeGapMs)
			break
		}
		lastSeenTs = tsMs
		scorer.score(tsMs, curFrame)

		if progress != nil && durationMs > 0 {
			pct := int(tsMs * 100 / durationMs)
			if pct > 100 {
				pct = 100
			}
			if pct > lastPct {
				lastPct = pct
				progress(pct)
			}
		}
		frameIdx++
	}

	if scoreErr != nil {
		cancel()
		_ = stdout.Close()
		drainDone := make(chan struct{})
		go func() {
			defer close(drainDone)
			for range tsCh {
			}
		}()
		<-stderrDone
		<-drainDone
		_ = cmd.Wait()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, scoreErr
	}

	drainDone := make(chan struct{})
	go func() {
		defer close(drainDone)
		for range tsCh {
		}
	}()
	<-stderrDone
	<-drainDone
	if waitErr := cmd.Wait(); waitErr != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if msg := stderrBuf.String(); msg != "" {
			return nil, fmt.Errorf("ffmpeg sparse pause detection failed: %s: %w", msg, waitErr)
		}
		return nil, fmt.Errorf("ffmpeg sparse pause detection failed: %w", waitErr)
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if frameIdx < 2 {
		return nil, fmt.Errorf("%w: too few keyframes (%d)", errPauseSparseMismatch, frameIdx)
	}
	if durationMs-lastSeenTs > editPauseMaxKeyframeGapMs {
		return nil, fmt.Errorf("%w: tail keyframe gap %dms exceeds limit %dms", errPauseSparseMismatch, durationMs-lastSeenTs, editPauseMaxKeyframeGapMs)
	}
	return scorer.tracker.finishBounds(), nil
}

func runSinglePassSparsePauseFFmpeg(
	ctx context.Context,
	args []string,
	revision string,
	durationMs int64,
	progress func(int),
) ([]PauseCandidate, error) {
	bounds, err := runSinglePassSparsePauseFFmpegBounds(ctx, args, revision, durationMs, progress)
	if err != nil {
		return nil, err
	}
	return extractCandidatesFromBounds(bounds), nil
}

func runCoarsePauseScanWithFallback(ctx context.Context, src EditSource, progress func(int)) ([]pauseCandidateBounds, error) {
	bounds, err := runSinglePassSparsePauseFFmpegBounds(ctx, buildSparsePauseArgs(src.Path), src.Revision, src.DurationMs, progress)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err == nil {
		return bounds, nil
	}
	if !errors.Is(err, errPauseSparseMismatch) {
		appLog("[detectEditPauses] sparse hwaccel single-pass failed for %s, retrying software: %v", src.Path, err)
		bounds, err = runSinglePassSparsePauseFFmpegBounds(ctx, buildSparsePauseArgsWithAccel(src.Path, false), src.Revision, src.DurationMs, progress)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err == nil {
			return bounds, nil
		}
		appLog("[detectEditPauses] sparse software single-pass failed for %s, falling back to legacy scan: %v", src.Path, err)
	} else {
		appLog("[detectEditPauses] sparse single-pass ineligible for %s, falling back to legacy scan: %v", src.Path, err)
	}

	return runPauseFFmpegBounds(ctx, buildLegacyPauseArgs(src.Path), func(r io.Reader) ([]pauseCandidateBounds, error) {
		return scorePauseFrameStreamBounds(ctx, r, src.Revision, src.DurationMs, progress)
	})
}

func runPauseScanWithFallback(ctx context.Context, src EditSource, progress func(int)) ([]PauseCandidate, error) {
	report := monotonicProgressReporter(progress, 99)
	var coarseProgress func(int)
	var refineProgress func(int)
	if report != nil {
		coarseProgress = func(pct int) {
			report(scaleProgress(pct, 0, 80))
		}
		refineProgress = func(pct int) {
			report(scaleProgress(pct, 80, 99))
		}
	}

	bounds, err := runCoarsePauseScanWithFallback(ctx, src, coarseProgress)
	if err != nil {
		return nil, err
	}

	return refineAndValidatePauseCandidates(ctx, "detectEditPauses", src, bounds, refineProgress)
}

// detectEditPauses streams downscaled 160x90 grayscale frames via FFmpeg
// and returns sustained low-motion suggestions for manual review. Audio is stripped
// so silence is never used as removal evidence.
func (a *App) detectEditPauses(ctx context.Context, src EditSource, progress func(int)) ([]PauseCandidate, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if strings.TrimSpace(src.Path) == "" {
		return nil, fmt.Errorf("source path is required")
	}
	if strings.TrimSpace(src.Revision) == "" {
		return nil, fmt.Errorf("source revision is required")
	}
	if src.DurationMs <= 0 {
		return nil, fmt.Errorf("source duration must be positive")
	}

	if cached, ok := readPauseCache(a.cacheDir, src); ok {
		if progress != nil {
			progress(100)
		}
		return cached, nil
	}

	if src.DurationMs < editPauseMinDurationMs {
		if progress != nil {
			progress(100)
		}
		return []PauseCandidate{}, nil
	}

	if a.thumbSem != nil {
		select {
		case a.thumbSem <- struct{}{}:
			defer func() { <-a.thumbSem }()
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}

	if err := ctx.Err(); err != nil {
		return nil, err
	}

	candidates, err := runPauseScanWithFallback(ctx, src, progress)
	if err != nil {
		return nil, err
	}

	canonPath, info, err := a.resolveEditSourcePath(src.Path)
	if err != nil {
		return nil, err
	}
	if recErr := a.editRecoveryError(canonPath); recErr != nil {
		return nil, recErr
	}
	if editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano()) != src.Revision {
		return nil, fmt.Errorf("edit source revision is stale")
	}

	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if a.cacheDir != "" {
		if err := writePauseCache(ctx, a.cacheDir, src, candidates); err != nil {
			return nil, err
		}
	}

	if progress != nil {
		progress(100)
	}

	return candidates, nil
}
