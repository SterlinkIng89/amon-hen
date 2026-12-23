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

func TestSteamYearEvidence_UnlinkRestoresSuggestions(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	seedEvidenceTestFixture(t, app)

	suggestions, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions: %v", err)
	}
	if len(suggestions) != 2 {
		t.Fatalf("expected 2 initial suggestions, got %d", len(suggestions))
	}

	s1 := suggestions[0]
	if err := app.ConfirmSteamYearSuggestion(s1.SourceKey, s1.Fingerprint, "Elden Ring", 1245620, 2025); err != nil {
		t.Fatalf("ConfirmSteamYearSuggestion: %v", err)
	}

	afterConfirm, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions after confirm: %v", err)
	}
	if len(afterConfirm) != 1 {
		t.Fatalf("expected 1 suggestion after confirm, got %d", len(afterConfirm))
	}

	if err := app.UnlinkSteamYearEvidence(2025, 1245620); err != nil {
		t.Fatalf("UnlinkSteamYearEvidence: %v", err)
	}

	yearGames, err := app.GetSteamYearGames(2025)
	if err != nil {
		t.Fatalf("GetSteamYearGames: %v", err)
	}
	if len(yearGames) != 0 {
		t.Fatalf("expected 0 year games after unlink, got %+v", yearGames)
	}

	afterUnlink, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions after unlink: %v", err)
	}
	if len(afterUnlink) != 2 {
		t.Fatalf("expected 2 suggestions restored after unlink, got %d", len(afterUnlink))
	}
}

func TestSteamYearEvidence_UnlinkPreservesReviewedAnnualFields(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	seedEvidenceTestFixture(t, app)
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_year_games (year, appid, status, notes, tier, score, rank_order, created_at, updated_at)
		VALUES (2025, 1245620, 'completed', 'Keep this review', 'S', 10, 2, 1700000000, 1700000000)
	`); err != nil {
		t.Fatalf("seed annual entry: %v", err)
	}

	suggestions, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions: %v", err)
	}
	suggestion := suggestions[0]
	if err := app.ConfirmSteamYearSuggestion(suggestion.SourceKey, suggestion.Fingerprint, "Elden Ring", 1245620, 2025); err != nil {
		t.Fatalf("ConfirmSteamYearSuggestion: %v", err)
	}
	if err := app.UnlinkSteamYearEvidence(2025, 1245620); err != nil {
		t.Fatalf("UnlinkSteamYearEvidence: %v", err)
	}

	var status, notes, tier string
	var score, rankOrder int
	if err := app.db.conn.QueryRow(`
		SELECT status, notes, tier, score, rank_order
		FROM steam_year_games WHERE year = 2025 AND appid = 1245620
	`).Scan(&status, &notes, &tier, &score, &rankOrder); err != nil {
		t.Fatalf("query annual entry after unlink: %v", err)
	}
	if status != "completed" || notes != "Keep this review" || tier != "S" || score != 10 || rankOrder != 2 {
		t.Fatalf("unlink changed reviewed annual fields: %q %q %q %d %d", status, notes, tier, score, rankOrder)
	}
}

func TestSteamYearPlayedGames_MergesSourcesWithoutConfirm(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// 2025-06-15 12:00:00 America/Mexico_City (UTC-6) = 1749988800 + 6h = 1750010400
	steamLastPlayed2025 := int64(1750010400)
	// 2024-06-15 12:00:00 UTC
	steamLastPlayed2024 := int64(1718452800)

	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url, rtime_last_played)
		VALUES (1245620, 'Elden Ring', 1200, 0, '', ?),
		       (1145360, 'Hades', 600, 0, '', ?),
		       (620, 'Portal 2', 300, 0, '', ?)
	`, steamLastPlayed2025, steamLastPlayed2025, steamLastPlayed2024); err != nil {
		t.Fatalf("seed steam_games: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_app_cache (game_name, app_id)
		VALUES ('Elden Ring', '1245620')
	`); err != nil {
		t.Fatalf("seed steam_app_cache: %v", err)
	}
	// Confirmed manual/rated entry for Elden Ring and manual-only entry for Portal 2 in 2025.
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_year_games (year, appid, status, notes, tier, score, rank_order, created_at, updated_at)
		VALUES (2025, 1245620, 'completed', 'Great boss fights', 'S', 10, 1, 1700000000, 1700000000),
		       (2025, 620, 'played', 'Co-op replay', 'A', 9, 1, 1700000000, 1700000000)
	`); err != nil {
		t.Fatalf("seed steam_year_games: %v", err)
	}
	// YouTube videos:
	// - Elden Ring: 2 videos in 2025 (1h + 30m15s = 5415s), NO confirm step in steam_year_evidence
	// - Valorant: unlinked YouTube tag (no AppID) in 2025 (45m = 2700s + 15m = 900s -> 3600s)
	// - Elden Ring 2024 video: must NOT count toward 2025
	if _, err := app.db.conn.Exec(`
		INSERT INTO yt_videos (id, title, game_tag, published_at, duration)
		VALUES ('er1', 'Elden Ring Part 1 2025-05-01', 'Elden Ring', '2025-05-02T12:00:00Z', 'PT1H'),
		       ('er2', 'Elden Ring Part 2 2025-05-03', 'Elden Ring', '2025-05-04T12:00:00Z', 'PT30M15S'),
		       ('val1', 'Valorant Ranked 2025-07-01', 'Valorant', '2025-07-01T18:00:00Z', 'PT45M'),
		       ('val2', 'Valorant Clutches 2025-07-02', 'valorant', '2025-07-02T18:00:00Z', 'PT15M'),
		       ('er_old', 'Elden Ring Old 2024-01-10', 'Elden Ring', '2024-01-10T12:00:00Z', 'PT2H')
	`); err != nil {
		t.Fatalf("seed yt_videos: %v", err)
	}

	if _, err := app.GetSteamYearPlayedGames(2025, "UTC"); err == nil {
		t.Fatalf("expected error for unsupported timezone")
	}
	if _, err := app.GetSteamYearPlayedGames(1969, "America/Mexico_City"); err == nil {
		t.Fatalf("expected error for out-of-range year")
	}

	games, err := app.GetSteamYearPlayedGames(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearPlayedGames failed: %v", err)
	}
	if len(games) != 4 {
		t.Fatalf("expected 4 games (Elden Ring, Valorant, Hades, Portal 2), got %d: %+v", len(games), games)
	}

	byKey := make(map[string]SteamYearPlayedGame)
	for _, g := range games {
		key := g.Name
		byKey[key] = g
	}

	er, ok := byKey["Elden Ring"]
	if !ok {
		t.Fatalf("missing Elden Ring in %+v", games)
	}
	if er.AppID != 1245620 || er.PlayedSeconds != 5415 || er.Tier != "S" || er.Notes != "Great boss fights" || er.Source != "youtube" || er.LastPlayedAt == "" {
		t.Fatalf("unexpected Elden Ring entry: %+v", er)
	}

	val, ok := byKey["Valorant"]
	if !ok {
		t.Fatalf("missing unlinked Valorant in %+v", games)
	}
	if val.AppID != 0 || val.PlayedSeconds != 3600 || val.Source != "youtube" || val.LastPlayedAt == "" {
		t.Fatalf("unexpected Valorant entry: %+v", val)
	}

	hades, ok := byKey["Hades"]
	if !ok {
		t.Fatalf("missing Steam-only Hades in %+v", games)
	}
	if hades.AppID != 1145360 || hades.PlayedSeconds != 0 || hades.Source != "steam" || hades.LastPlayedAt == "" {
		t.Fatalf("unexpected Hades entry: %+v", hades)
	}

	portal2, ok := byKey["Portal 2"]
	if !ok {
		t.Fatalf("missing manual Portal 2 in %+v", games)
	}
	if portal2.AppID != 620 || portal2.PlayedSeconds != 0 || portal2.Tier != "A" || portal2.Notes != "Co-op replay" || portal2.Source != "manual" {
		t.Fatalf("unexpected Portal 2 entry: %+v", portal2)
	}
}

func TestSteamYearPlayedGames_RespectsDismissals(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	steamLastPlayed2025 := int64(1750010400)
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url, rtime_last_played)
		VALUES (1245620, 'Elden Ring', 1200, 0, '', ?),
		       (1145360, 'Hades', 600, 0, '', ?)
	`, steamLastPlayed2025, steamLastPlayed2025); err != nil {
		t.Fatalf("seed steam_games: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_app_cache (game_name, app_id)
		VALUES ('Elden Ring', '1245620'),
		       ('Hades', '1145360')
	`); err != nil {
		t.Fatalf("seed steam_app_cache: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO yt_videos (id, title, game_tag, published_at, duration)
		VALUES ('er1', 'Elden Ring 2025-05-01', 'Elden Ring', '2025-05-02T12:00:00Z', 'PT1H'),
		       ('hades1', 'Hades 2025-05-03', 'Hades', '2025-05-03T12:00:00Z', 'PT30M'),
		       ('hades2', 'Hades 2025-05-04', 'Hades', '2025-05-04T12:00:00Z', 'PT20M')
	`); err != nil {
		t.Fatalf("seed yt_videos: %v", err)
	}

	// Remove Elden Ring from 2025 -> records steam_last_played:1245620 dismissal.
	if err := app.RemoveSteamYearGame(2025, 1245620); err != nil {
		t.Fatalf("RemoveSteamYearGame: %v", err)
	}
	// Dismiss one Hades YouTube video.
	if err := app.DismissSteamYearSuggestion("youtube:hades1", 2025); err != nil {
		t.Fatalf("DismissSteamYearSuggestion: %v", err)
	}

	games, err := app.GetSteamYearPlayedGames(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearPlayedGames: %v", err)
	}
	if len(games) != 1 {
		t.Fatalf("expected only Hades after Elden Ring removal, got %+v", games)
	}
	if games[0].AppID != 1145360 || games[0].PlayedSeconds != 1200 {
		t.Fatalf("expected Hades with 1200s (20m from hades2 only), got %+v", games[0])
	}
}
