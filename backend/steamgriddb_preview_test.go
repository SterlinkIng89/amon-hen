package backend

import (
	"bytes"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// minimalSGDBPNG is a valid 1x1 transparent PNG.
var minimalSGDBPNG = []byte{
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
	0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
	0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
	0x42, 0x60, 0x82,
}

type sgdbRoundTripFunc func(*http.Request) (*http.Response, error)

func (f sgdbRoundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func useTestSGDBPreviewServer(t *testing.T, srv *httptest.Server) {
	t.Helper()
	target, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatalf("failed to parse test server URL: %v", err)
	}
	baseTransport := srv.Client().Transport
	if baseTransport == nil {
		baseTransport = http.DefaultTransport
	}
	prevClient := sgdbHTTPClient
	sgdbHTTPClient = &http.Client{
		Transport: sgdbRoundTripFunc(func(r *http.Request) (*http.Response, error) {
			cloned := r.Clone(r.Context())
			cloned.URL.Scheme = target.Scheme
			cloned.URL.Host = target.Host
			cloned.Host = target.Host
			return baseTransport.RoundTrip(cloned)
		}),
	}
	t.Cleanup(func() {
		sgdbHTTPClient = prevClient
	})
}

func TestFetchSteamGridDBPreview_RejectsInvalidURLs(t *testing.T) {
	called := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(minimalSGDBPNG)
	}))
	defer srv.Close()
	useTestSGDBPreviewServer(t, srv)

	app := newTestSGDBApp(t, "")
	invalidURLs := []string{
		"",
		"   ",
		"not-a-url",
		"http://cdn2.steamgriddb.com/hero/abc.png",
		"https://example.com/hero/abc.png",
		"https://evil-steamgriddb.com/hero/abc.png",
		"https://steamgriddb.com.evil.com/hero/abc.png",
		"ftp://cdn2.steamgriddb.com/hero/abc.png",
	}

	for _, raw := range invalidURLs {
		if _, err := app.FetchSteamGridDBPreview(raw); err == nil {
			t.Fatalf("expected error for invalid URL %q", raw)
		}
	}
	if called {
		t.Fatalf("expected no HTTP request for invalid URLs")
	}
}

func TestFetchSteamGridDBPreview_ReturnsPNGDataURLAndWritesNoFiles(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/hero/test.png" {
			t.Errorf("unexpected path: %q", r.URL.Path)
		}
		w.Header().Set("Content-Type", "image/png; charset=binary")
		_, _ = w.Write(minimalSGDBPNG)
	}))
	defer srv.Close()
	useTestSGDBPreviewServer(t, srv)

	app := newTestSGDBApp(t, "")
	dir := filepath.Dir(app.configPath)

	got, err := app.FetchSteamGridDBPreview("https://cdn2.steamgriddb.com/hero/test.png")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	want := "data:image/png;base64," + base64.StdEncoding.EncodeToString(minimalSGDBPNG)
	if got != want {
		t.Fatalf("FetchSteamGridDBPreview() = %q, want %q", got, want)
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir(%q) failed: %v", dir, err)
	}
	if len(entries) != 0 {
		t.Fatalf("expected no files written to %q, found %d", dir, len(entries))
	}
}

func TestFetchSteamGridDBPreview_RejectsNonImageContentType(t *testing.T) {
	contentTypes := []string{
		"text/html",
		"application/json",
		"text/plain; charset=utf-8",
		"",
	}

	for _, ct := range contentTypes {
		t.Run("ct="+ct, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if ct != "" {
					w.Header().Set("Content-Type", ct)
				} else {
					w.Header()["Content-Type"] = nil
				}
				_, _ = w.Write([]byte("not an image"))
			}))
			defer srv.Close()
			useTestSGDBPreviewServer(t, srv)

			app := newTestSGDBApp(t, "")
			if _, err := app.FetchSteamGridDBPreview("https://cdn2.steamgriddb.com/hero/bad.png"); err == nil {
				t.Fatalf("expected error for Content-Type %q", ct)
			}
		})
	}
}

func TestFetchSteamGridDBPreview_RejectsOversizeBody(t *testing.T) {
	prevMax := sgdbPreviewMaxBytes
	sgdbPreviewMaxBytes = 64
	t.Cleanup(func() {
		sgdbPreviewMaxBytes = prevMax
	})

	payload := bytes.Repeat([]byte{0x42}, 65)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(payload)
	}))
	defer srv.Close()
	useTestSGDBPreviewServer(t, srv)

	app := newTestSGDBApp(t, "")
	_, err := app.FetchSteamGridDBPreview("https://cdn2.steamgriddb.com/hero/huge.png")
	if err == nil {
		t.Fatalf("expected error for oversize preview body")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "size") {
		t.Fatalf("expected size error message, got %v", err)
	}
}

func TestFetchSteamGridDBPreview_RejectsNonOKStatusAndEmptyBody(t *testing.T) {
	t.Run("404 status", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusNotFound)
		}))
		defer srv.Close()
		useTestSGDBPreviewServer(t, srv)

		app := newTestSGDBApp(t, "")
		if _, err := app.FetchSteamGridDBPreview("https://cdn2.steamgriddb.com/hero/missing.png"); err == nil {
			t.Fatalf("expected error for 404 status")
		}
	})

	t.Run("empty body", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "image/png")
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()
		useTestSGDBPreviewServer(t, srv)

		app := newTestSGDBApp(t, "")
		if _, err := app.FetchSteamGridDBPreview("https://cdn2.steamgriddb.com/hero/empty.png"); err == nil {
			t.Fatalf("expected error for empty body")
		}
	})
}

func TestFetchSteamGridDBPreview_RejectsOffHostRedirect(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://example.com/evil.png", http.StatusFound)
	}))
	defer srv.Close()
	useTestSGDBPreviewServer(t, srv)

	app := newTestSGDBApp(t, "")
	_, err := app.FetchSteamGridDBPreview("https://cdn2.steamgriddb.com/hero/redirect.png")
	if err == nil {
		t.Fatalf("expected error for off-host redirect")
	}
	if !strings.Contains(err.Error(), "redirect target") {
		t.Fatalf("expected redirect error, got %v", err)
	}
}
