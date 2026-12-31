package backend

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"maps"
	"os"
	"path/filepath"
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

func artworkLogoURL(cfg *TagPlaylistConfig) string {
	if cfg == nil || cfg.Artwork == nil {
		return ""
	}
	return strings.TrimSpace(cfg.Artwork.LogoURL)
}

// migrateTagLogoToVariants copies a tag's saved artwork logo into the first
// (Default) design when that design has no LogoImagePath, and defaults any
// subsequent designs without a LogoSourceType to "steam".
func migrateTagLogoToVariants(cfg *TagPlaylistConfig) bool {
	logoURL := artworkLogoURL(cfg)
	if logoURL == "" || len(cfg.ThumbnailVariants) == 0 {
		return false
	}

	changed := false
	if strings.TrimSpace(cfg.ThumbnailVariants[0].Config.LogoImagePath) == "" {
		cfg.ThumbnailVariants[0].Config.LogoImagePath = logoURL
		cfg.ThumbnailVariants[0].Config.LogoSourceType = "custom"
		changed = true
	}
	for i := 1; i < len(cfg.ThumbnailVariants); i++ {
		if strings.TrimSpace(cfg.ThumbnailVariants[i].Config.LogoSourceType) == "" {
			cfg.ThumbnailVariants[i].Config.LogoSourceType = "steam"
			changed = true
		}
	}
	return changed
}

// syncActiveThumbnailVariant migrates a single customized ThumbnailConfig into a
// "Default" variant when no variants exist, migrates any saved tag artwork logo
// into the Default design, and keeps ThumbnailConfig mirrored to the active variant.
// Tags without customization or saved artwork logo remain without variants.
func syncActiveThumbnailVariant(cfg *TagPlaylistConfig, now string) bool {
	if cfg == nil {
		return false
	}
	changed := false
	if len(cfg.ThumbnailVariants) == 0 {
		if !isTagThumbnailConfigSaved(cfg.ThumbnailConfig) && artworkLogoURL(cfg) == "" {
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
				Config:    cloneTagThumbnailConfig(cfg.ThumbnailConfig),
				CreatedAt: now,
				UpdatedAt: now,
			},
		}
		cfg.ActiveThumbnailVariantID = defaultThumbnailVariantID
		changed = true
	}

	if migrateTagLogoToVariants(cfg) {
		changed = true
	}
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

func cloneTagThumbnailConfig(cfg TagThumbnailConfig) TagThumbnailConfig {
	out := cfg
	if cfg.ImageFraming != nil {
		v := *cfg.ImageFraming
		out.ImageFraming = &v
	}
	if cfg.EpisodeLayout != nil {
		v := *cfg.EpisodeLayout
		out.EpisodeLayout = &v
	}
	if cfg.Logo != nil {
		v := *cfg.Logo
		out.Logo = &v
	}
	if cfg.Title != nil {
		v := *cfg.Title
		out.Title = &v
	}
	return out
}

func generateThumbnailVariantID(existing []ThumbnailVariant) string {
	var b [6]byte
	for {
		if _, err := rand.Read(b[:]); err != nil {
			return fmt.Sprintf("var-%d", time.Now().UnixNano())
		}
		candidate := "var-" + hex.EncodeToString(b[:])
		if findThumbnailVariantIndex(existing, candidate) < 0 {
			return candidate
		}
	}
}

func variantNameExists(existing []ThumbnailVariant, name string) bool {
	for _, v := range existing {
		if strings.EqualFold(strings.TrimSpace(v.Name), strings.TrimSpace(name)) {
			return true
		}
	}
	return false
}

func nextDefaultVariantName(existing []ThumbnailVariant) string {
	if len(existing) == 0 {
		return defaultThumbnailVariantName
	}
	for n := len(existing) + 1; ; n++ {
		candidate := fmt.Sprintf("Variant %d", n)
		if !variantNameExists(existing, candidate) {
			return candidate
		}
	}
}

func nextDuplicateVariantName(existing []ThumbnailVariant, sourceName string) string {
	base := strings.TrimSpace(sourceName)
	if base == "" {
		base = defaultThumbnailVariantName
	}
	candidate := base + " Copy"
	if !variantNameExists(existing, candidate) {
		return candidate
	}
	for n := 2; ; n++ {
		candidate = fmt.Sprintf("%s Copy %d", base, n)
		if !variantNameExists(existing, candidate) {
			return candidate
		}
	}
}

func tagTemplateVariantPreviewKey(tag string, variantID string) string {
	return "tag_template_" + strings.ToLower(strings.TrimSpace(tag)) + "_" + strings.TrimSpace(variantID)
}

func (a *App) removeTagThumbnailVariantPreview(tag string, variantID string) {
	if strings.TrimSpace(a.cacheDir) == "" {
		return
	}
	key := customThumbKey(tagTemplateVariantPreviewKey(tag, variantID))
	filePath := filepath.Join(a.cacheDir, "yt_thumbs", key+".jpg")
	if err := os.Remove(filePath); err != nil && !os.IsNotExist(err) {
		appLog("[Config] Failed to remove thumbnail variant preview %s: %v", filePath, err)
	}
}

func (a *App) cloneTagPlaylistConfigsLocked() map[string]TagPlaylistConfig {
	cloned := maps.Clone(a.config.TagPlaylistConfigs)
	if cloned == nil {
		cloned = make(map[string]TagPlaylistConfig)
	}
	return cloned
}

func (a *App) mutateTagThumbnailVariants(
	tag string,
	createIfMissing bool,
	mutate func(canonicalKey string, cfg *TagPlaylistConfig, variants []ThumbnailVariant, now string) error,
) (string, error) {
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return "", fmt.Errorf("tag cannot be empty")
	}

	a.configMu.Lock()
	defer a.configMu.Unlock()

	snapshot := a.config
	snapshot.TagPlaylistConfigs = a.cloneTagPlaylistConfigsLocked()

	canonicalKey, found := findTagKeyCaseInsensitive(snapshot.TagPlaylistConfigs, cleanTag)
	if !found {
		if !createIfMissing {
			return "", fmt.Errorf("tag %q not found", cleanTag)
		}
		canonicalKey = cleanTag
	}

	existing := snapshot.TagPlaylistConfigs[canonicalKey]
	variants := slices.Clone(existing.ThumbnailVariants)
	now := time.Now().UTC().Format(time.RFC3339)

	if err := mutate(canonicalKey, &existing, variants, now); err != nil {
		return "", err
	}

	snapshot.TagPlaylistConfigs[canonicalKey] = existing
	if err := writeConfigFileAtomic(a.configPath, snapshot); err != nil {
		return "", err
	}

	a.config.TagPlaylistConfigs = snapshot.TagPlaylistConfigs
	return canonicalKey, nil
}

func findRequiredVariantIndex(variants []ThumbnailVariant, variantID string, canonicalKey string) (int, string, error) {
	cleanID := strings.TrimSpace(variantID)
	if cleanID == "" {
		return -1, "", fmt.Errorf("variant ID cannot be empty")
	}
	idx := findThumbnailVariantIndex(variants, cleanID)
	if idx < 0 {
		return -1, "", fmt.Errorf("thumbnail variant %q not found for tag %q", cleanID, canonicalKey)
	}
	return idx, cleanID, nil
}

func ensureValidActiveVariant(cfg *TagPlaylistConfig) {
	if len(cfg.ThumbnailVariants) == 0 {
		cfg.ActiveThumbnailVariantID = ""
		return
	}
	if findThumbnailVariantIndex(cfg.ThumbnailVariants, cfg.ActiveThumbnailVariantID) < 0 {
		cfg.ActiveThumbnailVariantID = cfg.ThumbnailVariants[0].ID
		cfg.ThumbnailConfig = cloneTagThumbnailConfig(cfg.ThumbnailVariants[0].Config)
	}
}

// ListTagThumbnailVariants returns all thumbnail variants for a tag.
func (a *App) ListTagThumbnailVariants(tag string) ([]ThumbnailVariant, error) {
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return nil, fmt.Errorf("tag cannot be empty")
	}

	a.configMu.RLock()
	defer a.configMu.RUnlock()

	primaryKey, found := findTagKeyCaseInsensitive(a.config.TagPlaylistConfigs, cleanTag)
	if !found {
		return []ThumbnailVariant{}, nil
	}
	cfg := mergeAliasThumbnailVariants(a.config.TagPlaylistConfigs, primaryKey, cleanTag)
	if cfg.ThumbnailVariants == nil {
		return []ThumbnailVariant{}, nil
	}
	return cfg.ThumbnailVariants, nil
}

// SaveTagThumbnailVariant creates a new variant when variantID is empty, or updates
// the existing variant matching variantID. The active variant stays mirrored to ThumbnailConfig.
func (a *App) SaveTagThumbnailVariant(tag string, variantID string, thumbConfig TagThumbnailConfig) (ThumbnailVariant, error) {
	cleanID := strings.TrimSpace(variantID)

	thumbConfig, stagedAsset, stagedCreated, err := a.stageTagThumbnailArtwork(thumbConfig)
	if err != nil {
		return ThumbnailVariant{}, err
	}

	var saved ThumbnailVariant
	_, err = a.mutateTagThumbnailVariants(tag, true, func(canonicalKey string, existing *TagPlaylistConfig, variants []ThumbnailVariant, now string) error {
		if cleanID == "" {
			if len(existing.ThumbnailVariants) == 0 && syncActiveThumbnailVariant(existing, now) {
				variants = slices.Clone(existing.ThumbnailVariants)
			}
			saved = ThumbnailVariant{
				ID:        generateThumbnailVariantID(variants),
				Name:      nextDefaultVariantName(variants),
				Config:    cloneTagThumbnailConfig(thumbConfig),
				CreatedAt: now,
				UpdatedAt: now,
			}
			existing.ThumbnailVariants = append(variants, saved)
			existing.ActiveThumbnailVariantID = saved.ID
			existing.ThumbnailConfig = cloneTagThumbnailConfig(thumbConfig)
			return nil
		}

		idx := findThumbnailVariantIndex(variants, cleanID)
		if idx < 0 {
			return fmt.Errorf("thumbnail variant %q not found for tag %q", cleanID, canonicalKey)
		}
		variants[idx].Config = cloneTagThumbnailConfig(thumbConfig)
		variants[idx].UpdatedAt = now
		saved = variants[idx]
		existing.ThumbnailVariants = variants
		if existing.ActiveThumbnailVariantID == cleanID {
			existing.ThumbnailConfig = cloneTagThumbnailConfig(saved.Config)
		} else {
			ensureValidActiveVariant(existing)
		}
		return nil
	})
	if err != nil {
		if stagedCreated && stagedAsset != "" {
			_ = os.Remove(stagedAsset)
		}
		return ThumbnailVariant{}, err
	}
	return saved, nil
}

// RenameTagThumbnailVariant updates the display name of a tag's thumbnail variant.
func (a *App) RenameTagThumbnailVariant(tag string, variantID string, name string) (ThumbnailVariant, error) {
	if strings.TrimSpace(variantID) == "" {
		return ThumbnailVariant{}, fmt.Errorf("variant ID cannot be empty")
	}
	cleanName := strings.TrimSpace(name)
	if cleanName == "" {
		return ThumbnailVariant{}, fmt.Errorf("variant name cannot be empty")
	}

	var updated ThumbnailVariant
	_, err := a.mutateTagThumbnailVariants(tag, false, func(canonicalKey string, existing *TagPlaylistConfig, variants []ThumbnailVariant, now string) error {
		idx, _, err := findRequiredVariantIndex(variants, variantID, canonicalKey)
		if err != nil {
			return err
		}
		variants[idx].Name = cleanName
		variants[idx].UpdatedAt = now
		existing.ThumbnailVariants = variants
		ensureValidActiveVariant(existing)
		updated = variants[idx]
		return nil
	})
	if err != nil {
		return ThumbnailVariant{}, err
	}
	return updated, nil
}

// DuplicateTagThumbnailVariant creates a deep copy of an existing thumbnail variant for a tag.
func (a *App) DuplicateTagThumbnailVariant(tag string, variantID string) (ThumbnailVariant, error) {
	if strings.TrimSpace(variantID) == "" {
		return ThumbnailVariant{}, fmt.Errorf("variant ID cannot be empty")
	}

	var dup ThumbnailVariant
	_, err := a.mutateTagThumbnailVariants(tag, false, func(canonicalKey string, existing *TagPlaylistConfig, variants []ThumbnailVariant, now string) error {
		idx, _, err := findRequiredVariantIndex(variants, variantID, canonicalKey)
		if err != nil {
			return err
		}
		src := variants[idx]
		dup = ThumbnailVariant{
			ID:        generateThumbnailVariantID(variants),
			Name:      nextDuplicateVariantName(variants, src.Name),
			Config:    cloneTagThumbnailConfig(src.Config),
			CreatedAt: now,
			UpdatedAt: now,
		}
		existing.ThumbnailVariants = append(variants, dup)
		ensureValidActiveVariant(existing)
		return nil
	})
	if err != nil {
		return ThumbnailVariant{}, err
	}
	return dup, nil
}

// DeleteTagThumbnailVariant removes a thumbnail variant from a tag and deletes its cached preview.
// Deleting the last remaining variant is rejected.
func (a *App) DeleteTagThumbnailVariant(tag string, variantID string) error {
	if strings.TrimSpace(variantID) == "" {
		return fmt.Errorf("variant ID cannot be empty")
	}

	var deletedID string
	canonicalKey, err := a.mutateTagThumbnailVariants(tag, false, func(canonicalKey string, existing *TagPlaylistConfig, variants []ThumbnailVariant, _ string) error {
		idx, cleanID, err := findRequiredVariantIndex(variants, variantID, canonicalKey)
		if err != nil {
			return err
		}
		if len(variants) <= 1 {
			return fmt.Errorf("cannot delete the last thumbnail variant for tag %q", canonicalKey)
		}
		existing.ThumbnailVariants = slices.Delete(variants, idx, idx+1)
		if existing.ActiveThumbnailVariantID == cleanID {
			existing.ActiveThumbnailVariantID = ""
		}
		ensureValidActiveVariant(existing)
		deletedID = cleanID
		return nil
	})
	if err != nil {
		return err
	}

	a.removeTagThumbnailVariantPreview(canonicalKey, deletedID)
	return nil
}

// SetActiveTagThumbnailVariant switches the active thumbnail variant for a tag and updates ThumbnailConfig.
func (a *App) SetActiveTagThumbnailVariant(tag string, variantID string) (ThumbnailVariant, error) {
	if strings.TrimSpace(variantID) == "" {
		return ThumbnailVariant{}, fmt.Errorf("variant ID cannot be empty")
	}

	var active ThumbnailVariant
	_, err := a.mutateTagThumbnailVariants(tag, false, func(canonicalKey string, existing *TagPlaylistConfig, variants []ThumbnailVariant, _ string) error {
		idx, _, err := findRequiredVariantIndex(variants, variantID, canonicalKey)
		if err != nil {
			return err
		}
		active = variants[idx]
		existing.ActiveThumbnailVariantID = active.ID
		existing.ThumbnailConfig = cloneTagThumbnailConfig(active.Config)
		return nil
	})
	if err != nil {
		return ThumbnailVariant{}, err
	}
	return active, nil
}
