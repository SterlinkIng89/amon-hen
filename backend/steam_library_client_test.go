package backend

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

type rewriteHostTransport struct {
	target *url.URL
	rt     http.RoundTripper
}

func (t *rewriteHostTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	cloned := req.Clone(req.Context())
	cloned.URL.Scheme = t.target.Scheme
	cloned.URL.Host = t.target.Host
	return t.rt.RoundTrip(cloned)
}

func newTestSteamHTTPClient(t *testing.T, server *httptest.Server) *http.Client {
	t.Helper()
	parsed, err := url.Parse(server.URL)
	if err != nil {
		t.Fatalf("failed to parse test server url: %v", err)
	}
	return &http.Client{
		Timeout: 2 * time.Second,
		Transport: &rewriteHostTransport{
			target: parsed,
			rt:     server.Client().Transport,
		},
	}
}

func TestFetchSteamOwnedLibrary_FullSuccess(t *testing.T) {
	var gotQuery url.Values
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotQuery = r.URL.Query()
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{
			"response": {
				"game_count": 2,
				"games": [
					{"appid": 730, "name": "Counter-Strike 2", "playtime_forever": 120, "playtime_2weeks": 10},
					{"appid": 440, "name": "Team Fortress 2", "playtime_forever": 5, "playtime_2weeks": 0}
				]
			}
		}`))
	}))
	defer srv.Close()

	client := newTestSteamHTTPClient(t, srv)
	res, err := fetchSteamOwnedLibrary(context.Background(), client, "secret-key", "76561198000000001", false)
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if res.Response.GameCount != 2 || len(res.Response.Games) != 2 {
		t.Fatalf("unexpected game count: %+v", res.Response)
	}
	if gotQuery.Get("include_played_free_games") != "0" {
		t.Fatalf("expected include_played_free_games=0, got %q", gotQuery.Get("include_played_free_games"))
	}
}

func TestFetchSteamOwnedLibrary_ExplicitEmpty(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"response": {"game_count": 0, "games": []}}`))
	}))
	defer srv.Close()

	res, err := fetchSteamOwnedLibrary(context.Background(), newTestSteamHTTPClient(t, srv), "secret-key", "76561198000000001", true)
	if err != nil {
		t.Fatalf("expected empty catalog to succeed, got %v", err)
	}
	if res.Response.GameCount != 0 || len(res.Response.Games) != 0 {
		t.Fatalf("expected 0 games, got %+v", res.Response)
	}
}

func TestFetchSteamOwnedLibrary_PrivateAndErrors(t *testing.T) {
	cases := []struct {
		name           string
		status         int
		body           string
		wantUnavailErr bool
	}{
		{
			name:           "private empty response object",
			status:         http.StatusOK,
			body:           `{"response": {}}`,
			wantUnavailErr: true,
		},
		{
			name:           "401 unauthorized",
			status:         http.StatusUnauthorized,
			body:           `unauthorized`,
			wantUnavailErr: true,
		},
		{
			name:           "403 forbidden",
			status:         http.StatusForbidden,
			body:           `forbidden`,
			wantUnavailErr: true,
		},
		{
			name:   "429 rate limited",
			status: http.StatusTooManyRequests,
			body:   `rate limit`,
		},
		{
			name:   "500 internal error",
			status: http.StatusInternalServerError,
			body:   `error`,
		},
		{
			name:   "malformed json",
			status: http.StatusOK,
			body:   `{"response": {`,
		},
		{
			name:   "count mismatch",
			status: http.StatusOK,
			body:   `{"response": {"game_count": 2, "games": [{"appid": 730, "name": "CS2"}]}}`,
		},
		{
			name:   "duplicate appid",
			status: http.StatusOK,
			body:   `{"response": {"game_count": 2, "games": [{"appid": 730, "name": "CS2"}, {"appid": 730, "name": "CS2"}]}}`,
		},
		{
			name:   "non-positive appid",
			status: http.StatusOK,
			body:   `{"response": {"game_count": 1, "games": [{"appid": 0, "name": "Bad"}]}}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			_, err := fetchSteamOwnedLibrary(context.Background(), newTestSteamHTTPClient(t, srv), "super-secret-api-key", "76561198000000001", false)
			if err == nil {
				t.Fatalf("expected error for %s", tc.name)
			}
			if tc.wantUnavailErr && !errors.Is(err, ErrSteamLibraryUnavailable) {
				t.Fatalf("expected ErrSteamLibraryUnavailable, got %v", err)
			}
			if strings.Contains(err.Error(), "super-secret-api-key") {
				t.Fatalf("error leaked API key: %v", err)
			}
		})
	}
}

func TestFetchSteamOwnedLibrary_TimeoutSanitizesKey(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(150 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	client := newTestSteamHTTPClient(t, srv)
	client.Timeout = 30 * time.Millisecond

	_, err := fetchSteamOwnedLibrary(context.Background(), client, "super-secret-api-key", "76561198000000001", true)
	if err == nil {
		t.Fatalf("expected timeout error")
	}
	if strings.Contains(err.Error(), "super-secret-api-key") {
		t.Fatalf("timeout error leaked API key: %v", err)
	}
}
