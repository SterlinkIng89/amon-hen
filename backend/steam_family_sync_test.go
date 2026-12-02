package backend

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSteamFamilySync_SuccessEmptyUnavailableAndRetry(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	app.config.SteamAPIKey = "test-api-key"

	memberID := "76561198000000011"
	if err := app.UpsertSteamFamilyMember(memberID, "Brother"); err != nil {
		t.Fatalf("UpsertSteamFamilyMember failed: %v", err)
	}

	mode := "full"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("include_played_free_games") != "0" {
			t.Errorf("expected include_played_free_games=0 for family sync")
		}
		w.WriteHeader(http.StatusOK)
		switch mode {
		case "full":
			_, _ = w.Write([]byte(`{
				"response": {
					"game_count": 2,
					"games": [
						{"appid": 730, "name": "Counter-Strike 2", "playtime_forever": 9999},
						{"appid": 620, "name": "Portal 2", "playtime_forever": 500}
					]
				}
			}`))
		case "unavailable":
			_, _ = w.Write([]byte(`{"response": {}}`))
		case "empty":
			_, _ = w.Write([]byte(`{"response": {"game_count": 0, "games": []}}`))
		}
	}))
	defer srv.Close()

	client := newTestSteamHTTPClient(t, srv)

	// 1. Full sync
	m, err := app.syncSteamFamilyMemberWithClient(context.Background(), client, memberID)
	if err != nil {
		t.Fatalf("expected full sync to succeed, got %v", err)
	}
	if m.SyncStatus != "ok" || m.LastSuccessAt == 0 || m.LastError != "" {
		t.Fatalf("unexpected member status after ok sync: %+v", m)
	}

	// Verify personal steam_games was NOT touched
	var personalCount int
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_games`).Scan(&personalCount); err != nil {
		t.Fatalf("count steam_games failed: %v", err)
	}
	if personalCount != 0 {
		t.Fatalf("expected 0 personal steam_games rows, got %d", personalCount)
	}

	// 2. Unavailable response preserves previous snapshot
	mode = "unavailable"
	m, err = app.syncSteamFamilyMemberWithClient(context.Background(), client, memberID)
	if err == nil {
		t.Fatalf("expected error on unavailable response")
	}
	if m.SyncStatus != "unavailable" || m.LastSuccessAt == 0 {
		t.Fatalf("expected unavailable status with retained LastSuccessAt, got %+v", m)
	}
	var activeCount int
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_family_games WHERE steamid = ? AND active = 1`, memberID).Scan(&activeCount); err != nil {
		t.Fatalf("count active family games failed: %v", err)
	}
	if activeCount != 2 {
		t.Fatalf("expected 2 retained active family games after unavailable sync, got %d", activeCount)
	}

	// 3. Explicit empty response clears active games on retry
	mode = "empty"
	m, err = app.syncSteamFamilyMemberWithClient(context.Background(), client, memberID)
	if err != nil {
		t.Fatalf("expected explicit empty sync to succeed, got %v", err)
	}
	if m.SyncStatus != "ok" {
		t.Fatalf("expected status 'ok' after empty sync, got %+v", m)
	}
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_family_games WHERE steamid = ? AND active = 1`, memberID).Scan(&activeCount); err != nil {
		t.Fatalf("count active family games failed: %v", err)
	}
	if activeCount != 0 {
		t.Fatalf("expected 0 active family games after explicit empty sync, got %d", activeCount)
	}
}

func TestSteamFamilySync_RemovalDuringHTTPDoesNotResurrect(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	app.config.SteamAPIKey = "test-api-key"

	memberID := "76561198000000012"
	if err := app.UpsertSteamFamilyMember(memberID, "Sister"); err != nil {
		t.Fatalf("UpsertSteamFamilyMember failed: %v", err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Simulate user removing member while HTTP request is in flight
		if err := app.RemoveSteamFamilyMember(memberID); err != nil {
			t.Errorf("RemoveSteamFamilyMember failed during HTTP: %v", err)
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"response": {"game_count": 1, "games": [{"appid": 400, "name": "Portal"}]}}`))
	}))
	defer srv.Close()

	_, err := app.syncSteamFamilyMemberWithClient(context.Background(), newTestSteamHTTPClient(t, srv), memberID)
	if err == nil {
		t.Fatalf("expected error when member was removed during sync")
	}

	members, err := app.GetSteamFamilyMembers()
	if err != nil {
		t.Fatalf("GetSteamFamilyMembers failed: %v", err)
	}
	if len(members) != 0 {
		t.Fatalf("expected removed member not to be resurrected, got %+v", members)
	}
}
