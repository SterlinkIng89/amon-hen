package backend

import (
	"strings"
	"testing"
)

func seedEvidenceTestFixture(t *testing.T, app *App) {
	t.Helper()
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url)
		VALUES (1245620, 'Elden Ring', 0, 0, ''),
		       (1145360, 'Hades', 0, 0, '')
	`); err != nil {
		t.Fatalf("seed steam_games: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_app_cache (game_name, app_id)
		VALUES ('Elden Ring', '1245620')
	`); err != nil {
		t.Fatalf("seed steam_app_cache: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO yt_videos (id, title, game_tag, published_at)
		VALUES ('vid1', 'Elden Ring Run 2025-05-01', 'Elden Ring', '2025-05-02T12:00:00Z'),
		       ('vid2', 'Elden Ring Boss 2025-05-03', 'Elden Ring', '2025-05-04T12:00:00Z')
	`); err != nil {
		t.Fatalf("seed yt_videos: %v", err)
	}
}

func TestSteamYearEvidence_ConfirmIdempotentPreservesAnnualFields(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	seedEvidenceTestFixture(t, app)

	// Pre-existing annual review with custom status, notes, tier, score, rank_order.
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_year_games (year, appid, status, notes, tier, score, rank_order, created_at, updated_at)
		VALUES (2025, 1245620, 'completed', 'Amazing DLC', 'S', 10, 2, 1700000000, 1700000000)
	`); err != nil {
		t.Fatalf("seed existing annual row: %v", err)
	}

	suggestions, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions: %v", err)
	}
	if len(suggestions) != 2 {
		t.Fatalf("expected 2 suggestions, got %d", len(suggestions))
	}

	s1 := suggestions[0]
	if err := app.ConfirmSteamYearSuggestion(s1.SourceKey, s1.Fingerprint, "Elden Ring", 1245620, 2025); err != nil {
		t.Fatalf("ConfirmSteamYearSuggestion failed: %v", err)
	}

	// Repeat confirmation with same AppID must be idempotent.
	if err := app.ConfirmSteamYearSuggestion(s1.SourceKey, s1.Fingerprint, "Elden Ring", 1245620, 2025); err != nil {
		t.Fatalf("repeat ConfirmSteamYearSuggestion failed: %v", err)
	}

	// Conflicting AppID for same year + sourceKey must fail.
	if err := app.ConfirmSteamYearSuggestion(s1.SourceKey, s1.Fingerprint, "Elden Ring", 1145360, 2025); err == nil {
		t.Fatalf("expected conflict error when confirming with different AppID")
	}

	// Existing annual row fields must be untouched.
	var status, notes, tier string
	var score, rankOrder int
	if err := app.db.conn.QueryRow(`
		SELECT status, notes, tier, score, rank_order
		FROM steam_year_games
		WHERE year = 2025 AND appid = 1245620
	`).Scan(&status, &notes, &tier, &score, &rankOrder); err != nil {
		t.Fatalf("query steam_year_games: %v", err)
	}
	if status != "completed" || notes != "Amazing DLC" || tier != "S" || score != 10 || rankOrder != 2 {
		t.Fatalf("existing annual fields overwritten: %q %q %q %d %d", status, notes, tier, score, rankOrder)
	}

	// Confirmed source is suppressed from subsequent suggestions for that year.
	after, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions after confirm: %v", err)
	}
	if len(after) != 1 || after[0].SourceKey == s1.SourceKey {
		t.Fatalf("expected confirmed source to be suppressed, got %+v", after)
	}
}

func TestSteamYearEvidence_StaleRemovedDismissalAndDeletedSource(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	seedEvidenceTestFixture(t, app)

	suggestions, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions: %v", err)
	}
	s1 := suggestions[0]
	s2 := suggestions[1]

	// Stale fingerprint after source title change.
	if _, err := app.db.conn.Exec(`UPDATE yt_videos SET title = 'Changed Title 2025-05-01' WHERE id = ?`, s1.VideoID); err != nil {
		t.Fatalf("update yt_videos: %v", err)
	}
	err = app.ConfirmSteamYearSuggestion(s1.SourceKey, s1.Fingerprint, "Elden Ring", 1245620, 2025)
	if err == nil || !strings.Contains(err.Error(), "Source changed; refresh suggestions") {
		t.Fatalf("expected stale fingerprint error, got %v", err)
	}

	// Refresh and confirm s1.
	refreshed, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("refresh suggestions: %v", err)
	}
	var freshS1 SteamYearSuggestion
	for _, s := range refreshed {
		if s.SourceKey == s1.SourceKey {
			freshS1 = s
			break
		}
	}
	if err := app.ConfirmSteamYearSuggestion(freshS1.SourceKey, freshS1.Fingerprint, "Elden Ring", 1245620, 2025); err != nil {
		t.Fatalf("confirm freshS1: %v", err)
	}

	// Remove annual membership; evidence remains and repeat confirm returns specific error.
	if err := app.RemoveSteamYearGame(2025, 1245620); err != nil {
		t.Fatalf("RemoveSteamYearGame: %v", err)
	}
	err = app.ConfirmSteamYearSuggestion(freshS1.SourceKey, freshS1.Fingerprint, "Elden Ring", 1245620, 2025)
	if err == nil || !strings.Contains(err.Error(), "Entry removed; add manually to restore") {
		t.Fatalf("expected removed membership error, got %v", err)
	}

	// Dismiss s2 for 2025; suppressed in 2025.
	if err := app.DismissSteamYearSuggestion(s2.SourceKey, 2025); err != nil {
		t.Fatalf("DismissSteamYearSuggestion: %v", err)
	}
	afterDismiss, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions after dismiss: %v", err)
	}
	if len(afterDismiss) != 0 {
		t.Fatalf("expected 0 suggestions after confirm+dismiss, got %d", len(afterDismiss))
	}

	// Deleted source video cannot be confirmed, while previously confirmed evidence stays intact.
	if _, err := app.db.conn.Exec(`DELETE FROM yt_videos WHERE id = ?`, s2.VideoID); err != nil {
		t.Fatalf("delete yt_video: %v", err)
	}
	if err := app.ConfirmSteamYearSuggestion(s2.SourceKey, s2.Fingerprint, "Elden Ring", 1245620, 2025); err == nil {
		t.Fatalf("expected error confirming deleted video")
	}

	var evidenceCount int
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_year_evidence WHERE year = 2025 AND source_key = ?`, freshS1.SourceKey).Scan(&evidenceCount); err != nil {
		t.Fatalf("count evidence: %v", err)
	}
	if evidenceCount != 1 {
		t.Fatalf("expected confirmed evidence to remain, got count=%d", evidenceCount)
	}
}
