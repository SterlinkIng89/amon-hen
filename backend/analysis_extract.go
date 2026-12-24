package backend

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	analysisSpoolMaxBytes  = int64(256 * 1024 * 1024)
	analysisSpoolDirPrefix = "analysis-spool-"
	analysisSpoolFileName  = "frames.gray"
)

var (
	errAnalysisSpoolBudgetExceeded = errors.New("analysis spool budget exceeded")
	errAnalysisCombinedUnsupported = errors.New("combined ffmpeg extraction unsupported")
)

type analysisProducts struct {
	Waveform *EditWaveform
	Pauses   []PauseCandidate
}

func estimateAnalysisSpoolBytes(durationMs int64) int64 {
	if durationMs <= 0 {
		return 0
	}
	expectedFrames := (durationMs + editPauseFrameMs - 1) / editPauseFrameMs
	return expectedFrames * int64(editPauseFrameSize)
}

func validateAnalysisSpoolFile(path string, durationMs int64, maxBytes int64) (int64, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, fmt.Errorf("stat analysis spool file: %w", err)
	}
	size := info.Size()
	if maxBytes > 0 && size > maxBytes {
		return 0, fmt.Errorf("%w: spool file %d bytes exceeds limit %d bytes", errAnalysisSpoolBudgetExceeded, size, maxBytes)
	}
	if size%int64(editPauseFrameSize) != 0 {
		return 0, fmt.Errorf("incomplete pause detection frame in spool: %d bytes is not a multiple of %d", size, editPauseFrameSize)
	}
	frameCount := size / int64(editPauseFrameSize)
	if durationMs >= editPauseMinDurationMs && frameCount == 0 {
		return 0, fmt.Errorf("no frames decoded for pause detection")
	}
	if durationMs > 0 {
		expectedFrames := (durationMs + editPauseFrameMs - 1) / editPauseFrameMs
		allowedDrift := expectedFrames / 10
		if allowedDrift < 2 {
			allowedDrift = 2
		}
		diff := frameCount - expectedFrames
		if diff < 0 {
			diff = -diff
		}
		if diff > allowedDrift {
			return 0, fmt.Errorf("analysis spool duration drift too large: got %d frames, expected ~%d (allowed drift %d)", frameCount, expectedFrames, allowedDrift)
		}
	}
	return frameCount, nil
}

func validateSparseSpoolFile(path string, expectedFrames int, maxBytes int64) error {
	info, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("stat sparse analysis spool file: %w", err)
	}
	size := info.Size()
	if maxBytes > 0 && size > maxBytes {
		return fmt.Errorf("%w: sparse spool file %d bytes exceeds limit %d bytes", errAnalysisSpoolBudgetExceeded, size, maxBytes)
	}
	wantBytes := int64(expectedFrames) * int64(editPauseFrameSize)
	if size != wantBytes {
		return fmt.Errorf("%w: sparse spool file %d bytes != expected %d bytes (%d frames)", errPauseSparseMismatch, size, wantBytes, expectedFrames)
	}
	return nil
}

func buildCombinedExtractArgs(srcPath, spoolPath string) []string {
	return []string{
		"-v", "error",
		"-nostdin",
		"-i", srcPath,
		"-map", "0:a:0",
		"-vn", "-sn", "-dn",
		"-af", "aresample=async=1:first_pts=0",
		"-ac", "1",
		"-ar", strconv.FormatInt(editWaveformSampleRate, 10),
		"-f", "s16le",
		"pipe:1",
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-vf", fmt.Sprintf("fps=%s,scale=%d:%d,format=gray", editPauseSampleFPSExpr, editPauseWidth, editPauseHeight),
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"-y",
		spoolPath,
	}
}

func buildCombinedSparseExtractArgs(srcPath, spoolPath string) []string {
	return []string{
		"-v", "error",
		"-nostdin",
		"-skip_frame", "nokey",
		"-i", srcPath,
		"-map", "0:a:0",
		"-vn", "-sn", "-dn",
		"-af", "aresample=async=1:first_pts=0",
		"-ac", "1",
		"-ar", strconv.FormatInt(editWaveformSampleRate, 10),
		"-f", "s16le",
		"pipe:1",
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-fps_mode", "passthrough",
		"-vf", fmt.Sprintf("scale=%d:%d,format=gray", editPauseWidth, editPauseHeight),
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"-y",
		spoolPath,
	}
}

func isUnsupportedCombinedFFmpegStderr(msg string) bool {
	lower := strings.ToLower(msg)
	for _, needle := range []string{
		"unable to find a suitable output format",
		"unknown encoder",
		"error parsing",
		"unrecognized option",
		"option not found",
		"invalid argument",
	} {
		if strings.Contains(lower, needle) {
			return true
		}
	}
	return false
}

func scaleProgress(pct, start, end int) int {
	if pct < 0 {
		pct = 0
	}
	if pct > 100 {
		pct = 100
	}
	scaled := start + (pct*(end-start))/100
	if scaled > end {
		return end
	}
	return scaled
}

func monotonicProgressReporter(progress func(int), maxPct int) func(int) {
	if progress == nil {
		return nil
	}
	lastPct := -1
	return func(pct int) {
		if pct > maxPct {
			pct = maxPct
		}
		if pct > lastPct {
			lastPct = pct
			progress(pct)
		}
	}
}

func wrapCombinedFFmpegError(label, stderrMsg string, err error) error {
	if stderrMsg == "" {
		return fmt.Errorf("%s: %w", label, err)
	}
	if isUnsupportedCombinedFFmpegStderr(stderrMsg) {
		return fmt.Errorf("%w: %s: %w", errAnalysisCombinedUnsupported, stderrMsg, err)
	}
	return fmt.Errorf("%s: %s: %w", label, stderrMsg, err)
}

func (a *App) extractBoth(ctx context.Context, src EditSource, progress func(int)) (analysisProducts, error) {
	return a.extractBothWithBudget(ctx, src, analysisSpoolMaxBytes, progress)
}

func (a *App) extractBothWithBudget(ctx context.Context, src EditSource, maxSpoolBytes int64, progress func(int)) (analysisProducts, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return analysisProducts{}, err
	}
	if strings.TrimSpace(src.Path) == "" {
		return analysisProducts{}, fmt.Errorf("source path is required")
	}
	if strings.TrimSpace(src.Revision) == "" {
		return analysisProducts{}, fmt.Errorf("source revision is required")
	}
	if src.DurationMs <= 0 {
		return analysisProducts{}, fmt.Errorf("source duration must be positive")
	}
	if src.AudioTracks <= 0 {
		return analysisProducts{}, fmt.Errorf("source has no audio tracks for combined extraction")
	}
	if maxSpoolBytes <= 0 {
		maxSpoolBytes = analysisSpoolMaxBytes
	}

	if a.thumbSem != nil {
		select {
		case a.thumbSem <- struct{}{}:
			defer func() { <-a.thumbSem }()
		case <-ctx.Done():
			return analysisProducts{}, ctx.Err()
		}
	}

	if err := ctx.Err(); err != nil {
		return analysisProducts{}, err
	}

	baseDir := a.cacheDir
	if strings.TrimSpace(baseDir) != "" {
		if err := os.MkdirAll(baseDir, 0o755); err != nil {
			return analysisProducts{}, fmt.Errorf("create analysis cache dir: %w", err)
		}
	}
	spoolDir, err := os.MkdirTemp(baseDir, analysisSpoolDirPrefix)
	if err != nil {
		return analysisProducts{}, fmt.Errorf("create analysis spool dir: %w", err)
	}
	defer func() {
		_ = os.RemoveAll(spoolDir)
	}()

	spoolPath := filepath.Join(spoolDir, analysisSpoolFileName)
	bucketMs, bucketCount := computeWaveformBucketLayout(src.DurationMs)
	report := monotonicProgressReporter(progress, 99)

	runAttempt := func(args []string, kf []int64) (analysisProducts, error) {
		_ = os.Remove(spoolPath)
		preFile, err := os.OpenFile(spoolPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return analysisProducts{}, fmt.Errorf("create analysis spool file: %w", err)
		}
		if err := preFile.Close(); err != nil {
			return analysisProducts{}, fmt.Errorf("close analysis spool file: %w", err)
		}

		cmd := exec.CommandContext(ctx, "ffmpeg", args...)
		hideWindow(cmd)

		stdout, err := cmd.StdoutPipe()
		if err != nil {
			return analysisProducts{}, fmt.Errorf("create ffmpeg stdout pipe: %w", err)
		}
		stderr := &boundedStderrBuffer{max: editWaveformMaxStderr}
		cmd.Stderr = stderr

		if err := cmd.Start(); err != nil {
			return analysisProducts{}, fmt.Errorf("start ffmpeg combined extraction: %w", err)
		}

		var wfProgress func(int)
		if report != nil {
			wfProgress = func(pct int) {
				report(scaleProgress(pct, 0, 75))
			}
		}

		peaks, aggErr := aggregateWaveformPCM(ctx, stdout, editWaveformSampleRate, bucketMs, bucketCount, wfProgress)
		if aggErr != nil {
			_ = stdout.Close()
			_ = cmd.Wait()
			if ctx.Err() != nil {
				return analysisProducts{}, ctx.Err()
			}
			if msg := stderr.String(); msg != "" {
				return analysisProducts{}, wrapCombinedFFmpegError("combined extraction waveform failed", msg, aggErr)
			}
			return analysisProducts{}, aggErr
		}

		if err := cmd.Wait(); err != nil {
			if ctx.Err() != nil {
				return analysisProducts{}, ctx.Err()
			}
			return analysisProducts{}, wrapCombinedFFmpegError("ffmpeg combined extraction failed", stderr.String(), err)
		}

		if err := ctx.Err(); err != nil {
			return analysisProducts{}, err
		}

		if kf != nil {
			if err := validateSparseSpoolFile(spoolPath, len(kf), maxSpoolBytes); err != nil {
				return analysisProducts{}, err
			}
		} else {
			if _, err := validateAnalysisSpoolFile(spoolPath, src.DurationMs, maxSpoolBytes); err != nil {
				return analysisProducts{}, err
			}
		}

		spoolFile, err := os.Open(spoolPath)
		if err != nil {
			return analysisProducts{}, fmt.Errorf("open analysis spool file: %w", err)
		}
		defer func() { _ = spoolFile.Close() }()

		var pauseProgress func(int)
		var refineProgress func(int)
		if report != nil {
			pauseProgress = func(pct int) {
				report(scaleProgress(pct, 75, 85))
			}
			refineProgress = func(pct int) {
				report(scaleProgress(pct, 85, 99))
			}
		}

		var bounds []pauseCandidateBounds
		if kf != nil {
			bounds, err = scorePauseFramesTimedBounds(ctx, spoolFile, src.Revision, src.DurationMs, kf, pauseProgress)
		} else {
			bounds, err = scorePauseFrameStreamBounds(ctx, spoolFile, src.Revision, src.DurationMs, pauseProgress)
		}
		if err != nil {
			if ctx.Err() != nil {
				return analysisProducts{}, ctx.Err()
			}
			return analysisProducts{}, err
		}

		candidates, err := refineAndValidatePauseCandidates(ctx, "extractBoth", src, bounds, refineProgress)
		if err != nil {
			return analysisProducts{}, err
		}

		if err := ctx.Err(); err != nil {
			return analysisProducts{}, err
		}

		return analysisProducts{
			Waveform: &EditWaveform{
				BucketMs: bucketMs,
				Peaks:    peaks,
				NoAudio:  false,
			},
			Pauses: candidates,
		}, nil
	}

	kf, probeErr := probeKeyframeTimestampsMs(ctx, src.Path)
	if ctx.Err() != nil {
		return analysisProducts{}, ctx.Err()
	}
	if probeErr != nil {
		appLog("[extractBoth] keyframe probe failed for %s, falling back to legacy scan: %v", src.Path, probeErr)
	} else if keyframeGapsAcceptable(kf, src.DurationMs) {
		sparseEst := int64(len(kf)) * int64(editPauseFrameSize)
		if sparseEst <= maxSpoolBytes {
			res, err := runAttempt(buildCombinedSparseExtractArgs(src.Path, spoolPath), kf)
			if err == nil {
				return res, nil
			}
			if ctx.Err() != nil {
				return analysisProducts{}, ctx.Err()
			}
			appLog("[extractBoth] sparse combined extraction failed for %s, falling back to legacy scan: %v", src.Path, err)
		}
	}

	if est := estimateAnalysisSpoolBytes(src.DurationMs); est > maxSpoolBytes {
		return analysisProducts{}, fmt.Errorf("%w: estimated spool %d bytes exceeds limit %d bytes", errAnalysisSpoolBudgetExceeded, est, maxSpoolBytes)
	}
	return runAttempt(buildCombinedExtractArgs(src.Path, spoolPath), nil)
}
