package backend

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func restoreTestHooks(t *testing.T) {
	t.Helper()
	saveTestHooks(t)
	origProbe := editRestoreProbeFn
	t.Cleanup(func() {
		editRestoreProbeFn = origProbe
	})
}

func sha256BytesHex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// setupRestoreLineage creates an owned edit workspace where primary holds editC,
// while the immutable original manifest points to originalA.
func setupRestoreLineage(t *testing.T, originalA, editC []byte) (*App, string, EditSource, editOriginalManifest) {
	t.Helper()
	app, _, src := setupEditSaveTestApp(t, editC)

	wsDir, err := editWorkspace(src.Path)
	if err != nil {
		t.Fatalf("failed to create edit workspace: %v", err)
	}

	origDigest := sha256BytesHex(originalA)
	origRecorded := time.Date(2026, 4, 15, 10, 0, 0, 0, time.UTC)
	origPath := filepath.Join(wsDir, editOriginalBackupPrefix+origDigest[:12]+"-test.mp4")
	if err := os.WriteFile(origPath, originalA, 0o600); err != nil {
		t.Fatalf("failed to write original backup: %v", err)
	}
	if err := os.Chtimes(origPath, origRecorded, origRecorded); err != nil {
		t.Fatalf("failed to set original backup mtime: %v", err)
	}

	origRev := editSourceRevision(src.Path, int64(len(originalA)), origRecorded.UnixNano())
	manifest := editOriginalManifest{
		Version:          editOriginalManifestVersion,
		SourcePath:       src.Path,
		OriginalPath:     origPath,
		OriginalDigest:   origDigest,
		OriginalSize:     int64(len(originalA)),
		OriginalRecorded: origRecorded.UnixNano(),
		OriginalRevision: origRev,
		PrimaryRevision:  src.Revision,
	}
	if err := writeManifestExclusive(filepath.Join(wsDir, editOriginalManifestFile), manifest); err != nil {
		t.Fatalf("failed to write original manifest: %v", err)
	}

	src.HasOriginal = true
	return app, wsDir, src, manifest
}

func TestRestoreVideoOriginalRejectsGuardedAndInvalidRequests(t *testing.T) {
	originalA := []byte("original-full-recording-A-0123456789abcdef")
	editC := []byte("edited-recording-C-0123")

	t.Run("empty revision", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src, _ := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }

		_, err := app.RestoreVideoOriginal("restore-empty-rev", src.Path, "")
		if err == nil {
			t.Fatal("expected error for empty revision")
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("stale revision", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src, _ := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }

		_, err := app.RestoreVideoOriginal("restore-stale", src.Path, "stale-revision-token")
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "stale") {
			t.Fatalf("expected stale revision error, got: %v", err)
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("active upload blocks restore", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src, _ := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }

		app.uploadsMu.Lock()
		if app.uploads == nil {
			app.uploads = make(map[string]context.CancelFunc)
		}
		app.uploads[src.Path] = func() {}
		app.uploadsMu.Unlock()
		defer func() {
			app.uploadsMu.Lock()
			delete(app.uploads, src.Path)
			app.uploadsMu.Unlock()
		}()

		_, err := app.RestoreVideoOriginal("restore-upload", src.Path, src.Revision)
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "upload") {
			t.Fatalf("expected active upload error, got: %v", err)
		}
		assertPrimaryUnchanged(t, src.Path, editC)
	})

	t.Run("concurrent edit lease blocks restore", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src, _ := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }

		rel, err := app.acquireEdit(src.Path)
		if err != nil {
			t.Fatalf("failed to acquire competing lease: %v", err)
		}
		defer rel()

		_, err = app.RestoreVideoOriginal("restore-busy", src.Path, src.Revision)
		if err == nil {
			t.Fatal("expected busy lease error")
		}
		assertPrimaryUnchanged(t, src.Path, editC)
	})

	t.Run("insufficient free space blocks restore before staging", func(t *testing.T) {
		restoreTestHooks(t)
		app, wsDir, src, _ := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) {
			return uint64(len(originalA)+len(editC)) - 1, nil
		}

		_, err := app.RestoreVideoOriginal("restore-space", src.Path, src.Revision)
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "disk space") {
			t.Fatalf("expected insufficient disk space error, got: %v", err)
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)

		entries, _ := os.ReadDir(wsDir)
		for _, e := range entries {
			if strings.HasPrefix(e.Name(), editStagedPrefix) {
				t.Fatalf("unexpected staged file created: %s", e.Name())
			}
		}
	})
}

func TestRestoreVideoOriginalRejectsInvalidBackups(t *testing.T) {
	originalA := []byte("original-full-recording-A-0123456789abcdef")
	editC := []byte("edited-recording-C-0123")

	t.Run("missing manifest", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src := setupEditSaveTestApp(t, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }

		_, err := app.RestoreVideoOriginal("restore-no-manifest", src.Path, src.Revision)
		if err == nil {
			t.Fatal("expected error when original backup manifest is missing")
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("missing backup file", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src, manifest := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }

		if err := os.Remove(manifest.OriginalPath); err != nil {
			t.Fatalf("failed to remove backup: %v", err)
		}

		_, err := app.RestoreVideoOriginal("restore-missing-backup", src.Path, src.Revision)
		if err == nil {
			t.Fatal("expected error when backup file is missing")
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("changed backup bytes", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src, manifest := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

		corrupted := append([]byte(nil), originalA...)
		corrupted[0] ^= 0xff
		if err := os.WriteFile(manifest.OriginalPath, corrupted, 0o600); err != nil {
			t.Fatalf("failed to corrupt backup: %v", err)
		}

		_, err := app.RestoreVideoOriginal("restore-corrupt", src.Path, src.Revision)
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "digest") {
			t.Fatalf("expected digest mismatch error, got: %v", err)
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("truncated backup file", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src, manifest := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

		if err := os.WriteFile(manifest.OriginalPath, originalA[:len(originalA)-4], 0o600); err != nil {
			t.Fatalf("failed to truncate backup: %v", err)
		}

		_, err := app.RestoreVideoOriginal("restore-truncated", src.Path, src.Revision)
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "size") {
			t.Fatalf("expected size mismatch error, got: %v", err)
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("unrelated backup manifest", func(t *testing.T) {
		restoreTestHooks(t)
		app, wsDir, src, manifest := setupRestoreLineage(t, originalA, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

		manifest.SourcePath = filepath.Join(filepath.Dir(src.Path), "other.mp4")
		data, _ := json.MarshalIndent(manifest, "", "  ")
		if err := os.WriteFile(filepath.Join(wsDir, editOriginalManifestFile), data, 0o600); err != nil {
			t.Fatalf("failed to rewrite manifest: %v", err)
		}

		_, err := app.RestoreVideoOriginal("restore-unrelated", src.Path, src.Revision)
		if err == nil {
			t.Fatal("expected error for unrelated backup manifest")
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("ordinary backup file is never substituted", func(t *testing.T) {
		restoreTestHooks(t)
		app, _, src := setupEditSaveTestApp(t, editC)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }

		// Place an ordinary .bak file next to the recording with no manifest.
		if err := os.WriteFile(src.Path+".bak", originalA, 0o644); err != nil {
			t.Fatalf("failed to write ordinary backup: %v", err)
		}

		_, err := app.RestoreVideoOriginal("restore-no-sub", src.Path, src.Revision)
		if err == nil {
			t.Fatal("expected error when no owned manifest exists even if .bak exists")
		}
		assertPrimaryUnchanged(t, src.Path, editC)
		assertEditLeaseReleased(t, app, src.Path)
	})
}

func TestRestoreVideoOriginalFailedCommitPreservesCurrentEdit(t *testing.T) {
	restoreTestHooks(t)
	originalA := []byte("original-full-recording-A-0123456789abcdef")
	editC := []byte("edited-recording-C-0123")
	app, wsDir, src, _ := setupRestoreLineage(t, originalA, editC)

	editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
	editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }
	editRestoreProbeFn = func(path string) (int64, int, error) { return 10000, 1, nil }

	origRefresh := editRefreshMediaFn
	editRefreshMediaFn = func(a *App, path string, recordedNs, durationMs int64) error {
		return errors.New("injected refresh failure")
	}
	t.Cleanup(func() { editRefreshMediaFn = origRefresh })

	_, err := app.RestoreVideoOriginal("restore-fail-commit", src.Path, src.Revision)
	if err == nil || !strings.Contains(err.Error(), "rolled back") {
		t.Fatalf("expected rolled back error, got: %v", err)
	}
	assertPrimaryUnchanged(t, src.Path, editC)
	assertEditLeaseReleased(t, app, src.Path)

	entries, _ := os.ReadDir(wsDir)
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), editStagedPrefix) {
			t.Fatalf("expected staged file cleaned up after failed commit, found: %s", e.Name())
		}
	}
}

func TestRestoreVideoOriginalCancellationPreservesCurrentEdit(t *testing.T) {
	restoreTestHooks(t)
	originalA := []byte("original-full-recording-A-0123456789abcdef")
	editC := []byte("edited-recording-C-0123")
	app, wsDir, src, _ := setupRestoreLineage(t, originalA, editC)

	editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
	editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

	probeStarted := make(chan struct{})
	releaseProbe := make(chan struct{})
	editRestoreProbeFn = func(path string) (int64, int, error) {
		close(probeStarted)
		<-releaseProbe
		return 10000, 1, nil
	}

	errCh := make(chan error, 1)
	go func() {
		_, err := app.RestoreVideoOriginal("restore-cancel", src.Path, src.Revision)
		errCh <- err
	}()

	<-probeStarted
	if err := app.CancelEditJob("restore-cancel"); err != nil {
		t.Fatalf("failed to cancel restore job: %v", err)
	}
	close(releaseProbe)

	err := <-errCh
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got: %v", err)
	}
	assertPrimaryUnchanged(t, src.Path, editC)
	assertEditLeaseReleased(t, app, src.Path)

	entries, _ := os.ReadDir(wsDir)
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), editStagedPrefix) {
			t.Fatalf("expected staged file cleaned up after cancellation, found: %s", e.Name())
		}
	}
}

func TestRestoreVideoOriginalNoOpWhenPrimaryMatchesOriginal(t *testing.T) {
	restoreTestHooks(t)
	originalA := []byte("original-full-recording-A-0123456789abcdef")
	app, wsDir, src, _ := setupRestoreLineage(t, originalA, originalA)

	editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
	editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }
	commitCalled := false
	editCommitEditFn = func(a *App, ctx context.Context, src EditSource, staged VerifiedEdit, original EditOriginal) (EditResult, error) {
		commitCalled = true
		return EditResult{}, errors.New("should not commit on no-op")
	}

	res, err := app.RestoreVideoOriginal("restore-noop", src.Path, src.Revision)
	if err != nil {
		t.Fatalf("expected harmless no-op restore, got: %v", err)
	}
	if commitCalled {
		t.Fatal("commit should not run when primary bytes already match original")
	}
	if res.Path != src.Path || res.Revision != src.Revision || res.Size != src.Size || !res.HasOriginal {
		t.Fatalf("unexpected no-op result: %+v", res)
	}
	assertPrimaryUnchanged(t, src.Path, originalA)
	assertEditLeaseReleased(t, app, src.Path)

	entries, _ := os.ReadDir(wsDir)
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), editStagedPrefix) {
			t.Fatalf("unexpected staged file created on no-op: %s", e.Name())
		}
	}
}

func TestRestoreVideoOriginalFullLineageEditRepeatAndReedit(t *testing.T) {
	app, videosDir, _ := setupEditSaveTestApp(t, []byte("placeholder"))
	srcPath := filepath.Join(videosDir, "lineage.mp4")
	createShortMP4Fixture(t, srcPath)

	originalBytes, err := os.ReadFile(srcPath)
	if err != nil {
		t.Fatalf("failed to read original fixture: %v", err)
	}
	origInfo, err := os.Stat(srcPath)
	if err != nil {
		t.Fatalf("failed to stat original fixture: %v", err)
	}
	origModTime := origInfo.ModTime()

	// Seed user metadata that must survive edits, restore, repeat restore, and re-edit.
	app.configMu.Lock()
	if app.config.VideoMetadata == nil {
		app.config.VideoMetadata = make(map[string]VideoMeta)
	}
	canonSrc, err := canonicalizePath(srcPath)
	if err != nil {
		t.Fatalf("failed to canonicalize fixture path: %v", err)
	}
	app.config.VideoMetadata[canonSrc] = VideoMeta{
		YouTubeTitle: "Keep This Title",
		Game:         "Elden Ring",
		Description:  "boss highlight",
		ContentType:  "vod",
	}
	app.configMu.Unlock()

	srcA, err := app.InspectEditSource(canonSrc)
	if err != nil {
		t.Fatalf("inspect A failed: %v", err)
	}

	// Edit B: cut [2000, 3000)
	resB, err := app.SaveVideoEdit("edit-B", EditRequest{
		Path:     srcA.Path,
		Revision: srcA.Revision,
		Mode:     "precise",
		Removed:  []EditRange{{StartMs: 2000, EndMs: 3000}},
	})
	if err != nil {
		t.Fatalf("edit B failed: %v", err)
	}
	if !resB.HasOriginal {
		t.Fatal("expected edit B to record original backup")
	}

	// Edit C: cut [1000, 2000)
	resC, err := app.SaveVideoEdit("edit-C", EditRequest{
		Path:     srcA.Path,
		Revision: resB.Revision,
		Mode:     "precise",
		Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
	})
	if err != nil {
		t.Fatalf("edit C failed: %v", err)
	}
	editCBytes, err := os.ReadFile(srcA.Path)
	if err != nil {
		t.Fatalf("failed to read edit C bytes: %v", err)
	}
	if bytes.Equal(editCBytes, originalBytes) {
		t.Fatal("expected edit C to differ from original A")
	}

	// Restore to A
	resRestored, err := app.RestoreVideoOriginal("restore-A", srcA.Path, resC.Revision)
	if err != nil {
		t.Fatalf("restore failed: %v", err)
	}
	if !resRestored.HasOriginal {
		t.Fatal("expected backup to remain valid after restore")
	}

	restoredBytes, err := os.ReadFile(srcA.Path)
	if err != nil {
		t.Fatalf("failed to read restored primary: %v", err)
	}
	if !bytes.Equal(restoredBytes, originalBytes) {
		t.Fatal("restored primary is not byte-identical to original A")
	}
	if resRestored.DurationMs != srcA.DurationMs {
		t.Fatalf("restored duration mismatch: got %d ms, want %d ms", resRestored.DurationMs, srcA.DurationMs)
	}

	restoredInfo, err := os.Stat(srcA.Path)
	if err != nil {
		t.Fatalf("failed to stat restored primary: %v", err)
	}
	if restoredInfo.ModTime().UnixNano() != origModTime.UnixNano() {
		t.Fatalf("restored mtime mismatch: got %v, want %v", restoredInfo.ModTime(), origModTime)
	}

	// Verify metadata survived without duplicates
	app.configMu.RLock()
	metaCount := len(app.config.VideoMetadata)
	meta := app.config.VideoMetadata[canonSrc]
	app.configMu.RUnlock()
	if metaCount != 1 {
		t.Fatalf("expected exactly 1 metadata entry, got %d", metaCount)
	}
	if meta.YouTubeTitle != "Keep This Title" || meta.Game != "Elden Ring" || meta.Description != "boss highlight" || meta.ContentType != "vod" {
		t.Fatalf("user metadata lost after restore: %+v", meta)
	}

	// Repeat restore (should be harmless no-op)
	resRepeat, err := app.RestoreVideoOriginal("restore-repeat", srcA.Path, resRestored.Revision)
	if err != nil {
		t.Fatalf("repeat restore failed: %v", err)
	}
	if resRepeat.Revision != resRestored.Revision || !resRepeat.HasOriginal {
		t.Fatalf("unexpected repeat restore result: %+v", resRepeat)
	}

	// Re-edit after restore
	resD, err := app.SaveVideoEdit("edit-D", EditRequest{
		Path:     srcA.Path,
		Revision: resRepeat.Revision,
		Mode:     "precise",
		Removed:  []EditRange{{StartMs: 2500, EndMs: 3000}},
	})
	if err != nil {
		t.Fatalf("re-edit after restore failed: %v", err)
	}
	if !resD.HasOriginal {
		t.Fatal("expected original backup to stay valid after re-edit")
	}

	app.configMu.RLock()
	metaCount = len(app.config.VideoMetadata)
	meta = app.config.VideoMetadata[canonSrc]
	app.configMu.RUnlock()
	if metaCount != 1 {
		t.Fatalf("expected still 1 metadata entry after re-edit, got %d", metaCount)
	}
	if meta.YouTubeTitle != "Keep This Title" || meta.Game != "Elden Ring" || meta.Description != "boss highlight" || meta.ContentType != "vod" {
		t.Fatalf("user metadata lost after re-edit: %+v", meta)
	}

	// Original backup must still verify cleanly
	wsDir, _, err := editOriginalWorkspaceForLookup(srcA.Path)
	if err != nil || wsDir == "" {
		t.Fatalf("expected valid edit workspace after re-edit, got wsDir=%q err=%v", wsDir, err)
	}
	manifest, found, err := readEditOriginalManifest(wsDir)
	if err != nil || !found {
		t.Fatalf("expected valid manifest after re-edit, found=%v err=%v", found, err)
	}
	digest, size, err := streamFileDigest(context.Background(), manifest.OriginalPath)
	if err != nil {
		t.Fatalf("failed to hash backup after re-edit: %v", err)
	}
	if size != int64(len(originalBytes)) || digest != sha256BytesHex(originalBytes) {
		t.Fatalf("immutable original backup was altered: size=%d digest=%s", size, digest)
	}
}
