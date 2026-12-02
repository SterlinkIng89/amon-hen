package backend

import (
	"testing"
)

func TestSteamBacklogCRUDAndReordering(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// 1. Insert 3 items
	if err := app.UpsertSteamBacklogItem(100, "up_next", "Note 100"); err != nil {
		t.Fatalf("failed to insert item 100: %v", err)
	}
	if err := app.UpsertSteamBacklogItem(200, "candidate", "Note 200"); err != nil {
		t.Fatalf("failed to insert item 200: %v", err)
	}
	if err := app.UpsertSteamBacklogItem(300, "playing", "Note 300"); err != nil {
		t.Fatalf("failed to insert item 300: %v", err)
	}

	// Verify auto-incrementing ranks
	var rank100, rank200, rank300 int
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_backlog_queue WHERE appid = 100").Scan(&rank100)
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_backlog_queue WHERE appid = 200").Scan(&rank200)
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_backlog_queue WHERE appid = 300").Scan(&rank300)
	if rank100 != 1 || rank200 != 2 || rank300 != 3 {
		t.Errorf("expected ranks (1, 2, 3), got (%d, %d, %d)", rank100, rank200, rank300)
	}

	// 2. Update existing item preserves rank
	if err := app.UpsertSteamBacklogItem(200, "on_hold", "Updated note"); err != nil {
		t.Fatalf("failed to update item 200: %v", err)
	}
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_backlog_queue WHERE appid = 200").Scan(&rank200)
	if rank200 != 2 {
		t.Errorf("expected rank 2 preserved on update, got %d", rank200)
	}

	// 3. Reorder: [300, 100, 200]
	if err := app.ReorderSteamBacklog([]int{300, 100, 200}); err != nil {
		t.Fatalf("ReorderSteamBacklog failed: %v", err)
	}
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_backlog_queue WHERE appid = 300").Scan(&rank300)
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_backlog_queue WHERE appid = 100").Scan(&rank100)
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_backlog_queue WHERE appid = 200").Scan(&rank200)
	if rank300 != 1 || rank100 != 2 || rank200 != 3 {
		t.Errorf("expected ranks after reorder (300:1, 100:2, 200:3), got (%d, %d, %d)", rank300, rank100, rank200)
	}

	// 4. Remove item
	if err := app.RemoveSteamBacklogItem(100); err != nil {
		t.Fatalf("RemoveSteamBacklogItem failed: %v", err)
	}
	var count int
	_ = app.db.conn.QueryRow("SELECT COUNT(*) FROM steam_backlog_queue WHERE appid = 100").Scan(&count)
	if count != 0 {
		t.Errorf("expected item 100 to be removed, but count is %d", count)
	}
}

func TestSteamBacklogPlayedAndCompletedStatuses(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	if err := app.UpsertSteamBacklogItem(100, "playing", "Initial progress"); err != nil {
		t.Fatalf("failed to insert item 100: %v", err)
	}
	if err := app.UpsertSteamBacklogItem(200, "up_next", "Queued second"); err != nil {
		t.Fatalf("failed to insert item 200: %v", err)
	}

	// Update 100 to played; rank 1 and updated notes should persist without creating annual records.
	if err := app.UpsertSteamBacklogItem(100, "played", "Finished main story"); err != nil {
		t.Fatalf("failed to update item 100 to played: %v", err)
	}
	// Update 200 to completed; rank 2 and updated notes should persist.
	if err := app.UpsertSteamBacklogItem(200, "completed", "100% achievements"); err != nil {
		t.Fatalf("failed to update item 200 to completed: %v", err)
	}

	var status100, notes100 string
	var rank100 int
	if err := app.db.conn.QueryRow("SELECT status, notes, rank_order FROM steam_backlog_queue WHERE appid = 100").Scan(&status100, &notes100, &rank100); err != nil {
		t.Fatalf("failed to query item 100: %v", err)
	}
	if status100 != "played" || notes100 != "Finished main story" || rank100 != 1 {
		t.Errorf("unexpected item 100 state: status=%q notes=%q rank=%d", status100, notes100, rank100)
	}

	var status200, notes200 string
	var rank200 int
	if err := app.db.conn.QueryRow("SELECT status, notes, rank_order FROM steam_backlog_queue WHERE appid = 200").Scan(&status200, &notes200, &rank200); err != nil {
		t.Fatalf("failed to query item 200: %v", err)
	}
	if status200 != "completed" || notes200 != "100% achievements" || rank200 != 2 {
		t.Errorf("unexpected item 200 state: status=%q notes=%q rank=%d", status200, notes200, rank200)
	}

	var yearCount int
	if err := app.db.conn.QueryRow("SELECT COUNT(*) FROM steam_year_games").Scan(&yearCount); err != nil {
		t.Fatalf("failed to query steam_year_games: %v", err)
	}
	if yearCount != 0 {
		t.Errorf("ordinary UpsertSteamBacklogItem must not create annual records, got %d", yearCount)
	}
}

func TestSteamGameRatingsCRUD(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// 1. Upsert rating with lowercase tier and out-of-bounds score
	if err := app.UpsertSteamGameRating(100, "s", 15, "Amazing"); err != nil {
		t.Fatalf("UpsertSteamGameRating failed: %v", err)
	}

	var tier string
	var score int
	var notes string
	_ = app.db.conn.QueryRow("SELECT tier, score, notes FROM steam_game_ratings WHERE appid = 100").Scan(&tier, &score, &notes)
	if tier != "S" {
		t.Errorf("expected normalized tier 'S', got %q", tier)
	}
	if score != 10 {
		t.Errorf("expected clamped score 10, got %d", score)
	}
	if notes != "Amazing" {
		t.Errorf("unexpected notes: %s", notes)
	}

	// 2. Score lower than 1 clamped to 1
	if err := app.UpsertSteamGameRating(200, "C", -5, "Meh"); err != nil {
		t.Fatalf("UpsertSteamGameRating failed: %v", err)
	}
	_ = app.db.conn.QueryRow("SELECT score FROM steam_game_ratings WHERE appid = 200").Scan(&score)
	if score != 1 {
		t.Errorf("expected clamped score 1, got %d", score)
	}

	// 3. Remove rating
	if err := app.RemoveSteamGameRating(100); err != nil {
		t.Fatalf("RemoveSteamGameRating failed: %v", err)
	}
	var count int
	_ = app.db.conn.QueryRow("SELECT COUNT(*) FROM steam_game_ratings WHERE appid = 100").Scan(&count)
	if count != 0 {
		t.Errorf("expected rating for 100 to be removed, but count is %d", count)
	}
	var orderCount int
	_ = app.db.conn.QueryRow("SELECT COUNT(*) FROM steam_global_tier_order WHERE appid = 100").Scan(&orderCount)
	if orderCount != 0 {
		t.Errorf("expected global tier order for 100 to be removed, but count is %d", orderCount)
	}

	// 4. Same-tier score edit preserves order; tier change and remove/re-add append.
	if err := app.UpsertSteamGameRating(100, "S", 10, "First in S"); err != nil {
		t.Fatalf("UpsertSteamGameRating 100->S failed: %v", err)
	}
	if err := app.UpsertSteamGameRating(300, "S", 9, "Second in S"); err != nil {
		t.Fatalf("UpsertSteamGameRating 300->S failed: %v", err)
	}
	// Same-tier edit on 100 keeps rank 1.
	if err := app.UpsertSteamGameRating(100, "S", 9, "Edited score"); err != nil {
		t.Fatalf("same-tier UpsertSteamGameRating failed: %v", err)
	}
	var rank100, rank300 int
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_global_tier_order WHERE appid = 100").Scan(&rank100)
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_global_tier_order WHERE appid = 300").Scan(&rank300)
	if rank100 != 1 || rank300 != 2 {
		t.Errorf("expected ranks (100:1, 300:2), got (%d, %d)", rank100, rank300)
	}
	// Remove 100 and re-add to S -> appends after 300.
	if err := app.RemoveSteamGameRating(100); err != nil {
		t.Fatalf("RemoveSteamGameRating 100 failed: %v", err)
	}
	if err := app.UpsertSteamGameRating(100, "S", 10, "Re-added"); err != nil {
		t.Fatalf("re-add UpsertSteamGameRating 100 failed: %v", err)
	}
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_global_tier_order WHERE appid = 100").Scan(&rank100)
	if rank100 <= rank300 {
		t.Errorf("expected re-added 100 to append after 300 (rank > %d), got %d", rank300, rank100)
	}
	// Editor tier change from C (200) to S -> appends after 100.
	if err := app.UpsertSteamGameRating(200, "S", 9, "Promoted to S"); err != nil {
		t.Fatalf("tier-change UpsertSteamGameRating 200->S failed: %v", err)
	}
	var rank200 int
	_ = app.db.conn.QueryRow("SELECT rank_order FROM steam_global_tier_order WHERE appid = 200").Scan(&rank200)
	if rank200 <= rank100 {
		t.Errorf("expected promoted 200 to append after 100 (rank > %d), got %d", rank100, rank200)
	}
}
