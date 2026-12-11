package backend

import (
	"fmt"
	"strings"
	"time"
)

// SteamPlayNote represents a dated play session note for a Steam game.
type SteamPlayNote struct {
	ID        int64  `json:"id"`
	AppID     int    `json:"appid"`
	CreatedAt int64  `json:"createdAt"`
	Body      string `json:"body"`
	VideoRef  string `json:"videoRef"`
}

// ListSteamPlayNotes returns all play notes for an appID, ordered newest first.
func (a *App) ListSteamPlayNotes(appID int) ([]SteamPlayNote, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}
	if err := validateSteamAppID(appID); err != nil {
		return nil, err
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	rows, err := a.db.conn.Query(`
		SELECT id, appid, created_at, body, video_ref
		FROM steam_play_notes
		WHERE appid = ?
		ORDER BY created_at DESC, id DESC
	`, appID)
	if err != nil {
		return nil, fmt.Errorf("failed to query play notes: %w", err)
	}
	defer rows.Close()

	notes := []SteamPlayNote{}
	for rows.Next() {
		var note SteamPlayNote
		if err := rows.Scan(&note.ID, &note.AppID, &note.CreatedAt, &note.Body, &note.VideoRef); err != nil {
			return nil, fmt.Errorf("failed to scan play note: %w", err)
		}
		notes = append(notes, note)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate play notes: %w", err)
	}

	return notes, nil
}

// AddSteamPlayNote creates a new dated play note for an appID after trimming and validating non-empty body.
func (a *App) AddSteamPlayNote(appID int, body string, videoRef string) (SteamPlayNote, error) {
	if a.db == nil {
		return SteamPlayNote{}, fmt.Errorf("database not initialized")
	}
	if err := validateSteamAppID(appID); err != nil {
		return SteamPlayNote{}, err
	}

	trimmedBody := strings.TrimSpace(body)
	if trimmedBody == "" {
		return SteamPlayNote{}, fmt.Errorf("note body cannot be empty")
	}
	trimmedVideoRef := strings.TrimSpace(videoRef)
	createdAt := time.Now().Unix()

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	res, err := a.db.conn.Exec(`
		INSERT INTO steam_play_notes (appid, created_at, body, video_ref)
		VALUES (?, ?, ?, ?)
	`, appID, createdAt, trimmedBody, trimmedVideoRef)
	if err != nil {
		return SteamPlayNote{}, fmt.Errorf("failed to insert play note: %w", err)
	}

	id, err := res.LastInsertId()
	if err != nil {
		return SteamPlayNote{}, fmt.Errorf("failed to retrieve inserted play note id: %w", err)
	}

	return SteamPlayNote{
		ID:        id,
		AppID:     appID,
		CreatedAt: createdAt,
		Body:      trimmedBody,
		VideoRef:  trimmedVideoRef,
	}, nil
}

// UpdateSteamPlayNote updates the body of an existing play note after trimming and validating non-empty body.
func (a *App) UpdateSteamPlayNote(id int64, body string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	if id <= 0 {
		return fmt.Errorf("note id must be a positive integer, got %d", id)
	}

	trimmedBody := strings.TrimSpace(body)
	if trimmedBody == "" {
		return fmt.Errorf("note body cannot be empty")
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	res, err := a.db.conn.Exec(`
		UPDATE steam_play_notes
		SET body = ?
		WHERE id = ?
	`, trimmedBody, id)
	if err != nil {
		return fmt.Errorf("failed to update play note: %w", err)
	}

	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to check updated play note rows: %w", err)
	}
	if affected == 0 {
		return fmt.Errorf("play note %d not found", id)
	}

	return nil
}

// DeleteSteamPlayNote removes a play note by ID.
func (a *App) DeleteSteamPlayNote(id int64) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	if id <= 0 {
		return fmt.Errorf("note id must be a positive integer, got %d", id)
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	if _, err := a.db.conn.Exec("DELETE FROM steam_play_notes WHERE id = ?", id); err != nil {
		return fmt.Errorf("failed to delete play note: %w", err)
	}

	return nil
}
