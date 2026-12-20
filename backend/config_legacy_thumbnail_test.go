package backend

import (
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestImportLegacyDevThumbnailSettings(t *testing.T) {
	jpegBytes := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00, 0x01}

	t.Run("imports missing templates and links once while canonical wins conflicts", func(t *testing.T) {
		base := t.TempDir()
		canonicalDir := filepath.Join(base, "AmonHen")
		legacyDir := filepath.Join(base, "AmonHen-Dev")
		if err := os.MkdirAll(canonicalDir, 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(legacyDir, 0755); err != nil {
			t.Fatal(err)
		}

		canonicalPath := filepath.Join(canonicalDir, "config.json")
		legacyPath := filepath.Join(legacyDir, "config.json")

		localArt := filepath.Join(base, "legacy_bg.jpg")
		if err := os.WriteFile(localArt, jpegBytes, 0644); err != nil {
			t.Fatal(err)
		}
		missingArt := filepath.Join(base, "deleted_bg.jpg")

		canonicalCfg := Config{
			TagPlaylists: map[string]string{
				"Hades": "PL_CANON_HADES_VOD",
			},
			TagPlaylistConfigs: map[string]TagPlaylistConfig{
				"Hades": {
					VodPlaylistID: "PL_CANON_HADES_VOD",
					ThumbnailConfig: TagThumbnailConfig{
						Enabled:    true,
						SourceType: "steam",
						FontFamily: "CanonicalFont",
					},
				},
				"Celeste": {
					VodPlaylistID: "PL_ALREADY_USED",
				},
			},
		}
		canonBytes, _ := json.MarshalIndent(canonicalCfg, "", "  ")
		if err := os.WriteFile(canonicalPath, canonBytes, 0644); err != nil {
			t.Fatal(err)
		}

		legacyCfg := Config{
			TagPlaylists: map[string]string{
				"LegacyOnly": "PL_LEGACY_ONLY_VOD",
				"Hades":      "PL_LEGACY_HADES_VOD",
				"TakenTag":   "PL_ALREADY_USED",
			},
			TagPlaylistConfigs: map[string]TagPlaylistConfig{
				"hades": {
					VodPlaylistID:  "PL_LEGACY_HADES_VOD",
					ClipPlaylistID: "PL_LEGACY_HADES_CLIP",
					ThumbnailConfig: TagThumbnailConfig{
						Enabled:    true,
						SourceType: "steam",
						FontFamily: "LegacyFont",
					},
				},
				"Dave the Diver": {
					VodPlaylistID:  "PL_DAVE_VOD",
					ClipPlaylistID: "PL_DAVE_CLIP",
					ThumbnailConfig: TagThumbnailConfig{
						Enabled:         true,
						SourceType:      "custom",
						CustomImagePath: localArt,
						FontFamily:      "Oswald",
					},
				},
				"MissingArtGame": {
					ThumbnailConfig: TagThumbnailConfig{
						Enabled:         true,
						SourceType:      "custom",
						CustomImagePath: missingArt,
						FontFamily:      "Roboto",
					},
				},
			},
		}
		legacyBytes, _ := json.MarshalIndent(legacyCfg, "", "  ")
		if err := os.WriteFile(legacyPath, legacyBytes, 0644); err != nil {
			t.Fatal(err)
		}

		app := &App{
			configPath: canonicalPath,
			config:     canonicalCfg,
		}
		app.config.TagPlaylistConfigs = maps.Clone(canonicalCfg.TagPlaylistConfigs)
		app.config.TagPlaylists = maps.Clone(canonicalCfg.TagPlaylists)

		if err := app.importLegacyDevThumbnailSettings(canonicalPath, legacyPath); err != nil {
			t.Fatalf("importLegacyDevThumbnailSettings failed: %v", err)
		}

		if !app.config.LegacyDevThumbnailImportDone {
			t.Fatal("expected LegacyDevThumbnailImportDone == true")
		}

		// Canonical template and VOD win; missing Clip is filled in
		hades := app.config.TagPlaylistConfigs["Hades"]
		if hades.ThumbnailConfig.FontFamily != "CanonicalFont" {
			t.Fatalf("expected canonical template to win, got %+v", hades.ThumbnailConfig)
		}
		if hades.VodPlaylistID != "PL_CANON_HADES_VOD" {
			t.Fatalf("expected canonical VOD to win, got %q", hades.VodPlaylistID)
		}
		if hades.ClipPlaylistID != "PL_LEGACY_HADES_CLIP" {
			t.Fatalf("expected missing clip link imported, got %q", hades.ClipPlaylistID)
		}
		if app.config.TagPlaylists["Hades"] != "PL_CANON_HADES_VOD" {
			t.Fatalf("expected canonical TagPlaylists['Hades'] preserved, got %q", app.config.TagPlaylists["Hades"])
		}

		// Local custom artwork was adopted into managed thumbnail-artwork directory
		dave := app.config.TagPlaylistConfigs["Dave the Diver"]
		if dave.VodPlaylistID != "PL_DAVE_VOD" || dave.ClipPlaylistID != "PL_DAVE_CLIP" {
			t.Fatalf("expected Dave links imported, got %+v", dave)
		}
		if app.config.TagPlaylists["Dave the Diver"] != "PL_DAVE_VOD" {
			t.Fatalf("expected TagPlaylists['Dave the Diver'] synced for imported VOD, got %q", app.config.TagPlaylists["Dave the Diver"])
		}
		if !strings.Contains(dave.ThumbnailConfig.CustomImagePath, "thumbnail-artwork") {
			t.Fatalf("expected adopted artwork path in thumbnail-artwork, got %q", dave.ThumbnailConfig.CustomImagePath)
		}

		// Missing legacy artwork keeps template and original reference
		missing := app.config.TagPlaylistConfigs["MissingArtGame"]
		if missing.ThumbnailConfig.CustomImagePath != missingArt || missing.ThumbnailConfig.FontFamily != "Roboto" {
			t.Fatalf("expected missing artwork template retained with original path, got %+v", missing.ThumbnailConfig)
		}

		// Legacy-only VOD imported; already-used playlist ID skipped
		if app.config.TagPlaylistConfigs["LegacyOnly"].VodPlaylistID != "PL_LEGACY_ONLY_VOD" {
			t.Fatalf("expected LegacyOnly VOD imported, got %+v", app.config.TagPlaylistConfigs["LegacyOnly"])
		}
		if app.config.TagPlaylistConfigs["TakenTag"].VodPlaylistID != "" {
			t.Fatalf("expected already-used playlist ID skipped for TakenTag, got %+v", app.config.TagPlaylistConfigs["TakenTag"])
		}

		// Legacy file untouched
		afterLegacy, _ := os.ReadFile(legacyPath)
		if string(afterLegacy) != string(legacyBytes) {
			t.Fatal("expected legacy config file to remain read-only/unchanged")
		}

		// Removing a link and re-running import does NOT bring it back (one-time migration)
		delete(app.config.TagPlaylistConfigs, "LegacyOnly")
		delete(app.config.TagPlaylists, "LegacyOnly")
		if err := app.importLegacyDevThumbnailSettings(canonicalPath, legacyPath); err != nil {
			t.Fatalf("second import failed: %v", err)
		}
		if _, exists := app.config.TagPlaylistConfigs["LegacyOnly"]; exists {
			t.Fatal("expected migration not to run a second time after completion")
		}
	})

	t.Run("missing legacy config is a no-op", func(t *testing.T) {
		base := t.TempDir()
		canonicalPath := filepath.Join(base, "AmonHen", "config.json")
		legacyPath := filepath.Join(base, "AmonHen-Dev", "config.json")
		app := &App{configPath: canonicalPath}
		if err := app.importLegacyDevThumbnailSettings(canonicalPath, legacyPath); err != nil {
			t.Fatalf("expected no-op error nil, got %v", err)
		}
		if app.config.LegacyDevThumbnailImportDone {
			t.Fatal("expected done flag to remain false when no legacy config exists")
		}
	})

	t.Run("malformed canonical or legacy json leaves disk unchanged", func(t *testing.T) {
		base := t.TempDir()
		canonicalDir := filepath.Join(base, "AmonHen")
		legacyDir := filepath.Join(base, "AmonHen-Dev")
		_ = os.MkdirAll(canonicalDir, 0755)
		_ = os.MkdirAll(legacyDir, 0755)

		canonicalPath := filepath.Join(canonicalDir, "config.json")
		legacyPath := filepath.Join(legacyDir, "config.json")

		badJSON := []byte("{not valid json")
		validJSON := []byte(`{"tag_playlist_configs":{"Game":{"vod_playlist_id":"PL1"}}}`)

		// Malformed legacy
		_ = os.WriteFile(canonicalPath, validJSON, 0644)
		_ = os.WriteFile(legacyPath, badJSON, 0644)
		app := &App{configPath: canonicalPath}
		if err := app.importLegacyDevThumbnailSettings(canonicalPath, legacyPath); err == nil {
			t.Fatal("expected error for malformed legacy config")
		}
		gotCanon, _ := os.ReadFile(canonicalPath)
		if string(gotCanon) != string(validJSON) {
			t.Fatal("expected canonical config untouched on malformed legacy JSON")
		}

		// Malformed canonical
		_ = os.WriteFile(canonicalPath, badJSON, 0644)
		_ = os.WriteFile(legacyPath, validJSON, 0644)
		if err := app.importLegacyDevThumbnailSettings(canonicalPath, legacyPath); err == nil {
			t.Fatal("expected error for malformed canonical config")
		}
		gotCanon, _ = os.ReadFile(canonicalPath)
		if string(gotCanon) != string(badJSON) {
			t.Fatal("expected malformed canonical config left untouched")
		}
	})
}

func TestTagThumbnailConfig_RecoversAliasTemplate(t *testing.T) {
	app := &App{
		config: Config{
			TagPlaylistConfigs: map[string]TagPlaylistConfig{
				"DAVE THE DIVER": {
					VodPlaylistID:  "PL_EXACT_VOD",
					ClipPlaylistID: "PL_EXACT_CLIP",
					Artwork:        &GameArtworkConfig{HeroURL: "https://example.com/exact-hero.jpg"},
				},
				"dave the diver": {
					VodPlaylistID: "PL_LOWER_VOD",
					ThumbnailConfig: TagThumbnailConfig{
						Enabled:        true,
						SourceType:     "steam",
						SteamAssetType: "header",
						FontFamily:     "LowerFont",
					},
				},
				"Dave the Diver": {
					VodPlaylistID: "PL_TITLE_VOD",
					ThumbnailConfig: TagThumbnailConfig{
						Enabled:        true,
						SourceType:     "steam",
						SteamAssetType: "hero",
						FontFamily:     "TitleFont",
					},
				},
			},
		},
	}

	got := app.GetTagPlaylistConfig("  DAVE THE DIVER  ")
	if got.VodPlaylistID != "PL_EXACT_VOD" || got.ClipPlaylistID != "PL_EXACT_CLIP" {
		t.Fatalf("expected primary row playlist IDs preserved, got %+v", got)
	}
	if got.Artwork == nil || got.Artwork.HeroURL != "https://example.com/exact-hero.jpg" {
		t.Fatalf("expected primary row artwork preserved, got %+v", got.Artwork)
	}
	if got.ThumbnailConfig.FontFamily != "TitleFont" || got.ThumbnailConfig.SteamAssetType != "hero" {
		t.Fatalf("expected lexicographically first alias template 'TitleFont', got %+v", got.ThumbnailConfig)
	}

	exact := app.GetTagPlaylistConfig("dave the diver")
	if exact.ThumbnailConfig.FontFamily != "LowerFont" {
		t.Fatalf("expected exact saved template 'LowerFont' to win, got %+v", exact.ThumbnailConfig)
	}
}
