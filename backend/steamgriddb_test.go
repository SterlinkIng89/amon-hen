package backend

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
)

func newTestSGDBApp(t *testing.T, key string) *App {
	t.Helper()
	app := &App{
		configPath: filepath.Join(t.TempDir(), "config.json"),
	}
	if key != "" {
		if err := app.SaveSteamGridDBAPIKey(key); err != nil {
			t.Fatalf("SaveSteamGridDBAPIKey failed: %v", err)
		}
	}
	return app
}

func useTestSGDBServer(t *testing.T, srv *httptest.Server) {
	t.Helper()
	prevBase := sgdbBaseURL
	prevClient := sgdbHTTPClient
	sgdbBaseURL = srv.URL
	sgdbHTTPClient = srv.Client()
	t.Cleanup(func() {
		sgdbBaseURL = prevBase
		sgdbHTTPClient = prevClient
	})
}

func TestListSteamGridDBAssets_ParsesFixtureAndSendsAuthAndQuery(t *testing.T) {
	var gotPath string
	var gotAuth string
	var gotQuery url.Values

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		gotQuery = r.URL.Query()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"success": true,
			"page": 1,
			"total": 120,
			"limit": 50,
			"data": [
				{
					"id": 9001,
					"score": 12,
					"style": "alternate",
					"width": 1920,
					"height": 620,
					"nsfw": true,
					"humor": false,
					"mime": "image/png",
					"language": "en",
					"url": "https://cdn2.steamgriddb.com/hero/abc.png",
					"thumb": "https://cdn2.steamgriddb.com/thumb/abc.png",
					"epilepsy": true,
					"author": { "name": "artist1" }
				}
			]
		}`))
	}))
	defer srv.Close()
	useTestSGDBServer(t, srv)

	app := newTestSGDBApp(t, "test-secret-key")
	page, err := app.ListSteamGridDBAssets("1245620", SGDBAssetKindHeroes, SGDBListFilter{
		NSFW:  true,
		Humor: false,
		Page:  1,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if gotPath != "/heroes/steam/1245620" {
		t.Fatalf("expected path /heroes/steam/1245620, got %q", gotPath)
	}
	if gotAuth != "Bearer test-secret-key" {
		t.Fatalf("expected Bearer auth header, got %q", gotAuth)
	}
	if gotQuery.Get("nsfw") != "true" || gotQuery.Get("humor") != "false" || gotQuery.Get("page") != "1" {
		t.Fatalf("unexpected query params: %s", gotQuery.Encode())
	}

	if page.Page != 1 || !page.HasMore {
		t.Fatalf("expected page=1 hasMore=true, got page=%d hasMore=%v", page.Page, page.HasMore)
	}
	if len(page.Assets) != 1 {
		t.Fatalf("expected 1 asset, got %d", len(page.Assets))
	}

	asset := page.Assets[0]
	if asset.ID != 9001 ||
		asset.URL != "https://cdn2.steamgriddb.com/hero/abc.png" ||
		asset.ThumbURL != "https://cdn2.steamgriddb.com/thumb/abc.png" ||
		asset.Width != 1920 ||
		asset.Height != 620 ||
		asset.Style != "alternate" ||
		asset.Mime != "image/png" ||
		asset.Author != "artist1" ||
		asset.Score != 12 ||
		!asset.NSFW ||
		asset.Humor ||
		!asset.Epilepsy {
		t.Fatalf("unexpected parsed asset: %+v", asset)
	}
}

func TestListSteamGridDBAssets_DefaultsFiltersAndPage(t *testing.T) {
	var gotQuery url.Values
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotQuery = r.URL.Query()
		_, _ = w.Write([]byte(`{"success":true,"page":0,"total":1,"limit":50,"data":[]}`))
	}))
	defer srv.Close()
	useTestSGDBServer(t, srv)

	app := newTestSGDBApp(t, "test-key")
	page, err := app.ListSteamGridDBAssets("730", SGDBAssetKindLogos, SGDBListFilter{Page: -2})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if gotQuery.Get("nsfw") != "false" {
		t.Fatalf("expected nsfw=false, got %q", gotQuery.Get("nsfw"))
	}
	if gotQuery.Get("humor") != "false" {
		t.Fatalf("expected humor=false, got %q", gotQuery.Get("humor"))
	}
	if gotQuery.Get("page") != "0" {
		t.Fatalf("expected page=0, got %q", gotQuery.Get("page"))
	}
	if page.HasMore {
		t.Fatalf("expected hasMore=false, got true")
	}
	if page.Assets == nil {
		t.Fatalf("expected non-nil empty Assets slice")
	}
}

func TestListSteamGridDBAssets_NoKeyReturnsErrSGDBNoKey(t *testing.T) {
	called := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()
	useTestSGDBServer(t, srv)

	app := newTestSGDBApp(t, "")
	_, err := app.ListSteamGridDBAssets("730", SGDBAssetKindGrids, SGDBListFilter{})
	if !errors.Is(err, ErrSGDBNoKey) {
		t.Fatalf("expected ErrSGDBNoKey, got %v", err)
	}
	if called {
		t.Fatalf("expected no HTTP call when API key is missing")
	}
}

func TestListSteamGridDBAssets_StatusCodes(t *testing.T) {
	t.Run("404 returns empty page", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"success":false,"errors":["Game not found"]}`))
		}))
		defer srv.Close()
		useTestSGDBServer(t, srv)

		app := newTestSGDBApp(t, "secret-key")
		page, err := app.ListSteamGridDBAssets("999999999", SGDBAssetKindHeroes, SGDBListFilter{Page: 2})
		if err != nil {
			t.Fatalf("expected 404 to return nil error, got %v", err)
		}
		if page.Assets == nil || len(page.Assets) != 0 {
			t.Fatalf("expected empty non-nil assets, got %#v", page.Assets)
		}
		if page.Page != 2 || page.HasMore {
			t.Fatalf("unexpected page metadata: %+v", page)
		}
	})

	cases := []struct {
		name   string
		status int
		want   string
	}{
		{name: "401 unauthorized", status: http.StatusUnauthorized, want: "401"},
		{name: "429 rate limited", status: http.StatusTooManyRequests, want: "429"},
		{name: "500 server error", status: http.StatusInternalServerError, want: "500"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
			}))
			defer srv.Close()
			useTestSGDBServer(t, srv)

			app := newTestSGDBApp(t, "super-secret-sgdb-key")
			_, err := app.ListSteamGridDBAssets("730", SGDBAssetKindHeroes, SGDBListFilter{})
			if err == nil {
				t.Fatalf("expected error for %s", tc.name)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected error containing %q, got %v", tc.want, err)
			}
			if strings.Contains(err.Error(), "super-secret-sgdb-key") {
				t.Fatalf("error leaked API key: %v", err)
			}
		})
	}
}

func TestListSteamGridDBAssets_InvalidInput(t *testing.T) {
	app := newTestSGDBApp(t, "test-key")

	invalidKinds := []SGDBAssetKind{"", "icons", "HEROES", "../heroes"}
	for _, kind := range invalidKinds {
		if _, err := app.ListSteamGridDBAssets("730", kind, SGDBListFilter{}); err == nil {
			t.Fatalf("expected invalid kind %q to fail", kind)
		}
	}

	invalidAppIDs := []string{"", "   ", "abc", "-1", "730/extra", "730?a=1"}
	for _, appID := range invalidAppIDs {
		if _, err := app.ListSteamGridDBAssets(appID, SGDBAssetKindHeroes, SGDBListFilter{}); err == nil {
			t.Fatalf("expected invalid appID %q to fail", appID)
		}
	}
}

func TestIsSteamGridDBHost(t *testing.T) {
	cases := []struct {
		raw  string
		want bool
	}{
		{"https://steamgriddb.com/api/v2", true},
		{"https://www.steamgriddb.com/api/v2", true},
		{"https://cdn2.steamgriddb.com/hero/abc.png", true},
		{"HTTPS://CDN.STEAMGRIDDB.COM/logo/xyz.png", true},
		{"http://cdn2.steamgriddb.com/hero/abc.png", false},
		{"https://evil-steamgriddb.com/hero/abc.png", false},
		{"https://steamgriddb.com.evil.com/hero/abc.png", false},
		{"not-a-url", false},
		{"", false},
	}

	for _, tc := range cases {
		if got := isSteamGridDBHost(tc.raw); got != tc.want {
			t.Fatalf("isSteamGridDBHost(%q) = %v, want %v", tc.raw, got, tc.want)
		}
	}
}
