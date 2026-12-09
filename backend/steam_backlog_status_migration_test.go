package backend

import (
	"database/sql"
	"strings"
	"testing"

	_ "modernc.org/sqlite"
)

func TestSteamBacklogStatusMigration_FreshAndRerun(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	if err := app.db.migrate(); err != nil {
		t.Fatalf("second migrate() failed: %v", err)
	}

	rows, err := app.db.conn.Query(`PRAGMA table_info(steam_backlog_queue)`)
	if err != nil {
		t.Fatalf("PRAGMA table_info failed: %v", err)
	}
	defer rows.Close()

	hasLegacyStatus := false
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dfltValue sql.NullString
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dfltValue, &pk); err != nil {
			t.Fatalf("scan table_info failed: %v", err)
		}
		if name == "legacy_status" {
			hasLegacyStatus = true
		}
	}
	if !hasLegacyStatus {
		t.Fatalf("expected legacy_status column on steam_backlog_queue")
	}
}

func TestSteamBacklogStatusMigration_MapsAllSevenStatusesAndPreservesLegacy(t *testing.T) {
	conn, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("failed to open in-memory sqlite: %v", err)
	}
	defer conn.Close()

	// Create pre-migration steam_backlog_queue without legacy_status column.
	if _, err := conn.Exec(`
		CREATE TABLE steam_backlog_queue (
			appid INTEGER PRIMARY KEY,
			rank_order INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'candidate',
			notes TEXT NOT NULL DEFAULT '',
			added_at INTEGER NOT NULL DEFAULT 0
		)
	`); err != nil {
		t.Fatalf("failed to create legacy steam_backlog_queue: %v", err)
	}

	seedRows := []struct {
		appID      int
		rank       int
		oldStatus  string
		wantStatus string
	}{
		{101, 1, "candidate", "up_next"},
		{102, 2, "up_next", "up_next"},
		{103, 3, "played", "finished"},
		{104, 4, "completed", "finished"},
		{105, 5, "on_hold", "paused"},
		{106, 6, "dropped", "paused"},
		{107, 7, "playing", "playing"},
	}

	for _, r := range seedRows {
		if _, err := conn.Exec(`
			INSERT INTO steam_backlog_queue (appid, rank_order, status, notes, added_at)
			VALUES (?, ?, ?, 'test note', 1700000000)
		`, r.appID, r.rank, r.oldStatus); err != nil {
			t.Fatalf("failed to seed appid %d: %v", r.appID, err)
		}
	}

	db := &DB{conn: conn}
	if err := db.migrate(); err != nil {
		t.Fatalf("first migrate() failed: %v", err)
	}

	verifyRows := func(pass string) {
		t.Helper()
		for _, r := range seedRows {
			var gotStatus, gotLegacy string
			if err := conn.QueryRow(`
				SELECT status, legacy_status FROM steam_backlog_queue WHERE appid = ?
			`, r.appID).Scan(&gotStatus, &gotLegacy); err != nil {
				t.Fatalf("%s: failed to query appid %d: %v", pass, r.appID, err)
			}
			if gotStatus != r.wantStatus || gotLegacy != r.oldStatus {
				t.Errorf("%s: appid %d: got (status=%q, legacy_status=%q), want (status=%q, legacy_status=%q)",
					pass, r.appID, gotStatus, gotLegacy, r.wantStatus, r.oldStatus)
			}
		}
	}

	verifyRows("first pass")

	// Running migrate a second time must be idempotent and keep legacy_status intact.
	if err := db.migrate(); err != nil {
		t.Fatalf("second migrate() failed: %v", err)
	}

	verifyRows("second pass")
}

func TestUpsertSteamBacklogItem_ValidatesStatuses(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	validCases := []struct {
		appID int
		input string
		want  string
	}{
		{101, "playing", "playing"},
		{102, " UP_NEXT ", "up_next"},
		{103, "Finished", "finished"},
		{104, "paused", "paused"},
	}
	for _, tc := range validCases {
		if err := app.UpsertSteamBacklogItem(tc.appID, tc.input, "note"); err != nil {
			t.Fatalf("UpsertSteamBacklogItem(%d, %q) unexpected error: %v", tc.appID, tc.input, err)
		}
		var got string
		if err := app.db.conn.QueryRow(`SELECT status FROM steam_backlog_queue WHERE appid = ?`, tc.appID).Scan(&got); err != nil {
			t.Fatalf("query appid %d failed: %v", tc.appID, err)
		}
		if got != tc.want {
			t.Errorf("appid %d: got status %q, want %q", tc.appID, got, tc.want)
		}
	}

	invalidStatuses := []string{"", "candidate", "played", "completed", "on_hold", "dropped", "wishlist"}
	for _, st := range invalidStatuses {
		err := app.UpsertSteamBacklogItem(200, st, "note")
		if err == nil {
			t.Errorf("expected error for invalid status %q, got nil", st)
			continue
		}
		if !strings.Contains(err.Error(), "invalid backlog status") {
			t.Errorf("expected clear error for %q, got: %v", st, err)
		}
	}
}
