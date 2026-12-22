package backend

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func setupEditSaveTestApp(t *testing.T, primaryContent []byte) (*App, string, EditSource) {
	t.Helper()
	app, tmpDir, _ := setupEditMetadataTestApp(t)
	videosDir := filepath.Join(tmpDir, "videos")
	if err := os.MkdirAll(videosDir, 0o755); err != nil {
		t.Fatalf("failed to create videos dir: %v", err)
	}
	app.configMu.Lock()
	app.config.Folders = []string{videosDir}
	app.configMu.Unlock()

	recordedAt := time.Date(2026, 4, 15, 12, 0, 0, 0, time.UTC)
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
		DurationMs:  10000,
		Size:        info.Size(),
		AudioTracks: 1,
	}
	return app, videosDir, src
}

func saveTestHooks(t *testing.T) {
	t.Helper()
	origInspect := editSaveInspectFn
	origFreeSpace := editFreeSpaceFn
	origPrecise := editRenderPreciseFn
	origFast := editRenderFastFn
	origVerify := editVerifyEditFn
	origEnsureOrig := editEnsureOriginalFn
	origCommit := editCommitEditFn
	t.Cleanup(func() {
		editSaveInspectFn = origInspect
		editFreeSpaceFn = origFreeSpace
		editRenderPreciseFn = origPrecise
		editRenderFastFn = origFast
		editVerifyEditFn = origVerify
		editEnsureOriginalFn = origEnsureOrig
		editCommitEditFn = origCommit
	})
}

func assertEditLeaseReleased(t *testing.T, app *App, path string) {
	t.Helper()
	rel, err := app.acquireEdit(path)
	if err != nil {
		t.Fatalf("expected edit lease to be released, got: %v", err)
	}
	rel()
}

func assertPrimaryUnchanged(t *testing.T, path string, want []byte) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("failed to read primary: %v", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("primary file was modified: got %q, want %q", string(got), string(want))
	}
}

func createShortMP4Fixture(t *testing.T, dest string) {
	t.Helper()
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}
	cmd := exec.Command(
		"ffmpeg", "-y", "-v", "error",
		"-f", "lavfi", "-i", "testsrc=size=160x120:rate=25:duration=3",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=3",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-g", "25",
		"-c:a", "aac", "-b:a", "128k",
		"-shortest",
		dest,
	)
	hideWindow(cmd)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("failed to create ffmpeg fixture: %v: %s", err, stderr.String())
	}
}

func TestSaveVideoEditRejectsInvalidAndGuardedRequests(t *testing.T) {
	primary := []byte("original-primary-bytes-0123456789")

	t.Run("no-op plan with empty removed ranges", func(t *testing.T) {
		saveTestHooks(t)
		app, _, src := setupEditSaveTestApp(t, primary)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		renderCalled := false
		editRenderPreciseFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
			renderCalled = true
			return nil
		}

		_, err := app.SaveVideoEdit("job-noop", EditRequest{
			Path:     src.Path,
			Revision: src.Revision,
			Mode:     "precise",
			Removed:  nil,
		})
		if err == nil {
			t.Fatal("expected error for empty removed ranges")
		}
		if renderCalled {
			t.Fatal("render worker should not run for empty removed ranges")
		}
		assertPrimaryUnchanged(t, src.Path, primary)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("stale revision", func(t *testing.T) {
		saveTestHooks(t)
		app, _, src := setupEditSaveTestApp(t, primary)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }

		_, err := app.SaveVideoEdit("job-stale", EditRequest{
			Path:     src.Path,
			Revision: "stale-revision-token",
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
		})
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "stale") {
			t.Fatalf("expected stale revision error, got: %v", err)
		}
		assertPrimaryUnchanged(t, src.Path, primary)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("active upload session blocks save", func(t *testing.T) {
		saveTestHooks(t)
		app, _, src := setupEditSaveTestApp(t, primary)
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

		_, err := app.SaveVideoEdit("job-upload", EditRequest{
			Path:     src.Path,
			Revision: src.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
		})
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "upload") {
			t.Fatalf("expected active upload error, got: %v", err)
		}
		assertPrimaryUnchanged(t, src.Path, primary)
	})

	t.Run("insufficient free space blocks save before render", func(t *testing.T) {
		saveTestHooks(t)
		app, _, src := setupEditSaveTestApp(t, primary)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) {
			return uint64(src.Size), nil // Need staged + rollback + original backup
		}
		renderCalled := false
		editRenderPreciseFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
			renderCalled = true
			return nil
		}

		_, err := app.SaveVideoEdit("job-space", EditRequest{
			Path:     src.Path,
			Revision: src.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
		})
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "space") {
			t.Fatalf("expected insufficient space error, got: %v", err)
		}
		if renderCalled {
			t.Fatal("render worker should not run when free space is insufficient")
		}
		assertPrimaryUnchanged(t, src.Path, primary)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("verification failure cleans staged file and never changes primary", func(t *testing.T) {
		saveTestHooks(t)
		app, _, src := setupEditSaveTestApp(t, primary)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }
		var stagedPath string
		editRenderPreciseFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
			stagedPath = dest
			return os.WriteFile(dest, []byte("rendered"), 0o600)
		}
		editVerifyEditFn = func(ctx context.Context, src EditSource, kept []EditRange, staged string) (VerifiedEdit, error) {
			return VerifiedEdit{}, errors.New("duration mismatch")
		}
		commitCalled := false
		editCommitEditFn = func(a *App, ctx context.Context, src EditSource, staged VerifiedEdit, original EditOriginal) (EditResult, error) {
			commitCalled = true
			return EditResult{}, nil
		}

		_, err := app.SaveVideoEdit("job-verify-fail", EditRequest{
			Path:     src.Path,
			Revision: src.Revision,
			Mode:     "precise",
			Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
		})
		if err == nil || !strings.Contains(err.Error(), "duration mismatch") {
			t.Fatalf("expected verification error, got: %v", err)
		}
		if commitCalled {
			t.Fatal("commitEdit must not be called when verification fails")
		}
		if stagedPath != "" {
			if _, statErr := os.Stat(stagedPath); !os.IsNotExist(statErr) {
				t.Fatalf("expected staged file %q to be removed on failure", stagedPath)
			}
		}
		assertPrimaryUnchanged(t, src.Path, primary)
		assertEditLeaseReleased(t, app, src.Path)
	})
}

func TestSaveVideoEditFastModeReturnsPreciseRequiredWithoutRetry(t *testing.T) {
	saveTestHooks(t)
	primary := []byte("original-primary-bytes-fast")
	app, _, src := setupEditSaveTestApp(t, primary)
	editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
	editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

	fastCalls := 0
	preciseCalls := 0
	editRenderFastFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
		fastCalls++
		return fmt.Errorf("%w: cut point is not an IDR keyframe", errPreciseRequired)
	}
	editRenderPreciseFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
		preciseCalls++
		return nil
	}

	_, err := app.SaveVideoEdit("job-fast-fallback", EditRequest{
		Path:     src.Path,
		Revision: src.Revision,
		Mode:     "fast",
		Removed:  []EditRange{{StartMs: 1500, EndMs: 3000}},
	})
	if err == nil {
		t.Fatal("expected precise-required error")
	}
	if !errors.Is(err, errPreciseRequired) {
		t.Fatalf("expected error wrapping errPreciseRequired, got: %v", err)
	}
	if fastCalls != 1 {
		t.Fatalf("expected 1 fast call, got %d", fastCalls)
	}
	if preciseCalls != 0 {
		t.Fatalf("must not silently retry in precise mode, got %d calls", preciseCalls)
	}
	assertPrimaryUnchanged(t, src.Path, primary)
	assertEditLeaseReleased(t, app, src.Path)
}

func TestSaveVideoEditCancellationAndCommitBarrier(t *testing.T) {
	t.Run("cancel during render stops before verify and commit", func(t *testing.T) {
		saveTestHooks(t)
		primary := []byte("primary-cancel-render")
		app, _, src := setupEditSaveTestApp(t, primary)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

		started := make(chan struct{})
		editRenderPreciseFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
			close(started)
			<-ctx.Done()
			return ctx.Err()
		}
		verifyCalled := false
		editVerifyEditFn = func(ctx context.Context, src EditSource, kept []EditRange, staged string) (VerifiedEdit, error) {
			verifyCalled = true
			return VerifiedEdit{}, nil
		}

		done := make(chan error, 1)
		go func() {
			_, err := app.SaveVideoEdit("job-cancel-render", EditRequest{
				Path:     src.Path,
				Revision: src.Revision,
				Mode:     "precise",
				Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
			})
			done <- err
		}()

		<-started
		if err := app.CancelEditJob("job-cancel-render"); err != nil {
			t.Fatalf("CancelEditJob failed during render: %v", err)
		}
		err := <-done
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled, got: %v", err)
		}
		if verifyCalled {
			t.Fatal("verify must not run after render cancellation")
		}
		assertPrimaryUnchanged(t, src.Path, primary)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("cancel during verify stops before backup and commit", func(t *testing.T) {
		saveTestHooks(t)
		primary := []byte("primary-cancel-verify")
		app, _, src := setupEditSaveTestApp(t, primary)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

		var mu sync.Mutex
		var events []EditProgress
		app.editProgressEmit = func(p EditProgress) {
			mu.Lock()
			events = append(events, p)
			mu.Unlock()
		}

		editRenderPreciseFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
			return os.WriteFile(dest, []byte("staged"), 0o600)
		}
		started := make(chan struct{})
		editVerifyEditFn = func(ctx context.Context, src EditSource, kept []EditRange, staged string) (VerifiedEdit, error) {
			close(started)
			<-ctx.Done()
			return VerifiedEdit{}, ctx.Err()
		}
		backupCalled := false
		editEnsureOriginalFn = func(ctx context.Context, src EditSource) (EditOriginal, error) {
			backupCalled = true
			return EditOriginal{}, nil
		}

		done := make(chan error, 1)
		go func() {
			_, err := app.SaveVideoEdit("job-cancel-verify", EditRequest{
				Path:     src.Path,
				Revision: src.Revision,
				Mode:     "precise",
				Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
			})
			done <- err
		}()

		<-started
		if err := app.CancelEditJob("job-cancel-verify"); err != nil {
			t.Fatalf("CancelEditJob failed during verify: %v", err)
		}
		err := <-done
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled, got: %v", err)
		}
		if backupCalled {
			t.Fatal("backup must not run after verify cancellation")
		}
		mu.Lock()
		defer mu.Unlock()
		sawVerify := false
		for _, ev := range events {
			if ev.JobID != "job-cancel-verify" || ev.Path != src.Path || ev.Revision != src.Revision {
				t.Fatalf("unscoped progress event: %+v", ev)
			}
			if ev.Stage == "verify" && ev.Cancellable {
				sawVerify = true
			}
		}
		if !sawVerify {
			t.Fatalf("expected cancellable verify progress event, got: %+v", events)
		}
		assertPrimaryUnchanged(t, src.Path, primary)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("cancel during backup stops before commit", func(t *testing.T) {
		saveTestHooks(t)
		primary := []byte("primary-cancel-backup")
		app, _, src := setupEditSaveTestApp(t, primary)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

		editRenderPreciseFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
			return os.WriteFile(dest, []byte("staged"), 0o600)
		}
		editVerifyEditFn = func(ctx context.Context, src EditSource, kept []EditRange, staged string) (VerifiedEdit, error) {
			return VerifiedEdit{Path: staged, DurationMs: 9000, Size: 6, Digest: "abc"}, nil
		}
		started := make(chan struct{})
		editEnsureOriginalFn = func(ctx context.Context, src EditSource) (EditOriginal, error) {
			close(started)
			<-ctx.Done()
			return EditOriginal{}, ctx.Err()
		}
		commitCalled := false
		editCommitEditFn = func(a *App, ctx context.Context, src EditSource, staged VerifiedEdit, original EditOriginal) (EditResult, error) {
			commitCalled = true
			return EditResult{}, nil
		}

		done := make(chan error, 1)
		go func() {
			_, err := app.SaveVideoEdit("job-cancel-backup", EditRequest{
				Path:     src.Path,
				Revision: src.Revision,
				Mode:     "precise",
				Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
			})
			done <- err
		}()

		<-started
		if err := app.CancelEditJob("job-cancel-backup"); err != nil {
			t.Fatalf("CancelEditJob failed during backup: %v", err)
		}
		err := <-done
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled, got: %v", err)
		}
		if commitCalled {
			t.Fatal("commit must not run after backup cancellation")
		}
		assertPrimaryUnchanged(t, src.Path, primary)
		assertEditLeaseReleased(t, app, src.Path)
	})

	t.Run("commit cannot be interrupted once barrier begins", func(t *testing.T) {
		saveTestHooks(t)
		primary := []byte("primary-commit-barrier")
		app, _, src := setupEditSaveTestApp(t, primary)
		editSaveInspectFn = func(a *App, path string) (EditSource, error) { return src, nil }
		editFreeSpaceFn = func(dir string) (uint64, error) { return 1 << 30, nil }

		editRenderPreciseFn = func(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
			return os.WriteFile(dest, []byte("staged"), 0o600)
		}
		editVerifyEditFn = func(ctx context.Context, src EditSource, kept []EditRange, staged string) (VerifiedEdit, error) {
			return VerifiedEdit{Path: staged, DurationMs: 9000, Size: 6, Digest: "abc"}, nil
		}
		editEnsureOriginalFn = func(ctx context.Context, src EditSource) (EditOriginal, error) {
			return EditOriginal{Path: "orig.mp4", Digest: "orig", SourcePath: src.Path, PrimaryRevision: src.Revision, Size: src.Size, RecordedNs: 1}, nil
		}
		inCommit := make(chan struct{})
		releaseCommit := make(chan struct{})
		editCommitEditFn = func(a *App, ctx context.Context, src EditSource, staged VerifiedEdit, original EditOriginal) (EditResult, error) {
			if err := beginEditCommit(ctx); err != nil {
				return EditResult{}, err
			}
			close(inCommit)
			<-releaseCommit
			return EditResult{Path: src.Path, Revision: "new-rev", DurationMs: 9000, Size: 6, HasOriginal: true}, nil
		}

		resCh := make(chan struct {
			res EditResult
			err error
		}, 1)
		go func() {
			res, err := app.SaveVideoEdit("job-commit", EditRequest{
				Path:     src.Path,
				Revision: src.Revision,
				Mode:     "precise",
				Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
			})
			resCh <- struct {
				res EditResult
				err error
			}{res: res, err: err}
		}()

		<-inCommit
		if err := app.CancelEditJob("job-commit"); err == nil {
			t.Fatal("expected CancelEditJob to be rejected during commit")
		}
		close(releaseCommit)
		out := <-resCh
		if out.err != nil {
			t.Fatalf("SaveVideoEdit failed: %v", out.err)
		}
		if out.res.Revision != "new-rev" || !out.res.HasOriginal {
			t.Fatalf("unexpected EditResult: %+v", out.res)
		}
		assertEditLeaseReleased(t, app, src.Path)
	})
}

func TestSaveVideoEditEndToEndFFmpegFixture(t *testing.T) {
	app, tmpDir, _ := setupEditMetadataTestApp(t)
	videosDir := filepath.Join(tmpDir, "videos")
	if err := os.MkdirAll(videosDir, 0o755); err != nil {
		t.Fatalf("failed to create videos dir: %v", err)
	}
	app.configMu.Lock()
	app.config.Folders = []string{videosDir}
	app.configMu.Unlock()

	srcPath := filepath.Join(videosDir, "clip.mp4")
	createShortMP4Fixture(t, srcPath)

	src, err := app.InspectEditSource(srcPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}
	origBytes, err := os.ReadFile(src.Path)
	if err != nil {
		t.Fatalf("failed to read original fixture: %v", err)
	}

	var mu sync.Mutex
	var events []EditProgress
	app.editProgressEmit = func(p EditProgress) {
		mu.Lock()
		events = append(events, p)
		mu.Unlock()
	}

	res, err := app.SaveVideoEdit("job-e2e", EditRequest{
		Path:     src.Path,
		Revision: src.Revision,
		Mode:     "precise",
		Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
	})
	if err != nil {
		t.Fatalf("SaveVideoEdit end-to-end failed: %v", err)
	}
	if res.Path != src.Path {
		t.Fatalf("unexpected path: got %q, want %q", res.Path, src.Path)
	}
	if res.Revision == "" || res.Revision == src.Revision {
		t.Fatalf("expected new revision, got %q (old %q)", res.Revision, src.Revision)
	}
	if !res.HasOriginal {
		t.Fatal("expected HasOriginal to be true")
	}
	if res.DurationMs < 1800 || res.DurationMs > 2200 {
		t.Fatalf("unexpected edited duration: %dms", res.DurationMs)
	}

	info, err := os.Stat(src.Path)
	if err != nil {
		t.Fatalf("failed to stat edited primary: %v", err)
	}
	if res.Size != info.Size() {
		t.Fatalf("result size %d does not match file size %d", res.Size, info.Size())
	}

	// Verify only the single primary video file exists in the library folder (no duplicate entry).
	entries, err := os.ReadDir(videosDir)
	if err != nil {
		t.Fatalf("failed to read videos dir: %v", err)
	}
	videoCount := 0
	for _, entry := range entries {
		if !entry.IsDir() && strings.EqualFold(filepath.Ext(entry.Name()), ".mp4") {
			videoCount++
		}
	}
	if videoCount != 1 {
		t.Fatalf("expected 1 primary video file, found %d", videoCount)
	}

	// Verify preserved original backup is byte-identical to the pre-edit recording.
	origInfo, found, err := lookupEditOriginal(EditSource{Path: res.Path, Revision: res.Revision})
	if err != nil || !found {
		t.Fatalf("expected original backup to be present: found=%v err=%v", found, err)
	}
	backupBytes, err := os.ReadFile(origInfo.Path)
	if err != nil {
		t.Fatalf("failed to read original backup: %v", err)
	}
	if !bytes.Equal(backupBytes, origBytes) {
		t.Fatal("original backup bytes do not match pre-edit recording")
	}

	// Verify scoped progress events include render, verify, backup, and commit stages.
	mu.Lock()
	defer mu.Unlock()
	stages := make(map[string]bool)
	for _, ev := range events {
		if ev.JobID != "job-e2e" || ev.Path != src.Path || ev.Revision != src.Revision {
			t.Fatalf("unscoped progress event: %+v", ev)
		}
		stages[ev.Stage] = true
	}
	for _, wantStage := range []string{"render", "verify", "backup", "commit"} {
		if !stages[wantStage] {
			t.Fatalf("missing expected progress stage %q in events: %+v", wantStage, events)
		}
	}

	assertEditLeaseReleased(t, app, src.Path)
}
