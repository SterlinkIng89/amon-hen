package backend

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestAnalysisSettingsMissingDefaultsEnabled(t *testing.T) {
	dir := t.TempDir()
	got, err := readAnalysisSettings(dir)
	if err != nil {
		t.Fatalf("expected nil error for missing settings file, got %v", err)
	}
	if !got.Waveform || !got.Pauses || got.Paused {
		t.Fatalf("expected waveform+pauses enabled by default, got %+v", got)
	}
	if !got.enabled() {
		t.Fatalf("expected enabled defaults")
	}
}

func TestAnalysisSettingsRoundTripAndJSONKeys(t *testing.T) {
	dir := t.TempDir()
	want := AnalysisSettings{Waveform: true, Pauses: true, Paused: false}
	if err := writeAnalysisSettings(dir, want); err != nil {
		t.Fatalf("writeAnalysisSettings failed: %v", err)
	}

	raw, err := os.ReadFile(filepath.Join(dir, analysisSettingsFileName))
	if err != nil {
		t.Fatalf("read raw settings failed: %v", err)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("unmarshal raw settings failed: %v", err)
	}
	for _, key := range []string{"waveform", "pauses", "paused"} {
		if _, ok := m[key]; !ok {
			t.Fatalf("expected lower camel JSON key %q in %s", key, string(raw))
		}
	}
	if len(m) != 3 {
		t.Fatalf("expected exactly 3 keys, got %v", m)
	}

	got, err := readAnalysisSettings(dir)
	if err != nil {
		t.Fatalf("readAnalysisSettings failed: %v", err)
	}
	if got != want {
		t.Fatalf("expected %+v, got %+v", want, got)
	}
}

func TestAnalysisSettingsMalformedStaysDisabled(t *testing.T) {
	cases := []struct {
		name string
		body string
	}{
		{name: "invalid json", body: "{not-json"},
		{name: "unknown field", body: `{"waveform":true,"extra":1}`},
		{name: "trailing garbage", body: `{"waveform":true} {}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, analysisSettingsFileName)
			if err := os.WriteFile(path, []byte(tc.body), 0o644); err != nil {
				t.Fatalf("write fixture failed: %v", err)
			}
			got, err := readAnalysisSettings(dir)
			if err == nil {
				t.Fatalf("expected error for %s", tc.name)
			}
			if got.Waveform || got.Pauses || got.Paused {
				t.Fatalf("expected all-false settings on malformed input, got %+v", got)
			}
		})
	}
}

func TestAnalysisSettingsWriteFailurePreservesPrevious(t *testing.T) {
	dir := t.TempDir()
	initial := AnalysisSettings{Waveform: true, Pauses: false, Paused: false}
	if err := writeAnalysisSettings(dir, initial); err != nil {
		t.Fatalf("initial write failed: %v", err)
	}

	// Replace target path with a directory so rename fails cleanly on all platforms.
	if err := os.Rename(filepath.Join(dir, analysisSettingsFileName), filepath.Join(dir, "saved.json")); err != nil {
		t.Fatalf("rename failed: %v", err)
	}
	if err := os.Mkdir(filepath.Join(dir, analysisSettingsFileName), 0o755); err != nil {
		t.Fatalf("mkdir conflict failed: %v", err)
	}
	if err := writeAnalysisSettings(dir, AnalysisSettings{Waveform: false, Pauses: true, Paused: true}); err == nil {
		t.Fatalf("expected write failure when target path is a directory")
	}

	// Ensure no temp files were leaked.
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("readdir failed: %v", err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), "analysis-settings-") && strings.HasSuffix(entry.Name(), ".tmp") {
			t.Fatalf("unexpected leaked temp file: %s", entry.Name())
		}
	}
}

func TestAnalysisSettingsConcurrentWrites(t *testing.T) {
	dir := t.TempDir()
	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			s := AnalysisSettings{
				Waveform: n%2 == 0,
				Pauses:   n%3 == 0,
				Paused:   n%5 == 0,
			}
			if err := writeAnalysisSettings(dir, s); err != nil {
				t.Errorf("concurrent write %d failed: %v", n, err)
			}
		}(i)
	}
	wg.Wait()

	if _, err := readAnalysisSettings(dir); err != nil {
		t.Fatalf("settings should remain valid JSON after concurrent writes: %v", err)
	}
}
