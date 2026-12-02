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

var ownCatalogSyncMu sync.Mutex

// SteamOwnCatalogState represents the synchronization state of the local user's Steam ownership snapshot.
type SteamOwnCatalogState struct {
	SteamID       string `json:"steamId"`
	SyncStatus    string `json:"syncStatus"`
	LastSuccessAt int64  `json:"lastSuccessAt"`
	LastError     string `json:"lastError"`
}

// GetSteamOwnCatalogState returns the current synchronization state of the local user's ownership snapshot.
func (a *App) GetSteamOwnCatalogState() (SteamOwnCatalogState, error) {
	if a.db == nil {
		return SteamOwnCatalogState{}, fmt.Errorf("database not initialized")
	}

	steamID := strings.TrimSpace(a.config.SteamID)
	state := SteamOwnCatalogState{
		SteamID:    steamID,
		SyncStatus: "never",
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	err := a.db.conn.QueryRow(`
		SELECT sync_status, last_success_at, last_error
		FROM steam_owned_catalog_state
		WHERE id = 1
	`).Scan(&state.SyncStatus, &state.LastSuccessAt, &state.LastError)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return state, nil
		}
		return SteamOwnCatalogState{}, fmt.Errorf("failed to query own catalog state: %w", err)
	}

	return state, nil
}

// SyncSteamOwnCatalog fetches and atomically replaces the local user's owned Steam game snapshot.
func (a *App) SyncSteamOwnCatalog() error {
	client := &http.Client{Timeout: 15 * time.Second}
	return a.syncSteamOwnCatalogWithClient(context.Background(), client)
}

func (a *App) syncSteamOwnCatalogWithClient(ctx context.Context, client *http.Client) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	apiKey := strings.TrimSpace(a.config.SteamAPIKey)
	if apiKey == "" {
		return fmt.Errorf("Steam API key not configured")
	}
	steamID := strings.TrimSpace(a.config.SteamID)
	if steamID == "" {
		return fmt.Errorf("Steam ID not configured")
	}

	ownCatalogSyncMu.Lock()
	defer ownCatalogSyncMu.Unlock()

	owned, fetchErr := fetchSteamOwnedLibrary(ctx, client, apiKey, steamID, false)
	now := time.Now().Unix()

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}

	if fetchErr != nil {
		status := "error"
		if errors.Is(fetchErr, ErrSteamLibraryUnavailable) {
			status = "unavailable"
		}
		errMsg := fetchErr.Error()
		if _, err := tx.Exec(`
			INSERT INTO steam_owned_catalog_state (id, sync_status, last_success_at, last_error)
			VALUES (1, ?, 0, ?)
			ON CONFLICT(id) DO UPDATE SET
				sync_status = excluded.sync_status,
				last_error = excluded.last_error
		`, status, errMsg); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("failed to record own catalog sync error: %w", err)
		}
		if err := tx.Commit(); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("failed to commit own catalog sync error: %w", err)
		}
		return fetchErr
	}

	if _, err := tx.Exec(`DELETE FROM steam_owned_catalog_games`); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("failed to clear prior own catalog games: %w", err)
	}

	ownStmt, err := tx.Prepare(`
		INSERT INTO steam_owned_catalog_games (appid, last_seen_at)
		VALUES (?, ?)
	`)
	if err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("failed to prepare own catalog games statement: %w", err)
	}
	defer ownStmt.Close()

	catStmt, err := prepareCatalogUpsertStmt(tx)
	if err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("failed to prepare catalog statement: %w", err)
	}
	defer catStmt.Close()

	for _, game := range owned.Response.Games {
		if _, err := ownStmt.Exec(game.AppID, now); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("failed to insert own catalog game %d: %w", game.AppID, err)
		}
		if err := upsertCatalogGame(catStmt, game.AppID, game.Name, steamHeaderURL(game.AppID)); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("failed to upsert catalog entry %d: %w", game.AppID, err)
		}
	}

	if _, err := tx.Exec(`
		INSERT INTO steam_owned_catalog_state (id, sync_status, last_success_at, last_error)
		VALUES (1, 'ok', ?, '')
		ON CONFLICT(id) DO UPDATE SET
			sync_status = 'ok',
			last_success_at = excluded.last_success_at,
			last_error = ''
	`, now); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("failed to update own catalog state: %w", err)
	}

	if err := tx.Commit(); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("failed to commit own catalog sync: %w", err)
	}

	return nil
}
