package backend

import (
	"database/sql"
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
)

const steamJournalTimezone = "America/Mexico_City"

var validYearStatuses = map[string]bool{
	"played":    true,
	"playing":   true,
	"completed": true,
	"on_hold":   true,
	"dropped":   true,
}

func steamJournalCurrentYear(now time.Time) (int, error) {
	loc, err := time.LoadLocation(steamJournalTimezone)
	if err != nil {
		return 0, fmt.Errorf("failed to load %s timezone: %w", steamJournalTimezone, err)
	}
	return now.In(loc).Year(), nil
}

func validateSteamJournalYear(year int, now time.Time) error {
	currentYear, err := steamJournalCurrentYear(now)
	if err != nil {
		return err
	}
	if year < 1970 || year > currentYear {
		return fmt.Errorf("year must be between 1970 and %d, got %d", currentYear, year)
	}
	return nil
}

func validateSteamAppID(appID int) error {
	if appID <= 0 {
		return fmt.Errorf("appID must be a positive integer, got %d", appID)
	}
	return nil
}

func validateSteamYearStatus(status string) (string, error) {
	trimmed := strings.TrimSpace(status)
	if !validYearStatuses[trimmed] {
		return "", fmt.Errorf("invalid annual status %q", status)
	}
	return trimmed, nil
}

func validateSteamRatingTier(tier string) (string, error) {
	trimmed := strings.TrimSpace(tier)
	if !validRatingTiers[trimmed] {
		return "", fmt.Errorf("invalid tier %q", tier)
	}
	return trimmed, nil
}

func validateSteamRatingScore(score int) error {
	if score < 1 || score > 10 {
		return fmt.Errorf("score must be between 1 and 10, got %d", score)
	}
	return nil
}

type sqlQueryRower interface {
	QueryRow(query string, args ...any) *sql.Row
}

func isAppIDInCatalog(q sqlQueryRower, appID int) (bool, error) {
	var exists int
	err := q.QueryRow(`
		SELECT 1 FROM (
			SELECT appid FROM steam_tier_catalog WHERE appid = ?
			UNION ALL
			SELECT appid FROM steam_games WHERE appid = ?
			UNION ALL
			SELECT fg.appid FROM steam_family_games fg
			INNER JOIN steam_family_members fm ON fg.steamid = fm.steamid
			WHERE fg.active = 1 AND fg.appid = ?
			UNION ALL
			SELECT appid FROM steam_game_ratings WHERE appid = ?
			UNION ALL
			SELECT appid FROM steam_backlog_queue WHERE appid = ?
			UNION ALL
			SELECT appid FROM steam_year_games WHERE appid = ?
		) LIMIT 1
	`, appID, appID, appID, appID, appID, appID).Scan(&exists)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("failed to verify catalog membership for appid %d: %w", appID, err)
	}
	return true, nil
}

func extractYouTubeVideoYears(title string, publishedAt string, loc *time.Location) []int {
	titleDates := collectTitleDates(title)
	if len(titleDates) > 0 {
		years := make([]int, 0, len(titleDates))
		for _, d := range titleDates {
			if y, err := strconv.Atoi(d[:4]); err == nil {
				years = append(years, y)
			}
		}
		return years
	}

	if pubTime, ok := parsePublishedTime(publishedAt); ok {
		return []int{pubTime.In(loc).Year()}
	}

	trimmedPub := strings.TrimSpace(publishedAt)
	if len(trimmedPub) >= 10 {
		if pubDate, err := time.ParseInLocation("2006-01-02", trimmedPub[:10], loc); err == nil {
			return []int{pubDate.Year()}
		}
	}
	return nil
}

func collectSteamJournalYearsFromDB(conn *sql.DB, loc *time.Location, currentYear int) (map[int]bool, error) {
	seen := map[int]bool{currentYear: true}
	addBoundedYear := func(y int) {
		if y >= 1970 && y <= currentYear {
			seen[y] = true
		}
	}

	journalRows, err := conn.Query(`SELECT DISTINCT year FROM steam_year_games`)
	if err != nil {
		return nil, fmt.Errorf("failed to query steam journal years: %w", err)
	}
	for journalRows.Next() {
		var y int
		if err := journalRows.Scan(&y); err != nil {
			journalRows.Close()
			return nil, fmt.Errorf("failed to scan steam journal year: %w", err)
		}
		seen[y] = true
	}
	if err := journalRows.Err(); err != nil {
		journalRows.Close()
		return nil, fmt.Errorf("failed to iterate steam journal years: %w", err)
	}
	journalRows.Close()

	lastPlayedRows, err := conn.Query(`SELECT rtime_last_played FROM steam_games WHERE rtime_last_played > 0`)
	if err != nil {
		return nil, fmt.Errorf("failed to query steam last played years: %w", err)
	}
	for lastPlayedRows.Next() {
		var rtimeLastPlayed int64
		if err := lastPlayedRows.Scan(&rtimeLastPlayed); err != nil {
			lastPlayedRows.Close()
			return nil, fmt.Errorf("failed to scan steam last played timestamp: %w", err)
		}
		addBoundedYear(time.Unix(rtimeLastPlayed, 0).In(loc).Year())
	}
	if err := lastPlayedRows.Err(); err != nil {
		lastPlayedRows.Close()
		return nil, fmt.Errorf("failed to iterate steam last played timestamps: %w", err)
	}
	lastPlayedRows.Close()

	ytRows, err := conn.Query(`
		SELECT COALESCE(title, ''), COALESCE(published_at, '')
		FROM yt_videos
		WHERE game_tag IS NOT NULL AND TRIM(game_tag) != ''
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query youtube tagged video years: %w", err)
	}
	for ytRows.Next() {
		var title, publishedAt string
		if err := ytRows.Scan(&title, &publishedAt); err != nil {
			ytRows.Close()
			return nil, fmt.Errorf("failed to scan youtube tagged video: %w", err)
		}
		for _, y := range extractYouTubeVideoYears(title, publishedAt, loc) {
			addBoundedYear(y)
		}
	}
	if err := ytRows.Err(); err != nil {
		ytRows.Close()
		return nil, fmt.Errorf("failed to iterate youtube tagged videos: %w", err)
	}
	ytRows.Close()

	return seen, nil
}

// GetSteamJournalYears returns the current local calendar year plus distinct recorded years,
// Steam last-played years, and tagged YouTube video years, sorted descending.
func (a *App) GetSteamJournalYears() ([]int, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}

	loc, err := time.LoadLocation(steamJournalTimezone)
	if err != nil {
		return nil, fmt.Errorf("failed to load %s timezone: %w", steamJournalTimezone, err)
	}
	currentYear := time.Now().In(loc).Year()

	a.db.mu.Lock()
	seen, err := collectSteamJournalYearsFromDB(a.db.conn, loc, currentYear)
	a.db.mu.Unlock()
	if err != nil {
		return nil, err
	}

	years := make([]int, 0, len(seen))
	for y := range seen {
		years = append(years, y)
	}
	sort.Slice(years, func(i, j int) bool {
		return years[i] > years[j]
	})
	return years, nil
}

// GetSteamYearGames returns all journal entries for a given year in deterministic order.
func (a *App) GetSteamYearGames(year int) ([]SteamYearGame, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}
	if err := validateSteamJournalYear(year, time.Now()); err != nil {
		return nil, err
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	rows, err := a.db.conn.Query(`
		SELECT year, appid, status, notes, tier, score, rank_order
		FROM steam_year_games
		WHERE year = ?
		ORDER BY
			CASE WHEN tier IS NULL THEN 1 ELSE 0 END ASC,
			CASE tier
				WHEN 'S' THEN 1
				WHEN 'A' THEN 2
				WHEN 'B' THEN 3
				WHEN 'C' THEN 4
				WHEN 'D' THEN 5
				ELSE 6
			END ASC,
			CASE WHEN rank_order > 0 THEN 0 ELSE 1 END ASC,
			rank_order ASC,
			COALESCE(score, 0) DESC,
			appid ASC
	`, year)
	if err != nil {
		return nil, fmt.Errorf("failed to query steam year games: %w", err)
	}
	defer rows.Close()

	games := []SteamYearGame{}
	for rows.Next() {
		var item SteamYearGame
		var tier sql.NullString
		var score sql.NullInt64
		if err := rows.Scan(&item.Year, &item.AppID, &item.Status, &item.Notes, &tier, &score, &item.RankOrder); err != nil {
			return nil, fmt.Errorf("failed to scan steam year game: %w", err)
		}
		if tier.Valid {
			t := tier.String
			item.Tier = &t
		}
		if score.Valid {
			s := int(score.Int64)
			item.Score = &s
		}
		games = append(games, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate steam year games: %w", err)
	}

	return games, nil
}

// UpsertSteamYearGame adds or updates a game's annual membership, status, and notes without altering rating or order.
func (a *App) UpsertSteamYearGame(year int, appID int, status string, notes string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	now := time.Now()
	if err := validateSteamJournalYear(year, now); err != nil {
		return err
	}
	if err := validateSteamAppID(appID); err != nil {
		return err
	}
	validStatus, err := validateSteamYearStatus(status)
	if err != nil {
		return err
	}
	trimmedNotes := strings.TrimSpace(notes)

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	inCatalog, err := isAppIDInCatalog(a.db.conn, appID)
	if err != nil {
		return err
	}
	if !inCatalog {
		return fmt.Errorf("appid %d is not in the catalog", appID)
	}

	ts := now.Unix()
	_, err = a.db.conn.Exec(`
		INSERT INTO steam_year_games (year, appid, status, notes, tier, score, rank_order, created_at, updated_at)
		VALUES (?, ?, ?, ?, NULL, NULL, 0, ?, ?)
		ON CONFLICT(year, appid) DO UPDATE SET
			status = excluded.status,
			notes = excluded.notes,
			updated_at = excluded.updated_at
	`, year, appID, validStatus, trimmedNotes, ts, ts)
	if err != nil {
		return fmt.Errorf("failed to upsert steam year game: %w", err)
	}
	if _, err := a.db.conn.Exec(
		`DELETE FROM steam_year_dismissals WHERE year = ? AND source_key = ?`,
		year,
		fmt.Sprintf("steam_last_played:%d", appID),
	); err != nil {
		return fmt.Errorf("failed to clear steam last-played dismissal: %w", err)
	}
	return nil
}

// RemoveSteamYearGame removes a game's membership and rating for the specified year only.
func (a *App) RemoveSteamYearGame(year int, appID int) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	if err := validateSteamJournalYear(year, time.Now()); err != nil {
		return err
	}
	if err := validateSteamAppID(appID); err != nil {
		return err
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	if _, err := a.db.conn.Exec(`DELETE FROM steam_year_games WHERE year = ? AND appid = ?`, year, appID); err != nil {
		return fmt.Errorf("failed to remove steam year game: %w", err)
	}
	if _, err := a.db.conn.Exec(
		`INSERT OR IGNORE INTO steam_year_dismissals (year, source_key) VALUES (?, ?)`,
		year,
		fmt.Sprintf("steam_last_played:%d", appID),
	); err != nil {
		return fmt.Errorf("failed to record steam last-played dismissal: %w", err)
	}
	return nil
}

// UpsertSteamYearRating sets or updates the tier, score, and notes for an existing annual journal member.
func (a *App) UpsertSteamYearRating(year int, appID int, tier string, score int, notes string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	now := time.Now()
	if err := validateSteamJournalYear(year, now); err != nil {
		return err
	}
	if err := validateSteamAppID(appID); err != nil {
		return err
	}
	validTier, err := validateSteamRatingTier(tier)
	if err != nil {
		return err
	}
	if err := validateSteamRatingScore(score); err != nil {
		return err
	}
	trimmedNotes := strings.TrimSpace(notes)

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	var existingTier sql.NullString
	var existingRank int
	err = tx.QueryRow(`SELECT tier, rank_order FROM steam_year_games WHERE year = ? AND appid = ?`, year, appID).Scan(&existingTier, &existingRank)
	if err == sql.ErrNoRows {
		return fmt.Errorf("appid %d is not in the %d journal", appID, year)
	}
	if err != nil {
		return fmt.Errorf("failed to query annual rating: %w", err)
	}

	newRank := existingRank
	if !existingTier.Valid || existingTier.String != validTier || existingRank <= 0 {
		var maxRank int
		if err := tx.QueryRow(`
			SELECT COALESCE(MAX(rank_order), 0)
			FROM steam_year_games
			WHERE year = ? AND tier = ? AND appid != ?
		`, year, validTier, appID).Scan(&maxRank); err != nil {
			return fmt.Errorf("failed to compute next tier rank: %w", err)
		}
		if maxRank < 0 {
			maxRank = 0
		}
		newRank = maxRank + 1
	}

	if _, err := tx.Exec(`
		UPDATE steam_year_games
		SET tier = ?, score = ?, notes = ?, rank_order = ?, updated_at = ?
		WHERE year = ? AND appid = ?
	`, validTier, score, trimmedNotes, newRank, now.Unix(), year, appID); err != nil {
		return fmt.Errorf("failed to update annual rating: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit annual rating: %w", err)
	}
	return nil
}

// RemoveSteamYearRating clears an annual rating while preserving membership, status, and notes.
func (a *App) RemoveSteamYearRating(year int, appID int) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	now := time.Now()
	if err := validateSteamJournalYear(year, now); err != nil {
		return err
	}
	if err := validateSteamAppID(appID); err != nil {
		return err
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	if _, err := a.db.conn.Exec(`
		UPDATE steam_year_games
		SET tier = NULL, score = NULL, rank_order = 0, updated_at = ?
		WHERE year = ? AND appid = ?
	`, now.Unix(), year, appID); err != nil {
		return fmt.Errorf("failed to remove annual rating: %w", err)
	}
	return nil
}

type playedGameAccumulator struct {
	game           SteamYearPlayedGame
	lastPlayedTime time.Time
}

func (acc *playedGameAccumulator) updateLastPlayed(t time.Time) {
	if !t.IsZero() && (acc.lastPlayedTime.IsZero() || t.After(acc.lastPlayedTime)) {
		acc.lastPlayedTime = t
	}
}

type playedGameIndex struct {
	byAppID       map[int]*playedGameAccumulator
	unlinkedByTag map[string]*playedGameAccumulator
	catalogNames  map[int]string
}

func newPlayedGameIndex(catalogNames map[int]string) *playedGameIndex {
	return &playedGameIndex{
		byAppID:       make(map[int]*playedGameAccumulator),
		unlinkedByTag: make(map[string]*playedGameAccumulator),
		catalogNames:  catalogNames,
	}
}

func (idx *playedGameIndex) ensureApp(appID int, name string) *playedGameAccumulator {
	if acc, exists := idx.byAppID[appID]; exists {
		if acc.game.Name == "" && name != "" {
			acc.game.Name = name
		}
		return acc
	}
	resolvedName := strings.TrimSpace(name)
	if resolvedName == "" {
		resolvedName = idx.catalogNames[appID]
	}
	acc := &playedGameAccumulator{
		game: SteamYearPlayedGame{
			AppID: appID,
			Name:  resolvedName,
		},
	}
	idx.byAppID[appID] = acc
	return acc
}

func resolveYouTubePlayedTime(title string, publishedAt string, loc *time.Location) time.Time {
	if pubTime, ok := parsePublishedTime(publishedAt); ok {
		return pubTime.In(loc)
	}
	trimmedPub := strings.TrimSpace(publishedAt)
	if len(trimmedPub) >= 10 {
		if pubDate, err := time.ParseInLocation("2006-01-02", trimmedPub[:10], loc); err == nil {
			return pubDate
		}
	}
	titleDates := collectTitleDates(title)
	if len(titleDates) > 0 {
		if t, err := time.ParseInLocation("2006-01-02", titleDates[len(titleDates)-1], loc); err == nil {
			return t
		}
	}
	return time.Time{}
}

func resolveAppIDForTag(foldedTag string, sourceKey string, confirmedEvidence map[string]int, data *suggestionLookupData) int {
	if appID, ok := confirmedEvidence[sourceKey]; ok && appID > 0 {
		return appID
	}
	if cacheIDs := data.cacheBindingsByTag[foldedTag]; len(cacheIDs) == 1 {
		return cacheIDs[0]
	}
	if titleIDs := data.catalogAppIDsByTitle[foldedTag]; len(titleIDs) == 1 {
		return titleIDs[0]
	}
	return 0
}

func loadYearDismissals(conn *sql.DB, year int) (map[string]bool, map[int]bool, error) {
	dismissedKeys := make(map[string]bool)
	dismissedAppIDs := make(map[int]bool)

	rows, err := conn.Query(`SELECT source_key FROM steam_year_dismissals WHERE year = ?`, year)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to query steam_year_dismissals: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var sk string
		if err := rows.Scan(&sk); err != nil {
			return nil, nil, fmt.Errorf("failed to scan steam_year_dismissal: %w", err)
		}
		dismissedKeys[sk] = true
		if strings.HasPrefix(sk, "steam_last_played:") {
			idStr := strings.TrimPrefix(sk, "steam_last_played:")
			if id, convErr := strconv.Atoi(idStr); convErr == nil && id > 0 {
				dismissedAppIDs[id] = true
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, fmt.Errorf("failed to iterate steam_year_dismissals: %w", err)
	}
	return dismissedKeys, dismissedAppIDs, nil
}

func loadYearConfirmedEvidenceAppIDs(conn *sql.DB, year int) (map[string]int, error) {
	confirmed := make(map[string]int)
	rows, err := conn.Query(`SELECT source_key, appid FROM steam_year_evidence WHERE year = ?`, year)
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
		if appID > 0 {
			confirmed[sk] = appID
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate steam_year_evidence: %w", err)
	}
	return confirmed, nil
}

func mergeConfirmedYearGames(conn *sql.DB, year int, dismissedAppIDs map[int]bool, idx *playedGameIndex) error {
	rows, err := conn.Query(`
		SELECT appid, notes, COALESCE(tier, '')
		FROM steam_year_games
		WHERE year = ?
	`, year)
	if err != nil {
		return fmt.Errorf("failed to query steam_year_games: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var appID int
		var notes, tier string
		if err := rows.Scan(&appID, &notes, &tier); err != nil {
			return fmt.Errorf("failed to scan steam_year_game: %w", err)
		}
		if dismissedAppIDs[appID] {
			continue
		}
		acc := idx.ensureApp(appID, idx.catalogNames[appID])
		acc.game.Tier = tier
		acc.game.Notes = notes
		if acc.game.Source == "" {
			acc.game.Source = "manual"
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("failed to iterate steam_year_games: %w", err)
	}
	return nil
}

func mergeSteamLastPlayedGames(conn *sql.DB, year int, loc *time.Location, dismissedAppIDs map[int]bool, idx *playedGameIndex) error {
	rows, err := conn.Query(`
		SELECT appid, COALESCE(name, ''), rtime_last_played
		FROM steam_games
		WHERE rtime_last_played > 0
	`)
	if err != nil {
		return fmt.Errorf("failed to query steam_games: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var appID int
		var name string
		var rtimeLastPlayed int64
		if err := rows.Scan(&appID, &name, &rtimeLastPlayed); err != nil {
			return fmt.Errorf("failed to scan steam_game: %w", err)
		}
		if dismissedAppIDs[appID] {
			continue
		}
		lastPlayed := time.Unix(rtimeLastPlayed, 0).In(loc)
		if lastPlayed.Year() != year {
			continue
		}
		acc := idx.ensureApp(appID, name)
		acc.updateLastPlayed(lastPlayed)
		if acc.game.Source == "" || acc.game.Source == "manual" {
			acc.game.Source = "steam"
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("failed to iterate steam_games: %w", err)
	}
	return nil
}

func mergeYouTubeYearVideos(
	conn *sql.DB,
	year int,
	loc *time.Location,
	dismissedKeys map[string]bool,
	dismissedAppIDs map[int]bool,
	confirmedEvidence map[string]int,
	data *suggestionLookupData,
	idx *playedGameIndex,
) error {
	rows, err := conn.Query(`
		SELECT id, COALESCE(title, ''), COALESCE(game_tag, ''), COALESCE(published_at, ''), COALESCE(duration, '')
		FROM yt_videos
		WHERE game_tag IS NOT NULL AND TRIM(game_tag) != ''
	`)
	if err != nil {
		return fmt.Errorf("failed to query yt_videos: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var videoID, title, rawTag, publishedAt, duration string
		if err := rows.Scan(&videoID, &title, &rawTag, &publishedAt, &duration); err != nil {
			return fmt.Errorf("failed to scan yt_video: %w", err)
		}
		sourceKey := "youtube:" + videoID
		if dismissedKeys[sourceKey] {
			continue
		}
		if !slices.Contains(extractYouTubeVideoYears(title, publishedAt, loc), year) {
			continue
		}

		trimmedTag := strings.TrimSpace(rawTag)
		foldedTag := strings.ToLower(trimmedTag)
		displayTag := trimmedTag
		if canon, ok := data.canonicalTags[foldedTag]; ok && canon != "" {
			displayTag = canon
		}

		durationSeconds := int(math.Round(parseDurationToHours(duration) * 3600.0))
		playedAt := resolveYouTubePlayedTime(title, publishedAt, loc)

		appID := resolveAppIDForTag(foldedTag, sourceKey, confirmedEvidence, data)
		if appID > 0 {
			if dismissedAppIDs[appID] {
				continue
			}
			name := data.catalogNamesByAppID[appID]
			if name == "" {
				name = displayTag
			}
			acc := idx.ensureApp(appID, name)
			acc.game.PlayedSeconds += durationSeconds
			acc.updateLastPlayed(playedAt)
			acc.game.Source = "youtube"
			continue
		}

		acc, exists := idx.unlinkedByTag[foldedTag]
		if !exists {
			acc = &playedGameAccumulator{
				game: SteamYearPlayedGame{
					AppID:  0,
					Name:   displayTag,
					Source: "youtube",
				},
			}
			idx.unlinkedByTag[foldedTag] = acc
		}
		acc.game.PlayedSeconds += durationSeconds
		acc.updateLastPlayed(playedAt)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("failed to iterate yt_videos: %w", err)
	}
	return nil
}

// GetSteamYearPlayedGames returns every game played in the given year by merging
// confirmed steam_year_games, exact YouTube tag matches, and Steam rtime_last_played,
// while respecting steam_year_dismissals.
func (a *App) GetSteamYearPlayedGames(year int, timezone string) ([]SteamYearPlayedGame, error) {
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
	dismissedKeys, dismissedAppIDs, err := loadYearDismissals(a.db.conn, year)
	if err != nil {
		return nil, err
	}
	confirmedEvidence, err := loadYearConfirmedEvidenceAppIDs(a.db.conn, year)
	if err != nil {
		return nil, err
	}

	idx := newPlayedGameIndex(data.catalogNamesByAppID)
	if err := mergeConfirmedYearGames(a.db.conn, year, dismissedAppIDs, idx); err != nil {
		return nil, err
	}
	if err := mergeSteamLastPlayedGames(a.db.conn, year, loc, dismissedAppIDs, idx); err != nil {
		return nil, err
	}
	if err := mergeYouTubeYearVideos(a.db.conn, year, loc, dismissedKeys, dismissedAppIDs, confirmedEvidence, data, idx); err != nil {
		return nil, err
	}

	accumulators := make([]*playedGameAccumulator, 0, len(idx.byAppID)+len(idx.unlinkedByTag))
	for _, acc := range idx.byAppID {
		accumulators = append(accumulators, acc)
	}
	for _, acc := range idx.unlinkedByTag {
		accumulators = append(accumulators, acc)
	}

	sort.Slice(accumulators, func(i, j int) bool {
		a, b := accumulators[i], accumulators[j]
		if a.game.PlayedSeconds != b.game.PlayedSeconds {
			return a.game.PlayedSeconds > b.game.PlayedSeconds
		}
		if !a.lastPlayedTime.Equal(b.lastPlayedTime) {
			return a.lastPlayedTime.After(b.lastPlayedTime)
		}
		aName := strings.ToLower(a.game.Name)
		bName := strings.ToLower(b.game.Name)
		if aName != bName {
			return aName < bName
		}
		return a.game.AppID < b.game.AppID
	})

	results := make([]SteamYearPlayedGame, 0, len(accumulators))
	for _, acc := range accumulators {
		if !acc.lastPlayedTime.IsZero() {
			acc.game.LastPlayedAt = acc.lastPlayedTime.Format(time.RFC3339)
		}
		results = append(results, acc.game)
	}
	return results, nil
}
