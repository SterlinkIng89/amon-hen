package backend

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEditScratchFolderConfig(t *testing.T) {
	tempDir := t.TempDir()
	if resolved, err := filepath.EvalSymlinks(tempDir); err == nil {
		tempDir = resolved
	}
	configPath := filepath.Join(tempDir, "config.json")
	validDir := filepath.Join(tempDir, "scratch")
	if err := os.MkdirAll(validDir, 0755); err != nil {
		t.Fatalf("mkdir valid scratch dir: %v", err)
	}

	app := &App{configPath: configPath}

	t.Run("unset returns empty string", func(t *testing.T) {
		if got := app.GetEditScratchFolder(); got != "" {
			t.Fatalf("GetEditScratchFolder() = %q, want empty", got)
		}
	})

	t.Run("valid directory persists and reloads", func(t *testing.T) {
		if err := app.SetEditScratchFolder("  " + validDir + "  "); err != nil {
			t.Fatalf("SetEditScratchFolder(validDir) error = %v", err)
		}

		want := normalizePath(validDir)
		if got := app.GetEditScratchFolder(); !strings.EqualFold(got, want) {
			t.Fatalf("GetEditScratchFolder() = %q, want %q", got, want)
		}

		data, err := os.ReadFile(configPath)
		if err != nil {
			t.Fatalf("read config.json: %v", err)
		}
		var raw map[string]any
		if err := json.Unmarshal(data, &raw); err != nil {
			t.Fatalf("unmarshal raw config.json: %v", err)
		}
		if got, _ := raw["edit_scratch_folder"].(string); !strings.EqualFold(got, want) {
			t.Fatalf("config.json edit_scratch_folder = %q, want %q", got, want)
		}

		var reloaded Config
		if err := json.Unmarshal(data, &reloaded); err != nil {
			t.Fatalf("unmarshal reloaded config: %v", err)
		}
		if !strings.EqualFold(reloaded.EditScratchFolder, want) {
			t.Fatalf("reloaded EditScratchFolder = %q, want %q", reloaded.EditScratchFolder, want)
		}
	})

	t.Run("empty string clears setting and persists", func(t *testing.T) {
		if err := app.SetEditScratchFolder("   "); err != nil {
			t.Fatalf("SetEditScratchFolder(empty) error = %v", err)
		}
		if got := app.GetEditScratchFolder(); got != "" {
			t.Fatalf("GetEditScratchFolder() = %q, want empty", got)
		}

		data, err := os.ReadFile(configPath)
		if err != nil {
			t.Fatalf("read config.json: %v", err)
		}
		var raw map[string]any
		if err := json.Unmarshal(data, &raw); err != nil {
			t.Fatalf("unmarshal config.json: %v", err)
		}
		if _, exists := raw["edit_scratch_folder"]; exists {
			t.Fatalf("expected edit_scratch_folder to be omitted when cleared, got %v", raw["edit_scratch_folder"])
		}
	})

	t.Run("rejects non-existent path", func(t *testing.T) {
		missing := filepath.Join(tempDir, "does-not-exist")
		if err := app.SetEditScratchFolder(missing); err == nil {
			t.Fatal("expected error for non-existent path, got nil")
		}
	})

	t.Run("rejects regular file", func(t *testing.T) {
		filePath := filepath.Join(tempDir, "not-a-dir.txt")
		if err := os.WriteFile(filePath, []byte("x"), 0644); err != nil {
			t.Fatalf("write file: %v", err)
		}
		if err := app.SetEditScratchFolder(filePath); err == nil {
			t.Fatal("expected error for regular file, got nil")
		}
	})

	t.Run("rejects path inside reserved edit workspace", func(t *testing.T) {
		internalDir := filepath.Join(tempDir, reservedEditDirName, "nested")
		if err := os.MkdirAll(internalDir, 0755); err != nil {
			t.Fatalf("mkdir internal dir: %v", err)
		}
		if err := app.SetEditScratchFolder(internalDir); err == nil {
			t.Fatal("expected error for path inside reserved edit workspace, got nil")
		} else if !strings.Contains(err.Error(), reservedEditDirName) {
			t.Fatalf("expected reserved workspace error mentioning %q, got %v", reservedEditDirName, err)
		}
	})

	t.Run("rejects symlink", func(t *testing.T) {
		linkDir := filepath.Join(tempDir, "scratch-link")
		if err := os.Symlink(validDir, linkDir); err != nil {
			t.Skipf("symlink creation unavailable: %v", err)
		}
		if err := app.SetEditScratchFolder(linkDir); err == nil {
			t.Fatal("expected error for symlink path, got nil")
		}
	})
}
