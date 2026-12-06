package backend

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
)

// SteamYearSuggestion represents a reviewable annual played-game candidate
// derived from cached YouTube videos and existing game tags.
type SteamYearSuggestion struct {
	SourceKey     string   `json:"sourceKey"`
	VideoID       string   `json:"videoId"`
	Tag           string   `json:"tag"`
	TagOrigin     string   `json:"tagOrigin"`
	AppID         *int     `json:"appid"`
	GameName      string   `json:"gameName"`
	Title         string   `json:"title"`
	PublishedAt   string   `json:"publishedAt"`
	SuggestedYear *int     `json:"suggestedYear"`
	EvidenceDate  string   `json:"evidenceDate"`
	DateBasis     string   `json:"dateBasis"`
	ReviewReasons []string `json:"reviewReasons"`
	Fingerprint   string   `json:"fingerprint"`
}

type suggestionFingerprintPayload struct {
	VideoID        string   `json:"videoId"`
	RawGameTag     string   `json:"rawGameTag"`
	Title          string   `json:"title"`
	PublishedAt    string   `json:"publishedAt"`
	PlaylistTags   []string `json:"playlistTags"`
	CandidateAppID []int    `json:"candidateAppIds"`
}

type cachedVideoRow struct {
	id          string
	title       string
	rawGameTag  string
	publishedAt string
}

type suggestionConfigSnapshot struct {
	playlistToTags map[string][]string
	configTags     []string
}

func validateSuggestionTimezone(timezone string) (*time.Location, error) {
	if strings.TrimSpace(timezone) != steamJournalTimezone {
		return nil, fmt.Errorf("unsupported timezone %q; expected %s", timezone, steamJournalTimezone)
	}
	loc, err := time.LoadLocation(steamJournalTimezone)
	if err != nil {
		return nil, fmt.Errorf("failed to load %s timezone: %w", steamJournalTimezone, err)
	}
	return loc, nil
}

func (a *App) snapshotSuggestionConfig() suggestionConfigSnapshot {
	a.configMu.RLock()
	defer a.configMu.RUnlock()

	playlistSet := make(map[string]map[string]string)
	configTagSet := make(map[string]string)

	addPlaylistTag := func(playlistID, rawTag string) {
		pl := strings.TrimSpace(playlistID)
		tag := strings.TrimSpace(rawTag)
		if tag == "" {
			return
		}
		foldedTag := strings.ToLower(tag)
		if _, exists := configTagSet[foldedTag]; !exists {
			configTagSet[foldedTag] = tag
		}
		if pl == "" {
			return
		}
		if playlistSet[pl] == nil {
			playlistSet[pl] = make(map[string]string)
		}
		if _, exists := playlistSet[pl][foldedTag]; !exists {
			playlistSet[pl][foldedTag] = tag
		}
	}

	for tag, cfg := range a.config.TagPlaylistConfigs {
		cleanTag := strings.TrimSpace(tag)
		if cleanTag == "" {
			continue
		}
		folded := strings.ToLower(cleanTag)
		if _, exists := configTagSet[folded]; !exists {
			configTagSet[folded] = cleanTag
		}
		addPlaylistTag(cfg.VodPlaylistID, cleanTag)
		addPlaylistTag(cfg.ClipPlaylistID, cleanTag)
	}

	for tag, plID := range a.config.TagPlaylists {
		cleanTag := strings.TrimSpace(tag)
		if cleanTag == "" {
			continue
		}
		addPlaylistTag(plID, cleanTag)
	}

	playlistToTags := make(map[string][]string, len(playlistSet))
	for plID, tagsMap := range playlistSet {
		tags := make([]string, 0, len(tagsMap))
		for _, t := range tagsMap {
			tags = append(tags, t)
		}
		sort.Strings(tags)
		playlistToTags[plID] = tags
	}

	configTags := make([]string, 0, len(configTagSet))
	for _, t := range configTagSet {
		configTags = append(configTags, t)
	}
	sort.Strings(configTags)

	return suggestionConfigSnapshot{
		playlistToTags: playlistToTags,
		configTags:     configTags,
	}
}

func collectTitleDates(title string) []string {
	seen := make(map[string]bool)
	var dates []string

	addDate := func(d string) {
		if d != "" && !seen[d] {
			seen[d] = true
			dates = append(dates, d)
		}
	}

	for _, m := range reISO.FindAllStringSubmatch(title, -1) {
		y, mo, d := m[1], m[2], m[3]
		if isValidDate(y, mo, d) {
			addDate(fmt.Sprintf("%s-%02s-%02s", y, zeroPad(mo), zeroPad(d)))
		}
	}

	for _, m := range reCompact.FindAllStringSubmatch(title, -1) {
		y, mo, d := m[1], m[2], m[3]
		if isValidDate(y, mo, d) {
			addDate(fmt.Sprintf("%s-%s-%s", y, mo, d))
		}
	}

	for _, m := range reSpaceYMD.FindAllStringSubmatch(title, -1) {
		y, mo, d := m[1], m[2], m[3]
		if isValidDate(y, mo, d) {
			addDate(fmt.Sprintf("%s-%02s-%02s", y, zeroPad(mo), zeroPad(d)))
		}
	}

	for _, m := range reDMY.FindAllStringSubmatch(title, -1) {
		part1, part2, part3 := m[1], m[2], m[3]
		if len(part1) == 4 {
			continue
		}
		day, month, year := part1, part2, part3
		if len(year) == 2 {
			year = "20" + year
		}
		if isValidDate(year, month, day) {
			addDate(fmt.Sprintf("%s-%s-%s", year, zeroPad(month), zeroPad(day)))
		}
	}

	sort.Strings(dates)
	return dates
}

func parsePublishedTime(publishedAt string) (time.Time, bool) {
	trimmed := strings.TrimSpace(publishedAt)
	if trimmed == "" {
		return time.Time{}, false
	}
	if t, err := time.Parse(time.RFC3339Nano, trimmed); err == nil {
		return t, true
	}
	if t, err := time.Parse(time.RFC3339, trimmed); err == nil {
		return t, true
	}
	return time.Time{}, false
}

func computeSuggestionFingerprint(
	videoID string,
	rawGameTag string,
	title string,
	publishedAt string,
	playlistTags []string,
	candidateAppIDs []int,
) (string, error) {
	sortedTags := make([]string, len(playlistTags))
	copy(sortedTags, playlistTags)
	sort.Strings(sortedTags)

	sortedAppIDs := make([]int, len(candidateAppIDs))
	copy(sortedAppIDs, candidateAppIDs)
	sort.Ints(sortedAppIDs)

	payload := suggestionFingerprintPayload{
		VideoID:        videoID,
		RawGameTag:     rawGameTag,
		Title:          title,
		PublishedAt:    publishedAt,
		PlaylistTags:   sortedTags,
		CandidateAppID: sortedAppIDs,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("failed to marshal suggestion fingerprint: %w", err)
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

type suggestionLookupData struct {
	canonicalTags        map[string]string
	videoPlaylists       map[string][]string
	cacheBindingsByTag   map[string][]int
	catalogNamesByAppID  map[int]string
	catalogAppIDsByTitle map[string][]int
}

func loadCanonicalTags(conn *sql.DB, snap suggestionConfigSnapshot) (map[string]string, []string, error) {
	canonical := make(map[string]string)
	registerTag := func(raw string) {
		clean := strings.TrimSpace(raw)
		if clean == "" {
			return
		}
		folded := strings.ToLower(clean)
		if _, exists := canonical[folded]; !exists {
			canonical[folded] = clean
		}
	}

	for _, t := range snap.configTags {
		registerTag(t)
	}

	tagRows, err := conn.Query(`SELECT DISTINCT game_tag FROM yt_videos WHERE game_tag IS NOT NULL AND TRIM(game_tag) != ''`)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to query existing game tags: %w", err)
	}
	defer tagRows.Close()

	for tagRows.Next() {
		var t string
		if err := tagRows.Scan(&t); err == nil {
			registerTag(t)
		}
	}
	if err := tagRows.Err(); err != nil {
		return nil, nil, fmt.Errorf("failed to iterate game tags: %w", err)
	}

	allTags := make([]string, 0, len(canonical))
	for _, t := range canonical {
		allTags = append(allTags, t)
	}
	sort.Strings(allTags)
	return canonical, allTags, nil
}

func loadSuggestionLookupData(conn *sql.DB, snap suggestionConfigSnapshot) (*suggestionLookupData, error) {
	canonicalTags, _, err := loadCanonicalTags(conn, snap)
	if err != nil {
		return nil, err
	}

	data := &suggestionLookupData{
		canonicalTags:        canonicalTags,
		videoPlaylists:       make(map[string][]string),
		cacheBindingsByTag:   make(map[string][]int),
		catalogNamesByAppID:  make(map[int]string),
		catalogAppIDsByTitle: make(map[string][]int),
	}

	plRows, err := conn.Query(`SELECT video_id, playlist_id FROM yt_playlist_items WHERE video_id IS NOT NULL AND playlist_id IS NOT NULL`)
	if err != nil {
		return nil, fmt.Errorf("failed to query playlist items: %w", err)
	}
	for plRows.Next() {
		var vid, plID string
		if err := plRows.Scan(&vid, &plID); err == nil {
			vid = strings.TrimSpace(vid)
			plID = strings.TrimSpace(plID)
			if vid != "" && plID != "" {
				data.videoPlaylists[vid] = append(data.videoPlaylists[vid], plID)
			}
		}
	}
	plRows.Close()

	cacheSeen := make(map[string]map[int]bool)
	cacheRows, err := conn.Query(`SELECT game_name, app_id FROM steam_app_cache`)
	if err != nil {
		return nil, fmt.Errorf("failed to query steam_app_cache: %w", err)
	}
	for cacheRows.Next() {
		var name, appIDStr string
		if err := cacheRows.Scan(&name, &appIDStr); err != nil {
			continue
		}
		folded := strings.ToLower(strings.TrimSpace(name))
		appIDStr = strings.TrimSpace(appIDStr)
		if folded == "" || appIDStr == "" || appIDStr == "NOT_FOUND" {
			continue
		}
		appID, convErr := strconv.Atoi(appIDStr)
		if convErr != nil || appID <= 0 {
			continue
		}
		if cacheSeen[folded] == nil {
			cacheSeen[folded] = make(map[int]bool)
		}
		if !cacheSeen[folded][appID] {
			cacheSeen[folded][appID] = true
			data.cacheBindingsByTag[folded] = append(data.cacheBindingsByTag[folded], appID)
		}
	}
	cacheRows.Close()
	for k := range data.cacheBindingsByTag {
		sort.Ints(data.cacheBindingsByTag[k])
	}

	// Load catalog games in priority order for display names.
	catRows, err := conn.Query(`
		SELECT appid, COALESCE(name, '') FROM (
			SELECT appid, name, 1 AS prio FROM steam_tier_catalog
			UNION ALL
			SELECT appid, name, 2 AS prio FROM steam_games
			UNION ALL
			SELECT fg.appid, '' AS name, 3 AS prio FROM steam_family_games fg
			INNER JOIN steam_family_members fm ON fg.steamid = fm.steamid
			WHERE fg.active = 1
			UNION ALL
			SELECT appid, '' AS name, 4 AS prio FROM steam_game_ratings
			UNION ALL
			SELECT appid, '' AS name, 5 AS prio FROM steam_backlog_queue
			UNION ALL
			SELECT appid, '' AS name, 6 AS prio FROM steam_year_games
		)
		WHERE appid > 0
		ORDER BY prio ASC, appid ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query catalog games: %w", err)
	}
	titleSeen := make(map[string]map[int]bool)
	for catRows.Next() {
		var appID int
		var name string
		if err := catRows.Scan(&appID, &name); err != nil {
			continue
		}
		trimmedName := strings.TrimSpace(name)
		if existing, exists := data.catalogNamesByAppID[appID]; !exists || (existing == "" && trimmedName != "") {
			data.catalogNamesByAppID[appID] = trimmedName
		}
		if trimmedName != "" {
			foldedTitle := strings.ToLower(trimmedName)
			if titleSeen[foldedTitle] == nil {
				titleSeen[foldedTitle] = make(map[int]bool)
			}
			if !titleSeen[foldedTitle][appID] {
				titleSeen[foldedTitle][appID] = true
				data.catalogAppIDsByTitle[foldedTitle] = append(data.catalogAppIDsByTitle[foldedTitle], appID)
			}
		}
	}
	catRows.Close()
	for k := range data.catalogAppIDsByTitle {
		sort.Ints(data.catalogAppIDsByTitle[k])
	}

	return data, nil
}

func buildSuggestionForVideo(
	video cachedVideoRow,
	snap suggestionConfigSnapshot,
	data *suggestionLookupData,
	loc *time.Location,
) (SteamYearSuggestion, *int, error) {
	sourceKey := "youtube:" + video.id
	trimmedTag := strings.TrimSpace(video.rawGameTag)

	// Collect distinct applicable playlist tags (trimmed, case-folded).
	plTagByFolded := make(map[string]string)
	for _, plID := range data.videoPlaylists[video.id] {
		for _, plTag := range snap.playlistToTags[plID] {
			folded := strings.ToLower(strings.TrimSpace(plTag))
			if folded == "" {
				continue
			}
			if _, exists := plTagByFolded[folded]; !exists {
				plTagByFolded[folded] = strings.TrimSpace(plTag)
			}
		}
	}
	distinctPlaylistTags := make([]string, 0, len(plTagByFolded))
	for _, t := range plTagByFolded {
		distinctPlaylistTags = append(distinctPlaylistTags, t)
	}
	sort.Strings(distinctPlaylistTags)

	var reviewReasons []string
	var resolvedTag string
	var tagOrigin string

	if trimmedTag != "" {
		tagOrigin = "video_tag"
		if canon, ok := data.canonicalTags[strings.ToLower(trimmedTag)]; ok {
			resolvedTag = canon
		} else {
			resolvedTag = trimmedTag
		}
	} else if len(distinctPlaylistTags) == 1 {
		tagOrigin = "playlist_tag"
		onlyTag := distinctPlaylistTags[0]
		if canon, ok := data.canonicalTags[strings.ToLower(onlyTag)]; ok {
			resolvedTag = canon
		} else {
			resolvedTag = onlyTag
		}
	} else if len(distinctPlaylistTags) > 1 {
		tagOrigin = "unresolved"
		reviewReasons = append(reviewReasons, "ambiguous_tag")
	} else {
		tagOrigin = "unresolved"
		reviewReasons = append(reviewReasons, "missing_tag")
	}

	// Resolve AppID from steam_app_cache first, then unique exact catalog title match.
	var candidateAppIDs []int
	var resolvedAppID *int
	var gameName string

	if resolvedTag != "" {
		foldedTag := strings.ToLower(resolvedTag)
		cacheIDs := data.cacheBindingsByTag[foldedTag]
		if len(cacheIDs) == 1 {
			candidateAppIDs = append(candidateAppIDs, cacheIDs[0])
			if name, inCatalog := data.catalogNamesByAppID[cacheIDs[0]]; inCatalog {
				id := cacheIDs[0]
				resolvedAppID = &id
				gameName = name
			} else {
				reviewReasons = append(reviewReasons, "unresolved_appid")
			}
		} else if len(cacheIDs) > 1 {
			candidateAppIDs = append(candidateAppIDs, cacheIDs...)
			reviewReasons = append(reviewReasons, "ambiguous_appid")
		} else {
			titleIDs := data.catalogAppIDsByTitle[foldedTag]
			if len(titleIDs) == 1 {
				candidateAppIDs = append(candidateAppIDs, titleIDs[0])
				id := titleIDs[0]
				resolvedAppID = &id
				gameName = data.catalogNamesByAppID[id]
			} else if len(titleIDs) > 1 {
				candidateAppIDs = append(candidateAppIDs, titleIDs...)
				reviewReasons = append(reviewReasons, "ambiguous_appid")
			} else {
				reviewReasons = append(reviewReasons, "unresolved_appid")
			}
		}
	}

	// Date resolution.
	var pubYear *int
	pubTime, hasPubTime := parsePublishedTime(video.publishedAt)
	if hasPubTime {
		y := pubTime.In(loc).Year()
		pubYear = &y
	}

	var suggestedYear *int
	var evidenceDate string
	var dateBasis string

	titleDates := collectTitleDates(video.title)
	if len(titleDates) == 1 {
		evidenceDate = titleDates[0]
		dateBasis = "title"
		if y, convErr := strconv.Atoi(titleDates[0][:4]); convErr == nil {
			suggestedYear = &y
		}
	} else if len(titleDates) > 1 {
		evidenceDate = strings.Join(titleDates, ", ")
		dateBasis = "conflict"
		reviewReasons = append(reviewReasons, "conflicting_dates")
	} else if hasPubTime {
		localPub := pubTime.In(loc)
		evidenceDate = localPub.Format("2006-01-02")
		dateBasis = "publication"
		y := localPub.Year()
		suggestedYear = &y
	} else {
		evidenceDate = ""
		dateBasis = "unknown"
		reviewReasons = append(reviewReasons, "missing_date")
	}

	if reviewReasons == nil {
		reviewReasons = []string{}
	}

	fp, err := computeSuggestionFingerprint(
		video.id,
		video.rawGameTag,
		video.title,
		video.publishedAt,
		distinctPlaylistTags,
		candidateAppIDs,
	)
	if err != nil {
		return SteamYearSuggestion{}, nil, err
	}

	return SteamYearSuggestion{
		SourceKey:     sourceKey,
		VideoID:       video.id,
		Tag:           resolvedTag,
		TagOrigin:     tagOrigin,
		AppID:         resolvedAppID,
		GameName:      gameName,
		Title:         video.title,
		PublishedAt:   video.publishedAt,
		SuggestedYear: suggestedYear,
		EvidenceDate:  evidenceDate,
		DateBasis:     dateBasis,
		ReviewReasons: reviewReasons,
		Fingerprint:   fp,
	}, pubYear, nil
}

// GetSteamSuggestionTags returns all existing canonicalized game tags from
// configured playlists (TagPlaylistConfigs + TagPlaylists) and cached yt_videos.
func (a *App) GetSteamSuggestionTags() ([]string, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}

	snap := a.snapshotSuggestionConfig()

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	_, tags, err := loadCanonicalTags(a.db.conn, snap)
	return tags, err
}

// GetSteamYearSuggestions returns reviewable annual played-game candidates from
// cached YouTube videos and existing tags for the requested year and timezone.
func (a *App) GetSteamYearSuggestions(year int, timezone string) ([]SteamYearSuggestion, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}
	loc, err := validateSuggestionTimezone(timezone)
	if err != nil {
		return nil, err
	}
	if err := validateSteamJournalYear(year, time.Now()); err != nil {
		return nil, err
	}

	snap := a.snapshotSuggestionConfig()

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	data, err := loadSuggestionLookupData(a.db.conn, snap)
	if err != nil {
		return nil, err
	}

	suppressed := make(map[string]bool)
	evRows, err := a.db.conn.Query(`SELECT source_key FROM steam_year_evidence WHERE year = ?`, year)
	if err != nil {
		return nil, fmt.Errorf("failed to query steam_year_evidence: %w", err)
	}
	for evRows.Next() {
		var sk string
		if err := evRows.Scan(&sk); err == nil {
			suppressed[sk] = true
		}
	}
	evRows.Close()

	disRows, err := a.db.conn.Query(`SELECT source_key FROM steam_year_dismissals WHERE year = ?`, year)
	if err != nil {
		return nil, fmt.Errorf("failed to query steam_year_dismissals: %w", err)
	}
	for disRows.Next() {
		var sk string
		if err := disRows.Scan(&sk); err == nil {
			suppressed[sk] = true
		}
	}
	disRows.Close()

	vidRows, err := a.db.conn.Query(`
		SELECT id, COALESCE(title, ''), COALESCE(game_tag, ''), COALESCE(published_at, '')
		FROM yt_videos
		ORDER BY published_at DESC, id ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query yt_videos: %w", err)
	}
	defer vidRows.Close()

	suggestions := []SteamYearSuggestion{}
	for vidRows.Next() {
		var v cachedVideoRow
		if err := vidRows.Scan(&v.id, &v.title, &v.rawGameTag, &v.publishedAt); err != nil {
			return nil, fmt.Errorf("failed to scan yt_video: %w", err)
		}
		sourceKey := "youtube:" + v.id
		if suppressed[sourceKey] {
			continue
		}

		suggestion, pubYear, err := buildSuggestionForVideo(v, snap, data, loc)
		if err != nil {
			return nil, err
		}

		matchesRequestedYear := (suggestion.SuggestedYear != nil && *suggestion.SuggestedYear == year) ||
			(pubYear != nil && *pubYear == year) ||
			suggestion.SuggestedYear == nil
		if !matchesRequestedYear {
			continue
		}

		suggestions = append(suggestions, suggestion)
	}
	if err := vidRows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate yt_videos: %w", err)
	}

	return suggestions, nil
}
