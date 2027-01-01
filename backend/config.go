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

	"github.com/joho/godotenv"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type ImageFraming struct {
	OffsetX float64 `json:"offset_x"`
	OffsetY float64 `json:"offset_y"`
	Zoom    float64 `json:"zoom"`
}

type ElementLayout struct {
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	Scale float64 `json:"scale"`
}

type LogoLayer struct {
	Enabled bool `json:"enabled"`
	ElementLayout
}

type TitleLayer struct {
	Enabled      bool   `json:"enabled"`
	TextOverride string `json:"text_override,omitempty"`
	Color        string `json:"color,omitempty"`
	ElementLayout
}

type TagThumbnailConfig struct {
	Enabled         bool           `json:"enabled"`
	SourceType      string         `json:"source_type"` // "steam" | "custom"
	SteamAssetType  string         `json:"steam_asset_type,omitempty"` // "hero" | "header"
	CustomImagePath string         `json:"custom_image_path,omitempty"`
	LogoSourceType  string         `json:"logo_source_type,omitempty"` // "steam" | "custom"
	LogoImagePath   string         `json:"logo_image_path,omitempty"`
	EpisodePosition string         `json:"episode_position"` // "bottom-right" | "bottom-left" | "top-right" | "top-left"
	EpisodeFormat   string         `json:"episode_format"`   // "hash" (#1) | "ep" (EP 1) | "number" (1) | "pad2" (01)
	FontColor       string         `json:"font_color,omitempty"`
	FontFamily      string         `json:"font_family,omitempty"`
	ImageFraming    *ImageFraming  `json:"image_framing,omitempty"`
	EpisodeLayout   *ElementLayout `json:"episode_layout,omitempty"`
	Logo            *LogoLayer     `json:"logo,omitempty"`
	Title           *TitleLayer    `json:"title,omitempty"`
}

type GameArtworkConfig struct {
	PosterURL string `json:"poster_url,omitempty"`
	HeroURL   string `json:"hero_url,omitempty"`
	LogoURL   string `json:"logo_url,omitempty"`
	GridURL   string `json:"grid_url,omitempty"`
}

type TagPlaylistConfig struct {
	VodPlaylistID            string             `json:"vod_playlist_id"`
	ClipPlaylistID           string             `json:"clip_playlist_id"`
	ThumbnailConfig          TagThumbnailConfig `json:"thumbnail_config,omitempty"`
	ThumbnailVariants        []ThumbnailVariant `json:"thumbnail_variants,omitempty"`
	ActiveThumbnailVariantID string             `json:"active_thumbnail_variant_id,omitempty"`
	Artwork                  *GameArtworkConfig `json:"artwork,omitempty"`
}

type VideoMeta struct {
	Game          string            `json:"game"`
	YouTubeTitle  string            `json:"youtubeTitle"`
	Description   string            `json:"description"`
	Privacy         string            `json:"privacy"`
	PrivacyOverride bool              `json:"privacy_override,omitempty"`
	YouTubeID       string            `json:"youtubeId,omitempty"`
	PlaylistID    string            `json:"playlistId,omitempty"`
	PlaylistTitle string            `json:"playlistTitle,omitempty"`
	Episode       int               `json:"episode"`
	DurationSecs  int               `json:"durationSecs,omitempty"`
	Event         string            `json:"event,omitempty"`
	GameMode      string            `json:"gameMode,omitempty"`
	CustomVars    map[string]string `json:"customVars,omitempty"`
	ContentType   string            `json:"contentType,omitempty"` // "vod" | "clip" | "" (auto)
}

type FolderConfig struct {
	Recursive       bool `json:"recursive"`
	MaxDurationSecs int  `json:"max_duration_secs"`
	AutoBackup      bool `json:"auto_backup,omitempty"`
}

type GameProfile struct {
	Type          string   `json:"type"`          // "singleplayer" | "multiplayer"
	TitleTemplate string   `json:"titleTemplate"` // e.g. "{event} - {gamemode} - {date}"
	Modes         []string `json:"modes"`         // list of available game modes
}

// Config holds persistent application settings
type Config struct {
	Folders             []string                     `json:"folders"`
	YouTubeClientID     string                       `json:"youtube_client_id"`
	YouTubeClientSecret string                       `json:"youtube_client_secret"`
	YouTubeTokenJSON    string                       `json:"youtube_token_json,omitempty"`
	VideoGames          map[string]string            `json:"video_games"`    // Maps path to game tag
	VideoMetadata       map[string]VideoMeta         `json:"video_metadata"` // Maps path to metadata
	FolderSettings      map[string]FolderConfig      `json:"folder_settings"`
	GameProfiles        map[string]GameProfile       `json:"game_profiles"`
	TagPlaylists        map[string]string            `json:"tag_playlists"` // Maps tag to YouTube playlist ID (legacy fallback)
	TagPlaylistConfigs  map[string]TagPlaylistConfig `json:"tag_playlist_configs,omitempty"` // Maps tag to VOD and Clip playlist IDs
	WatchFolderEnabled  bool                         `json:"watch_folder_enabled"`
	RecentFieldValues   map[string][]string          `json:"recent_field_values,omitempty"`
	// TitleSeparator is the separator used between segments in auto-generated
	// YouTube titles (e.g. "Game — 1/08/26" vs "Game - 1/08/26").
	// Defaults to " - " when empty.
	TitleSeparator string `json:"title_separator,omitempty"`
	SteamAPIKey         string                  `json:"steam_api_key,omitempty"`
	SteamGridDBAPIKey   string                  `json:"steamgriddb_api_key,omitempty"`
	SteamID             string                  `json:"steam_id,omitempty"`
	ExportFolder                   string `json:"export_folder,omitempty"`
	BackupFolder                   string `json:"backup_folder,omitempty"`
	EditScratchFolder              string `json:"edit_scratch_folder,omitempty"`
	DefaultVideoDescription        string `json:"default_video_description,omitempty"`
	LegacyDevThumbnailImportDone   bool   `json:"legacy_dev_thumbnail_import_done,omitempty"`
}

// initConfig loads config.json from %AppData%/AmonHen/
func (a *App) initConfig() {
	// Try to load .env first for dev/global vars
	godotenv.Load() // ignore error if .env doesn't exist

	base, err := os.UserConfigDir()
	if err != nil {
		base = os.TempDir()
	}
	dir := filepath.Join(base, appDirName())
	os.MkdirAll(dir, 0755)
	a.configPath = filepath.Join(dir, "config.json")

	canonicalMalformed := false
	data, err := os.ReadFile(a.configPath)
	if err == nil {
		if unmarshalErr := json.Unmarshal(data, &a.config); unmarshalErr != nil {
			canonicalMalformed = true
			appLog("[Config] Error parsing config.json: %v", unmarshalErr)
		} else {
			appLog("[Config] Loaded configuration from %s", a.configPath)
		}
	} else {
		appLog("[Config] No existing config found or error reading (using defaults): %v", err)
	}

	if a.config.VideoGames == nil {
		a.config.VideoGames = make(map[string]string)
	}
	if a.config.GameProfiles == nil {
		a.config.GameProfiles = make(map[string]GameProfile)
	}
	if a.config.TagPlaylists == nil {
		a.config.TagPlaylists = make(map[string]string)
	}
	if a.config.TagPlaylistConfigs == nil {
		a.config.TagPlaylistConfigs = make(map[string]TagPlaylistConfig)
	}
	if !canonicalMalformed {
		legacyPath := filepath.Join(base, "AmonHen-Dev", "config.json")
		if importErr := a.importLegacyDevThumbnailSettings(a.configPath, legacyPath); importErr != nil {
			appLog("[Config] Legacy dev thumbnail import warning: %v", importErr)
		}
	}
	for tag, plId := range a.config.TagPlaylists {
		if _, exists := a.config.TagPlaylistConfigs[tag]; !exists {
			a.config.TagPlaylistConfigs[tag] = TagPlaylistConfig{
				VodPlaylistID: plId,
			}
		}
	}

	a.migrateLegacyPrivacy()
	a.migrateThumbnailVariants()

	// Hardcode default profile and modes for League of Legends
	if lol, ok := a.config.GameProfiles["League of Legends"]; ok {
		if len(lol.Modes) == 0 {
			lol.Modes = []string{"Summoner's Rift", "ARAM: Mayhem", "ARAM", "URF", "One for All", "Ultimate Spellbook"}
			a.config.GameProfiles["League of Legends"] = lol
		}
	} else {
		a.config.GameProfiles["League of Legends"] = GameProfile{
			Type:          "multiplayer",
			TitleTemplate: "{event} - {gamemode} - {date}",
			Modes:         []string{"Summoner's Rift", "ARAM: Mayhem", "ARAM", "URF", "One for All", "Ultimate Spellbook"},
		}
	}

	// Fallback to .env if config.json is missing these
	if a.config.YouTubeClientID == "" {
		a.config.YouTubeClientID = os.Getenv("client_id")
		if a.config.YouTubeClientID != "" {
			appLog("[Config] YouTube Client ID loaded from .env")
		}
	}
	if a.config.YouTubeClientSecret == "" {
		a.config.YouTubeClientSecret = os.Getenv("client_secret")
		if a.config.YouTubeClientSecret != "" {
			appLog("[Config] YouTube Client Secret loaded from .env")
		}
	}
	if a.config.SteamAPIKey == "" {
		a.config.SteamAPIKey = os.Getenv("STEAM_API_KEY")
		if a.config.SteamAPIKey != "" {
			appLog("[Config] Steam API Key loaded from .env")
		}
	}
}

// saveConfig persists the current config to disk
func (a *App) saveConfig() error {
	if a.configPath == "" {
		return nil
	}
	a.configMu.RLock()
	data, err := json.MarshalIndent(a.config, "", "  ")
	a.configMu.RUnlock()
	if err != nil {
		appLog("[Config] Failed to serialize config: %v", err)
		return err
	}
	if writeErr := os.WriteFile(a.configPath, data, 0644); writeErr != nil {
		appLog("[Config] Failed to write config to disk: %v", writeErr)
		return writeErr
	}
	// Avoid logging every single save since it might be noisy, 
	// but we log errors above.
	return nil
}

// LoadConfig returns the current app configuration to the frontend
func (a *App) LoadConfig() Config {
	a.configMu.RLock()
	data, _ := json.Marshal(a.config)
	a.configMu.RUnlock()

	var copy Config
	json.Unmarshal(data, &copy)
	return copy
}

// SaveFolders persists the full folder list
func (a *App) SaveFolders(folders []string) error {
	a.config.Folders = folders
	if err := a.saveConfig(); err != nil {
		return err
	}
	a.startWatcher() // restart watcher to pick up new folder list
	return nil
}

// AddFolder opens a native folder picker, adds the chosen folder, and saves
func (a *App) AddFolder() (string, error) {
	dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Add video folder",
	})
	if err != nil || dir == "" {
		return "", err
	}
	for _, f := range a.config.Folders {
		if f == dir {
			return dir, nil // already present
		}
	}
	a.config.Folders = append(a.config.Folders, dir)
	if err := a.saveConfig(); err != nil {
		return dir, err
	}
	a.startWatcher() // restart watcher to include the new folder
	return dir, nil
}

// RemoveFolder removes a folder from the saved list
func (a *App) RemoveFolder(path string) error {
	updated := []string{}
	for _, f := range a.config.Folders {
		if f != path {
			updated = append(updated, f)
		}
	}
	a.config.Folders = updated
	return a.saveConfig()
}

// SetVideosPlaylist assigns a playlist ID and title to multiple videos and saves the config
func (a *App) SetVideosPlaylist(paths []string, playlistId string, playlistTitle string) error {
	a.configMu.Lock()
	if a.config.VideoMetadata == nil {
		a.config.VideoMetadata = make(map[string]VideoMeta)
	}
	for _, p := range paths {
		meta := a.config.VideoMetadata[p]
		meta.PlaylistID = playlistId
		meta.PlaylistTitle = playlistTitle
		a.config.VideoMetadata[p] = meta
	}
	a.configMu.Unlock()
	return a.saveConfig()
}

// SetVideoGames updates the game tag for multiple video paths and saves the config
func (a *App) SetVideoGames(paths []string, game string, event string, gameMode string, customVars map[string]string) error {
	a.configMu.Lock()
	if a.config.VideoGames == nil {
		a.config.VideoGames = make(map[string]string)
	}
	if a.config.VideoMetadata == nil {
		a.config.VideoMetadata = make(map[string]VideoMeta)
	}

	for _, p := range paths {
		prevMeta := a.config.VideoMetadata[p]
		tagChanged := prevMeta.Game != game

		if game == "" {
			delete(a.config.VideoGames, p)
			meta := a.config.VideoMetadata[p]
			meta.Game = ""
			meta.Event = ""
			meta.GameMode = ""
			meta.CustomVars = nil
			meta.YouTubeTitle = "" // Force re-generation
			meta.Episode = 0       // Reset so it is recalculated under the new tag
			a.config.VideoMetadata[p] = meta
		} else {
			a.config.VideoGames[p] = game
			meta := a.config.VideoMetadata[p]
			meta.Game = game
			// When using bulk action, we always want to apply the provided event and gameMode.
			meta.Event = event
			meta.GameMode = gameMode
			if customVars != nil {
				meta.CustomVars = make(map[string]string)
				for k, v := range customVars {
					meta.CustomVars[k] = v
				}
			} else {
				meta.CustomVars = nil
			}
			meta.YouTubeTitle = "" // Force re-generation so it gets the new tag + episode
			if tagChanged {
				meta.Episode = 0
				// Auto-assign playlist if linked
				cType := a.resolveContentType(meta, p)
				if plId := a.resolveTagPlaylist(game, cType); plId != "" && plId != "none" {
					meta.PlaylistID = plId
				}
			}
			a.config.VideoMetadata[p] = meta
		}

		// Also wipe the stale game_tag / episode columns in yt_videos so that
		// episodeCountForTag does not count this file under the old tag anymore.
		if tagChanged && a.db != nil {
			a.db.mu.Lock()
			a.db.conn.Exec(
				`UPDATE yt_videos SET game_tag = ?, episode = NULL WHERE local_file = ?`,
				game, p,
			)
			a.db.mu.Unlock()
		}
	}
	a.configMu.Unlock()

	// After updating config, check if any videos need to be added to YouTube playlists
	for _, p := range paths {
		meta := a.config.VideoMetadata[p]
		if meta.Game != "" && meta.YouTubeID != "" && meta.PlaylistID != "" {
			go func(ytId, plId string) {
				a.AddVideoToPlaylist(plId, ytId)
			}(meta.YouTubeID, meta.PlaylistID)
		}
	}

	return a.saveConfig()
}

// SetTagPlaylist links a game tag to a YouTube playlist ID and retroactively updates existing videos.
func (a *App) SetTagPlaylist(tag string, playlistID string) error {
	if tag == "" {
		return fmt.Errorf("tag cannot be empty")
	}
	a.configMu.Lock()
	if a.config.TagPlaylists == nil {
		a.config.TagPlaylists = make(map[string]string)
	}
	a.config.TagPlaylists[tag] = playlistID
	if a.config.TagPlaylistConfigs == nil {
		a.config.TagPlaylistConfigs = make(map[string]TagPlaylistConfig)
	}
	cfg := a.config.TagPlaylistConfigs[tag]
	cfg.VodPlaylistID = playlistID
	a.config.TagPlaylistConfigs[tag] = cfg
	a.configMu.Unlock()
	
	err := a.saveConfig()
	if err != nil {
		return err
	}

	// Retroactively update existing videos
	// Run in goroutine to not block UI
	go func() {
		// Find all videos with this tag
		a.db.mu.Lock()
		rows, dbErr := a.db.conn.Query("SELECT id FROM yt_videos WHERE game_tag = ?", tag)
		if dbErr != nil {
			a.db.mu.Unlock()
			appLog("[SetTagPlaylist] DB error finding videos: %v", dbErr)
			return
		}
		
		var videoIDs []string
		for rows.Next() {
			var vid string
			if err := rows.Scan(&vid); err == nil {
				videoIDs = append(videoIDs, vid)
			}
		}
		rows.Close()
		a.db.mu.Unlock()

		if len(videoIDs) > 0 {
			appLog("[SetTagPlaylist] Retroactively adding %d videos to playlist %s", len(videoIDs), playlistID)
			for _, vid := range videoIDs {
				_ = a.AddVideoToPlaylist(playlistID, vid)
			}
		}
	}()

	return nil
}

// SetTagPlaylistConfig updates both VOD and Clip playlist IDs for a given tag.
func (a *App) SetTagPlaylistConfig(tag string, vodPlaylistID string, clipPlaylistID string) error {
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return fmt.Errorf("tag cannot be empty")
	}
	a.configMu.Lock()
	if a.config.TagPlaylistConfigs == nil {
		a.config.TagPlaylistConfigs = make(map[string]TagPlaylistConfig)
	}
	if a.config.TagPlaylists == nil {
		a.config.TagPlaylists = make(map[string]string)
	}

	canonicalKey := cleanTag
	for k := range a.config.TagPlaylistConfigs {
		if strings.EqualFold(k, cleanTag) {
			canonicalKey = k
			break
		}
	}

	existing := a.config.TagPlaylistConfigs[canonicalKey]
	existing.VodPlaylistID = vodPlaylistID
	existing.ClipPlaylistID = clipPlaylistID
	a.config.TagPlaylistConfigs[canonicalKey] = existing
	// Keep TagPlaylists backward compatible with VOD playlist
	a.config.TagPlaylists[canonicalKey] = vodPlaylistID
	a.configMu.Unlock()

	if err := a.saveConfig(); err != nil {
		return err
	}
	if _, err := a.BackfillGameTagsFromPlaylists(); err != nil {
		appLog("[SetTagPlaylistConfig] Error backfilling game tags from playlists: %v", err)
	}
	return nil
}

// stageTagThumbnailArtwork validates and copies a local custom artwork path into
// the managed artwork directory, returning the updated config and rollback metadata.
func (a *App) stageTagThumbnailArtwork(thumbConfig TagThumbnailConfig) (TagThumbnailConfig, string, bool, error) {
	customPath := strings.TrimSpace(thumbConfig.CustomImagePath)
	if customPath == "" {
		return thumbConfig, "", false, nil
	}
	if strings.HasPrefix(strings.ToLower(customPath), "blob:") {
		return thumbConfig, "", false, fmt.Errorf("temporary browser image (blob:) cannot be saved; please reselect a local JPG, PNG, or WebP file")
	}
	if isPortableArtworkURL(customPath) {
		return thumbConfig, "", false, nil
	}
	destPath, created, err := a.importTagThumbnailArtworkToDir(a.configPath, customPath)
	if err != nil {
		return thumbConfig, "", false, err
	}
	thumbConfig.CustomImagePath = destPath
	return thumbConfig, destPath, created, nil
}

// SetTagThumbnailConfig updates the automated thumbnail template configuration for a given tag.
func (a *App) SetTagThumbnailConfig(tag string, thumbConfig TagThumbnailConfig) error {
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return fmt.Errorf("tag cannot be empty")
	}

	thumbConfig, stagedAsset, stagedCreated, err := a.stageTagThumbnailArtwork(thumbConfig)
	if err != nil {
		return err
	}

	a.configMu.Lock()
	snapshot := a.config
	snapshot.TagPlaylistConfigs = maps.Clone(a.config.TagPlaylistConfigs)
	if snapshot.TagPlaylistConfigs == nil {
		snapshot.TagPlaylistConfigs = make(map[string]TagPlaylistConfig)
	}

	canonicalKey := cleanTag
	if existingKey, ok := findTagKeyCaseInsensitive(snapshot.TagPlaylistConfigs, cleanTag); ok {
		canonicalKey = existingKey
	}

	existing := snapshot.TagPlaylistConfigs[canonicalKey]
	applyThumbnailConfigWrite(&existing, thumbConfig, time.Now().UTC().Format(time.RFC3339))
	snapshot.TagPlaylistConfigs[canonicalKey] = existing

	if err := writeConfigFileAtomic(a.configPath, snapshot); err != nil {
		a.configMu.Unlock()
		if stagedCreated && stagedAsset != "" {
			_ = os.Remove(stagedAsset)
		}
		return err
	}

	a.config.TagPlaylistConfigs = snapshot.TagPlaylistConfigs
	a.configMu.Unlock()
	return nil
}

// isTagThumbnailConfigSaved reports whether a thumbnail config contains any persisted user customization.
func isTagThumbnailConfigSaved(cfg TagThumbnailConfig) bool {
	if cfg.Enabled {
		return true
	}
	if strings.TrimSpace(cfg.SourceType) != "" ||
		strings.TrimSpace(cfg.SteamAssetType) != "" ||
		strings.TrimSpace(cfg.CustomImagePath) != "" ||
		strings.TrimSpace(cfg.LogoSourceType) != "" ||
		strings.TrimSpace(cfg.LogoImagePath) != "" ||
		strings.TrimSpace(cfg.EpisodePosition) != "" ||
		strings.TrimSpace(cfg.EpisodeFormat) != "" ||
		strings.TrimSpace(cfg.FontColor) != "" ||
		strings.TrimSpace(cfg.FontFamily) != "" {
		return true
	}
	return cfg.ImageFraming != nil || cfg.EpisodeLayout != nil || cfg.Logo != nil || cfg.Title != nil
}

func isPortableArtworkURL(raw string) bool {
	lower := strings.ToLower(strings.TrimSpace(raw))
	return strings.HasPrefix(lower, "http://") ||
		strings.HasPrefix(lower, "https://") ||
		strings.HasPrefix(lower, "data:") ||
		strings.HasPrefix(raw, "/cache/")
}

// findTagKeyCaseInsensitive finds an exact match first, otherwise the lexicographically first
// equal-fold trimmed match in the provided map keys.
func findTagKeyCaseInsensitive(configs map[string]TagPlaylistConfig, cleanTag string) (string, bool) {
	if configs == nil {
		return "", false
	}
	if _, ok := configs[cleanTag]; ok {
		return cleanTag, true
	}
	var matches []string
	for k := range configs {
		if strings.EqualFold(strings.TrimSpace(k), cleanTag) {
			matches = append(matches, k)
		}
	}
	if len(matches) == 0 {
		return "", false
	}
	sort.Strings(matches)
	return matches[0], true
}

// GetTagPlaylistConfig returns the TagPlaylistConfig for a tag.
func (a *App) GetTagPlaylistConfig(tag string) TagPlaylistConfig {
	a.configMu.RLock()
	defer a.configMu.RUnlock()
	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		return TagPlaylistConfig{}
	}
	if a.config.TagPlaylistConfigs != nil {
		if primaryKey, found := findTagKeyCaseInsensitive(a.config.TagPlaylistConfigs, cleanTag); found {
			return mergeAliasThumbnailVariants(a.config.TagPlaylistConfigs, primaryKey, cleanTag)
		}
	}
	if a.config.TagPlaylists != nil {
		if plId, ok := a.config.TagPlaylists[cleanTag]; ok {
			return TagPlaylistConfig{VodPlaylistID: plId}
		}
		var matches []string
		for k := range a.config.TagPlaylists {
			if strings.EqualFold(strings.TrimSpace(k), cleanTag) {
				matches = append(matches, k)
			}
		}
		if len(matches) > 0 {
			sort.Strings(matches)
			return TagPlaylistConfig{VodPlaylistID: a.config.TagPlaylists[matches[0]]}
		}
	}
	return TagPlaylistConfig{}
}

// resolveContentType determines whether a video is a "clip" or "vod".
// Explicit manual override wins. Otherwise auto-detects: duration < 120s => "clip", else "vod".
func (a *App) resolveContentType(meta VideoMeta, path string) string {
	if meta.ContentType == "clip" || meta.ContentType == "vod" {
		return meta.ContentType
	}
	dur := meta.DurationSecs
	if dur <= 0 && path != "" {
		if d, err := a.GetVideoDuration(path); err == nil && d > 0 {
			dur = int(d)
		}
	}
	if dur > 0 && dur < 120 {
		return "clip"
	}
	return "vod"
}

// resolveTagPlaylist returns the playlist ID mapped to the given game tag and content type ("vod" or "clip").
func (a *App) resolveTagPlaylist(tag string, contentType string) string {
	return resolveTagPlaylistFromMaps(a.config.TagPlaylistConfigs, a.config.TagPlaylists, tag, contentType)
}

func resolveTagPlaylistFromMaps(
	tagPlaylistConfigs map[string]TagPlaylistConfig,
	tagPlaylists map[string]string,
	tag string,
	contentType string,
) string {
	if tag == "" {
		return ""
	}
	if tagPlaylistConfigs != nil {
		if cfg, ok := tagPlaylistConfigs[tag]; ok {
			if contentType == "clip" {
				return cfg.ClipPlaylistID
			}
			if cfg.VodPlaylistID != "" {
				return cfg.VodPlaylistID
			}
		}
	}
	if contentType != "clip" && tagPlaylists != nil {
		return tagPlaylists[tag]
	}
	return ""
}

// SetVideoContentType sets the manual override for content type ("vod", "clip", or "" for auto).
func (a *App) SetVideoContentType(path string, contentType string) error {
	a.configMu.Lock()
	if a.config.VideoMetadata == nil {
		a.config.VideoMetadata = make(map[string]VideoMeta)
	}
	meta := a.config.VideoMetadata[path]
	meta.ContentType = contentType

	resolved := a.resolveContentType(meta, path)
	if meta.Game != "" {
		plId := a.resolveTagPlaylist(meta.Game, resolved)
		if plId != "" && plId != "none" {
			meta.PlaylistID = plId
		}
		if resolved == "clip" {
			meta.Episode = 0
		}
		meta.YouTubeTitle = "" // force re-generation
	}
	a.config.VideoMetadata[path] = meta
	a.configMu.Unlock()
	return a.saveConfig()
}

// SetVideosContentType sets the manual override for multiple videos.
func (a *App) SetVideosContentType(paths []string, contentType string) error {
	a.configMu.Lock()
	if a.config.VideoMetadata == nil {
		a.config.VideoMetadata = make(map[string]VideoMeta)
	}
	for _, p := range paths {
		meta := a.config.VideoMetadata[p]
		meta.ContentType = contentType

		resolved := a.resolveContentType(meta, p)
		if meta.Game != "" {
			plId := a.resolveTagPlaylist(meta.Game, resolved)
			if plId != "" && plId != "none" {
				meta.PlaylistID = plId
			}
			if resolved == "clip" {
				meta.Episode = 0
			}
			meta.YouTubeTitle = "" // force re-generation
		}
		a.config.VideoMetadata[p] = meta
	}
	a.configMu.Unlock()
	return a.saveConfig()
}

// GetAllGameTags returns a list of unique game tags from both configuration and database.
func (a *App) GetAllGameTags() ([]string, error) {
	tagSet := make(map[string]bool)

	// From Config
	a.configMu.Lock()
	for tag := range a.config.TagPlaylists {
		if tag != "" {
			tagSet[tag] = true
		}
	}
	a.configMu.Unlock()

	// From DB
	a.db.mu.Lock()
	defer a.db.mu.Unlock()
	rows, err := a.db.conn.Query("SELECT DISTINCT game_tag FROM yt_videos WHERE game_tag IS NOT NULL AND game_tag != ''")
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err == nil && t != "" {
			tagSet[t] = true
		}
	}

	var result []string
	for t := range tagSet {
		result = append(result, t)
	}
	return result, nil
}

// migrateLegacyPrivacy clears legacy implicit "unlisted" privacy on unuploaded videos
// so they dynamically inherit the user's active defaultVideoPrivacy.
func (a *App) migrateLegacyPrivacy() {
	if a.config.VideoMetadata == nil {
		return
	}
	for p, meta := range a.config.VideoMetadata {
		if meta.YouTubeID == "" && !meta.PrivacyOverride && meta.Privacy == "unlisted" {
			meta.Privacy = ""
			a.config.VideoMetadata[p] = meta
		}
	}
}

// SaveVideoMetadata updates all metadata for a specific video and saves the config
func (a *App) SaveVideoMetadata(path string, game string, ytTitle string, desc string, privacy string, playlistId string, episode int, event string, gameMode string, customVars map[string]string) error {
	a.configMu.Lock()
	if a.config.VideoGames == nil {
		a.config.VideoGames = make(map[string]string)
	}
	if a.config.VideoMetadata == nil {
		a.config.VideoMetadata = make(map[string]VideoMeta)
	}

	prevMeta := a.config.VideoMetadata[path]
	tagChanged := prevMeta.Game != game

	if game == "" {
		delete(a.config.VideoGames, path)
	} else {
		a.config.VideoGames[path] = game
		// Auto-assign playlist if tag changed and we have a linked playlist (and user didn't explicitly override it with another playlist right now)
		if tagChanged && playlistId == prevMeta.PlaylistID {
			cType := a.resolveContentType(prevMeta, path)
			if plId := a.resolveTagPlaylist(game, cType); plId != "" && plId != "none" {
				playlistId = plId
			}
		}
	}

	override := prevMeta.PrivacyOverride
	if prevMeta.YouTubeID == "" {
		override = (privacy != "")
	}

	a.config.VideoMetadata[path] = VideoMeta{
		Game:            game,
		YouTubeTitle:    ytTitle,
		Description:     desc,
		Privacy:         privacy,
		PrivacyOverride: override,
		PlaylistID:      playlistId,
		Episode:         episode,
		DurationSecs:    prevMeta.DurationSecs,
		Event:           event,
		GameMode:        gameMode,
		CustomVars:      customVars,
		ContentType:     prevMeta.ContentType,
	}
	// Copy YouTubeID from prevMeta so we don't lose it
	meta := a.config.VideoMetadata[path]
	meta.YouTubeID = prevMeta.YouTubeID
	a.config.VideoMetadata[path] = meta
	a.configMu.Unlock()

	if game != "" && meta.YouTubeID != "" && meta.PlaylistID != "" {
		go func(ytId, plId string) {
			a.AddVideoToPlaylist(plId, ytId)
		}(meta.YouTubeID, meta.PlaylistID)
	}

	return a.saveConfig()
}

// GetFolderSettings returns settings for a specific folder.
func (a *App) GetFolderSettings(folder string) FolderConfig {
	if a.config.FolderSettings == nil {
		return FolderConfig{}
	}
	return a.config.FolderSettings[folder]
}

// SaveFolderSettings saves settings for a specific folder.
func (a *App) SaveFolderSettings(folder string, cfg FolderConfig) error {
	if a.config.FolderSettings == nil {
		a.config.FolderSettings = make(map[string]FolderConfig)
	}
	a.config.FolderSettings[folder] = cfg
	return a.saveConfig()
}

// GetWatchFolderEnabled returns whether automatic folder watching is enabled.
func (a *App) GetWatchFolderEnabled() bool {
	return a.config.WatchFolderEnabled
}

// SetWatchFolderEnabled enables or disables automatic folder watching and restarts the watcher.
func (a *App) SetWatchFolderEnabled(enabled bool) error {
	a.config.WatchFolderEnabled = enabled
	if err := a.saveConfig(); err != nil {
		return err
	}
	a.startWatcher()
	return nil
}

// SaveGameProfile saves a game profile
func (a *App) SaveGameProfile(game string, profile GameProfile) error {
	a.configMu.Lock()
	if a.config.GameProfiles == nil {
		a.config.GameProfiles = make(map[string]GameProfile)
	}
	a.config.GameProfiles[game] = profile
	a.configMu.Unlock()
	return a.saveConfig()
}

// DeleteGameProfile deletes a game profile
func (a *App) DeleteGameProfile(game string) error {
	a.configMu.Lock()
	if a.config.GameProfiles != nil {
		delete(a.config.GameProfiles, game)
	}
	a.configMu.Unlock()
	return a.saveConfig()
}

// SaveRecentFieldValues persists the recent field values for autocomplete caching
func (a *App) SaveRecentFieldValues(values map[string][]string) error {
	a.configMu.Lock()
	a.config.RecentFieldValues = values
	a.configMu.Unlock()
	return a.saveConfig()
}

// SetTitleSeparator updates the separator used in auto-generated YouTube titles.
// An empty string resets it to the default " - ".
func (a *App) SetTitleSeparator(sep string) error {
	a.configMu.Lock()
	a.config.TitleSeparator = sep
	a.configMu.Unlock()
	return a.saveConfig()
}

// SetDefaultVideoDescription updates the default YouTube description template in config.
func (a *App) SetDefaultVideoDescription(desc string) error {
	a.configMu.Lock()
	a.config.DefaultVideoDescription = desc
	a.configMu.Unlock()
	return a.saveConfig()
}

// titleSep returns the configured separator, falling back to " - ".
func (a *App) titleSep() string {
	if s := a.config.TitleSeparator; s != "" {
		return s
	}
	return " - "
}

// GetEditScratchFolder returns the configured scratch folder path, or "" when unset.
func (a *App) GetEditScratchFolder() string {
	a.configMu.RLock()
	defer a.configMu.RUnlock()
	return a.config.EditScratchFolder
}

// SetEditScratchFolder validates and persists an optional local directory for
// temporary video edit renders. An empty string clears the setting.
func (a *App) SetEditScratchFolder(folder string) error {
	trimmed := strings.TrimSpace(folder)
	if trimmed != "" {
		verified, err := verifyRealNonRedirectedDir(trimmed)
		if err != nil {
			return err
		}
		if isEditInternal(verified) {
			return fmt.Errorf("edit scratch folder cannot be inside %s", reservedEditDirName)
		}
		trimmed = verified
	}

	a.configMu.Lock()
	a.config.EditScratchFolder = trimmed
	a.configMu.Unlock()
	return a.saveConfig()
}

// SelectEditScratchFolder opens a native OS folder picker to choose a scratch directory.
func (a *App) SelectEditScratchFolder() (string, error) {
	dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title:            "Select edit scratch folder",
		DefaultDirectory: a.GetEditScratchFolder(),
	})
	if err != nil || dir == "" {
		return "", err
	}
	return dir, nil
}

