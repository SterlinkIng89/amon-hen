package backend

import (
	"testing"
	"time"
)

func seedCatalogGame(t *testing.T, app *App, appID int, name string) {
	t.Helper()
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_tier_catalog (appid, name, header_url, manually_added)
		VALUES (?, ?, '', 1)
		ON CONFLICT(appid) DO UPDATE SET name = excluded.name
	`, appID, name); err != nil {
		t.Fatalf("failed to seed catalog game %d: %v", appID, err)
	}
}

func TestSteamYearJournalTimezoneBoundary(t *testing.T) {
	// 2026-01-01 05:30 UTC is 2025-12-31 23:30 in America/Mexico_City (UTC-6).
	utcNewYear := time.Date(2026, time.January, 1, 5, 30, 0, 0, time.UTC)
	year, err := steamJournalCurrentYear(utcNewYear)
	if err != nil {
		t.Fatalf("steamJournalCurrentYear failed: %v", err)
	}
	if year != 2025 {
		t.Fatalf("expected 2025 in America/Mexico_City for %v, got %d", utcNewYear, year)
	}

	if err := validateSteamJournalYear(2026, utcNewYear); err == nil {
		t.Fatalf("expected 2026 to be rejected when local Mexico City year is 2025")
	}
	if err := validateSteamJournalYear(2025, utcNewYear); err != nil {
		t.Fatalf("expected 2025 to be valid when local Mexico City year is 2025: %v", err)
	}

	// 2026-01-01 06:00 UTC is 2026-01-01 00:00 in America/Mexico_City.
	mexicoNewYear := time.Date(2026, time.January, 1, 6, 0, 0, 0, time.UTC)
	year, err = steamJournalCurrentYear(mexicoNewYear)
	if err != nil {
		t.Fatalf("steamJournalCurrentYear failed: %v", err)
	}
	if year != 2026 {
		t.Fatalf("expected 2026 in America/Mexico_City for %v, got %d", mexicoNewYear, year)
	}
}

func TestSteamYearJournalCRUDAndIsolation(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	seedCatalogGame(t, app, 620, "Portal 2")
	seedCatalogGame(t, app, 400, "Portal")

	// Seed a Global rating that must remain untouched by any annual operation.
	if err := app.UpsertSteamGameRating(620, "S", 10, "Global masterpiece"); err != nil {
		t.Fatalf("failed to seed global rating: %v", err)
	}

	// 1. Add Portal 2 to 2025 and 2026 with distinct statuses and notes.
	if err := app.UpsertSteamYearGame(2025, 620, "completed", "Played co-op in 2025"); err != nil {
		t.Fatalf("UpsertSteamYearGame 2025 failed: %v", err)
	}
	if err := app.UpsertSteamYearGame(2026, 620, "playing", "Replaying in 2026"); err != nil {
		t.Fatalf("UpsertSteamYearGame 2026 failed: %v", err)
	}

	// Check created_at and unrated state on initial add.
	var created2025 int64
	if err := app.db.conn.QueryRow(`SELECT created_at FROM steam_year_games WHERE year = 2025 AND appid = 620`).Scan(&created2025); err != nil {
		t.Fatalf("failed to read created_at: %v", err)
	}

	// Rate Portal 2 differently in 2025 and 2026.
	if err := app.UpsertSteamYearRating(2025, 620, "A", 8, "2025 rating note"); err != nil {
		t.Fatalf("UpsertSteamYearRating 2025 failed: %v", err)
	}
	if err := app.UpsertSteamYearRating(2026, 620, "B", 6, "2026 rating note"); err != nil {
		t.Fatalf("UpsertSteamYearRating 2026 failed: %v", err)
	}

	// 2. Repeated UpsertSteamYearGame must be idempotent and preserve rating, order, and created_at.
	if err := app.UpsertSteamYearGame(2025, 620, "played", "Updated 2025 status note"); err != nil {
		t.Fatalf("repeated UpsertSteamYearGame failed: %v", err)
	}
	var createdAfter int64
	if err := app.db.conn.QueryRow(`SELECT created_at FROM steam_year_games WHERE year = 2025 AND appid = 620`).Scan(&createdAfter); err != nil {
		t.Fatalf("failed to read created_at after update: %v", err)
	}
	if createdAfter != created2025 {
		t.Errorf("expected created_at %d preserved, got %d", created2025, createdAfter)
	}

	games2025, err := app.GetSteamYearGames(2025)
	if err != nil {
		t.Fatalf("GetSteamYearGames 2025 failed: %v", err)
	}
	if len(games2025) != 1 || games2025[0].Tier == nil || *games2025[0].Tier != "A" || games2025[0].Score == nil || *games2025[0].Score != 8 || games2025[0].RankOrder != 1 {
		t.Fatalf("unexpected 2025 entry after idempotent upsert: %+v", games2025)
	}
	if games2025[0].Status != "played" || games2025[0].Notes != "Updated 2025 status note" {
		t.Fatalf("expected updated status/notes on 2025 entry, got %+v", games2025[0])
	}

	// 3. Same-tier score edit preserves order; tier change appends to destination tier.
	if err := app.UpsertSteamYearGame(2025, 400, "completed", "Portal 1"); err != nil {
		t.Fatalf("UpsertSteamYearGame 400 failed: %v", err)
	}
	if err := app.UpsertSteamYearRating(2025, 400, "A", 9, "Great"); err != nil {
		t.Fatalf("UpsertSteamYearRating 400 failed: %v", err)
	}
	// Now 620 is rank 1 in A, 400 is rank 2 in A. Edit 620 score in A -> keeps rank 1.
	if err := app.UpsertSteamYearRating(2025, 620, "A", 9, "Still A"); err != nil {
		t.Fatalf("same-tier UpsertSteamYearRating failed: %v", err)
	}
	var rank620 int
	_ = app.db.conn.QueryRow(`SELECT rank_order FROM steam_year_games WHERE year = 2025 AND appid = 620`).Scan(&rank620)
	if rank620 != 1 {
		t.Errorf("expected same-tier edit to preserve rank_order 1, got %d", rank620)
	}
	// Move 400 to B, then move 620 to B via editor -> 620 appends after 400 (rank 2).
	if err := app.UpsertSteamYearRating(2025, 400, "B", 6, "B tier"); err != nil {
		t.Fatalf("UpsertSteamYearRating 400->B failed: %v", err)
	}
	if err := app.UpsertSteamYearRating(2025, 620, "B", 7, "Moved to B"); err != nil {
		t.Fatalf("UpsertSteamYearRating 620->B failed: %v", err)
	}
	var rank400B, rank620B int
	_ = app.db.conn.QueryRow(`SELECT rank_order FROM steam_year_games WHERE year = 2025 AND appid = 400`).Scan(&rank400B)
	_ = app.db.conn.QueryRow(`SELECT rank_order FROM steam_year_games WHERE year = 2025 AND appid = 620`).Scan(&rank620B)
	if rank620B <= rank400B {
		t.Errorf("expected 620 to append after 400 in tier B, got 400=%d, 620=%d", rank400B, rank620B)
	}

	// 4. RemoveSteamYearRating clears tier/score/order but preserves membership, status, and notes.
	if err := app.RemoveSteamYearRating(2025, 620); err != nil {
		t.Fatalf("RemoveSteamYearRating failed: %v", err)
	}
	var tierNull *string
	var scoreNull *int
	var status2025, notes2025 string
	var rankAfterUnrate int
	if err := app.db.conn.QueryRow(`SELECT status, notes, tier, score, rank_order FROM steam_year_games WHERE year = 2025 AND appid = 620`).
		Scan(&status2025, &notes2025, &tierNull, &scoreNull, &rankAfterUnrate); err != nil {
		t.Fatalf("failed to query after unrate: %v", err)
	}
	if tierNull != nil || scoreNull != nil || rankAfterUnrate != 0 {
		t.Errorf("expected nil tier/score and rank_order 0 after unrate, got tier=%v score=%v rank=%d", tierNull, scoreNull, rankAfterUnrate)
	}
	if status2025 != "played" || notes2025 != "Moved to B" {
		t.Errorf("expected status and notes preserved after unrate, got status=%q notes=%q", status2025, notes2025)
	}

	// 5. RemoveSteamYearGame removes only 2025 row; 2026 and Global remain untouched.
	if err := app.RemoveSteamYearGame(2025, 620); err != nil {
		t.Fatalf("RemoveSteamYearGame failed: %v", err)
	}
	games2026, err := app.GetSteamYearGames(2026)
	if err != nil {
		t.Fatalf("GetSteamYearGames 2026 failed: %v", err)
	}
	if len(games2026) != 1 || games2026[0].AppID != 620 || *games2026[0].Tier != "B" || *games2026[0].Score != 6 {
		t.Fatalf("expected 2026 entry untouched, got %+v", games2026)
	}

	var globalTier string
	var globalScore int
	var globalNotes string
	if err := app.db.conn.QueryRow(`SELECT tier, score, notes FROM steam_game_ratings WHERE appid = 620`).Scan(&globalTier, &globalScore, &globalNotes); err != nil {
		t.Fatalf("failed to query global rating: %v", err)
	}
	if globalTier != "S" || globalScore != 10 || globalNotes != "Global masterpiece" {
		t.Errorf("expected global rating untouched, got (%q, %d, %q)", globalTier, globalScore, globalNotes)
	}

	// 6. GetSteamJournalYears returns current year + recorded years descending.
	years, err := app.GetSteamJournalYears()
	if err != nil {
		t.Fatalf("GetSteamJournalYears failed: %v", err)
	}
	if len(years) < 2 || years[0] < years[1] {
		t.Fatalf("expected descending years including 2026 and 2025, got %v", years)
	}
}

func TestSteamYearJournalValidation(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	seedCatalogGame(t, app, 620, "Portal 2")
	currentYear, err := steamJournalCurrentYear(time.Now())
	if err != nil {
		t.Fatalf("steamJournalCurrentYear failed: %v", err)
	}

	if err := app.UpsertSteamYearGame(0, 620, "played", ""); err == nil {
		t.Errorf("expected year=0 to be rejected by UpsertSteamYearGame")
	}
	if err := app.UpsertSteamYearGame(1969, 620, "played", ""); err == nil {
		t.Errorf("expected year=1969 to be rejected")
	}
	if err := app.UpsertSteamYearGame(currentYear+1, 620, "played", ""); err == nil {
		t.Errorf("expected future year %d to be rejected", currentYear+1)
	}
	if err := app.UpsertSteamYearGame(2025, 0, "played", ""); err == nil {
		t.Errorf("expected appID=0 to be rejected")
	}
	if err := app.UpsertSteamYearGame(2025, 999999, "played", ""); err == nil {
		t.Errorf("expected non-catalog appID to be rejected")
	}
	if err := app.UpsertSteamYearGame(2025, 620, "invalid_status", ""); err == nil {
		t.Errorf("expected invalid status to be rejected")
	}

	if err := app.UpsertSteamYearRating(2025, 620, "S", 10, ""); err == nil {
		t.Errorf("expected rating without annual membership to be rejected")
	}

	if err := app.UpsertSteamYearGame(2025, 620, "played", ""); err != nil {
		t.Fatalf("UpsertSteamYearGame failed: %v", err)
	}
	if err := app.UpsertSteamYearRating(2025, 620, "X", 8, ""); err == nil {
		t.Errorf("expected invalid tier 'X' to be rejected")
	}
	if err := app.UpsertSteamYearRating(2025, 620, "S", 0, ""); err == nil {
		t.Errorf("expected score 0 to be rejected")
	}
	if err := app.UpsertSteamYearRating(2025, 620, "S", 11, ""); err == nil {
		t.Errorf("expected score 11 to be rejected")
	}
}

func TestGetSteamJournalYears(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	currentYear, err := steamJournalCurrentYear(time.Now())
	if err != nil {
		t.Fatalf("steamJournalCurrentYear failed: %v", err)
	}

	// 1. Empty database always returns [currentYear].
	years, err := app.GetSteamJournalYears()
	if err != nil {
		t.Fatalf("GetSteamJournalYears on empty db failed: %v", err)
	}
	if len(years) != 1 || years[0] != currentYear {
		t.Fatalf("expected [%d] on empty db, got %v", currentYear, years)
	}

	// 2. Seed steam_year_games (2025), steam_games.rtime_last_played (2023 + 0 ignored),
	// and yt_videos (tagged 2024 by title date despite 2025 upload, tagged 2021 via Mexico_City tz,
	// and untagged 2020 which must be ignored).
	seedCatalogGame(t, app, 620, "Portal 2")
	if err := app.UpsertSteamYearGame(2025, 620, "played", ""); err != nil {
		t.Fatalf("UpsertSteamYearGame failed: %v", err)
	}

	loc, err := time.LoadLocation(steamJournalTimezone)
	if err != nil {
		t.Fatalf("LoadLocation failed: %v", err)
	}
	rtime2023 := time.Date(2023, 6, 15, 12, 0, 0, 0, loc).Unix()
	if _, err := app.db.conn.Exec(
		`INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url, rtime_last_played)
		 VALUES (620, 'Portal 2', 120, 0, '', ?), (400, 'Portal', 60, 0, '', 0)`,
		rtime2023,
	); err != nil {
		t.Fatalf("insert steam_games failed: %v", err)
	}

	if _, err := app.db.conn.Exec(`
		INSERT INTO yt_videos (id, title, published_at, game_tag) VALUES
		('vid-2024', 'Portal 2 Session 2024-08-19', '2025-01-05T15:00:00Z', 'Portal 2'),
		('vid-2021', 'Portal Run', '2022-01-01T03:00:00Z', 'Portal'),
		('vid-untagged', 'Random Vlog 2020-05-10', '2020-05-10T12:00:00Z', ''),
		('vid-whitespace', 'Other Vlog 2019-05-10', '2019-05-10T12:00:00Z', '   ')
	`); err != nil {
		t.Fatalf("insert yt_videos failed: %v", err)
	}

	years, err = app.GetSteamJournalYears()
	if err != nil {
		t.Fatalf("GetSteamJournalYears failed: %v", err)
	}

	want := []int{currentYear, 2025, 2024, 2023, 2021}
	if len(years) != len(want) {
		t.Fatalf("expected years %v, got %v", want, years)
	}
	for i := range want {
		if years[i] != want[i] {
			t.Fatalf("expected years[%d] = %d, got %d (full=%v)", i, want[i], years[i], years)
		}
	}
}

func TestCopySteamYearRanksToGlobal_OverwriteFalseAndTrue(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	seedCatalogGame(t, app, 10, "Game Ten")
	seedCatalogGame(t, app, 20, "Game Twenty")
	seedCatalogGame(t, app, 30, "Game Thirty")
	seedCatalogGame(t, app, 40, "Game Forty (Unranked in Year)")
	seedCatalogGame(t, app, 50, "Game Fifty (Global Only)")

	// Seed Global: 10 in S (pos 1), 50 in A (pos 1).
	if err := app.UpsertSteamGameRating(10, "S", 10, "Global ten"); err != nil {
		t.Fatalf("seed global 10 failed: %v", err)
	}
	if err := app.UpsertSteamGameRating(50, "A", 8, "Global fifty"); err != nil {
		t.Fatalf("seed global 50 failed: %v", err)
	}

	// Seed 2025 journal:
	// - 40: played, unranked (must not be copied)
	// - 30: A, score 8, notes "Year thirty" (rank 1 in A)
	// - 10: A, score 7, notes "Year ten" (rank 2 in A)
	// - 20: S, score 9, notes "Year twenty" (rank 1 in S)
	for _, id := range []int{10, 20, 30, 40} {
		if err := app.UpsertSteamYearGame(2025, id, "completed", ""); err != nil {
			t.Fatalf("UpsertSteamYearGame %d failed: %v", id, err)
		}
	}
	if err := app.UpsertSteamYearRating(2025, 30, "A", 8, "Year thirty"); err != nil {
		t.Fatalf("UpsertSteamYearRating 30 failed: %v", err)
	}
	if err := app.UpsertSteamYearRating(2025, 10, "A", 7, "Year ten"); err != nil {
		t.Fatalf("UpsertSteamYearRating 10 failed: %v", err)
	}
	if err := app.UpsertSteamYearRating(2025, 20, "S", 9, "Year twenty"); err != nil {
		t.Fatalf("UpsertSteamYearRating 20 failed: %v", err)
	}

	// 1. Copy with overwrite=false: 20 and 30 copied, 10 skipped, 40 ignored.
	res, err := app.CopySteamYearRanksToGlobal(2025, false)
	if err != nil {
		t.Fatalf("CopySteamYearRanksToGlobal(false) failed: %v", err)
	}
	if res.Copied != 2 || res.Skipped != 1 {
		t.Fatalf("expected {Copied:2 Skipped:1}, got %+v", res)
	}

	// Verify 10 was NOT overwritten in Global.
	var tier string
	var score int
	var notes string
	if err := app.db.conn.QueryRow(`SELECT tier, score, notes FROM steam_game_ratings WHERE appid = 10`).Scan(&tier, &score, &notes); err != nil {
		t.Fatalf("query global 10 failed: %v", err)
	}
	if tier != "S" || score != 10 || notes != "Global ten" {
		t.Fatalf("expected global 10 unchanged (S/10/'Global ten'), got %s/%d/%q", tier, score, notes)
	}

	// Verify 20 and 30 were copied with notes & scores.
	if err := app.db.conn.QueryRow(`SELECT tier, score, notes FROM steam_game_ratings WHERE appid = 20`).Scan(&tier, &score, &notes); err != nil {
		t.Fatalf("query global 20 failed: %v", err)
	}
	if tier != "S" || score != 9 || notes != "Year twenty" {
		t.Fatalf("expected global 20 (S/9/'Year twenty'), got %s/%d/%q", tier, score, notes)
	}

	// Verify 40 (unranked in 2025) is NOT in Global.
	var count40 int
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_game_ratings WHERE appid = 40`).Scan(&count40); err != nil {
		t.Fatalf("query global 40 failed: %v", err)
	}
	if count40 != 0 {
		t.Fatalf("expected unranked game 40 not to be copied, found %d rows", count40)
	}

	// Global positions: S=[10, 20], A=[50, 30].
	positions, err := app.GetSteamTierPositions(0)
	if err != nil {
		t.Fatalf("GetSteamTierPositions(0) failed: %v", err)
	}
	wantPos := []SteamTierPosition{
		{AppID: 10, RankOrder: 1},
		{AppID: 20, RankOrder: 2},
		{AppID: 50, RankOrder: 1},
		{AppID: 30, RankOrder: 2},
	}
	if len(positions) != len(wantPos) {
		t.Fatalf("expected %d positions, got %+v", len(wantPos), positions)
	}
	for i := range wantPos {
		if positions[i] != wantPos[i] {
			t.Fatalf("overwrite=false position[%d]: want %+v, got %+v", i, wantPos[i], positions[i])
		}
	}

	// 2. Copy with overwrite=true: 10, 20, 30 all copied; 10 moves from S to A with year order [30, 10] before 50.
	res, err = app.CopySteamYearRanksToGlobal(2025, true)
	if err != nil {
		t.Fatalf("CopySteamYearRanksToGlobal(true) failed: %v", err)
	}
	if res.Copied != 3 || res.Skipped != 0 {
		t.Fatalf("expected {Copied:3 Skipped:0}, got %+v", res)
	}

	if err := app.db.conn.QueryRow(`SELECT tier, score, notes FROM steam_game_ratings WHERE appid = 10`).Scan(&tier, &score, &notes); err != nil {
		t.Fatalf("query global 10 after overwrite failed: %v", err)
	}
	if tier != "A" || score != 7 || notes != "Year ten" {
		t.Fatalf("expected global 10 overwritten (A/7/'Year ten'), got %s/%d/%q", tier, score, notes)
	}

	positions, err = app.GetSteamTierPositions(0)
	if err != nil {
		t.Fatalf("GetSteamTierPositions(0) after overwrite failed: %v", err)
	}
	wantOverwritePos := []SteamTierPosition{
		{AppID: 20, RankOrder: 1},
		{AppID: 30, RankOrder: 1},
		{AppID: 10, RankOrder: 2},
		{AppID: 50, RankOrder: 3},
	}
	if len(positions) != len(wantOverwritePos) {
		t.Fatalf("expected %d positions after overwrite, got %+v", len(wantOverwritePos), positions)
	}
	for i := range wantOverwritePos {
		if positions[i] != wantOverwritePos[i] {
			t.Fatalf("overwrite=true position[%d]: want %+v, got %+v", i, wantOverwritePos[i], positions[i])
		}
	}

	// 3. Verify 2025 year rankings were never modified.
	yearPositions, err := app.GetSteamTierPositions(2025)
	if err != nil {
		t.Fatalf("GetSteamTierPositions(2025) failed: %v", err)
	}
	wantYearPos := []SteamTierPosition{
		{AppID: 20, RankOrder: 1},
		{AppID: 30, RankOrder: 1},
		{AppID: 10, RankOrder: 2},
	}
	if len(yearPositions) != len(wantYearPos) {
		t.Fatalf("expected %d year positions, got %+v", len(wantYearPos), yearPositions)
	}
	for i := range wantYearPos {
		if yearPositions[i] != wantYearPos[i] {
			t.Fatalf("year position[%d] modified: want %+v, got %+v", i, wantYearPos[i], yearPositions[i])
		}
	}
}

func TestCopySteamYearRanksToGlobal_TransactionalRollback(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	seedCatalogGame(t, app, 10, "Game Ten")
	seedCatalogGame(t, app, 20, "Game Twenty")

	if err := app.UpsertSteamGameRating(10, "B", 6, "Original global"); err != nil {
		t.Fatalf("seed global 10 failed: %v", err)
	}
	for _, id := range []int{10, 20} {
		if err := app.UpsertSteamYearGame(2025, id, "completed", ""); err != nil {
			t.Fatalf("UpsertSteamYearGame %d failed: %v", id, err)
		}
	}
	if err := app.UpsertSteamYearRating(2025, 10, "S", 10, "Year ten"); err != nil {
		t.Fatalf("UpsertSteamYearRating 10 failed: %v", err)
	}
	if err := app.UpsertSteamYearRating(2025, 20, "S", 9, "Year twenty"); err != nil {
		t.Fatalf("UpsertSteamYearRating 20 failed: %v", err)
	}

	// Inject a failure during tier-order update (after steam_game_ratings upserts have run in tx).
	if _, err := app.db.conn.Exec(`
		CREATE TRIGGER fail_global_order_insert
		BEFORE INSERT ON steam_global_tier_order
		BEGIN
			SELECT RAISE(ABORT, 'injected order failure');
		END;
	`); err != nil {
		t.Fatalf("create trigger failed: %v", err)
	}

	if _, err := app.CopySteamYearRanksToGlobal(2025, true); err == nil {
		t.Fatalf("expected CopySteamYearRanksToGlobal to fail due to trigger")
	}

	// Verify Global was completely rolled back.
	var tier string
	var score int
	var notes string
	if err := app.db.conn.QueryRow(`SELECT tier, score, notes FROM steam_game_ratings WHERE appid = 10`).Scan(&tier, &score, &notes); err != nil {
		t.Fatalf("query global 10 failed: %v", err)
	}
	if tier != "B" || score != 6 || notes != "Original global" {
		t.Fatalf("expected global 10 rolled back to B/6/'Original global', got %s/%d/%q", tier, score, notes)
	}
	var count20 int
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_game_ratings WHERE appid = 20`).Scan(&count20); err != nil {
		t.Fatalf("query global 20 failed: %v", err)
	}
	if count20 != 0 {
		t.Fatalf("expected global 20 rolled back, found %d rows", count20)
	}
}

func TestCopySteamYearRanksToGlobal_ValidationAndEmpty(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	if _, err := app.CopySteamYearRanksToGlobal(1969, false); err == nil {
		t.Fatalf("expected error for invalid year 1969")
	}

	res, err := app.CopySteamYearRanksToGlobal(2025, false)
	if err != nil {
		t.Fatalf("CopySteamYearRanksToGlobal on empty year failed: %v", err)
	}
	if res.Copied != 0 || res.Skipped != 0 {
		t.Fatalf("expected zero counts on empty year, got %+v", res)
	}
}
