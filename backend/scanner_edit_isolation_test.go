package backend

import (
	"os"
	"path/filepath"
	"testing"
)

func TestScanner_SkipsInternalTreesAndAllowsAdjacentSimilarFolder(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "Videos")
	reservedSub := filepath.Join(libRoot, "Series", ".amon-hen-edits", "ws1")
	adjacentDir := filepath.Join(libRoot, ".amon-hen-edits-backup")
	for _, d := range []string{filepath.Join(libRoot, "Series"), reservedSub, adjacentDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", d, err)
		}
	}

	mainVideo := filepath.Join(libRoot, "Series", "ep1.mp4")
	origVideo := filepath.Join(reservedSub, "original.mp4")
	renderVideo := filepath.Join(reservedSub, "render.mp4")
	rollbackVideo := filepath.Join(reservedSub, "rollback.mp4")
	adjacentVideo := filepath.Join(adjacentDir, "legit.mp4")
	for _, f := range []string{mainVideo, origVideo, renderVideo, rollbackVideo, adjacentVideo} {
		if err := os.WriteFile(f, []byte("stub-video"), 0o644); err != nil {
			t.Fatalf("write %s: %v", f, err)
		}
	}

	app.config.FolderSettings = map[string]FolderConfig{
		libRoot:     {Recursive: true},
		reservedSub: {Recursive: true},
	}

	// Recursive scan should return only mainVideo and adjacentVideo (never internal files).
	videos, err := app.GetVideosFromFolders([]string{libRoot})
	if err != nil {
		t.Fatalf("GetVideosFromFolders failed: %v", err)
	}
	if len(videos) != 2 {
		t.Fatalf("expected 2 visible videos (main + adjacent), got %d: %+v", len(videos), videos)
	}
	seen := make(map[string]bool)
	for _, v := range videos {
		seen[filepath.Clean(v.Path)] = true
		if isEditInternal(v.Path) {
			t.Errorf("scanner returned internal path: %s", v.Path)
		}
	}
	if !seen[filepath.Clean(mainVideo)] || !seen[filepath.Clean(adjacentVideo)] {
		t.Errorf("expected both %q and %q in scan results, got %v", mainVideo, adjacentVideo, seen)
	}

	// Direct folder selection of the internal folder must yield zero videos.
	direct, err := app.GetVideosFromFolders([]string{reservedSub})
	if err != nil {
		t.Fatalf("GetVideosFromFolders(reservedSub) failed: %v", err)
	}
	if len(direct) != 0 {
		t.Fatalf("expected 0 videos when scanning internal directory directly, got %d: %+v", len(direct), direct)
	}
}

func TestScanner_DeleteFilesRejectsInternalBatchWithoutMutating(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "Videos")
	reservedDir := filepath.Join(libRoot, ".amon-hen-edits", "ws1")
	if err := os.MkdirAll(reservedDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	normalFile := filepath.Join(libRoot, "normal.mp4")
	internalFile := filepath.Join(reservedDir, "original.mp4")
	for _, f := range []string{normalFile, internalFile} {
		if err := os.WriteFile(f, []byte("keep-me"), 0o644); err != nil {
			t.Fatalf("write %s: %v", f, err)
		}
	}

	err := app.DeleteFiles([]string{normalFile, internalFile})
	if err == nil {
		t.Fatal("expected DeleteFiles to reject batch containing an internal path")
	}

	if _, statErr := os.Stat(normalFile); statErr != nil {
		t.Fatalf("normalFile should not have been deleted before rejecting batch: %v", statErr)
	}
	if _, statErr := os.Stat(internalFile); statErr != nil {
		t.Fatalf("internalFile should not have been deleted: %v", statErr)
	}
}
