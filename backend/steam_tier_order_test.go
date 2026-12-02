package backend

import (
	"testing"
)

func seedPersonalGameWithPlaytime(t *testing.T, app *App, appID int, name string, playtimeForever int) {
	t.Helper()
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url)
		VALUES (?, ?, ?, 0, '')
		ON CONFLICT(appid) DO UPDATE SET name = excluded.name, playtime_forever = excluded.playtime_forever
	`, appID, name, playtimeForever); err != nil {
		t.Fatalf("failed to seed steam_games %d: %v", appID, err)
	}
	seedCatalogGame(t, app, appID, name)
}

func TestSteamTierOrderGlobalFallbackAndMoves(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Seed games with various scores, playtimes, names, and appIDs to test fallback ordering:
	// score DESC, personal minutes DESC, name ASC, AppID ASC.
	seedPersonalGameWithPlaytime(t, app, 10, "Zelda-like", 500)
	seedPersonalGameWithPlaytime(t, app, 20, "Alpha", 100)
	seedPersonalGameWithPlaytime(t, app, 30, "Beta", 100)
	seedPersonalGameWithPlaytime(t, app, 40, "Alpha", 100)
	seedPersonalGameWithPlaytime(t, app, 50, "Unrated Catalog", 200)

	// Insert raw steam_game_ratings without steam_global_tier_order to test initial fallback.
	for _, r := range []struct {
		id    int
		tier  string
		score int
		notes string
	}{
		{10, "A", 8, "Ten"},
		{20, "A", 9, "Twenty"},
		{30, "A", 8, "Thirty"},
		{40, "A", 9, "Forty"},
	} {
		if _, err := app.db.conn.Exec(`
			INSERT INTO steam_game_ratings (appid, tier, score, notes, updated_at)
			VALUES (?, ?, ?, ?, 1000)
		`, r.id, r.tier, r.score, r.notes); err != nil {
			t.Fatalf("failed to seed rating %d: %v", r.id, err)
		}
	}

	// Expected fallback order in tier A:
	// score 9: 20 ("Alpha", id 20) before 40 ("Alpha", id 40)
	// score 8: 10 (500 min) before 30 (100 min)
	positions, err := app.GetSteamTierPositions(0)
	if err != nil {
		t.Fatalf("GetSteamTierPositions(0) failed: %v", err)
	}
	wantFallback := []int{20, 40, 10, 30}
	if len(positions) != len(wantFallback) {
		t.Fatalf("expected %d positions, got %d", len(wantFallback), len(positions))
	}
	for i, wantID := range wantFallback {
		if positions[i].AppID != wantID || positions[i].RankOrder != i+1 {
			t.Fatalf("at index %d: expected (appid=%d, rank=%d), got %+v", i, wantID, i+1, positions[i])
		}
	}

	// 1. Same-tier move: move 30 before 20 -> [30, 20, 40, 10]
	if err := app.MoveSteamTierGame(0, 30, "A", 20); err != nil {
		t.Fatalf("same-tier move failed: %v", err)
	}
	// Duplicate move should be idempotent.
	if err := app.MoveSteamTierGame(0, 30, "A", 20); err != nil {
		t.Fatalf("duplicate same-tier move failed: %v", err)
	}
	// Same-card no-op (30 before 30 in A).
	if err := app.MoveSteamTierGame(0, 30, "A", 30); err != nil {
		t.Fatalf("same-card no-op failed: %v", err)
	}

	positions, err = app.GetSteamTierPositions(0)
	if err != nil {
		t.Fatalf("GetSteamTierPositions(0) after same-tier move failed: %v", err)
	}
	wantAfterSame := []int{30, 20, 40, 10}
	for i, wantID := range wantAfterSame {
		if positions[i].AppID != wantID || positions[i].RankOrder != i+1 {
			t.Fatalf("after same-tier move at %d: expected %d, got %+v", i, wantID, positions[i])
		}
	}

	// 2. Empty-tier drop of unrated catalog game 50 into tier S (beforeAppID=0) -> gets default score 10.
	if err := app.MoveSteamTierGame(0, 50, "S", 0); err != nil {
		t.Fatalf("empty-tier unrated move failed: %v", err)
	}
	var score50 int
	var tier50 string
	_ = app.db.conn.QueryRow(`SELECT tier, score FROM steam_game_ratings WHERE appid = 50`).Scan(&tier50, &score50)
	if tier50 != "S" || score50 != 10 {
		t.Errorf("expected unrated drop to S to get score 10, got tier=%q score=%d", tier50, score50)
	}

	// 3. Cross-tier move: move 20 (score 9, notes "Twenty") from A to S before 50 -> preserves score 9 & notes "Twenty".
	if err := app.MoveSteamTierGame(0, 20, "S", 50); err != nil {
		t.Fatalf("cross-tier move failed: %v", err)
	}
	var tier20 string
	var score20 int
	var notes20 string
	_ = app.db.conn.QueryRow(`SELECT tier, score, notes FROM steam_game_ratings WHERE appid = 20`).Scan(&tier20, &score20, &notes20)
	if tier20 != "S" || score20 != 9 || notes20 != "Twenty" {
		t.Errorf("expected cross-tier move to preserve score 9 and notes 'Twenty', got (%q, %d, %q)", tier20, score20, notes20)
	}

	// Verify source tier A compacted [30:1, 40:2, 10:3] and destination S [20:1, 50:2].
	positions, err = app.GetSteamTierPositions(0)
	if err != nil {
		t.Fatalf("GetSteamTierPositions(0) after cross-tier move failed: %v", err)
	}
	wantCombined := []SteamTierPosition{
		{AppID: 20, RankOrder: 1},
		{AppID: 50, RankOrder: 2},
		{AppID: 30, RankOrder: 1},
		{AppID: 40, RankOrder: 2},
		{AppID: 10, RankOrder: 3},
	}
	if len(positions) != len(wantCombined) {
		t.Fatalf("expected %d positions, got %d: %+v", len(wantCombined), len(positions), positions)
	}
	for i, w := range wantCombined {
		if positions[i] != w {
			t.Errorf("at %d: expected %+v, got %+v", i, w, positions[i])
		}
	}

	// 4. Invalid anchor must fail with no partial changes (e.g., move 10 to S before 40, where 40 is in A, not S).
	if err := app.MoveSteamTierGame(0, 10, "S", 40); err == nil {
		t.Fatalf("expected error for anchor 40 not in destination tier S")
	}
	var tier10 string
	_ = app.db.conn.QueryRow(`SELECT tier FROM steam_game_ratings WHERE appid = 10`).Scan(&tier10)
	if tier10 != "A" {
		t.Errorf("expected 10 to remain in tier A after failed move, got %q", tier10)
	}
}

func TestSteamTierOrderAnnualIsolation(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	seedPersonalGameWithPlaytime(t, app, 100, "Game A", 120)
	seedPersonalGameWithPlaytime(t, app, 200, "Game B", 60)

	// Global rating for 100 must remain untouched.
	if err := app.UpsertSteamGameRating(100, "D", 2, "Global D"); err != nil {
		t.Fatalf("UpsertSteamGameRating failed: %v", err)
	}

	// Add 100 and 200 to 2025 and 2026.
	for _, y := range []int{2025, 2026} {
		if err := app.UpsertSteamYearGame(y, 100, "completed", "202x note 100"); err != nil {
			t.Fatalf("UpsertSteamYearGame(%d, 100) failed: %v", y, err)
		}
		if err := app.UpsertSteamYearGame(y, 200, "played", "202x note 200"); err != nil {
			t.Fatalf("UpsertSteamYearGame(%d, 200) failed: %v", y, err)
		}
	}

	// Move unrated 2025 members into B: 100 first, then 200 before 100.
	if err := app.MoveSteamTierGame(2025, 100, "B", 0); err != nil {
		t.Fatalf("MoveSteamTierGame 2025 100->B failed: %v", err)
	}
	if err := app.MoveSteamTierGame(2025, 200, "B", 100); err != nil {
		t.Fatalf("MoveSteamTierGame 2025 200->B before 100 failed: %v", err)
	}

	pos2025, err := app.GetSteamTierPositions(2025)
	if err != nil {
		t.Fatalf("GetSteamTierPositions(2025) failed: %v", err)
	}
	if len(pos2025) != 2 || pos2025[0].AppID != 200 || pos2025[1].AppID != 100 {
		t.Fatalf("unexpected 2025 positions: %+v", pos2025)
	}

	// 2026 should still have 0 rated positions, and Global 100 should still be tier D score 2.
	pos2026, err := app.GetSteamTierPositions(2026)
	if err != nil {
		t.Fatalf("GetSteamTierPositions(2026) failed: %v", err)
	}
	if len(pos2026) != 0 {
		t.Fatalf("expected 0 rated positions in 2026, got %+v", pos2026)
	}

	var globalTier string
	var globalScore int
	_ = app.db.conn.QueryRow(`SELECT tier, score FROM steam_game_ratings WHERE appid = 100`).Scan(&globalTier, &globalScore)
	if globalTier != "D" || globalScore != 2 {
		t.Errorf("expected global 100 untouched (D, 2), got (%q, %d)", globalTier, globalScore)
	}

	// Invalid anchor in 2025 rolls back cleanly.
	if err := app.MoveSteamTierGame(2025, 200, "A", 999); err == nil {
		t.Fatalf("expected error for missing anchor 999 in 2025")
	}
}
