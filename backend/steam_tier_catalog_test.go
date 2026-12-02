package backend

import "testing"

func TestSteamTierCatalog_DeduplicationOwnersAndPersonalTotals(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Seed 1 personal game (730) and achievements
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url)
		VALUES (730, 'Counter-Strike 2', 1200, 60, 'https://example.com/730.jpg');
		INSERT INTO steam_achievements (appid, total_achievements, achieved, progress_percent)
		VALUES (730, 10, 5, 50.0);
	`); err != nil {
		t.Fatalf("seed personal data failed: %v", err)
	}

	// Seed 2 family members: one ok, one unavailable (stale)
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_family_members (steamid, alias, sync_status, last_success_at, last_error)
		VALUES
			('76561198000000001', 'Alice', 'ok', 1700000000, ''),
			('76561198000000002', 'Bob', 'unavailable', 1700000000, 'private');
		INSERT INTO steam_family_games (steamid, appid, active, last_seen_at)
		VALUES
			('76561198000000001', 730, 1, 1700000000),
			('76561198000000002', 730, 1, 1700000000),
			('76561198000000001', 620, 1, 1700000000),
			('76561198000000002', 400, 1, 1700000000);
		INSERT INTO steam_tier_catalog (appid, name, header_url, manually_added)
		VALUES
			(730, 'Counter-Strike 2', 'https://example.com/730.jpg', 0),
			(620, 'Portal 2', 'https://example.com/620.jpg', 0),
			(400, 'Portal', 'https://example.com/400.jpg', 0);
	`); err != nil {
		t.Fatalf("seed family data failed: %v", err)
	}

	// Seed an orphaned rating and an orphaned backlog item
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_game_ratings (appid, tier, score, notes, updated_at)
		VALUES (999001, 'A', 8, 'Orphan rating', 1700000000);
		INSERT INTO steam_backlog_queue (appid, rank_order, status, notes, added_at)
		VALUES (620, 1, 'candidate', 'Family game in backlog', 1700000000);
	`); err != nil {
		t.Fatalf("seed ratings/backlog failed: %v", err)
	}

	// Add a manual game and reject invalid manual additions
	if err := app.AddSteamTierGame(0, "Bad"); err == nil {
		t.Fatalf("expected error for appID 0")
	}
	if err := app.AddSteamTierGame(12345, "   "); err == nil {
		t.Fatalf("expected error for empty game name")
	}
	if err := app.AddSteamTierGame(12345, "Manual Indie Game"); err != nil {
		t.Fatalf("AddSteamTierGame failed: %v", err)
	}

	catalog, err := app.GetSteamTierCatalog(false)
	if err != nil {
		t.Fatalf("GetSteamTierCatalog failed: %v", err)
	}

	byID := make(map[int]SteamTierCatalogItem, len(catalog))
	for _, item := range catalog {
		if _, dup := byID[item.Game.AppID]; dup {
			t.Fatalf("duplicate appid %d in catalog", item.Game.AppID)
		}
		byID[item.Game.AppID] = item
	}

	if len(byID) != 5 {
		t.Fatalf("expected 5 deduplicated catalog items, got %d", len(byID))
	}

	// Own + two family owners
	cs2 := byID[730]
	if !cs2.PersonalPlaytimeKnown || cs2.Game.PlaytimeForever != 1200 {
		t.Fatalf("expected personal playtime known (1200m) for 730, got %+v", cs2)
	}
	if cs2.OwnedByMe != nil {
		t.Fatalf("expected OwnedByMe=nil before self snapshot issue, got %v", *cs2.OwnedByMe)
	}
	if cs2.DetectedCopyCount != 2 || len(cs2.Owners) != 2 {
		t.Fatalf("expected 2 family owners for 730, got %+v", cs2.Owners)
	}
	if cs2.OwnershipCoverage != "partial" || cs2.Archived {
		t.Fatalf("expected partial coverage and non-archived for 730, got %+v", cs2)
	}

	// Family-only game with backlog
	portal2 := byID[620]
	if portal2.PersonalPlaytimeKnown || portal2.Game.PlaytimeForever != 0 {
		t.Fatalf("expected unknown personal playtime for family-only 620, got %+v", portal2)
	}
	if portal2.Game.BacklogNotes != "Family game in backlog" {
		t.Fatalf("expected backlog notes joined on family-only game, got %q", portal2.Game.BacklogNotes)
	}
	if portal2.OwnershipCoverage != "partial" {
		t.Fatalf("expected partial coverage for 620, got %q", portal2.OwnershipCoverage)
	}

	// Stale family-only game
	portal := byID[400]
	if portal.OwnershipCoverage != "stale" || !portal.Owners[0].Stale {
		t.Fatalf("expected stale coverage for 400, got %+v", portal)
	}

	// Orphaned rating
	orphan := byID[999001]
	if orphan.Game.Name != "Steam app 999001" || !orphan.Archived || orphan.OwnershipCoverage != "unknown" {
		t.Fatalf("unexpected orphaned rating item: %+v", orphan)
	}

	// Manual game
	manual := byID[12345]
	if !manual.ManuallyAdded || manual.Archived || manual.Game.Name != "Manual Indie Game" {
		t.Fatalf("unexpected manual game item: %+v", manual)
	}

	// Verify personal overall stats remain untouched by family/manual/orphaned entries
	overall, err := app.GetSteamOverallStats()
	if err != nil {
		t.Fatalf("GetSteamOverallStats failed: %v", err)
	}
	if overall.TotalGames != 1 || overall.TotalHours != 20 {
		t.Fatalf("expected personal overall stats (1 game, 20 hours), got %+v", overall)
	}
}
