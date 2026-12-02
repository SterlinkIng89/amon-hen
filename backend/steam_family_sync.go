package backend

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

var (
	familyMemberLocksMu sync.Mutex
	familyMemberLocks   = make(map[string]*sync.Mutex)
)

func getFamilyMemberMutex(steamID string) *sync.Mutex {
	familyMemberLocksMu.Lock()
	defer familyMemberLocksMu.Unlock()
	mu, ok := familyMemberLocks[steamID]
	if !ok {
		mu = &sync.Mutex{}
		familyMemberLocks[steamID] = mu
	}
	return mu
}

// SyncSteamFamilyMember fetches and atomically updates one family member's owned game catalog.
func (a *App) SyncSteamFamilyMember(steamID string) (SteamFamilyMember, error) {
	client := &http.Client{Timeout: 15 * time.Second}
	return a.syncSteamFamilyMemberWithClient(context.Background(), client, steamID)
}

func (a *App) syncSteamFamilyMemberWithClient(
	ctx context.Context,
	client *http.Client,
	steamID string,
) (SteamFamilyMember, error) {
	if a.db == nil {
		return SteamFamilyMember{}, fmt.Errorf("database not initialized")
	}

	normalizedID, err := normalizeSteamID64(steamID)
	if err != nil {
		return SteamFamilyMember{}, err
	}

	apiKey := strings.TrimSpace(a.config.SteamAPIKey)
	if apiKey == "" {
		return SteamFamilyMember{}, fmt.Errorf("Steam API key not configured")
	}

	memberMu := getFamilyMemberMutex(normalizedID)
	memberMu.Lock()
	defer memberMu.Unlock()

	// Verify member exists before making network request (without holding DB lock across HTTP)
	a.db.mu.Lock()
	var current SteamFamilyMember
	err = a.db.conn.QueryRow(`
		SELECT steamid, alias, sync_status, last_success_at, last_error
		FROM steam_family_members
		WHERE steamid = ?
	`, normalizedID).Scan(&current.SteamID, &current.Alias, &current.SyncStatus, &current.LastSuccessAt, &current.LastError)
	a.db.mu.Unlock()
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return SteamFamilyMember{}, fmt.Errorf("family member %s not found", normalizedID)
		}
		return SteamFamilyMember{}, fmt.Errorf("failed to load family member: %w", err)
	}

	owned, fetchErr := fetchSteamOwnedLibrary(ctx, client, apiKey, normalizedID, false)
	now := time.Now().Unix()

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return current, fmt.Errorf("failed to begin transaction: %w", err)
	}

	// Recheck membership inside transaction so a member removed during HTTP is not resurrected
	var latest SteamFamilyMember
	err = tx.QueryRow(`
		SELECT steamid, alias, sync_status, last_success_at, last_error
		FROM steam_family_members
		WHERE steamid = ?
	`, normalizedID).Scan(&latest.SteamID, &latest.Alias, &latest.SyncStatus, &latest.LastSuccessAt, &latest.LastError)
	if err != nil {
		_ = tx.Rollback()
		if errors.Is(err, sql.ErrNoRows) {
			return SteamFamilyMember{}, fmt.Errorf("family member %s was removed during sync", normalizedID)
		}
		return current, fmt.Errorf("failed to recheck family member: %w", err)
	}

	if fetchErr != nil {
		status := "error"
		if errors.Is(fetchErr, ErrSteamLibraryUnavailable) {
			status = "unavailable"
		}
		errMsg := fetchErr.Error()
		if _, err := tx.Exec(`
			UPDATE steam_family_members
			SET sync_status = ?, last_error = ?
			WHERE steamid = ?
		`, status, errMsg, normalizedID); err != nil {
			_ = tx.Rollback()
			return latest, fmt.Errorf("failed to record family sync error: %w", err)
		}
		if err := tx.Commit(); err != nil {
			_ = tx.Rollback()
			return latest, fmt.Errorf("failed to commit family sync error: %w", err)
		}
		latest.SyncStatus = status
		latest.LastError = errMsg
		return latest, fetchErr
	}

	if _, err := tx.Exec(`UPDATE steam_family_games SET active = 0 WHERE steamid = ?`, normalizedID); err != nil {
		_ = tx.Rollback()
		return latest, fmt.Errorf("failed to deactivate prior family games: %w", err)
	}

	fgStmt, err := tx.Prepare(`
		INSERT INTO steam_family_games (steamid, appid, active, last_seen_at)
		VALUES (?, ?, 1, ?)
		ON CONFLICT(steamid, appid) DO UPDATE SET
			active = 1,
			last_seen_at = excluded.last_seen_at
	`)
	if err != nil {
		_ = tx.Rollback()
		return latest, fmt.Errorf("failed to prepare family games statement: %w", err)
	}
	defer fgStmt.Close()

	catStmt, err := prepareCatalogUpsertStmt(tx)
	if err != nil {
		_ = tx.Rollback()
		return latest, fmt.Errorf("failed to prepare catalog statement: %w", err)
	}
	defer catStmt.Close()

	for _, game := range owned.Response.Games {
		if _, err := fgStmt.Exec(normalizedID, game.AppID, now); err != nil {
			_ = tx.Rollback()
			return latest, fmt.Errorf("failed to upsert family game %d: %w", game.AppID, err)
		}
		if err := upsertCatalogGame(catStmt, game.AppID, game.Name, steamHeaderURL(game.AppID)); err != nil {
			_ = tx.Rollback()
			return latest, fmt.Errorf("failed to upsert catalog entry %d: %w", game.AppID, err)
		}
	}

	if _, err := tx.Exec(`
		UPDATE steam_family_members
		SET sync_status = 'ok', last_success_at = ?, last_error = ''
		WHERE steamid = ?
	`, now, normalizedID); err != nil {
		_ = tx.Rollback()
		return latest, fmt.Errorf("failed to update family member status: %w", err)
	}

	if err := tx.Commit(); err != nil {
		_ = tx.Rollback()
		return latest, fmt.Errorf("failed to commit family sync: %w", err)
	}

	latest.SyncStatus = "ok"
	latest.LastSuccessAt = now
	latest.LastError = ""
	return latest, nil
}
