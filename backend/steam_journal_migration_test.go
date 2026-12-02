package backend

import (
	"database/sql"
	"testing"

	_ "modernc.org/sqlite"
)

func TestSteamJournalMigration_FreshAndRerun(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Running migrate a second time must be idempotent
	if err := app.db.migrate(); err != nil {
		t.Fatalf("second migrate() failed: %v", err)
	}

	expectedTables := []string{
		"steam_tier_catalog",
		"steam_family_members",
		"steam_family_games",
		"steam_year_games",
		"steam_global_tier_order",
	}
	for _, table := range expectedTables {
		var name string
		err := app.db.conn.QueryRow(
			`SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
			table,
		).Scan(&name)
		if err != nil {
			t.Fatalf("expected table %s to exist: %v", table, err)
		}
	}

	var indexName string
	err := app.db.conn.QueryRow(
		`SELECT name FROM sqlite_master WHERE type='index' AND name='idx_steam_family_games_appid'`,
	).Scan(&indexName)
	if err != nil {
		t.Fatalf("expected index idx_steam_family_games_appid to exist: %v", err)
	}
}

func TestSteamJournalMigration_SeededPreservesLegacyData(t *testing.T) {
	conn, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("failed to open in-memory sqlite: %v", err)
	}
	defer conn.Close()

	db := &DB{conn: conn}
	if err := db.migrate(); err != nil {
		t.Fatalf("initial migrate failed: %v", err)
	}

	// Seed legacy personal games, ratings, and backlog
	if _, err := conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url)
		VALUES (730, 'Counter-Strike 2', 1200, 60, 'https://example.com/730.jpg')
	`); err != nil {
		t.Fatalf("seed steam_games failed: %v", err)
	}
	if _, err := conn.Exec(`
		INSERT INTO steam_game_ratings (appid, tier, score, notes, updated_at)
		VALUES (730, 'S', 10, 'Legacy note', 1700000000),
		       (999999, 'B', 7, 'Orphaned rating', 1700000001)
	`); err != nil {
		t.Fatalf("seed steam_game_ratings failed: %v", err)
	}
	if _, err := conn.Exec(`
		INSERT INTO steam_backlog_queue (appid, rank_order, status, notes, added_at)
		VALUES (555, 1, 'playing', 'Backlog note', 1700000002)
	`); err != nil {
		t.Fatalf("seed steam_backlog_queue failed: %v", err)
	}

	// Re-run migrate on seeded DB
	if err := db.migrate(); err != nil {
		t.Fatalf("rerun migrate on seeded DB failed: %v", err)
	}

	// Verify legacy playtime, ratings, and notes are intact
	var playtime int
	if err := conn.QueryRow(`SELECT playtime_forever FROM steam_games WHERE appid = 730`).Scan(&playtime); err != nil {
		t.Fatalf("query steam_games failed: %v", err)
	}
	if playtime != 1200 {
		t.Fatalf("expected playtime 1200, got %d", playtime)
	}

	var tier, notes string
	var score int
	if err := conn.QueryRow(`SELECT tier, score, notes FROM steam_game_ratings WHERE appid = 999999`).Scan(&tier, &score, &notes); err != nil {
		t.Fatalf("query orphaned rating failed: %v", err)
	}
	if tier != "B" || score != 7 || notes != "Orphaned rating" {
		t.Fatalf("unexpected orphaned rating values: %q %d %q", tier, score, notes)
	}

	// Verify no annual records were synthesized from legacy timestamps
	var yearCount int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM steam_year_games`).Scan(&yearCount); err != nil {
		t.Fatalf("count steam_year_games failed: %v", err)
	}
	if yearCount != 0 {
		t.Fatalf("expected 0 steam_year_games rows, got %d", yearCount)
	}

	// Verify catalog backfill
	var catName, catHeader string
	if err := conn.QueryRow(`SELECT name, header_url FROM steam_tier_catalog WHERE appid = 730`).Scan(&catName, &catHeader); err != nil {
		t.Fatalf("query backfilled 730 failed: %v", err)
	}
	if catName != "Counter-Strike 2" || catHeader != "https://example.com/730.jpg" {
		t.Fatalf("unexpected catalog backfill for 730: %q %q", catName, catHeader)
	}

	var orphanName string
	if err := conn.QueryRow(`SELECT name FROM steam_tier_catalog WHERE appid = 999999`).Scan(&orphanName); err != nil {
		t.Fatalf("query backfilled 999999 failed: %v", err)
	}
	if orphanName != "Steam app 999999" {
		t.Fatalf("expected fallback name 'Steam app 999999', got %q", orphanName)
	}
}
