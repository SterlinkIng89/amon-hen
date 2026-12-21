package backend

import (
	"context"
	"fmt"
	"strings"
)

func (a *App) inspectMatchingEditSource(path, revision string) (EditSource, error) {
	if strings.TrimSpace(revision) == "" {
		return EditSource{}, fmt.Errorf("edit source revision is required")
	}
	src, err := a.InspectEditSource(path)
	if err != nil {
		return EditSource{}, err
	}
	if src.Revision != revision {
		return EditSource{}, fmt.Errorf("edit source revision is stale")
	}
	return src, nil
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
		wf, err := a.editWaveform(ctx, src, report)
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
		result = wf
		return nil
	})
	if err != nil {
		return EditWaveform{}, err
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
		candidates, err := a.detectEditPauses(ctx, src, report)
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
		result = candidates
		return nil
	})
	if err != nil {
		return nil, err
	}
	if result == nil {
		return []PauseCandidate{}, nil
	}
	return result, nil
}
