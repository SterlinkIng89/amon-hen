package backend

import (
	"database/sql"
	"fmt"
	"math"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

/*
Local Recording to Game Mapping (documented from LocalRecordingActivity.tsx & scanner.go):
- Local recordings are discovered by scanning configured directories (`Config.Folders`) via
  `App.GetVideosFromFolders(folders)` (respecting `FolderSettings.Recursive` and `MaxDurationSecs`).
  Folder names themselves are NOT used to infer a game.
- Each `VideoFile` resolves its game tag from:
  1. `Config.VideoMetadata[path].Game` (explicitly tagged on the local file).
  2. `yt_videos.game_tag` when `yt_videos.local_file` matches `path` or `filepath.Base(path)`.
  3. `Config.VideoGames[path]` (legacy path-to-game map).
  4. `VideoFile.YouTubeTitle` prefix before " - " / " — " / " | " (matching `resolveSessionGameName`
     in `LocalRecordingActivity.tsx`), ignoring purely numeric/date/punctuation prefixes.
- The resolved game tag (or title) is then mapped to a Steam `appid` via `suggestionLookupData`:
  1. Unique binding in `steam_app_cache` (`game_name` -> `app_id`).
  2. Unique exact title match in the Steam catalog (`steam_tier_catalog`, `steam_games`, etc.).
  3. For untagged titles following `<Game> - <date> ...`, `deriveGameFromVideoTitle`.
- In `GetSteamGameRecordings`, local files already linked to a synced YouTube video (`YouTubeID`
  or matching `yt_videos.local_file`) are deduplicated in favor of the `"youtube"` entry,
  matching `isLocalAlreadyInYt` in `LocalRecordingActivity.tsx`.
*/

// SteamPlaySignal represents combined recent play activity for a Steam game
// across Steam two-week playtime, YouTube videos, and local recordings.
type SteamPlaySignal struct {
	AppID                 int    `json:"appid"`
	Name                  string `json:"name"`
	Playtime2WeeksMinutes int    `json:"playtime2WeeksMinutes"`
	LastYoutubeVideoAt    string `json:"lastYoutubeVideoAt"`
	LastLocalRecordingAt  string `json:"lastLocalRecordingAt"`
	LastActivityAt        string `json:"lastActivityAt"`
}

// SteamGameRecording represents a single YouTube video or local recording for a game.
type SteamGameRecording struct {
	Source          string `json:"source"`
	Title           string `json:"title"`
	Ref             string `json:"ref"`
	RecordedAt      string `json:"recordedAt"`
	DurationSeconds int    `json:"durationSeconds"`
}

type signalYouTubeRow struct {
	id          string
	title       string
	rawTag      string
	publishedAt string
	duration    string
	localFile   string
}

type signalSteamRow struct {
	appID          int
	name           string
	playtime2Weeks int
	rtimeLastPlay  int64
}

type signalAccumulator struct {
	appID                 int
	name                  string
	playtime2WeeksMinutes int
	lastSteamAt           time.Time
	lastYoutubeAt         time.Time
	lastLocalAt           time.Time
	lastActivityAt        time.Time
}

func (acc *signalAccumulator) bumpActivity(t time.Time) {
	if !t.IsZero() && t.After(acc.lastActivityAt) {
		acc.lastActivityAt = t
	}
}

var nonGamePrefixRegex = regexp.MustCompile(`^[\d\s_./:-]+$`)

func deriveGameFromVideoTitle(title string, data *suggestionLookupData) (string, int) {
	gameName := extractGameTitleFromVideo(title, "")
	if gameName == "" || nonGamePrefixRegex.MatchString(gameName) || data == nil {
		return gameName, 0
	}

	foldedName := strings.ToLower(strings.TrimSpace(gameName))
	if cacheIDs := data.cacheBindingsByTag[foldedName]; len(cacheIDs) == 1 {
		return gameName, cacheIDs[0]
	}
	if catalogIDs := data.catalogAppIDsByTitle[foldedName]; len(catalogIDs) == 1 {
		return gameName, catalogIDs[0]
	}
	return gameName, 0
}

func loadAllConfirmedEvidenceAppIDs(conn *sql.DB) (map[string]int, error) {
	confirmed := make(map[string]int)
	rows, err := conn.Query(`SELECT source_key, appid FROM steam_year_evidence`)
	if err != nil {
		return nil, fmt.Errorf("failed to query steam_year_evidence: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var sk string
		var appID int
		if err := rows.Scan(&sk, &appID); err != nil {
			return nil, fmt.Errorf("failed to scan steam_year_evidence: %w", err)
		}
		if appID > 0 && sk != "" {
			confirmed[sk] = appID
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate steam_year_evidence: %w", err)
	}
	return confirmed, nil
}

func loadSignalYouTubeRows(conn *sql.DB) ([]signalYouTubeRow, error) {
	rows, err := conn.Query(`
		SELECT id, COALESCE(title, ''), COALESCE(game_tag, ''), COALESCE(published_at, ''), COALESCE(duration, ''), COALESCE(local_file, '')
		FROM yt_videos
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query yt_videos: %w", err)
	}
	defer rows.Close()

	var result []signalYouTubeRow
	for rows.Next() {
		var r signalYouTubeRow
		if err := rows.Scan(&r.id, &r.title, &r.rawTag, &r.publishedAt, &r.duration, &r.localFile); err != nil {
			return nil, fmt.Errorf("failed to scan yt_video: %w", err)
		}
		result = append(result, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate yt_videos: %w", err)
	}
	return result, nil
}

func resolveYouTubeVideoAppID(
	row signalYouTubeRow,
	snap suggestionConfigSnapshot,
	data *suggestionLookupData,
	confirmedEvidence map[string]int,
) int {
	sourceKey := "youtube:" + row.id
	if appID, ok := confirmedEvidence[sourceKey]; ok && appID > 0 {
		return appID
	}

	trimmedTag := strings.TrimSpace(row.rawTag)
	if trimmedTag != "" {
		return resolveAppIDForTag(strings.ToLower(trimmedTag), sourceKey, confirmedEvidence, data)
	}

	plTagByFolded := make(map[string]string)
	for _, plID := range data.videoPlaylists[row.id] {
		for _, plTag := range snap.playlistToTags[plID] {
			folded := strings.ToLower(strings.TrimSpace(plTag))
			if folded != "" {
				plTagByFolded[folded] = strings.TrimSpace(plTag)
			}
		}
	}
	if len(plTagByFolded) == 1 {
		for folded := range plTagByFolded {
			if appID := resolveAppIDForTag(folded, sourceKey, confirmedEvidence, data); appID > 0 {
				return appID
			}
		}
	}

	_, derivedAppID := deriveGameFromVideoTitle(row.title, data)
	return derivedAppID
}

func resolveLocalVideoAppID(v VideoFile, videoGames map[string]string, data *suggestionLookupData) int {
	gameTag := strings.TrimSpace(v.Game)
	if gameTag == "" && videoGames != nil {
		gameTag = strings.TrimSpace(videoGames[v.Path])
	}
	if gameTag == "" && strings.TrimSpace(v.YouTubeTitle) != "" {
		candidate := extractGameTitleFromVideo(v.YouTubeTitle, "")
		if candidate != "" && !nonGamePrefixRegex.MatchString(candidate) {
			gameTag = candidate
		}
	}
	if gameTag != "" {
		if appID := resolveAppIDForTag(strings.ToLower(gameTag), "", nil, data); appID > 0 {
			return appID
		}
	}
	if strings.TrimSpace(v.YouTubeTitle) != "" {
		_, derivedAppID := deriveGameFromVideoTitle(v.YouTubeTitle, data)
		return derivedAppID
	}
	return 0
}

func (a *App) snapshotFoldersAndVideoGames() ([]string, map[string]string) {
	a.configMu.RLock()
	defer a.configMu.RUnlock()

	folders := make([]string, len(a.config.Folders))
	copy(folders, a.config.Folders)

	videoGames := make(map[string]string, len(a.config.VideoGames))
	for k, v := range a.config.VideoGames {
		videoGames[k] = v
	}
	return folders, videoGames
}

type activitySignalInputs struct {
	snap              suggestionConfigSnapshot
	videoGames        map[string]string
	data              *suggestionLookupData
	confirmedEvidence map[string]int
	ytRows            []signalYouTubeRow
	steamGames        []signalSteamRow
	localVideos       []VideoFile
}

func (a *App) loadActivitySignalInputs(includeSteam bool) (*activitySignalInputs, error) {
	snap := a.snapshotSuggestionConfig()
	folders, videoGames := a.snapshotFoldersAndVideoGames()

	data, confirmedEvidence, ytRows, steamGames, err := a.readActivitySignalDB(snap, includeSteam)
	if err != nil {
		return nil, err
	}

	var localVideos []VideoFile
	if len(folders) > 0 {
		localVideos, _ = a.GetVideosFromFolders(folders)
	}

	return &activitySignalInputs{
		snap:              snap,
		videoGames:        videoGames,
		data:              data,
		confirmedEvidence: confirmedEvidence,
		ytRows:            ytRows,
		steamGames:        steamGames,
		localVideos:       localVideos,
	}, nil
}

func (a *App) readActivitySignalDB(
	snap suggestionConfigSnapshot,
	includeSteam bool,
) (*suggestionLookupData, map[string]int, []signalYouTubeRow, []signalSteamRow, error) {
	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	data, err := loadSuggestionLookupData(a.db.conn, snap)
	if err != nil {
		return nil, nil, nil, nil, err
	}
	confirmedEvidence, err := loadAllConfirmedEvidenceAppIDs(a.db.conn)
	if err != nil {
		return nil, nil, nil, nil, err
	}
	ytRows, err := loadSignalYouTubeRows(a.db.conn)
	if err != nil {
		return nil, nil, nil, nil, err
	}

	var steamGames []signalSteamRow
	if includeSteam {
		steamRows, qErr := a.db.conn.Query(`
			SELECT appid, COALESCE(name, ''), COALESCE(playtime_2weeks, 0), COALESCE(rtime_last_played, 0)
			FROM steam_games
		`)
		if qErr != nil {
			return nil, nil, nil, nil, fmt.Errorf("failed to query steam_games: %w", qErr)
		}
		defer steamRows.Close()

		for steamRows.Next() {
			var r signalSteamRow
			if scanErr := steamRows.Scan(&r.appID, &r.name, &r.playtime2Weeks, &r.rtimeLastPlay); scanErr != nil {
				return nil, nil, nil, nil, fmt.Errorf("failed to scan steam_games: %w", scanErr)
			}
			steamGames = append(steamGames, r)
		}
		if rowsErr := steamRows.Err(); rowsErr != nil {
			return nil, nil, nil, nil, fmt.Errorf("failed to iterate steam_games: %w", rowsErr)
		}
	}

	return data, confirmedEvidence, ytRows, steamGames, nil
}

// GetSteamRecentlyPlayedSignals combines Steam two-week playtime, YouTube videos,
// and local recordings into a single list of recently played games within the last
// `days` days, sorted by lastActivityAt descending and excluding utility apps.
func (a *App) GetSteamRecentlyPlayedSignals(days int) ([]SteamPlaySignal, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}
	if days <= 0 {
		return nil, fmt.Errorf("days must be positive")
	}

	now := time.Now()
	cutoff := now.Add(-time.Duration(days) * 24 * time.Hour)

	inputs, err := a.loadActivitySignalInputs(true)
	if err != nil {
		return nil, err
	}
	snap := inputs.snap
	videoGames := inputs.videoGames
	data := inputs.data
	confirmedEvidence := inputs.confirmedEvidence
	ytRows := inputs.ytRows
	steamGames := inputs.steamGames
	localVideos := inputs.localVideos

	signals := make(map[int]*signalAccumulator)
	ensureAcc := func(appID int, fallbackName string) *signalAccumulator {
		if acc, ok := signals[appID]; ok {
			if acc.name == "" && fallbackName != "" {
				acc.name = fallbackName
			}
			return acc
		}
		name := strings.TrimSpace(data.catalogNamesByAppID[appID])
		if name == "" {
			name = strings.TrimSpace(fallbackName)
		}
		acc := &signalAccumulator{
			appID: appID,
			name:  name,
		}
		signals[appID] = acc
		return acc
	}

	// 1. Steam playtime_2weeks / rtime_last_played within window.
	steamMeta := make(map[int]signalSteamRow, len(steamGames))
	for _, g := range steamGames {
		steamMeta[g.appID] = g
		if g.appID <= 0 || isSteamUtilityApp(g.appID, g.name) {
			continue
		}
		var steamAt time.Time
		if g.rtimeLastPlay > 0 {
			t := time.Unix(g.rtimeLastPlay, 0)
			if !t.Before(cutoff) {
				steamAt = t
			}
		} else if g.playtime2Weeks > 0 && days >= 14 {
			// Steam's playtime_2weeks covers a 14-day window when no rtime_last_played is recorded.
			steamAt = now
		}
		if steamAt.IsZero() {
			continue
		}
		acc := ensureAcc(g.appID, g.name)
		acc.playtime2WeeksMinutes = g.playtime2Weeks
		if steamAt.After(acc.lastSteamAt) {
			acc.lastSteamAt = steamAt
		}
		acc.bumpActivity(steamAt)
	}

	// 2. YouTube video activity within window.
	for _, row := range ytRows {
		ytAt := resolveYouTubePlayedTime(row.title, row.publishedAt, time.Local)
		if ytAt.IsZero() || ytAt.Before(cutoff) {
			continue
		}
		appID := resolveYouTubeVideoAppID(row, snap, data, confirmedEvidence)
		if appID <= 0 {
			continue
		}
		name := data.catalogNamesByAppID[appID]
		if isSteamUtilityApp(appID, name) {
			continue
		}
		acc := ensureAcc(appID, row.rawTag)
		if meta, ok := steamMeta[appID]; ok && acc.playtime2WeeksMinutes == 0 {
			acc.playtime2WeeksMinutes = meta.playtime2Weeks
		}
		if ytAt.After(acc.lastYoutubeAt) {
			acc.lastYoutubeAt = ytAt
		}
		acc.bumpActivity(ytAt)
	}

	// 3. Local recording activity within window.
	for _, v := range localVideos {
		if v.ModTime <= 0 {
			continue
		}
		recAt := time.UnixMilli(v.ModTime)
		if recAt.Before(cutoff) {
			continue
		}
		appID := resolveLocalVideoAppID(v, videoGames, data)
		if appID <= 0 {
			continue
		}
		name := data.catalogNamesByAppID[appID]
		if isSteamUtilityApp(appID, name) {
			continue
		}
		acc := ensureAcc(appID, v.Game)
		if meta, ok := steamMeta[appID]; ok && acc.playtime2WeeksMinutes == 0 {
			acc.playtime2WeeksMinutes = meta.playtime2Weeks
		}
		if recAt.After(acc.lastLocalAt) {
			acc.lastLocalAt = recAt
		}
		acc.bumpActivity(recAt)
	}

	accs := make([]*signalAccumulator, 0, len(signals))
	for _, acc := range signals {
		if acc.lastActivityAt.IsZero() {
			continue
		}
		accs = append(accs, acc)
	}

	sort.Slice(accs, func(i, j int) bool {
		if !accs[i].lastActivityAt.Equal(accs[j].lastActivityAt) {
			return accs[i].lastActivityAt.After(accs[j].lastActivityAt)
		}
		return accs[i].appID < accs[j].appID
	})

	result := make([]SteamPlaySignal, 0, len(accs))
	for _, acc := range accs {
		sig := SteamPlaySignal{
			AppID:                 acc.appID,
			Name:                  acc.name,
			Playtime2WeeksMinutes: acc.playtime2WeeksMinutes,
			LastActivityAt:        acc.lastActivityAt.Format(time.RFC3339),
		}
		if !acc.lastYoutubeAt.IsZero() {
			sig.LastYoutubeVideoAt = acc.lastYoutubeAt.Format(time.RFC3339)
		}
		if !acc.lastLocalAt.IsZero() {
			sig.LastLocalRecordingAt = acc.lastLocalAt.Format(time.RFC3339)
		}
		result = append(result, sig)
	}

	return result, nil
}

// GetSteamGameRecordings returns all YouTube videos and unlinked local recordings
// mapped to the given Steam appID, sorted newest first.
func (a *App) GetSteamGameRecordings(appID int) ([]SteamGameRecording, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}
	if appID <= 0 {
		return nil, fmt.Errorf("invalid appID: %d", appID)
	}

	inputs, err := a.loadActivitySignalInputs(false)
	if err != nil {
		return nil, err
	}
	snap := inputs.snap
	videoGames := inputs.videoGames
	data := inputs.data
	confirmedEvidence := inputs.confirmedEvidence
	ytRows := inputs.ytRows
	localVideos := inputs.localVideos

	type recordingEntry struct {
		rec        SteamGameRecording
		recordedAt time.Time
	}

	ytIDSet := make(map[string]bool, len(ytRows))
	ytLocalFilesSet := make(map[string]bool, len(ytRows))
	var entries []recordingEntry

	for _, row := range ytRows {
		ytIDSet[row.id] = true
		if lf := strings.TrimSpace(row.localFile); lf != "" {
			ytLocalFilesSet[lf] = true
			ytLocalFilesSet[filepath.Base(lf)] = true
		}

		if resolveYouTubeVideoAppID(row, snap, data, confirmedEvidence) != appID {
			continue
		}

		recAt := resolveYouTubePlayedTime(row.title, row.publishedAt, time.Local)
		recAtStr := ""
		if !recAt.IsZero() {
			recAtStr = recAt.Format(time.RFC3339)
		}
		durSecs := int(math.Round(parseDurationToHours(row.duration) * 3600.0))

		entries = append(entries, recordingEntry{
			rec: SteamGameRecording{
				Source:          "youtube",
				Title:           row.title,
				Ref:             row.id,
				RecordedAt:      recAtStr,
				DurationSeconds: durSecs,
			},
			recordedAt: recAt,
		})
	}

	for _, v := range localVideos {
		// Deduplicate local recordings already represented by a synced YouTube video.
		if (v.YouTubeID != "" && ytIDSet[v.YouTubeID]) ||
			(v.Path != "" && ytLocalFilesSet[v.Path]) ||
			(v.Name != "" && ytLocalFilesSet[v.Name]) {
			continue
		}
		if resolveLocalVideoAppID(v, videoGames, data) != appID {
			continue
		}

		title := strings.TrimSpace(v.YouTubeTitle)
		if title == "" {
			title = v.Name
		}

		var recAt time.Time
		recAtStr := ""
		if v.ModTime > 0 {
			recAt = time.UnixMilli(v.ModTime)
			recAtStr = recAt.Format(time.RFC3339)
		}

		entries = append(entries, recordingEntry{
			rec: SteamGameRecording{
				Source:          "local",
				Title:           title,
				Ref:             v.Path,
				RecordedAt:      recAtStr,
				DurationSeconds: v.DurationSecs,
			},
			recordedAt: recAt,
		})
	}

	sort.Slice(entries, func(i, j int) bool {
		ti, tj := entries[i].recordedAt, entries[j].recordedAt
		if !ti.Equal(tj) {
			if ti.IsZero() {
				return false
			}
			if tj.IsZero() {
				return true
			}
			return ti.After(tj)
		}
		if entries[i].rec.Source != entries[j].rec.Source {
			return entries[i].rec.Source < entries[j].rec.Source
		}
		return entries[i].rec.Ref < entries[j].rec.Ref
	})

	result := make([]SteamGameRecording, 0, len(entries))
	for _, e := range entries {
		result = append(result, e.rec)
	}
	return result, nil
}
