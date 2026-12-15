package backend

import (
	"fmt"
	"strings"
	"time"
)

var backlogPlayYearStatus = map[string]string{
	"playing":  "playing",
	"finished": "played",
	"paused":   "on_hold",
}

// RecordSteamBacklogPlay atomically updates the backlog entry and registers/updates
// annual journal membership for the specified year without copying backlog notes into annual notes.
func (a *App) RecordSteamBacklogPlay(appID int, year int, status string, backlogNotes string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	now := time.Now()
	if err := validateSteamAppID(appID); err != nil {
		return err
	}
	if err := validateSteamJournalYear(year, now); err != nil {
		return err
	}
	validStatus, err := validateBacklogStatus(status)
	if err != nil {
		return err
	}
	yearStatus, ok := backlogPlayYearStatus[validStatus]
	if !ok {
		return fmt.Errorf("backlog status %q cannot be recorded as a play: must be one of playing, finished, paused", validStatus)
	}
	trimmedNotes := strings.TrimSpace(backlogNotes)

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	inCatalog, err := isAppIDInCatalog(tx, appID)
	if err != nil {
		return err
	}
	if !inCatalog {
		return fmt.Errorf("appid %d is not in the catalog", appID)
	}
	if err := ensureAppCacheInTierCatalog(tx, appID); err != nil {
		return err
	}

	ts := now.Unix()
	if err := upsertSteamBacklogRow(tx, appID, validStatus, trimmedNotes, ts); err != nil {
		return fmt.Errorf("failed to upsert backlog entry: %w", err)
	}

	if _, err := tx.Exec(`
		INSERT INTO steam_year_games (year, appid, status, notes, tier, score, rank_order, created_at, updated_at)
		VALUES (?, ?, ?, '', NULL, NULL, 0, ?, ?)
		ON CONFLICT(year, appid) DO UPDATE SET
			status = excluded.status,
			updated_at = excluded.updated_at
	`, year, appID, yearStatus, ts, ts); err != nil {
		return fmt.Errorf("failed to upsert annual journal membership: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit backlog play registration: %w", err)
	}
	return nil
}
