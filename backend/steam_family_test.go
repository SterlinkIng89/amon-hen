package backend

import (
	"fmt"
	"testing"
)

func TestSteamFamilyMembers_ValidationAndCRUD(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	app.config.SteamID = "76561198000000000"

	// Reject self
	if err := app.UpsertSteamFamilyMember("76561198000000000", "Me"); err == nil {
		t.Fatalf("expected error when adding self SteamID")
	}

	// Reject invalid IDs / vanity URLs
	invalidIDs := []string{
		"",
		"not-an-id",
		"12345",
		"https://steamcommunity.com/id/gaben",
	}
	for _, raw := range invalidIDs {
		if err := app.UpsertSteamFamilyMember(raw, "Alias"); err == nil {
			t.Fatalf("expected error for invalid SteamID %q", raw)
		}
	}

	// Reject empty alias
	if err := app.UpsertSteamFamilyMember("76561198000000001", "   "); err == nil {
		t.Fatalf("expected error for empty alias")
	}

	// Accept profile URL normalization
	if err := app.UpsertSteamFamilyMember("https://steamcommunity.com/profiles/76561198000000001/", "Zara"); err != nil {
		t.Fatalf("expected profile URL to succeed, got %v", err)
	}

	// Rename existing member via raw SteamID64
	if err := app.UpsertSteamFamilyMember("76561198000000001", "Alice"); err != nil {
		t.Fatalf("expected rename to succeed, got %v", err)
	}

	// Add 4 more members (total 5)
	for i := 2; i <= 5; i++ {
		id := fmt.Sprintf("7656119800000000%d", i)
		alias := fmt.Sprintf("Member %d", i)
		if err := app.UpsertSteamFamilyMember(id, alias); err != nil {
			t.Fatalf("failed to add member %d: %v", i, err)
		}
	}

	// 6th member must be rejected
	if err := app.UpsertSteamFamilyMember("76561198000000006", "Sixth"); err == nil {
		t.Fatalf("expected error when exceeding 5 family members")
	}

	members, err := app.GetSteamFamilyMembers()
	if err != nil {
		t.Fatalf("GetSteamFamilyMembers failed: %v", err)
	}
	if len(members) != 5 {
		t.Fatalf("expected 5 members, got %d", len(members))
	}
	if members[0].Alias != "Alice" || members[0].SteamID != "76561198000000001" {
		t.Fatalf("expected first sorted member to be Alice, got %+v", members[0])
	}

	// Seed family game + catalog + rating to verify history retention on removal
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_family_games (steamid, appid, active, last_seen_at)
		VALUES ('76561198000000001', 620, 1, 1700000000);
		INSERT INTO steam_tier_catalog (appid, name, header_url, manually_added)
		VALUES (620, 'Portal 2', 'https://example.com/620.jpg', 0);
		INSERT INTO steam_game_ratings (appid, tier, score, notes, updated_at)
		VALUES (620, 'S', 10, 'Keep this note', 1700000000);
	`); err != nil {
		t.Fatalf("failed to seed history: %v", err)
	}

	if err := app.RemoveSteamFamilyMember("76561198000000001"); err != nil {
		t.Fatalf("RemoveSteamFamilyMember failed: %v", err)
	}

	var famGamesCount int
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_family_games WHERE steamid = '76561198000000001'`).Scan(&famGamesCount); err != nil {
		t.Fatalf("count steam_family_games failed: %v", err)
	}
	if famGamesCount != 0 {
		t.Fatalf("expected 0 family game rows after member removal, got %d", famGamesCount)
	}

	var ratingNotes string
	if err := app.db.conn.QueryRow(`SELECT notes FROM steam_game_ratings WHERE appid = 620`).Scan(&ratingNotes); err != nil {
		t.Fatalf("expected rating history to be retained: %v", err)
	}
	if ratingNotes != "Keep this note" {
		t.Fatalf("unexpected rating note: %q", ratingNotes)
	}
}
