package backend

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestDeriveGameFromVideoTitleUsesUniqueCatalogMatches(t *testing.T) {
	data := &suggestionLookupData{
		cacheBindingsByTag: map[string][]int{
			"portal 2":  {620},
			"ambiguous": {400, 620},
		},
		catalogAppIDsByTitle: map[string][]int{
			"hades": {1145360},
		},
	}

	tests := []struct {
		title string
		appID int
	}{
		{title: "Portal 2 - Episode 1", appID: 620},
		{title: "Hades — 2025-01-01", appID: 1145360},
		{title: "Ambiguous - Episode 1", appID: 0},
		{title: "2025-01-01 - Episode 1", appID: 0},
	}
	for _, tt := range tests {
		t.Run(tt.title, func(t *testing.T) {
			_, appID := deriveGameFromVideoTitle(tt.title, data)
			if appID != tt.appID {
				t.Fatalf("deriveGameFromVideoTitle(%q) appID = %d, want %d", tt.title, appID, tt.appID)
			}
		})
	}
}

func TestGetSteamRecentlyPlayedSignals_Validation(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	if _, err := app.GetSteamRecentlyPlayedSignals(0); err == nil {
		t.Fatalf("expected error for days=0")
	}
	if _, err := app.GetSteamRecentlyPlayedSignals(-5); err == nil {
		t.Fatalf("expected error for negative days")
	}
	if _, err := app.GetSteamGameRecordings(0); err == nil {
		t.Fatalf("expected error for appID=0")
	}
}

func TestGetSteamRecentlyPlayedSignals_AllCombinationsAndWindow(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	now := time.Now().UTC().Truncate(time.Second)
	twoDaysAgo := now.Add(-48 * time.Hour)
	fourDaysAgo := now.Add(-96 * time.Hour)
	sixDaysAgo := now.Add(-144 * time.Hour)
	thirtyDaysAgo := now.Add(-30 * 24 * time.Hour)

	// Seed Steam games:
	// 1. 620 Portal 2: Steam-only recent activity (4 days ago)
	// 2. 400 Portal: Combined (Steam 6 days ago, YouTube 2 days ago, Local 4 days ago)
	// 3. 1091500 Cyberpunk 2077: YouTube-only recent activity (no Steam playtime)
	// 4. 1145360 Hades: Local-only recent activity (no Steam playtime, no YouTube)
	// 5. 570 Dota 2: Old activity only (30 days ago -> must be excluded for days=14)
	// 6. 431960 Wallpaper Engine: Utility app with recent activity -> must be excluded
	// 7. 730 Counter-Strike 2: No activity at all -> must be excluded
	_, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks, header_url, rtime_last_played) VALUES
		(620, 'Portal 2', 1200, 180, '', ?),
		(400, 'Portal', 600, 90, '', ?),
		(1091500, 'Cyberpunk 2077', 0, 0, '', 0),
		(1145360, 'Hades', 0, 0, '', 0),
		(570, 'Dota 2', 3000, 0, '', ?),
		(431960, 'Wallpaper Engine', 5000, 300, '', ?),
		(730, 'Counter-Strike 2', 100, 0, '', 0)
	`, fourDaysAgo.Unix(), sixDaysAgo.Unix(), thirtyDaysAgo.Unix(), twoDaysAgo.Unix())
	if err != nil {
		t.Fatalf("failed to seed steam_games: %v", err)
	}

	// Seed YouTube videos:
	// - yt_portal_recent: Portal (2 days ago)
	// - yt_cp_recent: Cyberpunk 2077 (4 days ago, YouTube-only)
	// - yt_dota_old: Dota 2 (30 days ago -> outside 14-day window)
	_, err = app.db.conn.Exec(`
		INSERT INTO yt_videos (id, title, game_tag, published_at, duration) VALUES
		('yt_portal_recent', 'Portal - Ep 3', 'Portal', ?, 'PT30M'),
		('yt_cp_recent', 'Cyberpunk 2077 - Ep 1', 'Cyberpunk 2077', ?, 'PT1H'),
		('yt_dota_old', 'Dota 2 - Old Match', 'Dota 2', ?, 'PT45M')
	`,
		twoDaysAgo.Format(time.RFC3339),
		fourDaysAgo.Format(time.RFC3339),
		thirtyDaysAgo.Format(time.RFC3339),
	)
	if err != nil {
		t.Fatalf("failed to seed yt_videos: %v", err)
	}

	// Seed local recordings in temp dir:
	tmpDir := t.TempDir()
	portalLocal := filepath.Join(tmpDir, "portal_session.mp4")
	hadesLocal := filepath.Join(tmpDir, "hades_run.mp4")
	dotaOldLocal := filepath.Join(tmpDir, "dota_old.mp4")

	for _, p := range []string{portalLocal, hadesLocal, dotaOldLocal} {
		if err := os.WriteFile(p, []byte("fake video"), 0644); err != nil {
			t.Fatalf("failed to write %s: %v", p, err)
		}
	}
	if err := os.Chtimes(portalLocal, fourDaysAgo, fourDaysAgo); err != nil {
		t.Fatalf("chtimes portalLocal: %v", err)
	}
	if err := os.Chtimes(hadesLocal, twoDaysAgo, twoDaysAgo); err != nil {
		t.Fatalf("chtimes hadesLocal: %v", err)
	}
	if err := os.Chtimes(dotaOldLocal, thirtyDaysAgo, thirtyDaysAgo); err != nil {
		t.Fatalf("chtimes dotaOldLocal: %v", err)
	}

	app.config.Folders = []string{tmpDir}
	app.config.VideoMetadata = map[string]VideoMeta{
		portalLocal:  {Game: "Portal", DurationSecs: 1800},
		hadesLocal:   {YouTubeTitle: "Hades - 08/12/26", DurationSecs: 2400},
		dotaOldLocal: {Game: "Dota 2", DurationSecs: 1200},
	}

	signals, err := app.GetSteamRecentlyPlayedSignals(14)
	if err != nil {
		t.Fatalf("GetSteamRecentlyPlayedSignals failed: %v", err)
	}

	if len(signals) != 4 {
		t.Fatalf("expected 4 signals, got %d: %+v", len(signals), signals)
	}

	byAppID := make(map[int]SteamPlaySignal, len(signals))
	for _, s := range signals {
		byAppID[s.AppID] = s
	}

	// Excluded: Dota 2 (570), Wallpaper Engine (431960), Counter-Strike 2 (730)
	for _, excluded := range []int{570, 431960, 730} {
		if _, ok := byAppID[excluded]; ok {
			t.Fatalf("expected appID %d to be excluded, but it was present", excluded)
		}
	}

	// Portal (400): combined Steam + YouTube + Local, newest is YouTube (2 days ago)
	portalSig, ok := byAppID[400]
	if !ok {
		t.Fatalf("expected Portal (400) in signals")
	}
	if portalSig.Playtime2WeeksMinutes != 90 {
		t.Errorf("expected Portal playtime2WeeksMinutes=90, got %d", portalSig.Playtime2WeeksMinutes)
	}
	if portalSig.LastYoutubeVideoAt == "" || portalSig.LastLocalRecordingAt == "" {
		t.Errorf("expected both LastYoutubeVideoAt and LastLocalRecordingAt for Portal, got %+v", portalSig)
	}
	if portalSig.LastActivityAt != portalSig.LastYoutubeVideoAt {
		t.Errorf("expected Portal LastActivityAt (%s) to equal LastYoutubeVideoAt (%s)", portalSig.LastActivityAt, portalSig.LastYoutubeVideoAt)
	}

	// Portal 2 (620): Steam-only
	p2Sig, ok := byAppID[620]
	if !ok {
		t.Fatalf("expected Portal 2 (620) in signals")
	}
	if p2Sig.Playtime2WeeksMinutes != 180 || p2Sig.LastYoutubeVideoAt != "" || p2Sig.LastLocalRecordingAt != "" {
		t.Errorf("unexpected Portal 2 signal fields: %+v", p2Sig)
	}

	// Cyberpunk 2077 (1091500): YouTube-only
	cpSig, ok := byAppID[1091500]
	if !ok {
		t.Fatalf("expected Cyberpunk 2077 (1091500) in signals")
	}
	if cpSig.Playtime2WeeksMinutes != 0 || cpSig.LastYoutubeVideoAt == "" || cpSig.LastLocalRecordingAt != "" {
		t.Errorf("unexpected Cyberpunk 2077 signal fields: %+v", cpSig)
	}

	// Hades (1145360): Local-only (resolved via YouTubeTitle prefix)
	hadesSig, ok := byAppID[1145360]
	if !ok {
		t.Fatalf("expected Hades (1145360) in signals")
	}
	if hadesSig.Playtime2WeeksMinutes != 0 || hadesSig.LastYoutubeVideoAt != "" || hadesSig.LastLocalRecordingAt == "" {
		t.Errorf("unexpected Hades signal fields: %+v", hadesSig)
	}

	// Verify descending sort order by LastActivityAt
	for i := 1; i < len(signals); i++ {
		prev, err1 := time.Parse(time.RFC3339, signals[i-1].LastActivityAt)
		curr, err2 := time.Parse(time.RFC3339, signals[i].LastActivityAt)
		if err1 != nil || err2 != nil {
			t.Fatalf("failed to parse RFC3339 LastActivityAt: %v, %v", err1, err2)
		}
		if prev.Before(curr) {
			t.Errorf("signals not sorted desc at index %d: %s < %s", i, signals[i-1].LastActivityAt, signals[i].LastActivityAt)
		}
	}

	// Tighter window (3 days) should only include Portal (YouTube 2d ago) and Hades (Local 2d ago)
	signals3d, err := app.GetSteamRecentlyPlayedSignals(3)
	if err != nil {
		t.Fatalf("GetSteamRecentlyPlayedSignals(3) failed: %v", err)
	}
	if len(signals3d) != 2 {
		t.Fatalf("expected 2 signals in 3-day window, got %d: %+v", len(signals3d), signals3d)
	}
}

func TestGetSteamGameRecordings_SourcesSortingAndDeduplication(t *testing.T) {
	app := setupTestDB(t)
	defer app.db.conn.Close()

	now := time.Now().UTC().Truncate(time.Second)
	t1 := now.Add(-72 * time.Hour) // oldest: YouTube
	t2 := now.Add(-48 * time.Hour) // middle: Local unlinked
	t3 := now.Add(-24 * time.Hour) // newest: YouTube (linked to a local file)

	_, err := app.db.conn.Exec(`
		INSERT INTO steam_games (appid, name, playtime_forever, playtime_2weeks) VALUES
		(620, 'Portal 2', 500, 60),
		(400, 'Portal', 200, 0)
	`)
	if err != nil {
		t.Fatalf("failed to seed steam_games: %v", err)
	}

	tmpDir := t.TempDir()
	linkedLocal := filepath.Join(tmpDir, "portal2_ep2.mp4")
	unlinkedLocal := filepath.Join(tmpDir, "portal2_ep1_raw.mp4")
	otherGameLocal := filepath.Join(tmpDir, "portal_raw.mp4")

	for _, p := range []string{linkedLocal, unlinkedLocal, otherGameLocal} {
		if err := os.WriteFile(p, []byte("fake video"), 0644); err != nil {
			t.Fatalf("failed to write %s: %v", p, err)
		}
	}
	_ = os.Chtimes(unlinkedLocal, t2, t2)
	_ = os.Chtimes(linkedLocal, t3, t3)
	_ = os.Chtimes(otherGameLocal, t3, t3)

	_, err = app.db.conn.Exec(`
		INSERT INTO yt_videos (id, title, game_tag, published_at, duration, local_file) VALUES
		('yt_old', 'Portal 2 - Ep 1', 'Portal 2', ?, 'PT30M', ''),
		('yt_new', 'Portal 2 - Ep 2', 'Portal 2', ?, 'PT1H15M', ?),
		('yt_other', 'Portal - Ep 1', 'Portal', ?, 'PT20M', '')
	`, t1.Format(time.RFC3339), t3.Format(time.RFC3339), linkedLocal, t2.Format(time.RFC3339))
	if err != nil {
		t.Fatalf("failed to seed yt_videos: %v", err)
	}

	app.config.Folders = []string{tmpDir}
	app.config.VideoMetadata = map[string]VideoMeta{
		linkedLocal:    {Game: "Portal 2", YouTubeTitle: "Portal 2 - Ep 2", DurationSecs: 4500},
		unlinkedLocal:  {Game: "Portal 2", YouTubeTitle: "Portal 2 - Unlinked Session", DurationSecs: 2100},
		otherGameLocal: {Game: "Portal", DurationSecs: 900},
	}

	recs, err := app.GetSteamGameRecordings(620)
	if err != nil {
		t.Fatalf("GetSteamGameRecordings failed: %v", err)
	}

	// Should have 3 recordings: yt_new (t3), unlinkedLocal (t2), yt_old (t1).
	// linkedLocal must be deduplicated because it is already linked to yt_new.
	// yt_other and otherGameLocal belong to appID 400 and must be excluded.
	if len(recs) != 3 {
		t.Fatalf("expected 3 recordings for appID 620, got %d: %+v", len(recs), recs)
	}

	if recs[0].Source != "youtube" || recs[0].Ref != "yt_new" || recs[0].DurationSeconds != 4500 {
		t.Errorf("unexpected newest recording[0]: %+v", recs[0])
	}
	if recs[1].Source != "local" || recs[1].Ref != unlinkedLocal || recs[1].Title != "Portal 2 - Unlinked Session" || recs[1].DurationSeconds != 2100 {
		t.Errorf("unexpected middle recording[1]: %+v", recs[1])
	}
	if recs[2].Source != "youtube" || recs[2].Ref != "yt_old" || recs[2].DurationSeconds != 1800 {
		t.Errorf("unexpected oldest recording[2]: %+v", recs[2])
	}
}
