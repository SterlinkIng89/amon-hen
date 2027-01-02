package backend

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestInitConfig_MigratesThumbnailVariants(t *testing.T) {
	base := t.TempDir()
	configDir := filepath.Join(base, appDirName())
	if err := os.MkdirAll(configDir, 0755); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(configDir, "config.json")

	customCfg := TagThumbnailConfig{
		Enabled:         true,
		SourceType:      "steam",
		SteamAssetType:  "hero",
		EpisodePosition: "bottom-right",
		EpisodeFormat:   "hash",
		FontFamily:      "Oswald",
	}
	altCfg := TagThumbnailConfig{
		Enabled:        true,
		SourceType:     "steam",
		SteamAssetType: "header",
		FontFamily:     "Roboto",
	}
	diskCfg := Config{
		LegacyDevThumbnailImportDone: true,
		TagPlaylistConfigs: map[string]TagPlaylistConfig{
			"Hades": {
				VodPlaylistID:   "PL_HADES",
				ThumbnailConfig: customCfg,
			},
			"Celeste": {
				VodPlaylistID: "PL_CELESTE",
			},
			"Hollow Knight": {
				VodPlaylistID: "PL_HK",
				ThumbnailConfig: TagThumbnailConfig{
					FontFamily: "StaleFont",
				},
				ActiveThumbnailVariantID: "missing-id",
				ThumbnailVariants: []ThumbnailVariant{
					{ID: "v-alt", Name: "Alt", Config: altCfg, CreatedAt: "2026-01-01T00:00:00Z", UpdatedAt: "2026-01-01T00:00:00Z"},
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

	// Customized tag migrated to active "Default" variant.
	hades := app.config.TagPlaylistConfigs["Hades"]
	if len(hades.ThumbnailVariants) != 1 {
		t.Fatalf("expected 1 variant for Hades, got %d", len(hades.ThumbnailVariants))
	}
	v := hades.ThumbnailVariants[0]
	if v.Name != "Default" || v.ID == "" {
		t.Fatalf("expected Default variant with non-empty ID, got %+v", v)
	}
	if hades.ActiveThumbnailVariantID != v.ID {
		t.Fatalf("expected active ID %q, got %q", v.ID, hades.ActiveThumbnailVariantID)
	}
	if !reflect.DeepEqual(v.Config, customCfg) {
		t.Fatalf("expected variant config %+v, got %+v", customCfg, v.Config)
	}
	if !reflect.DeepEqual(hades.ThumbnailConfig, customCfg) {
		t.Fatalf("expected mirrored ThumbnailConfig %+v, got %+v", customCfg, hades.ThumbnailConfig)
	}
	if v.CreatedAt == "" || v.UpdatedAt == "" {
		t.Fatalf("expected timestamps populated on migrated variant, got %+v", v)
	}

	// Tag without customization stays without variants.
	celeste := app.config.TagPlaylistConfigs["Celeste"]
	if len(celeste.ThumbnailVariants) != 0 || celeste.ActiveThumbnailVariantID != "" {
		t.Fatalf("expected Celeste to stay without variants, got %+v", celeste)
	}

	// Existing variants with dangling active ID fall back to first variant and mirror it.
	hk := app.config.TagPlaylistConfigs["Hollow Knight"]
	if hk.ActiveThumbnailVariantID != "v-alt" {
		t.Fatalf("expected fallback active ID 'v-alt', got %q", hk.ActiveThumbnailVariantID)
	}
	if !reflect.DeepEqual(hk.ThumbnailConfig, altCfg) {
		t.Fatalf("expected ThumbnailConfig mirrored to active variant, got %+v", hk.ThumbnailConfig)
	}

	// Migration is idempotent when run again.
	origCreated := v.CreatedAt
	if changed := app.migrateThumbnailVariants(); changed {
		t.Fatal("expected second migrateThumbnailVariants pass to report no changes")
	}
	if app.config.TagPlaylistConfigs["Hades"].ThumbnailVariants[0].CreatedAt != origCreated {
		t.Fatal("expected existing Default variant CreatedAt to remain unchanged")
	}

	// Stale mirrored ThumbnailConfig with a valid active ID is resynced and persisted in map.
	stale := app.config.TagPlaylistConfigs["Hades"]
	stale.ThumbnailConfig.FontFamily = "DriftedFont"
	app.config.TagPlaylistConfigs["Hades"] = stale
	if changed := app.migrateThumbnailVariants(); !changed {
		t.Fatal("expected migrateThumbnailVariants to detect and fix drifted ThumbnailConfig")
	}
	if app.config.TagPlaylistConfigs["Hades"].ThumbnailConfig.FontFamily != customCfg.FontFamily {
		t.Fatalf("expected drifted ThumbnailConfig resynced to %q, got %q", customCfg.FontFamily, app.config.TagPlaylistConfigs["Hades"].ThumbnailConfig.FontFamily)
	}
}

func TestSetTagThumbnailConfig_MirrorsActiveVariant(t *testing.T) {
	base := t.TempDir()
	configPath := filepath.Join(base, "config.json")

	app := &App{
		configPath: configPath,
		config: Config{
			TagPlaylistConfigs: map[string]TagPlaylistConfig{},
		},
	}

	// Empty config without existing variants stays without variants.
	if err := app.SetTagThumbnailConfig("Unstyled", TagThumbnailConfig{}); err != nil {
		t.Fatalf("SetTagThumbnailConfig failed: %v", err)
	}
	unstyled := app.config.TagPlaylistConfigs["Unstyled"]
	if len(unstyled.ThumbnailVariants) != 0 || unstyled.ActiveThumbnailVariantID != "" {
		t.Fatalf("expected Unstyled to remain without variants, got %+v", unstyled)
	}

	// First custom save creates Default variant and mirrors ThumbnailConfig.
	first := TagThumbnailConfig{
		Enabled:        true,
		SourceType:     "steam",
		SteamAssetType: "hero",
		FontFamily:     "Oswald",
	}
	if err := app.SetTagThumbnailConfig("Elden Ring", first); err != nil {
		t.Fatalf("SetTagThumbnailConfig first save failed: %v", err)
	}
	er := app.config.TagPlaylistConfigs["Elden Ring"]
	if len(er.ThumbnailVariants) != 1 || er.ThumbnailVariants[0].Name != "Default" {
		t.Fatalf("expected Default variant created, got %+v", er.ThumbnailVariants)
	}
	if er.ActiveThumbnailVariantID != er.ThumbnailVariants[0].ID {
		t.Fatalf("expected active ID to match Default variant, got %+v", er)
	}
	if !reflect.DeepEqual(er.ThumbnailConfig, first) || !reflect.DeepEqual(er.ThumbnailVariants[0].Config, first) {
		t.Fatalf("expected ThumbnailConfig and active variant mirrored, got %+v", er)
	}

	// Add a second variant and mark it active; SetTagThumbnailConfig must update only the active one.
	er.ThumbnailVariants = append(er.ThumbnailVariants, ThumbnailVariant{
		ID:        "v-boss",
		Name:      "Boss Fight",
		Config:    TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "Inter"},
		CreatedAt: "2026-01-01T00:00:00Z",
		UpdatedAt: "2026-01-01T00:00:00Z",
	})
	er.ActiveThumbnailVariantID = "v-boss"
	app.config.TagPlaylistConfigs["Elden Ring"] = er

	updated := TagThumbnailConfig{
		Enabled:        true,
		SourceType:     "steam",
		SteamAssetType: "header",
		FontFamily:     "Anton",
	}
	if err := app.SetTagThumbnailConfig("elden ring", updated); err != nil {
		t.Fatalf("SetTagThumbnailConfig second save failed: %v", err)
	}

	// Reload from disk to verify persistence and mirroring.
	diskBytes, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	var loaded Config
	if err := json.Unmarshal(diskBytes, &loaded); err != nil {
		t.Fatal(err)
	}
	saved := loaded.TagPlaylistConfigs["Elden Ring"]
	if saved.ActiveThumbnailVariantID != "v-boss" {
		t.Fatalf("expected active variant 'v-boss' preserved, got %q", saved.ActiveThumbnailVariantID)
	}
	if !reflect.DeepEqual(saved.ThumbnailConfig, updated) {
		t.Fatalf("expected disk ThumbnailConfig %+v, got %+v", updated, saved.ThumbnailConfig)
	}
	if !reflect.DeepEqual(saved.ThumbnailVariants[0].Config, first) {
		t.Fatalf("expected inactive Default variant untouched, got %+v", saved.ThumbnailVariants[0].Config)
	}
	if !reflect.DeepEqual(saved.ThumbnailVariants[1].Config, updated) {
		t.Fatalf("expected active v-boss variant updated to %+v, got %+v", updated, saved.ThumbnailVariants[1].Config)
	}
}

func TestGetTagPlaylistConfig_MergesAliasVariants(t *testing.T) {
	vPrimary := ThumbnailVariant{
		ID:     "var-primary",
		Name:   "Default",
		Config: TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "PrimaryFont"},
	}
	vAliasA := ThumbnailVariant{
		ID:     "var-alias-a",
		Name:   "Alias A",
		Config: TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "AliasAFont"},
	}
	vAliasB := ThumbnailVariant{
		ID:     "var-alias-b",
		Name:   "Alias B",
		Config: TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "AliasBFont"},
	}

	t.Run("recovers template and merges deduped variants from aliases", func(t *testing.T) {
		app := &App{
			config: Config{
				TagPlaylistConfigs: map[string]TagPlaylistConfig{
					"DAVE THE DIVER": {
						VodPlaylistID: "PL_PRIMARY",
					},
					"Dave the Diver": {
						ThumbnailConfig:          vAliasA.Config,
						ThumbnailVariants:        []ThumbnailVariant{vAliasA},
						ActiveThumbnailVariantID: vAliasA.ID,
					},
					"dave the diver": {
						ThumbnailConfig:          vAliasB.Config,
						ThumbnailVariants:        []ThumbnailVariant{vAliasA, vAliasB},
						ActiveThumbnailVariantID: vAliasB.ID,
					},
				},
			},
		}

		got := app.GetTagPlaylistConfig("DAVE THE DIVER")
		if got.VodPlaylistID != "PL_PRIMARY" {
			t.Fatalf("expected primary playlist preserved, got %q", got.VodPlaylistID)
		}
		if got.ThumbnailConfig.FontFamily != "AliasAFont" {
			t.Fatalf("expected recovered ThumbnailConfig 'AliasAFont', got %q", got.ThumbnailConfig.FontFamily)
		}
		if got.ActiveThumbnailVariantID != "var-alias-a" {
			t.Fatalf("expected ActiveThumbnailVariantID 'var-alias-a', got %q", got.ActiveThumbnailVariantID)
		}
		if len(got.ThumbnailVariants) != 2 {
			t.Fatalf("expected 2 deduped merged variants, got %+v", got.ThumbnailVariants)
		}
		if got.ThumbnailVariants[0].ID != "var-alias-a" || got.ThumbnailVariants[1].ID != "var-alias-b" {
			t.Fatalf("unexpected merged variant order: %+v", got.ThumbnailVariants)
		}
	})

	t.Run("keeps primary active variant while appending alias variants", func(t *testing.T) {
		app := &App{
			config: Config{
				TagPlaylistConfigs: map[string]TagPlaylistConfig{
					"Hades": {
						ThumbnailConfig:          vPrimary.Config,
						ThumbnailVariants:        []ThumbnailVariant{vPrimary},
						ActiveThumbnailVariantID: vPrimary.ID,
					},
					"hades": {
						ThumbnailConfig:          vAliasB.Config,
						ThumbnailVariants:        []ThumbnailVariant{vPrimary, vAliasB},
						ActiveThumbnailVariantID: vAliasB.ID,
					},
				},
			},
		}

		got := app.GetTagPlaylistConfig("Hades")
		if got.ActiveThumbnailVariantID != "var-primary" {
			t.Fatalf("expected primary active ID preserved, got %q", got.ActiveThumbnailVariantID)
		}
		if got.ThumbnailConfig.FontFamily != "PrimaryFont" {
			t.Fatalf("expected primary ThumbnailConfig preserved, got %q", got.ThumbnailConfig.FontFamily)
		}
		if len(got.ThumbnailVariants) != 2 {
			t.Fatalf("expected 2 merged variants, got %+v", got.ThumbnailVariants)
		}
		// Stored primary slice must not have been mutated.
		if len(app.config.TagPlaylistConfigs["Hades"].ThumbnailVariants) != 1 {
			t.Fatalf("expected stored primary slice unmutated, got %d", len(app.config.TagPlaylistConfigs["Hades"].ThumbnailVariants))
		}
	})
}

func TestImportLegacyDevThumbnailSettings_CreatesDefaultVariant(t *testing.T) {
	base := t.TempDir()
	canonicalDir := filepath.Join(base, "AmonHen")
	legacyDir := filepath.Join(base, "AmonHen-Dev")
	_ = os.MkdirAll(canonicalDir, 0755)
	_ = os.MkdirAll(legacyDir, 0755)

	canonicalPath := filepath.Join(canonicalDir, "config.json")
	legacyPath := filepath.Join(legacyDir, "config.json")

	legacyTemplate := TagThumbnailConfig{
		Enabled:        true,
		SourceType:     "steam",
		SteamAssetType: "hero",
		FontFamily:     "Oswald",
	}
	legacyCfg := Config{
		TagPlaylistConfigs: map[string]TagPlaylistConfig{
			"Balatro": {
				ThumbnailConfig: legacyTemplate,
			},
		},
	}
	legacyBytes, _ := json.MarshalIndent(legacyCfg, "", "  ")
	if err := os.WriteFile(legacyPath, legacyBytes, 0644); err != nil {
		t.Fatal(err)
	}

	app := &App{
		configPath: canonicalPath,
		config: Config{
			TagPlaylistConfigs: map[string]TagPlaylistConfig{},
			TagPlaylists:       map[string]string{},
		},
	}
	if err := app.importLegacyDevThumbnailSettings(canonicalPath, legacyPath); err != nil {
		t.Fatalf("importLegacyDevThumbnailSettings failed: %v", err)
	}

	balatro := app.config.TagPlaylistConfigs["Balatro"]
	if len(balatro.ThumbnailVariants) != 1 || balatro.ThumbnailVariants[0].Name != "Default" {
		t.Fatalf("expected imported template wrapped in Default variant, got %+v", balatro)
	}
	if balatro.ActiveThumbnailVariantID != balatro.ThumbnailVariants[0].ID {
		t.Fatalf("expected active ID set on imported variant, got %+v", balatro)
	}
	if !reflect.DeepEqual(balatro.ThumbnailConfig, legacyTemplate) {
		t.Fatalf("expected ThumbnailConfig mirrored, got %+v", balatro.ThumbnailConfig)
	}
}

func newTestVariantApp(t *testing.T) *App {
	t.Helper()
	base := t.TempDir()
	return &App{
		configPath: filepath.Join(base, "config.json"),
		cacheDir:   filepath.Join(base, "cache"),
		config: Config{
			TagPlaylistConfigs: map[string]TagPlaylistConfig{},
		},
	}
}

func loadDiskConfig(t *testing.T, configPath string) Config {
	t.Helper()
	data, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatalf("failed to read config from disk: %v", err)
	}
	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		t.Fatalf("failed to parse config from disk: %v", err)
	}
	return cfg
}

func TestListTagThumbnailVariants(t *testing.T) {
	app := newTestVariantApp(t)

	if _, err := app.ListTagThumbnailVariants("   "); err == nil {
		t.Fatal("expected error for empty tag")
	}

	empty, err := app.ListTagThumbnailVariants("Missing Game")
	if err != nil {
		t.Fatalf("unexpected error for missing tag: %v", err)
	}
	if empty == nil || len(empty) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", empty)
	}

	app.config.TagPlaylistConfigs["Hades"] = TagPlaylistConfig{
		ThumbnailVariants: []ThumbnailVariant{
			{ID: "v-1", Name: "Default", Config: TagThumbnailConfig{Enabled: true, FontFamily: "Oswald"}},
		},
		ActiveThumbnailVariantID: "v-1",
	}

	list, err := app.ListTagThumbnailVariants("hades")
	if err != nil {
		t.Fatalf("unexpected error listing variants: %v", err)
	}
	if len(list) != 1 || list[0].ID != "v-1" {
		t.Fatalf("unexpected variants: %+v", list)
	}

	// Mutating returned slice must not mutate stored state.
	list[0].Name = "Mutated"
	if app.config.TagPlaylistConfigs["Hades"].ThumbnailVariants[0].Name != "Default" {
		t.Fatal("expected ListTagThumbnailVariants to return a cloned slice")
	}
}

func TestSaveTagThumbnailVariant(t *testing.T) {
	app := newTestVariantApp(t)

	if _, err := app.SaveTagThumbnailVariant("", "", TagThumbnailConfig{}); err == nil {
		t.Fatal("expected error for empty tag")
	}
	if _, err := app.SaveTagThumbnailVariant("Hades", "", TagThumbnailConfig{CustomImagePath: "blob:http://localhost/tmp"}); err == nil {
		t.Fatal("expected error for blob custom image path")
	}

	// Creating on a tag with a legacy ThumbnailConfig migrates it to Default first.
	legacy := TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "Roboto"}
	app.config.TagPlaylistConfigs["Hades"] = TagPlaylistConfig{
		VodPlaylistID:   "PL_HADES",
		ThumbnailConfig: legacy,
	}

	createdCfg := TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "Oswald"}
	created, err := app.SaveTagThumbnailVariant("hades", "", createdCfg)
	if err != nil {
		t.Fatalf("SaveTagThumbnailVariant create failed: %v", err)
	}
	if created.ID == "" || created.Name == "" || created.CreatedAt == "" || created.UpdatedAt == "" {
		t.Fatalf("expected populated metadata on created variant, got %+v", created)
	}

	disk := loadDiskConfig(t, app.configPath)
	hades := disk.TagPlaylistConfigs["Hades"]
	if len(hades.ThumbnailVariants) != 2 {
		t.Fatalf("expected migrated Default + created variant, got %+v", hades.ThumbnailVariants)
	}
	if hades.ThumbnailVariants[0].Name != defaultThumbnailVariantName || !reflect.DeepEqual(hades.ThumbnailVariants[0].Config, legacy) {
		t.Fatalf("expected first variant to preserve legacy config, got %+v", hades.ThumbnailVariants[0])
	}
	if hades.ActiveThumbnailVariantID != created.ID || !reflect.DeepEqual(hades.ThumbnailConfig, createdCfg) {
		t.Fatalf("expected created variant active and mirrored, got %+v", hades)
	}

	// Updating inactive variant must not overwrite active ThumbnailConfig mirror.
	defaultID := hades.ThumbnailVariants[0].ID
	inactiveUpdate := TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "Inter"}
	if _, err := app.SaveTagThumbnailVariant("Hades", defaultID, inactiveUpdate); err != nil {
		t.Fatalf("SaveTagThumbnailVariant update inactive failed: %v", err)
	}
	if app.config.TagPlaylistConfigs["Hades"].ThumbnailConfig.FontFamily != "Oswald" {
		t.Fatalf("expected active ThumbnailConfig unchanged, got %q", app.config.TagPlaylistConfigs["Hades"].ThumbnailConfig.FontFamily)
	}

	// Updating active variant mirrors ThumbnailConfig.
	activeUpdate := TagThumbnailConfig{Enabled: true, SourceType: "steam", FontFamily: "Anton"}
	updated, err := app.SaveTagThumbnailVariant("Hades", created.ID, activeUpdate)
	if err != nil {
		t.Fatalf("SaveTagThumbnailVariant update active failed: %v", err)
	}
	if updated.Config.FontFamily != "Anton" || app.config.TagPlaylistConfigs["Hades"].ThumbnailConfig.FontFamily != "Anton" {
		t.Fatalf("expected active variant and mirror updated to Anton, got %+v", app.config.TagPlaylistConfigs["Hades"])
	}

	// Updating nonexistent variant ID returns error.
	if _, err := app.SaveTagThumbnailVariant("Hades", "missing-id", activeUpdate); err == nil {
		t.Fatal("expected error when updating missing variant ID")
	}
}

func TestRenameTagThumbnailVariant(t *testing.T) {
	app := newTestVariantApp(t)
	created, err := app.SaveTagThumbnailVariant("Hades", "", TagThumbnailConfig{Enabled: true, FontFamily: "Oswald"})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := app.RenameTagThumbnailVariant("", created.ID, "New"); err == nil {
		t.Fatal("expected error for empty tag")
	}
	if _, err := app.RenameTagThumbnailVariant("Hades", "", "New"); err == nil {
		t.Fatal("expected error for empty variant ID")
	}
	if _, err := app.RenameTagThumbnailVariant("Hades", created.ID, "   "); err == nil {
		t.Fatal("expected error for empty name")
	}
	if _, err := app.RenameTagThumbnailVariant("Missing", created.ID, "New"); err == nil {
		t.Fatal("expected error for missing tag")
	}
	if _, err := app.RenameTagThumbnailVariant("Hades", "missing-id", "New"); err == nil {
		t.Fatal("expected error for missing variant")
	}

	renamed, err := app.RenameTagThumbnailVariant("hades", created.ID, "  Boss Rush  ")
	if err != nil {
		t.Fatalf("RenameTagThumbnailVariant failed: %v", err)
	}
	if renamed.Name != "Boss Rush" {
		t.Fatalf("expected trimmed name 'Boss Rush', got %q", renamed.Name)
	}
	disk := loadDiskConfig(t, app.configPath)
	if disk.TagPlaylistConfigs["Hades"].ThumbnailVariants[0].Name != "Boss Rush" {
		t.Fatalf("expected renamed variant persisted on disk, got %+v", disk.TagPlaylistConfigs["Hades"].ThumbnailVariants)
	}
}

func TestDuplicateTagThumbnailVariant(t *testing.T) {
	app := newTestVariantApp(t)
	srcCfg := TagThumbnailConfig{
		Enabled:      true,
		SourceType:   "steam",
		FontFamily:   "Oswald",
		ImageFraming: &ImageFraming{OffsetX: 10, OffsetY: -5, Zoom: 1.2},
		Logo:         &LogoLayer{Enabled: true, ElementLayout: ElementLayout{X: 0.5, Y: 0.2, Scale: 1.1}},
	}
	orig, err := app.SaveTagThumbnailVariant("Hades", "", srcCfg)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := app.DuplicateTagThumbnailVariant("", orig.ID); err == nil {
		t.Fatal("expected error for empty tag")
	}
	if _, err := app.DuplicateTagThumbnailVariant("Hades", ""); err == nil {
		t.Fatal("expected error for empty variant ID")
	}
	if _, err := app.DuplicateTagThumbnailVariant("Missing", orig.ID); err == nil {
		t.Fatal("expected error for missing tag")
	}
	if _, err := app.DuplicateTagThumbnailVariant("Hades", "missing-id"); err == nil {
		t.Fatal("expected error for missing variant")
	}

	dup1, err := app.DuplicateTagThumbnailVariant("hades", orig.ID)
	if err != nil {
		t.Fatalf("first duplicate failed: %v", err)
	}
	if dup1.ID == orig.ID || dup1.Name != orig.Name+" Copy" {
		t.Fatalf("unexpected first duplicate: %+v", dup1)
	}
	if !reflect.DeepEqual(dup1.Config, orig.Config) {
		t.Fatalf("expected duplicate config to match original, got %+v", dup1.Config)
	}
	if dup1.Config.ImageFraming == orig.Config.ImageFraming || dup1.Config.Logo == orig.Config.Logo {
		t.Fatal("expected pointer fields to be deep-copied on duplicate")
	}

	dup2, err := app.DuplicateTagThumbnailVariant("Hades", orig.ID)
	if err != nil {
		t.Fatalf("second duplicate failed: %v", err)
	}
	if dup2.Name != orig.Name+" Copy 2" {
		t.Fatalf("expected second duplicate name %q, got %q", orig.Name+" Copy 2", dup2.Name)
	}
	if app.config.TagPlaylistConfigs["Hades"].ActiveThumbnailVariantID != orig.ID {
		t.Fatal("expected active variant to remain unchanged after duplicate")
	}
}

func TestSetActiveTagThumbnailVariant(t *testing.T) {
	app := newTestVariantApp(t)
	v1, err := app.SaveTagThumbnailVariant("Hades", "", TagThumbnailConfig{Enabled: true, FontFamily: "Oswald"})
	if err != nil {
		t.Fatal(err)
	}
	v2, err := app.SaveTagThumbnailVariant("Hades", "", TagThumbnailConfig{Enabled: true, FontFamily: "Anton"})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := app.SetActiveTagThumbnailVariant("", v1.ID); err == nil {
		t.Fatal("expected error for empty tag")
	}
	if _, err := app.SetActiveTagThumbnailVariant("Hades", ""); err == nil {
		t.Fatal("expected error for empty variant ID")
	}
	if _, err := app.SetActiveTagThumbnailVariant("Missing", v1.ID); err == nil {
		t.Fatal("expected error for missing tag")
	}
	if _, err := app.SetActiveTagThumbnailVariant("Hades", "missing-id"); err == nil {
		t.Fatal("expected error for missing variant")
	}

	active, err := app.SetActiveTagThumbnailVariant("hades", v1.ID)
	if err != nil {
		t.Fatalf("SetActiveTagThumbnailVariant failed: %v", err)
	}
	if active.ID != v1.ID {
		t.Fatalf("expected active ID %q, got %q", v1.ID, active.ID)
	}
	disk := loadDiskConfig(t, app.configPath)
	hades := disk.TagPlaylistConfigs["Hades"]
	if hades.ActiveThumbnailVariantID != v1.ID || hades.ThumbnailConfig.FontFamily != "Oswald" {
		t.Fatalf("expected disk active ID %q and mirrored Oswald, got %+v", v1.ID, hades)
	}
	if len(hades.ThumbnailVariants) != 2 || hades.ActiveThumbnailVariantID == v2.ID {
		t.Fatalf("expected v2 retained as inactive, got %+v", hades)
	}
}

func TestDeleteTagThumbnailVariant(t *testing.T) {
	app := newTestVariantApp(t)
	v1, err := app.SaveTagThumbnailVariant("Hades", "", TagThumbnailConfig{Enabled: true, FontFamily: "Oswald"})
	if err != nil {
		t.Fatal(err)
	}

	if err := app.DeleteTagThumbnailVariant("", v1.ID); err == nil {
		t.Fatal("expected error for empty tag")
	}
	if err := app.DeleteTagThumbnailVariant("Hades", ""); err == nil {
		t.Fatal("expected error for empty variant ID")
	}
	if err := app.DeleteTagThumbnailVariant("Missing", v1.ID); err == nil {
		t.Fatal("expected error for missing tag")
	}
	if err := app.DeleteTagThumbnailVariant("Hades", "missing-id"); err == nil {
		t.Fatal("expected error for missing variant")
	}
	if err := app.DeleteTagThumbnailVariant("Hades", v1.ID); err == nil {
		t.Fatal("expected error when deleting the last variant")
	}

	v2, err := app.SaveTagThumbnailVariant("Hades", "", TagThumbnailConfig{Enabled: true, FontFamily: "Anton"})
	if err != nil {
		t.Fatal(err)
	}

	// Stage cached preview for v2 (the currently active variant).
	previewDir := filepath.Join(app.cacheDir, "yt_thumbs")
	if err := os.MkdirAll(previewDir, 0755); err != nil {
		t.Fatal(err)
	}
	previewFile := filepath.Join(previewDir, customThumbKey(tagTemplateVariantPreviewKey("Hades", v2.ID))+".jpg")
	if err := os.WriteFile(previewFile, []byte("preview"), 0644); err != nil {
		t.Fatal(err)
	}

	// Deleting active variant v2 promotes v1, mirrors v1 config, and removes preview file.
	if err := app.DeleteTagThumbnailVariant("hades", v2.ID); err != nil {
		t.Fatalf("DeleteTagThumbnailVariant failed: %v", err)
	}
	if _, err := os.Stat(previewFile); !os.IsNotExist(err) {
		t.Fatalf("expected deleted variant preview %s to be removed, stat err=%v", previewFile, err)
	}

	disk := loadDiskConfig(t, app.configPath)
	hades := disk.TagPlaylistConfigs["Hades"]
	if len(hades.ThumbnailVariants) != 1 || hades.ThumbnailVariants[0].ID != v1.ID {
		t.Fatalf("expected only v1 remaining, got %+v", hades.ThumbnailVariants)
	}
	if hades.ActiveThumbnailVariantID != v1.ID || hades.ThumbnailConfig.FontFamily != "Oswald" {
		t.Fatalf("expected active variant switched to v1 and mirrored, got %+v", hades)
	}

	// Deleting an inactive variant keeps the active variant and its mirror unchanged.
	v3, err := app.SaveTagThumbnailVariant("Hades", "", TagThumbnailConfig{Enabled: true, FontFamily: "Roboto"})
	if err != nil {
		t.Fatal(err)
	}
	if err := app.DeleteTagThumbnailVariant("Hades", v1.ID); err != nil {
		t.Fatalf("deleting inactive variant failed: %v", err)
	}
	disk = loadDiskConfig(t, app.configPath)
	hades = disk.TagPlaylistConfigs["Hades"]
	if hades.ActiveThumbnailVariantID != v3.ID || hades.ThumbnailConfig.FontFamily != "Roboto" {
		t.Fatalf("expected active variant v3 preserved after deleting inactive v1, got %+v", hades)
	}
}
