package backend

import (
	"bytes"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSaveSteamGridDBAssetForTag_SavesHeroLogoAndGrid(t *testing.T) {
	origClient := sgdbHTTPClient
	t.Cleanup(func() { sgdbHTTPClient = origClient })

	sgdbHTTPClient = &http.Client{
		Transport: sgdbRoundTripFunc(func(req *http.Request) (*http.Response, error) {
			contentType := "image/png"
			body := []byte("fake-png-data")
			switch {
			case strings.Contains(req.URL.Path, "hero"):
				contentType = "image/jpeg"
				body = []byte("fake-hero-jpg")
			case strings.Contains(req.URL.Path, "grid"):
				contentType = "image/webp"
				body = []byte("fake-grid-webp")
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{contentType}},
				Body:       io.NopCloser(bytes.NewReader(body)),
				Request:    req,
			}, nil
		}),
	}

	app := newTestArtworkApp(t)

	heroURL, err := app.SaveSteamGridDBAssetForTag("Elden Ring", SGDBAssetKindHeroes, "https://cdn2.steamgriddb.com/hero/123.jpg")
	if err != nil {
		t.Fatalf("SaveSteamGridDBAssetForTag hero failed: %v", err)
	}
	logoURL, err := app.SaveSteamGridDBAssetForTag("Elden Ring", SGDBAssetKindLogos, "https://cdn2.steamgriddb.com/logo/456.png")
	if err != nil {
		t.Fatalf("SaveSteamGridDBAssetForTag logo failed: %v", err)
	}
	gridURL, err := app.SaveSteamGridDBAssetForTag("Elden Ring", SGDBAssetKindGrids, "https://cdn2.steamgriddb.com/grid/789.webp")
	if err != nil {
		t.Fatalf("SaveSteamGridDBAssetForTag grid failed: %v", err)
	}

	if !strings.HasPrefix(heroURL, "/cache/game_artwork/elden_ring_hero_") || !strings.HasSuffix(heroURL, ".jpg") {
		t.Fatalf("unexpected hero URL: %s", heroURL)
	}
	if !strings.HasPrefix(logoURL, "/cache/game_artwork/elden_ring_logo_") || !strings.HasSuffix(logoURL, ".png") {
		t.Fatalf("unexpected logo URL: %s", logoURL)
	}
	if !strings.HasPrefix(gridURL, "/cache/game_artwork/elden_ring_grid_") || !strings.HasSuffix(gridURL, ".webp") {
		t.Fatalf("unexpected grid URL: %s", gridURL)
	}

	cases := []struct {
		cacheURL string
		want     string
	}{
		{heroURL, "fake-hero-jpg"},
		{logoURL, "fake-png-data"},
		{gridURL, "fake-grid-webp"},
	}
	for _, tc := range cases {
		diskPath := filepath.Join(app.cacheDir, filepath.FromSlash(strings.TrimPrefix(tc.cacheURL, "/cache/")))
		data, err := os.ReadFile(diskPath)
		if err != nil {
			t.Fatalf("expected cached file at %s, got error: %v", diskPath, err)
		}
		if string(data) != tc.want {
			t.Fatalf("cached file %s mismatch: got %q, want %q", diskPath, string(data), tc.want)
		}
	}

	got, err := app.GetTagGameArtwork("Elden Ring")
	if err != nil {
		t.Fatalf("GetTagGameArtwork failed: %v", err)
	}
	if got.HeroURL != heroURL || got.LogoURL != logoURL || got.GridURL != gridURL {
		t.Fatalf("expected hero=%q logo=%q grid=%q, got %+v", heroURL, logoURL, gridURL, got)
	}
}

func TestSaveSteamGridDBAssetForTag_ValidationErrors(t *testing.T) {
	origClient := sgdbHTTPClient
	t.Cleanup(func() { sgdbHTTPClient = origClient })

	sgdbHTTPClient = &http.Client{
		Transport: sgdbRoundTripFunc(func(req *http.Request) (*http.Response, error) {
			t.Fatalf("unexpected HTTP request for invalid input: %s", req.URL.String())
			return nil, nil
		}),
	}

	app := newTestArtworkApp(t)

	if _, err := app.SaveSteamGridDBAssetForTag("   ", SGDBAssetKindHeroes, "https://cdn2.steamgriddb.com/hero/1.png"); err == nil {
		t.Fatalf("expected empty tag to be rejected")
	}
	if _, err := app.SaveSteamGridDBAssetForTag("Hades", SGDBAssetKind("icons"), "https://cdn2.steamgriddb.com/icon/1.png"); err == nil {
		t.Fatalf("expected invalid asset kind to be rejected")
	}

	badHosts := []string{
		"http://cdn2.steamgriddb.com/hero/1.png",
		"https://evil.example.com/hero/1.png",
		"https://notsteamgriddb.com/hero/1.png",
		"javascript:alert(1)",
	}
	for _, bad := range badHosts {
		if _, err := app.SaveSteamGridDBAssetForTag("Hades", SGDBAssetKindHeroes, bad); err == nil {
			t.Fatalf("expected bad host %q to be rejected", bad)
		}
	}
}

func TestSaveSteamGridDBAssetForTag_RejectsNonImageAndOversize(t *testing.T) {
	origClient := sgdbHTTPClient
	origMax := sgdbDownloadMaxBytes
	t.Cleanup(func() {
		sgdbHTTPClient = origClient
		sgdbDownloadMaxBytes = origMax
	})

	sgdbDownloadMaxBytes = 10

	sgdbHTTPClient = &http.Client{
		Transport: sgdbRoundTripFunc(func(req *http.Request) (*http.Response, error) {
			switch {
			case strings.Contains(req.URL.Path, "text"):
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"text/html; charset=utf-8"}},
					Body:       io.NopCloser(strings.NewReader("<html></html>")),
					Request:    req,
				}, nil
			case strings.Contains(req.URL.Path, "large"):
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"image/png"}},
					Body:       io.NopCloser(bytes.NewReader(bytes.Repeat([]byte("a"), 11))),
					Request:    req,
				}, nil
			case strings.Contains(req.URL.Path, "missing"):
				return &http.Response{
					StatusCode: http.StatusNotFound,
					Header:     http.Header{},
					Body:       io.NopCloser(strings.NewReader("not found")),
					Request:    req,
				}, nil
			default:
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"image/png"}},
					Body:       io.NopCloser(bytes.NewReader([]byte{})),
					Request:    req,
				}, nil
			}
		}),
	}

	app := newTestArtworkApp(t)

	if _, err := app.SaveSteamGridDBAssetForTag("Hades", SGDBAssetKindHeroes, "https://cdn2.steamgriddb.com/hero/text.png"); err == nil {
		t.Fatalf("expected non-image content type to be rejected")
	}
	if _, err := app.SaveSteamGridDBAssetForTag("Hades", SGDBAssetKindHeroes, "https://cdn2.steamgriddb.com/hero/large.png"); err == nil {
		t.Fatalf("expected oversized image to be rejected")
	}
	if _, err := app.SaveSteamGridDBAssetForTag("Hades", SGDBAssetKindHeroes, "https://cdn2.steamgriddb.com/hero/missing.png"); err == nil {
		t.Fatalf("expected HTTP 404 to be rejected")
	}
	if _, err := app.SaveSteamGridDBAssetForTag("Hades", SGDBAssetKindHeroes, "https://cdn2.steamgriddb.com/hero/empty.png"); err == nil {
		t.Fatalf("expected empty response body to be rejected")
	}
}
