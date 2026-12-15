package backend

import (
	"database/sql"
	"fmt"
	"time"
)

var tierDefaultScores = map[string]int{
	"S": 10,
	"A": 8,
	"B": 6,
	"C": 4,
	"D": 2,
}

func validateSteamTierOrderYear(year int, now time.Time) error {
	if year == 0 {
		return nil
	}
	return validateSteamJournalYear(year, now)
}

func sqlTierSortExpr(tierCol string) string {
	return fmt.Sprintf(`CASE %s
		WHEN 'S' THEN 1
		WHEN 'A' THEN 2
		WHEN 'B' THEN 3
		WHEN 'C' THEN 4
		WHEN 'D' THEN 5
		ELSE 6
	END ASC`, tierCol)
}

func sqlResolvedNameExpr(appIDCol string) string {
	return fmt.Sprintf(`CASE
		WHEN TRIM(COALESCE(g.name, '')) != '' THEN g.name
		WHEN TRIM(COALESCE(c.name, '')) != '' THEN c.name
		ELSE 'Steam app ' || %s
	END`, appIDCol)
}

func sqlTierFallbackOrderBy(appIDCol string, scoreExpr string, rankExpr string) string {
	nameExpr := sqlResolvedNameExpr(appIDCol)
	return fmt.Sprintf(`
		CASE WHEN %s > 0 THEN 0 ELSE 1 END ASC,
		%s ASC,
		%s DESC,
		COALESCE(g.playtime_forever, 0) DESC,
		LOWER(%s) ASC,
		%s ASC,
		%s ASC`, rankExpr, rankExpr, scoreExpr, nameExpr, nameExpr, appIDCol)
}

// GetSteamTierPositions returns tier-ordered positions for Global (year=0) or an annual journal.
func (a *App) GetSteamTierPositions(year int) ([]SteamTierPosition, error) {
	if a.db == nil {
		return nil, fmt.Errorf("database not initialized")
	}
	if err := validateSteamTierOrderYear(year, time.Now()); err != nil {
		return nil, err
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	var query string
	var args []any
	if year == 0 {
		query = `
			SELECT r.appid, r.tier
			FROM steam_game_ratings r
			LEFT JOIN steam_global_tier_order o ON r.appid = o.appid
			LEFT JOIN steam_games g ON r.appid = g.appid
			LEFT JOIN steam_tier_catalog c ON r.appid = c.appid
			ORDER BY ` + sqlTierSortExpr("r.tier") + `,` +
			sqlTierFallbackOrderBy("r.appid", "r.score", "COALESCE(o.rank_order, 0)")
	} else {
		query = `
			SELECT y.appid, y.tier
			FROM steam_year_games y
			LEFT JOIN steam_games g ON y.appid = g.appid
			LEFT JOIN steam_tier_catalog c ON y.appid = c.appid
			WHERE y.year = ? AND y.tier IS NOT NULL
			ORDER BY ` + sqlTierSortExpr("y.tier") + `,` +
			sqlTierFallbackOrderBy("y.appid", "COALESCE(y.score, 0)", "y.rank_order")
		args = append(args, year)
	}

	rows, err := a.db.conn.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to query tier positions: %w", err)
	}
	defer rows.Close()

	positions := []SteamTierPosition{}
	currentTier := ""
	tierRank := 0
	for rows.Next() {
		var appID int
		var tier string
		if err := rows.Scan(&appID, &tier); err != nil {
			return nil, fmt.Errorf("failed to scan tier position: %w", err)
		}
		if tier != currentTier {
			currentTier = tier
			tierRank = 0
		}
		tierRank++
		positions = append(positions, SteamTierPosition{
			AppID:     appID,
			RankOrder: tierRank,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate tier positions: %w", err)
	}

	return positions, nil
}

func loadTierAppIDsTx(tx *sql.Tx, year int, tier string, excludeAppID int) ([]int, error) {
	var query string
	var args []any
	if year == 0 {
		query = `
			SELECT r.appid
			FROM steam_game_ratings r
			LEFT JOIN steam_global_tier_order o ON r.appid = o.appid
			LEFT JOIN steam_games g ON r.appid = g.appid
			LEFT JOIN steam_tier_catalog c ON r.appid = c.appid
			WHERE r.tier = ? AND r.appid != ?
			ORDER BY ` + sqlTierFallbackOrderBy("r.appid", "r.score", "COALESCE(o.rank_order, 0)")
		args = []any{tier, excludeAppID}
	} else {
		query = `
			SELECT y.appid
			FROM steam_year_games y
			LEFT JOIN steam_games g ON y.appid = g.appid
			LEFT JOIN steam_tier_catalog c ON y.appid = c.appid
			WHERE y.year = ? AND y.tier = ? AND y.appid != ?
			ORDER BY ` + sqlTierFallbackOrderBy("y.appid", "COALESCE(y.score, 0)", "y.rank_order")
		args = []any{year, tier, excludeAppID}
	}

	rows, err := tx.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to query tier members: %w", err)
	}
	defer rows.Close()

	var appIDs []int
	for rows.Next() {
		var id int
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("failed to scan tier member: %w", err)
		}
		appIDs = append(appIDs, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate tier members: %w", err)
	}
	return appIDs, nil
}

func insertBeforeAppID(appIDs []int, appID int, beforeAppID int) ([]int, bool) {
	if beforeAppID == 0 {
		return append(appIDs, appID), true
	}
	for i, id := range appIDs {
		if id == beforeAppID {
			out := make([]int, 0, len(appIDs)+1)
			out = append(out, appIDs[:i]...)
			out = append(out, appID)
			out = append(out, appIDs[i:]...)
			return out, true
		}
	}
	return nil, false
}

func writeTierOrderTx(tx *sql.Tx, year int, appIDs []int) error {
	if year == 0 {
		stmt, err := tx.Prepare(`
			INSERT INTO steam_global_tier_order (appid, rank_order)
			VALUES (?, ?)
			ON CONFLICT(appid) DO UPDATE SET rank_order = excluded.rank_order
		`)
		if err != nil {
			return fmt.Errorf("failed to prepare global order statement: %w", err)
		}
		defer stmt.Close()
		for i, id := range appIDs {
			if _, err := stmt.Exec(id, i+1); err != nil {
				return fmt.Errorf("failed to write global tier order for appid %d: %w", id, err)
			}
		}
		return nil
	}

	stmt, err := tx.Prepare(`UPDATE steam_year_games SET rank_order = ? WHERE year = ? AND appid = ?`)
	if err != nil {
		return fmt.Errorf("failed to prepare annual order statement: %w", err)
	}
	defer stmt.Close()
	for i, id := range appIDs {
		if _, err := stmt.Exec(i+1, year, id); err != nil {
			return fmt.Errorf("failed to write annual tier order for appid %d: %w", id, err)
		}
	}
	return nil
}

type tierMoveSource struct {
	tier      string
	score     int
	notes     string
	hasRating bool
}

func loadMoveSourceTx(tx *sql.Tx, year int, appID int) (tierMoveSource, error) {
	var src tierMoveSource
	if year == 0 {
		err := tx.QueryRow(`SELECT tier, score, notes FROM steam_game_ratings WHERE appid = ?`, appID).
			Scan(&src.tier, &src.score, &src.notes)
		if err == nil {
			src.hasRating = true
			return src, nil
		}
		if err != sql.ErrNoRows {
			return src, fmt.Errorf("failed to query global rating for move: %w", err)
		}
		inCatalog, catErr := isAppIDInCatalog(tx, appID)
		if catErr != nil {
			return src, catErr
		}
		if !inCatalog {
			return src, fmt.Errorf("appid %d is not in the catalog", appID)
		}
		return src, nil
	}

	var tierNull sql.NullString
	var scoreNull sql.NullInt64
	err := tx.QueryRow(`SELECT tier, score, notes FROM steam_year_games WHERE year = ? AND appid = ?`, year, appID).
		Scan(&tierNull, &scoreNull, &src.notes)
	if err == sql.ErrNoRows {
		return src, fmt.Errorf("appid %d is not in the %d journal", appID, year)
	}
	if err != nil {
		return src, fmt.Errorf("failed to query annual entry for move: %w", err)
	}
	if tierNull.Valid {
		src.tier = tierNull.String
		src.hasRating = true
	}
	if scoreNull.Valid {
		src.score = int(scoreNull.Int64)
	}
	return src, nil
}

func saveMoveRatingTx(tx *sql.Tx, year int, appID int, tier string, score int, notes string, ts int64) error {
	if year == 0 {
		if _, err := tx.Exec(`
			INSERT INTO steam_game_ratings (appid, tier, score, notes, updated_at)
			VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(appid) DO UPDATE SET
				tier = excluded.tier,
				score = excluded.score,
				notes = excluded.notes,
				updated_at = excluded.updated_at
		`, appID, tier, score, notes, ts); err != nil {
			return fmt.Errorf("failed to update global rating on move: %w", err)
		}
		return nil
	}

	if _, err := tx.Exec(`
		UPDATE steam_year_games
		SET tier = ?, score = ?, updated_at = ?
		WHERE year = ? AND appid = ?
	`, tier, score, ts, year, appID); err != nil {
		return fmt.Errorf("failed to update annual rating on move: %w", err)
	}
	return nil
}

// MoveSteamTierGame transactionally moves a game to a target tier and position (beforeAppID=0 appends).
func (a *App) MoveSteamTierGame(year int, appID int, tier string, beforeAppID int) error {
	if a.db == nil {
		return fmt.Errorf("database not initialized")
	}
	now := time.Now()
	if err := validateSteamTierOrderYear(year, now); err != nil {
		return err
	}
	if err := validateSteamAppID(appID); err != nil {
		return err
	}
	validTier, err := validateSteamRatingTier(tier)
	if err != nil {
		return err
	}
	if beforeAppID < 0 {
		return fmt.Errorf("beforeAppID must be non-negative, got %d", beforeAppID)
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	src, err := loadMoveSourceTx(tx, year, appID)
	if err != nil {
		return err
	}

	if beforeAppID == appID {
		if src.tier == validTier {
			return nil
		}
		return fmt.Errorf("anchor appid %d is not in destination tier %s", beforeAppID, validTier)
	}

	targetList, err := loadTierAppIDsTx(tx, year, validTier, appID)
	if err != nil {
		return err
	}

	newTargetList, ok := insertBeforeAppID(targetList, appID, beforeAppID)
	if !ok {
		return fmt.Errorf("anchor appid %d is not in destination tier %s", beforeAppID, validTier)
	}

	finalScore := src.score
	if !src.hasRating || finalScore < 1 || finalScore > 10 {
		finalScore = tierDefaultScores[validTier]
	}

	if err := saveMoveRatingTx(tx, year, appID, validTier, finalScore, src.notes, now.Unix()); err != nil {
		return err
	}
	if err := writeTierOrderTx(tx, year, newTargetList); err != nil {
		return err
	}

	if src.tier != "" && src.tier != validTier {
		sourceList, err := loadTierAppIDsTx(tx, year, src.tier, appID)
		if err != nil {
			return err
		}
		if err := writeTierOrderTx(tx, year, sourceList); err != nil {
			return err
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit tier move: %w", err)
	}
	return nil
}

type yearRankRow struct {
	appID int
	tier  string
	score int
	notes string
}

func loadYearRankedGamesTx(tx *sql.Tx, year int) ([]yearRankRow, error) {
	rows, err := tx.Query(`
		SELECT y.appid, y.tier, y.score, y.notes
		FROM steam_year_games y
		LEFT JOIN steam_games g ON y.appid = g.appid
		LEFT JOIN steam_tier_catalog c ON y.appid = c.appid
		WHERE y.year = ? AND y.tier IS NOT NULL AND y.appid > 0
		ORDER BY `+sqlTierSortExpr("y.tier")+`,`+
		sqlTierFallbackOrderBy("y.appid", "COALESCE(y.score, 0)", "y.rank_order"), year)
	if err != nil {
		return nil, fmt.Errorf("failed to query annual rankings: %w", err)
	}
	defer rows.Close()

	var ranked []yearRankRow
	for rows.Next() {
		var r yearRankRow
		var scoreNull sql.NullInt64
		if err := rows.Scan(&r.appID, &r.tier, &scoreNull, &r.notes); err != nil {
			return nil, fmt.Errorf("failed to scan annual ranking: %w", err)
		}
		if scoreNull.Valid && scoreNull.Int64 >= 1 && scoreNull.Int64 <= 10 {
			r.score = int(scoreNull.Int64)
		} else {
			r.score = tierDefaultScores[r.tier]
		}
		ranked = append(ranked, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate annual rankings: %w", err)
	}
	return ranked, nil
}

func loadGlobalRatingTiersTx(tx *sql.Tx) (map[int]string, error) {
	rows, err := tx.Query(`SELECT appid, tier FROM steam_game_ratings`)
	if err != nil {
		return nil, fmt.Errorf("failed to query global ratings: %w", err)
	}
	defer rows.Close()

	tiers := make(map[int]string)
	for rows.Next() {
		var appID int
		var tier string
		if err := rows.Scan(&appID, &tier); err != nil {
			return nil, fmt.Errorf("failed to scan global rating: %w", err)
		}
		tiers[appID] = tier
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate global ratings: %w", err)
	}
	return tiers, nil
}

func reorderGlobalTierAfterCopyTx(
	tx *sql.Tx,
	tier string,
	copiedIDs []int,
	copiedSet map[int]bool,
	overwrite bool,
) error {
	existingOrder, err := loadTierAppIDsTx(tx, 0, tier, 0)
	if err != nil {
		return err
	}
	uncopied := make([]int, 0, len(existingOrder))
	for _, id := range existingOrder {
		if !copiedSet[id] {
			uncopied = append(uncopied, id)
		}
	}

	finalOrder := make([]int, 0, len(copiedIDs)+len(uncopied))
	if overwrite {
		finalOrder = append(finalOrder, copiedIDs...)
		finalOrder = append(finalOrder, uncopied...)
	} else {
		finalOrder = append(finalOrder, uncopied...)
		finalOrder = append(finalOrder, copiedIDs...)
	}
	return writeTierOrderTx(tx, 0, finalOrder)
}

// CopySteamYearRanksToGlobal copies all ranked games from an annual journal into Global ratings
// within a single transaction, leaving the source year's rankings untouched.
func (a *App) CopySteamYearRanksToGlobal(year int, overwrite bool) (SteamRankCopyResult, error) {
	if a.db == nil {
		return SteamRankCopyResult{}, fmt.Errorf("database not initialized")
	}
	now := time.Now()
	if err := validateSteamJournalYear(year, now); err != nil {
		return SteamRankCopyResult{}, err
	}

	a.db.mu.Lock()
	defer a.db.mu.Unlock()

	tx, err := a.db.conn.Begin()
	if err != nil {
		return SteamRankCopyResult{}, fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	yearRanks, err := loadYearRankedGamesTx(tx, year)
	if err != nil {
		return SteamRankCopyResult{}, err
	}
	globalTiers, err := loadGlobalRatingTiersTx(tx)
	if err != nil {
		return SteamRankCopyResult{}, err
	}

	stmt, err := tx.Prepare(`
		INSERT INTO steam_game_ratings (appid, tier, score, notes, updated_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(appid) DO UPDATE SET
			tier = excluded.tier,
			score = excluded.score,
			notes = excluded.notes,
			updated_at = excluded.updated_at
	`)
	if err != nil {
		return SteamRankCopyResult{}, fmt.Errorf("failed to prepare global rank copy statement: %w", err)
	}
	defer stmt.Close()

	var result SteamRankCopyResult
	copiedByTier := make(map[string][]int)
	copiedSet := make(map[int]bool)
	touchedTiers := make(map[string]bool)
	ts := now.Unix()

	for _, row := range yearRanks {
		existingTier, existsInGlobal := globalTiers[row.appID]
		if existsInGlobal && !overwrite {
			result.Skipped++
			continue
		}
		if _, err := stmt.Exec(row.appID, row.tier, row.score, row.notes, ts); err != nil {
			return SteamRankCopyResult{}, fmt.Errorf("failed to copy rank for appid %d: %w", row.appID, err)
		}
		copiedByTier[row.tier] = append(copiedByTier[row.tier], row.appID)
		copiedSet[row.appID] = true
		touchedTiers[row.tier] = true
		if existsInGlobal && existingTier != row.tier {
			touchedTiers[existingTier] = true
		}
		result.Copied++
	}

	for _, tier := range []string{"S", "A", "B", "C", "D"} {
		if !touchedTiers[tier] {
			continue
		}
		if err := reorderGlobalTierAfterCopyTx(tx, tier, copiedByTier[tier], copiedSet, overwrite); err != nil {
			return SteamRankCopyResult{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return SteamRankCopyResult{}, fmt.Errorf("failed to commit year rank copy: %w", err)
	}
	return result, nil
}
