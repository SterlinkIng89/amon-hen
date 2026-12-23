package backend

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const (
	analysisSettingsFileName = "analysis-settings.json"
	analysisSettingsMaxBytes = 64 * 1024
)

var analysisSettingsWriteMu sync.Mutex

// AnalysisSettings stores opt-in background analysis preferences and pause state.
// Stored beside config.json in analysis-settings.json.
type AnalysisSettings struct {
	Waveform bool `json:"waveform"`
	Pauses   bool `json:"pauses"`
	Paused   bool `json:"paused"`
}

func (s AnalysisSettings) enabled() bool {
	return (s.Waveform || s.Pauses) && !s.Paused
}

func analysisSettingsPath(dir string) string {
	return filepath.Join(dir, analysisSettingsFileName)
}

func defaultAnalysisSettings() AnalysisSettings {
	return AnalysisSettings{
		Waveform: true,
		Pauses:   true,
		Paused:   false,
	}
}

func readAnalysisSettings(dir string) (AnalysisSettings, error) {
	if strings.TrimSpace(dir) == "" {
		return AnalysisSettings{}, nil
	}
	path := analysisSettingsPath(dir)
	f, err := os.Open(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return defaultAnalysisSettings(), nil
		}
		return AnalysisSettings{}, fmt.Errorf("open analysis settings: %w", err)
	}
	defer func() { _ = f.Close() }()

	data, err := io.ReadAll(io.LimitReader(f, analysisSettingsMaxBytes+1))
	if err != nil {
		return AnalysisSettings{}, fmt.Errorf("read analysis settings: %w", err)
	}
	if len(data) > analysisSettingsMaxBytes {
		return AnalysisSettings{}, fmt.Errorf("analysis settings file exceeds maximum size")
	}

	var settings AnalysisSettings
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&settings); err != nil {
		return AnalysisSettings{}, fmt.Errorf("parse analysis settings: %w", err)
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return AnalysisSettings{}, fmt.Errorf("parse analysis settings: unexpected trailing content")
	}
	return settings, nil
}

func writeFileAtomic(target string, payload []byte, tempPattern string) error {
	dir := filepath.Dir(target)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create dir for %s: %w", filepath.Base(target), err)
	}
	tmpFile, err := os.CreateTemp(dir, tempPattern)
	if err != nil {
		return fmt.Errorf("create temp file for %s: %w", filepath.Base(target), err)
	}
	tmpPath := tmpFile.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmpFile.Write(payload); err != nil {
		_ = tmpFile.Close()
		return fmt.Errorf("write temp file for %s: %w", filepath.Base(target), err)
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return fmt.Errorf("sync temp file for %s: %w", filepath.Base(target), err)
	}
	if err := tmpFile.Close(); err != nil {
		return fmt.Errorf("close temp file for %s: %w", filepath.Base(target), err)
	}
	if err := os.Rename(tmpPath, target); err != nil {
		return fmt.Errorf("publish %s: %w", filepath.Base(target), err)
	}
	cleanup = false
	return nil
}

func writeAnalysisSettings(dir string, s AnalysisSettings) error {
	if strings.TrimSpace(dir) == "" {
		return fmt.Errorf("analysis settings directory is required")
	}
	analysisSettingsWriteMu.Lock()
	defer analysisSettingsWriteMu.Unlock()

	payload, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal analysis settings: %w", err)
	}
	payload = append(payload, '\n')
	return writeFileAtomic(analysisSettingsPath(dir), payload, "analysis-settings-*.tmp")
}
