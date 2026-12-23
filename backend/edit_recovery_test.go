package backend

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type recoveryFixture struct {
	app           *App
	tmpDir        string
	videosDir     string
	srcPath       string
	otherPath     string
	wsDir         string
	journalPath   string
	rollbackPath  string
	stagedPath    string
	recordedAt    time.Time
	prevBytes     []byte
	stagedBytes   []byte
	origBytes     []byte
	prevMeta      VideoMeta
	orig          EditOriginal
	src           EditSource
	baseJournal   editCommitJournal
}

func setupRecoveryFixture(t *testing.T, subDir string) recoveryFixture {
	t.Helper()
	app, tmpDir, _ := setupEditMetadataTestApp(t)
	rootDir := filepath.Join(tmpDir, "library")
	videosDir := rootDir
	if subDir != "" {
		videosDir = filepath.Join(rootDir, subDir)
	}
	if err := os.MkdirAll(videosDir, 0o755); err != nil {
		t.Fatalf("failed to create videos dir: %v", err)
	}
	app.config.Folders = []string{rootDir}

	origBytes := []byte("immutable-original-recording-bytes-v0")
	prevBytes := []byte("previous-primary-recording-bytes-v1")
	stagedBytes := []byte("new-edited-recording-bytes-v2-shorter")

	recordedAt := time.Date(2026, 4, 10, 15, 30, 0, 0, time.UTC)
	srcPath := filepath.Join(videosDir, "episode.mp4")
	if err := os.WriteFile(srcPath, origBytes, 0o644); err != nil {
		t.Fatalf("failed to write original primary: %v", err)
	}
	if err := os.Chtimes(srcPath, recordedAt, recordedAt); err != nil {
		t.Fatalf("failed to set original mtime: %v", err)
	}

	canonSrc, err := canonicalizePath(srcPath)
	if err != nil {
		t.Fatalf("failed to canonicalize source: %v", err)
	}
	origInfo, err := os.Stat(canonSrc)
	if err != nil {
		t.Fatalf("failed to stat original source: %v", err)
	}
	origSrc := EditSource{
		Path:        canonSrc,
		Revision:    editSourceRevision(canonSrc, origInfo.Size(), origInfo.ModTime().UnixNano()),
		DurationMs:  180000,
		Size:        origInfo.Size(),
		AudioTracks: 1,
	}

	orig, err := ensureEditOriginal(context.Background(), origSrc)
	if err != nil {
		t.Fatalf("ensureEditOriginal failed: %v", err)
	}

	// Simulate that primary is already at v1 (previous primary before this transaction).
	if err := os.WriteFile(canonSrc, prevBytes, 0o644); err != nil {
		t.Fatalf("failed to write previous primary: %v", err)
	}
	if err := os.Chtimes(canonSrc, recordedAt, recordedAt); err != nil {
		t.Fatalf("failed to set previous primary mtime: %v", err)
	}
	prevInfo, err := os.Stat(canonSrc)
	if err != nil {
		t.Fatalf("failed to stat previous primary: %v", err)
	}
	prevRev := editSourceRevision(canonSrc, prevInfo.Size(), prevInfo.ModTime().UnixNano())
	if err := updateEditOriginalPrimaryRevision(canonSrc, origSrc.Revision, prevRev); err != nil {
		t.Fatalf("failed to advance manifest to prevRev: %v", err)
	}

	wsDir, err := editWorkspace(canonSrc)
	if err != nil {
		t.Fatalf("editWorkspace failed: %v", err)
	}

	staged := makeStagedInWorkspace(t, wsDir, "staged-v2.mp4", stagedBytes, 90000)
	rollbackPath, rollbackDigest, rollbackSize, err := createVerifiedRollbackCopy(
		context.Background(),
		canonSrc,
		wsDir,
		prevInfo.Size(),
		prevInfo.ModTime().UnixNano(),
	)
	if err != nil {
		t.Fatalf("createVerifiedRollbackCopy failed: %v", err)
	}

	prevMeta := VideoMeta{
		Game:         "Elden Ring",
		YouTubeTitle: "Elden Ring Ep 7",
		Episode:      7,
		DurationSecs: 150,
		ContentType:  "vod",
	}
	app.config.VideoMetadata[canonSrc] = prevMeta
	if err := app.saveConfig(); err != nil {
		t.Fatalf("failed to save initial config: %v", err)
	}

	otherPath := filepath.Join(videosDir, "other.mp4")
	if err := os.WriteFile(otherPath, []byte("unaffected-recording-bytes"), 0o644); err != nil {
		t.Fatalf("failed to write other recording: %v", err)
	}
	canonOther, err := canonicalizePath(otherPath)
	if err != nil {
		t.Fatalf("failed to canonicalize other path: %v", err)
	}

	journalPath := filepath.Join(wsDir, editCommitJournalFile)
	baseJournal := editCommitJournal{
		Version:                 editCommitJournalVersion,
		SourcePath:              canonSrc,
		ExpectedSourceRevision:  prevRev,
		ExpectedSourceSize:      prevInfo.Size(),
		ExpectedSourceModTimeNs: prevInfo.ModTime().UnixNano(),
		OriginalPath:            orig.Path,
		OriginalDigest:          orig.Digest,
		OriginalTimestampNs:     orig.RecordedNs,
		StagedPath:              staged.Path,
		StagedDigest:            staged.Digest,
		StagedSize:              staged.Size,
		StagedDurationMs:        staged.DurationMs,
		RollbackPath:            rollbackPath,
		RollbackDigest:          rollbackDigest,
		RollbackSize:            rollbackSize,
		PreviousPrimaryRevision: prevRev,
		HadPreviousMeta:         true,
		PreviousMeta:            prevMeta,
	}

	return recoveryFixture{
		app:          app,
		tmpDir:       tmpDir,
		videosDir:    videosDir,
		srcPath:      canonSrc,
		otherPath:    canonOther,
		wsDir:        wsDir,
		journalPath:  journalPath,
		rollbackPath: rollbackPath,
		stagedPath:   staged.Path,
		recordedAt:   recordedAt,
		prevBytes:    prevBytes,
		stagedBytes:  stagedBytes,
		origBytes:    origBytes,
		prevMeta:     prevMeta,
		orig:         orig,
		src: EditSource{
			Path:        canonSrc,
			Revision:    prevRev,
			DurationMs:  150000,
			Size:        prevInfo.Size(),
			AudioTracks: 1,
			HasOriginal: true,
		},
		baseJournal: baseJournal,
	}
}

func TestEditRecovery_AllJournalPhases(t *testing.T) {
	tests := []struct {
		name            string
		phase           string
		primaryReplaced bool
		metaUpdated     bool
		manifestUpdated bool
		expectBytes     string // "prev" or "staged"
		expectDuration  int
	}{
		{
			name:           "prepared_primary_untouched",
			phase:          editJournalPhasePrepared,
			expectBytes:    "prev",
			expectDuration: 150,
		},
		{
			name:           "replacing_before_swap",
			phase:          editJournalPhaseReplacing,
			expectBytes:    "prev",
			expectDuration: 150,
		},
		{
			name:            "replacing_after_swap",
			phase:           editJournalPhaseReplacing,
			primaryReplaced: true,
			expectBytes:     "prev",
			expectDuration:  150,
		},
		{
			name:            "replaced_before_metadata_persistence",
			phase:           editJournalPhaseReplaced,
			primaryReplaced: true,
			expectBytes:     "prev",
			expectDuration:  150,
		},
		{
			name:            "refreshed_after_metadata_persistence",
			phase:           editJournalPhaseRefreshed,
			primaryReplaced: true,
			metaUpdated:     true,
			expectBytes:     "prev",
			expectDuration:  150,
		},
		{
			name:            "manifest_updated",
			phase:           editJournalPhaseManifestUpdated,
			primaryReplaced: true,
			metaUpdated:     true,
			manifestUpdated: true,
			expectBytes:     "prev",
			expectDuration:  150,
		},
		{
			name:            "rolling_back",
			phase:           editJournalPhaseRollingBack,
			primaryReplaced: true,
			metaUpdated:     true,
			manifestUpdated: true,
			expectBytes:     "prev",
			expectDuration:  150,
		},
		{
			name:           "rolled_back_cleanup_only",
			phase:          editJournalPhaseRolledBack,
			expectBytes:    "prev",
			expectDuration: 150,
		},
		{
			name:            "rollback_incomplete",
			phase:           editJournalPhaseRollbackIncomplete,
			primaryReplaced: true,
			metaUpdated:     true,
			manifestUpdated: true,
			expectBytes:     "prev",
			expectDuration:  150,
		},
		{
			name:            "completed_finishes_cleanup",
			phase:           editJournalPhaseCompleted,
			primaryReplaced: true,
			metaUpdated:     true,
			manifestUpdated: true,
			expectBytes:     "staged",
			expectDuration:  90,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			fx := setupRecoveryFixture(t, "")
			j := fx.baseJournal
			j.Phase = tc.phase

			if tc.primaryReplaced {
				if err := os.WriteFile(fx.srcPath, fx.stagedBytes, 0o644); err != nil {
					t.Fatalf("failed to simulate replaced primary: %v", err)
				}
				if err := os.Chtimes(fx.srcPath, fx.recordedAt, fx.recordedAt); err != nil {
					t.Fatalf("failed to set replaced primary mtime: %v", err)
				}
				info, err := os.Stat(fx.srcPath)
				if err != nil {
					t.Fatalf("failed to stat replaced primary: %v", err)
				}
				j.NewRevision = editSourceRevision(fx.srcPath, info.Size(), info.ModTime().UnixNano())
			}

			if tc.metaUpdated {
				meta := fx.prevMeta
				meta.DurationSecs = 90
				fx.app.config.VideoMetadata[fx.srcPath] = meta
				if err := fx.app.saveConfig(); err != nil {
					t.Fatalf("failed to save updated meta: %v", err)
				}
			}

			if tc.manifestUpdated {
				if err := updateEditOriginalPrimaryRevision(fx.srcPath, j.PreviousPrimaryRevision, j.NewRevision); err != nil {
					t.Fatalf("failed to update manifest: %v", err)
				}
			}

			if err := writeCommitJournalAtomic(fx.journalPath, j); err != nil {
				t.Fatalf("failed to write journal: %v", err)
			}

			if err := fx.app.recoverVideoEdits(); err != nil {
				t.Fatalf("recoverVideoEdits failed: %v", err)
			}

			wantBytes := fx.prevBytes
			wantRev := j.PreviousPrimaryRevision
			if tc.expectBytes == "staged" {
				wantBytes = fx.stagedBytes
				wantRev = j.NewRevision
			}
			assertFileBytes(t, fx.srcPath, wantBytes)
			assertFileBytes(t, fx.orig.Path, fx.origBytes)

			meta := fx.app.config.VideoMetadata[fx.srcPath]
			if meta.DurationSecs != tc.expectDuration {
				t.Fatalf("duration = %d, want %d", meta.DurationSecs, tc.expectDuration)
			}
			if meta.Episode != fx.prevMeta.Episode {
				t.Fatalf("episode = %d, want %d", meta.Episode, fx.prevMeta.Episode)
			}
			if meta.Game != fx.prevMeta.Game {
				t.Fatalf("game = %q, want %q", meta.Game, fx.prevMeta.Game)
			}

			manifest, found, err := readEditOriginalManifest(fx.wsDir)
			if err != nil || !found {
				t.Fatalf("manifest missing after recovery: found=%v err=%v", found, err)
			}
			if manifest.PrimaryRevision != wantRev {
				t.Fatalf("manifest primaryRevision = %q, want %q", manifest.PrimaryRevision, wantRev)
			}

			if _, err := os.Lstat(fx.journalPath); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("expected journal removed after recovery, err=%v", err)
			}
			if _, err := os.Lstat(fx.rollbackPath); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("expected rollback copy removed after recovery, err=%v", err)
			}
			if tc.phase == editJournalPhaseCompleted {
				if _, err := os.Lstat(fx.stagedPath); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("expected staged file removed after completed recovery, err=%v", err)
				}
			}
		})
	}
}

func TestEditRecovery_IdempotentAndNestedRoots(t *testing.T) {
	fx := setupRecoveryFixture(t, filepath.Join("nested", "season1"))
	j := fx.baseJournal
	j.Phase = editJournalPhaseReplaced
	if err := os.WriteFile(fx.srcPath, fx.stagedBytes, 0o644); err != nil {
		t.Fatalf("failed to write staged bytes: %v", err)
	}
	if err := os.Chtimes(fx.srcPath, fx.recordedAt, fx.recordedAt); err != nil {
		t.Fatalf("failed to set mtime: %v", err)
	}
	info, _ := os.Stat(fx.srcPath)
	j.NewRevision = editSourceRevision(fx.srcPath, info.Size(), info.ModTime().UnixNano())
	if err := writeCommitJournalAtomic(fx.journalPath, j); err != nil {
		t.Fatalf("failed to write journal: %v", err)
	}

	if err := fx.app.recoverVideoEdits(); err != nil {
		t.Fatalf("first recoverVideoEdits failed: %v", err)
	}
	if err := fx.app.recoverVideoEdits(); err != nil {
		t.Fatalf("second recoverVideoEdits failed: %v", err)
	}
	if err := fx.app.recoverEditJournal(fx.journalPath); err != nil {
		t.Fatalf("second direct recoverEditJournal failed: %v", err)
	}

	assertFileBytes(t, fx.srcPath, fx.prevBytes)
	assertFileBytes(t, fx.orig.Path, fx.origBytes)
	if fx.app.config.VideoMetadata[fx.srcPath].DurationSecs != 150 {
		t.Fatalf("unexpected duration after second recovery: %+v", fx.app.config.VideoMetadata[fx.srcPath])
	}
}

func TestEditRecovery_IgnoresUnrelatedAndMaliciousTargets(t *testing.T) {
	fx := setupRecoveryFixture(t, "")

	// Unrelated file must stay untouched.
	unrelatedContent := []byte("unrelated-user-file-do-not-touch")
	unrelatedPath := filepath.Join(fx.videosDir, "unrelated.mp4")
	if err := os.WriteFile(unrelatedPath, unrelatedContent, 0o644); err != nil {
		t.Fatalf("failed to write unrelated file: %v", err)
	}

	// Malicious journal targeting unrelated file outside the owned workspace's source key.
	j := fx.baseJournal
	j.Phase = editJournalPhaseReplaced
	j.SourcePath = unrelatedPath
	raw, err := json.Marshal(j)
	if err != nil {
		t.Fatalf("failed to marshal malicious journal: %v", err)
	}
	if err := os.WriteFile(fx.journalPath, raw, 0o600); err != nil {
		t.Fatalf("failed to write malicious journal: %v", err)
	}

	err = fx.app.recoverEditJournal(fx.journalPath)
	if err == nil {
		t.Fatalf("expected error for malicious journal target")
	}

	// Unrelated file and original backup must remain completely untouched.
	assertFileBytes(t, unrelatedPath, unrelatedContent)
	assertFileBytes(t, fx.orig.Path, fx.origBytes)
	if _, statErr := os.Lstat(fx.journalPath); statErr != nil {
		t.Fatalf("expected malicious journal evidence to remain preserved: %v", statErr)
	}

	// Unrelated directory with reserved name but no valid owner marker is ignored.
	fakeRoot := filepath.Join(fx.videosDir, "subdir", reservedEditDirName)
	fakeWs := filepath.Join(fakeRoot, "fake-key")
	if err := os.MkdirAll(fakeWs, 0o755); err != nil {
		t.Fatalf("failed to create fake reserved dir: %v", err)
	}
	fakeJournal := filepath.Join(fakeWs, editCommitJournalFile)
	if err := os.WriteFile(fakeJournal, []byte(`{"version":1}`), 0o600); err != nil {
		t.Fatalf("failed to write fake journal: %v", err)
	}
	if err := fx.app.recoverVideoEdits(); err == nil {
		t.Fatalf("expected recoverVideoEdits to report error for owned malicious journal")
	}
	if _, statErr := os.Lstat(fakeJournal); statErr != nil {
		t.Fatalf("expected unowned fake journal to stay untouched: %v", statErr)
	}
}

func TestEditRecovery_AmbiguousChangeIsolatedAndBlocksWrites(t *testing.T) {
	fx := setupRecoveryFixture(t, "")
	j := fx.baseJournal
	j.Phase = editJournalPhaseReplaced
	if err := writeCommitJournalAtomic(fx.journalPath, j); err != nil {
		t.Fatalf("failed to write journal: %v", err)
	}

	// Simulate an ambiguous external overwrite of the primary file.
	externalBytes := []byte("external-editor-saved-something-completely-different")
	if err := os.WriteFile(fx.srcPath, externalBytes, 0o644); err != nil {
		t.Fatalf("failed to simulate external change: %v", err)
	}

	err := fx.app.recoverVideoEdits()
	if err == nil || !strings.Contains(strings.ToLower(err.Error()), "ambiguous") {
		t.Fatalf("expected ambiguous recovery error, got: %v", err)
	}

	// Evidence and external bytes must be preserved.
	assertFileBytes(t, fx.srcPath, externalBytes)
	assertFileBytes(t, fx.orig.Path, fx.origBytes)
	if _, statErr := os.Lstat(fx.journalPath); statErr != nil {
		t.Fatalf("expected journal preserved: %v", statErr)
	}
	if _, statErr := os.Lstat(fx.rollbackPath); statErr != nil {
		t.Fatalf("expected rollback copy preserved: %v", statErr)
	}

	// Affected path cannot start another save or restore.
	if _, acquireErr := fx.app.acquireEdit(fx.srcPath); acquireErr == nil {
		t.Fatalf("expected acquireEdit to block unresolved path")
	}

	// Editor inspection exposes unresolved recovery error for affected path.
	if _, inspectErr := fx.app.InspectEditSource(fx.srcPath); inspectErr == nil {
		t.Fatalf("expected InspectEditSource to fail for unresolved path")
	}

	// Other library entries remain usable.
	release, acquireOtherErr := fx.app.acquireEdit(fx.otherPath)
	if acquireOtherErr != nil {
		t.Fatalf("expected unaffected path to remain editable, got: %v", acquireOtherErr)
	}
	release()
}

func TestEditRecovery_StartupRunsBeforeServices(t *testing.T) {
	fx := setupRecoveryFixture(t, "")
	j := fx.baseJournal
	j.Phase = editJournalPhaseReplaced
	if err := os.WriteFile(fx.srcPath, fx.stagedBytes, 0o644); err != nil {
		t.Fatalf("failed to write staged primary: %v", err)
	}
	if err := os.Chtimes(fx.srcPath, fx.recordedAt, fx.recordedAt); err != nil {
		t.Fatalf("failed to set mtime: %v", err)
	}
	info, _ := os.Stat(fx.srcPath)
	j.NewRevision = editSourceRevision(fx.srcPath, info.Size(), info.ModTime().UnixNano())
	if err := writeCommitJournalAtomic(fx.journalPath, j); err != nil {
		t.Fatalf("failed to write journal: %v", err)
	}

	// Recover directly as Startup would.
	if err := fx.app.recoverVideoEdits(); err != nil {
		t.Fatalf("recoverVideoEdits failed: %v", err)
	}
	assertFileBytes(t, fx.srcPath, fx.prevBytes)
	assertFileBytes(t, fx.orig.Path, fx.origBytes)
}
