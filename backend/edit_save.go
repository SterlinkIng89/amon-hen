package backend

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
)

const editStagedPrefix = "staged-"

var (
	editSaveInspectFn = func(a *App, path string) (EditSource, error) {
		return a.InspectEditSource(path)
	}
	editFreeSpaceFn          = editFreeSpaceBytes
	editCrossVolumeScratchFn = isCrossVolumeScratch
	editTransferStagedFn     = transferStagedFileWithProgress
	editRenderPreciseFn      = renderPrecise
	editRenderFastFn         = renderFast
	editVerifyEditFn         = verifyEdit
	editEnsureOriginalFn     = ensureEditOriginal
	editCommitEditFn         = func(a *App, ctx context.Context, src EditSource, staged VerifiedEdit, original EditOriginal) (EditResult, error) {
		return a.commitEdit(ctx, src, staged, original)
	}
)

func setEditJobStage(ctx context.Context, stage string, percent int) error {
	if ctx == nil {
		return errors.New("edit job context is required")
	}
	if !isValidEditStage(stage) {
		return fmt.Errorf("unsupported edit job stage: %s", stage)
	}
	entry, ok := ctx.Value(editJobContextKey{}).(*editJobEntry)
	if !ok || entry == nil || entry.app == nil {
		return ctx.Err()
	}

	a := entry.app
	a.editJobsMu.Lock()
	if entry.cancelRequested || ctx.Err() != nil {
		a.editJobsMu.Unlock()
		if err := ctx.Err(); err != nil {
			return err
		}
		return context.Canceled
	}
	ev, emit := a.snapshotEditProgressLocked(entry, stage, clampEditPercent(percent), true)
	a.editJobsMu.Unlock()

	if emit {
		a.emitEditProgress(ev)
	}
	return nil
}

func requiredEditFreeSpace(src EditSource) (uint64, error) {
	if src.Size <= 0 {
		return 0, errors.New("source size must be positive")
	}
	copies := uint64(2) // staged output + rollback copy
	if !src.HasOriginal {
		copies = 3 // + immutable original backup
	}
	size := uint64(src.Size)
	if size > math.MaxUint64/copies {
		return 0, errors.New("required disk space overflows uint64")
	}
	return size * copies, nil
}

func checkEditFreeSpace(dir string, src EditSource) error {
	needed, err := requiredEditFreeSpace(src)
	if err != nil {
		return err
	}
	available, err := editFreeSpaceFn(dir)
	if err != nil {
		return fmt.Errorf("failed to check available disk space: %w", err)
	}
	if available < needed {
		return fmt.Errorf("insufficient disk space for video edit: need %d bytes, have %d bytes", needed, available)
	}
	return nil
}

func allocateStagedEditPath(wsDir, srcPath string) (string, error) {
	ext := filepath.Ext(srcPath)
	for attempt := 0; attempt < 8; attempt++ {
		suffix, err := randomHexSuffix(8)
		if err != nil {
			return "", fmt.Errorf("failed to allocate staged path identifier: %w", err)
		}
		candidate := filepath.Join(wsDir, editStagedPrefix+suffix+ext)
		if _, err := os.Lstat(candidate); errors.Is(err, os.ErrNotExist) {
			return candidate, nil
		} else if err != nil {
			return "", fmt.Errorf("failed to inspect staged path candidate: %w", err)
		}
	}
	return "", errors.New("failed to allocate a unique staged edit destination")
}

// SaveVideoEdit runs a single cancellable local edit pipeline (render -> verify ->
// backup -> commit) under the per-file edit lease while protecting the immutable original.
// It never retries a different render mode automatically or uploads the output.
func (a *App) SaveVideoEdit(jobID string, req EditRequest) (EditResult, error) {
	release, err := a.acquireEdit(req.Path)
	if err != nil {
		return EditResult{}, err
	}
	defer release()

	src, err := editSaveInspectFn(a, req.Path)
	if err != nil {
		return EditResult{}, err
	}

	kept, err := validateEditRequest(src, req)
	if err != nil {
		return EditResult{}, err
	}

	wsDir, err := editWorkspace(src.Path)
	if err != nil {
		return EditResult{}, err
	}

	var scratchStagedPath string
	if scratchFolder := a.GetEditScratchFolder(); scratchFolder != "" && editCrossVolumeScratchFn(scratchFolder, src.Path) {
		scratchWs, err := editScratchWorkspace(scratchFolder, src.Path)
		if err != nil {
			return EditResult{}, err
		}
		if err := checkScratchFreeSpace(scratchWs, src); err != nil {
			return EditResult{}, err
		}
		scratchStagedPath, err = allocateStagedEditPath(scratchWs, src.Path)
		if err != nil {
			return EditResult{}, err
		}
		defer func() {
			_ = os.Remove(scratchStagedPath)
		}()
	}

	if err := checkEditFreeSpace(wsDir, src); err != nil {
		return EditResult{}, err
	}

	stagedPath, err := allocateStagedEditPath(wsDir, src.Path)
	if err != nil {
		return EditResult{}, err
	}

	renderTarget := stagedPath
	if scratchStagedPath != "" {
		renderTarget = scratchStagedPath
	}

	committed := false
	defer func() {
		if committed {
			return
		}
		if _, err := os.Lstat(filepath.Join(wsDir, editCommitJournalFile)); errors.Is(err, os.ErrNotExist) {
			_ = os.Remove(stagedPath)
		}
	}()

	var result EditResult
	err = a.runEditJob(jobID, src, "render", func(ctx context.Context, report func(int)) error {
		var renderErr error
		if req.Mode == "fast" {
			renderErr = editRenderFastFn(ctx, src, kept, renderTarget, report)
		} else {
			renderErr = editRenderPreciseFn(ctx, src, kept, renderTarget, report)
		}
		if renderErr != nil {
			return renderErr
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		if err := setEditJobStage(ctx, "verify", 0); err != nil {
			return err
		}
		verified, err := editVerifyEditFn(ctx, src, kept, renderTarget)
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		if scratchStagedPath != "" {
			if err := setEditJobStage(ctx, "transfer", 0); err != nil {
				return err
			}
			if err := editTransferStagedFn(ctx, scratchStagedPath, stagedPath, verified.Digest, verified.Size, func(pct int) {
				_ = setEditJobStage(ctx, "transfer", pct)
			}); err != nil {
				return err
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			_ = os.Remove(scratchStagedPath)
			verified.Path = stagedPath
		}

		if err := setEditJobStage(ctx, "backup", 0); err != nil {
			return err
		}
		original, err := editEnsureOriginalFn(ctx, src)
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		res, err := editCommitEditFn(a, ctx, src, verified, original)
		if err != nil {
			return err
		}
		result = res
		committed = true
		return nil
	})
	if err != nil {
		return EditResult{}, err
	}
	return result, nil
}
