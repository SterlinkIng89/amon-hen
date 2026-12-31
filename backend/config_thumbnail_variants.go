package backend

import (
	"reflect"
	"slices"
	"sort"
	"strings"
	"time"
)

const (
	defaultThumbnailVariantID   = "default"
	defaultThumbnailVariantName = "Default"
)

type ThumbnailVariant struct {
	ID        string             `json:"id"`
	Name      string             `json:"name"`
	Config    TagThumbnailConfig `json:"config"`
	CreatedAt string             `json:"created_at"`
	UpdatedAt string             `json:"updated_at"`
}

func findThumbnailVariantIndex(variants []ThumbnailVariant, id string) int {
	if id == "" {
		return -1
	}
	for i := range variants {
		if variants[i].ID == id {
			return i
		}
	}
	return -1
}

// syncActiveThumbnailVariant migrates a single customized ThumbnailConfig into a
// "Default" variant when no variants exist and keeps ThumbnailConfig mirrored to
// the active variant. Tags without customization remain without variants.
func syncActiveThumbnailVariant(cfg *TagPlaylistConfig, now string) bool {
	if cfg == nil {
		return false
	}
	if len(cfg.ThumbnailVariants) == 0 {
		if !isTagThumbnailConfigSaved(cfg.ThumbnailConfig) {
			if cfg.ActiveThumbnailVariantID != "" {
				cfg.ActiveThumbnailVariantID = ""
				return true
			}
			return false
		}
		cfg.ThumbnailVariants = []ThumbnailVariant{
			{
				ID:        defaultThumbnailVariantID,
				Name:      defaultThumbnailVariantName,
				Config:    cfg.ThumbnailConfig,
				CreatedAt: now,
				UpdatedAt: now,
			},
		}
		cfg.ActiveThumbnailVariantID = defaultThumbnailVariantID
		return true
	}

	changed := false
	idx := findThumbnailVariantIndex(cfg.ThumbnailVariants, cfg.ActiveThumbnailVariantID)
	if idx < 0 {
		idx = 0
		cfg.ActiveThumbnailVariantID = cfg.ThumbnailVariants[0].ID
		changed = true
	}
	if !reflect.DeepEqual(cfg.ThumbnailConfig, cfg.ThumbnailVariants[idx].Config) {
		cfg.ThumbnailConfig = cfg.ThumbnailVariants[idx].Config
		changed = true
	}
	return changed
}

// applyThumbnailConfigWrite updates the active variant (or creates "Default"
// on first customization) while cloning the variants slice so failed atomic
// writes never mutate in-memory state.
func applyThumbnailConfigWrite(cfg *TagPlaylistConfig, thumbConfig TagThumbnailConfig, now string) {
	cfg.ThumbnailConfig = thumbConfig
	if len(cfg.ThumbnailVariants) == 0 {
		syncActiveThumbnailVariant(cfg, now)
		return
	}
	variants := slices.Clone(cfg.ThumbnailVariants)
	idx := findThumbnailVariantIndex(variants, cfg.ActiveThumbnailVariantID)
	if idx < 0 {
		idx = 0
	}
	variants[idx].Config = thumbConfig
	variants[idx].UpdatedAt = now
	cfg.ThumbnailVariants = variants
	cfg.ActiveThumbnailVariantID = variants[idx].ID
}

// migrateThumbnailVariants ensures all tags with custom thumbnail configs have a
// mirrored active variant in memory after config load.
func (a *App) migrateThumbnailVariants() bool {
	if len(a.config.TagPlaylistConfigs) == 0 {
		return false
	}
	now := time.Now().UTC().Format(time.RFC3339)
	changed := false
	for tag, cfg := range a.config.TagPlaylistConfigs {
		if syncActiveThumbnailVariant(&cfg, now) {
			a.config.TagPlaylistConfigs[tag] = cfg
			changed = true
		}
	}
	return changed
}

// mergeAliasThumbnailVariants returns a copy of primaryKey's config with any
// missing ThumbnailConfig recovered from case-insensitive alias keys and all
// unique alias variants merged without mutating stored slices.
func mergeAliasThumbnailVariants(configs map[string]TagPlaylistConfig, primaryKey string, cleanTag string) TagPlaylistConfig {
	primary := configs[primaryKey]
	if len(primary.ThumbnailVariants) > 0 {
		primary.ThumbnailVariants = slices.Clone(primary.ThumbnailVariants)
	}

	var aliasKeys []string
	for k := range configs {
		if k != primaryKey && strings.EqualFold(strings.TrimSpace(k), cleanTag) {
			aliasKeys = append(aliasKeys, k)
		}
	}
	if len(aliasKeys) == 0 {
		return primary
	}
	sort.Strings(aliasKeys)

	candidateActiveID := ""
	if !isTagThumbnailConfigSaved(primary.ThumbnailConfig) {
		for _, k := range aliasKeys {
			alias := configs[k]
			if isTagThumbnailConfigSaved(alias.ThumbnailConfig) {
				primary.ThumbnailConfig = alias.ThumbnailConfig
				candidateActiveID = alias.ActiveThumbnailVariantID
				break
			}
		}
	}

	seenIDs := make(map[string]bool, len(primary.ThumbnailVariants))
	for _, v := range primary.ThumbnailVariants {
		if v.ID != "" {
			seenIDs[v.ID] = true
		}
	}
	for _, k := range aliasKeys {
		for _, v := range configs[k].ThumbnailVariants {
			if v.ID != "" && seenIDs[v.ID] {
				continue
			}
			if v.ID != "" {
				seenIDs[v.ID] = true
			}
			primary.ThumbnailVariants = append(primary.ThumbnailVariants, v)
		}
	}

	if primary.ActiveThumbnailVariantID == "" && len(primary.ThumbnailVariants) > 0 {
		primary.ActiveThumbnailVariantID = resolveMergedActiveVariantID(configs, aliasKeys, primary.ThumbnailVariants, candidateActiveID)
	}
	return primary
}

func resolveMergedActiveVariantID(configs map[string]TagPlaylistConfig, aliasKeys []string, variants []ThumbnailVariant, preferredID string) string {
	if findThumbnailVariantIndex(variants, preferredID) >= 0 {
		return preferredID
	}
	for _, k := range aliasKeys {
		if aliasID := configs[k].ActiveThumbnailVariantID; findThumbnailVariantIndex(variants, aliasID) >= 0 {
			return aliasID
		}
	}
	return variants[0].ID
}
