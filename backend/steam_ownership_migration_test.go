package backend

import (
	"database/sql"
	"testing"

	_ "modernc.org/sqlite"
)

func TestSteamOwnershipMigration_FreshAndRerun(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Running migrate a second time must be idempotent
	if err := app.db.migrate(); err != nil {
		t.Fatalf("second migrate() failed: %v", err)
	}

	expectedTables := []string{
		"steam_owned_catalog_games",
		"steam_owned_catalog_state",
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

	var count int
	var syncStatus string
	var lastSuccessAt int64
	var lastError string
	if err := app.db.conn.QueryRow(`
		SELECT COUNT(*), sync_status, last_success_at, last_error
		FROM steam_owned_catalog_state
		WHERE id = 1
	`).Scan(&count, &syncStatus, &lastSuccessAt, &lastError); err != nil {
		t.Fatalf("query steam_owned_catalog_state failed: %v", err)
	}
	if count != 1 || syncStatus != "never" || lastSuccessAt != 0 || lastError != "" {
		t.Fatalf("unexpected initial state row: count=%d status=%q lastSuccess=%d err=%q",
			count, syncStatus, lastSuccessAt, lastError)
	}
}

func TestSteamOwnershipMigration_LegacySeededDoesNotInferSelfOwnership(t *testing.T) {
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
		VALUES (730, 'S', 10, 'Legacy note', 1700000000)
	`); err != nil {
		t.Fatalf("seed steam_game_ratings failed: %v", err)
	}

	// Re-run migrate on seeded DB
	if err := db.migrate(); err != nil {
		t.Fatalf("rerun migrate on seeded DB failed: %v", err)
	}

	// Retained steam_games rows must NEVER be marked as verified self ownership
	var ownedCount int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM steam_owned_catalog_games`).Scan(&ownedCount); err != nil {
		t.Fatalf("count steam_owned_catalog_games failed: %v", err)
	}
	if ownedCount != 0 {
		t.Fatalf("expected 0 steam_owned_catalog_games rows from legacy seed, got %d", ownedCount)
	}

	var syncStatus string
	if err := conn.QueryRow(`SELECT sync_status FROM steam_owned_catalog_state WHERE id = 1`).Scan(&syncStatus); err != nil {
		t.Fatalf("query steam_owned_catalog_state failed: %v", err)
	}
	if syncStatus != "never" {
		t.Fatalf("expected sync_status 'never' for legacy seed, got %q", syncStatus)
	}
}
