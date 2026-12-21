package backend

import (
	"os"
	"testing"
)

func TestEditConflict_DeleteFilesRefusesBatchWithEditedTarget(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	freeFile := createDisposableVideo(t, dir, "free.mp4", "free")
	editedFile := createDisposableVideo(t, dir, "edited.mp4", "edited")

	relEdit, err := app.acquireEdit(editedFile)
	if err != nil {
		t.Fatalf("acquireEdit failed: %v", err)
	}
	defer relEdit()

	err = app.DeleteFiles([]string{freeFile, editedFile})
	if err == nil {
		t.Fatal("expected DeleteFiles to refuse batch containing an edited target")
	}

	if _, statErr := os.Stat(freeFile); statErr != nil {
		t.Fatalf("expected freeFile %s to remain intact when batch is refused: %v", freeFile, statErr)
	}
	if _, statErr := os.Stat(editedFile); statErr != nil {
		t.Fatalf("expected editedFile %s to remain intact when batch is refused: %v", editedFile, statErr)
	}
}

func TestEditConflict_DeleteFilesRefusesBatchWithMediaUseTarget(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	freeFile := createDisposableVideo(t, dir, "free_media.mp4", "free")
	busyFile := createDisposableVideo(t, dir, "busy_media.mp4", "busy")

	relUse, err := app.acquireMediaUse(busyFile)
	if err != nil {
		t.Fatalf("acquireMediaUse failed: %v", err)
	}
	defer relUse()

	err = app.DeleteFiles([]string{freeFile, busyFile})
	if err == nil {
		t.Fatal("expected DeleteFiles to refuse batch containing an in-use target")
	}

	if _, statErr := os.Stat(freeFile); statErr != nil {
		t.Fatalf("expected freeFile %s to remain intact when batch is refused: %v", freeFile, statErr)
	}
	if _, statErr := os.Stat(busyFile); statErr != nil {
		t.Fatalf("expected busyFile %s to remain intact when batch is refused: %v", busyFile, statErr)
	}
}

func TestEditConflict_DeleteFilesReleasesLeasesAfterDelete(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	target := createDisposableVideo(t, dir, "delete_me.mp4", "bye")

	if err := app.DeleteFiles([]string{target}); err != nil {
		t.Fatalf("DeleteFiles failed: %v", err)
	}
	if _, statErr := os.Stat(target); !os.IsNotExist(statErr) {
		t.Fatalf("expected %s to be deleted, statErr=%v", target, statErr)
	}

	app.editGuardMu.Lock()
	remaining := len(app.editGuardLeases)
	app.editGuardMu.Unlock()
	if remaining != 0 {
		t.Fatalf("expected zero remaining leases after DeleteFiles, got %d", remaining)
	}
}
