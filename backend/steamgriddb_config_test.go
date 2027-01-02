package backend

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestSteamGridDBAPIKey(t *testing.T) {
	t.Run("save and get round trip", func(t *testing.T) {
		app := &App{
			configPath: filepath.Join(t.TempDir(), "config.json"),
		}

		if err := app.SaveSteamGridDBAPIKey("test-sgdb-key"); err != nil {
			t.Fatalf("SaveSteamGridDBAPIKey failed: %v", err)
		}

		if got := app.GetSteamGridDBAPIKey(); got != "test-sgdb-key" {
			t.Fatalf("expected %q, got %q", "test-sgdb-key", got)
		}
	})

	t.Run("trims surrounding whitespace", func(t *testing.T) {
		app := &App{
			configPath: filepath.Join(t.TempDir(), "config.json"),
		}

		if err := app.SaveSteamGridDBAPIKey("  trimmed-key \t\n "); err != nil {
			t.Fatalf("SaveSteamGridDBAPIKey failed: %v", err)
		}

		if got := app.GetSteamGridDBAPIKey(); got != "trimmed-key" {
			t.Fatalf("expected %q, got %q", "trimmed-key", got)
		}
	})

	t.Run("empty string clears existing key", func(t *testing.T) {
		app := &App{
			configPath: filepath.Join(t.TempDir(), "config.json"),
		}

		if err := app.SaveSteamGridDBAPIKey("initial-key"); err != nil {
			t.Fatalf("SaveSteamGridDBAPIKey failed: %v", err)
		}
		if err := app.SaveSteamGridDBAPIKey("   "); err != nil {
			t.Fatalf("SaveSteamGridDBAPIKey clear failed: %v", err)
		}

		if got := app.GetSteamGridDBAPIKey(); got != "" {
			t.Fatalf("expected empty key, got %q", got)
		}

		data, err := os.ReadFile(app.configPath)
		if err != nil {
			t.Fatalf("ReadFile failed: %v", err)
		}
		var raw map[string]any
		if err := json.Unmarshal(data, &raw); err != nil {
			t.Fatalf("Unmarshal failed: %v", err)
		}
		if _, exists := raw["steamgriddb_api_key"]; exists {
			t.Fatalf("expected steamgriddb_api_key to be omitted when empty, got %v", raw["steamgriddb_api_key"])
		}
	})

	t.Run("persists across config reload", func(t *testing.T) {
		configPath := filepath.Join(t.TempDir(), "config.json")
		app := &App{configPath: configPath}

		if err := app.SaveSteamGridDBAPIKey("persisted-key"); err != nil {
			t.Fatalf("SaveSteamGridDBAPIKey failed: %v", err)
		}

		data, err := os.ReadFile(configPath)
		if err != nil {
			t.Fatalf("ReadFile failed: %v", err)
		}

		var reloaded Config
		if err := json.Unmarshal(data, &reloaded); err != nil {
			t.Fatalf("Unmarshal failed: %v", err)
		}

		if reloaded.SteamGridDBAPIKey != "persisted-key" {
			t.Fatalf("expected reloaded key %q, got %q", "persisted-key", reloaded.SteamGridDBAPIKey)
		}
	})
}
