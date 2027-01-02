package backend

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func newEditGuardTestApp(t *testing.T) (*App, string) {
	t.Helper()
	tmpDir := t.TempDir()
	cacheDir := filepath.Join(tmpDir, "cache")
	app := NewTestApp(cacheDir)
	dbPath := filepath.Join(tmpDir, "test.db")
	if err := app.InitTestDB(dbPath); err != nil {
		t.Fatalf("InitTestDB failed: %v", err)
	}
	t.Cleanup(func() {
		if app.db != nil && app.db.conn != nil {
			_ = app.db.conn.Close()
		}
	})
	return app, tmpDir
}

func createDisposableVideo(t *testing.T, dir, name, content string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatalf("failed to create fixture %s: %v", name, err)
	}
	return p
}

func TestEditGuard_ExclusiveVsSharedBothOrders(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	fileA := createDisposableVideo(t, dir, "clipA.mp4", "alpha")
	fileB := createDisposableVideo(t, dir, "clipB.mp4", "beta")

	// Order 1: edit first, then mediaUse on same file must fail; different file succeeds.
	relEdit, err := app.acquireEdit(fileA)
	if err != nil {
		t.Fatalf("acquireEdit(fileA) failed: %v", err)
	}
	if _, err := app.acquireEdit(fileA); err == nil {
		t.Fatal("expected duplicate acquireEdit(fileA) to fail")
	}
	if _, err := app.acquireMediaUse(fileA); err == nil {
		t.Fatal("expected acquireMediaUse(fileA) to fail while edit lease is held")
	}
	relOther, err := app.acquireMediaUse(fileB)
	if err != nil {
		t.Fatalf("expected acquireMediaUse(fileB) to succeed while fileA is edited: %v", err)
	}
	relOther()
	// Idempotent release
	relEdit()
	relEdit()

	// Order 2: shared mediaUse first, multiple readers allowed, edit must fail until all release.
	relUse1, err := app.acquireMediaUse(fileA)
	if err != nil {
		t.Fatalf("acquireMediaUse #1 failed: %v", err)
	}
	relUse2, err := app.acquireMediaUse(fileA)
	if err != nil {
		t.Fatalf("acquireMediaUse #2 failed: %v", err)
	}
	if _, err := app.acquireEdit(fileA); err == nil {
		t.Fatal("expected acquireEdit(fileA) to fail while shared use leases are held")
	}
	relUse1()
	relUse1() // idempotent release must not decrement count twice
	if _, err := app.acquireEdit(fileA); err == nil {
		t.Fatal("expected acquireEdit(fileA) to fail while second shared use lease is still held")
	}
	relUse2()

	relEditAfter, err := app.acquireEdit(fileA)
	if err != nil {
		t.Fatalf("expected acquireEdit(fileA) to succeed after all shared leases released: %v", err)
	}
	relEditAfter()
}

func TestEditGuard_BlocksActiveAndInterruptedSessions(t *testing.T) {
	cases := []struct {
		name     string
		status   string
		wantHint string
	}{
		{name: "active uploading session", status: "uploading", wantHint: "upload"},
		{name: "interrupted session", status: "interrupted", wantHint: "interrupted"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			app, dir := newEditGuardTestApp(t)
			fileA := createDisposableVideo(t, dir, "session.mp4", "video-bytes")

			err := app.db.SaveUploadSession(UploadSession{
				VideoPath:     fileA,
				UploadURL:     "https://example.com/upload/session-1",
				TotalBytes:    11,
				BytesUploaded: 5,
				FileMtime:     time.Now().Unix(),
				Title:         "Fixture",
				Status:        tc.status,
			})
			if err != nil {
				t.Fatalf("SaveUploadSession failed: %v", err)
			}

			_, err = app.acquireEdit(fileA)
			if err == nil {
				t.Fatalf("expected acquireEdit to fail for %s", tc.name)
			}
			if !strings.Contains(strings.ToLower(err.Error()), tc.wantHint) {
				t.Fatalf("expected actionable error containing %q, got: %v", tc.wantHint, err)
			}

			// Verify the session is never silently discarded.
			got, qErr := app.db.GetUploadSession(fileA)
			if qErr != nil {
				t.Fatalf("GetUploadSession failed: %v", qErr)
			}
			if got == nil {
				t.Fatal("upload session must never be silently discarded by acquireEdit")
			}

			// Lease must not be leaked after failure.
			app.editGuardMu.Lock()
			leaseCount := len(app.editGuardLeases)
			app.editGuardMu.Unlock()
			if leaseCount != 0 {
				t.Fatalf("expected zero leaked leases after failed acquireEdit, got %d", leaseCount)
			}
		})
	}
}

func TestEditGuard_RefusesUnavailableSessionVerification(t *testing.T) {
	dir := t.TempDir()
	fileA := createDisposableVideo(t, dir, "nodb.mp4", "bytes")

	app := NewTestApp(filepath.Join(dir, "cache"))
	if _, err := app.acquireEdit(fileA); err == nil {
		t.Fatal("expected acquireEdit to refuse when database session verification is unavailable")
	}

	appWithClosedDB, dir2 := newEditGuardTestApp(t)
	fileB := createDisposableVideo(t, dir2, "closeddb.mp4", "bytes")
	if err := appWithClosedDB.db.conn.Close(); err != nil {
		t.Fatalf("failed to close db: %v", err)
	}
	if _, err := appWithClosedDB.acquireEdit(fileB); err == nil {
		t.Fatal("expected acquireEdit to refuse when database query fails")
	}
}

func TestEditGuard_CaseEquivalentPathsAndInFlightUpload(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	fileA := createDisposableVideo(t, dir, "MixedCase.mp4", "bytes")
	upperPath := strings.ToUpper(fileA)
	lowerPath := strings.ToLower(fileA)

	// Hold edit using original path; check case-equivalent paths conflict on Windows.
	rel, err := app.acquireEdit(fileA)
	if err != nil {
		t.Fatalf("acquireEdit failed: %v", err)
	}
	if runtime.GOOS == "windows" && filepath.Clean(upperPath) != filepath.Clean(lowerPath) {
		if _, err := app.acquireMediaUse(upperPath); err == nil {
			t.Fatalf("expected case-equivalent path %s to conflict with %s", upperPath, fileA)
		}
		if _, err := app.acquireEdit(lowerPath); err == nil {
			t.Fatalf("expected case-equivalent path %s to conflict with %s", lowerPath, fileA)
		}
	}
	rel()

	// In-flight upload map entry blocks acquireEdit even without DB row.
	app.uploadsMu.Lock()
	app.uploads[fileA] = func() {}
	app.uploadsMu.Unlock()
	defer func() {
		app.uploadsMu.Lock()
		delete(app.uploads, fileA)
		app.uploadsMu.Unlock()
	}()

	if _, err := app.acquireEdit(fileA); err == nil {
		t.Fatal("expected acquireEdit to fail while in-flight upload entry exists")
	}
}

func TestEditGuard_RecheckRevisionAndConcurrentAccess(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	fileA := createDisposableVideo(t, dir, "rev.mp4", "v1-data")

	canon, err := canonicalizePath(fileA)
	if err != nil {
		t.Fatalf("canonicalizePath failed: %v", err)
	}
	info, err := os.Stat(canon)
	if err != nil {
		t.Fatalf("Stat failed: %v", err)
	}
	origRev := editSourceRevision(canon, info.Size(), info.ModTime().UnixNano())

	if err := app.verifyEditRevision(fileA, origRev); err != nil {
		t.Fatalf("expected revision check to succeed before change: %v", err)
	}

	// Modify file content to simulate concurrent external change.
	if err := os.WriteFile(fileA, []byte("v2-longer-data"), 0o644); err != nil {
		t.Fatalf("failed to update fixture: %v", err)
	}
	if err := app.verifyEditRevision(fileA, origRev); err == nil {
		t.Fatal("expected verifyEditRevision to reject changed file")
	}

	// Concurrent stress test for lock safety.
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if idx%2 == 0 {
				if r, e := app.acquireMediaUse(fileA); e == nil {
					time.Sleep(time.Millisecond)
					r()
				}
			} else {
				if r, e := app.acquireEdit(fileA); e == nil {
					time.Sleep(time.Millisecond)
					r()
				}
			}
		}(i)
	}
	wg.Wait()
}
