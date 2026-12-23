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

const (
	editCommitJournalVersion = 1
	editCommitJournalFile    = "commit.journal.json"
	editRollbackPrefix       = "rollback-"

	editJournalPhasePrepared           = "prepared"
	editJournalPhaseReplacing          = "replacing"
	editJournalPhaseReplaced           = "replaced"
	editJournalPhaseRefreshed          = "refreshed"
	editJournalPhaseManifestUpdated    = "manifest_updated"
	editJournalPhaseCompleted          = "completed"
	editJournalPhaseRollingBack        = "rolling_back"
	editJournalPhaseRolledBack         = "rolled_back"
	editJournalPhaseRollbackIncomplete = "rollback_incomplete"
)

// EditResult describes the committed primary recording after a verified in-place edit.
type EditResult struct {
	Path        string `json:"path"`
	Revision    string `json:"revision"`
	DurationMs  int64  `json:"durationMs"`
	Size        int64  `json:"size"`
	HasOriginal bool   `json:"hasOriginal"`
}

type editCommitJournal struct {
	Version                 int       `json:"version"`
	Phase                   string    `json:"phase"`
	SourcePath              string    `json:"sourcePath"`
	ExpectedSourceRevision  string    `json:"expectedSourceRevision"`
	ExpectedSourceSize      int64     `json:"expectedSourceSize"`
	ExpectedSourceModTimeNs int64     `json:"expectedSourceModTimeNs"`
	OriginalPath            string    `json:"originalPath"`
	OriginalDigest          string    `json:"originalDigest"`
	OriginalTimestampNs     int64     `json:"originalTimestampNs"`
	StagedPath              string    `json:"stagedPath"`
	StagedDigest            string    `json:"stagedDigest"`
	StagedSize              int64     `json:"stagedSize"`
	StagedDurationMs        int64     `json:"stagedDurationMs"`
	RollbackPath            string    `json:"rollbackPath"`
	RollbackDigest          string    `json:"rollbackDigest"`
	RollbackSize            int64     `json:"rollbackSize"`
	PreviousPrimaryRevision string    `json:"previousPrimaryRevision"`
	HadPreviousMeta         bool      `json:"hadPreviousMeta"`
	PreviousMeta            VideoMeta `json:"previousMeta"`
	NewRevision             string    `json:"newRevision,omitempty"`
	UpdatedAtNs             int64     `json:"updatedAtNs"`
}

var (
	editReplaceFileFn  = replaceSameVolumeFile
	editWriteJournalFn = writeCommitJournalAtomic
	editRefreshMediaFn = func(a *App, path string, recordedNs, durationMs int64) error {
		return a.refreshEditedMedia(path, recordedNs, durationMs)
	}
	editUpdateManifestRevFn = updateEditOriginalPrimaryRevision
)

func writeCommitJournalAtomic(journalPath string, j editCommitJournal) error {
	j.UpdatedAtNs = time.Now().UnixNano()
	data, err := json.MarshalIndent(j, "", "  ")
	if err != nil {
		return fmt.Errorf("failed to encode commit journal: %w", err)
	}

	tmpFile, err := os.CreateTemp(filepath.Dir(journalPath), "commit.journal.*.tmp")
	if err != nil {
		return fmt.Errorf("failed to create temp commit journal: %w", err)
	}
	tmpPath := tmpFile.Name()

	if err := writeSyncedFile(tmpFile, data); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("failed to write temp commit journal: %w", err)
	}
	if err := replaceSameVolumeFile(tmpPath, journalPath); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("failed to publish commit journal: %w", err)
	}
	return nil
}

func isRegularFileWithinDir(path, rootDir string) (string, os.FileInfo, error) {
	linfo, err := os.Lstat(path)
	if err != nil {
		return "", nil, err
	}
	if linfo.Mode()&os.ModeSymlink != 0 {
		return "", nil, fmt.Errorf("file %q must not be a symlink", path)
	}
	if !linfo.Mode().IsRegular() {
		return "", nil, fmt.Errorf("path %q must be a regular file", path)
	}

	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", nil, fmt.Errorf("failed to resolve file %q: %w", path, err)
	}
	cleanResolved := normalizePath(resolved)
	cleanPath := normalizePath(path)
	if !strings.EqualFold(cleanResolved, cleanPath) {
		return "", nil, fmt.Errorf("file %q redirects to %q", cleanPath, cleanResolved)
	}

	cleanRoot := normalizePath(rootDir)
	resolvedDir := filepath.Dir(cleanResolved)
	if !strings.EqualFold(resolvedDir, cleanRoot) && !isPathWithinRoot(cleanRoot, resolvedDir, false) {
		return "", nil, fmt.Errorf("file %q escaped owned workspace %q", cleanResolved, cleanRoot)
	}
	if !strings.EqualFold(filepath.VolumeName(cleanResolved), filepath.VolumeName(cleanRoot)) {
		return "", nil, fmt.Errorf("file %q must reside on the same volume as %q", cleanResolved, cleanRoot)
	}

	return cleanResolved, linfo, nil
}

func createVerifiedRollbackCopy(ctx context.Context, srcPath, wsDir string, expectedSize int64, expectedModTimeNs int64) (rollbackPath, digest string, size int64, err error) {
	if err := ctx.Err(); err != nil {
		return "", "", 0, err
	}

	tmpFile, err := os.CreateTemp(wsDir, editRollbackPrefix+"*.tmp")
	if err != nil {
		return "", "", 0, fmt.Errorf("failed to create temporary rollback copy: %w", err)
	}
	tmpPath := tmpFile.Name()
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = tmpFile.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	copiedDigest, copiedSize, err := copyFileChunkedWithHash(ctx, srcPath, tmpFile)
	if err != nil {
		return "", "", 0, fmt.Errorf("failed to copy rollback backup: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return "", "", 0, fmt.Errorf("failed to close temporary rollback copy: %w", err)
	}
	if copiedSize != expectedSize {
		return "", "", 0, fmt.Errorf("rollback copy size mismatch: got %d, expected %d", copiedSize, expectedSize)
	}

	srcAfter, err := os.Stat(srcPath)
	if err != nil {
		return "", "", 0, fmt.Errorf("failed to re-stat source after rollback copy: %w", err)
	}
	if !srcAfter.Mode().IsRegular() || srcAfter.Size() != expectedSize || srcAfter.ModTime().UnixNano() != expectedModTimeNs {
		return "", "", 0, errors.New("source file changed while creating rollback copy")
	}

	verifiedDigest, verifiedSize, err := streamFileDigest(ctx, tmpPath)
	if err != nil {
		return "", "", 0, fmt.Errorf("failed to verify rollback copy: %w", err)
	}
	if verifiedSize != copiedSize || verifiedDigest != copiedDigest {
		return "", "", 0, errors.New("rollback copy digest verification failed")
	}

	suffix, err := randomHexSuffix(6)
	if err != nil {
		return "", "", 0, fmt.Errorf("failed to generate rollback identifier: %w", err)
	}
	finalPath := filepath.Join(wsDir, fmt.Sprintf("%s%s-%s%s", editRollbackPrefix, verifiedDigest[:12], suffix, filepath.Ext(srcPath)))
	if _, err := os.Lstat(finalPath); !errors.Is(err, os.ErrNotExist) {
		return "", "", 0, fmt.Errorf("refusing to overwrite existing rollback path %q", finalPath)
	}

	if err := os.Rename(tmpPath, finalPath); err != nil {
		return "", "", 0, fmt.Errorf("failed to publish rollback copy: %w", err)
	}
	cleanupTmp = false
	return finalPath, verifiedDigest, verifiedSize, nil
}

func (a *App) validateCommitInputs(ctx context.Context, src EditSource, staged VerifiedEdit, original EditOriginal) (
	canonSrc string,
	srcInfo os.FileInfo,
	wsDir string,
	manifest editOriginalManifest,
	canonStaged string,
	err error,
) {
	if ctx == nil {
		return "", nil, "", editOriginalManifest{}, "", errors.New("commit context is required")
	}
	if err := ctx.Err(); err != nil {
		return "", nil, "", editOriginalManifest{}, "", err
	}
	if strings.TrimSpace(src.Path) == "" || strings.TrimSpace(src.Revision) == "" {
		return "", nil, "", editOriginalManifest{}, "", errors.New("source path and revision are required")
	}
	if strings.TrimSpace(staged.Path) == "" || strings.TrimSpace(staged.Digest) == "" || staged.Size <= 0 || staged.DurationMs <= 0 {
		return "", nil, "", editOriginalManifest{}, "", errors.New("verified staged edit metadata is incomplete")
	}
	if strings.TrimSpace(original.Path) == "" || strings.TrimSpace(original.Digest) == "" || original.Size <= 0 || original.RecordedNs <= 0 {
		return "", nil, "", editOriginalManifest{}, "", errors.New("original backup metadata is incomplete")
	}

	canonSrc, srcInfo, err = inspectRegularSource(src.Path)
	if err != nil {
		return "", nil, "", editOriginalManifest{}, "", err
	}
	currentRev := editSourceRevision(canonSrc, srcInfo.Size(), srcInfo.ModTime().UnixNano())
	if currentRev != src.Revision {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("source revision is stale for %q", filepath.Base(canonSrc))
	}
	if src.Size > 0 && srcInfo.Size() != src.Size {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("source size mismatch for %q", filepath.Base(canonSrc))
	}

	wsDir, _, err = editOriginalWorkspaceForLookup(canonSrc)
	if err != nil {
		return "", nil, "", editOriginalManifest{}, "", err
	}
	if wsDir == "" {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("owned edit workspace not found for %q", filepath.Base(canonSrc))
	}

	// Refuse to proceed if an incomplete recovery journal already exists.
	journalPath := filepath.Join(wsDir, editCommitJournalFile)
	if _, statErr := os.Lstat(journalPath); statErr == nil {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("incomplete recovery journal already exists for %q", filepath.Base(canonSrc))
	} else if !errors.Is(statErr, os.ErrNotExist) {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("failed to inspect recovery journal: %w", statErr)
	}

	var found bool
	manifest, found, err = readEditOriginalManifest(wsDir)
	if err != nil {
		return "", nil, "", editOriginalManifest{}, "", err
	}
	if !found {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("original backup manifest not found for %q", filepath.Base(canonSrc))
	}
	if manifest.PrimaryRevision != src.Revision {
		return "", nil, "", editOriginalManifest{}, "", errors.New("original manifest primary revision is stale")
	}
	if !sameEditPath(manifest.OriginalPath, original.Path) || manifest.OriginalDigest != original.Digest || manifest.OriginalSize != original.Size {
		return "", nil, "", editOriginalManifest{}, "", errors.New("provided original backup does not match manifest")
	}
	if err := validateManifestMetadata(manifest, wsDir, canonSrc, src.Revision); err != nil {
		return "", nil, "", editOriginalManifest{}, "", err
	}

	origInfo, err := verifyRegularContainedFile(manifest.OriginalPath, wsDir)
	if err != nil {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("invalid original backup file: %w", err)
	}
	if sameEditPath(canonSrc, manifest.OriginalPath) || os.SameFile(srcInfo, origInfo) {
		return "", nil, "", editOriginalManifest{}, "", errors.New("original backup must be distinct from source file")
	}

	canonStaged, stagedInfo, err := isRegularFileWithinDir(staged.Path, wsDir)
	if err != nil {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("invalid staged file: %w", err)
	}
	if sameEditPath(canonSrc, canonStaged) || os.SameFile(srcInfo, stagedInfo) {
		return "", nil, "", editOriginalManifest{}, "", errors.New("staged file must be distinct from source file")
	}
	if sameEditPath(manifest.OriginalPath, canonStaged) || os.SameFile(origInfo, stagedInfo) {
		return "", nil, "", editOriginalManifest{}, "", errors.New("staged file must be distinct from original backup")
	}
	if !strings.EqualFold(filepath.Ext(canonStaged), filepath.Ext(canonSrc)) {
		return "", nil, "", editOriginalManifest{}, "", errors.New("staged file extension does not match source")
	}
	if stagedInfo.Size() != staged.Size {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("staged size mismatch: got %d, expected %d", stagedInfo.Size(), staged.Size)
	}

	origDigest, origSize, err := streamFileDigest(ctx, manifest.OriginalPath)
	if err != nil {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("failed to verify original backup digest: %w", err)
	}
	if origSize != manifest.OriginalSize || origDigest != manifest.OriginalDigest {
		return "", nil, "", editOriginalManifest{}, "", errors.New("original backup digest mismatch")
	}

	stagedDigest, stagedSize, err := streamFileDigest(ctx, canonStaged)
	if err != nil {
		return "", nil, "", editOriginalManifest{}, "", fmt.Errorf("failed to verify staged file digest: %w", err)
	}
	if stagedSize != staged.Size || stagedDigest != staged.Digest {
		return "", nil, "", editOriginalManifest{}, "", errors.New("staged file digest mismatch")
	}

	return canonSrc, srcInfo, wsDir, manifest, canonStaged, nil
}

func (a *App) restorePreviousMetadata(path string, hadPrev bool, prevMeta VideoMeta) error {
	a.configMu.Lock()
	if a.config.VideoMetadata == nil {
		a.config.VideoMetadata = make(map[string]VideoMeta)
	}
	if hadPrev {
		a.config.VideoMetadata[path] = prevMeta
	} else {
		delete(a.config.VideoMetadata, path)
	}
	a.configMu.Unlock()
	return a.saveConfig()
}

func (a *App) rollbackCommittedEdit(journalPath string, j editCommitJournal, manifestUpdated bool, cause error) error {
	j.Phase = editJournalPhaseRollingBack
	_ = editWriteJournalFn(journalPath, j)

	var rbErrs []string

	if j.RollbackPath != "" {
		if _, statErr := os.Lstat(j.RollbackPath); statErr != nil {
			rbErrs = append(rbErrs, fmt.Sprintf("rollback copy missing: %v", statErr))
		} else {
			if err := editReplaceFileFn(j.RollbackPath, j.SourcePath); err != nil {
				rbErrs = append(rbErrs, fmt.Sprintf("failed to restore previous primary: %v", err))
			} else if j.ExpectedSourceModTimeNs > 0 {
				ts := time.Unix(0, j.ExpectedSourceModTimeNs)
				if err := os.Chtimes(j.SourcePath, ts, ts); err != nil {
					rbErrs = append(rbErrs, fmt.Sprintf("failed to restore primary mtime: %v", err))
				}
			}
		}
	}

	if err := a.restorePreviousMetadata(j.SourcePath, j.HadPreviousMeta, j.PreviousMeta); err != nil {
		rbErrs = append(rbErrs, fmt.Sprintf("failed to restore metadata: %v", err))
	}

	if manifestUpdated && j.NewRevision != "" {
		if err := editUpdateManifestRevFn(j.SourcePath, j.NewRevision, j.PreviousPrimaryRevision); err != nil {
			rbErrs = append(rbErrs, fmt.Sprintf("failed to restore manifest revision: %v", err))
		}
	}

	if len(rbErrs) > 0 {
		j.Phase = editJournalPhaseRollbackIncomplete
		_ = editWriteJournalFn(journalPath, j)
		return fmt.Errorf("commit failed (%w); rollback incomplete (%s); recovery evidence preserved", cause, strings.Join(rbErrs, "; "))
	}

	j.Phase = editJournalPhaseRolledBack
	_ = editWriteJournalFn(journalPath, j)
	if j.RollbackPath != "" {
		_ = os.Remove(j.RollbackPath)
	}
	_ = os.Remove(journalPath)
	return fmt.Errorf("commit failed and was rolled back: %w", cause)
}

// commitEdit atomically replaces the primary recording with a verified staged edit
// inside an owned workspace while protecting the immutable original and maintaining
// a recovery journal for rollback. Caller holds acquireEdit.
func (a *App) commitEdit(ctx context.Context, src EditSource, staged VerifiedEdit, original EditOriginal) (EditResult, error) {
	canonSrc, srcInfo, wsDir, manifest, canonStaged, err := a.validateCommitInputs(ctx, src, staged, original)
	if err != nil {
		return EditResult{}, err
	}

	rollbackPath, rollbackDigest, rollbackSize, err := createVerifiedRollbackCopy(
		ctx,
		canonSrc,
		wsDir,
		srcInfo.Size(),
		srcInfo.ModTime().UnixNano(),
	)
	if err != nil {
		return EditResult{}, err
	}
	cleanupRollback := true
	defer func() {
		if cleanupRollback && rollbackPath != "" {
			_ = os.Remove(rollbackPath)
		}
	}()

	a.configMu.RLock()
	prevMeta, hadPrev := a.config.VideoMetadata[canonSrc]
	a.configMu.RUnlock()

	journalPath := filepath.Join(wsDir, editCommitJournalFile)
	journal := editCommitJournal{
		Version:                 editCommitJournalVersion,
		Phase:                   editJournalPhasePrepared,
		SourcePath:              canonSrc,
		ExpectedSourceRevision:  src.Revision,
		ExpectedSourceSize:      srcInfo.Size(),
		ExpectedSourceModTimeNs: srcInfo.ModTime().UnixNano(),
		OriginalPath:            manifest.OriginalPath,
		OriginalDigest:          manifest.OriginalDigest,
		OriginalTimestampNs:     manifest.OriginalRecorded,
		StagedPath:              canonStaged,
		StagedDigest:            staged.Digest,
		StagedSize:              staged.Size,
		StagedDurationMs:        staged.DurationMs,
		RollbackPath:            rollbackPath,
		RollbackDigest:          rollbackDigest,
		RollbackSize:            rollbackSize,
		PreviousPrimaryRevision: manifest.PrimaryRevision,
		HadPreviousMeta:         hadPrev,
		PreviousMeta:            prevMeta,
	}

	if err := editWriteJournalFn(journalPath, journal); err != nil {
		return EditResult{}, err
	}
	cleanupJournal := true
	defer func() {
		if cleanupJournal {
			_ = os.Remove(journalPath)
		}
	}()

	if err := ctx.Err(); err != nil {
		return EditResult{}, err
	}

	// Re-verify the primary revision immediately before the non-cancellable barrier.
	if err := a.verifyEditRevision(canonSrc, src.Revision); err != nil {
		return EditResult{}, err
	}

	if err := beginEditCommit(ctx); err != nil {
		return EditResult{}, err
	}

	// Re-verify staged path is still a regular non-symlink before replacement.
	if _, _, err := isRegularFileWithinDir(canonStaged, wsDir); err != nil {
		return EditResult{}, fmt.Errorf("staged file changed before replacement: %w", err)
	}
	if err := a.verifyEditRevision(canonSrc, src.Revision); err != nil {
		return EditResult{}, err
	}

	journal.Phase = editJournalPhaseReplacing
	if err := editWriteJournalFn(journalPath, journal); err != nil {
		return EditResult{}, err
	}

	if err := editReplaceFileFn(canonStaged, canonSrc); err != nil {
		// Only clean up rollback/journal if the primary is verified untouched.
		if revErr := a.verifyEditRevision(canonSrc, src.Revision); revErr != nil {
			cleanupRollback = false
			cleanupJournal = false
			return EditResult{}, fmt.Errorf("failed to replace primary (%w); primary state uncertain (%v); recovery evidence preserved", err, revErr)
		}
		return EditResult{}, fmt.Errorf("failed to replace primary recording: %w", err)
	}

	// From this point on, the primary has been replaced; rollback owns recovery evidence.
	cleanupRollback = false
	cleanupJournal = false

	replacedInfo, err := os.Stat(canonSrc)
	if err != nil {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, false, fmt.Errorf("failed to stat replaced primary: %w", err))
	}
	if replacedInfo.Size() != staged.Size {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, false, fmt.Errorf("replaced primary size mismatch: got %d, expected %d", replacedInfo.Size(), staged.Size))
	}

	journal.Phase = editJournalPhaseReplaced
	journal.NewRevision = editSourceRevision(canonSrc, replacedInfo.Size(), replacedInfo.ModTime().UnixNano())
	if err := editWriteJournalFn(journalPath, journal); err != nil {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, false, err)
	}

	if err := editRefreshMediaFn(a, canonSrc, manifest.OriginalRecorded, staged.DurationMs); err != nil {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, false, err)
	}

	finalInfo, err := os.Stat(canonSrc)
	if err != nil {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, false, fmt.Errorf("failed to stat refreshed primary: %w", err))
	}
	finalRev := editSourceRevision(canonSrc, finalInfo.Size(), finalInfo.ModTime().UnixNano())

	journal.Phase = editJournalPhaseRefreshed
	journal.NewRevision = finalRev
	if err := editWriteJournalFn(journalPath, journal); err != nil {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, false, err)
	}

	if err := editUpdateManifestRevFn(canonSrc, manifest.PrimaryRevision, finalRev); err != nil {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, false, err)
	}

	journal.Phase = editJournalPhaseManifestUpdated
	if err := editWriteJournalFn(journalPath, journal); err != nil {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, true, err)
	}

	// Record durable completion before releasing temporary artifacts only.
	journal.Phase = editJournalPhaseCompleted
	if err := editWriteJournalFn(journalPath, journal); err != nil {
		return EditResult{}, a.rollbackCommittedEdit(journalPath, journal, true, err)
	}

	_ = os.Remove(canonStaged)
	_ = os.Remove(rollbackPath)
	_ = os.Remove(journalPath)

	return EditResult{
		Path:        canonSrc,
		Revision:    finalRev,
		DurationMs:  staged.DurationMs,
		Size:        finalInfo.Size(),
		HasOriginal: true,
	}, nil
}
