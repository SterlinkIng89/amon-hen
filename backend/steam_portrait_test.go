package backend

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func encodeTestPNG(t *testing.T, width, height int) ([]byte, string) {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	img.SetNRGBA(0, 0, color.NRGBA{R: 12, G: 34, B: 56, A: 255})
	if width > 1 && height > 1 {
		img.SetNRGBA(width-1, height-1, color.NRGBA{R: 200, G: 100, B: 50, A: 255})
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("failed to encode test PNG: %v", err)
	}
	raw := buf.Bytes()
	return raw, base64.StdEncoding.EncodeToString(raw)
}

func TestSaveSteamPortrait_ValidSizesRoundTrip(t *testing.T) {
	cases := []struct {
		name            string
		year            int
		height          int
		page            int
		expectedDefault string
		chooseSuffix    string
		expectedSuffix  string
	}{
		{
			name:            "global story page 1",
			year:            0,
			height:          1920,
			page:            1,
			expectedDefault: "steam-global-story-01.png",
			chooseSuffix:    "story.png",
			expectedSuffix:  "story.png",
		},
		{
			name:            "year post page 2",
			year:            2026,
			height:          1350,
			page:            2,
			expectedDefault: "steam-2026-post-02.png",
			chooseSuffix:    "post.PNG",
			expectedSuffix:  "post.PNG",
		},
		{
			name:            "year story page 12",
			year:            2025,
			height:          1920,
			page:            12,
			expectedDefault: "steam-2025-story-12.png",
			chooseSuffix:    "noext",
			expectedSuffix:  "noext.png",
		},
		{
			name:            "global post page 100",
			year:            0,
			height:          1350,
			page:            100,
			expectedDefault: "steam-global-post-100.png",
			chooseSuffix:    "page100.png",
			expectedSuffix:  "page100.png",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw, encoded := encodeTestPNG(t, 1080, tc.height)
			dir := t.TempDir()
			chosen := filepath.Join(dir, tc.chooseSuffix)
			expectedPath := filepath.Join(dir, tc.expectedSuffix)

			var gotDefault string
			savedPath, err := saveSteamPortrait(encoded, tc.year, tc.height, tc.page, func(defaultName string) (string, error) {
				gotDefault = defaultName
				return chosen, nil
			})
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if gotDefault != tc.expectedDefault {
				t.Fatalf("default filename = %q, want %q", gotDefault, tc.expectedDefault)
			}
			if savedPath != expectedPath {
				t.Fatalf("saved path = %q, want %q", savedPath, expectedPath)
			}

			gotBytes, err := os.ReadFile(savedPath)
			if err != nil {
				t.Fatalf("failed to read saved file: %v", err)
			}
			if !bytes.Equal(gotBytes, raw) {
				t.Fatalf("saved bytes differ from input PNG (got %d bytes, want %d bytes)", len(gotBytes), len(raw))
			}
		})
	}
}

func TestSaveSteamPortrait_ValidationSkipsPicker(t *testing.T) {
	validRaw, validStory := encodeTestPNG(t, 1080, 1920)
	_, wrongWidth := encodeTestPNG(t, 1079, 1920)
	_, wrongHeight := encodeTestPNG(t, 1080, 1350)
	nonPNG := base64.StdEncoding.EncodeToString([]byte("not a png at all"))
	truncatedPNG := base64.StdEncoding.EncodeToString(validRaw[:len(validRaw)/2])
	oversized := strings.Repeat("A", (16<<20)+1)
	nonCanonical := validStory + "\n"

	cases := []struct {
		name   string
		data   string
		year   int
		height int
		page   int
	}{
		{name: "negative year", data: validStory, year: -1, height: 1920, page: 1},
		{name: "three digit year", data: validStory, year: 999, height: 1920, page: 1},
		{name: "five digit year", data: validStory, year: 10000, height: 1920, page: 1},
		{name: "zero page", data: validStory, year: 2026, height: 1920, page: 0},
		{name: "negative page", data: validStory, year: 2026, height: 1920, page: -2},
		{name: "invalid height", data: validStory, year: 2026, height: 1080, page: 1},
		{name: "empty base64", data: "", year: 2026, height: 1920, page: 1},
		{name: "invalid base64", data: "!!!not-base64!!!", year: 2026, height: 1920, page: 1},
		{name: "non-strict base64 with newline", data: nonCanonical, year: 2026, height: 1920, page: 1},
		{name: "oversized input", data: oversized, year: 2026, height: 1920, page: 1},
		{name: "non-png bytes", data: nonPNG, year: 2026, height: 1920, page: 1},
		{name: "truncated png", data: truncatedPNG, year: 2026, height: 1920, page: 1},
		{name: "wrong width", data: wrongWidth, year: 2026, height: 1920, page: 1},
		{name: "mismatched height", data: wrongHeight, year: 2026, height: 1920, page: 1},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pickerCalled := false
			path, err := saveSteamPortrait(tc.data, tc.year, tc.height, tc.page, func(string) (string, error) {
				pickerCalled = true
				return "", nil
			})
			if err == nil {
				t.Fatalf("expected error, got nil (path=%q)", path)
			}
			if path != "" {
				t.Fatalf("expected empty path on error, got %q", path)
			}
			if pickerCalled {
				t.Fatal("picker should not be called when validation fails")
			}
		})
	}
}

func TestSaveSteamPortrait_CancelAndPickerError(t *testing.T) {
	_, encoded := encodeTestPNG(t, 1080, 1920)

	path, err := saveSteamPortrait(encoded, 2026, 1920, 1, func(string) (string, error) {
		return "", nil
	})
	if err != nil {
		t.Fatalf("cancel should return nil error, got %v", err)
	}
	if path != "" {
		t.Fatalf("cancel should return empty path, got %q", path)
	}

	pickerErr := errors.New("dialog failed")
	path, err = saveSteamPortrait(encoded, 2026, 1920, 1, func(string) (string, error) {
		return "", pickerErr
	})
	if !errors.Is(err, pickerErr) {
		t.Fatalf("expected picker error %v, got %v", pickerErr, err)
	}
	if path != "" {
		t.Fatalf("expected empty path on picker error, got %q", path)
	}
}

func TestSaveSteamPortrait_InvalidExtension(t *testing.T) {
	_, encoded := encodeTestPNG(t, 1080, 1920)
	dir := t.TempDir()
	target := filepath.Join(dir, "portrait.jpg")

	path, err := saveSteamPortrait(encoded, 2026, 1920, 1, func(string) (string, error) {
		return target, nil
	})
	if err == nil {
		t.Fatalf("expected error for invalid extension, got nil (path=%q)", path)
	}
	if path != "" {
		t.Fatalf("expected empty path on invalid extension, got %q", path)
	}
	if _, statErr := os.Stat(target); !os.IsNotExist(statErr) {
		t.Fatalf("expected no file to be created at %q", target)
	}
}

func TestSaveSteamPortrait_ExistingFileUnchanged(t *testing.T) {
	_, encoded := encodeTestPNG(t, 1080, 1920)
	dir := t.TempDir()
	target := filepath.Join(dir, "existing.png")
	sentinel := []byte("keep-existing-content")
	if err := os.WriteFile(target, sentinel, 0o600); err != nil {
		t.Fatalf("failed to seed existing file: %v", err)
	}

	path, err := saveSteamPortrait(encoded, 2026, 1920, 1, func(string) (string, error) {
		return target, nil
	})
	if err == nil {
		t.Fatalf("expected error when file already exists, got nil (path=%q)", path)
	}
	if path != "" {
		t.Fatalf("expected empty path when file already exists, got %q", path)
	}

	got, readErr := os.ReadFile(target)
	if readErr != nil {
		t.Fatalf("existing file should remain intact: %v", readErr)
	}
	if !bytes.Equal(got, sentinel) {
		t.Fatalf("existing file content changed: got %q, want %q", got, sentinel)
	}
}
