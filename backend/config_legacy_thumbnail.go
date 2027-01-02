package backend

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

func writeConfigFileAtomic(configPath string, cfg Config) error {
	if configPath == "" {
		return nil
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		appLog("[Config] Failed to serialize config: %v", err)
		return err
	}
	dir := filepath.Dir(configPath)
	tmpFile, err := os.CreateTemp(dir, ".config-*.tmp")
	if err != nil {
		appLog("[Config] Failed to create temporary config file: %v", err)
		return err
	}
	tmpPath := tmpFile.Name()
	ok := false
	defer func() {
		if !ok {
			tmpFile.Close()
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := tmpFile.Write(data); err != nil {
		appLog("[Config] Failed to write temporary config file: %v", err)
		return err
	}
	if err := tmpFile.Sync(); err != nil {
		appLog("[Config] Failed to sync temporary config file: %v", err)
		return err
	}
	if err := tmpFile.Close(); err != nil {
		appLog("[Config] Failed to close temporary config file: %v", err)
		return err
	}
	if err := os.Rename(tmpPath, configPath); err != nil {
		appLog("[Config] Failed to replace config file: %v", err)
		return err
	}
	ok = true
	return nil
}

// importLegacyDevThumbnailSettings performs a one-time, read-only import of tag thumbnail templates
// and VOD/clip playlist associations from a legacy AmonHen-Dev/config.json into canonicalPath.
func (a *App) importLegacyDevThumbnailSettings(canonicalPath, legacyPath string) error {
	if strings.TrimSpace(canonicalPath) == "" || strings.TrimSpace(legacyPath) == "" {
		return nil
	}

	a.configMu.Lock()
	defer a.configMu.Unlock()

	if a.config.LegacyDevThumbnailImportDone {
		return nil
	}

	legacyData, err := os.ReadFile(legacyPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("failed to read legacy config %s: %w", legacyPath, err)
	}

	var legacy Config
	if err := json.Unmarshal(legacyData, &legacy); err != nil {
		appLog("[Config] Warning: malformed legacy dev config %s; skipping import: %v", legacyPath, err)
		return fmt.Errorf("malformed legacy dev config: %w", err)
	}

	// Refuse to overwrite a malformed canonical config on disk.
	if canonicalData, readErr := os.ReadFile(canonicalPath); readErr == nil {
		var check Config
		if unmarshalErr := json.Unmarshal(canonicalData, &check); unmarshalErr != nil {
			appLog("[Config] Warning: malformed canonical config %s; skipping legacy import: %v", canonicalPath, unmarshalErr)
			return fmt.Errorf("malformed canonical config: %w", unmarshalErr)
		}
	} else if !os.IsNotExist(readErr) {
		return fmt.Errorf("failed to read canonical config %s: %w", canonicalPath, readErr)
	}

	snapshot := a.config
	snapshot.TagPlaylistConfigs = maps.Clone(a.config.TagPlaylistConfigs)
	if snapshot.TagPlaylistConfigs == nil {
		snapshot.TagPlaylistConfigs = make(map[string]TagPlaylistConfig)
	}
	snapshot.TagPlaylists = maps.Clone(a.config.TagPlaylists)
	if snapshot.TagPlaylists == nil {
		snapshot.TagPlaylists = make(map[string]string)
	}

	usedPlaylistIDs := make(map[string]bool)
	for _, cfg := range snapshot.TagPlaylistConfigs {
		if id := strings.TrimSpace(cfg.VodPlaylistID); id != "" {
			usedPlaylistIDs[id] = true
		}
		if id := strings.TrimSpace(cfg.ClipPlaylistID); id != "" {
			usedPlaylistIDs[id] = true
		}
	}
	for _, id := range snapshot.TagPlaylists {
		if trimmed := strings.TrimSpace(id); trimmed != "" {
			usedPlaylistIDs[trimmed] = true
		}
	}

	var stagedAssets []string
	cleanupStaged := func() {
		for _, p := range stagedAssets {
			_ = os.Remove(p)
		}
	}

	cfgKeys := make([]string, 0, len(legacy.TagPlaylistConfigs))
	for k := range legacy.TagPlaylistConfigs {
		cfgKeys = append(cfgKeys, k)
	}
	sort.Strings(cfgKeys)

	for _, srcKey := range cfgKeys {
		cleanSrc := strings.TrimSpace(srcKey)
		if cleanSrc == "" {
			continue
		}
		src := legacy.TagPlaylistConfigs[srcKey]

		targetKey, exists := findTagKeyCaseInsensitive(snapshot.TagPlaylistConfigs, cleanSrc)
		if !exists {
			targetKey = cleanSrc
		}
		dst := snapshot.TagPlaylistConfigs[targetKey]
		changed := false

		if !isTagThumbnailConfigSaved(dst.ThumbnailConfig) && isTagThumbnailConfigSaved(src.ThumbnailConfig) {
			tmpl := src.ThumbnailConfig
			customPath := strings.TrimSpace(tmpl.CustomImagePath)
			if customPath != "" && !isPortableArtworkURL(customPath) && !strings.HasPrefix(strings.ToLower(customPath), "blob:") {
				if destPath, created, importErr := a.importTagThumbnailArtworkToDir(canonicalPath, customPath); importErr == nil {
					tmpl.CustomImagePath = destPath
					if created {
						stagedAssets = append(stagedAssets, destPath)
					}
				} else {
					appLog("[Config] Legacy import kept original artwork reference for %q: %v", targetKey, importErr)
				}
			}
			dst.ThumbnailConfig = tmpl
			if len(dst.ThumbnailVariants) == 0 {
				syncActiveThumbnailVariant(&dst, time.Now().UTC().Format(time.RFC3339))
			}
			changed = true
		}

		srcVod := strings.TrimSpace(src.VodPlaylistID)
		if strings.TrimSpace(dst.VodPlaylistID) == "" && srcVod != "" && !usedPlaylistIDs[srcVod] {
			dst.VodPlaylistID = srcVod
			usedPlaylistIDs[srcVod] = true
			snapshot.TagPlaylists[targetKey] = srcVod
			changed = true
		}

		srcClip := strings.TrimSpace(src.ClipPlaylistID)
		if strings.TrimSpace(dst.ClipPlaylistID) == "" && srcClip != "" && !usedPlaylistIDs[srcClip] {
			dst.ClipPlaylistID = srcClip
			usedPlaylistIDs[srcClip] = true
			changed = true
		}

		if changed {
			snapshot.TagPlaylistConfigs[targetKey] = dst
		}
	}

	legacyVodKeys := make([]string, 0, len(legacy.TagPlaylists))
	for k := range legacy.TagPlaylists {
		legacyVodKeys = append(legacyVodKeys, k)
	}
	sort.Strings(legacyVodKeys)

	for _, srcKey := range legacyVodKeys {
		cleanSrc := strings.TrimSpace(srcKey)
		if cleanSrc == "" {
			continue
		}
		srcVod := strings.TrimSpace(legacy.TagPlaylists[srcKey])
		if srcVod == "" || usedPlaylistIDs[srcVod] {
			continue
		}

		targetKey, exists := findTagKeyCaseInsensitive(snapshot.TagPlaylistConfigs, cleanSrc)
		if !exists {
			targetKey = cleanSrc
		}
		dst := snapshot.TagPlaylistConfigs[targetKey]
		if strings.TrimSpace(dst.VodPlaylistID) != "" {
			continue
		}
		dst.VodPlaylistID = srcVod
		snapshot.TagPlaylistConfigs[targetKey] = dst
		snapshot.TagPlaylists[targetKey] = srcVod
		usedPlaylistIDs[srcVod] = true
	}

	snapshot.LegacyDevThumbnailImportDone = true

	if err := writeConfigFileAtomic(canonicalPath, snapshot); err != nil {
		cleanupStaged()
		return err
	}

	a.config = snapshot
	return nil
}
