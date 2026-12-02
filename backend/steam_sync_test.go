package backend

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSteamSync_ErrorDoesNotEmitDoneOrClearValidRows(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	// Seed an existing valid personal game
	if _, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url)
		VALUES (730, 'Counter-Strike 2', 300, 30, 'https://example.com/730.jpg')
	`); err != nil {
		t.Fatalf("seed failed: %v", err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"response": {}}`)) // Private/ambiguous response
	}))
	defer srv.Close()

	var events []string
	emit := func(event string, _ ...interface{}) {
		events = append(events, event)
	}

	err := app.runSteamSync(context.Background(), newTestSteamHTTPClient(t, srv), "test-key", "76561198000000001", emit, false)
	if err == nil {
		t.Fatalf("expected error on private/ambiguous response")
	}

	hasError := false
	hasDone := false
	for _, ev := range events {
		if ev == "steam:sync-error" {
			hasError = true
		}
		if ev == "steam:sync-done" {
			hasDone = true
		}
	}
	if !hasError {
		t.Fatalf("expected steam:sync-error event, got %v", events)
	}
	if hasDone {
		t.Fatalf("did not expect steam:sync-done after failure, got %v", events)
	}

	// Verify existing valid row was preserved
	var name string
	var playtime int
	if err := app.db.conn.QueryRow(`SELECT name, playtime_forever FROM steam_games WHERE appid = 730`).Scan(&name, &playtime); err != nil {
		t.Fatalf("expected existing row to remain: %v", err)
	}
	if name != "Counter-Strike 2" || playtime != 300 {
		t.Fatalf("unexpected row values: %q %d", name, playtime)
	}
}

func TestSteamSync_SuccessEmitsDoneAndUpdatesCatalog(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	var gotFreeGames string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotFreeGames = r.URL.Query().Get("include_played_free_games")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{
			"response": {
				"game_count": 1,
				"games": [
					{"appid": 570, "name": "Dota 2", "playtime_forever": 600, "playtime_2weeks": 0}
				]
			}
		}`))
	}))
	defer srv.Close()

	var events []string
	emit := func(event string, _ ...interface{}) {
		events = append(events, event)
	}

	err := app.runSteamSync(context.Background(), newTestSteamHTTPClient(t, srv), "test-key", "76561198000000001", emit, false)
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if gotFreeGames != "1" {
		t.Fatalf("expected include_played_free_games=1 for personal sync, got %q", gotFreeGames)
	}

	hasDone := false
	hasError := false
	for _, ev := range events {
		if ev == "steam:sync-done" {
			hasDone = true
		}
		if ev == "steam:sync-error" {
			hasError = true
		}
	}
	if !hasDone || hasError {
		t.Fatalf("expected steam:sync-done without steam:sync-error, got %v", events)
	}

	var catName string
	if err := app.db.conn.QueryRow(`SELECT name FROM steam_tier_catalog WHERE appid = 570`).Scan(&catName); err != nil {
		t.Fatalf("expected catalog entry for 570: %v", err)
	}
	if catName != "Dota 2" {
		t.Fatalf("expected catalog name 'Dota 2', got %q", catName)
	}
}
