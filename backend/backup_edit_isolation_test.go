package backend

import (
	"os"
	"path/filepath"
	"testing"
)

func TestBackup_SkipsInternalTreesAndKeepsAdjacentFolder(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	tmp := t.TempDir()
	sourceRoot := filepath.Join(tmp, "Outplayed")
	reservedSub := filepath.Join(sourceRoot, "Game", ".amon-hen-edits", "ws1")
	adjacentDir := filepath.Join(sourceRoot, ".amon-hen-edits-keep")
	backupRoot := filepath.Join(tmp, "Backups")

	for _, d := range []string{filepath.Join(sourceRoot, "Game"), reservedSub, adjacentDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", d, err)
		}
	}

	mainVideo := filepath.Join(sourceRoot, "Game", "main.mp4")
	origVideo := filepath.Join(reservedSub, "original.mp4")
	renderVideo := filepath.Join(reservedSub, "render.mp4")
	rollbackVideo := filepath.Join(reservedSub, "rollback.mp4")
	adjacentVideo := filepath.Join(adjacentDir, "normal.mp4")
	for _, f := range []string{mainVideo, origVideo, renderVideo, rollbackVideo, adjacentVideo} {
		if err := os.WriteFile(f, []byte("bytes"), 0o644); err != nil {
			t.Fatalf("write %s: %v", f, err)
		}
	}

	app.config.BackupFolder = backupRoot
	app.config.Folders = []string{sourceRoot}
	app.config.FolderSettings = map[string]FolderConfig{
		sourceRoot: {Recursive: true, AutoBackup: true},
	}

	res, err := app.RunFolderBackup(sourceRoot)
	if err != nil {
		t.Fatalf("RunFolderBackup failed: %v", err)
	}
	if res.CopiedCount != 2 || res.FailedCount != 0 {
		t.Fatalf("expected 2 copied (main + adjacent) and 0 failed, got %+v", res)
	}
	if _, err := os.Stat(filepath.Join(backupRoot, "Game", "main.mp4")); err != nil {
		t.Fatalf("expected main video backed up: %v", err)
	}
	if _, err := os.Stat(filepath.Join(backupRoot, ".amon-hen-edits-keep", "normal.mp4")); err != nil {
		t.Fatalf("expected adjacent legitimate folder video backed up: %v", err)
	}
	if _, err := os.Stat(filepath.Join(backupRoot, "Game", ".amon-hen-edits")); !os.IsNotExist(err) {
		t.Fatalf("expected reserved edit tree never to be backed up, stat err=%v", err)
	}
}

func TestBackup_BlocksDirectInternalSourceAndDestination(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	tmp := t.TempDir()
	sourceRoot := filepath.Join(tmp, "Outplayed")
	reservedDir := filepath.Join(sourceRoot, ".amon-hen-edits", "ws1")
	backupRoot := filepath.Join(tmp, "Backups")
	if err := os.MkdirAll(reservedDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	normalClip := filepath.Join(sourceRoot, "clip.mp4")
	internalClip := filepath.Join(reservedDir, "original.mp4")
	for _, f := range []string{normalClip, internalClip} {
		if err := os.WriteFile(f, []byte("data"), 0o644); err != nil {
			t.Fatalf("write %s: %v", f, err)
		}
	}

	// Internal source file must be rejected.
	app.config.BackupFolder = backupRoot
	if _, err := app.BackupSingleFile(internalClip, sourceRoot); err == nil {
		t.Fatal("expected BackupSingleFile to reject internal source file")
	}

	// Internal folder root must be rejected.
	if _, err := app.RunFolderBackup(reservedDir); err == nil {
		t.Fatal("expected RunFolderBackup to reject internal folder root")
	}

	// Internal backup destination must be rejected.
	internalBackupDest := filepath.Join(tmp, "Other", ".amon-hen-edits", "backups")
	app.config.BackupFolder = internalBackupDest
	if _, err := app.BackupSingleFile(normalClip, sourceRoot); err == nil {
		t.Fatal("expected BackupSingleFile to reject internal backup destination")
	}
}
