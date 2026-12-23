package backend

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"math"
	"os/exec"
	"strings"
)

const (
	editPauseWidth           = 160
	editPauseHeight          = 90
	editPauseFrameSize       = editPauseWidth * editPauseHeight
	editPauseFPS             = 1
	editPauseFrameMs         = int64(1000 / editPauseFPS)
	editPauseMinDurationMs   = int64(120_000)
	editPauseReasonLowMotion = "low-motion"
	editPauseMaxStderr       = 16 * 1024

	// Named thresholds on the 0..255 grayscale luma scale.
	editPauseAdjacentDiffMax     = 3.0
	editPauseRefDiffMax          = 6.0
	editPausePixelDeltaThreshold = 18
	editPauseChangedFracMax      = 0.03
	editPauseBlackMeanMax        = 12.0
	editPauseBlackStdMax         = 8.0
	editPauseChangeConfirmFrames = 3
	editPauseMinSampleGapMs      = int64(1000)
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

type pauseRunTracker struct {
	revision     string
	durationMs   int64
	inRun        bool
	runStartMs   int64
	runLastEndMs int64
	changeStreak int
	prevTsMs     int64
	recentTsMs   []int64
	candidates   []PauseCandidate
}

func newPauseRunTracker(revision string, durationMs int64) *pauseRunTracker {
	return &pauseRunTracker{
		revision:   revision,
		durationMs: durationMs,
		prevTsMs:   -1,
		candidates: []PauseCandidate{},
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

func (t *pauseRunTracker) closeRun() {
	if !t.inRun {
		return
	}
	startMs := t.clampMs(t.runStartMs)
	endMs := t.clampMs(t.runLastEndMs)
	if endMs-startMs >= editPauseMinDurationMs {
		t.candidates = append(t.candidates, PauseCandidate{
			ID:      formatPauseCandidateID(t.revision, startMs, endMs),
			Reason:  editPauseReasonLowMotion,
			StartMs: startMs,
			EndMs:   endMs,
		})
	}
	t.inRun = false
	t.changeStreak = 0
}

// addSample processes one sample and returns true if the caller should
// capture the preceding frame as the new run reference.
func (t *pauseRunTracker) addSample(timestampMs int64, isBlack bool, adjDiff, refDiff editPauseFrameDiff) bool {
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
	defer func() {
		t.prevTsMs = timestampMs
	}()

	frameEnd := t.clampMs(timestampMs + frameStep)
	adjStill := isLowMotionDiff(adjDiff, editPauseAdjacentDiffMax, editPauseChangedFracMax)
	refStill := isLowMotionDiff(refDiff, editPauseRefDiffMax, editPauseChangedFracMax)

	enterRunStart := func() int64 {
		if prevTs >= 0 {
			return t.clampMs(prevTs)
		}
		return t.clampMs(timestampMs - editPauseFrameMs)
	}

	if !t.inRun {
		if !isBlack && adjStill {
			t.inRun = true
			t.runStartMs = enterRunStart()
			t.runLastEndMs = frameEnd
			t.changeStreak = 0
			return true
		}
		return false
	}

	if !isBlack && ((t.changeStreak == 0 && adjStill && refStill) || (t.changeStreak > 0 && refStill)) {
		t.changeStreak = 0
		t.runLastEndMs = frameEnd
		return false
	}

	t.changeStreak++
	if t.changeStreak >= editPauseChangeConfirmFrames {
		t.closeRun()
		if !isBlack && adjStill {
			t.inRun = true
			if len(t.recentTsMs) == editPauseChangeConfirmFrames {
				t.runStartMs = t.clampMs(t.recentTsMs[0])
			} else {
				t.runStartMs = t.clampMs(timestampMs - int64(editPauseChangeConfirmFrames-1)*editPauseFrameMs)
			}
			t.runLastEndMs = frameEnd
			t.changeStreak = 0
			return true
		}
	}
	return false
}

func (t *pauseRunTracker) finish() []PauseCandidate {
	t.closeRun()
	return t.candidates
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
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	curFrame := make([]byte, editPauseFrameSize)
	prevFrame := make([]byte, editPauseFrameSize)
	refFrame := make([]byte, editPauseFrameSize)
	hasPrev := false
	lastScoredTs := int64(0)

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

	tracker := newPauseRunTracker(revision, durationMs)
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
		if !hasPrev {
			copy(prevFrame, curFrame)
			hasPrev = true
			lastScoredTs = tsMs
		} else if minGapMs <= 0 || tsMs-lastScoredTs >= minGapMs {
			black := isBlackPauseFrame(curFrame)
			adjDiff := comparePauseFrames(prevFrame, curFrame)
			var refDiff editPauseFrameDiff
			if tracker.inRun {
				refDiff = comparePauseFrames(refFrame, curFrame)
			}
			if tracker.addSample(tsMs, black, adjDiff, refDiff) {
				copy(refFrame, prevFrame)
			}
			copy(prevFrame, curFrame)
			lastScoredTs = tsMs
		}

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

	return tracker.finish(), nil
}

func scorePauseFrameStream(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	progress func(int),
) ([]PauseCandidate, error) {
	totalFrames := int((durationMs + editPauseFrameMs - 1) / editPauseFrameMs)
	return scorePauseFramesLoop(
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

// scorePauseFramesTimed reads exactly len(timestampsMs) gray frames from r;
// frame i is at timestampsMs[i]. Frames closer than editPauseMinSampleGapMs
// to the last scored frame are read and discarded.
func scorePauseFramesTimed(
	ctx context.Context,
	r io.Reader,
	revision string,
	durationMs int64,
	timestampsMs []int64,
	progress func(int),
) ([]PauseCandidate, error) {
	if len(timestampsMs) == 0 {
		if durationMs >= editPauseMinDurationMs {
			return nil, fmt.Errorf("%w: empty keyframe timestamp list", errPauseSparseMismatch)
		}
		return []PauseCandidate{}, nil
	}
	return scorePauseFramesLoop(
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

func buildLegacyPauseArgs(srcPath string) []string {
	return []string{
		"-v", "error",
		"-nostdin",
		"-i", srcPath,
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-vf", fmt.Sprintf("fps=%d,scale=%d:%d,format=gray", editPauseFPS, editPauseWidth, editPauseHeight),
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	}
}

func buildSparsePauseArgsWithAccel(srcPath string, hwaccel bool) []string {
	args := []string{
		"-v", "error",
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
		"-vf", fmt.Sprintf("scale=%d:%d,format=gray", editPauseWidth, editPauseHeight),
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	)
	return args
}

func buildSparsePauseArgs(srcPath string) []string {
	return buildSparsePauseArgsWithAccel(srcPath, true)
}

func runPauseFFmpeg(
	ctx context.Context,
	args []string,
	score func(io.Reader) ([]PauseCandidate, error),
) ([]PauseCandidate, error) {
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

	candidates, scoreErr := score(stdout)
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

	return candidates, nil
}

func runPauseScanWithFallback(ctx context.Context, src EditSource, progress func(int)) ([]PauseCandidate, error) {
	kf, probeErr := probeKeyframeTimestampsMs(ctx, src.Path)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if probeErr != nil {
		appLog("[detectEditPauses] keyframe probe failed for %s, falling back to legacy scan: %v", src.Path, probeErr)
	} else if keyframeGapsAcceptable(kf, src.DurationMs) {
		scoreSparse := func(r io.Reader) ([]PauseCandidate, error) {
			return scorePauseFramesTimed(ctx, r, src.Revision, src.DurationMs, kf, progress)
		}
		candidates, err := runPauseFFmpeg(ctx, buildSparsePauseArgs(src.Path), scoreSparse)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err == nil {
			return candidates, nil
		}
		appLog("[detectEditPauses] sparse hwaccel scan failed for %s, retrying sparse software: %v", src.Path, err)
		candidates, err = runPauseFFmpeg(ctx, buildSparsePauseArgsWithAccel(src.Path, false), scoreSparse)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err == nil {
			return candidates, nil
		}
		appLog("[detectEditPauses] sparse scan failed for %s, falling back to legacy scan: %v", src.Path, err)
	}

	return runPauseFFmpeg(ctx, buildLegacyPauseArgs(src.Path), func(r io.Reader) ([]PauseCandidate, error) {
		return scorePauseFrameStream(ctx, r, src.Revision, src.DurationMs, progress)
	})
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
