package backend

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
)

var editRestoreProbeFn = probeEditSource

func requiredRestoreFreeSpace(srcSize, originalSize int64) (uint64, error) {
	if srcSize <= 0 || originalSize <= 0 {
		return 0, errors.New("source and original backup sizes must be positive")
	}
	uSrc := uint64(srcSize)
	uOrig := uint64(originalSize)
	if uSrc > math.MaxUint64-uOrig {
		return 0, errors.New("required disk space overflows uint64")
	}
	return uSrc + uOrig, nil
}

func checkRestoreFreeSpace(dir string, srcSize, originalSize int64) error {
	needed, err := requiredRestoreFreeSpace(srcSize, originalSize)
	if err != nil {
		return err
	}
	available, err := editFreeSpaceFn(dir)
	if err != nil {
		return fmt.Errorf("failed to check available disk space: %w", err)
	}
	if available < needed {
		return fmt.Errorf("insufficient disk space for video restore: need %d bytes, have %d bytes", needed, available)
	}
	return nil
}

func loadOwnedRestoreManifest(src EditSource) (string, editOriginalManifest, error) {
	wsDir, canonSource, err := editOriginalWorkspaceForLookup(src.Path)
	if err != nil {
		return "", editOriginalManifest{}, err
	}
	if wsDir == "" {
		return "", editOriginalManifest{}, fmt.Errorf("original backup not found for %q", filepath.Base(src.Path))
	}

	m, found, err := readEditOriginalManifest(wsDir)
	if err != nil {
		return "", editOriginalManifest{}, err
	}
	if !found {
		return "", editOriginalManifest{}, fmt.Errorf("original backup manifest not found for %q", filepath.Base(canonSource))
	}
	if err := validateManifestMetadata(m, wsDir, canonSource, src.Revision); err != nil {
		return "", editOriginalManifest{}, err
	}
	if m.PrimaryRevision != src.Revision {
		return "", editOriginalManifest{}, fmt.Errorf("original backup integrity error: primary revision mismatch for %q", filepath.Base(canonSource))
	}
	return wsDir, m, nil
}

func stageVerifiedOriginalCopy(ctx context.Context, manifest editOriginalManifest, stagedPath string) (int64, string, error) {
	stagedFile, err := os.OpenFile(stagedPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return 0, "", fmt.Errorf("failed to create staged restore file: %w", err)
	}

	copiedDigest, copiedSize, copyErr := copyFileChunkedWithHash(ctx, manifest.OriginalPath, stagedFile)
	closeErr := stagedFile.Close()
	if copyErr != nil {
		return 0, "", fmt.Errorf("failed to stage original recording: %w", copyErr)
	}
	if closeErr != nil {
		return 0, "", fmt.Errorf("failed to close staged restore file: %w", closeErr)
	}
	if copiedSize != manifest.OriginalSize || copiedDigest != manifest.OriginalDigest {
		return 0, "", fmt.Errorf("original backup integrity error: staged copy digest mismatch")
	}

	verifiedDigest, verifiedSize, err := streamFileDigest(ctx, stagedPath)
	if err != nil {
		return 0, "", fmt.Errorf("failed to verify staged restore copy: %w", err)
	}
	if verifiedSize != manifest.OriginalSize || verifiedDigest != manifest.OriginalDigest {
		return 0, "", fmt.Errorf("original backup integrity error: staged restore verification failed")
	}

	return verifiedSize, verifiedDigest, nil
}

// RestoreVideoOriginal restores the complete immutable pre-edit recording for path
// through the protected transaction flow while keeping the original backup valid.
// It returns a harmless no-op when the primary file bytes already match the backup.
func (a *App) RestoreVideoOriginal(jobID, path, revision string) (EditResult, error) {
	if strings.TrimSpace(revision) == "" {
		return EditResult{}, errors.New("source revision is required")
	}

	release, err := a.acquireEdit(path)
	if err != nil {
		return EditResult{}, err
	}
	defer release()

	src, err := editSaveInspectFn(a, path)
	if err != nil {
		return EditResult{}, err
	}
	if src.Revision != revision {
		return EditResult{}, errors.New("restore request revision is stale")
	}

	wsDir, manifest, err := loadOwnedRestoreManifest(src)
	if err != nil {
		return EditResult{}, err
	}

	if err := checkRestoreFreeSpace(wsDir, src.Size, manifest.OriginalSize); err != nil {
		return EditResult{}, err
	}

	var stagedPath string
	committed := false
	defer func() {
		if committed || stagedPath == "" {
			return
		}
		if _, err := os.Lstat(filepath.Join(wsDir, editCommitJournalFile)); errors.Is(err, os.ErrNotExist) {
			_ = os.Remove(stagedPath)
		}
	}()

	var result EditResult
	err = a.runEditJob(jobID, src, "restore", func(ctx context.Context, _ func(int)) error {
		if err := ctx.Err(); err != nil {
			return err
		}

		if _, err := verifyRegularContainedFile(manifest.OriginalPath, wsDir); err != nil {
			return fmt.Errorf("original backup integrity error: invalid original backup file: %w", err)
		}

		origDigest, origSize, err := streamFileDigest(ctx, manifest.OriginalPath)
		if err != nil {
			return err
		}
		if origSize != manifest.OriginalSize || origDigest != manifest.OriginalDigest {
			return fmt.Errorf("original backup integrity error: digest mismatch for %q", filepath.Base(src.Path))
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		srcDigest, srcSize, err := streamFileDigest(ctx, src.Path)
		if err != nil {
			return err
		}
		if srcSize == manifest.OriginalSize && srcDigest == manifest.OriginalDigest {
			result = EditResult{
				Path:        src.Path,
				Revision:    src.Revision,
				DurationMs:  src.DurationMs,
				Size:        src.Size,
				HasOriginal: true,
			}
			return nil
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		candidate, err := allocateStagedEditPath(wsDir, src.Path)
		if err != nil {
			return err
		}
		stagedPath = candidate

		stagedSize, stagedDigest, err := stageVerifiedOriginalCopy(ctx, manifest, stagedPath)
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		if err := setEditJobStage(ctx, "verify", 0); err != nil {
			return err
		}
		durationMs, _, err := editRestoreProbeFn(stagedPath)
		if err != nil {
			return fmt.Errorf("failed to probe staged original recording: %w", err)
		}
		if durationMs <= 0 {
			return errors.New("staged original recording has invalid duration")
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		verified := VerifiedEdit{
			Path:       stagedPath,
			DurationMs: durationMs,
			Size:       stagedSize,
			Digest:     stagedDigest,
		}
		res, err := editCommitEditFn(a, ctx, src, verified, manifest.toEditOriginal())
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
