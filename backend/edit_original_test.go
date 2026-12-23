package backend

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func makeStubEditSource(t *testing.T, path string, data []byte) EditSource {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
	canon, err := canonicalizePath(path)
	if err != nil {
		t.Fatalf("canonicalize %s: %v", path, err)
	}
	info, err := os.Stat(canon)
	if err != nil {
		t.Fatalf("stat %s: %v", canon, err)
	}
	return EditSource{
		Path:       canon,
		Revision:   editSourceRevision(canon, info.Size(), info.ModTime().UnixNano()),
		DurationMs: 1000,
		Size:       info.Size(),
	}
}

func TestEditOriginal_FirstSecondAndRestorePreserveOriginalBytes(t *testing.T) {
	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	videoPath := filepath.Join(libDir, "session.mp4")

	originalBytes := []byte("full-original-recording-payload-0123456789")
	firstSrc := makeStubEditSource(t, videoPath, originalBytes)

	// Without any backup folder configured, lookup reports no original and creates no workspace.
	if _, found, err := lookupEditOriginal(firstSrc); err != nil || found {
		t.Fatalf("expected no original before first edit, got found=%v err=%v", found, err)
	}
	if _, err := os.Stat(filepath.Join(libDir, reservedEditDirName)); !os.IsNotExist(err) {
		t.Fatalf("expected lookupEditOriginal not to create %s, err=%v", reservedEditDirName, err)
	}

	// First edit creates the immutable original backup and manifest.
	orig1, err := ensureEditOriginal(context.Background(), firstSrc)
	if err != nil {
		t.Fatalf("first ensureEditOriginal failed: %v", err)
	}
	if orig1.Digest != sha256Hex(originalBytes) {
		t.Fatalf("digest mismatch: got %s want %s", orig1.Digest, sha256Hex(originalBytes))
	}
	if orig1.Size != int64(len(originalBytes)) {
		t.Fatalf("size mismatch: got %d want %d", orig1.Size, len(originalBytes))
	}
	if orig1.SourcePath != firstSrc.Path {
		t.Fatalf("sourcePath mismatch: got %q want %q", orig1.SourcePath, firstSrc.Path)
	}
	if orig1.PrimaryRevision != firstSrc.Revision {
		t.Fatalf("primaryRevision mismatch: got %q want %q", orig1.PrimaryRevision, firstSrc.Revision)
	}
	if orig1.RecordedNs == 0 {
		t.Fatalf("expected non-zero RecordedNs")
	}
	if !isEditInternal(orig1.Path) {
		t.Fatalf("expected backup path %q to be inside %s", orig1.Path, reservedEditDirName)
	}

	// Simulate first Save replacing the primary with edited bytes and advancing primary revision.
	edited1Bytes := []byte("edited-once-shorter")
	secondSrc := makeStubEditSource(t, videoPath, edited1Bytes)
	future1 := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(videoPath, future1, future1); err != nil {
		t.Fatalf("chtimes edited1: %v", err)
	}
	info1, err := os.Stat(secondSrc.Path)
	if err != nil {
		t.Fatalf("stat edited1: %v", err)
	}
	secondSrc.Revision = editSourceRevision(secondSrc.Path, info1.Size(), info1.ModTime().UnixNano())
	secondSrc.Size = info1.Size()

	if err := updateEditOriginalPrimaryRevision(secondSrc.Path, firstSrc.Revision, secondSrc.Revision); err != nil {
		t.Fatalf("updateEditOriginalPrimaryRevision failed: %v", err)
	}

	// Second edit reuses the exact same immutable original bytes.
	orig2, err := ensureEditOriginal(context.Background(), secondSrc)
	if err != nil {
		t.Fatalf("second ensureEditOriginal failed: %v", err)
	}
	if orig2.Path != orig1.Path || orig2.Digest != orig1.Digest || orig2.Size != orig1.Size || orig2.RecordedNs != orig1.RecordedNs {
		t.Fatalf("second edit did not reuse immutable original: got %+v want %+v", orig2, orig1)
	}
	if orig2.PrimaryRevision != secondSrc.Revision {
		t.Fatalf("expected updated primaryRevision %q, got %q", secondSrc.Revision, orig2.PrimaryRevision)
	}

	// Lookup on the edited primary succeeds and points to the untouched full original.
	lookedUp, found, err := lookupEditOriginal(secondSrc)
	if err != nil || !found {
		t.Fatalf("lookupEditOriginal after edit failed: found=%v err=%v", found, err)
	}
	if lookedUp.Path != orig1.Path {
		t.Fatalf("lookup returned %q, want %q", lookedUp.Path, orig1.Path)
	}

	// Backup bytes remain identical to the first full recording.
	gotBackup, err := os.ReadFile(orig2.Path)
	if err != nil {
		t.Fatalf("read backup: %v", err)
	}
	if string(gotBackup) != string(originalBytes) {
		t.Fatalf("backup bytes altered: got %q want %q", string(gotBackup), string(originalBytes))
	}
}

func TestEditOriginal_RejectsDifferentFileWithSameName(t *testing.T) {
	tmp := t.TempDir()
	videoPath := filepath.Join(tmp, "library", "clip.mp4")

	origSrc := makeStubEditSource(t, videoPath, []byte("original-video-content"))
	orig, err := ensureEditOriginal(context.Background(), origSrc)
	if err != nil {
		t.Fatalf("ensureEditOriginal failed: %v", err)
	}

	// Replace clip.mp4 externally with a completely different file of the same name.
	replacementBytes := []byte("unrelated-new-recording-with-same-name")
	if err := os.WriteFile(videoPath, replacementBytes, 0o644); err != nil {
		t.Fatalf("overwrite clip.mp4: %v", err)
	}
	future := time.Now().Add(3 * time.Second)
	if err := os.Chtimes(videoPath, future, future); err != nil {
		t.Fatalf("chtimes replacement: %v", err)
	}
	info, err := os.Stat(origSrc.Path)
	if err != nil {
		t.Fatalf("stat replacement: %v", err)
	}
	foreignSrc := EditSource{
		Path:       origSrc.Path,
		Revision:   editSourceRevision(origSrc.Path, info.Size(), info.ModTime().UnixNano()),
		DurationMs: 2000,
		Size:       info.Size(),
	}

	if _, _, err := lookupEditOriginal(foreignSrc); err == nil {
		t.Fatal("expected lookupEditOriginal to reject different file with same name")
	}
	if _, err := ensureEditOriginal(context.Background(), foreignSrc); err == nil {
		t.Fatal("expected ensureEditOriginal to reject different file with same name")
	}

	// Original backup must remain intact.
	gotBackup, err := os.ReadFile(orig.Path)
	if err != nil || string(gotBackup) != "original-video-content" {
		t.Fatalf("original backup was modified or removed: err=%v got=%q", err, string(gotBackup))
	}
}

func TestEditOriginal_CorruptionAndMissingBackupSurfaceIntegrityErrors(t *testing.T) {
	tmp := t.TempDir()
	videoPath := filepath.Join(tmp, "library", "corrupt.mp4")

	origBytes := []byte("authentic-original-bytes")
	src := makeStubEditSource(t, videoPath, origBytes)
	orig, err := ensureEditOriginal(context.Background(), src)
	if err != nil {
		t.Fatalf("ensureEditOriginal failed: %v", err)
	}

	// Flip a byte while preserving exact file size (metadata check passes, digest check fails).
	corrupted := append([]byte(nil), origBytes...)
	corrupted[0] ^= 0xff
	if err := os.WriteFile(orig.Path, corrupted, 0o644); err != nil {
		t.Fatalf("corrupt backup: %v", err)
	}

	if _, err := ensureEditOriginal(context.Background(), src); err == nil {
		t.Fatal("expected ensureEditOriginal to detect byte corruption")
	} else if !strings.Contains(strings.ToLower(err.Error()), "integrity") && !strings.Contains(strings.ToLower(err.Error()), "digest") {
		t.Errorf("expected actionable integrity error, got: %v", err)
	}

	// Remove the backup file altogether: both lookup and ensure must fail with integrity error.
	if err := os.Remove(orig.Path); err != nil {
		t.Fatalf("remove backup: %v", err)
	}
	if _, _, err := lookupEditOriginal(src); err == nil {
		t.Fatal("expected lookupEditOriginal to fail when backup is missing")
	}
	if _, err := ensureEditOriginal(context.Background(), src); err == nil {
		t.Fatal("expected ensureEditOriginal to fail when backup is missing")
	}
}

func TestEditOriginal_CancelledContextLeavesPrimaryAndWorkspaceClean(t *testing.T) {
	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	videoPath := filepath.Join(libDir, "cancel.mp4")

	origBytes := []byte("untouched-primary-recording")
	src := makeStubEditSource(t, videoPath, origBytes)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if _, err := ensureEditOriginal(ctx, src); err == nil {
		t.Fatal("expected error for cancelled context")
	}

	gotPrimary, err := os.ReadFile(videoPath)
	if err != nil || string(gotPrimary) != string(origBytes) {
		t.Fatalf("primary file was altered after cancellation: err=%v got=%q", err, string(gotPrimary))
	}

	// Manifest must not have been written.
	wsDir, err := editWorkspace(src.Path)
	if err == nil {
		if _, statErr := os.Stat(filepath.Join(wsDir, editOriginalManifestFile)); !os.IsNotExist(statErr) {
			t.Fatalf("expected no manifest after cancellation, stat err=%v", statErr)
		}
	}
}

func TestEditOriginal_RejectsSymlinkBackup(t *testing.T) {
	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	videoPath := filepath.Join(libDir, "linkcheck.mp4")
	outsideFile := filepath.Join(tmp, "outside.mp4")

	origBytes := []byte("safe-original")
	src := makeStubEditSource(t, videoPath, origBytes)
	orig, err := ensureEditOriginal(context.Background(), src)
	if err != nil {
		t.Fatalf("ensureEditOriginal failed: %v", err)
	}
	if err := os.WriteFile(outsideFile, origBytes, 0o644); err != nil {
		t.Fatalf("write outside: %v", err)
	}

	if err := os.Remove(orig.Path); err != nil {
		t.Fatalf("remove backup: %v", err)
	}
	if err := os.Symlink(outsideFile, orig.Path); err != nil {
		if runtime.GOOS == "windows" {
			t.Skipf("symlink creation unavailable without elevation on Windows: %v", err)
		}
		t.Fatalf("symlink failed: %v", err)
	}

	if _, _, err := lookupEditOriginal(src); err == nil {
		t.Fatal("expected lookupEditOriginal to reject symlinked backup")
	}
	if _, err := ensureEditOriginal(context.Background(), src); err == nil {
		t.Fatal("expected ensureEditOriginal to reject symlinked backup")
	}
}

func TestInspectEditSource_OriginalBackupHasOriginalFlag(t *testing.T) {
	requireFFmpegTools(t)
	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "library")
	videoPath := filepath.Join(libRoot, "inspect_orig.mp4")

	makeFixtureMedia(t, videoPath,
		"-f", "lavfi", "-i", "color=c=black:s=160x90:r=10:d=1",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-an",
	)

	app := NewTestApp(filepath.Join(tmp, "cache"))
	app.config.Folders = []string{libRoot}
	// Explicitly ensure no folder backup is configured.
	app.config.BackupFolder = ""

	before, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource before backup failed: %v", err)
	}
	if before.HasOriginal {
		t.Fatalf("expected HasOriginal=false before backup")
	}

	if _, err := ensureEditOriginal(context.Background(), before); err != nil {
		t.Fatalf("ensureEditOriginal failed: %v", err)
	}

	after, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource after backup failed: %v", err)
	}
	if !after.HasOriginal {
		t.Fatalf("expected HasOriginal=true after valid backup")
	}

	// Replacing with a different file at the same path must surface an integrity error on InspectEditSource.
	makeFixtureMedia(t, videoPath,
		"-f", "lavfi", "-i", "color=c=red:s=160x90:r=10:d=2",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-an",
	)
	future := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(videoPath, future, future); err != nil {
		t.Fatalf("chtimes failed: %v", err)
	}

	if _, err := app.InspectEditSource(videoPath); err == nil {
		t.Fatal("expected InspectEditSource to surface integrity error for mismatched file")
	}
}
