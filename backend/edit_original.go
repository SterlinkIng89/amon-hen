package backend

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const (
	editOriginalManifestVersion = 1
	editOriginalManifestFile    = "original.manifest.json"
	editOriginalBackupPrefix    = "original-v1-"
	editOriginalCopyChunkSize   = 1024 * 1024
)

// EditOriginal describes the immutable full original recording preserved for an edit lineage.
type EditOriginal struct {
	Path            string `json:"path"`
	Digest          string `json:"digest"`
	SourcePath      string `json:"sourcePath"`
	PrimaryRevision string `json:"primaryRevision"`
	Size            int64  `json:"size"`
	RecordedNs      int64  `json:"recordedNs"`
}

type editOriginalManifest struct {
	Version          int    `json:"version"`
	SourcePath       string `json:"sourcePath"`
	OriginalPath     string `json:"originalPath"`
	OriginalDigest   string `json:"originalDigest"`
	OriginalSize     int64  `json:"originalSize"`
	OriginalRecorded int64  `json:"originalRecordedNs"`
	OriginalRevision string `json:"originalRevision"`
	PrimaryRevision  string `json:"primaryRevision"`
}

func (m editOriginalManifest) toEditOriginal() EditOriginal {
	return EditOriginal{
		Path:            m.OriginalPath,
		Digest:          m.OriginalDigest,
		SourcePath:      m.SourcePath,
		PrimaryRevision: m.PrimaryRevision,
		Size:            m.OriginalSize,
		RecordedNs:      m.OriginalRecorded,
	}
}

func sameEditPath(a, b string) bool {
	return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
}

func inspectRegularSource(path string) (string, os.FileInfo, error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return "", nil, fmt.Errorf("source path is required")
	}
	if isEditInternal(trimmed) {
		return "", nil, fmt.Errorf("refusing to use internal path %q as edit source", trimmed)
	}

	absInput := normalizePath(trimmed)
	linfo, err := os.Lstat(absInput)
	if err != nil {
		return "", nil, fmt.Errorf("failed to inspect source path: %w", err)
	}
	if linfo.Mode()&os.ModeSymlink != 0 {
		return "", nil, fmt.Errorf("source path %q must not be a symlink", absInput)
	}
	if !linfo.Mode().IsRegular() {
		return "", nil, fmt.Errorf("source path %q must be a regular file", absInput)
	}

	canonSource, err := canonicalizePath(absInput)
	if err != nil {
		return "", nil, fmt.Errorf("failed to canonicalize source path: %w", err)
	}
	if isEditInternal(canonSource) {
		return "", nil, fmt.Errorf("refusing to use internal path %q as edit source", canonSource)
	}
	return canonSource, linfo, nil
}

func verifyRegularContainedFile(path, expectedDir string) (os.FileInfo, error) {
	linfo, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if linfo.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("file %q must not be a symlink", path)
	}
	if !linfo.Mode().IsRegular() {
		return nil, fmt.Errorf("path %q must be a regular file", path)
	}

	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return nil, fmt.Errorf("failed to resolve file %q: %w", path, err)
	}
	cleanResolved := normalizePath(resolved)
	cleanPath := normalizePath(path)
	if !strings.EqualFold(cleanResolved, cleanPath) {
		return nil, fmt.Errorf("file %q redirects to %q", cleanPath, cleanResolved)
	}
	if !strings.EqualFold(filepath.Dir(cleanResolved), normalizePath(expectedDir)) {
		return nil, fmt.Errorf("file %q escaped expected directory %q", cleanResolved, expectedDir)
	}
	return linfo, nil
}

// editOriginalWorkspaceForLookup resolves an existing owned per-source workspace without creating one.
// Returns ("", "", nil) when no workspace exists yet for the source.
func editOriginalWorkspaceForLookup(srcPath string) (wsDir string, canonSource string, err error) {
	canonSource, _, err = inspectRegularSource(srcPath)
	if err != nil {
		return "", "", err
	}

	sourceDir := filepath.Dir(canonSource)
	sourceVolume := filepath.VolumeName(canonSource)
	reservedRoot := filepath.Join(sourceDir, reservedEditDirName)

	if _, err := os.Lstat(reservedRoot); os.IsNotExist(err) {
		return "", canonSource, nil
	} else if err != nil {
		return "", "", fmt.Errorf("failed to inspect edit workspace root: %w", err)
	}

	verifiedRoot, err := verifyRealDirOnVolume(reservedRoot, sourceDir, sourceVolume)
	if err != nil {
		return "", "", fmt.Errorf("original backup integrity error: %w", err)
	}
	if err := readAndVerifyOwnerMarker(filepath.Join(verifiedRoot, editOwnerMarkerFile), "root", ""); err != nil {
		return "", "", fmt.Errorf("original backup integrity error: unowned workspace root: %w", err)
	}

	key := editSourceKey(canonSource)
	candidate := filepath.Join(verifiedRoot, key)
	if _, err := os.Lstat(candidate); os.IsNotExist(err) {
		return "", canonSource, nil
	} else if err != nil {
		return "", "", fmt.Errorf("failed to inspect source edit workspace: %w", err)
	}

	verifiedWs, err := verifyRealDirOnVolume(candidate, verifiedRoot, sourceVolume)
	if err != nil {
		return "", "", fmt.Errorf("original backup integrity error: %w", err)
	}
	if err := readAndVerifyOwnerMarker(filepath.Join(verifiedWs, editOwnerMarkerFile), "source", key); err != nil {
		return "", "", fmt.Errorf("original backup integrity error: unowned source workspace: %w", err)
	}

	return verifiedWs, canonSource, nil
}

func readEditOriginalManifest(wsDir string) (editOriginalManifest, bool, error) {
	manifestPath := filepath.Join(wsDir, editOriginalManifestFile)
	if _, err := os.Lstat(manifestPath); os.IsNotExist(err) {
		return editOriginalManifest{}, false, nil
	} else if err != nil {
		return editOriginalManifest{}, false, fmt.Errorf("original backup integrity error: cannot inspect manifest: %w", err)
	}

	if _, err := verifyRegularContainedFile(manifestPath, wsDir); err != nil {
		return editOriginalManifest{}, false, fmt.Errorf("original backup integrity error: invalid manifest file: %w", err)
	}

	raw, err := os.ReadFile(manifestPath)
	if err != nil {
		return editOriginalManifest{}, false, fmt.Errorf("original backup integrity error: cannot read manifest: %w", err)
	}

	var m editOriginalManifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return editOriginalManifest{}, false, fmt.Errorf("original backup integrity error: corrupted manifest JSON: %w", err)
	}
	if m.Version != editOriginalManifestVersion {
		return editOriginalManifest{}, false, fmt.Errorf("original backup integrity error: unsupported manifest version %d", m.Version)
	}
	if strings.TrimSpace(m.SourcePath) == "" ||
		strings.TrimSpace(m.OriginalPath) == "" ||
		strings.TrimSpace(m.OriginalDigest) == "" ||
		strings.TrimSpace(m.OriginalRevision) == "" ||
		strings.TrimSpace(m.PrimaryRevision) == "" ||
		m.OriginalSize <= 0 ||
		m.OriginalRecorded <= 0 {
		return editOriginalManifest{}, false, fmt.Errorf("original backup integrity error: incomplete manifest fields")
	}
	if !strings.EqualFold(filepath.Dir(normalizePath(m.OriginalPath)), normalizePath(wsDir)) {
		return editOriginalManifest{}, false, fmt.Errorf("original backup integrity error: backup path escaped source workspace")
	}

	return m, true, nil
}

func validateManifestMetadata(m editOriginalManifest, wsDir, canonSource, currentRevision string) error {
	if !sameEditPath(m.SourcePath, canonSource) {
		return fmt.Errorf("original backup integrity error: manifest belongs to a different source path")
	}
	if currentRevision != m.PrimaryRevision && currentRevision != m.OriginalRevision {
		return fmt.Errorf("original backup integrity error: current file does not match the recorded original lineage for %q", filepath.Base(canonSource))
	}

	binfo, err := verifyRegularContainedFile(m.OriginalPath, wsDir)
	if err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("original backup integrity error: original backup file is missing")
		}
		return fmt.Errorf("original backup integrity error: invalid original backup file: %w", err)
	}
	if binfo.Size() != m.OriginalSize {
		return fmt.Errorf("original backup integrity error: backup size mismatch (got %d bytes, expected %d bytes)", binfo.Size(), m.OriginalSize)
	}
	return nil
}

func streamFileDigest(ctx context.Context, path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, fmt.Errorf("failed to open file for verification: %w", err)
	}
	defer f.Close()

	hasher := sha256.New()
	buf := make([]byte, editOriginalCopyChunkSize)
	var total int64

	for {
		if err := ctx.Err(); err != nil {
			return "", 0, err
		}
		n, readErr := f.Read(buf)
		if n > 0 {
			if _, err := hasher.Write(buf[:n]); err != nil {
				return "", 0, err
			}
			total += int64(n)
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return "", 0, fmt.Errorf("failed to read file for verification: %w", readErr)
		}
	}

	return hex.EncodeToString(hasher.Sum(nil)), total, nil
}

func copyFileChunkedWithHash(ctx context.Context, srcPath string, dstFile *os.File) (string, int64, error) {
	srcFile, err := os.Open(srcPath)
	if err != nil {
		return "", 0, fmt.Errorf("failed to open source file: %w", err)
	}
	defer srcFile.Close()

	hasher := sha256.New()
	buf := make([]byte, editOriginalCopyChunkSize)
	var total int64

	for {
		if err := ctx.Err(); err != nil {
			return "", 0, err
		}
		n, readErr := srcFile.Read(buf)
		if n > 0 {
			written, writeErr := dstFile.Write(buf[:n])
			if writeErr != nil {
				return "", 0, fmt.Errorf("failed to write original backup chunk: %w", writeErr)
			}
			if written != n {
				return "", 0, io.ErrShortWrite
			}
			if _, err := hasher.Write(buf[:n]); err != nil {
				return "", 0, err
			}
			total += int64(written)
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return "", 0, fmt.Errorf("failed to read source file: %w", readErr)
		}
	}

	if err := dstFile.Sync(); err != nil {
		return "", 0, fmt.Errorf("failed to flush original backup file: %w", err)
	}

	return hex.EncodeToString(hasher.Sum(nil)), total, nil
}

func randomHexSuffix(numBytes int) (string, error) {
	b := make([]byte, numBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func writeSyncedFile(f *os.File, data []byte) error {
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

func writeManifestExclusive(manifestPath string, m editOriginalManifest) error {
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return fmt.Errorf("failed to encode original manifest: %w", err)
	}

	f, err := os.OpenFile(manifestPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("failed to create original manifest: %w", err)
	}
	if err := writeSyncedFile(f, data); err != nil {
		_ = os.Remove(manifestPath)
		return fmt.Errorf("failed to write original manifest: %w", err)
	}
	return nil
}

func writeManifestAtomic(manifestPath string, m editOriginalManifest) error {
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return fmt.Errorf("failed to encode original manifest: %w", err)
	}

	tmpFile, err := os.CreateTemp(filepath.Dir(manifestPath), "original.manifest.*.tmp")
	if err != nil {
		return fmt.Errorf("failed to create temp manifest: %w", err)
	}
	tmpPath := tmpFile.Name()

	if err := writeSyncedFile(tmpFile, data); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("failed to write temp manifest: %w", err)
	}
	if err := os.Rename(tmpPath, manifestPath); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("failed to publish updated manifest: %w", err)
	}
	return nil
}

// lookupEditOriginal cheaply checks for a valid matching original backup manifest and metadata
// without hashing the backup file or creating workspace directories.
func lookupEditOriginal(src EditSource) (EditOriginal, bool, error) {
	if strings.TrimSpace(src.Revision) == "" {
		return EditOriginal{}, false, fmt.Errorf("source revision is required")
	}

	wsDir, canonSource, err := editOriginalWorkspaceForLookup(src.Path)
	if err != nil {
		return EditOriginal{}, false, err
	}
	if wsDir == "" {
		return EditOriginal{}, false, nil
	}

	m, found, err := readEditOriginalManifest(wsDir)
	if err != nil || !found {
		return EditOriginal{}, false, err
	}

	if err := validateManifestMetadata(m, wsDir, canonSource, src.Revision); err != nil {
		return EditOriginal{}, false, err
	}

	return m.toEditOriginal(), true, nil
}

// ensureEditOriginal preserves one immutable byte-identical original recording on the first edit
// and verifies its full streaming SHA-256 digest on subsequent edits before reuse.
func ensureEditOriginal(ctx context.Context, src EditSource) (EditOriginal, error) {
	if err := ctx.Err(); err != nil {
		return EditOriginal{}, err
	}
	if strings.TrimSpace(src.Revision) == "" {
		return EditOriginal{}, fmt.Errorf("source revision is required")
	}

	canonSource, srcBefore, err := inspectRegularSource(src.Path)
	if err != nil {
		return EditOriginal{}, err
	}
	actualRev := editSourceRevision(canonSource, srcBefore.Size(), srcBefore.ModTime().UnixNano())
	if actualRev != src.Revision {
		return EditOriginal{}, fmt.Errorf("source revision is stale for %q", filepath.Base(canonSource))
	}

	wsDir, err := editWorkspace(canonSource)
	if err != nil {
		return EditOriginal{}, err
	}

	existing, found, err := readEditOriginalManifest(wsDir)
	if err != nil {
		return EditOriginal{}, err
	}
	if found {
		if err := validateManifestMetadata(existing, wsDir, canonSource, src.Revision); err != nil {
			return EditOriginal{}, err
		}
		digest, size, err := streamFileDigest(ctx, existing.OriginalPath)
		if err != nil {
			return EditOriginal{}, err
		}
		if size != existing.OriginalSize || digest != existing.OriginalDigest {
			return EditOriginal{}, fmt.Errorf("original backup integrity error: digest mismatch for %q", filepath.Base(canonSource))
		}
		return existing.toEditOriginal(), nil
	}

	if err := ctx.Err(); err != nil {
		return EditOriginal{}, err
	}

	tmpFile, err := os.CreateTemp(wsDir, editOriginalBackupPrefix+"*.tmp")
	if err != nil {
		return EditOriginal{}, fmt.Errorf("failed to create temporary original backup: %w", err)
	}
	tmpPath := tmpFile.Name()
	tmpRemoved := false
	cleanupTmp := func() {
		if !tmpRemoved {
			_ = tmpFile.Close()
			_ = os.Remove(tmpPath)
			tmpRemoved = true
		}
	}
	defer cleanupTmp()

	copiedDigest, copiedSize, err := copyFileChunkedWithHash(ctx, canonSource, tmpFile)
	if err != nil {
		return EditOriginal{}, err
	}
	if err := tmpFile.Close(); err != nil {
		return EditOriginal{}, fmt.Errorf("failed to close temporary original backup: %w", err)
	}

	srcAfter, err := os.Stat(canonSource)
	if err != nil {
		return EditOriginal{}, fmt.Errorf("failed to re-stat source after backup: %w", err)
	}
	if !srcAfter.Mode().IsRegular() ||
		srcAfter.Size() != srcBefore.Size() ||
		srcAfter.ModTime().UnixNano() != srcBefore.ModTime().UnixNano() {
		return EditOriginal{}, fmt.Errorf("source file changed during original backup")
	}
	if copiedSize != srcBefore.Size() {
		return EditOriginal{}, fmt.Errorf("original backup integrity error: copied size %d does not match source size %d", copiedSize, srcBefore.Size())
	}

	verifiedDigest, verifiedSize, err := streamFileDigest(ctx, tmpPath)
	if err != nil {
		return EditOriginal{}, err
	}
	if verifiedSize != copiedSize || verifiedDigest != copiedDigest {
		return EditOriginal{}, fmt.Errorf("original backup integrity error: written backup digest verification failed")
	}

	suffix, err := randomHexSuffix(6)
	if err != nil {
		return EditOriginal{}, fmt.Errorf("failed to generate backup identifier: %w", err)
	}
	ext := filepath.Ext(canonSource)
	finalName := fmt.Sprintf("%s%s-%s%s", editOriginalBackupPrefix, verifiedDigest[:12], suffix, ext)
	finalPath := filepath.Join(wsDir, finalName)

	if _, err := os.Lstat(finalPath); !errors.Is(err, os.ErrNotExist) {
		return EditOriginal{}, fmt.Errorf("refusing to overwrite existing backup path %q", finalPath)
	}

	if err := os.Rename(tmpPath, finalPath); err != nil {
		return EditOriginal{}, fmt.Errorf("failed to publish original backup: %w", err)
	}
	tmpRemoved = true

	manifest := editOriginalManifest{
		Version:          editOriginalManifestVersion,
		SourcePath:       canonSource,
		OriginalPath:     finalPath,
		OriginalDigest:   verifiedDigest,
		OriginalSize:     verifiedSize,
		OriginalRecorded: srcBefore.ModTime().UnixNano(),
		OriginalRevision: src.Revision,
		PrimaryRevision:  src.Revision,
	}

	manifestPath := filepath.Join(wsDir, editOriginalManifestFile)
	if err := writeManifestExclusive(manifestPath, manifest); err != nil {
		_ = os.Remove(finalPath)
		return EditOriginal{}, err
	}

	return manifest.toEditOriginal(), nil
}

// updateEditOriginalPrimaryRevision updates only the tracked primary revision in an existing manifest
// without altering the immutable original backup identity.
func updateEditOriginalPrimaryRevision(srcPath, expectedPrimaryRevision, newPrimaryRevision string) error {
	if strings.TrimSpace(newPrimaryRevision) == "" {
		return fmt.Errorf("new primary revision is required")
	}

	wsDir, canonSource, err := editOriginalWorkspaceForLookup(srcPath)
	if err != nil {
		return err
	}
	if wsDir == "" {
		return fmt.Errorf("original backup manifest not found for %q", filepath.Base(srcPath))
	}

	m, found, err := readEditOriginalManifest(wsDir)
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("original backup manifest not found for %q", filepath.Base(canonSource))
	}
	if !sameEditPath(m.SourcePath, canonSource) {
		return fmt.Errorf("original backup integrity error: manifest belongs to a different source path")
	}
	if m.PrimaryRevision != expectedPrimaryRevision {
		return fmt.Errorf("original backup integrity error: primary revision mismatch")
	}

	m.PrimaryRevision = newPrimaryRevision
	return writeManifestAtomic(filepath.Join(wsDir, editOriginalManifestFile), m)
}
