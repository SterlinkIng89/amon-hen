package backend

import (
	"testing"
	"time"
)

func TestSteamTierCatalog_DeduplicationOwnersAndPersonalTotals(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	now := time.Now().Unix()

	// Seed 1 personal game (730) and achievements
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url)
		VALUES (730, 'Counter-Strike 2', 1200, 60, 'https://example.com/730.jpg');
		INSERT INTO steam_achievements (appid, total_achievements, achieved, progress_percent)
		VALUES (730, 10, 5, 50.0);
	`); err != nil {
		t.Fatalf("seed personal data failed: %v", err)
	}

	// Seed 2 family members: one fresh ok, one unavailable (stale)
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_family_members (steamid, alias, sync_status, last_success_at, last_error)
		VALUES
			('76561198000000001', 'Alice', 'ok', ?, ''),
			('76561198000000002', 'Bob', 'unavailable', ?, 'private')
	`, now, now); err != nil {
		t.Fatalf("seed family members failed: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_family_games (steamid, appid, active, last_seen_at)
		VALUES
			('76561198000000001', 730, 1, ?),
			('76561198000000002', 730, 1, ?),
			('76561198000000001', 620, 1, ?),
			('76561198000000002', 400, 1, ?)
	`, now, now, now, now); err != nil {
		t.Fatalf("seed family games failed: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_tier_catalog (appid, name, header_url, manually_added)
		VALUES
			(730, 'Counter-Strike 2', 'https://example.com/730.jpg', 0),
			(620, 'Portal 2', 'https://example.com/620.jpg', 0),
			(400, 'Portal', 'https://example.com/400.jpg', 0)
	`); err != nil {
		t.Fatalf("seed tier catalog failed: %v", err)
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
	if cs2.OwnershipCoverage != "stale" || cs2.Archived {
		t.Fatalf("expected stale coverage (stale precedes partial) and non-archived for 730, got %+v", cs2)
	}

	// Family-only game with backlog
	portal2 := byID[620]
	if portal2.PersonalPlaytimeKnown || portal2.Game.PlaytimeForever != 0 {
		t.Fatalf("expected unknown personal playtime for family-only 620, got %+v", portal2)
	}
	if portal2.Game.BacklogNotes != "Family game in backlog" {
		t.Fatalf("expected backlog notes joined on family-only game, got %q", portal2.Game.BacklogNotes)
	}
	if portal2.OwnershipCoverage != "stale" || portal2.Owners[0].Stale {
		t.Fatalf("expected stale global coverage with fresh Alice owner for 620, got %+v", portal2)
	}

	// Stale family-only game
	portal := byID[400]
	if portal.OwnershipCoverage != "stale" || !portal.Owners[0].Stale {
		t.Fatalf("expected stale coverage for 400, got %+v", portal)
	}

	// Orphaned rating
	orphan := byID[999001]
	if orphan.Game.Name != "Steam app 999001" || !orphan.Archived || orphan.OwnershipCoverage != "stale" {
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

func TestSteamTierCatalog_SelfOwnershipCopyCountAndCoverage(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	now := time.Now().Unix()
	selfID := "76561198000000099"
	anaID := "76561198000000001"
	luisID := "76561198000000002"
	app.config.SteamID = selfID

	// Fresh self + Ana + Luis (complete coverage), plus selfID duplicated in steam_family_members
	if _, err := app.db.conn.Exec(
		`UPDATE steam_owned_catalog_state SET sync_status = 'ok', last_success_at = ?, last_error = '' WHERE id = 1`,
		now,
	); err != nil {
		t.Fatalf("seed own state failed: %v", err)
	}
	if _, err := app.db.conn.Exec(
		`INSERT INTO steam_owned_catalog_games (appid, last_seen_at) VALUES (100, ?)`,
		now,
	); err != nil {
		t.Fatalf("seed own games failed: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_family_members (steamid, alias, sync_status, last_success_at, last_error)
		VALUES
			(?, 'SelfDup', 'ok', ?, ''),
			(?, 'Ana', 'ok', ?, ''),
			(?, 'Luis', 'ok', ?, '')
	`, selfID, now, anaID, now, luisID, now); err != nil {
		t.Fatalf("seed family members failed: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_family_games (steamid, appid, active, last_seen_at)
		VALUES
			(?, 100, 1, ?),
			(?, 100, 1, ?),
			(?, 100, 1, ?),
			(?, 200, 1, ?),
			(?, 300, 1, ?),
			(?, 300, 1, ?)
	`, selfID, now, anaID, now, luisID, now, anaID, now, anaID, now, luisID, now); err != nil {
		t.Fatalf("seed family games failed: %v", err)
	}
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_tier_catalog (appid, name, header_url, manually_added)
		VALUES
			(100, 'Shared Trio', '', 0),
			(200, 'Ana Only', '', 0),
			(300, 'Ana And Luis', '', 0)
	`); err != nil {
		t.Fatalf("seed tier catalog failed: %v", err)
	}

	if err := app.AddSteamTierGame(400, "Manual Only"); err != nil {
		t.Fatalf("AddSteamTierGame failed: %v", err)
	}

	catalog, err := app.GetSteamTierCatalog(false)
	if err != nil {
		t.Fatalf("GetSteamTierCatalog failed: %v", err)
	}
	byID := make(map[int]SteamTierCatalogItem, len(catalog))
	for _, item := range catalog {
		byID[item.Game.AppID] = item
	}

	// Self + Ana + Luis => 3 distinct copies (duplicate self ignored)
	trio := byID[100]
	if trio.DetectedCopyCount != 3 || len(trio.Owners) != 3 || trio.OwnershipCoverage != "complete" {
		t.Fatalf("expected 3 owners and complete coverage for 100, got %+v", trio)
	}
	if trio.OwnedByMe == nil || !*trio.OwnedByMe {
		t.Fatalf("expected OwnedByMe=true for 100, got %v", trio.OwnedByMe)
	}
	if !trio.Owners[0].IsSelf {
		t.Fatalf("expected self owner first with IsSelf=true, got %+v", trio.Owners[0])
	}

	// Ana only => count=1, OwnedByMe=false
	anaOnly := byID[200]
	if anaOnly.DetectedCopyCount != 1 || anaOnly.OwnedByMe == nil || *anaOnly.OwnedByMe {
		t.Fatalf("expected 1 owner and OwnedByMe=false for 200, got %+v", anaOnly)
	}

	// Ana + Luis => count=2, OwnedByMe=false
	duo := byID[300]
	if duo.DetectedCopyCount != 2 || duo.OwnedByMe == nil || *duo.OwnedByMe {
		t.Fatalf("expected 2 owners and OwnedByMe=false for 300, got %+v", duo)
	}

	// Manual only => count=0, OwnedByMe=false
	manual := byID[400]
	if manual.DetectedCopyCount != 0 || manual.OwnedByMe == nil || *manual.OwnedByMe {
		t.Fatalf("expected 0 owners and OwnedByMe=false for 400, got %+v", manual)
	}

	// Removing Luis removes his source without deleting ratings/backlog
	if err := app.UpsertSteamGameRating(300, "A", 8, "Keep rating"); err != nil {
		t.Fatalf("UpsertSteamGameRating failed: %v", err)
	}
	if err := app.RemoveSteamFamilyMember(luisID); err != nil {
		t.Fatalf("RemoveSteamFamilyMember failed: %v", err)
	}
	catalog, err = app.GetSteamTierCatalog(false)
	if err != nil {
		t.Fatalf("GetSteamTierCatalog after remove failed: %v", err)
	}
	for _, item := range catalog {
		if item.Game.AppID == 300 {
			if item.DetectedCopyCount != 1 || item.Game.PersonalNotes != "Keep rating" {
				t.Fatalf("expected 1 owner and retained rating for 300, got %+v", item)
			}
		}
	}
}

func TestSteamTierCatalog_CoverageEdgeCases(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	now := time.Now().Unix()

	// 1. Unknown when no usable source exists
	if err := app.AddSteamTierGame(501, "Manual"); err != nil {
		t.Fatalf("AddSteamTierGame failed: %v", err)
	}
	catalog, err := app.GetSteamTierCatalog(false)
	if err != nil {
		t.Fatalf("GetSteamTierCatalog failed: %v", err)
	}
	if catalog[0].OwnershipCoverage != "unknown" || catalog[0].OwnedByMe != nil {
		t.Fatalf("expected unknown coverage and nil OwnedByMe, got %+v", catalog[0])
	}

	// 2. Fresh empty self with 0 members => complete and OwnedByMe=false
	if _, err := app.db.conn.Exec(`
		UPDATE steam_owned_catalog_state SET sync_status = 'ok', last_success_at = ?, last_error = '' WHERE id = 1
	`, now); err != nil {
		t.Fatalf("update state failed: %v", err)
	}
	catalog, err = app.GetSteamTierCatalog(false)
	if err != nil {
		t.Fatalf("GetSteamTierCatalog failed: %v", err)
	}
	if catalog[0].OwnershipCoverage != "complete" || catalog[0].OwnedByMe == nil || *catalog[0].OwnedByMe {
		t.Fatalf("expected complete coverage and OwnedByMe=false for fresh empty self, got %+v", catalog[0])
	}

	// 3. Add never-synced member => partial
	if err := app.UpsertSteamFamilyMember("76561198000000010", "NewMember"); err != nil {
		t.Fatalf("UpsertSteamFamilyMember failed: %v", err)
	}
	catalog, err = app.GetSteamTierCatalog(false)
	if err != nil {
		t.Fatalf("GetSteamTierCatalog failed: %v", err)
	}
	if catalog[0].OwnershipCoverage != "partial" {
		t.Fatalf("expected partial coverage with never-synced member, got %q", catalog[0].OwnershipCoverage)
	}

	// 4. Stale self (>24h old) => OwnedByMe=nil and coverage=stale (precedes partial)
	staleTime := now - (25 * 60 * 60)
	if _, err := app.db.conn.Exec(`
		UPDATE steam_owned_catalog_state SET sync_status = 'ok', last_success_at = ? WHERE id = 1
	`, staleTime); err != nil {
		t.Fatalf("set stale self failed: %v", err)
	}
	catalog, err = app.GetSteamTierCatalog(false)
	if err != nil {
		t.Fatalf("GetSteamTierCatalog failed: %v", err)
	}
	if catalog[0].OwnershipCoverage != "stale" || catalog[0].OwnedByMe != nil {
		t.Fatalf("expected stale coverage and nil OwnedByMe for >24h self, got %+v", catalog[0])
	}
}
