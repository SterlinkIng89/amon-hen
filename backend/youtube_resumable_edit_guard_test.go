package backend

import (
	"strings"
	"testing"
	"time"
)

func TestEditConflict_UploadToYouTubeBlockedByActiveEdit(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	fileA := createDisposableVideo(t, dir, "upload_blocked.mp4", "bytes")

	releaseEdit, err := app.acquireEdit(fileA)
	if err != nil {
		t.Fatalf("acquireEdit failed: %v", err)
	}
	defer releaseEdit()

	err = app.UploadToYouTube(fileA, "Title", "Desc", "unlisted", "", "Game", 1, "")
	if err == nil {
		t.Fatal("expected UploadToYouTube to fail while edit lease is held")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "edited") {
		t.Fatalf("expected edit conflict error, got: %v", err)
	}

	// Duplicate/in-flight upload map must be clean after rejection.
	app.uploadsMu.Lock()
	active := len(app.uploads)
	app.uploadsMu.Unlock()
	if active != 0 {
		t.Fatalf("expected zero active uploads after edit conflict rejection, got %d", active)
	}
}

func TestEditConflict_ResumeUploadBlockedByActiveEdit(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	fileA := createDisposableVideo(t, dir, "resume_blocked.mp4", "bytes")

	if err := app.db.SaveUploadSession(UploadSession{
		VideoPath:     fileA,
		UploadURL:     "https://example.com/upload/resumable-1",
		TotalBytes:    5,
		BytesUploaded: 2,
		FileMtime:     time.Now().Unix(),
		Title:         "Resume Title",
		Status:        "interrupted",
	}); err != nil {
		t.Fatalf("SaveUploadSession failed: %v", err)
	}

	// Simulate an exclusive edit/restore lease acquired via lower-level exclusive key
	// (e.g., race or concurrent delete) to verify ResumeUpload cannot bypass the guard.
	canon, key, err := editGuardKey(fileA)
	if err != nil {
		t.Fatalf("editGuardKey failed: %v", err)
	}
	releaseExcl, err := app.acquireExclusiveKey(canon, key)
	if err != nil {
		t.Fatalf("acquireExclusiveKey failed: %v", err)
	}
	defer releaseExcl()

	err = app.ResumeUpload(fileA)
	if err == nil {
		t.Fatal("expected ResumeUpload to fail while exclusive lease is held")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "edited") {
		t.Fatalf("expected edit conflict error, got: %v", err)
	}

	// Session must remain intact.
	sess, qErr := app.db.GetUploadSession(fileA)
	if qErr != nil || sess == nil {
		t.Fatalf("expected interrupted session to remain intact after ResumeUpload conflict, err=%v", qErr)
	}
}

func TestEditConflict_UploadReleasesMediaUseOnFailure(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	fileA := createDisposableVideo(t, dir, "upload_fail_release.mp4", "bytes")

	// UploadToYouTube will fail at auth/client stage since no OAuth token is configured.
	err := app.UploadToYouTube(fileA, "Title", "Desc", "unlisted", "", "Game", 1, "")
	if err == nil {
		t.Fatal("expected UploadToYouTube to fail without auth client")
	}

	// Shared media-use lease must have been released so acquireEdit succeeds.
	rel, editErr := app.acquireEdit(fileA)
	if editErr != nil {
		t.Fatalf("expected acquireEdit to succeed after failed upload released lease: %v", editErr)
	}
	rel()
}
