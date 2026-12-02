package backend

import (
	"database/sql"
	"fmt"
	"sort"
	"strings"
)

func steamHeaderURL(appID int) string {
	return fmt.Sprintf("https://steamcdn-a.akamaihd.net/steam/apps/%d/header.jpg", appID)
}

func prepareCatalogUpsertStmt(tx *sql.Tx) (*sql.Stmt, error) {
	return tx.Prepare(`
		INSERT INTO steam_tier_catalog (appid, name, header_url, manually_added)
		VALUES (?, ?, ?, 0)
		ON CONFLICT(appid) DO UPDATE SET
			name = CASE WHEN TRIM(excluded.name) != '' THEN excluded.name ELSE steam_tier_catalog.name END,
			header_url = CASE WHEN TRIM(excluded.header_url) != '' THEN excluded.header_url ELSE steam_tier_catalog.header_url END
	`)
}

func upsertCatalogGame(stmt *sql.Stmt, appID int, name string, headerURL string) error {
	catName := strings.TrimSpace(name)
	if catName == "" {
		catName = fmt.Sprintf("Steam app %d", appID)
	}
	_, err := stmt.Exec(appID, catName, headerURL)
	return err
}

func loadFamilyOwnersMap(conn *sql.DB) (map[int][]SteamFamilyOwner, error) {
	ownersMap := make(map[int][]SteamFamilyOwner)
	rows, err := conn.Query(`
		SELECT fg.appid, fm.steamid, fm.alias, fm.sync_status
		FROM steam_family_games fg
		INNER JOIN steam_family_members fm ON fg.steamid = fm.steamid
		WHERE fg.active = 1
		ORDER BY fm.alias COLLATE NOCASE ASC, fm.steamid ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query family owners: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var appID int
		var steamID, alias, syncStatus string
		if err := rows.Scan(&appID, &steamID, &alias, &syncStatus); err != nil {
			return nil, fmt.Errorf("failed to scan family owner: %w", err)
		}
		ownersMap[appID] = append(ownersMap[appID], SteamFamilyOwner{
			SteamID: steamID,
			Alias:   alias,
			Stale:   syncStatus != "ok",
			IsSelf:  false,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate family owners: %w", err)
	}
	return ownersMap, nil
}

// AddSteamTierGame explicitly adds or updates a manual game entry in the inclusive tier catalog.
func (a *App) AddSteamTierGame(appID int, name string) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	if appID <= 0 {
		return fmt.Errorf("appID must be a positive integer")
	}
	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		return fmt.Errorf("game name is required")
	}

	headerURL := steamHeaderURL(appID)

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	_, err := a.db.conn.Exec(`
		INSERT INTO steam_tier_catalog (appid, name, header_url, manually_added)
		VALUES (?, ?, ?, 1)
		ON CONFLICT(appid) DO UPDATE SET
			name = excluded.name,
			header_url = CASE WHEN TRIM(steam_tier_catalog.header_url) != '' THEN steam_tier_catalog.header_url ELSE excluded.header_url END,
			manually_added = 1
	`, appID, trimmedName, headerURL)
	if err != nil {
		return fmt.Errorf("failed to add game to tier catalog: %w", err)
	}
	return nil
}

// GetSteamTierCatalog returns the deduplicated union of personal games, active family sources,
// manual catalog entries, and games referenced by global ratings, annual entries, or backlog.
func (a *App) GetSteamTierCatalog(hideUtilities bool) ([]SteamTierCatalogItem, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	ytStats := a.loadYouTubeGameStats()

	tagMap := make(map[int][]string)
	if tagRows, err := a.db.conn.Query(`SELECT appid, tag FROM steam_tags`); err == nil {
		for tagRows.Next() {
			var appID int
			var tag string
			if err := tagRows.Scan(&appID, &tag); err == nil && !isSteamStoreFeature(tag) {
				tagMap[appID] = append(tagMap[appID], tag)
			}
		}
		tagRows.Close()
	}

	ownersMap, err := loadFamilyOwnersMap(a.db.conn)
	if err != nil {
		return nil, err
	}

	query := `
		WITH all_appids AS (
			SELECT appid FROM steam_games WHERE appid > 0
			UNION
			SELECT fg.appid FROM steam_family_games fg
			INNER JOIN steam_family_members fm ON fg.steamid = fm.steamid
			WHERE fg.active = 1 AND fg.appid > 0
			UNION
			SELECT appid FROM steam_tier_catalog WHERE manually_added = 1 AND appid > 0
			UNION
			SELECT appid FROM steam_game_ratings WHERE appid > 0
			UNION
			SELECT appid FROM steam_year_games WHERE appid > 0
			UNION
			SELECT appid FROM steam_backlog_queue WHERE appid > 0
		)
		SELECT
			ids.appid,
			CASE
				WHEN TRIM(COALESCE(g.name, '')) != '' THEN g.name
				WHEN TRIM(COALESCE(c.name, '')) != '' THEN c.name
				ELSE 'Steam app ' || ids.appid
			END AS resolved_name,
			CASE
				WHEN TRIM(COALESCE(g.header_url, '')) != '' THEN g.header_url
				ELSE COALESCE(c.header_url, '')
			END AS resolved_header,
			CASE WHEN g.appid IS NOT NULL THEN 1 ELSE 0 END AS personal_known,
			COALESCE(g.playtime_forever, 0),
			COALESCE(g.playtime_2weeks, 0),
			COALESCE(a.progress_percent, 0.0),
			COALESCE(d.developers, ''),
			COALESCE(d.publishers, ''),
			COALESCE(b.status, ''),
			COALESCE(b.rank_order, 0),
			COALESCE(b.notes, ''),
			COALESCE(r.tier, ''),
			COALESCE(r.score, 0),
			COALESCE(r.notes, ''),
			COALESCE(c.manually_added, 0)
		FROM all_appids ids
		LEFT JOIN steam_games g ON ids.appid = g.appid
		LEFT JOIN steam_tier_catalog c ON ids.appid = c.appid
		LEFT JOIN steam_achievements a ON ids.appid = a.appid
		LEFT JOIN steam_game_details d ON ids.appid = d.appid
		LEFT JOIN steam_backlog_queue b ON ids.appid = b.appid
		LEFT JOIN steam_game_ratings r ON ids.appid = r.appid
	`
	rows, err := a.db.conn.Query(query)
	if err != nil {
		return nil, fmt.Errorf("failed to query steam tier catalog: %w", err)
	}
	defer rows.Close()

	items := []SteamTierCatalogItem{}
	for rows.Next() {
		var game EnrichedSteamGameItem
		var personalKnownInt, manuallyAddedInt int
		err := rows.Scan(
			&game.AppID,
			&game.Name,
			&game.HeaderURL,
			&personalKnownInt,
			&game.PlaytimeForever,
			&game.Playtime2Weeks,
			&game.AchievementsPct,
			&game.Developers,
			&game.Publishers,
			&game.BacklogStatus,
			&game.BacklogRank,
			&game.BacklogNotes,
			&game.PersonalTier,
			&game.PersonalScore,
			&game.PersonalNotes,
			&manuallyAddedInt,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan tier catalog row: %w", err)
		}

		game.IsUtility = isSteamUtilityApp(game.AppID, game.Name)
		if hideUtilities && game.IsUtility {
			continue
		}

		personalKnown := personalKnownInt == 1
		manuallyAdded := manuallyAddedInt == 1

		if personalKnown {
			game.PlaytimeHours = float64(game.PlaytimeForever) / 60.0
		}
		game.PosterURL = fmt.Sprintf("https://cdn.akamai.steamstatic.com/steam/apps/%d/library_600x900_2x.jpg", game.AppID)

		if tags, ok := tagMap[game.AppID]; ok && len(tags) > 0 {
			game.Genres = strings.Join(tags, ", ")
		}

		norm := normalizeGameTitle(game.Name)
		if yt, ok := ytStats[norm]; ok {
			game.YTVideosCount = yt.count
			game.YTRecordedHours = yt.hours
		}

		owners := ownersMap[game.AppID]
		if owners == nil {
			owners = []SteamFamilyOwner{}
		}

		coverage := computeOwnershipCoverage(personalKnown, owners)
		archived := !personalKnown && len(owners) == 0 && !manuallyAdded

		items = append(items, SteamTierCatalogItem{
			Game:                  game,
			Owners:                owners,
			PersonalPlaytimeKnown: personalKnown,
			ManuallyAdded:         manuallyAdded,
			Archived:              archived,
			OwnedByMe:             nil,
			DetectedCopyCount:     len(owners),
			OwnershipCoverage:     coverage,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate tier catalog: %w", err)
	}

	sort.Slice(items, func(i, j int) bool {
		if items[i].Game.PlaytimeForever != items[j].Game.PlaytimeForever {
			return items[i].Game.PlaytimeForever > items[j].Game.PlaytimeForever
		}
		li := strings.ToLower(items[i].Game.Name)
		lj := strings.ToLower(items[j].Game.Name)
		if li != lj {
			return li < lj
		}
		return items[i].Game.AppID < items[j].Game.AppID
	})

	return items, nil
}

func computeOwnershipCoverage(personalKnown bool, owners []SteamFamilyOwner) string {
	hasFreshFamily := false
	for _, owner := range owners {
		if !owner.Stale {
			hasFreshFamily = true
			break
		}
	}

	if personalKnown || hasFreshFamily {
		return "partial"
	}
	if len(owners) > 0 {
		return "stale"
	}
	return "unknown"
}
