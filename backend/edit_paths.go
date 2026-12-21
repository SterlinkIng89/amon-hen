package backend

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

const (
	editOwnerMarkerFile = ".amon-hen-owner.json"
	editOwnerID         = "amon-hen-video-editor"
	editOwnerVersion    = 1
)

type editOwnerMarker struct {
	Owner     string `json:"owner"`
	Version   int    `json:"version"`
	Scope     string `json:"scope"`
	SourceKey string `json:"sourceKey,omitempty"`
	CreatedAt int64  `json:"createdAt"`
}

func hasReservedEditComponent(path string) bool {
	cleaned := filepath.Clean(path)
	normalized := strings.ReplaceAll(cleaned, "\\", "/")
	for _, part := range strings.Split(normalized, "/") {
		if strings.EqualFold(part, reservedEditDirName) {
			return true
		}
	}
	return false
}

// isEditInternal reports whether path is the reserved edit workspace directory
// or any descendant inside it, matching exact path components case-insensitively
// (and resolving symlinks when the path exists on disk).
func isEditInternal(path string) bool {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return false
	}
	if hasReservedEditComponent(trimmed) {
		return true
	}
	if resolved, err := filepath.EvalSymlinks(normalizePath(trimmed)); err == nil {
		return hasReservedEditComponent(resolved)
	}
	return false
}

func editSourceKey(canonSource string) string {
	keyInput := filepath.Clean(canonSource)
	if runtime.GOOS == "windows" {
		keyInput = strings.ToLower(keyInput)
	}
	sum := sha256.Sum256([]byte(keyInput))
	return fmt.Sprintf("%x", sum)[:32]
}

func verifyRealDirOnVolume(dir, expectedParent, expectedVolume string) (string, error) {
	linfo, err := os.Lstat(dir)
	if err != nil {
		return "", err
	}
	if linfo.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("edit directory %q must not be a symlink", dir)
	}
	if !linfo.IsDir() {
		return "", fmt.Errorf("edit path %q is not a directory", dir)
	}

	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", fmt.Errorf("failed to resolve edit directory %q: %w", dir, err)
	}
	cleanResolved := normalizePath(resolved)
	cleanDir := normalizePath(dir)

	if !strings.EqualFold(cleanResolved, cleanDir) {
		return "", fmt.Errorf("edit directory %q redirects to %q", cleanDir, cleanResolved)
	}
	if !strings.EqualFold(filepath.Dir(cleanResolved), normalizePath(expectedParent)) {
		return "", fmt.Errorf("edit directory %q escaped expected parent %q", cleanResolved, expectedParent)
	}
	if !strings.EqualFold(filepath.VolumeName(cleanResolved), expectedVolume) {
		return "", fmt.Errorf("edit directory %q is not on source volume %q", cleanResolved, expectedVolume)
	}

	return cleanResolved, nil
}

func writeOwnerMarkerExclusive(markerPath string, marker editOwnerMarker) error {
	data, err := json.MarshalIndent(marker, "", "  ")
	if err != nil {
		return fmt.Errorf("failed to encode edit ownership marker: %w", err)
	}

	f, err := os.OpenFile(markerPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("failed to create edit ownership marker %q: %w", markerPath, err)
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(markerPath)
		return fmt.Errorf("failed to write edit ownership marker %q: %w", markerPath, err)
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(markerPath)
		return fmt.Errorf("failed to sync edit ownership marker %q: %w", markerPath, err)
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(markerPath)
		return fmt.Errorf("failed to close edit ownership marker %q: %w", markerPath, err)
	}
	return nil
}

func readAndVerifyOwnerMarker(markerPath, expectedScope, expectedSourceKey string) error {
	linfo, err := os.Lstat(markerPath)
	if err != nil {
		return fmt.Errorf("missing or unreadable ownership marker %q: %w", markerPath, err)
	}
	if linfo.Mode()&os.ModeSymlink != 0 || !linfo.Mode().IsRegular() {
		return fmt.Errorf("ownership marker %q must be a regular file", markerPath)
	}

	raw, err := os.ReadFile(markerPath)
	if err != nil {
		return fmt.Errorf("failed to read ownership marker %q: %w", markerPath, err)
	}

	var marker editOwnerMarker
	if err := json.Unmarshal(raw, &marker); err != nil {
		return fmt.Errorf("invalid ownership marker %q: %w", markerPath, err)
	}
	if marker.Owner != editOwnerID || marker.Version != editOwnerVersion || marker.Scope != expectedScope {
		return fmt.Errorf("ownership marker %q does not belong to this workspace", markerPath)
	}
	if expectedSourceKey != "" && marker.SourceKey != expectedSourceKey {
		return fmt.Errorf("ownership marker %q belongs to a different source", markerPath)
	}
	return nil
}

func ensureOwnedDir(dir, expectedParent, expectedVolume, scope, sourceKey string) (string, error) {
	created := false
	if _, err := os.Lstat(dir); os.IsNotExist(err) {
		if err := os.Mkdir(dir, 0o755); err != nil {
			return "", fmt.Errorf("failed to create edit directory %q: %w", dir, err)
		}
		created = true
	} else if err != nil {
		return "", fmt.Errorf("failed to inspect edit directory %q: %w", dir, err)
	}

	verifiedDir, err := verifyRealDirOnVolume(dir, expectedParent, expectedVolume)
	if err != nil {
		return "", err
	}

	markerPath := filepath.Join(verifiedDir, editOwnerMarkerFile)
	if created {
		marker := editOwnerMarker{
			Owner:     editOwnerID,
			Version:   editOwnerVersion,
			Scope:     scope,
			SourceKey: sourceKey,
			CreatedAt: time.Now().Unix(),
		}
		if err := writeOwnerMarkerExclusive(markerPath, marker); err != nil {
			_ = os.Remove(verifiedDir)
			return "", err
		}
		return verifiedDir, nil
	}

	if err := readAndVerifyOwnerMarker(markerPath, scope, sourceKey); err != nil {
		return "", fmt.Errorf("refusing to use unowned or mismatched edit directory %q: %w", verifiedDir, err)
	}
	return verifiedDir, nil
}

// editWorkspace returns (and safely initializes if absent) the per-source isolated
// directory inside a sibling .amon-hen-edits folder on the source volume.
// It refuses to use internal, symlinked, redirected, or unowned locations.
func editWorkspace(path string) (string, error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return "", fmt.Errorf("source path is required")
	}
	if isEditInternal(trimmed) {
		return "", fmt.Errorf("refusing to create edit workspace for internal path %q", trimmed)
	}

	absInput := normalizePath(trimmed)
	linfo, err := os.Lstat(absInput)
	if err != nil {
		return "", fmt.Errorf("failed to inspect source path: %w", err)
	}
	if linfo.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("source path %q must not be a symlink", absInput)
	}
	if !linfo.Mode().IsRegular() {
		return "", fmt.Errorf("source path %q must be a regular file", absInput)
	}

	canonSource, err := canonicalizePath(absInput)
	if err != nil {
		return "", fmt.Errorf("failed to canonicalize source path: %w", err)
	}
	if isEditInternal(canonSource) {
		return "", fmt.Errorf("refusing to create edit workspace for internal path %q", canonSource)
	}

	sourceDir := filepath.Dir(canonSource)
	sourceVolume := filepath.VolumeName(canonSource)
	reservedRoot := filepath.Join(sourceDir, reservedEditDirName)

	verifiedRoot, err := ensureOwnedDir(reservedRoot, sourceDir, sourceVolume, "root", "")
	if err != nil {
		return "", err
	}

	key := editSourceKey(canonSource)
	workspaceDir := filepath.Join(verifiedRoot, key)
	return ensureOwnedDir(workspaceDir, verifiedRoot, sourceVolume, "source", key)
}
