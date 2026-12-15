package backend

import (
	"database/sql"
	"testing"
	"time"
)

func TestRecordSteamBacklogPlaySuccessAndPreservation(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	seedCatalogGame(t, app, 620, "Portal 2")
	currentYear, err := steamJournalCurrentYear(time.Now())
	if err != nil {
		t.Fatalf("failed to resolve current year: %v", err)
	}

	// Seed an existing backlog item with custom rank and added_at.
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_backlog_queue (appid, rank_order, status, notes, added_at)
		VALUES (620, 7, 'playing', 'Halfway through co-op', 1700000123)
	`); err != nil {
		t.Fatalf("failed to seed backlog row: %v", err)
	}

	// Register play in currentYear -> creates annual row with empty annual notes and NULL rating.
	if err := app.RecordSteamBacklogPlay(620, currentYear, "finished", "  Finished solo campaign  "); err != nil {
		t.Fatalf("RecordSteamBacklogPlay failed: %v", err)
	}

	var bStatus, bNotes string
	var bRank int
	var bAddedAt int64
	if err := app.db.conn.QueryRow(`
		SELECT status, notes, rank_order, added_at
		FROM steam_backlog_queue WHERE appid = 620
	`).Scan(&bStatus, &bNotes, &bRank, &bAddedAt); err != nil {
		t.Fatalf("failed to query backlog row: %v", err)
	}
	if bStatus != "finished" || bNotes != "Finished solo campaign" || bRank != 7 || bAddedAt != 1700000123 {
		t.Errorf("unexpected backlog state: status=%q notes=%q rank=%d added_at=%d", bStatus, bNotes, bRank, bAddedAt)
	}

	var yStatus, yNotes string
	var yTier sql.NullString
	var yScore sql.NullInt64
	var yRank int
	if err := app.db.conn.QueryRow(`
		SELECT status, notes, tier, score, rank_order
		FROM steam_year_games WHERE year = ? AND appid = 620
	`, currentYear).Scan(&yStatus, &yNotes, &yTier, &yScore, &yRank); err != nil {
		t.Fatalf("failed to query annual row: %v", err)
	}
	if yStatus != "played" || yNotes != "" || yTier.Valid || yScore.Valid || yRank != 0 {
		t.Errorf("unexpected new annual row: status=%q notes=%q tierValid=%v scoreValid=%v rank=%d", yStatus, yNotes, yTier.Valid, yScore.Valid, yRank)
	}

	// Add an annual review, rating, and custom rank_order, then re-record with paused.
	if _, err := app.db.conn.Exec(`
		UPDATE steam_year_games
		SET notes = 'Annual review note', tier = 'S', score = 10, rank_order = 3, created_at = 1700000555
		WHERE year = ? AND appid = 620
	`, currentYear); err != nil {
		t.Fatalf("failed to update annual review fields: %v", err)
	}

	if err := app.RecordSteamBacklogPlay(620, currentYear, "paused", "Taking a break"); err != nil {
		t.Fatalf("RecordSteamBacklogPlay update failed: %v", err)
	}

	var createdAt int64
	if err := app.db.conn.QueryRow(`
		SELECT status, notes, tier, score, rank_order, created_at
		FROM steam_year_games WHERE year = ? AND appid = 620
	`, currentYear).Scan(&yStatus, &yNotes, &yTier, &yScore, &yRank, &createdAt); err != nil {
		t.Fatalf("failed to query updated annual row: %v", err)
	}
	if yStatus != "on_hold" || yNotes != "Annual review note" || !yTier.Valid || yTier.String != "S" || !yScore.Valid || yScore.Int64 != 10 || yRank != 3 || createdAt != 1700000555 {
		t.Errorf("annual review/rating/order/created_at not preserved: status=%q notes=%q tier=%v score=%v rank=%d created_at=%d", yStatus, yNotes, yTier, yScore, yRank, createdAt)
	}

	// Replay in an earlier year keeps both years independent.
	if err := app.RecordSteamBacklogPlay(620, currentYear-1, "finished", "Replay in previous year"); err != nil {
		t.Fatalf("RecordSteamBacklogPlay replay failed: %v", err)
	}
	var prevStatus, prevNotes string
	if err := app.db.conn.QueryRow(`
		SELECT status, notes FROM steam_year_games WHERE year = ? AND appid = 620
	`, currentYear-1).Scan(&prevStatus, &prevNotes); err != nil {
		t.Fatalf("failed to query previous year row: %v", err)
	}
	if prevStatus != "played" || prevNotes != "" {
		t.Errorf("unexpected previous year state: status=%q notes=%q", prevStatus, prevNotes)
	}
}

func TestRecordSteamBacklogPlayValidationAndRollback(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	seedCatalogGame(t, app, 400, "Portal")
	currentYear, err := steamJournalCurrentYear(time.Now())
	if err != nil {
		t.Fatalf("failed to resolve current year: %v", err)
	}

	if err := app.UpsertSteamBacklogItem(400, "playing", "Original note"); err != nil {
		t.Fatalf("seed backlog failed: %v", err)
	}

	cases := []struct {
		name   string
		appID  int
		year   int
		status string
	}{
		{"zero_appid", 0, currentYear, "finished"},
		{"negative_appid", -5, currentYear, "finished"},
		{"unknown_appid", 999999, currentYear, "finished"},
		{"year_too_old", 400, 1969, "finished"},
		{"year_future", 400, currentYear + 1, "finished"},
		{"candidate_disallowed", 400, currentYear, "candidate"},
		{"played_disallowed", 400, currentYear, "played"},
		{"up_next_disallowed", 400, currentYear, "up_next"},
		{"invalid_status", 400, currentYear, "wishlist"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if err := app.RecordSteamBacklogPlay(tc.appID, tc.year, tc.status, "Should not persist"); err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}

	// Verify backlog row was untouched and no annual row was created.
	var status, notes string
	if err := app.db.conn.QueryRow("SELECT status, notes FROM steam_backlog_queue WHERE appid = 400").Scan(&status, &notes); err != nil {
		t.Fatalf("failed to query backlog row: %v", err)
	}
	if status != "playing" || notes != "Original note" {
		t.Errorf("expected backlog untouched, got status=%q notes=%q", status, notes)
	}

	var yearCount int
	if err := app.db.conn.QueryRow("SELECT COUNT(*) FROM steam_year_games").Scan(&yearCount); err != nil {
		t.Fatalf("failed to count annual rows: %v", err)
	}
	if yearCount != 0 {
		t.Errorf("expected 0 annual rows after failed registrations, got %d", yearCount)
	}

	// Verify DB failure rolls back both tables if steam_year_games fails.
	if _, err := app.db.conn.Exec("DROP TABLE steam_year_games"); err != nil {
		t.Fatalf("failed to drop steam_year_games for rollback test: %v", err)
	}
	if err := app.RecordSteamBacklogPlay(400, currentYear, "finished", "Rolled back note"); err == nil {
		t.Fatalf("expected error when steam_year_games is missing")
	}
	if err := app.db.conn.QueryRow("SELECT status, notes FROM steam_backlog_queue WHERE appid = 400").Scan(&status, &notes); err != nil {
		t.Fatalf("failed to query backlog row after rollback: %v", err)
	}
	if status != "playing" || notes != "Original note" {
		t.Errorf("expected rollback to preserve original backlog row, got status=%q notes=%q", status, notes)
	}
}

func TestRecordSteamBacklogPlayEnsuresTierCatalogEntry(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url)
		VALUES (620, 'Portal 2', 0, 0, '')
	`); err != nil {
		t.Fatalf("failed to seed steam game: %v", err)
	}
	if _, err := app.db.conn.Exec(`DELETE FROM steam_tier_catalog WHERE appid = 620`); err != nil {
		t.Fatalf("failed to remove tier catalog row: %v", err)
	}

	currentYear, err := steamJournalCurrentYear(time.Now())
	if err != nil {
		t.Fatalf("failed to resolve current year: %v", err)
	}
	if err := app.RecordSteamBacklogPlay(620, currentYear, "finished", ""); err != nil {
		t.Fatalf("RecordSteamBacklogPlay failed: %v", err)
	}

	var catalogName, headerURL string
	if err := app.db.conn.QueryRow(`SELECT name, header_url FROM steam_tier_catalog WHERE appid = 620`).Scan(&catalogName, &headerURL); err != nil {
		t.Fatalf("failed to query tier catalog row: %v", err)
	}
	if catalogName != "Portal 2" {
		t.Fatalf("expected tier catalog name Portal 2, got %q", catalogName)
	}
	if headerURL != steamHeaderURL(620) {
		t.Fatalf("expected standard tier catalog header URL, got %q", headerURL)
	}
}
