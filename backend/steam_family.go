package backend

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

const maxSteamFamilyMembers = 5

var steamID64Pattern = regexp.MustCompile(`^\d{17}$`)

// normalizeSteamID64 normalizes a 17-digit SteamID64 or a Steam /profiles/<SteamID64> URL.
func normalizeSteamID64(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", fmt.Errorf("SteamID is required: provide a 17-digit SteamID64 or a /profiles/<SteamID64> URL")
	}

	if steamID64Pattern.MatchString(trimmed) {
		return trimmed, nil
	}

	// Handle full URLs or relative /profiles/<id> paths
	candidatePath := trimmed
	if strings.Contains(trimmed, "://") {
		parsed, err := url.Parse(trimmed)
		if err != nil {
			return "", fmt.Errorf("invalid Steam profile URL: provide a 17-digit SteamID64 or a /profiles/<SteamID64> URL")
		}
		candidatePath = parsed.Path
	} else if strings.HasPrefix(trimmed, "steamcommunity.com/") {
		candidatePath = "/" + strings.TrimPrefix(trimmed, "steamcommunity.com/")
	}

	if idx := strings.Index(candidatePath, "/profiles/"); idx >= 0 {
		rest := candidatePath[idx+len("/profiles/"):]
		rest = strings.SplitN(rest, "/", 2)[0]
		rest = strings.SplitN(rest, "?", 2)[0]
		rest = strings.SplitN(rest, "#", 2)[0]
		rest = strings.TrimSpace(rest)
		if steamID64Pattern.MatchString(rest) {
			return rest, nil
		}
	}

	return "", fmt.Errorf("unsupported SteamID format %q: provide a 17-digit SteamID64 or a /profiles/<SteamID64> URL", trimmed)
}

// GetSteamFamilyMembers returns all configured family members sorted by alias then SteamID.
func (a *App) GetSteamFamilyMembers() ([]SteamFamilyMember, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	rows, err := a.db.conn.Query(`
		SELECT steamid, alias, sync_status, last_success_at, last_error
		FROM steam_family_members
		ORDER BY alias COLLATE NOCASE ASC, steamid ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query family members: %w", err)
	}
	defer rows.Close()

	members := []SteamFamilyMember{}
	for rows.Next() {
		var m SteamFamilyMember
		if err := rows.Scan(&m.SteamID, &m.Alias, &m.SyncStatus, &m.LastSuccessAt, &m.LastError); err != nil {
			return nil, fmt.Errorf("failed to scan family member: %w", err)
		}
		members = append(members, m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate family members: %w", err)
	}

	return members, nil
}

// UpsertSteamFamilyMember adds or renames a family member profile (max 5 other members).
func (a *App) UpsertSteamFamilyMember(steamID string, alias string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	normalizedID, err := normalizeSteamID64(steamID)
	if err != nil {
		return err
	}

	trimmedAlias := strings.TrimSpace(alias)
	if trimmedAlias == "" {
		return fmt.Errorf("alias is required")
	}

	if selfRaw := strings.TrimSpace(a.config.SteamID); selfRaw != "" {
		if selfID, err := normalizeSteamID64(selfRaw); err == nil && selfID == normalizedID {
			return fmt.Errorf("cannot add your own SteamID as a family member")
		}
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	var exists int
	err = a.db.conn.QueryRow(`SELECT 1 FROM steam_family_members WHERE steamid = ?`, normalizedID).Scan(&exists)
	if err != nil {
		var count int
		if err := a.db.conn.QueryRow(`SELECT COUNT(*) FROM steam_family_members`).Scan(&count); err != nil {
			return fmt.Errorf("failed to count family members: %w", err)
		}
		if count >= maxSteamFamilyMembers {
			return fmt.Errorf("maximum of %d family members allowed", maxSteamFamilyMembers)
		}
	}

	_, err = a.db.conn.Exec(`
		INSERT INTO steam_family_members (steamid, alias)
		VALUES (?, ?)
		ON CONFLICT(steamid) DO UPDATE SET
			alias = excluded.alias
	`, normalizedID, trimmedAlias)
	if err != nil {
		return fmt.Errorf("failed to save family member: %w", err)
	}
	return nil
}

// RemoveSteamFamilyMember removes a family member and their source ownership rows while retaining catalog and journal history.
func (a *App) RemoveSteamFamilyMember(steamID string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}

	normalizedID, err := normalizeSteamID64(steamID)
	if err != nil {
		return err
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}

	if _, err := tx.Exec(`DELETE FROM steam_family_games WHERE steamid = ?`, normalizedID); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("failed to delete family member games: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM steam_family_members WHERE steamid = ?`, normalizedID); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("failed to delete family member: %w", err)
	}

	if err := tx.Commit(); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("failed to commit family member removal: %w", err)
	}
	return nil
}
