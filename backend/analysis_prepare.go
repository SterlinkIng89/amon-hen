package backend

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"syscall"
)

type analysisRequest struct {
	Waveform bool
	Pauses   bool
}

type analysisPrepareOps struct {
	extractBoth func(ctx context.Context, src EditSource, progress func(int)) (analysisProducts, error)
	waveform    func(ctx context.Context, src EditSource, progress func(int)) (EditWaveform, error)
	pauses      func(ctx context.Context, src EditSource, progress func(int)) ([]PauseCandidate, error)
	validateSrc func(path, revision string) (string, os.FileInfo, error)
}

func isAnalysisDiskError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, syscall.ENOSPC) {
		return true
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "no space left on device") ||
		strings.Contains(lower, "not enough space on the disk") ||
		strings.Contains(lower, "disk full")
}

func isAnalysisStaleError(err error) bool {
	if err == nil {
		return false
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "revision is stale") ||
		strings.Contains(lower, "source changed") ||
		strings.Contains(lower, "recovery")
}

func isAnalysisAbortError(ctx context.Context, err error) bool {
	if err == nil {
		return false
	}
	if ctx.Err() != nil || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	if isAnalysisDiskError(err) || isAnalysisStaleError(err) {
		return true
	}
	return false
}

func (a *App) defaultAnalysisPrepareOps() analysisPrepareOps {
	return analysisPrepareOps{
		extractBoth: a.extractBoth,
		waveform:    a.editWaveform,
		pauses:      a.detectEditPauses,
		validateSrc: a.validateMatchingEditSource,
	}
}

func (a *App) prepareAnalysis(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error {
	return a.prepareAnalysisWithOps(ctx, src, req, progress, a.defaultAnalysisPrepareOps())
}

func (a *App) prepareAnalysisWithOps(
	ctx context.Context,
	src EditSource,
	req analysisRequest,
	progress func(int),
	ops analysisPrepareOps,
) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if !req.Waveform && !req.Pauses {
		return nil
	}
	if strings.TrimSpace(src.Path) == "" {
		return fmt.Errorf("source path is required")
	}
	if strings.TrimSpace(src.Revision) == "" {
		return fmt.Errorf("source revision is required")
	}
	if src.DurationMs <= 0 {
		return fmt.Errorf("source duration must be positive")
	}

	validateBeforePublish := func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if ops.validateSrc != nil {
			if _, _, err := ops.validateSrc(src.Path, src.Revision); err != nil {
				return err
			}
		}
		return ctx.Err()
	}

	needWaveform := req.Waveform
	var (
		wfCachePath   string
		wfBucketMs    int64
		wfBucketCount int
	)
	if needWaveform {
		wfBucketMs, wfBucketCount = computeWaveformBucketLayout(src.DurationMs)
		if a.cacheDir != "" {
			wfCachePath = editWaveformCachePath(a.cacheDir, src.Revision, wfBucketMs)
			if _, ok := readEditWaveformCache(wfCachePath, src.Revision, wfBucketMs, wfBucketCount); ok {
				needWaveform = false
			}
		}
	}

	needPauses := req.Pauses
	if needPauses {
		if _, ok := readPauseCache(a.cacheDir, src); ok {
			needPauses = false
		}
	}

	if needWaveform && src.AudioTracks <= 0 {
		wf := EditWaveform{
			BucketMs: wfBucketMs,
			Peaks:    []float64{},
			NoAudio:  true,
		}
		if wfCachePath != "" {
			if err := validateBeforePublish(); err != nil {
				return err
			}
			if err := writeEditWaveformCacheAtomic(ctx, wfCachePath, src.Revision, wf); err != nil {
				return err
			}
		}
		needWaveform = false
	}

	if needPauses && src.DurationMs < editPauseMinDurationMs {
		needPauses = false
	}

	if !needWaveform && !needPauses {
		if progress != nil {
			progress(100)
		}
		return nil
	}

	canCombine := needWaveform && needPauses && src.AudioTracks > 0 && src.DurationMs >= editPauseMinDurationMs
	if canCombine && ops.extractBoth != nil {
		products, err := ops.extractBoth(ctx, src, progress)
		if err == nil {
			if products.Waveform != nil && wfCachePath != "" {
				if err := validateBeforePublish(); err != nil {
					return err
				}
				if err := writeEditWaveformCacheAtomic(ctx, wfCachePath, src.Revision, *products.Waveform); err != nil {
					return err
				}
			}
			if a.cacheDir != "" {
				if err := validateBeforePublish(); err != nil {
					return err
				}
				if err := writePauseCache(ctx, a.cacheDir, src, products.Pauses); err != nil {
					return err
				}
			}
			if progress != nil {
				progress(100)
			}
			return nil
		}

		if isAnalysisAbortError(ctx, err) {
			return err
		}
		if !errors.Is(err, errAnalysisSpoolBudgetExceeded) && !errors.Is(err, errAnalysisCombinedUnsupported) {
			return err
		}
		// Fall through once to independent workers for the missing products.
	}

	report := monotonicProgressReporter(progress, 99)

	var wfErr error
	if needWaveform {
		if err := validateBeforePublish(); err != nil {
			return err
		}
		var wfProgress func(int)
		if report != nil {
			end := 99
			if needPauses {
				end = 50
			}
			wfProgress = func(pct int) {
				report(scaleProgress(pct, 0, end))
			}
		}
		_, wfErr = ops.waveform(ctx, src, wfProgress)
		if isAnalysisAbortError(ctx, wfErr) {
			return wfErr
		}
	}

	var pauseErr error
	if needPauses {
		if err := ctx.Err(); err != nil {
			return err
		}
		var pauseProgress func(int)
		if report != nil {
			start := 0
			if req.Waveform {
				start = 50
			}
			pauseProgress = func(pct int) {
				report(scaleProgress(pct, start, 99))
			}
		}
		_, pauseErr = ops.pauses(ctx, src, pauseProgress)
		if isAnalysisAbortError(ctx, pauseErr) {
			return pauseErr
		}
	}

	if wfErr != nil || pauseErr != nil {
		return errors.Join(wfErr, pauseErr)
	}
	if progress != nil {
		progress(100)
	}
	return nil
}
