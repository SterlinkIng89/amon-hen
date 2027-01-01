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
	"runtime"
	"strings"
	"testing"
)

func TestIsCrossVolumeScratch(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Run("posix same empty volume", func(t *testing.T) {
			if isCrossVolumeScratch("/tmp/scratch", "/videos/clip.mp4") {
				t.Fatal("expected false on POSIX where filepath.VolumeName is empty")
			}
		})
		return
	}

	cases := []struct {
		name        string
		scratchRoot string
		canonSource string
		want        bool
	}{
		{"empty scratch root", "", `C:\Videos\clip.mp4`, false},
		{"whitespace scratch root", "   ", `C:\Videos\clip.mp4`, false},
		{"empty source", `D:\Scratch`, "", false},
		{"same volume exact case", `C:\Scratch`, `C:\Videos\clip.mp4`, false},
		{"same volume different case", `c:\Scratch`, `C:\Videos\clip.mp4`, false},
		{"different volumes", `D:\Scratch`, `C:\Videos\clip.mp4`, true},
		{"different volumes lowercase", `e:\scratch`, `C:\Videos\clip.mp4`, true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isCrossVolumeScratch(tc.scratchRoot, tc.canonSource); got != tc.want {
				t.Errorf("isCrossVolumeScratch(%q, %q) = %v, want %v", tc.scratchRoot, tc.canonSource, got, tc.want)
			}
		})
	}
}

func readOwnerMarkerForTest(t *testing.T, dir string) editOwnerMarker {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(dir, editOwnerMarkerFile))
	if err != nil {
		t.Fatalf("read owner marker in %q: %v", dir, err)
	}
	var marker editOwnerMarker
	if err := json.Unmarshal(raw, &marker); err != nil {
		t.Fatalf("unmarshal owner marker in %q: %v", dir, err)
	}
	return marker
}

func TestEditScratchWorkspace_CreatesOwnedHierarchy(t *testing.T) {
	scratchRoot, err := canonicalizePath(t.TempDir())
	if err != nil {
		t.Fatalf("canonicalizePath(scratchRoot): %v", err)
	}
	canonSource := filepath.Join(t.TempDir(), "episode1.mp4")

	wsDir, err := editScratchWorkspace(scratchRoot, canonSource)
	if err != nil {
		t.Fatalf("editScratchWorkspace failed: %v", err)
	}

	expectedReserved := filepath.Join(scratchRoot, reservedEditScratchDirName)
	expectedKey := editSourceKey(canonSource)
	expectedWs := filepath.Join(expectedReserved, expectedKey)
	if !strings.EqualFold(filepath.Clean(wsDir), filepath.Clean(expectedWs)) {
		t.Fatalf("expected workspace %q, got %q", expectedWs, wsDir)
	}

	rootMarker := readOwnerMarkerForTest(t, expectedReserved)
	if rootMarker.Owner != editOwnerID || rootMarker.Version != editOwnerVersion || rootMarker.Scope != "scratch-root" {
		t.Fatalf("unexpected root marker: %+v", rootMarker)
	}

	srcMarker := readOwnerMarkerForTest(t, wsDir)
	if srcMarker.Owner != editOwnerID || srcMarker.Version != editOwnerVersion || srcMarker.Scope != "scratch-source" || srcMarker.SourceKey != expectedKey {
		t.Fatalf("unexpected source marker: %+v", srcMarker)
	}

	// Idempotent call returns the same directory.
	wsAgain, err := editScratchWorkspace(scratchRoot, canonSource)
	if err != nil {
		t.Fatalf("second editScratchWorkspace failed: %v", err)
	}
	if wsAgain != wsDir {
		t.Fatalf("expected stable workspace %q, got %q", wsDir, wsAgain)
	}
}

func TestEditScratchWorkspace_RejectsInvalidPaths(t *testing.T) {
	tmp, err := canonicalizePath(t.TempDir())
	if err != nil {
		t.Fatalf("canonicalizePath(tmp): %v", err)
	}
	validSource := filepath.Join(tmp, "video.mp4")
	internalPath := filepath.Join(tmp, reservedEditDirName, "original.mp4")

	if _, err := editScratchWorkspace("", validSource); err == nil {
		t.Fatal("expected error for empty scratch root")
	}
	if _, err := editScratchWorkspace(tmp, ""); err == nil {
		t.Fatal("expected error for empty source path")
	}
	if _, err := editScratchWorkspace(filepath.Join(tmp, reservedEditDirName), validSource); err == nil {
		t.Fatal("expected error for internal edit scratch root")
	}
	if _, err := editScratchWorkspace(tmp, internalPath); err == nil {
		t.Fatal("expected error for internal edit source path")
	}

	unownedRoot := filepath.Join(tmp, "unowned-root")
	reservedDir := filepath.Join(unownedRoot, reservedEditScratchDirName)
	if err := os.MkdirAll(reservedDir, 0o755); err != nil {
		t.Fatalf("mkdir unowned reserved dir: %v", err)
	}
	if _, err := editScratchWorkspace(unownedRoot, validSource); err == nil {
		t.Fatal("expected error for unowned pre-existing scratch root dir")
	}

	wrongScopeRoot := filepath.Join(tmp, "wrong-scope-root")
	wrongReserved := filepath.Join(wrongScopeRoot, reservedEditScratchDirName)
	if err := os.MkdirAll(wrongReserved, 0o755); err != nil {
		t.Fatalf("mkdir wrong scope dir: %v", err)
	}
	if err := writeOwnerMarkerExclusive(filepath.Join(wrongReserved, editOwnerMarkerFile), editOwnerMarker{
		Owner:   editOwnerID,
		Version: editOwnerVersion,
		Scope:   "root",
	}); err != nil {
		t.Fatalf("write wrong scope marker: %v", err)
	}
	if _, err := editScratchWorkspace(wrongScopeRoot, validSource); err == nil {
		t.Fatal("expected error for mismatched ownership scope")
	}

	t.Run("symlinked scratch root", func(t *testing.T) {
		targetDir := filepath.Join(tmp, "target")
		if err := os.MkdirAll(targetDir, 0o755); err != nil {
			t.Fatalf("mkdir target: %v", err)
		}
		linkRoot := filepath.Join(tmp, "link-root")
		if err := os.Symlink(targetDir, linkRoot); err != nil {
			if runtime.GOOS == "windows" {
				t.Skipf("symlink creation unavailable without elevation on Windows: %v", err)
			}
			t.Fatalf("symlink failed: %v", err)
		}
		if _, err := editScratchWorkspace(linkRoot, validSource); err == nil {
			t.Fatal("expected error for symlinked scratch root")
		}
	})
}

func TestCheckScratchFreeSpace(t *testing.T) {
	origFn := editFreeSpaceFn
	defer func() { editFreeSpaceFn = origFn }()

	editFreeSpaceFn = func(dir string) (uint64, error) {
		return 1024, nil
	}

	if err := checkScratchFreeSpace(t.TempDir(), EditSource{Size: 1024}); err != nil {
		t.Fatalf("expected sufficient space when available == size: %v", err)
	}
	if err := checkScratchFreeSpace(t.TempDir(), EditSource{Size: 2048}); err == nil {
		t.Fatal("expected error when available < size")
	}
	if err := checkScratchFreeSpace(t.TempDir(), EditSource{Size: -1}); err == nil {
		t.Fatal("expected error for negative source size")
	}

	editFreeSpaceFn = func(dir string) (uint64, error) {
		return 0, errors.New("stat failed")
	}
	if err := checkScratchFreeSpace(t.TempDir(), EditSource{Size: 100}); err == nil {
		t.Fatal("expected error when editFreeSpaceFn fails")
	}
}

func writeTestPayload(t *testing.T, path string, data []byte) (string, int64) {
	t.Helper()
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatalf("write payload: %v", err)
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), int64(len(data))
}

func TestTransferStagedFileWithProgress_SuccessAndMonotonic(t *testing.T) {
	tmp := t.TempDir()
	payload := bytes.Repeat([]byte("amon-hen-chunk-data-"), 130000) // ~2.6 MiB (> 2 chunks)
	srcPath := filepath.Join(tmp, "staged.mp4")
	dstPath := filepath.Join(tmp, "final.mp4")
	digest, size := writeTestPayload(t, srcPath, payload)

	var progress []int
	err := transferStagedFileWithProgress(context.Background(), srcPath, dstPath, digest, size, func(p int) {
		progress = append(progress, p)
	})
	if err != nil {
		t.Fatalf("transferStagedFileWithProgress failed: %v", err)
	}

	got, err := os.ReadFile(dstPath)
	if err != nil {
		t.Fatalf("read transferred file: %v", err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatal("transferred file contents do not match source")
	}
	if len(progress) < 2 {
		t.Fatalf("expected multiple progress updates, got %v", progress)
	}
	if progress[0] != 0 || progress[len(progress)-1] != 100 {
		t.Fatalf("expected progress to start at 0 and end at 100, got %v", progress)
	}
	for i := 1; i < len(progress); i++ {
		if progress[i] <= progress[i-1] {
			t.Fatalf("expected strictly monotonic progress, got %v", progress)
		}
	}
}

func TestTransferStagedFileWithProgress_CleanupOnErrorAndCancel(t *testing.T) {
	tmp := t.TempDir()
	payload := bytes.Repeat([]byte("verify-me-"), 200000) // ~2 MiB
	srcPath := filepath.Join(tmp, "staged.mp4")
	digest, size := writeTestPayload(t, srcPath, payload)

	t.Run("size mismatch removes dst", func(t *testing.T) {
		dstPath := filepath.Join(tmp, "size-mismatch.mp4")
		err := transferStagedFileWithProgress(context.Background(), srcPath, dstPath, digest, size+1, nil)
		if err == nil {
			t.Fatal("expected size mismatch error")
		}
		if _, statErr := os.Stat(dstPath); !errors.Is(statErr, os.ErrNotExist) {
			t.Fatalf("expected dst %q to be removed, stat err=%v", dstPath, statErr)
		}
	})

	t.Run("digest mismatch removes dst", func(t *testing.T) {
		dstPath := filepath.Join(tmp, "digest-mismatch.mp4")
		badDigest := strings.Repeat("0", len(digest))
		err := transferStagedFileWithProgress(context.Background(), srcPath, dstPath, badDigest, size, nil)
		if err == nil {
			t.Fatal("expected digest mismatch error")
		}
		if _, statErr := os.Stat(dstPath); !errors.Is(statErr, os.ErrNotExist) {
			t.Fatalf("expected dst %q to be removed, stat err=%v", dstPath, statErr)
		}
	})

	t.Run("canceled context removes dst", func(t *testing.T) {
		dstPath := filepath.Join(tmp, "canceled.mp4")
		ctx, cancel := context.WithCancel(context.Background())
		err := transferStagedFileWithProgress(ctx, srcPath, dstPath, digest, size, func(p int) {
			if p > 0 {
				cancel()
			}
		})
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled, got %v", err)
		}
		if _, statErr := os.Stat(dstPath); !errors.Is(statErr, os.ErrNotExist) {
			t.Fatalf("expected dst %q to be removed, stat err=%v", dstPath, statErr)
		}
	})
}
