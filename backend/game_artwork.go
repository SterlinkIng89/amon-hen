package backend

import (
	"bytes"
	"fmt"
	"io"
	"mime"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

var sgdbDownloadMaxBytes int64 = 15 * 1024 * 1024

// validateGameArtworkURL ensures non-empty artwork URLs use http(s):// or /cache/.
func validateGameArtworkURL(rawURL string) error {
	if rawURL == "" {
		return nil
	}
	lower := strings.ToLower(rawURL)
	if strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") || strings.HasPrefix(rawURL, "/cache/") {
		return nil
	}
	return fmt.Errorf("invalid artwork URL scheme: must start with http://, https://, or /cache/")
}

// findCanonicalTagKeyLocked returns the existing key in TagPlaylistConfigs matching cleanTag
// (exact first, then case-insensitive), or cleanTag if none exists. Caller must hold configMu.
func (a *App) findCanonicalTagKeyLocked(cleanTag string) string {
	if a.config.TagPlaylistConfigs == nil {
		return cleanTag
	}
	if _, ok := a.config.TagPlaylistConfigs[cleanTag]; ok {
		return cleanTag
	}
	for k := range a.config.TagPlaylistConfigs {
		if strings.EqualFold(strings.TrimSpace(k), cleanTag) {
			return k
		}
	}
	return cleanTag
}

// sanitizeArtworkTag converts a game tag into a safe filename prefix.
func sanitizeArtworkTag(tag string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(tag) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_' {
			b.WriteRune(unicode.ToLower(r))
		} else {
			b.WriteRune('_')
		}
	}
	s := strings.Trim(b.String(), "_")
	if s == "" {
		return "game"
	}
	return s
}

// validateArtworkSlot ensures the artwork slot is one of "poster", "hero", "logo", or "grid".
func validateArtworkSlot(slot string) error {
	switch slot {
	case "poster", "hero", "logo", "grid":
		return nil
	default:
		return fmt.Errorf("invalid artwork slot %q: must be \"poster\", \"hero\", \"logo\", or \"grid\"", slot)
	}
}

func setArtworkSlotURL(artwork *GameArtworkConfig, slot string, cacheURL string) {
	switch slot {
	case "poster":
		artwork.PosterURL = cacheURL
	case "hero":
		artwork.HeroURL = cacheURL
	case "logo":
		artwork.LogoURL = cacheURL
	case "grid":
		artwork.GridURL = cacheURL
	}
}

func sgdbKindToSlot(kind SGDBAssetKind) (string, error) {
	switch kind {
	case SGDBAssetKindHeroes:
		return "hero", nil
	case SGDBAssetKindLogos:
		return "logo", nil
	case SGDBAssetKindGrids:
		return "grid", nil
	default:
		return "", fmt.Errorf("invalid SteamGridDB asset kind: %q", kind)
	}
}

func artworkExtFromMediaType(mediaType string, rawURL string) string {
	switch mediaType {
	case "image/png":
		return ".png"
	case "image/jpeg", "image/jpg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "image/svg+xml":
		return ".svg"
	}
	if exts, err := mime.ExtensionsByType(mediaType); err == nil && len(exts) > 0 {
		return strings.ToLower(exts[0])
	}
	if parsed, err := url.Parse(rawURL); err == nil {
		if ext := strings.ToLower(filepath.Ext(parsed.Path)); ext != "" {
			return ext
		}
	}
	return ".img"
}

// updateTagArtwork mutates the Artwork entry for cleanTag under configMu and persists config.json.
func (a *App) updateTagArtwork(cleanTag string, mutate func(current *GameArtworkConfig) *GameArtworkConfig) error {
	a.configMu.Lock()
	if a.config.TagPlaylistConfigs == nil {
		a.config.TagPlaylistConfigs = make(map[string]TagPlaylistConfig)
	}
	canonicalKey := a.findCanonicalTagKeyLocked(cleanTag)
	existing := a.config.TagPlaylistConfigs[canonicalKey]
	existing.Artwork = mutate(existing.Artwork)
	a.config.TagPlaylistConfigs[canonicalKey] = existing
	a.configMu.Unlock()

	return a.saveConfig()
}

// SetTagGameArtwork sets or clears custom poster and hero artwork URLs for a game tag.
func (a *App) SetTagGameArtwork(tag string, posterURL string, heroURL string) error {
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return fmt.Errorf("tag cannot be empty")
	}

	cleanPoster := strings.TrimSpace(posterURL)
	cleanHero := strings.TrimSpace(heroURL)

	if err := validateGameArtworkURL(cleanPoster); err != nil {
		return fmt.Errorf("poster URL: %w", err)
	}
	if err := validateGameArtworkURL(cleanHero); err != nil {
		return fmt.Errorf("hero URL: %w", err)
	}

	return a.updateTagArtwork(cleanTag, func(current *GameArtworkConfig) *GameArtworkConfig {
		var artwork GameArtworkConfig
		if current != nil {
			artwork = *current
		}
		artwork.PosterURL = cleanPoster
		artwork.HeroURL = cleanHero
		if artwork.PosterURL == "" && artwork.HeroURL == "" && artwork.LogoURL == "" && artwork.GridURL == "" {
			return nil
		}
		return &artwork
	})
}

// UploadTagGameArtworkFile opens a native file dialog for poster or hero artwork,
// copies the selected image into the local cache, and persists its /cache/ URL.
func (a *App) UploadTagGameArtworkFile(tag string, slot string) (string, error) {
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return "", fmt.Errorf("tag cannot be empty")
	}
	if err := validateArtworkSlot(slot); err != nil {
		return "", err
	}
	if a.ctx == nil {
		return "", nil
	}

	title := "Select Game Poster Image"
	if slot == "hero" {
		title = "Select Game Hero Banner Image"
	}

	srcPath, err := wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title: title,
		Filters: []wruntime.FileFilter{
			{
				DisplayName: "Image Files (*.jpg, *.jpeg, *.png, *.webp)",
				Pattern:     "*.jpg;*.jpeg;*.png;*.webp",
			},
		},
	})
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(srcPath) == "" {
		return "", nil
	}

	return a.saveGameArtworkFile(cleanTag, slot, srcPath)
}

func (a *App) validateArtworkSave(tag string, slot string) (string, error) {
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return "", fmt.Errorf("tag cannot be empty")
	}
	if err := validateArtworkSlot(slot); err != nil {
		return "", err
	}
	if a.cacheDir == "" {
		return "", fmt.Errorf("cache directory is not configured")
	}
	return cleanTag, nil
}

// saveGameArtworkFile copies srcPath into <cacheDir>/game_artwork/ and updates the
// corresponding slot in TagPlaylistConfigs[tag].Artwork.
func (a *App) saveGameArtworkFile(tag string, slot string, srcPath string) (string, error) {
	cleanTag, err := a.validateArtworkSave(tag, slot)
	if err != nil {
		return "", err
	}

	src, err := os.Open(srcPath)
	if err != nil {
		return "", fmt.Errorf("failed to open source artwork file: %w", err)
	}
	defer src.Close()

	return a.saveGameArtworkReader(cleanTag, slot, filepath.Ext(srcPath), src)
}

// saveGameArtworkReader writes src into <cacheDir>/game_artwork/<tag>_<slot>_<nanos><ext>
// and updates the corresponding slot in TagPlaylistConfigs[tag].Artwork.
// Callers must validate tag, slot, and cacheDir first via validateArtworkSave.
func (a *App) saveGameArtworkReader(cleanTag string, slot string, ext string, src io.Reader) (string, error) {
	artworkDir := filepath.Join(a.cacheDir, "game_artwork")
	if err := os.MkdirAll(artworkDir, 0755); err != nil {
		return "", fmt.Errorf("failed to create game artwork directory: %w", err)
	}

	cleanExt := strings.ToLower(strings.TrimSpace(ext))
	if cleanExt != "" && !strings.HasPrefix(cleanExt, ".") {
		cleanExt = "." + cleanExt
	}
	filename := fmt.Sprintf("%s_%s_%d%s", sanitizeArtworkTag(cleanTag), slot, time.Now().UnixNano(), cleanExt)
	destPath := filepath.Join(artworkDir, filename)

	dst, err := os.Create(destPath)
	if err != nil {
		return "", fmt.Errorf("failed to create cached artwork file: %w", err)
	}

	if _, copyErr := io.Copy(dst, src); copyErr != nil {
		dst.Close()
		_ = os.Remove(destPath)
		return "", fmt.Errorf("failed to copy artwork file: %w", copyErr)
	}
	if closeErr := dst.Close(); closeErr != nil {
		_ = os.Remove(destPath)
		return "", fmt.Errorf("failed to finalize artwork file: %w", closeErr)
	}

	cacheURL := "/cache/game_artwork/" + filename
	err = a.updateTagArtwork(cleanTag, func(current *GameArtworkConfig) *GameArtworkConfig {
		var artwork GameArtworkConfig
		if current != nil {
			artwork = *current
		}
		setArtworkSlotURL(&artwork, slot, cacheURL)
		return &artwork
	})
	if err != nil {
		return "", err
	}

	return cacheURL, nil
}

// SaveSteamGridDBAssetForTag downloads a SteamGridDB asset into the local cache
// and stores its /cache/ URL on the tag's artwork configuration.
func (a *App) SaveSteamGridDBAssetForTag(tag string, kind SGDBAssetKind, assetURL string) (string, error) {
	slot, err := sgdbKindToSlot(kind)
	if err != nil {
		return "", err
	}
	cleanTag, err := a.validateArtworkSave(tag, slot)
	if err != nil {
		return "", err
	}

	data, mediaType, err := fetchSGDBImageBytes(assetURL, "SteamGridDB asset", sgdbDownloadMaxBytes)
	if err != nil {
		return "", err
	}

	ext := artworkExtFromMediaType(mediaType, strings.TrimSpace(assetURL))
	return a.saveGameArtworkReader(cleanTag, slot, ext, bytes.NewReader(data))
}

// GetTagGameArtwork returns the custom artwork configuration for a game tag.
func (a *App) GetTagGameArtwork(tag string) (GameArtworkConfig, error) {
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return GameArtworkConfig{}, nil
	}

	a.configMu.RLock()
	defer a.configMu.RUnlock()

	canonicalKey := a.findCanonicalTagKeyLocked(cleanTag)
	if cfg, ok := a.config.TagPlaylistConfigs[canonicalKey]; ok && cfg.Artwork != nil {
		return *cfg.Artwork, nil
	}
	return GameArtworkConfig{}, nil
}
