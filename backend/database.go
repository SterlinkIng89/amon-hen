package backend

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

type DB struct {
	conn *sql.DB
	mu   sync.Mutex
}

func (a *App) initDB() error {
	base, err := os.UserConfigDir()
	if err != nil {
		base = os.TempDir()
	}
	dir := filepath.Join(base, appDirName())
	os.MkdirAll(dir, 0755)

	dbPath := filepath.Join(dir, "amonhen.db")
	conn, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return fmt.Errorf("failed to open database: %w", err)
	}

	a.db = &DB{conn: conn}
	return a.db.migrate()
}

func (db *DB) migrate() error {
	var playNotesTableCount int
	if err := db.conn.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='steam_play_notes'").Scan(&playNotesTableCount); err != nil {
		return fmt.Errorf("failed to check steam_play_notes table existence: %w", err)
	}

	queries := []string{
		`CREATE TABLE IF NOT EXISTS yt_videos (
			id TEXT PRIMARY KEY,
			title TEXT,
			description TEXT,
			published_at TEXT,
			thumbnail_url TEXT,
			view_count INTEGER,
			like_count INTEGER,
			duration TEXT,
			privacy TEXT,
			local_file TEXT,
			game_tag TEXT,
			episode INTEGER,
			monetization_status TEXT DEFAULT 'monetized',
			rejection_reason TEXT DEFAULT '',
			status_issues TEXT DEFAULT '',
			custom_thumb_updated_at INTEGER DEFAULT 0,
			custom_thumb_episode INTEGER DEFAULT 0,
			synced_at INTEGER
		)`,
		`CREATE TABLE IF NOT EXISTS yt_playlists (
			id TEXT PRIMARY KEY,
			title TEXT,
			description TEXT,
			video_count INTEGER,
			thumbnail_url TEXT,
			published_at TEXT,
			synced_at INTEGER,
			privacy TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS yt_playlist_items (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			playlist_id TEXT,
			video_id TEXT,
			position INTEGER
		)`,
		`CREATE INDEX IF NOT EXISTS idx_yt_playlist_items_pl ON yt_playlist_items(playlist_id, position)`,
		`CREATE INDEX IF NOT EXISTS idx_yt_playlist_items_vid ON yt_playlist_items(video_id)`,
		`CREATE TABLE IF NOT EXISTS api_logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			ts INTEGER NOT NULL,
			operation TEXT NOT NULL,
			resource_id TEXT NOT NULL DEFAULT '',
			resource_title TEXT NOT NULL DEFAULT '',
			success INTEGER NOT NULL DEFAULT 1,
			error_msg TEXT NOT NULL DEFAULT '',
			quota_cost INTEGER NOT NULL DEFAULT 0,
			duration_ms INTEGER NOT NULL DEFAULT 0
		)`,
		`CREATE TABLE IF NOT EXISTS steam_app_cache (
			game_name TEXT PRIMARY KEY,
			app_id TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS steam_games (
			appid INTEGER PRIMARY KEY,
			name TEXT,
			playtime_forever INTEGER,
			playtime_2weeks INTEGER,
			header_url TEXT,
			rtime_last_played INTEGER NOT NULL DEFAULT 0
		)`,
		`CREATE TABLE IF NOT EXISTS steam_game_details (
			appid INTEGER PRIMARY KEY,
			developers TEXT,
			publishers TEXT,
			synced_at INTEGER
		)`,
		`CREATE TABLE IF NOT EXISTS steam_tags (
			appid INTEGER,
			tag TEXT,
			PRIMARY KEY (appid, tag)
		)`,
		`CREATE TABLE IF NOT EXISTS steam_achievements (
			appid INTEGER PRIMARY KEY,
			total_achievements INTEGER,
			achieved INTEGER,
			progress_percent REAL
		)`,
		`CREATE TABLE IF NOT EXISTS steam_publishers (
			appid INTEGER,
			publisher TEXT,
			PRIMARY KEY (appid, publisher)
		)`,
		`CREATE TABLE IF NOT EXISTS steam_developers (
			appid INTEGER,
			developer TEXT,
			PRIMARY KEY (appid, developer)
		)`,
		`CREATE TABLE IF NOT EXISTS upload_sessions (
			video_path TEXT PRIMARY KEY,
			upload_url TEXT NOT NULL,
			total_bytes INTEGER NOT NULL,
			bytes_uploaded INTEGER DEFAULT 0,
			file_mtime INTEGER DEFAULT 0,
			title TEXT,
			description TEXT,
			privacy TEXT,
			playlist_id TEXT,
			game_tag TEXT,
			episode INTEGER DEFAULT 0,
			status TEXT DEFAULT 'uploading',
			updated_at INTEGER
		)`,
		`CREATE TABLE IF NOT EXISTS steam_backlog_queue (
			appid INTEGER PRIMARY KEY,
			rank_order INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'up_next',
			legacy_status TEXT NOT NULL DEFAULT '',
			notes TEXT NOT NULL DEFAULT '',
			added_at INTEGER NOT NULL DEFAULT 0
		)`,
		`CREATE TABLE IF NOT EXISTS steam_game_ratings (
			appid INTEGER PRIMARY KEY,
			tier TEXT NOT NULL DEFAULT 'A',
			score INTEGER NOT NULL DEFAULT 8,
			notes TEXT NOT NULL DEFAULT '',
			updated_at INTEGER NOT NULL DEFAULT 0
		)`,
		`CREATE TABLE IF NOT EXISTS exported_videos (
			export_id TEXT PRIMARY KEY,
			source_path TEXT NOT NULL,
			exported_path TEXT NOT NULL,
			target_title TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			privacy TEXT NOT NULL DEFAULT 'private',
			game_tag TEXT NOT NULL DEFAULT '',
			playlist_id TEXT NOT NULL DEFAULT '',
			playlist_title TEXT NOT NULL DEFAULT '',
			episode INTEGER NOT NULL DEFAULT 0,
			content_type TEXT NOT NULL DEFAULT '',
			tags TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'exported',
			youtube_id TEXT NOT NULL DEFAULT '',
			error_msg TEXT NOT NULL DEFAULT '',
			exported_at INTEGER NOT NULL,
			applied_at INTEGER NOT NULL DEFAULT 0
		)`,
		`CREATE INDEX IF NOT EXISTS idx_exported_videos_status ON exported_videos(status)`,
		`CREATE INDEX IF NOT EXISTS idx_exported_videos_source ON exported_videos(source_path)`,
		`CREATE TABLE IF NOT EXISTS video_backups (
			source_path TEXT PRIMARY KEY,
			backup_path TEXT NOT NULL,
			folder_root TEXT NOT NULL,
			file_size INTEGER NOT NULL DEFAULT 0,
			file_mtime INTEGER NOT NULL DEFAULT 0,
			backed_up_at INTEGER NOT NULL,
			status TEXT NOT NULL DEFAULT 'backed_up'
		)`,
		`CREATE INDEX IF NOT EXISTS idx_video_backups_folder ON video_backups(folder_root)`,
		`CREATE TABLE IF NOT EXISTS title_normalization_drafts (
			video_id TEXT PRIMARY KEY,
			playlist_id TEXT NOT NULL DEFAULT '',
			game_tag TEXT NOT NULL DEFAULT '',
			profile_type TEXT NOT NULL DEFAULT '',
			event TEXT NOT NULL DEFAULT '',
			game_mode TEXT NOT NULL DEFAULT '',
			date_override TEXT NOT NULL DEFAULT '',
			episode INTEGER NOT NULL DEFAULT 0,
			custom_vars_json TEXT NOT NULL DEFAULT '{}',
			proposed_title TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'draft',
			updated_at INTEGER NOT NULL DEFAULT 0
		)`,
		`CREATE INDEX IF NOT EXISTS idx_title_norm_drafts_playlist ON title_normalization_drafts(playlist_id)`,
		`CREATE TABLE IF NOT EXISTS steam_tier_catalog (
			appid INTEGER PRIMARY KEY CHECK (appid > 0),
			name TEXT NOT NULL,
			header_url TEXT NOT NULL DEFAULT '',
			manually_added INTEGER NOT NULL DEFAULT 0 CHECK (manually_added IN (0,1))
		)`,
		`CREATE TABLE IF NOT EXISTS steam_family_members (
			steamid TEXT PRIMARY KEY,
			alias TEXT NOT NULL,
			sync_status TEXT NOT NULL DEFAULT 'never'
				CHECK (sync_status IN ('never','ok','unavailable','error')),
			last_success_at INTEGER NOT NULL DEFAULT 0,
			last_error TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE TABLE IF NOT EXISTS steam_family_games (
			steamid TEXT NOT NULL,
			appid INTEGER NOT NULL CHECK (appid > 0),
			active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
			last_seen_at INTEGER NOT NULL,
			PRIMARY KEY (steamid, appid)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_steam_family_games_appid
			ON steam_family_games(appid)`,
		`CREATE TABLE IF NOT EXISTS steam_year_games (
			year INTEGER NOT NULL CHECK (year BETWEEN 1970 AND 9999),
			appid INTEGER NOT NULL CHECK (appid > 0),
			status TEXT NOT NULL DEFAULT 'played'
				CHECK (status IN ('played','playing','completed','on_hold','dropped')),
			notes TEXT NOT NULL DEFAULT '',
			tier TEXT CHECK (tier IS NULL OR tier IN ('S','A','B','C','D')),
			score INTEGER CHECK (score IS NULL OR score BETWEEN 1 AND 10),
			rank_order INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL,
			PRIMARY KEY (year, appid),
			CHECK ((tier IS NULL AND score IS NULL) OR
				(tier IS NOT NULL AND score IS NOT NULL))
		)`,
		`CREATE TABLE IF NOT EXISTS steam_global_tier_order (
			appid INTEGER PRIMARY KEY CHECK (appid > 0),
			rank_order INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS steam_owned_catalog_games (
			appid INTEGER PRIMARY KEY CHECK (appid > 0),
			last_seen_at INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS steam_owned_catalog_state (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			sync_status TEXT NOT NULL CHECK (sync_status IN ('never','ok','unavailable','error')),
			last_success_at INTEGER NOT NULL DEFAULT 0,
			last_error TEXT NOT NULL DEFAULT ''
		)`,
		`INSERT OR IGNORE INTO steam_owned_catalog_state
			(id,sync_status,last_success_at,last_error) VALUES (1,'never',0,'')`,
		`CREATE TABLE IF NOT EXISTS steam_year_evidence (
			year INTEGER NOT NULL,
			appid INTEGER NOT NULL CHECK (appid > 0),
			source_key TEXT NOT NULL,
			source_title TEXT NOT NULL,
			source_tag TEXT NOT NULL,
			selected_tag TEXT NOT NULL,
			published_at TEXT NOT NULL DEFAULT '',
			evidence_date TEXT NOT NULL DEFAULT '',
			date_basis TEXT NOT NULL,
			fingerprint TEXT NOT NULL,
			confirmed_at INTEGER NOT NULL,
			PRIMARY KEY (year, source_key)
		)`,
		`CREATE TABLE IF NOT EXISTS steam_year_dismissals (
			year INTEGER NOT NULL,
			source_key TEXT NOT NULL,
			PRIMARY KEY (year, source_key)
		)`,
		`CREATE TABLE IF NOT EXISTS steam_play_notes (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			appid INTEGER NOT NULL,
			created_at INTEGER NOT NULL,
			body TEXT NOT NULL,
			video_ref TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE INDEX IF NOT EXISTS idx_steam_play_notes_appid_created_at
			ON steam_play_notes(appid, created_at)`,
	}

	for _, q := range queries {
		if _, err := db.conn.Exec(q); err != nil {
			return fmt.Errorf("migration failed on query: %w", err)
		}
	}

	// Migración manual para añadir columnas si no existen (ignorar error si ya existen)
	db.conn.Exec("ALTER TABLE yt_playlists ADD COLUMN published_at TEXT")
	db.conn.Exec("ALTER TABLE yt_playlists ADD COLUMN privacy TEXT")
	db.conn.Exec("ALTER TABLE yt_videos ADD COLUMN game_tag TEXT")
	db.conn.Exec("ALTER TABLE yt_videos ADD COLUMN episode INTEGER")
	db.conn.Exec("ALTER TABLE yt_videos ADD COLUMN monetization_status TEXT DEFAULT 'monetized'")
	db.conn.Exec("ALTER TABLE yt_videos ADD COLUMN rejection_reason TEXT DEFAULT ''")
	db.conn.Exec("ALTER TABLE yt_videos ADD COLUMN status_issues TEXT DEFAULT ''")
	db.conn.Exec("ALTER TABLE yt_videos ADD COLUMN custom_thumb_updated_at INTEGER DEFAULT 0")
	db.conn.Exec("ALTER TABLE yt_videos ADD COLUMN custom_thumb_episode INTEGER DEFAULT 0")
	db.conn.Exec("ALTER TABLE upload_sessions ADD COLUMN thumbnail_path TEXT")
	db.conn.Exec("ALTER TABLE steam_games ADD COLUMN rtime_last_played INTEGER NOT NULL DEFAULT 0")

	// Migrate yt_playlist_items if legacy composite primary key exists
	var isCompositePK bool
	rows, pErr := db.conn.Query("PRAGMA table_info(yt_playlist_items)")
	if pErr == nil {
		var pkCount int
		for rows.Next() {
			var cid int
			var name, ctype string
			var notnull, pk int
			var dfltValue sql.NullString
			if err := rows.Scan(&cid, &name, &ctype, &notnull, &dfltValue, &pk); err == nil {
				if pk > 0 && (name == "playlist_id" || name == "video_id") {
					pkCount++
				}
			}
		}
		rows.Close()
		if pkCount >= 2 {
			isCompositePK = true
		}
	}
	if isCompositePK {
		db.conn.Exec(`
			CREATE TABLE IF NOT EXISTS yt_playlist_items_new (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				playlist_id TEXT,
				video_id TEXT,
				position INTEGER
			);
			INSERT INTO yt_playlist_items_new (playlist_id, video_id, position)
			SELECT playlist_id, video_id, position FROM yt_playlist_items;
			DROP TABLE yt_playlist_items;
			ALTER TABLE yt_playlist_items_new RENAME TO yt_playlist_items;
		`)
	}

	for _, q := range queries {
		if _, err := db.conn.Exec(q); err != nil {
			return fmt.Errorf("failed to execute migration: %v - error: %w", q, err)
		}
	}

	// Clean up bogus corporate suffix rows from steam_publishers
	db.conn.Exec(`DELETE FROM steam_publishers WHERE LOWER(TRIM(publisher)) IN ('inc.', 'inc', 'ltd.', 'ltd', 'llc', 'l.l.c.', 's.a.', 's.a', 'gmbh', 'co.', 'co', 'corp.', 'corp', 'corporation', 'interactive entertainment')`)

	// Backfill steam_publishers and steam_developers from steam_game_details
	pRows, err := db.conn.Query("SELECT appid, developers, publishers FROM steam_game_details WHERE developers != '' OR publishers != ''")
	if err == nil {
		type backfillItem struct {
			appid int
			devs  string
			pubs  string
		}
		var items []backfillItem
		for pRows.Next() {
			var appid int
			var devs, pubs string
			if err := pRows.Scan(&appid, &devs, &pubs); err == nil {
				items = append(items, backfillItem{appid: appid, devs: devs, pubs: pubs})
			}
		}
		pRows.Close()

		for _, item := range items {
			for _, p := range splitSteamCompanies(item.pubs) {
				if p != "" {
					db.conn.Exec("INSERT OR IGNORE INTO steam_publishers (appid, publisher) VALUES (?, ?)", item.appid, p)
				}
			}
			for _, d := range splitSteamCompanies(item.devs) {
				if d != "" {
					db.conn.Exec("INSERT OR IGNORE INTO steam_developers (appid, developer) VALUES (?, ?)", item.appid, d)
				}
			}
		}
	}

	// Strip query parameters from i.ytimg.com URLs that cause 404 in YouTube CDN
	db.conn.Exec(`
		UPDATE yt_videos
		SET thumbnail_url = SUBSTR(thumbnail_url, 1, INSTR(thumbnail_url, '?') - 1)
		WHERE thumbnail_url LIKE '%i.ytimg.com/%?%'
	`)
	db.conn.Exec(`
		UPDATE yt_playlists
		SET thumbnail_url = SUBSTR(thumbnail_url, 1, INSTR(thumbnail_url, '?') - 1)
		WHERE thumbnail_url LIKE '%i.ytimg.com/%?%'
	`)

	// Backfill steam_tier_catalog from existing steam_games, steam_game_ratings, and steam_backlog_queue
	if _, err := db.conn.Exec(`
		INSERT OR IGNORE INTO steam_tier_catalog (appid, name, header_url, manually_added)
		SELECT appid,
			COALESCE(NULLIF(TRIM(name), ''), 'Steam app ' || appid),
			COALESCE(header_url, ''),
			0
		FROM steam_games
		WHERE appid > 0
	`); err != nil {
		return fmt.Errorf("failed to backfill steam_tier_catalog from steam_games: %w", err)
	}
	if _, err := db.conn.Exec(`
		INSERT OR IGNORE INTO steam_tier_catalog (appid, name, header_url, manually_added)
		SELECT appid, 'Steam app ' || appid, '', 0
		FROM steam_game_ratings
		WHERE appid > 0
	`); err != nil {
		return fmt.Errorf("failed to backfill steam_tier_catalog from steam_game_ratings: %w", err)
	}
	if _, err := db.conn.Exec(`
		INSERT OR IGNORE INTO steam_tier_catalog (appid, name, header_url, manually_added)
		SELECT appid, 'Steam app ' || appid, '', 0
		FROM steam_backlog_queue
		WHERE appid > 0
	`); err != nil {
		return fmt.Errorf("failed to backfill steam_tier_catalog from steam_backlog_queue: %w", err)
	}

	// Copy non-empty steam_backlog_queue.notes once when steam_play_notes is first created
	if playNotesTableCount == 0 {
		if _, err := db.conn.Exec(`
			INSERT INTO steam_play_notes (appid, created_at, body, video_ref)
			SELECT appid,
				CASE WHEN added_at > 0 THEN added_at ELSE ? END,
				TRIM(notes),
				''
			FROM steam_backlog_queue
			WHERE appid > 0 AND TRIM(notes) != ''
		`, time.Now().Unix()); err != nil {
			return fmt.Errorf("failed to backfill steam_play_notes from steam_backlog_queue: %w", err)
		}
	}

	if err := migrateSteamBacklogStatuses(db.conn); err != nil {
		return err
	}

	return nil
}

func migrateSteamBacklogStatuses(conn *sql.DB) error {
	rows, err := conn.Query("PRAGMA table_info(steam_backlog_queue)")
	if err != nil {
		return fmt.Errorf("failed to inspect steam_backlog_queue columns: %w", err)
	}
	hasLegacyStatus := false
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dfltValue sql.NullString
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dfltValue, &pk); err != nil {
			rows.Close()
			return fmt.Errorf("failed to scan steam_backlog_queue column info: %w", err)
		}
		if name == "legacy_status" {
			hasLegacyStatus = true
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("failed to iterate steam_backlog_queue column info: %w", err)
	}
	rows.Close()

	if !hasLegacyStatus {
		if _, err := conn.Exec(`ALTER TABLE steam_backlog_queue ADD COLUMN legacy_status TEXT NOT NULL DEFAULT ''`); err != nil {
			return fmt.Errorf("failed to add legacy_status column to steam_backlog_queue: %w", err)
		}
	}

	if _, err := conn.Exec(`
		UPDATE steam_backlog_queue
		SET legacy_status = status,
			status = CASE status
				WHEN 'candidate' THEN 'up_next'
				WHEN 'up_next'   THEN 'up_next'
				WHEN 'played'    THEN 'finished'
				WHEN 'completed' THEN 'finished'
				WHEN 'on_hold'   THEN 'paused'
				WHEN 'dropped'   THEN 'paused'
				WHEN 'playing'   THEN 'playing'
				ELSE status
			END
		WHERE legacy_status = ''
		  AND status IN ('candidate', 'up_next', 'played', 'completed', 'on_hold', 'dropped', 'playing')
	`); err != nil {
		return fmt.Errorf("failed to migrate steam_backlog_queue statuses: %w", err)
	}

	return nil
}
