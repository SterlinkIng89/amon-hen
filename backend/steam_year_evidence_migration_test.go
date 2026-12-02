package backend

import (
	"database/sql"
	"testing"

	_ "modernc.org/sqlite"
)

func TestSteamYearEvidenceMigration_FreshAndRepeated(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Running migrate again must be idempotent.
	if err := app.db.migrate(); err != nil {
		t.Fatalf("second migrate() failed: %v", err)
	}

	for _, table := range []string{"steam_year_evidence", "steam_year_dismissals"} {
		var name string
		err := app.db.conn.QueryRow(
			`SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
			table,
		).Scan(&name)
		if err != nil {
			t.Fatalf("expected table %s to exist: %v", table, err)
		}
	}

	// Verify appid > 0 check constraint on steam_year_evidence.
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_year_evidence (
			year, appid, source_key, source_title, source_tag, selected_tag,
			published_at, evidence_date, date_basis, fingerprint, confirmed_at
		) VALUES (2025, 0, 'youtube:abc', 'Title', 'Tag', 'Tag', '', '', 'unknown', 'fp', 1700000000)
	`); err == nil {
		t.Fatalf("expected CHECK (appid > 0) constraint to reject appid=0")
	}
}

func TestSteamYearEvidenceMigration_PreservesLegacyData(t *testing.T) {
	conn, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("failed to open in-memory sqlite: %v", err)
	}
	defer conn.Close()

	db := &DB{conn: conn}
	if err := db.migrate(); err != nil {
		t.Fatalf("initial migrate failed: %v", err)
	}

	if _, err := conn.Exec(`
		INSERT INTO steam_year_games (year, appid, status, notes, tier, score, rank_order, created_at, updated_at)
		VALUES (2024, 730, 'completed', 'Annual note', 'S', 10, 1, 1700000000, 1700000000)
	`); err != nil {
		t.Fatalf("seed steam_year_games failed: %v", err)
	}
	if _, err := conn.Exec(`
		INSERT INTO steam_game_ratings (appid, tier, score, notes, updated_at)
		VALUES (730, 'A', 9, 'Global note', 1700000001)
	`); err != nil {
		t.Fatalf("seed steam_game_ratings failed: %v", err)
	}
	if _, err := conn.Exec(`
		INSERT INTO steam_backlog_queue (appid, rank_order, status, notes, added_at)
		VALUES (555, 1, 'playing', 'Backlog note', 1700000002)
	`); err != nil {
		t.Fatalf("seed steam_backlog_queue failed: %v", err)
	}

	if err := db.migrate(); err != nil {
		t.Fatalf("repeated migrate failed: %v", err)
	}

	var yearNotes string
	if err := conn.QueryRow(`SELECT notes FROM steam_year_games WHERE year = 2024 AND appid = 730`).Scan(&yearNotes); err != nil {
		t.Fatalf("query steam_year_games failed: %v", err)
	}
	if yearNotes != "Annual note" {
		t.Fatalf("expected annual note preserved, got %q", yearNotes)
	}

	var globalNotes string
	if err := conn.QueryRow(`SELECT notes FROM steam_game_ratings WHERE appid = 730`).Scan(&globalNotes); err != nil {
		t.Fatalf("query steam_game_ratings failed: %v", err)
	}
	if globalNotes != "Global note" {
		t.Fatalf("expected global note preserved, got %q", globalNotes)
	}

	var backlogNotes string
	if err := conn.QueryRow(`SELECT notes FROM steam_backlog_queue WHERE appid = 555`).Scan(&backlogNotes); err != nil {
		t.Fatalf("query steam_backlog_queue failed: %v", err)
	}
	if backlogNotes != "Backlog note" {
		t.Fatalf("expected backlog note preserved, got %q", backlogNotes)
	}
}
