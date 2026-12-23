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

type editTxFixture struct {
	app        *App
	videosDir  string
	srcPath    string
	wsDir      string
	recordedAt time.Time
	src        EditSource
	original   EditOriginal
	staged     VerifiedEdit
}

func setupEditTxFixture(t *testing.T, primaryContent, stagedContent []byte, durationMs int64) editTxFixture {
	t.Helper()
	app, tmpDir, _ := setupEditMetadataTestApp(t)
	videosDir := filepath.Join(tmpDir, "videos")
	if err := os.MkdirAll(videosDir, 0o755); err != nil {
		t.Fatalf("failed to create videos dir: %v", err)
	}

	recordedAt := time.Date(2026, 4, 10, 15, 30, 0, 0, time.UTC)
	srcPath := filepath.Join(videosDir, "recording.mp4")
	if err := os.WriteFile(srcPath, primaryContent, 0o644); err != nil {
		t.Fatalf("failed to write primary: %v", err)
	}
	if err := os.Chtimes(srcPath, recordedAt, recordedAt); err != nil {
		t.Fatalf("failed to set primary mtime: %v", err)
	}

	canonSrc, err := canonicalizePath(srcPath)
	if err != nil {
		t.Fatalf("failed to canonicalize source: %v", err)
	}
	info, err := os.Stat(canonSrc)
	if err != nil {
		t.Fatalf("failed to stat primary: %v", err)
	}

	src := EditSource{
		Path:        canonSrc,
		Revision:    editSourceRevision(canonSrc, info.Size(), info.ModTime().UnixNano()),
		DurationMs:  120000,
		Size:        info.Size(),
		AudioTracks: 1,
	}

	original, err := ensureEditOriginal(context.Background(), src)
	if err != nil {
		t.Fatalf("ensureEditOriginal failed: %v", err)
	}

	wsDir, err := editWorkspace(canonSrc)
	if err != nil {
		t.Fatalf("editWorkspace failed: %v", err)
	}

	stagedPath := filepath.Join(wsDir, "staged-candidate.mp4")
	if err := os.WriteFile(stagedPath, stagedContent, 0o644); err != nil {
		t.Fatalf("failed to write staged: %v", err)
	}
	digest, size, err := streamFileDigest(context.Background(), stagedPath)
	if err != nil {
		t.Fatalf("failed to hash staged: %v", err)
	}

	staged := VerifiedEdit{
		Path:       stagedPath,
		DurationMs: durationMs,
		Size:       size,
		Digest:     digest,
	}

	return editTxFixture{
		app:        app,
		videosDir:  videosDir,
		srcPath:    canonSrc,
		wsDir:      wsDir,
		recordedAt: recordedAt,
		src:        src,
		original:   original,
		staged:     staged,
	}
}

func makeStagedInWorkspace(t *testing.T, wsDir, name string, content []byte, durationMs int64) VerifiedEdit {
	t.Helper()
	stagedPath := filepath.Join(wsDir, name)
	if err := os.WriteFile(stagedPath, content, 0o644); err != nil {
		t.Fatalf("failed to write staged file: %v", err)
	}
	digest, size, err := streamFileDigest(context.Background(), stagedPath)
	if err != nil {
		t.Fatalf("failed to hash staged file: %v", err)
	}
	return VerifiedEdit{
		Path:       stagedPath,
		DurationMs: durationMs,
		Size:       size,
		Digest:     digest,
	}
}

func listVisibleMainFiles(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir failed: %v", err)
	}
	var files []string
	for _, e := range entries {
		if e.Name() == reservedEditDirName {
			continue
		}
		files = append(files, e.Name())
	}
	return files
}

func assertFileBytes(t *testing.T, path string, want []byte) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile(%q) failed: %v", path, err)
	}
	if string(got) != string(want) {
		t.Fatalf("file %q contents = %q, want %q", filepath.Base(path), got, want)
	}
}

func runCommitInJob(app *App, src EditSource, staged VerifiedEdit, original EditOriginal) (EditResult, error) {
	var res EditResult
	err := app.runEditJob("job-commit", src, "verify", func(ctx context.Context, _ func(int)) error {
		var commitErr error
		res, commitErr = app.commitEdit(ctx, src, staged, original)
		return commitErr
	})
	return res, err
}

func TestCommitEdit_ResultJSONTags(t *testing.T) {
	res := EditResult{
		Path:        "C:\\videos\\clip.mp4",
		Revision:    "rev-1",
		DurationMs:  45000,
		Size:        1234,
		HasOriginal: true,
	}
	raw, err := json.Marshal(res)
	if err != nil {
		t.Fatalf("Marshal failed: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("Unmarshal failed: %v", err)
	}
	for _, key := range []string{"path", "revision", "durationMs", "size", "hasOriginal"} {
		if _, ok := parsed[key]; !ok {
			t.Fatalf("expected JSON key %q in %s", key, string(raw))
		}
	}
}

func TestCommitEdit_FirstAndSecondSavePreserveNameAndOriginal(t *testing.T) {
	origBytes := []byte("original-full-recording-bytes")
	edit1Bytes := []byte("first-verified-edit-bytes")
	edit2Bytes := []byte("second-verified-edit-bytes-longer")

	fx := setupEditTxFixture(t, origBytes, edit1Bytes, 90000)
	fx.app.config.VideoMetadata[fx.srcPath] = VideoMeta{
		Game:         "Hades",
		YouTubeTitle: "Hades Run",
		Episode:      3,
		DurationSecs: 120,
		ContentType:  "vod",
	}

	release, err := fx.app.acquireEdit(fx.srcPath)
	if err != nil {
		t.Fatalf("acquireEdit failed: %v", err)
	}
	defer release()

	// First save
	res1, err := runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
	if err != nil {
		t.Fatalf("first commitEdit failed: %v", err)
	}
	if !res1.HasOriginal {
		t.Fatalf("expected HasOriginal=true on first save")
	}
	if res1.Path != fx.srcPath {
		t.Fatalf("path = %q, want %q", res1.Path, fx.srcPath)
	}
	if res1.DurationMs != 90000 || res1.Size != int64(len(edit1Bytes)) {
		t.Fatalf("unexpected first result: %+v", res1)
	}
	if res1.Revision == "" || res1.Revision == fx.src.Revision {
		t.Fatalf("expected new revision after first save, got %q", res1.Revision)
	}

	assertFileBytes(t, fx.srcPath, edit1Bytes)
	assertFileBytes(t, fx.original.Path, origBytes)
	if files := listVisibleMainFiles(t, fx.videosDir); len(files) != 1 || files[0] != "recording.mp4" {
		t.Fatalf("expected single visible main file [recording.mp4], got %v", files)
	}
	info1, err := os.Stat(fx.srcPath)
	if err != nil {
		t.Fatalf("stat after edit1 failed: %v", err)
	}
	if info1.ModTime().UnixNano() != fx.recordedAt.UnixNano() {
		t.Fatalf("mtime changed after edit1: got %v, want %v", info1.ModTime(), fx.recordedAt)
	}
	if meta := fx.app.config.VideoMetadata[fx.srcPath]; meta.DurationSecs != 90 || meta.Game != "Hades" || meta.Episode != 3 {
		t.Fatalf("unexpected metadata after edit1: %+v", meta)
	}
	if _, err := os.Lstat(filepath.Join(fx.wsDir, editCommitJournalFile)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected journal to be cleaned up after completion, got err=%v", err)
	}

	// Second save against the new primary revision
	src2 := EditSource{
		Path:        fx.srcPath,
		Revision:    res1.Revision,
		DurationMs:  res1.DurationMs,
		Size:        res1.Size,
		AudioTracks: 1,
		HasOriginal: true,
	}
	original2, err := ensureEditOriginal(context.Background(), src2)
	if err != nil {
		t.Fatalf("ensureEditOriginal for second save failed: %v", err)
	}
	staged2 := makeStagedInWorkspace(t, fx.wsDir, "staged-candidate-2.mp4", edit2Bytes, 60000)

	res2, err := runCommitInJob(fx.app, src2, staged2, original2)
	if err != nil {
		t.Fatalf("second commitEdit failed: %v", err)
	}
	if !res2.HasOriginal || res2.DurationMs != 60000 || res2.Size != int64(len(edit2Bytes)) {
		t.Fatalf("unexpected second result: %+v", res2)
	}
	assertFileBytes(t, fx.srcPath, edit2Bytes)
	assertFileBytes(t, fx.original.Path, origBytes)
	if files := listVisibleMainFiles(t, fx.videosDir); len(files) != 1 || files[0] != "recording.mp4" {
		t.Fatalf("expected single visible main file [recording.mp4], got %v", files)
	}
	if meta := fx.app.config.VideoMetadata[fx.srcPath]; meta.DurationSecs != 60 || meta.YouTubeTitle != "Hades Run" {
		t.Fatalf("unexpected metadata after edit2: %+v", meta)
	}
}

func TestCommitEdit_SecondSaveRollbackRestoresFirstEditNotOriginal(t *testing.T) {
	origBytes := []byte("original-full-recording")
	edit1Bytes := []byte("first-working-edit")
	edit2Bytes := []byte("second-edit-that-fails")

	fx := setupEditTxFixture(t, origBytes, edit1Bytes, 90000)
	fx.app.config.VideoMetadata[fx.srcPath] = VideoMeta{
		Game:         "Celeste",
		DurationSecs: 120,
		ContentType:  "vod",
	}

	res1, err := runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
	if err != nil {
		t.Fatalf("first commitEdit failed: %v", err)
	}

	src2 := EditSource{
		Path:        fx.srcPath,
		Revision:    res1.Revision,
		DurationMs:  res1.DurationMs,
		Size:        res1.Size,
		AudioTracks: 1,
		HasOriginal: true,
	}
	original2, err := ensureEditOriginal(context.Background(), src2)
	if err != nil {
		t.Fatalf("ensureEditOriginal for second save failed: %v", err)
	}
	staged2 := makeStagedInWorkspace(t, fx.wsDir, "staged-candidate-2.mp4", edit2Bytes, 45000)

	origManifestFn := editUpdateManifestRevFn
	editUpdateManifestRevFn = func(_, _, _ string) error {
		return errors.New("injected manifest update failure")
	}
	t.Cleanup(func() { editUpdateManifestRevFn = origManifestFn })

	_, err = runCommitInJob(fx.app, src2, staged2, original2)
	if err == nil {
		t.Fatalf("expected second commitEdit to fail")
	}

	assertFileBytes(t, fx.srcPath, edit1Bytes)
	assertFileBytes(t, fx.original.Path, origBytes)
	if meta := fx.app.config.VideoMetadata[fx.srcPath]; meta.DurationSecs != 90 {
		t.Fatalf("expected metadata rolled back to 90s, got %+v", meta)
	}
}

func TestCommitEdit_RejectsCancelledBeforeBarrier(t *testing.T) {
	origBytes := []byte("primary-bytes")
	fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	_, err := fx.app.commitEdit(ctx, fx.src, fx.staged, fx.original)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
	assertFileBytes(t, fx.srcPath, origBytes)
}

func TestCommitEdit_RejectsChangedRevisionAndStaleManifest(t *testing.T) {
	t.Run("changed source revision", func(t *testing.T) {
		origBytes := []byte("primary-bytes-v1")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)

		changedBytes := []byte("primary-bytes-changed-concurrently")
		if err := os.WriteFile(fx.srcPath, changedBytes, 0o644); err != nil {
			t.Fatalf("failed to mutate primary: %v", err)
		}

		_, err := runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
		if err == nil {
			t.Fatalf("expected error on changed source revision")
		}
		assertFileBytes(t, fx.srcPath, changedBytes)
	})

	t.Run("stale manifest primary revision", func(t *testing.T) {
		origBytes := []byte("primary-bytes-v1")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)

		manifestPath := filepath.Join(fx.wsDir, editOriginalManifestFile)
		m, found, err := readEditOriginalManifest(fx.wsDir)
		if err != nil || !found {
			t.Fatalf("failed to read manifest: found=%v err=%v", found, err)
		}
		m.PrimaryRevision = "stale-revision-token"
		if err := writeManifestAtomic(manifestPath, m); err != nil {
			t.Fatalf("failed to rewrite manifest: %v", err)
		}

		_, err = runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
		if err == nil {
			t.Fatalf("expected error on stale manifest revision")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
	})
}

func TestCommitEdit_RejectsStagedSymlinkAndSameIdentity(t *testing.T) {
	t.Run("staged symlink", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-real-bytes"), 50000)
		linkPath := filepath.Join(fx.wsDir, "staged-link.mp4")
		if err := os.Symlink(fx.staged.Path, linkPath); err != nil {
			t.Skipf("symlinks unavailable in this environment: %v", err)
		}
		stagedLink := fx.staged
		stagedLink.Path = linkPath

		_, err := runCommitInJob(fx.app, fx.src, stagedLink, fx.original)
		if err == nil {
			t.Fatalf("expected staged symlink to be rejected")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
	})

	t.Run("staged points to source", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)
		digest, size, err := streamFileDigest(context.Background(), fx.srcPath)
		if err != nil {
			t.Fatalf("hash failed: %v", err)
		}
		stagedSame := VerifiedEdit{
			Path:       fx.srcPath,
			DurationMs: 50000,
			Size:       size,
			Digest:     digest,
		}

		_, err = runCommitInJob(fx.app, fx.src, stagedSame, fx.original)
		if err == nil {
			t.Fatalf("expected staged==source to be rejected")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
	})

	t.Run("staged digest mismatch", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)
		badStaged := fx.staged
		badStaged.Digest = strings.Repeat("0", 64)

		_, err := runCommitInJob(fx.app, fx.src, badStaged, fx.original)
		if err == nil {
			t.Fatalf("expected staged digest mismatch to be rejected")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
	})

	t.Run("original digest mismatch", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)
		badOrig := fx.original
		badOrig.Digest = strings.Repeat("a", 64)

		_, err := runCommitInJob(fx.app, fx.src, fx.staged, badOrig)
		if err == nil {
			t.Fatalf("expected original digest mismatch to be rejected")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
	})
}

func TestCommitEdit_FailureInjectionJournalReplaceConfigAndIncompleteRollback(t *testing.T) {
	t.Run("journal write failure (full disk)", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)

		origJournalFn := editWriteJournalFn
		editWriteJournalFn = func(_ string, _ editCommitJournal) error {
			return errors.New("no space left on device")
		}
		t.Cleanup(func() { editWriteJournalFn = origJournalFn })

		_, err := runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
		if err == nil {
			t.Fatalf("expected journal write failure")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
	})

	t.Run("rename failure leaves previous primary intact", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)

		origReplaceFn := editReplaceFileFn
		editReplaceFileFn = func(_, _ string) error {
			return errors.New("sharing violation: file is in use by another process")
		}
		t.Cleanup(func() { editReplaceFileFn = origReplaceFn })

		_, err := runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
		if err == nil {
			t.Fatalf("expected replace failure")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
		assertFileBytes(t, fx.original.Path, origBytes)
	})

	t.Run("config save failure rolls back primary and metadata", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)
		fx.app.config.VideoMetadata[fx.srcPath] = VideoMeta{
			Game:         "Portal",
			DurationSecs: 120,
			ContentType:  "vod",
		}

		// Point configPath to a directory so real saveConfig fails.
		badConfigDir := filepath.Join(filepath.Dir(fx.app.configPath), "config-is-a-dir")
		if err := os.MkdirAll(badConfigDir, 0o755); err != nil {
			t.Fatalf("mkdir failed: %v", err)
		}
		fx.app.configPath = badConfigDir

		_, err := runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
		if err == nil {
			t.Fatalf("expected config save failure")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
		if meta := fx.app.config.VideoMetadata[fx.srcPath]; meta.DurationSecs != 120 {
			t.Fatalf("expected metadata rolled back to 120s, got %+v", meta)
		}
	})

	t.Run("incomplete rollback preserves journal and rollback copy", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		stagedBytes := []byte("staged-bytes")
		fx := setupEditTxFixture(t, origBytes, stagedBytes, 50000)

		origRefreshFn := editRefreshMediaFn
		editRefreshMediaFn = func(_ *App, _ string, _, _ int64) error {
			return errors.New("injected metadata failure")
		}
		t.Cleanup(func() { editRefreshMediaFn = origRefreshFn })

		origReplaceFn := editReplaceFileFn
		replaceCalls := 0
		editReplaceFileFn = func(src, dst string) error {
			replaceCalls++
			if replaceCalls == 1 {
				return origReplaceFn(src, dst)
			}
			return errors.New("injected rollback replace failure")
		}
		t.Cleanup(func() { editReplaceFileFn = origReplaceFn })

		_, err := runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
		if err == nil {
			t.Fatalf("expected error on incomplete rollback")
		}
		if !strings.Contains(strings.ToLower(err.Error()), "rollback") {
			t.Fatalf("expected rollback error message, got %v", err)
		}

		journalPath := filepath.Join(fx.wsDir, editCommitJournalFile)
		raw, readErr := os.ReadFile(journalPath)
		if readErr != nil {
			t.Fatalf("expected journal to be preserved on incomplete rollback: %v", readErr)
		}
		var j editCommitJournal
		if unmarshalErr := json.Unmarshal(raw, &j); unmarshalErr != nil {
			t.Fatalf("journal JSON invalid: %v", unmarshalErr)
		}
		if j.Phase != editJournalPhaseRollbackIncomplete {
			t.Fatalf("journal phase = %q, want %q", j.Phase, editJournalPhaseRollbackIncomplete)
		}
		if _, statErr := os.Stat(j.RollbackPath); statErr != nil {
			t.Fatalf("expected rollback copy %q to be preserved: %v", j.RollbackPath, statErr)
		}
		assertFileBytes(t, j.RollbackPath, origBytes)
		assertFileBytes(t, fx.original.Path, origBytes)
	})

	t.Run("existing incomplete journal blocks new commit", func(t *testing.T) {
		origBytes := []byte("primary-bytes")
		fx := setupEditTxFixture(t, origBytes, []byte("staged-bytes"), 50000)
		journalPath := filepath.Join(fx.wsDir, editCommitJournalFile)
		if err := os.WriteFile(journalPath, []byte(`{"version":1,"phase":"replacing"}`), 0o600); err != nil {
			t.Fatalf("failed to seed journal: %v", err)
		}

		_, err := runCommitInJob(fx.app, fx.src, fx.staged, fx.original)
		if err == nil {
			t.Fatalf("expected existing journal to block commit")
		}
		assertFileBytes(t, fx.srcPath, origBytes)
	})
}
