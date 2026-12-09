package backend

import (
	"database/sql"
	"fmt"
	"strings"
	"time"
)

var validBacklogStatuses = map[string]bool{
	"playing":  true,
	"up_next":  true,
	"finished": true,
	"paused":   true,
}

func validateBacklogStatus(status string) (string, error) {
	normalized := strings.ToLower(strings.TrimSpace(status))
	if !validBacklogStatuses[normalized] {
		return "", fmt.Errorf("invalid backlog status %q: must be one of playing, up_next, finished, paused", status)
	}
	return normalized, nil
}

var validRatingTiers = map[string]bool{
	"S": true,
	"A": true,
	"B": true,
	"C": true,
	"D": true,
}

type sqlExecQuerier interface {
	sqlQueryRower
	Exec(query string, args ...any) (sql.Result, error)
}

func upsertSteamBacklogRow(q sqlExecQuerier, appID int, status string, notes string, addedAt int64) error {
	var existingRank int
	err := q.QueryRow("SELECT rank_order FROM steam_backlog_queue WHERE appid = ?", appID).Scan(&existingRank)
	if err == sql.ErrNoRows {
		var nextRank int
		if err := q.QueryRow("SELECT COALESCE(MAX(rank_order), 0) + 1 FROM steam_backlog_queue").Scan(&nextRank); err != nil {
			return fmt.Errorf("failed to compute next backlog rank: %w", err)
		}
		if nextRank <= 0 {
			nextRank = 1
		}
		_, err = q.Exec(`
			INSERT INTO steam_backlog_queue (appid, rank_order, status, notes, added_at)
			VALUES (?, ?, ?, ?, ?)
		`, appID, nextRank, status, notes, addedAt)
		return err
	} else if err != nil {
		return err
	}

	_, err = q.Exec(`
		UPDATE steam_backlog_queue
		SET status = ?, notes = ?
		WHERE appid = ?
	`, status, notes, appID)
	return err
}

// UpsertSteamBacklogItem inserts or updates a backlog item, preserving existing rank on update or auto-incrementing rank on insert.
func (a *App) UpsertSteamBacklogItem(appID int, status string, notes string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	validStatus, err := validateBacklogStatus(status)
	if err != nil {
		return err
	}
	notes = strings.TrimSpace(notes)

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	return upsertSteamBacklogRow(a.db.conn, appID, validStatus, notes, time.Now().Unix())
}

// ReorderSteamBacklog updates rank_order for given appIDs in consecutive order (1..N).
func (a *App) ReorderSteamBacklog(appIDs []int) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	stmt, err := tx.Prepare("UPDATE steam_backlog_queue SET rank_order = ? WHERE appid = ?")
	if err != nil {
		return fmt.Errorf("failed to prepare statement: %w", err)
	}
	defer stmt.Close()

	for i, appID := range appIDs {
		rank := i + 1
		if _, err := stmt.Exec(rank, appID); err != nil {
			return fmt.Errorf("failed to update rank for appid %d: %w", appID, err)
		}
	}

	return tx.Commit()
}

// RemoveSteamBacklogItem removes a game from the backlog queue.
func (a *App) RemoveSteamBacklogItem(appID int) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	_, err := a.db.conn.Exec("DELETE FROM steam_backlog_queue WHERE appid = ?", appID)
	return err
}

// UpsertSteamGameRating creates or updates personal tier and score rating for an appID,
// preserving same-tier manual order and appending on new rating or tier change.
func (a *App) UpsertSteamGameRating(appID int, tier string, score int, notes string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	tier = strings.ToUpper(strings.TrimSpace(tier))
	if !validRatingTiers[tier] {
		tier = "A"
	}

	if score < 1 {
		score = 1
	} else if score > 10 {
		score = 10
	}
	notes = strings.TrimSpace(notes)

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	var existingTier string
	var existingRank int
	err = tx.QueryRow(`
		SELECT r.tier, COALESCE(o.rank_order, 0)
		FROM steam_game_ratings r
		LEFT JOIN steam_global_tier_order o ON r.appid = o.appid
		WHERE r.appid = ?
	`, appID).Scan(&existingTier, &existingRank)
	if err != nil && err != sql.ErrNoRows {
		return fmt.Errorf("failed to query existing global rating: %w", err)
	}

	if _, err := tx.Exec(`
		INSERT INTO steam_game_ratings (appid, tier, score, notes, updated_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(appid) DO UPDATE SET
			tier = excluded.tier,
			score = excluded.score,
			notes = excluded.notes,
			updated_at = excluded.updated_at
	`, appID, tier, score, notes, time.Now().Unix()); err != nil {
		return fmt.Errorf("failed to upsert global rating: %w", err)
	}

	if existingTier != tier || existingRank <= 0 {
		var maxRank int
		if err := tx.QueryRow(`
			SELECT COALESCE(MAX(o.rank_order), 0)
			FROM steam_game_ratings r
			INNER JOIN steam_global_tier_order o ON r.appid = o.appid
			WHERE r.tier = ? AND r.appid != ?
		`, tier, appID).Scan(&maxRank); err != nil {
			return fmt.Errorf("failed to query destination tier max rank: %w", err)
		}
		if maxRank < 0 {
			maxRank = 0
		}
		if _, err := tx.Exec(`
			INSERT INTO steam_global_tier_order (appid, rank_order)
			VALUES (?, ?)
			ON CONFLICT(appid) DO UPDATE SET rank_order = excluded.rank_order
		`, appID, maxRank+1); err != nil {
			return fmt.Errorf("failed to update global tier order: %w", err)
		}
	}

	return tx.Commit()
}

// RemoveSteamGameRating removes a game's personal rating and its saved global tier order.
func (a *App) RemoveSteamGameRating(appID int) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	if _, err := tx.Exec("DELETE FROM steam_game_ratings WHERE appid = ?", appID); err != nil {
		return fmt.Errorf("failed to delete global rating: %w", err)
	}
	if _, err := tx.Exec("DELETE FROM steam_global_tier_order WHERE appid = ?", appID); err != nil {
		return fmt.Errorf("failed to delete global tier order: %w", err)
	}

	return tx.Commit()
}
