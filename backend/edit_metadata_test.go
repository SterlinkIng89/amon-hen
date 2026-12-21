package backend

import (
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"testing"
	"time"
)

func setupEditMetadataTestApp(t *testing.T) (*App, string, string) {
	t.Helper()
	app := setupTestDB(t)
	tmpDir := t.TempDir()
	cacheDir := filepath.Join(tmpDir, "cache")
	for _, sub := range []string{"thumbs", "previews", "durations", "yt_thumbs"} {
		if err := os.MkdirAll(filepath.Join(cacheDir, sub), 0o755); err != nil {
			t.Fatalf("failed to create cache dir %s: %v", sub, err)
		}
	}
	app.cacheDir = cacheDir
	app.configPath = filepath.Join(tmpDir, "config.json")
	app.config = Config{
		VideoMetadata:  make(map[string]VideoMeta),
		VideoGames:     make(map[string]string),
		FolderSettings: make(map[string]FolderConfig),
		GameProfiles:   make(map[string]GameProfile),
	}
	return app, tmpDir, cacheDir
}

func TestRefreshEditedMedia_PreservesChronologyMetadataRemoteAndRefreshesOnRestore(t *testing.T) {
	app, tmpDir, cacheDir := setupEditMetadataTestApp(t)
	videosDir := filepath.Join(tmpDir, "videos")
	if err := os.MkdirAll(videosDir, 0o755); err != nil {
		t.Fatalf("failed to create videos dir: %v", err)
	}

	ep1Path := filepath.Join(videosDir, "2026-03-01_ep1.mp4")
	ep2Path := filepath.Join(videosDir, "2026-03-02_ep2.mp4")

	ep1Recorded := time.Date(2026, 3, 1, 18, 0, 0, 0, time.UTC)
	ep2Recorded := time.Date(2026, 3, 2, 18, 0, 0, 0, time.UTC)
	editedMtime := time.Date(2026, 3, 5, 10, 0, 0, 0, time.UTC)

	if err := os.WriteFile(ep1Path, []byte("shortened-edited-bytes"), 0o644); err != nil {
		t.Fatalf("failed to write ep1: %v", err)
	}
	// Simulate an in-place edit that bumped the file mtime past episode 2.
	if err := os.Chtimes(ep1Path, editedMtime, editedMtime); err != nil {
		t.Fatalf("failed to set ep1 edited mtime: %v", err)
	}
	if err := os.WriteFile(ep2Path, []byte("episode-two-bytes"), 0o644); err != nil {
		t.Fatalf("failed to write ep2: %v", err)
	}
	if err := os.Chtimes(ep2Path, ep2Recorded, ep2Recorded); err != nil {
		t.Fatalf("failed to set ep2 mtime: %v", err)
	}

	// Seed metadata for ep1 (originally a 240s VOD with no explicit ContentType override).
	origCustomVars := map[string]string{"arc": "intro", "mood": "chill"}
	app.config.VideoMetadata[ep1Path] = VideoMeta{
		Game:            "Elden Ring",
		YouTubeTitle:    "Elden Ring - Ep 1 Custom",
		Description:     "First episode description",
		Privacy:         "public",
		PrivacyOverride: true,
		YouTubeID:       "yt-ep1-123",
		PlaylistID:      "pl-elden-1",
		PlaylistTitle:   "Elden Ring VODs",
		Episode:         1,
		DurationSecs:    240,
		Event:           "Boss Fight",
		GameMode:        "Solo",
		CustomVars:      origCustomVars,
		ContentType:     "", // auto: resolved as "vod" from 240s
	}
	app.config.VideoMetadata[ep2Path] = VideoMeta{
		Game:         "Elden Ring",
		YouTubeTitle: "Elden Ring - Ep 2 Custom",
		Episode:      2,
		DurationSecs: 300,
	}

	// Seed remote YouTube record and confirm refresh does not mutate it.
	if _, err := app.db.conn.Exec(
		`INSERT INTO yt_videos (id, title, local_file, game_tag, episode) VALUES (?, ?, ?, ?, ?)`,
		"yt-ep1-123", "Remote Title Unchanged", ep1Path, "Elden Ring", 1,
	); err != nil {
		t.Fatalf("failed to seed yt_videos: %v", err)
	}

	// Seed custom thumbnail (must remain untouched).
	customThumbPath := filepath.Join(cacheDir, "yt_thumbs", customThumbKey(ep1Path)+".jpg")
	customThumbBytes := []byte("custom-thumb-ep1")
	if err := os.WriteFile(customThumbPath, customThumbBytes, 0o644); err != nil {
		t.Fatalf("failed to write custom thumb: %v", err)
	}

	// Seed old caches for both old (editedMtime) and original (ep1Recorded) timestamp keys.
	for _, ts := range []time.Time{editedMtime, ep1Recorded} {
		k := cacheKey(ep1Path, ts)
		for _, p := range []string{
			filepath.Join(cacheDir, "thumbs", k+".jpg"),
			filepath.Join(cacheDir, "previews", k+".jpg"),
			filepath.Join(cacheDir, "durations", k+".txt"),
		} {
			if err := os.WriteFile(p, []byte("stale"), 0o644); err != nil {
				t.Fatalf("failed to seed stale cache %s: %v", p, err)
			}
		}
	}

	// Edit shortens the VOD from 240s -> 95s (crossing below the 120s threshold).
	if err := app.refreshEditedMedia(ep1Path, ep1Recorded.UnixNano(), 95_000); err != nil {
		t.Fatalf("refreshEditedMedia (edit) failed: %v", err)
	}

	// Generated caches for both old and new timestamps must be invalidated,
	// with only the new duration repopulated under the original timestamp key.
	oldKey := cacheKey(ep1Path, editedMtime)
	for _, p := range []string{
		filepath.Join(cacheDir, "thumbs", oldKey+".jpg"),
		filepath.Join(cacheDir, "previews", oldKey+".jpg"),
		filepath.Join(cacheDir, "durations", oldKey+".txt"),
	} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("expected old timestamp cache %s to be removed", p)
		}
	}
	newKey := cacheKey(ep1Path, ep1Recorded)
	for _, p := range []string{
		filepath.Join(cacheDir, "thumbs", newKey+".jpg"),
		filepath.Join(cacheDir, "previews", newKey+".jpg"),
	} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("expected regenerated thumb/preview cache %s to be removed", p)
		}
	}
	durBytes, err := os.ReadFile(filepath.Join(cacheDir, "durations", newKey+".txt"))
	if err != nil {
		t.Fatalf("expected repopulated duration cache: %v", err)
	}
	parsedDur, err := strconv.ParseFloat(string(durBytes), 64)
	if err != nil || parsedDur != 95 {
		t.Fatalf("expected repopulated duration 95, got %q (err=%v)", string(durBytes), err)
	}

	// Fresh scan must keep chronological order, single entry per video, metadata, artwork, and link.
	videos, err := app.GetVideosFromFolders([]string{videosDir})
	if err != nil {
		t.Fatalf("GetVideosFromFolders failed: %v", err)
	}
	if len(videos) != 2 {
		t.Fatalf("expected 2 videos after scan, got %d", len(videos))
	}
	if videos[0].Path != ep1Path || videos[1].Path != ep2Path {
		t.Fatalf("expected chronological order [ep1, ep2], got [%s, %s]", videos[0].Name, videos[1].Name)
	}
	v1 := videos[0]
	if v1.ModTime != ep1Recorded.UnixMilli() {
		t.Fatalf("expected ep1 ModTime %d, got %d", ep1Recorded.UnixMilli(), v1.ModTime)
	}
	if v1.Size != int64(len("shortened-edited-bytes")) {
		t.Fatalf("expected ep1 Size %d, got %d", len("shortened-edited-bytes"), v1.Size)
	}
	if v1.DurationSecs != 95 {
		t.Fatalf("expected ep1 DurationSecs 95, got %d", v1.DurationSecs)
	}
	if v1.ContentType != "vod" {
		t.Fatalf("expected VOD classification preserved below 120s, got %q", v1.ContentType)
	}
	if v1.Episode != 1 || v1.Game != "Elden Ring" || v1.YouTubeTitle != "Elden Ring - Ep 1 Custom" ||
		v1.Description != "First episode description" || v1.Privacy != "public" ||
		v1.YouTubeID != "yt-ep1-123" || v1.PlaylistID != "pl-elden-1" ||
		v1.PlaylistTitle != "Elden Ring VODs" || v1.Event != "Boss Fight" || v1.GameMode != "Solo" {
		t.Fatalf("expected all ep1 metadata preserved, got %+v", v1)
	}
	if !reflect.DeepEqual(v1.CustomVars, origCustomVars) {
		t.Fatalf("expected CustomVars %v, got %v", origCustomVars, v1.CustomVars)
	}
	if !app.config.VideoMetadata[ep1Path].PrivacyOverride {
		t.Fatalf("expected PrivacyOverride preserved")
	}

	// Custom artwork untouched.
	gotThumb, err := os.ReadFile(customThumbPath)
	if err != nil || string(gotThumb) != string(customThumbBytes) {
		t.Fatalf("expected custom thumb intact, got %q (err=%v)", string(gotThumb), err)
	}

	// Remote yt_videos row untouched.
	var remoteTitle string
	var remoteEp int
	if err := app.db.conn.QueryRow(`SELECT title, episode FROM yt_videos WHERE id = ?`, "yt-ep1-123").Scan(&remoteTitle, &remoteEp); err != nil {
		t.Fatalf("failed to query yt_videos: %v", err)
	}
	if remoteTitle != "Remote Title Unchanged" || remoteEp != 1 {
		t.Fatalf("remote yt_videos row mutated: title=%q episode=%d", remoteTitle, remoteEp)
	}

	// Restore refreshes duration back to 240s while keeping identity and classification.
	if err := os.WriteFile(ep1Path, []byte("restored-original-bytes-longer"), 0o644); err != nil {
		t.Fatalf("failed to write restored bytes: %v", err)
	}
	if err := os.Chtimes(ep1Path, editedMtime, editedMtime); err != nil {
		t.Fatalf("failed to bump mtime before restore refresh: %v", err)
	}
	if err := app.refreshEditedMedia(ep1Path, ep1Recorded.UnixNano(), 240_000); err != nil {
		t.Fatalf("refreshEditedMedia (restore) failed: %v", err)
	}

	restoredVideos, err := app.GetVideosFromFolders([]string{videosDir})
	if err != nil {
		t.Fatalf("GetVideosFromFolders after restore failed: %v", err)
	}
	if restoredVideos[0].Path != ep1Path {
		t.Fatalf("expected ep1 first after restore, got %s", restoredVideos[0].Name)
	}
	if restoredVideos[0].DurationSecs != 240 {
		t.Fatalf("expected restored duration 240, got %d", restoredVideos[0].DurationSecs)
	}
	if restoredVideos[0].Size != int64(len("restored-original-bytes-longer")) {
		t.Fatalf("expected restored size %d, got %d", len("restored-original-bytes-longer"), restoredVideos[0].Size)
	}
	if restoredVideos[0].ContentType != "vod" {
		t.Fatalf("expected restored contentType vod, got %q", restoredVideos[0].ContentType)
	}
}

func TestRefreshEditedMedia_PreservesExplicitClipOverride(t *testing.T) {
	app, tmpDir, _ := setupEditMetadataTestApp(t)
	videoPath := filepath.Join(tmpDir, "clip.mp4")
	recorded := time.Date(2026, 4, 1, 9, 0, 0, 0, time.UTC)
	if err := os.WriteFile(videoPath, []byte("clip-bytes"), 0o644); err != nil {
		t.Fatalf("failed to write clip: %v", err)
	}
	if err := os.Chtimes(videoPath, recorded, recorded); err != nil {
		t.Fatalf("failed to set clip mtime: %v", err)
	}
	app.config.VideoMetadata[videoPath] = VideoMeta{
		Game:         "Valorant",
		DurationSecs: 45,
		ContentType:  "clip",
	}

	if err := app.refreshEditedMedia(videoPath, recorded.UnixNano(), 180_000); err != nil {
		t.Fatalf("refreshEditedMedia failed: %v", err)
	}
	meta := app.config.VideoMetadata[videoPath]
	if meta.DurationSecs != 180 {
		t.Fatalf("expected duration 180, got %d", meta.DurationSecs)
	}
	if meta.ContentType != "clip" {
		t.Fatalf("expected explicit clip override preserved, got %q", meta.ContentType)
	}
}

func TestRefreshEditedMedia_ConfigWriteFailureRollsBack(t *testing.T) {
	app, tmpDir, cacheDir := setupEditMetadataTestApp(t)
	videoPath := filepath.Join(tmpDir, "rollback.mp4")
	recorded := time.Date(2026, 5, 1, 14, 0, 0, 0, time.UTC)
	if err := os.WriteFile(videoPath, []byte("edited"), 0o644); err != nil {
		t.Fatalf("failed to write fixture: %v", err)
	}
	editedTime := time.Date(2026, 5, 2, 14, 0, 0, 0, time.UTC)
	if err := os.Chtimes(videoPath, editedTime, editedTime); err != nil {
		t.Fatalf("failed to set fixture mtime: %v", err)
	}

	origMeta := VideoMeta{
		Game:         "Hades II",
		Episode:      3,
		DurationSecs: 300,
		ContentType:  "",
	}
	app.config.VideoMetadata[videoPath] = origMeta

	// Point configPath at a directory so os.WriteFile fails deterministically.
	badConfigDir := filepath.Join(tmpDir, "config-is-a-dir")
	if err := os.MkdirAll(badConfigDir, 0o755); err != nil {
		t.Fatalf("failed to create bad config dir: %v", err)
	}
	app.configPath = badConfigDir

	// Seed duration cache; on config write failure it should not be replaced.
	durCache := filepath.Join(cacheDir, "durations", cacheKey(videoPath, recorded)+".txt")
	if err := os.WriteFile(durCache, []byte("300"), 0o644); err != nil {
		t.Fatalf("failed to seed duration cache: %v", err)
	}

	err := app.refreshEditedMedia(videoPath, recorded.UnixNano(), 90_000)
	if err == nil {
		t.Fatalf("expected error when config write fails")
	}

	gotMeta := app.config.VideoMetadata[videoPath]
	if !reflect.DeepEqual(gotMeta, origMeta) {
		t.Fatalf("expected VideoMetadata rolled back to %+v, got %+v", origMeta, gotMeta)
	}
	gotDur, readErr := os.ReadFile(durCache)
	if readErr != nil || string(gotDur) != "300" {
		t.Fatalf("expected duration cache unchanged (300), got %q (err=%v)", string(gotDur), readErr)
	}
}
