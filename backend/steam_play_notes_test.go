package backend

import (
	"testing"
)

func TestSteamPlayNotesCRUD(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Empty list on fresh DB
	notes, err := app.ListSteamPlayNotes(100)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes failed: %v", err)
	}
	if len(notes) != 0 {
		t.Fatalf("expected 0 notes initially, got %d", len(notes))
	}

	// Reject invalid appID and empty body
	if _, err := app.AddSteamPlayNote(0, "valid", ""); err == nil {
		t.Errorf("expected error for appID 0")
	}
	if _, err := app.AddSteamPlayNote(100, "   \n\t  ", "vid-1"); err == nil {
		t.Errorf("expected error for whitespace-only body")
	}

	// Add notes with whitespace to verify trimming and newest-first ordering
	first, err := app.AddSteamPlayNote(100, "  First session  ", "  clip-1.mp4  ")
	if err != nil {
		t.Fatalf("AddSteamPlayNote first failed: %v", err)
	}
	if first.ID <= 0 || first.AppID != 100 || first.CreatedAt <= 0 {
		t.Errorf("unexpected first note metadata: %+v", first)
	}
	if first.Body != "First session" || first.VideoRef != "clip-1.mp4" {
		t.Errorf("expected trimmed body and videoRef, got body=%q videoRef=%q", first.Body, first.VideoRef)
	}

	second, err := app.AddSteamPlayNote(100, "Second session", "")
	if err != nil {
		t.Fatalf("AddSteamPlayNote second failed: %v", err)
	}
	if _, err := app.AddSteamPlayNote(200, "Other game note", ""); err != nil {
		t.Fatalf("AddSteamPlayNote other game failed: %v", err)
	}

	// Force distinct created_at to verify created_at DESC ordering explicitly
	if _, err := app.db.conn.Exec("UPDATE steam_play_notes SET created_at = 1000 WHERE id = ?", first.ID); err != nil {
		t.Fatalf("failed to update first created_at: %v", err)
	}
	if _, err := app.db.conn.Exec("UPDATE steam_play_notes SET created_at = 2000 WHERE id = ?", second.ID); err != nil {
		t.Fatalf("failed to update second created_at: %v", err)
	}

	listed, err := app.ListSteamPlayNotes(100)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes failed: %v", err)
	}
	if len(listed) != 2 {
		t.Fatalf("expected 2 notes for appID 100, got %d", len(listed))
	}
	if listed[0].ID != second.ID || listed[1].ID != first.ID {
		t.Errorf("expected newest-first order [%d, %d], got [%d, %d]", second.ID, first.ID, listed[0].ID, listed[1].ID)
	}

	// Update note validation and behavior
	if err := app.UpdateSteamPlayNote(0, "valid"); err == nil {
		t.Errorf("expected error for id 0")
	}
	if err := app.UpdateSteamPlayNote(first.ID, "   "); err == nil {
		t.Errorf("expected error for empty update body")
	}
	if err := app.UpdateSteamPlayNote(999999, "missing"); err == nil {
		t.Errorf("expected error for non-existent note id")
	}
	if err := app.UpdateSteamPlayNote(first.ID, "  Updated first session  "); err != nil {
		t.Fatalf("UpdateSteamPlayNote failed: %v", err)
	}

	listed, err = app.ListSteamPlayNotes(100)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes after update failed: %v", err)
	}
	if listed[1].Body != "Updated first session" || listed[1].VideoRef != "clip-1.mp4" {
		t.Errorf("unexpected updated note: %+v", listed[1])
	}

	// Delete note validation and behavior
	if err := app.DeleteSteamPlayNote(0); err == nil {
		t.Errorf("expected error for delete id 0")
	}
	if err := app.DeleteSteamPlayNote(first.ID); err != nil {
		t.Fatalf("DeleteSteamPlayNote failed: %v", err)
	}
	listed, err = app.ListSteamPlayNotes(100)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes after delete failed: %v", err)
	}
	if len(listed) != 1 || listed[0].ID != second.ID {
		t.Errorf("expected only second note remaining, got %+v", listed)
	}
}

func TestSteamPlayNotesMigrationBackfillAndIdempotency(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Simulate an existing DB prior to steam_play_notes introduction
	if _, err := app.db.conn.Exec("DROP TABLE steam_play_notes"); err != nil {
		t.Fatalf("failed to drop steam_play_notes: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_backlog_queue (appid, rank_order, status, notes, added_at) VALUES
		(101, 1, 'playing', '  Legacy note 101  ', 1700000101),
		(102, 2, 'candidate', '   ', 1700000102),
		(103, 3, 'up_next', '', 1700000103),
		(104, 4, 'on_hold', 'Legacy note 104', 0)
	`); err != nil {
		t.Fatalf("failed to seed steam_backlog_queue: %v", err)
	}

	// Run migrate() to create table, index, and backfill
	if err := app.db.migrate(); err != nil {
		t.Fatalf("migrate failed: %v", err)
	}

	// Verify index exists
	var indexCount int
	if err := app.db.conn.QueryRow(`
		SELECT COUNT(*) FROM sqlite_master
		WHERE type = 'index' AND name = 'idx_steam_play_notes_appid_created_at'
	`).Scan(&indexCount); err != nil {
		t.Fatalf("failed to query index existence: %v", err)
	}
	if indexCount != 1 {
		t.Errorf("expected idx_steam_play_notes_appid_created_at to exist, got count %d", indexCount)
	}

	notes101, err := app.ListSteamPlayNotes(101)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes(101) failed: %v", err)
	}
	if len(notes101) != 1 || notes101[0].Body != "Legacy note 101" || notes101[0].CreatedAt != 1700000101 || notes101[0].VideoRef != "" {
		t.Errorf("unexpected migrated note for 101: %+v", notes101)
	}

	notes102, err := app.ListSteamPlayNotes(102)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes(102) failed: %v", err)
	}
	if len(notes102) != 0 {
		t.Errorf("expected 0 notes for whitespace-only backlog note, got %+v", notes102)
	}

	notes103, err := app.ListSteamPlayNotes(103)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes(103) failed: %v", err)
	}
	if len(notes103) != 0 {
		t.Errorf("expected 0 notes for empty backlog note, got %+v", notes103)
	}

	notes104, err := app.ListSteamPlayNotes(104)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes(104) failed: %v", err)
	}
	if len(notes104) != 1 || notes104[0].Body != "Legacy note 104" || notes104[0].CreatedAt <= 0 {
		t.Errorf("unexpected migrated note for 104: %+v", notes104)
	}

	// Verify steam_backlog_queue.notes was left untouched
	var legacyNote string
	if err := app.db.conn.QueryRow("SELECT notes FROM steam_backlog_queue WHERE appid = 101").Scan(&legacyNote); err != nil {
		t.Fatalf("failed to query legacy notes: %v", err)
	}
	if legacyNote != "  Legacy note 101  " {
		t.Errorf("expected steam_backlog_queue.notes untouched, got %q", legacyNote)
	}

	// Re-running migrate() must be idempotent and not duplicate or resurrect deleted notes
	if err := app.DeleteSteamPlayNote(notes101[0].ID); err != nil {
		t.Fatalf("DeleteSteamPlayNote failed: %v", err)
	}
	if err := app.db.migrate(); err != nil {
		t.Fatalf("second migrate failed: %v", err)
	}

	notes101After, err := app.ListSteamPlayNotes(101)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes(101) after second migrate failed: %v", err)
	}
	if len(notes101After) != 0 {
		t.Errorf("expected deleted note 101 not to be resurrected, got %+v", notes101After)
	}

	notes104After, err := app.ListSteamPlayNotes(104)
	if err != nil {
		t.Fatalf("ListSteamPlayNotes(104) after second migrate failed: %v", err)
	}
	if len(notes104After) != 1 {
		t.Errorf("expected 1 note for 104 after second migrate, got %d", len(notes104After))
	}
}
