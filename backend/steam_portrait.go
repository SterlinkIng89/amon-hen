package backend

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image/png"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const (
	steamPortraitWidth        = 1080
	steamPortraitStoryHeight  = 1920
	steamPortraitPostHeight   = 1350
	maxSteamPortraitBase64Len = 16 << 20
)

// SaveSteamPortrait validates a base64-encoded PNG portrait and saves it to a
// user-selected destination via the native save dialog.
func (a *App) SaveSteamPortrait(pngBase64 string, year, height, page int) (string, error) {
	return saveSteamPortrait(pngBase64, year, height, page, func(defaultFilename string) (string, error) {
		return runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
			Title:           "Save Steam Portrait",
			DefaultFilename: defaultFilename,
			Filters: []runtime.FileFilter{
				{
					DisplayName: "PNG Images (*.png)",
					Pattern:     "*.png",
				},
			},
		})
	})
}

func saveSteamPortrait(pngBase64 string, year, height, page int, choose func(string) (string, error)) (string, error) {
	if year != 0 && (year < 1000 || year > 9999) {
		return "", fmt.Errorf("invalid portrait year: %d", year)
	}
	if page < 1 {
		return "", fmt.Errorf("invalid portrait page: %d", page)
	}
	if height != steamPortraitStoryHeight && height != steamPortraitPostHeight {
		return "", fmt.Errorf("invalid portrait height: %d", height)
	}
	if pngBase64 == "" {
		return "", fmt.Errorf("portrait PNG data is empty")
	}
	if len(pngBase64) > maxSteamPortraitBase64Len {
		return "", fmt.Errorf("portrait PNG data exceeds maximum allowed size")
	}
	if strings.ContainsAny(pngBase64, "\r\n") {
		return "", fmt.Errorf("invalid portrait base64 data: unexpected newline")
	}

	raw, err := base64.StdEncoding.Strict().DecodeString(pngBase64)
	if err != nil {
		return "", fmt.Errorf("invalid portrait base64 data: %w", err)
	}

	cfg, err := png.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return "", fmt.Errorf("invalid portrait PNG header: %w", err)
	}
	if cfg.Width != steamPortraitWidth || cfg.Height != height {
		return "", fmt.Errorf("unexpected portrait dimensions %dx%d, want %dx%d", cfg.Width, cfg.Height, steamPortraitWidth, height)
	}
	if _, err := png.Decode(bytes.NewReader(raw)); err != nil {
		return "", fmt.Errorf("invalid portrait PNG image: %w", err)
	}

	defaultName := formatSteamPortraitFilename(year, height, page)
	selected, err := choose(defaultName)
	if err != nil {
		return "", err
	}
	if selected == "" {
		return "", nil
	}

	destPath, err := normalizeSteamPortraitPath(selected)
	if err != nil {
		return "", err
	}

	file, err := os.OpenFile(destPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return "", fmt.Errorf("failed to create portrait file: %w", err)
	}

	if _, err := file.Write(raw); err != nil {
		_ = file.Close()
		_ = os.Remove(destPath)
		return "", fmt.Errorf("failed to write portrait file: %w", err)
	}
	if err := file.Close(); err != nil {
		_ = os.Remove(destPath)
		return "", fmt.Errorf("failed to finalize portrait file: %w", err)
	}

	return destPath, nil
}

func formatSteamPortraitFilename(year, height, page int) string {
	scope := "global"
	if year != 0 {
		scope = fmt.Sprintf("%04d", year)
	}
	format := "post"
	if height == steamPortraitStoryHeight {
		format = "story"
	}
	return fmt.Sprintf("steam-%s-%s-%02d.png", scope, format, page)
}

func normalizeSteamPortraitPath(selected string) (string, error) {
	ext := filepath.Ext(selected)
	if ext == "" {
		return selected + ".png", nil
	}
	if !strings.EqualFold(ext, ".png") {
		return "", fmt.Errorf("portrait destination must have a .png extension")
	}
	return selected, nil
}
