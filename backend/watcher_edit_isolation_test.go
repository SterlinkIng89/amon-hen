package backend

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWatcher_MaybeAutoBackupIgnoresEditInternalPaths(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	tmp := t.TempDir()
	enabledRoot := filepath.Join(tmp, "Outplayed")
	reservedDir := filepath.Join(enabledRoot, ".amon-hen-edits", "ws1")
	backupRoot := filepath.Join(tmp, "Backups")
	if err := os.MkdirAll(reservedDir, 0o755); err != nil {
		t.Fatalf("mkdir failed: %v", err)
	}
	internalClip := filepath.Join(reservedDir, "original.mp4")
	if err := os.WriteFile(internalClip, []byte("orig-bytes"), 0o644); err != nil {
		t.Fatalf("write failed: %v", err)
	}

	app.config.Folders = []string{enabledRoot}
	app.config.BackupFolder = backupRoot
	app.config.FolderSettings = map[string]FolderConfig{
		enabledRoot: {Recursive: true, AutoBackup: true},
	}

	fw := &FolderWatcher{
		stopCh:                 make(chan struct{}),
		inFlight:               make(map[string]struct{}),
		stabilityCheckInterval: 10 * time.Millisecond,
		stabilityChecks:        1,
		stabilityMaxWait:       500 * time.Millisecond,
	}
	defer close(fw.stopCh)

	app.maybeAutoBackup(fw, internalClip)
	time.Sleep(60 * time.Millisecond)

	if _, ok := app.ResolveBackupPath(internalClip); ok {
		t.Fatalf("expected maybeAutoBackup to suppress internal edit file %q", internalClip)
	}
	fw.inFlightMu.Lock()
	inFlight := len(fw.inFlight)
	fw.inFlightMu.Unlock()
	if inFlight != 0 {
		t.Fatalf("expected 0 in-flight auto-backup jobs for internal file, got %d", inFlight)
	}
}
