package backend

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestIsEditInternal_ExactComponentsAndCaseVariants(t *testing.T) {
	cases := []struct {
		name string
		path string
		want bool
	}{
		{"empty path", "", false},
		{"whitespace path", "   ", false},
		{"reserved dir itself", filepath.Join("C:", "Videos", ".amon-hen-edits"), true},
		{"file inside reserved dir", filepath.Join("C:", "Videos", ".amon-hen-edits", "abc", "original.mp4"), true},
		{"deeply nested reserved dir", filepath.Join("C:", "Videos", "Series", ".amon-hen-edits", "job1", "render.mp4"), true},
		{"uppercase case variant", filepath.Join("C:", "Videos", ".AMON-HEN-EDITS", "abc", "clip.mp4"), true},
		{"mixed case variant", filepath.Join("C:", "Videos", ".Amon-Hen-Edits", "abc", "clip.mp4"), true},
		{"forward slash path", "C:/Videos/.amon-hen-edits/sub/temp.mp4", true},
		{"adjacent similar suffix", filepath.Join("C:", "Videos", ".amon-hen-edits-backup", "clip.mp4"), false},
		{"adjacent similar prefix", filepath.Join("C:", "Videos", "my.amon-hen-edits", "clip.mp4"), false},
		{"missing leading dot", filepath.Join("C:", "Videos", "amon-hen-edits", "clip.mp4"), false},
		{"filename matching dir name", filepath.Join("C:", "Videos", ".amon-hen-edits.mp4"), false},
		{"ordinary video path", filepath.Join("C:", "Videos", "Game", "episode1.mp4"), false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isEditInternal(tc.path); got != tc.want {
				t.Errorf("isEditInternal(%q) = %v, want %v", tc.path, got, tc.want)
			}
		})
	}
}

func TestEditWorkspace_CreatesSiblingOwnedWorkspaceOnSameVolume(t *testing.T) {
	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatalf("mkdir library: %v", err)
	}

	sourceA := filepath.Join(libDir, "episode1.mp4")
	sourceB := filepath.Join(libDir, "episode2.mp4")
	for _, p := range []string{sourceA, sourceB} {
		if err := os.WriteFile(p, []byte("video"), 0o644); err != nil {
			t.Fatalf("write %s: %v", p, err)
		}
	}

	wsA, err := editWorkspace(sourceA)
	if err != nil {
		t.Fatalf("editWorkspace(sourceA) failed: %v", err)
	}
	if !isEditInternal(wsA) {
		t.Fatalf("expected workspace %q to be classified as edit-internal", wsA)
	}

	canonLibDir, err := canonicalizePath(libDir)
	if err != nil {
		t.Fatalf("canonicalizePath(libDir) failed: %v", err)
	}
	expectedReserved := filepath.Join(canonLibDir, reservedEditDirName)
	if !strings.EqualFold(filepath.Clean(filepath.Dir(wsA)), filepath.Clean(expectedReserved)) {
		t.Fatalf("expected workspace under %q, got %q", expectedReserved, wsA)
	}
	if !strings.EqualFold(filepath.VolumeName(wsA), filepath.VolumeName(sourceA)) {
		t.Fatalf("expected workspace on same volume as source (%q vs %q)", filepath.VolumeName(wsA), filepath.VolumeName(sourceA))
	}

	// Idempotent call returns the exact same directory.
	wsAAgain, err := editWorkspace(sourceA)
	if err != nil {
		t.Fatalf("second editWorkspace(sourceA) failed: %v", err)
	}
	if wsAAgain != wsA {
		t.Fatalf("expected stable workspace path %q, got %q", wsA, wsAAgain)
	}

	// Different source receives a distinct subdirectory under the same sibling root.
	wsB, err := editWorkspace(sourceB)
	if err != nil {
		t.Fatalf("editWorkspace(sourceB) failed: %v", err)
	}
	if wsB == wsA {
		t.Fatalf("expected distinct workspaces for different sources, both got %q", wsA)
	}

	// Ownership markers must exist in both root and per-source directory.
	if _, err := os.Stat(filepath.Join(expectedReserved, editOwnerMarkerFile)); err != nil {
		t.Fatalf("expected root ownership marker: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wsA, editOwnerMarkerFile)); err != nil {
		t.Fatalf("expected workspace ownership marker: %v", err)
	}
}

func TestEditWorkspace_RejectsUnownedExistingReservedDir(t *testing.T) {
	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	reservedDir := filepath.Join(libDir, reservedEditDirName)
	if err := os.MkdirAll(reservedDir, 0o755); err != nil {
		t.Fatalf("mkdir reserved: %v", err)
	}
	foreignFile := filepath.Join(reservedDir, "user-important.txt")
	if err := os.WriteFile(foreignFile, []byte("do-not-touch"), 0o644); err != nil {
		t.Fatalf("write foreign file: %v", err)
	}

	source := filepath.Join(libDir, "episode.mp4")
	if err := os.WriteFile(source, []byte("video"), 0o644); err != nil {
		t.Fatalf("write source: %v", err)
	}

	if _, err := editWorkspace(source); err == nil {
		t.Fatal("expected editWorkspace to refuse unowned existing .amon-hen-edits directory")
	}

	got, err := os.ReadFile(foreignFile)
	if err != nil || string(got) != "do-not-touch" {
		t.Fatalf("foreign file was altered: err=%v content=%q", err, string(got))
	}
}

func TestEditWorkspace_RejectsInternalSourceAndMissingSource(t *testing.T) {
	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	reservedDir := filepath.Join(libDir, reservedEditDirName)
	if err := os.MkdirAll(reservedDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	internalFile := filepath.Join(reservedDir, "original.mp4")
	if err := os.WriteFile(internalFile, []byte("orig"), 0o644); err != nil {
		t.Fatalf("write internal file: %v", err)
	}

	if _, err := editWorkspace(internalFile); err == nil {
		t.Fatal("expected error for internal source file")
	}
	if _, err := editWorkspace(filepath.Join(libDir, "does-not-exist.mp4")); err == nil {
		t.Fatal("expected error for missing source file")
	}
	if _, err := editWorkspace(libDir); err == nil {
		t.Fatal("expected error for directory source")
	}
}

func TestEditWorkspace_RejectsSymlinkedReservedDir(t *testing.T) {
	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	outsideDir := filepath.Join(tmp, "outside")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatalf("mkdir lib: %v", err)
	}
	if err := os.MkdirAll(outsideDir, 0o755); err != nil {
		t.Fatalf("mkdir outside: %v", err)
	}

	source := filepath.Join(libDir, "episode.mp4")
	if err := os.WriteFile(source, []byte("video"), 0o644); err != nil {
		t.Fatalf("write source: %v", err)
	}

	linkPath := filepath.Join(libDir, reservedEditDirName)
	if err := os.Symlink(outsideDir, linkPath); err != nil {
		if runtime.GOOS == "windows" {
			t.Skipf("symlink creation unavailable without elevation on Windows: %v", err)
		}
		t.Fatalf("symlink failed: %v", err)
	}

	if _, err := editWorkspace(source); err == nil {
		t.Fatal("expected editWorkspace to reject symlinked reserved directory")
	}
}
