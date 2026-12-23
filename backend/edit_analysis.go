package backend

import (
	"context"
	"fmt"
	"os"
	"strings"
)

func (a *App) validateMatchingEditSource(path, revision string) (string, os.FileInfo, error) {
	canonPath, info, err := a.resolveEditSourcePath(path)
	if err != nil {
		a.analysisProbes.evict(revision)
		return "", nil, err
	}
	if recErr := a.editRecoveryError(canonPath); recErr != nil {
		a.analysisProbes.evict(revision)
		return "", nil, recErr
	}
	if editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano()) != revision {
		a.analysisProbes.evict(revision)
		return "", nil, fmt.Errorf("edit source revision is stale")
	}
	return canonPath, info, nil
}

func (a *App) inspectMatchingEditSource(path, revision string) (EditSource, error) {
	if strings.TrimSpace(revision) == "" {
		return EditSource{}, fmt.Errorf("edit source revision is required")
	}
	canonPath, _, err := a.validateMatchingEditSource(path, revision)
	if err != nil {
		return EditSource{}, err
	}

	durationMs, audioTracks, err := a.analysisProbes.lookup(context.Background(), revision, func() (int64, int, error) {
		return a.probeEditSourceWithLimit(canonPath)
	})
	if err != nil {
		return EditSource{}, err
	}

	postCanon, postInfo, err := a.validateMatchingEditSource(canonPath, revision)
	if err != nil {
		return EditSource{}, err
	}

	return EditSource{
		Path:        postCanon,
		Revision:    revision,
		DurationMs:  durationMs,
		Size:        postInfo.Size(),
		AudioTracks: audioTracks,
	}, nil
}

func (a *App) runForegroundAnalysis(
	ctx context.Context,
	src EditSource,
	product string,
	report func(int),
	checkCache func() (analysisProducts, bool),
	compute func(context.Context, func(int)) (analysisProducts, error),
) (analysisProducts, error) {
	if a.analysis == nil {
		return compute(ctx, report)
	}
	release, err := a.analysis.foreground(ctx, src.Path)
	if err != nil {
		return analysisProducts{}, err
	}
	defer release()
	if err := ctx.Err(); err != nil {
		return analysisProducts{}, err
	}
	if cached, ok := checkCache(); ok {
		return cached, nil
	}
	return a.analysis.join(ctx, src.Revision+"|"+product, report, compute)
}

// GetEditWaveform inspects the source, validates its revision, computes or loads
// the bounded waveform under runEditJob with stage "waveform", and rechecks the
// source revision before returning the result.
func (a *App) GetEditWaveform(jobID, path, revision string) (EditWaveform, error) {
	src, err := a.inspectMatchingEditSource(path, revision)
	if err != nil {
		return EditWaveform{}, err
	}

	var result EditWaveform
	err = a.runEditJob(jobID, src, "waveform", func(ctx context.Context, report func(int)) error {
		products, err := a.runForegroundAnalysis(
			ctx,
			src,
			"waveform",
			report,
			func() (analysisProducts, bool) {
				if a.cacheDir == "" {
					return analysisProducts{}, false
				}
				bucketMs, bucketCount := computeWaveformBucketLayout(src.DurationMs)
				cachePath := editWaveformCachePath(a.cacheDir, src.Revision, bucketMs)
				cached, ok := readEditWaveformCache(cachePath, src.Revision, bucketMs, bucketCount)
				if !ok {
					return analysisProducts{}, false
				}
				return analysisProducts{Waveform: &cached}, true
			},
			func(fctx context.Context, freport func(int)) (analysisProducts, error) {
				wf, wfErr := a.editWaveform(fctx, src, freport)
				if wfErr != nil {
					return analysisProducts{}, wfErr
				}
				return analysisProducts{Waveform: &wf}, nil
			},
		)
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if _, err := a.inspectMatchingEditSource(src.Path, revision); err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if products.Waveform != nil {
			result = *products.Waveform
		}
		return nil
	})
	if err != nil {
		return EditWaveform{}, err
	}
	if a.analysisService != nil {
		a.analysisService.recordIndexEntry(src)
		a.analysisService.emitStatus(true)
	}
	return result, nil
}

// DetectEditPauses inspects the source, validates its revision, scans for
// sustained low-motion intervals under runEditJob with stage "detect", and
// rechecks the source revision before returning the suggestions.
func (a *App) DetectEditPauses(jobID, path, revision string) ([]PauseCandidate, error) {
	src, err := a.inspectMatchingEditSource(path, revision)
	if err != nil {
		return nil, err
	}

	var result []PauseCandidate
	err = a.runEditJob(jobID, src, "detect", func(ctx context.Context, report func(int)) error {
		products, err := a.runForegroundAnalysis(
			ctx,
			src,
			"pauses",
			report,
			func() (analysisProducts, bool) {
				cached, ok := readPauseCache(a.cacheDir, src)
				if !ok {
					return analysisProducts{}, false
				}
				return analysisProducts{Pauses: cached}, true
			},
			func(fctx context.Context, freport func(int)) (analysisProducts, error) {
				candidates, detErr := a.detectEditPauses(fctx, src, freport)
				if detErr != nil {
					return analysisProducts{}, detErr
				}
				return analysisProducts{Pauses: candidates}, nil
			},
		)
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if _, err := a.inspectMatchingEditSource(src.Path, revision); err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		result = products.Pauses
		return nil
	})
	if err != nil {
		return nil, err
	}
	if result == nil {
		return []PauseCandidate{}, nil
	}
	if a.analysisService != nil {
		a.analysisService.recordIndexEntry(src)
		a.analysisService.emitStatus(true)
	}
	return result, nil
}
