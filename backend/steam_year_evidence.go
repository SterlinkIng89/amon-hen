package backend

import (
	"database/sql"
	"fmt"
	"strings"
	"time"
	_ "time/tzdata"
)

func parseYouTubeSourceKey(sourceKey string) (string, error) {
	trimmed := strings.TrimSpace(sourceKey)
	const prefix = "youtube:"
	if !strings.HasPrefix(trimmed, prefix) {
		return "", fmt.Errorf("invalid sourceKey %q", sourceKey)
	}
	videoID := strings.TrimSpace(strings.TrimPrefix(trimmed, prefix))
	if videoID == "" {
		return "", fmt.Errorf("invalid sourceKey %q: missing video ID", sourceKey)
	}
	return videoID, nil
}

// ConfirmSteamYearSuggestion transactionally records a reviewed YouTube
// suggestion into steam_year_games (when absent) and steam_year_evidence.
func (a *App) ConfirmSteamYearSuggestion(
	sourceKey string,
	expectedFingerprint string,
	tag string,
	appID int,
	year int,
) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	videoID, err := parseYouTubeSourceKey(sourceKey)
	if err != nil {
		return err
	}
	now := time.Now()
	if err := validateSteamJournalYear(year, now); err != nil {
		return err
	}
	if err := validateSteamAppID(appID); err != nil {
		return err
	}
	trimmedTag := strings.TrimSpace(tag)
	if trimmedTag == "" {
		return fmt.Errorf("tag cannot be empty")
	}

	loc, err := validateSuggestionTimezone(steamJournalTimezone)
	if err != nil {
		return err
	}

	snap := a.snapshotSuggestionConfig()

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	var video cachedVideoRow
	err = a.db.conn.QueryRow(`
		SELECT id, COALESCE(title, ''), COALESCE(game_tag, ''), COALESCE(published_at, '')
		FROM yt_videos
		WHERE id = ?
	`, videoID).Scan(&video.id, &video.title, &video.rawGameTag, &video.publishedAt)
	if err == sql.ErrNoRows {
		return fmt.Errorf("source video %q not found", videoID)
	}
	if err != nil {
		return fmt.Errorf("failed to query source video: %w", err)
	}

	data, err := loadSuggestionLookupData(a.db.conn, snap)
	if err != nil {
		return err
	}

	canonicalTag, tagExists := data.canonicalTags[strings.ToLower(trimmedTag)]
	if !tagExists {
		return fmt.Errorf("selected tag %q does not exist", trimmedTag)
	}

	inCatalog, err := isAppIDInCatalog(a.db.conn, appID)
	if err != nil {
		return err
	}
	if !inCatalog {
		return fmt.Errorf("appid %d is not in the catalog", appID)
	}

	suggestion, _, err := buildSuggestionForVideo(video, snap, data, loc)
	if err != nil {
		return err
	}
	if suggestion.Fingerprint != expectedFingerprint {
		return fmt.Errorf("Source changed; refresh suggestions")
	}

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	normalizedSourceKey := "youtube:" + videoID
	var existingAppID int
	err = tx.QueryRow(`
		SELECT appid FROM steam_year_evidence
		WHERE year = ? AND source_key = ?
	`, year, normalizedSourceKey).Scan(&existingAppID)
	if err == nil {
		if existingAppID != appID {
			return fmt.Errorf("source %s already confirmed for %d with appid %d", normalizedSourceKey, year, existingAppID)
		}
		var membershipExists int
		memErr := tx.QueryRow(`
			SELECT 1 FROM steam_year_games
			WHERE year = ? AND appid = ?
		`, year, appID).Scan(&membershipExists)
		if memErr == sql.ErrNoRows {
			return fmt.Errorf("Entry removed; add manually to restore")
		}
		if memErr != nil {
			return fmt.Errorf("failed to check annual membership: %w", memErr)
		}
		// Idempotent repeat confirmation while membership exists.
		return tx.Commit()
	}
	if err != sql.ErrNoRows {
		return fmt.Errorf("failed to check existing evidence: %w", err)
	}

	ts := now.Unix()
	if _, err := tx.Exec(`
		INSERT OR IGNORE INTO steam_year_games (
			year, appid, status, notes, tier, score, rank_order, created_at, updated_at
		) VALUES (?, ?, 'played', '', NULL, NULL, 0, ?, ?)
	`, year, appID, ts, ts); err != nil {
		return fmt.Errorf("failed to insert annual membership: %w", err)
	}

	if _, err := tx.Exec(`
		INSERT INTO steam_year_evidence (
			year, appid, source_key, source_title, source_tag, selected_tag,
			published_at, evidence_date, date_basis, fingerprint, confirmed_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`,
		year,
		appID,
		normalizedSourceKey,
		video.title,
		strings.TrimSpace(video.rawGameTag),
		canonicalTag,
		video.publishedAt,
		suggestion.EvidenceDate,
		suggestion.DateBasis,
		suggestion.Fingerprint,
		ts,
	); err != nil {
		return fmt.Errorf("failed to insert steam year evidence: %w", err)
	}

	if _, err := tx.Exec(`
		DELETE FROM steam_year_dismissals
		WHERE year = ? AND source_key = ?
	`, year, normalizedSourceKey); err != nil {
		return fmt.Errorf("failed to clear dismissal: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit confirmation: %w", err)
	}
	return nil
}

// DismissSteamYearSuggestion suppresses a suggestion source for the given year.
func (a *App) DismissSteamYearSuggestion(sourceKey string, year int) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	videoID, err := parseYouTubeSourceKey(sourceKey)
	if err != nil {
		return err
	}
	if err := validateSteamJournalYear(year, time.Now()); err != nil {
		return err
	}

	normalizedSourceKey := "youtube:" + videoID

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	if _, err := a.db.conn.Exec(`
		INSERT OR IGNORE INTO steam_year_dismissals (year, source_key)
		VALUES (?, ?)
	`, year, normalizedSourceKey); err != nil {
		return fmt.Errorf("failed to dismiss suggestion: %w", err)
	}
	return nil
}

// UnlinkSteamYearEvidence removes confirmed YouTube evidence for a game and
// removes its otherwise-empty annual membership.
func (a *App) UnlinkSteamYearEvidence(year int, appID int) error {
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

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	result, err := tx.Exec(`
		DELETE FROM steam_year_evidence
		WHERE year = ? AND appid = ?
	`, year, appID)
	if err != nil {
		return fmt.Errorf("failed to unlink steam year evidence: %w", err)
	}
	deleted, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to inspect unlinked steam year evidence: %w", err)
	}
	if deleted == 0 {
		return tx.Commit()
	}

	if _, err := tx.Exec(`
		DELETE FROM steam_year_games
		WHERE year = ? AND appid = ?
			AND status = 'played'
			AND notes = ''
			AND tier IS NULL
			AND score IS NULL
			AND rank_order = 0
	`, year, appID); err != nil {
		return fmt.Errorf("failed to remove empty annual membership: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit evidence unlink: %w", err)
	}
	return nil
}
