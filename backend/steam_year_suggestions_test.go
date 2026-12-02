package backend

import (
	"slices"
	"testing"
)

func TestSteamYearSuggestions_ValidationAndEmpty(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	if _, err := app.GetSteamYearSuggestions(2025, "UTC"); err == nil {
		t.Fatalf("expected error for non-America/Mexico_City timezone")
	}
	if _, err := app.GetSteamYearSuggestions(2025, "Invalid/Zone"); err == nil {
		t.Fatalf("expected error for invalid timezone")
	}
	if _, err := app.GetSteamYearSuggestions(1969, "America/Mexico_City"); err == nil {
		t.Fatalf("expected error for year < 1970")
	}
	if _, err := app.GetSteamYearSuggestions(2099, "America/Mexico_City"); err == nil {
		t.Fatalf("expected error for future year")
	}

	got, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got == nil || len(got) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", got)
	}
}

func TestSteamYearSuggestions_IdentityAndTagRules(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	app.config.TagPlaylistConfigs = map[string]TagPlaylistConfig{
		"Elden Ring": {VodPlaylistID: "PL_ER_VOD", ClipPlaylistID: "PL_ER_CLIP"},
		"Hades":      {VodPlaylistID: "PL_HADES_VOD"},
	}

	// Seed catalog + cache
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url)
		VALUES (1245620, 'Elden Ring', 0, 0, ''),
		       (1145360, 'Hades', 0, 0, ''),
		       (999001, 'Collide A', 0, 0, ''),
		       (999002, 'Collide B', 0, 0, '')
	`); err != nil {
		t.Fatalf("seed steam_games: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_app_cache (game_name, app_id)
		VALUES ('Elden Ring', '1245620'),
		       ('Hades', 'NOT_FOUND'),
		       ('Collide', '999001'),
		       ('collide', '999002')
	`); err != nil {
		t.Fatalf("seed steam_app_cache: %v", err)
	}

	// Seed videos:
	// v1: explicit tag wins over conflicting playlist tag
	// v2: missing game_tag, unique playlist tag -> playlist_tag
	// v3: missing game_tag, conflicting playlist tags -> ambiguous_tag
	// v4: missing game_tag, no playlist -> missing_tag
	// v5: explicit tag with NOT_FOUND in cache, exact catalog title match -> resolves Hades via catalog
	// v6: colliding cache mapping -> ambiguous_appid
	if _, err := app.db.conn.Exec(`
		INSERT INTO yt_videos (id, title, game_tag, published_at)
		VALUES ('v1', 'Session 2025-05-01', 'Elden Ring', '2025-05-02T12:00:00Z'),
		       ('v2', 'Boss fight 2025-06-01', '', '2025-06-02T12:00:00Z'),
		       ('v3', 'Mashup 2025-07-01', '', '2025-07-02T12:00:00Z'),
		       ('v4', 'Elden Ring no tag 2025-08-01', '', '2025-08-02T12:00:00Z'),
		       ('v5', 'Escape 2025-09-01', 'hades', '2025-09-02T12:00:00Z'),
		       ('v6', 'Collide 2025-10-01', 'Collide', '2025-10-02T12:00:00Z')
	`); err != nil {
		t.Fatalf("seed yt_videos: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO yt_playlist_items (playlist_id, video_id, position)
		VALUES ('PL_HADES_VOD', 'v1', 1),
		       ('PL_ER_VOD', 'v2', 1),
		       ('PL_ER_CLIP', 'v2', 2),
		       ('PL_ER_VOD', 'v3', 1),
		       ('PL_HADES_VOD', 'v3', 2)
	`); err != nil {
		t.Fatalf("seed yt_playlist_items: %v", err)
	}

	got, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions failed: %v", err)
	}

	byID := map[string]SteamYearSuggestion{}
	for _, s := range got {
		byID[s.VideoID] = s
	}

	if byID["v1"].Tag != "Elden Ring" || byID["v1"].TagOrigin != "video_tag" || byID["v1"].AppID == nil || *byID["v1"].AppID != 1245620 {
		t.Fatalf("v1 unexpected: %+v", byID["v1"])
	}
	if byID["v2"].Tag != "Elden Ring" || byID["v2"].TagOrigin != "playlist_tag" || byID["v2"].AppID == nil || *byID["v2"].AppID != 1245620 {
		t.Fatalf("v2 unexpected: %+v", byID["v2"])
	}
	if byID["v3"].TagOrigin != "unresolved" || !slices.Contains(byID["v3"].ReviewReasons, "ambiguous_tag") {
		t.Fatalf("v3 unexpected: %+v", byID["v3"])
	}
	if byID["v4"].TagOrigin != "unresolved" || byID["v4"].Tag != "" || !slices.Contains(byID["v4"].ReviewReasons, "missing_tag") {
		t.Fatalf("v4 unexpected (must not guess from title): %+v", byID["v4"])
	}
	if byID["v5"].Tag != "Hades" || byID["v5"].AppID == nil || *byID["v5"].AppID != 1145360 {
		t.Fatalf("v5 unexpected: %+v", byID["v5"])
	}
	if byID["v6"].AppID != nil || !slices.Contains(byID["v6"].ReviewReasons, "ambiguous_appid") {
		t.Fatalf("v6 unexpected: %+v", byID["v6"])
	}
}

func TestSteamYearSuggestions_DateAndTimezoneBoundaryRules(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Dec 2025 title published Jan 2026 -> visible in 2025 and 2026, proposes 2025.
	// New Year UTC 2026-01-01T05:00:00Z is 2025-12-31 23:00 in America/Mexico_City (UTC-6).
	// Multiple dates in title -> conflict, suggestedYear nil, visible in any year.
	// Missing date -> unknown, suggestedYear nil, visible in any year.
	if _, err := app.db.conn.Exec(`
		INSERT INTO yt_videos (id, title, game_tag, published_at)
		VALUES ('d1', 'Finale 2025-12-28', 'TagA', '2026-01-03T12:00:00Z'),
		       ('d2', 'Midnight stream', 'TagA', '2026-01-01T05:00:00Z'),
		       ('d3', '2025-01-01 vs 2025-02-02', 'TagA', '2025-03-01T12:00:00Z'),
		       ('d4', 'No date at all', 'TagA', '')
	`); err != nil {
		t.Fatalf("seed yt_videos: %v", err)
	}

	s2025, err := app.GetSteamYearSuggestions(2025, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions 2025: %v", err)
	}
	by2025 := map[string]SteamYearSuggestion{}
	for _, s := range s2025 {
		by2025[s.VideoID] = s
	}
	if by2025["d1"].SuggestedYear == nil || *by2025["d1"].SuggestedYear != 2025 || by2025["d1"].DateBasis != "title" {
		t.Fatalf("d1 in 2025 unexpected: %+v", by2025["d1"])
	}
	if by2025["d2"].SuggestedYear == nil || *by2025["d2"].SuggestedYear != 2025 || by2025["d2"].EvidenceDate != "2025-12-31" {
		t.Fatalf("d2 New Year Mexico City boundary unexpected: %+v", by2025["d2"])
	}
	if by2025["d3"].SuggestedYear != nil || by2025["d3"].DateBasis != "conflict" || !slices.Contains(by2025["d3"].ReviewReasons, "conflicting_dates") {
		t.Fatalf("d3 conflict unexpected: %+v", by2025["d3"])
	}
	if by2025["d4"].SuggestedYear != nil || by2025["d4"].DateBasis != "unknown" || !slices.Contains(by2025["d4"].ReviewReasons, "missing_date") {
		t.Fatalf("d4 unknown unexpected: %+v", by2025["d4"])
	}

	s2026, err := app.GetSteamYearSuggestions(2026, "America/Mexico_City")
	if err != nil {
		t.Fatalf("GetSteamYearSuggestions 2026: %v", err)
	}
	by2026 := map[string]SteamYearSuggestion{}
	for _, s := range s2026 {
		by2026[s.VideoID] = s
	}
	// d1 has publication in 2026 so it appears when reviewing 2026, while still proposing 2025.
	if d1, ok := by2026["d1"]; !ok || d1.SuggestedYear == nil || *d1.SuggestedYear != 2025 {
		t.Fatalf("d1 should be visible in 2026 proposing 2025, got %+v", d1)
	}
	// d2 was published in 2025 in Mexico City, so it should NOT appear in 2026.
	if _, ok := by2026["d2"]; ok {
		t.Fatalf("d2 should not appear in 2026")
	}
}
