package backend

import (
	"fmt"
	"strings"
	"time"
)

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
	validStatus, err := validateSteamYearStatus(strings.ToLower(strings.TrimSpace(status)))
	if err != nil {
		return err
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
	`, year, appID, validStatus, ts, ts); err != nil {
		return fmt.Errorf("failed to upsert annual journal membership: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit backlog play registration: %w", err)
	}
	return nil
}
