package backend

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestInitConfig_MigratesArtworkLogoToDefaultDesign(t *testing.T) {
	base := t.TempDir()
	configDir := filepath.Join(base, appDirName())
	if err := os.MkdirAll(configDir, 0755); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(configDir, "config.json")

	hadesLogo := "/cache/game_artwork/hades_logo_123.png"
	celesteLogo := "/cache/game_artwork/celeste_logo_456.png"
	eldenLogo := "/cache/game_artwork/elden_logo_789.png"
	sekiroLogo := "/cache/game_artwork/sekiro_logo_111.png"

	diskCfg := Config{
		LegacyDevThumbnailImportDone: true,
		TagPlaylistConfigs: map[string]TagPlaylistConfig{
			// Legacy ThumbnailConfig without variants + saved artwork logo.
			"Hades": {
				VodPlaylistID: "PL_HADES",
				Artwork:       &GameArtworkConfig{LogoURL: hadesLogo},
				ThumbnailConfig: TagThumbnailConfig{
					Enabled:        true,
					SourceType:     "steam",
					SteamAssetType: "hero",
					FontFamily:     "Oswald",
				},
			},
			// No ThumbnailConfig and no variants, only saved artwork logo.
			"Celeste": {
				VodPlaylistID: "PL_CELESTE",
				Artwork:       &GameArtworkConfig{LogoURL: celesteLogo},
			},
			// Multiple existing variants: Default lacks logo, second lacks logo_source_type, third has custom logo.
			"Elden Ring": {
				VodPlaylistID:            "PL_ER",
				Artwork:                  &GameArtworkConfig{LogoURL: eldenLogo},
				ActiveThumbnailVariantID: "v-second",
				ThumbnailVariants: []ThumbnailVariant{
					{
						ID:     "default",
						Name:   "Default",
						Config: TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "Oswald"},
					},
					{
						ID:     "v-second",
						Name:   "Boss Rush",
						Config: TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "Anton"},
					},
					{
						ID:   "v-third",
						Name: "Custom Logo",
						Config: TagThumbnailConfig{
							Enabled:        true,
							SourceType:     "steam",
							LogoSourceType: "custom",
							LogoImagePath:  "/cache/game_artwork/custom_override.png",
						},
					},
				},
			},
			// Default already has LogoImagePath; must not be overwritten.
			"Sekiro": {
				VodPlaylistID:            "PL_SEKIRO",
				Artwork:                  &GameArtworkConfig{LogoURL: sekiroLogo},
				ActiveThumbnailVariantID: "default",
				ThumbnailVariants: []ThumbnailVariant{
					{
						ID:   "default",
						Name: "Default",
						Config: TagThumbnailConfig{
							Enabled:        true,
							SourceType:     "steam",
							LogoSourceType: "custom",
							LogoImagePath:  "/cache/game_artwork/sekiro_keep.png",
						},
					},
				},
			},
		},
	}

	raw, err := json.MarshalIndent(diskCfg, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(configPath, raw, 0644); err != nil {
		t.Fatal(err)
	}

	t.Setenv("APPDATA", base)
	t.Setenv("XDG_CONFIG_HOME", base)
	t.Setenv("HOME", base)

	app := &App{}
	app.initConfig()

	// Hades: legacy config migrated into Default with saved logo as custom.
	hades := app.config.TagPlaylistConfigs["Hades"]
	if len(hades.ThumbnailVariants) != 1 {
		t.Fatalf("expected 1 variant for Hades, got %d", len(hades.ThumbnailVariants))
	}
	hadesDefault := hades.ThumbnailVariants[0].Config
	if hadesDefault.LogoSourceType != "custom" || hadesDefault.LogoImagePath != hadesLogo {
		t.Fatalf("expected Hades Default logo custom/%q, got %q/%q", hadesLogo, hadesDefault.LogoSourceType, hadesDefault.LogoImagePath)
	}
	if !reflect.DeepEqual(hades.ThumbnailConfig, hadesDefault) {
		t.Fatalf("expected Hades ThumbnailConfig mirrored to Default, got %+v vs %+v", hades.ThumbnailConfig, hadesDefault)
	}

	// Celeste: saved logo alone creates Default design.
	celeste := app.config.TagPlaylistConfigs["Celeste"]
	if len(celeste.ThumbnailVariants) != 1 || celeste.ThumbnailVariants[0].Name != defaultThumbnailVariantName {
		t.Fatalf("expected Default variant created for Celeste, got %+v", celeste.ThumbnailVariants)
	}
	celesteDefault := celeste.ThumbnailVariants[0].Config
	if celesteDefault.LogoSourceType != "custom" || celesteDefault.LogoImagePath != celesteLogo {
		t.Fatalf("expected Celeste Default logo custom/%q, got %q/%q", celesteLogo, celesteDefault.LogoSourceType, celesteDefault.LogoImagePath)
	}
	if !reflect.DeepEqual(celeste.ThumbnailConfig, celesteDefault) {
		t.Fatalf("expected Celeste ThumbnailConfig mirrored to Default, got %+v", celeste)
	}

	// Elden Ring: Default gets artwork logo; second defaults to "steam"; third preserves custom logo; ThumbnailConfig mirrors active (second).
	er := app.config.TagPlaylistConfigs["Elden Ring"]
	if er.ThumbnailVariants[0].Config.LogoSourceType != "custom" || er.ThumbnailVariants[0].Config.LogoImagePath != eldenLogo {
		t.Fatalf("expected Elden Ring Default logo custom/%q, got %+v", eldenLogo, er.ThumbnailVariants[0].Config)
	}
	if er.ThumbnailVariants[1].Config.LogoSourceType != "steam" || er.ThumbnailVariants[1].Config.LogoImagePath != "" {
		t.Fatalf("expected Elden Ring second design logo steam/'', got %+v", er.ThumbnailVariants[1].Config)
	}
	if er.ThumbnailVariants[2].Config.LogoSourceType != "custom" || er.ThumbnailVariants[2].Config.LogoImagePath != "/cache/game_artwork/custom_override.png" {
		t.Fatalf("expected Elden Ring third design custom logo preserved, got %+v", er.ThumbnailVariants[2].Config)
	}
	if !reflect.DeepEqual(er.ThumbnailConfig, er.ThumbnailVariants[1].Config) {
		t.Fatalf("expected Elden Ring ThumbnailConfig mirrored to active second design, got %+v", er.ThumbnailConfig)
	}

	// Sekiro: existing LogoImagePath on Default is preserved.
	sekiro := app.config.TagPlaylistConfigs["Sekiro"]
	if sekiro.ThumbnailVariants[0].Config.LogoImagePath != "/cache/game_artwork/sekiro_keep.png" {
		t.Fatalf("expected Sekiro Default logo preserved, got %+v", sekiro.ThumbnailVariants[0].Config)
	}

	// Migration is idempotent.
	if changed := app.migrateThumbnailVariants(); changed {
		t.Fatal("expected second migrateThumbnailVariants pass to be a no-op")
	}
}

func TestTagThumbnailConfig_LogoJSONSerialization(t *testing.T) {
	cfg := TagThumbnailConfig{
		Enabled:        true,
		SourceType:     "steam",
		LogoSourceType: "custom",
		LogoImagePath:  "/cache/game_artwork/hades_logo.png",
	}

	raw, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded["logo_source_type"] != "custom" {
		t.Fatalf("expected json key logo_source_type='custom', got %#v", decoded["logo_source_type"])
	}
	if decoded["logo_image_path"] != "/cache/game_artwork/hades_logo.png" {
		t.Fatalf("expected json key logo_image_path='/cache/game_artwork/hades_logo.png', got %#v", decoded["logo_image_path"])
	}

	var roundTrip TagThumbnailConfig
	if err := json.Unmarshal(raw, &roundTrip); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(roundTrip, cfg) {
		t.Fatalf("expected round-trip config %+v, got %+v", cfg, roundTrip)
	}
}

func TestThumbnailVariant_LogoCreateDuplicateAndMirror(t *testing.T) {
	app := newTestVariantApp(t)

	// Save artwork logo first so creating a new variant preserves it in Default.
	app.config.TagPlaylistConfigs["Hades"] = TagPlaylistConfig{
		VodPlaylistID: "PL_HADES",
		Artwork:       &GameArtworkConfig{LogoURL: "/cache/game_artwork/hades_artwork_logo.png"},
	}

	// Create a new design with explicit steam logo source.
	createdCfg := TagThumbnailConfig{
		Enabled:        true,
		SourceType:     "steam",
		LogoSourceType: "steam",
		FontFamily:     "Anton",
	}
	created, err := app.SaveTagThumbnailVariant("Hades", "", createdCfg)
	if err != nil {
		t.Fatalf("SaveTagThumbnailVariant failed: %v", err)
	}

	disk := loadDiskConfig(t, app.configPath)
	hades := disk.TagPlaylistConfigs["Hades"]
	if len(hades.ThumbnailVariants) != 2 {
		t.Fatalf("expected migrated Default + created variant, got %+v", hades.ThumbnailVariants)
	}
	if hades.ThumbnailVariants[0].Config.LogoSourceType != "custom" ||
		hades.ThumbnailVariants[0].Config.LogoImagePath != "/cache/game_artwork/hades_artwork_logo.png" {
		t.Fatalf("expected Default variant to retain migrated artwork logo, got %+v", hades.ThumbnailVariants[0].Config)
	}
	if !reflect.DeepEqual(hades.ThumbnailConfig, created.Config) {
		t.Fatalf("expected ThumbnailConfig mirrored to created variant, got %+v", hades.ThumbnailConfig)
	}

	// Update created design to custom logo and verify mirror updates.
	customLogoCfg := createdCfg
	customLogoCfg.LogoSourceType = "custom"
	customLogoCfg.LogoImagePath = "/cache/game_artwork/hades_boss_logo.png"
	updated, err := app.SaveTagThumbnailVariant("Hades", created.ID, customLogoCfg)
	if err != nil {
		t.Fatalf("SaveTagThumbnailVariant update failed: %v", err)
	}
	if app.config.TagPlaylistConfigs["Hades"].ThumbnailConfig.LogoSourceType != "custom" ||
		app.config.TagPlaylistConfigs["Hades"].ThumbnailConfig.LogoImagePath != "/cache/game_artwork/hades_boss_logo.png" {
		t.Fatalf("expected active ThumbnailConfig mirrored with updated logo, got %+v", app.config.TagPlaylistConfigs["Hades"].ThumbnailConfig)
	}

	// Duplicate carries logo fields independently.
	dup, err := app.DuplicateTagThumbnailVariant("Hades", updated.ID)
	if err != nil {
		t.Fatalf("DuplicateTagThumbnailVariant failed: %v", err)
	}
	if dup.Config.LogoSourceType != "custom" || dup.Config.LogoImagePath != "/cache/game_artwork/hades_boss_logo.png" {
		t.Fatalf("expected duplicate to copy logo fields, got %+v", dup.Config)
	}

	// Editing duplicate does not affect original or active ThumbnailConfig.
	dupUpdated := dup.Config
	dupUpdated.LogoSourceType = "steam"
	dupUpdated.LogoImagePath = ""
	if _, err := app.SaveTagThumbnailVariant("Hades", dup.ID, dupUpdated); err != nil {
		t.Fatalf("SaveTagThumbnailVariant duplicate update failed: %v", err)
	}
	hades = loadDiskConfig(t, app.configPath).TagPlaylistConfigs["Hades"]
	if hades.ThumbnailConfig.LogoImagePath != "/cache/game_artwork/hades_boss_logo.png" {
		t.Fatalf("expected active ThumbnailConfig unchanged after inactive duplicate edit, got %+v", hades.ThumbnailConfig)
	}

	// Switching active variant mirrors the new active design's logo fields.
	if _, err := app.SetActiveTagThumbnailVariant("Hades", dup.ID); err != nil {
		t.Fatalf("SetActiveTagThumbnailVariant failed: %v", err)
	}
	hades = loadDiskConfig(t, app.configPath).TagPlaylistConfigs["Hades"]
	if hades.ThumbnailConfig.LogoSourceType != "steam" || hades.ThumbnailConfig.LogoImagePath != "" {
		t.Fatalf("expected active ThumbnailConfig mirrored to switched duplicate, got %+v", hades.ThumbnailConfig)
	}
	if !reflect.DeepEqual(hades.ThumbnailConfig, dupUpdated) {
		t.Fatalf("expected ThumbnailConfig equal to active design %+v, got %+v", dupUpdated, hades.ThumbnailConfig)
	}

	// SetTagThumbnailConfig updates active design logo fields and mirrors ThumbnailConfig.
	writeCfg := dupUpdated
	writeCfg.LogoSourceType = "custom"
	writeCfg.LogoImagePath = "/cache/game_artwork/hades_direct_write.png"
	if err := app.SetTagThumbnailConfig("Hades", writeCfg); err != nil {
		t.Fatalf("SetTagThumbnailConfig failed: %v", err)
	}
	hades = loadDiskConfig(t, app.configPath).TagPlaylistConfigs["Hades"]
	if !reflect.DeepEqual(hades.ThumbnailConfig, writeCfg) {
		t.Fatalf("expected ThumbnailConfig equal to SetTagThumbnailConfig input, got %+v", hades.ThumbnailConfig)
	}
	idx := findThumbnailVariantIndex(hades.ThumbnailVariants, hades.ActiveThumbnailVariantID)
	if !reflect.DeepEqual(hades.ThumbnailVariants[idx].Config, writeCfg) {
		t.Fatalf("expected active design updated with SetTagThumbnailConfig logo fields, got %+v", hades.ThumbnailVariants[idx].Config)
	}
}

func TestGetTagPlaylistConfig_MergesAliasLogoFields(t *testing.T) {
	aliasVariant := ThumbnailVariant{
		ID:   "var-alias-logo",
		Name: "Default",
		Config: TagThumbnailConfig{
			Enabled:        true,
			SourceType:     "steam",
			LogoSourceType: "custom",
			LogoImagePath:  "/cache/game_artwork/dave_logo.png",
		},
	}
	secondVariant := ThumbnailVariant{
		ID:   "var-alias-steam",
		Name: "Variant 2",
		Config: TagThumbnailConfig{
			Enabled:        true,
			SourceType:     "steam",
			LogoSourceType: "steam",
		},
	}

	app := &App{
		config: Config{
			TagPlaylistConfigs: map[string]TagPlaylistConfig{
				"DAVE THE DIVER": {
					VodPlaylistID: "PL_DAVE",
				},
				"Dave the Diver": {
					ThumbnailConfig:          aliasVariant.Config,
					ThumbnailVariants:        []ThumbnailVariant{aliasVariant, secondVariant},
					ActiveThumbnailVariantID: aliasVariant.ID,
				},
			},
		},
	}

	got := app.GetTagPlaylistConfig("DAVE THE DIVER")
	if got.ThumbnailConfig.LogoSourceType != "custom" || got.ThumbnailConfig.LogoImagePath != "/cache/game_artwork/dave_logo.png" {
		t.Fatalf("expected recovered ThumbnailConfig logo fields preserved, got %+v", got.ThumbnailConfig)
	}
	if len(got.ThumbnailVariants) != 2 {
		t.Fatalf("expected 2 merged variants, got %+v", got.ThumbnailVariants)
	}
	if got.ThumbnailVariants[0].Config.LogoImagePath != "/cache/game_artwork/dave_logo.png" {
		t.Fatalf("expected first merged variant logo path preserved, got %+v", got.ThumbnailVariants[0].Config)
	}
	if got.ThumbnailVariants[1].Config.LogoSourceType != "steam" {
		t.Fatalf("expected second merged variant logo source preserved, got %+v", got.ThumbnailVariants[1].Config)
	}
}
