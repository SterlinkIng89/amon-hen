package backend

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReadCustomThumbnailImage(t *testing.T) {
	app := &App{}
	dir := t.TempDir()

	// Minimal valid headers recognized by http.DetectContentType
	jpegBytes := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00, 0x01}
	pngBytes := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 0x00, 0x00, 0x00, 0x0D}
	webpBytes := []byte{'R', 'I', 'F', 'F', 0x24, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' '}

	t.Run("loads jpeg, png, and webp from paths with spaces", func(t *testing.T) {
		spacedDir := filepath.Join(dir, "My Downloads Folder")
		if err := os.MkdirAll(spacedDir, 0755); err != nil {
			t.Fatal(err)
		}

		cases := []struct {
			name     string
			bytes    []byte
			wantMime string
		}{
			{"photo.jpg", jpegBytes, "image/jpeg"},
			{"art work.png", pngBytes, "image/png"},
			{"banner.webp", webpBytes, "image/webp"},
		}

		for _, tc := range cases {
			p := filepath.Join(spacedDir, tc.name)
			if err := os.WriteFile(p, tc.bytes, 0644); err != nil {
				t.Fatal(err)
			}

			got, err := app.ReadCustomThumbnailImage(p)
			if err != nil {
				t.Fatalf("ReadCustomThumbnailImage(%q) unexpected error: %v", p, err)
			}

			wantPrefix := "data:" + tc.wantMime + ";base64,"
			if !strings.HasPrefix(got, wantPrefix) {
				t.Fatalf("ReadCustomThumbnailImage(%q) = %q, want prefix %q", p, got, wantPrefix)
			}

			encoded := strings.TrimPrefix(got, wantPrefix)
			decoded, decErr := base64.StdEncoding.DecodeString(encoded)
			if decErr != nil {
				t.Fatalf("failed to decode base64: %v", decErr)
			}
			if string(decoded) != string(tc.bytes) {
				t.Fatalf("decoded bytes mismatch for %q", p)
			}
		}
	})

	t.Run("detects webp content even when saved with jpg extension", func(t *testing.T) {
		p := filepath.Join(dir, "1534252510420.jpg")
		if err := os.WriteFile(p, webpBytes, 0644); err != nil {
			t.Fatal(err)
		}

		got, err := app.ReadCustomThumbnailImage(p)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !strings.HasPrefix(got, "data:image/webp;base64,") {
			t.Fatalf("expected data:image/webp;base64, prefix, got %q", got)
		}
	})

	t.Run("returns actionable error for missing, empty, directory, or invalid files", func(t *testing.T) {
		missing := filepath.Join(dir, "missing.jpg")
		if _, err := app.ReadCustomThumbnailImage(missing); err == nil {
			t.Fatal("expected error for missing file")
		}

		empty := filepath.Join(dir, "empty.jpg")
		if err := os.WriteFile(empty, nil, 0644); err != nil {
			t.Fatal(err)
		}
		if _, err := app.ReadCustomThumbnailImage(empty); err == nil {
			t.Fatal("expected error for empty file")
		}

		invalid := filepath.Join(dir, "not-an-image.jpg")
		if err := os.WriteFile(invalid, []byte("hello world plain text"), 0644); err != nil {
			t.Fatal(err)
		}
		if _, err := app.ReadCustomThumbnailImage(invalid); err == nil {
			t.Fatal("expected error for invalid image content")
		}

		if _, err := app.ReadCustomThumbnailImage(dir); err == nil {
			t.Fatal("expected error when path is a directory")
		}

		if _, err := app.ReadCustomThumbnailImage("   "); err == nil {
			t.Fatal("expected error when path is blank")
		}
	})
}
