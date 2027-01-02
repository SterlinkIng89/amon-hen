package backend

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const reservedEditScratchDirName = ".amon-hen-edit-scratch"

// isCrossVolumeScratch reports whether scratchRoot is non-empty and resides
// on a different volume than canonSource (case-insensitive on Windows).
func isCrossVolumeScratch(scratchRoot, canonSource string) bool {
	trimmedRoot := strings.TrimSpace(scratchRoot)
	trimmedSource := strings.TrimSpace(canonSource)
	if trimmedRoot == "" || trimmedSource == "" {
		return false
	}
	scratchVolume := filepath.VolumeName(normalizePath(trimmedRoot))
	sourceVolume := filepath.VolumeName(normalizePath(trimmedSource))
	return !strings.EqualFold(scratchVolume, sourceVolume)
}

// editScratchWorkspace initializes and verifies an owned per-source scratch
// directory under <scratchRoot>/.amon-hen-edit-scratch/<sourceKey>.
func editScratchWorkspace(scratchRoot, canonSource string) (string, error) {
	trimmedRoot := strings.TrimSpace(scratchRoot)
	if trimmedRoot == "" {
		return "", fmt.Errorf("scratch root is required")
	}
	trimmedSource := strings.TrimSpace(canonSource)
	if trimmedSource == "" {
		return "", fmt.Errorf("source path is required")
	}
	if isEditInternal(trimmedRoot) {
		return "", fmt.Errorf("refusing to use internal edit path %q as scratch root", trimmedRoot)
	}
	if isEditInternal(trimmedSource) {
		return "", fmt.Errorf("refusing to create scratch workspace for internal path %q", trimmedSource)
	}

	verifiedRoot, err := verifyRealNonRedirectedDir(normalizePath(trimmedRoot))
	if err != nil {
		return "", fmt.Errorf("invalid scratch root %q: %w", trimmedRoot, err)
	}

	scratchVolume := filepath.VolumeName(verifiedRoot)
	reservedRoot := filepath.Join(verifiedRoot, reservedEditScratchDirName)
	verifiedReserved, err := ensureOwnedDir(reservedRoot, verifiedRoot, scratchVolume, "scratch-root", "")
	if err != nil {
		return "", err
	}

	key := editSourceKey(trimmedSource)
	workspaceDir := filepath.Join(verifiedReserved, key)
	return ensureOwnedDir(workspaceDir, verifiedReserved, scratchVolume, "scratch-source", key)
}

// checkScratchFreeSpace verifies that scratchDir has at least src.Size bytes available.
func checkScratchFreeSpace(scratchDir string, src EditSource) error {
	if src.Size < 0 {
		return fmt.Errorf("invalid source size %d", src.Size)
	}
	available, err := editFreeSpaceFn(scratchDir)
	if err != nil {
		return fmt.Errorf("failed to check available scratch disk space: %w", err)
	}
	needed := uint64(src.Size)
	if available < needed {
		return fmt.Errorf("insufficient scratch disk space for video edit: need %d bytes, have %d bytes", needed, available)
	}
	return nil
}

// transferStagedFileWithProgress copies srcPath to dstPath in 1 MiB chunks, computes
// SHA-256 on the fly, invokes report(percent) with monotonic 0-100 progress, fsyncs
// dstPath, and verifies size and digest match expectedSize and expectedDigest.
// On error or cancellation, dstPath is removed before returning.
func transferStagedFileWithProgress(
	ctx context.Context,
	srcPath string,
	dstPath string,
	expectedDigest string,
	expectedSize int64,
	report func(int),
) error {
	if expectedSize < 0 {
		return fmt.Errorf("invalid expected size %d", expectedSize)
	}
	if strings.TrimSpace(expectedDigest) == "" {
		return fmt.Errorf("expected digest is required")
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	srcFile, err := os.Open(srcPath)
	if err != nil {
		return fmt.Errorf("failed to open staged source file: %w", err)
	}
	defer srcFile.Close()

	dstFile, err := os.OpenFile(dstPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return fmt.Errorf("failed to create transfer destination file: %w", err)
	}

	succeeded := false
	defer func() {
		if dstFile != nil {
			_ = dstFile.Close()
		}
		if !succeeded {
			_ = os.Remove(dstPath)
		}
	}()

	lastPct := -1
	emit := func(pct int) {
		if report == nil {
			return
		}
		if pct < 0 {
			pct = 0
		}
		if pct > 100 {
			pct = 100
		}
		if pct > lastPct {
			lastPct = pct
			report(pct)
		}
	}

	emit(0)

	hasher := sha256.New()
	buf := make([]byte, editOriginalCopyChunkSize)
	var total int64

	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		n, readErr := srcFile.Read(buf)
		if n > 0 {
			written, writeErr := dstFile.Write(buf[:n])
			if writeErr != nil {
				return fmt.Errorf("failed to write staged transfer chunk: %w", writeErr)
			}
			if written != n {
				return io.ErrShortWrite
			}
			if _, err := hasher.Write(buf[:n]); err != nil {
				return err
			}
			total += int64(written)
			if expectedSize > 0 {
				pct := int((total * 100) / expectedSize)
				if pct >= 100 {
					pct = 99
				}
				emit(pct)
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return fmt.Errorf("failed to read staged source file: %w", readErr)
		}
	}

	if err := ctx.Err(); err != nil {
		return err
	}
	if err := dstFile.Sync(); err != nil {
		return fmt.Errorf("failed to sync staged transfer file: %w", err)
	}
	if err := dstFile.Close(); err != nil {
		dstFile = nil
		return fmt.Errorf("failed to close staged transfer file: %w", err)
	}
	dstFile = nil

	if total != expectedSize {
		return fmt.Errorf("staged transfer size mismatch: expected %d bytes, got %d bytes", expectedSize, total)
	}
	actualDigest := hex.EncodeToString(hasher.Sum(nil))
	if !strings.EqualFold(actualDigest, expectedDigest) {
		return fmt.Errorf("staged transfer digest mismatch: expected %s, got %s", expectedDigest, actualDigest)
	}

	succeeded = true
	emit(100)
	return nil
}
