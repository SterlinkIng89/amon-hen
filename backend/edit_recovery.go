package backend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func isKnownEditJournalPhase(phase string) bool {
	switch phase {
	case editJournalPhasePrepared,
		editJournalPhaseReplacing,
		editJournalPhaseReplaced,
		editJournalPhaseRefreshed,
		editJournalPhaseManifestUpdated,
		editJournalPhaseCompleted,
		editJournalPhaseRollingBack,
		editJournalPhaseRolledBack,
		editJournalPhaseRollbackIncomplete:
		return true
	default:
		return false
	}
}

func (a *App) recordEditRecoveryError(path string, err error) {
	if err == nil {
		return
	}
	_, key, keyErr := editGuardKey(path)
	if keyErr != nil {
		return
	}
	a.editRecoveryMu.Lock()
	if a.editRecoveryErrors == nil {
		a.editRecoveryErrors = make(map[string]string)
	}
	a.editRecoveryErrors[key] = err.Error()
	a.editRecoveryMu.Unlock()
}

func (a *App) clearEditRecoveryError(path string) {
	_, key, keyErr := editGuardKey(path)
	if keyErr != nil {
		return
	}
	a.editRecoveryMu.Lock()
	delete(a.editRecoveryErrors, key)
	a.editRecoveryMu.Unlock()
}

func (a *App) editRecoveryError(path string) error {
	canonPath, key, keyErr := editGuardKey(path)
	if keyErr != nil {
		return nil
	}
	a.editRecoveryMu.RLock()
	msg, ok := a.editRecoveryErrors[key]
	a.editRecoveryMu.RUnlock()
	if !ok {
		return nil
	}
	return fmt.Errorf("unresolved edit recovery error for %s: %s", filepath.Base(canonPath), msg)
}

func verifyRealNonRedirectedDir(dir string) (string, error) {
	linfo, err := os.Lstat(dir)
	if err != nil {
		return "", err
	}
	if linfo.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("directory %q must not be a symlink", dir)
	}
	if !linfo.IsDir() {
		return "", fmt.Errorf("path %q is not a directory", dir)
	}
	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}
	cleanResolved := normalizePath(resolved)
	cleanDir := normalizePath(dir)
	if !strings.EqualFold(cleanResolved, cleanDir) {
		return "", fmt.Errorf("directory %q redirects to %q", cleanDir, cleanResolved)
	}
	return cleanResolved, nil
}

// recoverVideoEdits scans configured library roots (honoring nested directories
// without following symlinks or redirected paths) for owned edit commit journals
// and recovers each one independently so unaffected recordings remain usable.
func (a *App) recoverVideoEdits() error {
	a.configMu.RLock()
	roots := make([]string, len(a.config.Folders))
	copy(roots, a.config.Folders)
	a.configMu.RUnlock()

	visited := make(map[string]struct{})
	var errs []string

	for _, root := range roots {
		trimmed := strings.TrimSpace(root)
		if trimmed == "" {
			continue
		}
		linfo, err := os.Lstat(trimmed)
		if err != nil || linfo.Mode()&os.ModeSymlink != 0 || !linfo.IsDir() {
			continue
		}
		verifiedRoot, err := canonicalizePath(trimmed)
		if err != nil {
			continue
		}
		if err := a.walkRootForEditJournals(verifiedRoot, visited, &errs); err != nil {
			errs = append(errs, err.Error())
		}
	}

	if len(errs) > 0 {
		return fmt.Errorf("video edit recovery reported %d issue(s): %s", len(errs), strings.Join(errs, "; "))
	}
	return nil
}

func (a *App) walkRootForEditJournals(dir string, visited map[string]struct{}, errs *[]string) error {
	_, key, keyErr := editGuardKey(dir)
	if keyErr != nil {
		return nil
	}
	if _, seen := visited[key]; seen {
		return nil
	}
	visited[key] = struct{}{}

	entries, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("failed to scan directory %q: %w", dir, err)
	}

	volume := filepath.VolumeName(dir)
	for _, entry := range entries {
		if !entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			continue
		}
		childPath := filepath.Join(dir, entry.Name())
		if strings.EqualFold(entry.Name(), reservedEditDirName) {
			a.recoverReservedEditDir(childPath, dir, volume, errs)
			continue
		}
		verifiedChild, childErr := verifyRealNonRedirectedDir(childPath)
		if childErr != nil {
			continue
		}
		if err := a.walkRootForEditJournals(verifiedChild, visited, errs); err != nil {
			*errs = append(*errs, err.Error())
		}
	}
	return nil
}

func (a *App) recoverReservedEditDir(reservedDir, expectedParent, expectedVolume string, errs *[]string) {
	verifiedRoot, err := verifyRealDirOnVolume(reservedDir, expectedParent, expectedVolume)
	if err != nil {
		return
	}
	if err := readAndVerifyOwnerMarker(filepath.Join(verifiedRoot, editOwnerMarkerFile), "root", ""); err != nil {
		return
	}

	wsEntries, err := os.ReadDir(verifiedRoot)
	if err != nil {
		*errs = append(*errs, fmt.Sprintf("failed to read owned edit root %q: %v", verifiedRoot, err))
		return
	}

	for _, wsEntry := range wsEntries {
		if !wsEntry.IsDir() || wsEntry.Type()&os.ModeSymlink != 0 {
			continue
		}
		wsCandidate := filepath.Join(verifiedRoot, wsEntry.Name())
		verifiedWs, wsErr := verifyRealDirOnVolume(wsCandidate, verifiedRoot, expectedVolume)
		if wsErr != nil {
			continue
		}
		if err := readAndVerifyOwnerMarker(filepath.Join(verifiedWs, editOwnerMarkerFile), "source", wsEntry.Name()); err != nil {
			continue
		}

		journalPath := filepath.Join(verifiedWs, editCommitJournalFile)
		if _, statErr := os.Lstat(journalPath); errors.Is(statErr, os.ErrNotExist) {
			continue
		} else if statErr != nil {
			*errs = append(*errs, fmt.Sprintf("failed to inspect journal %q: %v", journalPath, statErr))
			continue
		}

		if recErr := a.recoverEditJournal(journalPath); recErr != nil {
			*errs = append(*errs, recErr.Error())
		}
	}
}

func validateOwnedJournalLocation(journalPath string) (cleanJournal, wsDir, sourceDir string, err error) {
	if strings.TrimSpace(journalPath) == "" {
		return "", "", "", errors.New("journal path is required")
	}
	cleanJournal = normalizePath(journalPath)
	if !strings.EqualFold(filepath.Base(cleanJournal), editCommitJournalFile) {
		return "", "", "", fmt.Errorf("unexpected journal filename %q", filepath.Base(cleanJournal))
	}

	wsDir = filepath.Dir(cleanJournal)
	reservedRoot := filepath.Dir(wsDir)
	if !strings.EqualFold(filepath.Base(reservedRoot), reservedEditDirName) {
		return "", "", "", fmt.Errorf("journal %q is not inside %s", cleanJournal, reservedEditDirName)
	}
	sourceDir = filepath.Dir(reservedRoot)
	verifiedSourceDir, err := verifyRealNonRedirectedDir(sourceDir)
	if err != nil {
		return "", "", "", fmt.Errorf("invalid journal source directory %q: %w", sourceDir, err)
	}
	volume := filepath.VolumeName(verifiedSourceDir)

	verifiedRoot, err := verifyRealDirOnVolume(reservedRoot, verifiedSourceDir, volume)
	if err != nil {
		return "", "", "", fmt.Errorf("invalid owned edit root for journal: %w", err)
	}
	if err := readAndVerifyOwnerMarker(filepath.Join(verifiedRoot, editOwnerMarkerFile), "root", ""); err != nil {
		return "", "", "", fmt.Errorf("unowned edit root for journal: %w", err)
	}

	verifiedWs, err := verifyRealDirOnVolume(wsDir, verifiedRoot, volume)
	if err != nil {
		return "", "", "", fmt.Errorf("invalid owned workspace for journal: %w", err)
	}
	if err := readAndVerifyOwnerMarker(filepath.Join(verifiedWs, editOwnerMarkerFile), "source", filepath.Base(verifiedWs)); err != nil {
		return "", "", "", fmt.Errorf("unowned workspace for journal: %w", err)
	}

	if _, err := verifyRegularContainedFile(cleanJournal, verifiedWs); err != nil {
		return "", "", "", fmt.Errorf("invalid journal file %q: %w", cleanJournal, err)
	}

	return cleanJournal, verifiedWs, verifiedSourceDir, nil
}

func validateWorkspaceArtifactPath(path, wsDir, canonSource, originalPath string) (bool, error) {
	if strings.TrimSpace(path) == "" {
		return false, nil
	}
	cleanPath := normalizePath(path)
	if sameEditPath(cleanPath, canonSource) || sameEditPath(cleanPath, originalPath) {
		return false, fmt.Errorf("artifact path %q collides with protected file", cleanPath)
	}
	if !strings.EqualFold(filepath.Dir(cleanPath), normalizePath(wsDir)) {
		return false, fmt.Errorf("artifact path %q escaped owned workspace %q", cleanPath, wsDir)
	}
	if _, err := os.Lstat(cleanPath); errors.Is(err, os.ErrNotExist) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	if _, err := verifyRegularContainedFile(cleanPath, wsDir); err != nil {
		return false, err
	}
	return true, nil
}

func removeValidatedArtifact(path, wsDir, canonSource, originalPath string) {
	exists, err := validateWorkspaceArtifactPath(path, wsDir, canonSource, originalPath)
	if err != nil || !exists {
		return
	}
	_ = os.Remove(normalizePath(path))
}

func verifyFileDigestMatch(ctx context.Context, path, expectedDigest string, expectedSize int64) (bool, error) {
	digest, size, err := streamFileDigest(ctx, path)
	if err != nil {
		return false, err
	}
	if expectedSize > 0 && size != expectedSize {
		return false, nil
	}
	return digest == expectedDigest, nil
}

// recoverEditJournal validates and recovers a single owned commit journal.
// Incomplete transactions restore the verified previous primary and metadata.
// Fully committed transactions complete only validated cleanup.
// Ambiguous external changes are reported and isolated without deleting evidence.
func (a *App) recoverEditJournal(path string) error {
	if strings.TrimSpace(path) == "" {
		return errors.New("journal path is required")
	}
	if _, err := os.Lstat(normalizePath(path)); errors.Is(err, os.ErrNotExist) {
		return nil
	}

	cleanJournal, wsDir, sourceDir, err := validateOwnedJournalLocation(path)
	if err != nil {
		return err
	}

	raw, err := os.ReadFile(cleanJournal)
	if err != nil {
		return fmt.Errorf("failed to read journal %q: %w", cleanJournal, err)
	}

	var j editCommitJournal
	if err := json.Unmarshal(raw, &j); err != nil {
		return fmt.Errorf("corrupted journal JSON %q: %w", cleanJournal, err)
	}
	if j.Version != editCommitJournalVersion {
		return fmt.Errorf("unsupported journal version %d in %q", j.Version, cleanJournal)
	}
	if !isKnownEditJournalPhase(j.Phase) {
		return fmt.Errorf("unknown journal phase %q in %q", j.Phase, cleanJournal)
	}
	if strings.TrimSpace(j.SourcePath) == "" || isEditInternal(j.SourcePath) {
		return fmt.Errorf("invalid journal source path %q", j.SourcePath)
	}

	cleanSrc := normalizePath(j.SourcePath)
	if !strings.EqualFold(filepath.Dir(cleanSrc), normalizePath(sourceDir)) {
		return fmt.Errorf("journal source path %q escaped owning directory %q", cleanSrc, sourceDir)
	}
	expectedKey := filepath.Base(wsDir)
	if editSourceKey(cleanSrc) != expectedKey {
		return fmt.Errorf("journal source path %q does not match workspace key %q", cleanSrc, expectedKey)
	}

	fail := func(recErr error) error {
		a.recordEditRecoveryError(cleanSrc, recErr)
		return recErr
	}

	if strings.TrimSpace(j.ExpectedSourceRevision) == "" ||
		strings.TrimSpace(j.PreviousPrimaryRevision) == "" ||
		strings.TrimSpace(j.OriginalPath) == "" ||
		strings.TrimSpace(j.OriginalDigest) == "" {
		return fail(fmt.Errorf("journal for %q is missing required recovery fields", filepath.Base(cleanSrc)))
	}

	canonSource, _, err := inspectRegularSource(cleanSrc)
	if err != nil {
		return fail(fmt.Errorf("cannot inspect source for recovery of %q: %w", filepath.Base(cleanSrc), err))
	}
	if !sameEditPath(canonSource, cleanSrc) {
		return fail(fmt.Errorf("source path %q redirected unexpectedly to %q", cleanSrc, canonSource))
	}

	if _, err := verifyRegularContainedFile(j.OriginalPath, wsDir); err != nil {
		return fail(fmt.Errorf("original backup validation failed for %q: %w", filepath.Base(canonSource), err))
	}
	if sameEditPath(canonSource, j.OriginalPath) {
		return fail(fmt.Errorf("original backup path collides with primary %q", filepath.Base(canonSource)))
	}

	ctx := context.Background()
	origMatch, err := verifyFileDigestMatch(ctx, j.OriginalPath, j.OriginalDigest, 0)
	if err != nil || !origMatch {
		return fail(fmt.Errorf("original backup digest verification failed for %q", filepath.Base(canonSource)))
	}

	if _, err := validateWorkspaceArtifactPath(j.RollbackPath, wsDir, canonSource, j.OriginalPath); err != nil {
		return fail(fmt.Errorf("invalid rollback artifact for %q: %w", filepath.Base(canonSource), err))
	}
	if _, err := validateWorkspaceArtifactPath(j.StagedPath, wsDir, canonSource, j.OriginalPath); err != nil {
		return fail(fmt.Errorf("invalid staged artifact for %q: %w", filepath.Base(canonSource), err))
	}

	manifest, manifestFound, err := readEditOriginalManifest(wsDir)
	if err != nil {
		return fail(fmt.Errorf("manifest verification failed during recovery of %q: %w", filepath.Base(canonSource), err))
	}
	if manifestFound {
		if !sameEditPath(manifest.SourcePath, canonSource) ||
			!sameEditPath(manifest.OriginalPath, j.OriginalPath) ||
			manifest.OriginalDigest != j.OriginalDigest {
			return fail(fmt.Errorf("manifest mismatch during recovery of %q", filepath.Base(canonSource)))
		}
	}

	srcInfo, err := os.Lstat(canonSource)
	if err != nil {
		return fail(fmt.Errorf("failed to stat primary during recovery of %q: %w", filepath.Base(canonSource), err))
	}
	currentRev := editSourceRevision(canonSource, srcInfo.Size(), srcInfo.ModTime().UnixNano())

	if j.Phase == editJournalPhaseCompleted {
		return a.recoverCompletedJournal(ctx, cleanJournal, wsDir, canonSource, srcInfo, currentRev, j, manifest, manifestFound, fail)
	}

	if j.Phase == editJournalPhasePrepared || j.Phase == editJournalPhaseRolledBack {
		return a.recoverPreCommitOrRolledBackJournal(ctx, cleanJournal, wsDir, canonSource, srcInfo, currentRev, j, manifest, manifestFound, fail)
	}

	return a.recoverIncompleteJournal(ctx, cleanJournal, wsDir, canonSource, srcInfo, currentRev, j, manifest, manifestFound, fail)
}

func matchesPrimaryState(ctx context.Context, path string, srcInfo os.FileInfo, currentRev, expectedRev, expectedDigest string, expectedSize int64) (bool, error) {
	if expectedRev != "" && currentRev == expectedRev {
		return true, nil
	}
	if expectedDigest == "" || (expectedSize > 0 && srcInfo.Size() != expectedSize) {
		return false, nil
	}
	return verifyFileDigestMatch(ctx, path, expectedDigest, expectedSize)
}

func (a *App) recoverCompletedJournal(
	ctx context.Context,
	journalPath, wsDir, canonSource string,
	srcInfo os.FileInfo,
	currentRev string,
	j editCommitJournal,
	manifest editOriginalManifest,
	manifestFound bool,
	fail func(error) error,
) error {
	committedMatch, err := matchesPrimaryState(ctx, canonSource, srcInfo, currentRev, j.NewRevision, j.StagedDigest, j.StagedSize)
	if err != nil {
		return fail(fmt.Errorf("failed to verify committed primary for %q: %w", filepath.Base(canonSource), err))
	}
	if !committedMatch {
		return fail(fmt.Errorf("ambiguous external change to %q after completed phase; evidence preserved", filepath.Base(canonSource)))
	}
	if manifestFound && j.NewRevision != "" && manifest.PrimaryRevision != j.NewRevision && manifest.PrimaryRevision != currentRev {
		return fail(fmt.Errorf("ambiguous manifest revision for %q after completed phase; evidence preserved", filepath.Base(canonSource)))
	}

	removeValidatedArtifact(j.StagedPath, wsDir, canonSource, j.OriginalPath)
	removeValidatedArtifact(j.RollbackPath, wsDir, canonSource, j.OriginalPath)
	_ = os.Remove(journalPath)
	a.clearEditRecoveryError(canonSource)
	return nil
}

func (a *App) recoverPreCommitOrRolledBackJournal(
	ctx context.Context,
	journalPath, wsDir, canonSource string,
	srcInfo os.FileInfo,
	currentRev string,
	j editCommitJournal,
	manifest editOriginalManifest,
	manifestFound bool,
	fail func(error) error,
) error {
	prevMatch, err := matchesPrimaryState(ctx, canonSource, srcInfo, currentRev, j.ExpectedSourceRevision, j.RollbackDigest, j.ExpectedSourceSize)
	if err != nil {
		return fail(fmt.Errorf("failed to verify primary for %q: %w", filepath.Base(canonSource), err))
	}
	if !prevMatch {
		return fail(fmt.Errorf("ambiguous external change to %q during recovery from phase %q; evidence preserved", filepath.Base(canonSource), j.Phase))
	}
	if manifestFound && manifest.PrimaryRevision != j.PreviousPrimaryRevision {
		return fail(fmt.Errorf("ambiguous manifest revision for %q during recovery from phase %q; evidence preserved", filepath.Base(canonSource), j.Phase))
	}

	if j.ExpectedSourceModTimeNs > 0 && srcInfo.ModTime().UnixNano() != j.ExpectedSourceModTimeNs {
		ts := time.Unix(0, j.ExpectedSourceModTimeNs)
		if err := os.Chtimes(canonSource, ts, ts); err != nil {
			return fail(fmt.Errorf("failed to restore primary mtime for %q: %w", filepath.Base(canonSource), err))
		}
	}

	removeValidatedArtifact(j.RollbackPath, wsDir, canonSource, j.OriginalPath)
	_ = os.Remove(journalPath)
	a.clearEditRecoveryError(canonSource)
	return nil
}

func (a *App) recoverIncompleteJournal(
	ctx context.Context,
	journalPath, wsDir, canonSource string,
	srcInfo os.FileInfo,
	currentRev string,
	j editCommitJournal,
	manifest editOriginalManifest,
	manifestFound bool,
	fail func(error) error,
) error {
	isPrevPrimary, err := matchesPrimaryState(ctx, canonSource, srcInfo, currentRev, j.ExpectedSourceRevision, j.RollbackDigest, j.ExpectedSourceSize)
	if err != nil {
		return fail(fmt.Errorf("failed to verify primary against rollback for %q: %w", filepath.Base(canonSource), err))
	}

	isStagedPrimary := false
	if !isPrevPrimary {
		isStagedPrimary, err = matchesPrimaryState(ctx, canonSource, srcInfo, currentRev, "", j.StagedDigest, j.StagedSize)
		if err != nil {
			return fail(fmt.Errorf("failed to verify primary against staged edit for %q: %w", filepath.Base(canonSource), err))
		}
	}

	if !isPrevPrimary && !isStagedPrimary {
		return fail(fmt.Errorf("ambiguous external change to %q during recovery from phase %q; evidence preserved", filepath.Base(canonSource), j.Phase))
	}

	if manifestFound &&
		manifest.PrimaryRevision != j.PreviousPrimaryRevision &&
		(j.NewRevision == "" || manifest.PrimaryRevision != j.NewRevision) {
		return fail(fmt.Errorf("ambiguous manifest revision for %q during recovery from phase %q; evidence preserved", filepath.Base(canonSource), j.Phase))
	}

	if !isPrevPrimary {
		rbExists, rbErr := validateWorkspaceArtifactPath(j.RollbackPath, wsDir, canonSource, j.OriginalPath)
		if rbErr != nil || !rbExists {
			return fail(fmt.Errorf("verified rollback copy missing for %q during recovery; evidence preserved", filepath.Base(canonSource)))
		}
		if j.RollbackDigest != "" {
			rbMatch, err := verifyFileDigestMatch(ctx, j.RollbackPath, j.RollbackDigest, j.RollbackSize)
			if err != nil || !rbMatch {
				return fail(fmt.Errorf("rollback copy digest mismatch for %q during recovery; evidence preserved", filepath.Base(canonSource)))
			}
		}
		if err := editReplaceFileFn(j.RollbackPath, canonSource); err != nil {
			return fail(fmt.Errorf("failed to restore previous primary for %q: %w", filepath.Base(canonSource), err))
		}
	}

	if j.ExpectedSourceModTimeNs > 0 {
		ts := time.Unix(0, j.ExpectedSourceModTimeNs)
		if err := os.Chtimes(canonSource, ts, ts); err != nil {
			return fail(fmt.Errorf("failed to restore primary mtime for %q: %w", filepath.Base(canonSource), err))
		}
	}

	if err := a.verifyEditRevision(canonSource, j.ExpectedSourceRevision); err != nil {
		return fail(fmt.Errorf("restored primary revision mismatch for %q: %w", filepath.Base(canonSource), err))
	}

	if err := a.restorePreviousMetadata(canonSource, j.HadPreviousMeta, j.PreviousMeta); err != nil {
		return fail(fmt.Errorf("failed to restore previous metadata for %q: %w", filepath.Base(canonSource), err))
	}

	if manifestFound && manifest.PrimaryRevision != j.PreviousPrimaryRevision {
		if err := editUpdateManifestRevFn(canonSource, manifest.PrimaryRevision, j.PreviousPrimaryRevision); err != nil {
			return fail(fmt.Errorf("failed to restore manifest revision for %q: %w", filepath.Base(canonSource), err))
		}
	}

	removeValidatedArtifact(j.RollbackPath, wsDir, canonSource, j.OriginalPath)
	_ = os.Remove(journalPath)
	a.clearEditRecoveryError(canonSource)
	return nil
}
