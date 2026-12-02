package backend

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSteamOwnCatalogState_InitialAndConfigured(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	app.config.SteamID = "76561198000000001"

	state, err := app.GetSteamOwnCatalogState()
	if err != nil {
		t.Fatalf("GetSteamOwnCatalogState failed: %v", err)
	}
	if state.SteamID != "76561198000000001" || state.SyncStatus != "never" || state.LastSuccessAt != 0 || state.LastError != "" {
		t.Fatalf("unexpected initial state: %+v", state)
	}
}

func TestSteamOwnershipSync_SuccessUnavailableEmptyAndReplace(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()
	app.config.SteamAPIKey = "test-api-key"
	app.config.SteamID = "76561198000000001"

	mode := "full"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("include_played_free_games") != "0" {
			t.Errorf("expected include_played_free_games=0 for own catalog sync")
		}
		if r.URL.Query().Get("steamid") != "76561198000000001" {
			t.Errorf("unexpected steamid: %s", r.URL.Query().Get("steamid"))
		}
		w.WriteHeader(http.StatusOK)
		switch mode {
		case "full":
			_, _ = w.Write([]byte(`{
				"response": {
					"game_count": 2,
					"games": [
						{"appid": 730, "name": "Counter-Strike 2", "playtime_forever": 100},
						{"appid": 400, "name": "Portal", "playtime_forever": 20}
					]
				}
			}`))
		case "unavailable":
			_, _ = w.Write([]byte(`{"response": {}}`))
		case "replaced":
			_, _ = w.Write([]byte(`{
				"response": {
					"game_count": 1,
					"games": [
						{"appid": 400, "name": "Portal", "playtime_forever": 25}
					]
				}
			}`))
		case "empty":
			_, _ = w.Write([]byte(`{"response": {"game_count": 0, "games": []}}`))
		}
	}))
	defer srv.Close()

	client := newTestSteamHTTPClient(t, srv)

	// 1. Full sync
	if err := app.syncSteamOwnCatalogWithClient(context.Background(), client); err != nil {
		t.Fatalf("expected full own catalog sync to succeed, got %v", err)
	}
	state, err := app.GetSteamOwnCatalogState()
	if err != nil {
		t.Fatalf("GetSteamOwnCatalogState failed: %v", err)
	}
	if state.SyncStatus != "ok" || state.LastSuccessAt == 0 || state.LastError != "" {
		t.Fatalf("unexpected state after ok sync: %+v", state)
	}

	var count int
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_owned_catalog_games`).Scan(&count); err != nil {
		t.Fatalf("count steam_owned_catalog_games failed: %v", err)
	}
	if count != 2 {
		t.Fatalf("expected 2 own catalog games, got %d", count)
	}

	// Verify metadata cached in steam_tier_catalog
	var catName string
	if err := app.db.conn.QueryRow(`SELECT name FROM steam_tier_catalog WHERE appid = 400`).Scan(&catName); err != nil {
		t.Fatalf("query steam_tier_catalog failed: %v", err)
	}
	if catName != "Portal" {
		t.Fatalf("expected cached catalog name 'Portal', got %q", catName)
	}

	// Verify personal steam_games was NOT touched
	var personalCount int
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_games`).Scan(&personalCount); err != nil {
		t.Fatalf("count steam_games failed: %v", err)
	}
	if personalCount != 0 {
		t.Fatalf("expected 0 personal steam_games rows, got %d", personalCount)
	}

	// 2. Unavailable response preserves previous snapshot and lastSuccessAt
	mode = "unavailable"
	if err := app.syncSteamOwnCatalogWithClient(context.Background(), client); err == nil {
		t.Fatalf("expected error on unavailable response")
	}
	state, err = app.GetSteamOwnCatalogState()
	if err != nil {
		t.Fatalf("GetSteamOwnCatalogState failed: %v", err)
	}
	if state.SyncStatus != "unavailable" || state.LastSuccessAt == 0 || state.LastError == "" {
		t.Fatalf("expected unavailable state with retained LastSuccessAt, got %+v", state)
	}
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_owned_catalog_games`).Scan(&count); err != nil {
		t.Fatalf("count steam_owned_catalog_games failed: %v", err)
	}
	if count != 2 {
		t.Fatalf("expected 2 retained own catalog games after unavailable sync, got %d", count)
	}

	// 3. Atomic replace removes games no longer in owned response
	mode = "replaced"
	if err := app.syncSteamOwnCatalogWithClient(context.Background(), client); err != nil {
		t.Fatalf("expected replaced own catalog sync to succeed, got %v", err)
	}
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_owned_catalog_games`).Scan(&count); err != nil {
		t.Fatalf("count steam_owned_catalog_games failed: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected 1 own catalog game after replace, got %d", count)
	}

	// 4. Valid empty response clears snapshot
	mode = "empty"
	if err := app.syncSteamOwnCatalogWithClient(context.Background(), client); err != nil {
		t.Fatalf("expected empty own catalog sync to succeed, got %v", err)
	}
	if err := app.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_owned_catalog_games`).Scan(&count); err != nil {
		t.Fatalf("count steam_owned_catalog_games failed: %v", err)
	}
	if count != 0 {
		t.Fatalf("expected 0 own catalog games after valid empty sync, got %d", count)
	}
}

func TestSteamOwnershipSync_MissingConfig(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	if err := app.syncSteamOwnCatalogWithClient(context.Background(), nil); err == nil {
		t.Fatalf("expected error when API key and Steam ID are missing")
	}

	app.config.SteamAPIKey = "key"
	if err := app.syncSteamOwnCatalogWithClient(context.Background(), nil); err == nil {
		t.Fatalf("expected error when Steam ID is missing")
	}
}
