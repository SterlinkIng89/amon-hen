package backend

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEditConflict_BackupSingleFileBlockedByActiveEdit(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	sourceRoot := filepath.Join(dir, "library")
	backupRoot := filepath.Join(dir, "backups")
	if err := os.MkdirAll(sourceRoot, 0o755); err != nil {
		t.Fatalf("MkdirAll sourceRoot failed: %v", err)
	}
	if err := os.MkdirAll(backupRoot, 0o755); err != nil {
		t.Fatalf("MkdirAll backupRoot failed: %v", err)
	}
	if err := app.SetBackupFolder(backupRoot); err != nil {
		t.Fatalf("SetBackupFolder failed: %v", err)
	}

	clipA := createDisposableVideo(t, sourceRoot, "backup_blocked.mp4", "alpha")
	clipB := createDisposableVideo(t, sourceRoot, "backup_allowed.mp4", "beta")

	relEdit, err := app.acquireEdit(clipA)
	if err != nil {
		t.Fatalf("acquireEdit failed: %v", err)
	}
	defer relEdit()

	_, _, err = app.backupSingleFile(clipA, sourceRoot)
	if err == nil {
		t.Fatal("expected backupSingleFile(clipA) to fail while edit lease is held")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "edited") {
		t.Fatalf("expected edit conflict error, got: %v", err)
	}

	// Different file remains usable for backup.
	destB, skipped, err := app.backupSingleFile(clipB, sourceRoot)
	if err != nil {
		t.Fatalf("expected backupSingleFile(clipB) to succeed: %v", err)
	}
	if skipped {
		t.Fatal("expected fresh backup not to be skipped")
	}
	if _, statErr := os.Stat(destB); statErr != nil {
		t.Fatalf("expected backed up file %s to exist: %v", destB, statErr)
	}
}

func TestEditConflict_BackupSingleFileReleasesMediaUse(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	sourceRoot := filepath.Join(dir, "lib_rel")
	backupRoot := filepath.Join(dir, "bak_rel")
	if err := os.MkdirAll(sourceRoot, 0o755); err != nil {
		t.Fatalf("MkdirAll sourceRoot failed: %v", err)
	}
	if err := os.MkdirAll(backupRoot, 0o755); err != nil {
		t.Fatalf("MkdirAll backupRoot failed: %v", err)
	}
	if err := app.SetBackupFolder(backupRoot); err != nil {
		t.Fatalf("SetBackupFolder failed: %v", err)
	}

	// Failure path (missing file) must release lease.
	missing := filepath.Join(sourceRoot, "missing.mp4")
	if _, _, err := app.backupSingleFile(missing, sourceRoot); err == nil {
		t.Fatal("expected backupSingleFile(missing) to fail")
	}
	if rel, err := app.acquireEdit(missing); err != nil {
		t.Fatalf("expected acquireEdit(missing) to succeed after failed backup: %v", err)
	} else {
		rel()
	}

	// Success path must release lease.
	clip := createDisposableVideo(t, sourceRoot, "backup_ok.mp4", "bytes")
	if _, _, err := app.backupSingleFile(clip, sourceRoot); err != nil {
		t.Fatalf("backupSingleFile failed: %v", err)
	}
	if rel, err := app.acquireEdit(clip); err != nil {
		t.Fatalf("expected acquireEdit(clip) to succeed after backup completed: %v", err)
	} else {
		rel()
	}
}
