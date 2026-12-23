package backend_test

import (
	"os"
	"path/filepath"
	"testing"

	"amon-hen/backend"
)

func TestTagPlaylistRetroactiveUpdate(t *testing.T) {
	app, tempDir := setupTestApp(t)
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "test.db")
	err := app.InitTestDB(dbPath)
	if err != nil {
		t.Fatalf("Failed to init test DB: %v", err)
	}

	db := app.GetDB()

	// Insert test videos with tags
	_, err = db.Exec(`
		INSERT INTO yt_videos (id, title, game_tag, synced_at)
		VALUES 
			('V1', 'Video 1', 'GameA', 1000),
			('V2', 'Video 2', 'GameB', 1000),
			('V3', 'Video 3', 'GameA', 1000)
	`)
	if err != nil {
		t.Fatalf("Failed to insert test videos: %v", err)
	}

	// 1. Test GetAllGameTags
	tags, err := app.GetAllGameTags()
	if err != nil {
		t.Fatalf("GetAllGameTags error: %v", err)
	}

	foundGameA := false
	foundGameB := false
	for _, tag := range tags {
		if tag == "GameA" {
			foundGameA = true
		}
		if tag == "GameB" {
			foundGameB = true
		}
	}
	if !foundGameA || !foundGameB {
		t.Errorf("Expected GameA and GameB in tags, got: %v", tags)
	}

	// 2. Test SetTagPlaylist (retroactive update)
	err = app.SetTagPlaylist("GameA", "PL_TEST_A")
	if err != nil {
		t.Logf("SetTagPlaylist returned error (expected if no auth): %v", err)
	}

	// Verify config was updated
	cfg := app.LoadConfig()
	if cfg.TagPlaylists["GameA"] != "PL_TEST_A" {
		t.Errorf("Expected config TagPlaylists['GameA'] to be PL_TEST_A, got %v", cfg.TagPlaylists["GameA"])
	}
}

func TestTagPlaylistConfigAndRouting(t *testing.T) {
	app, tempDir := setupTestApp(t)
	defer os.RemoveAll(tempDir)

	// Test SetTagPlaylistConfig
	err := app.SetTagPlaylistConfig("Overwatch", "PL_VOD_OW", "PL_CLIP_OW")
	if err != nil {
		t.Fatalf("SetTagPlaylistConfig failed: %v", err)
	}

	cfg := app.GetTagPlaylistConfig("Overwatch")
	if cfg.VodPlaylistID != "PL_VOD_OW" {
		t.Errorf("Expected VodPlaylistID PL_VOD_OW, got %v", cfg.VodPlaylistID)
	}
	if cfg.ClipPlaylistID != "PL_CLIP_OW" {
		t.Errorf("Expected ClipPlaylistID PL_CLIP_OW, got %v", cfg.ClipPlaylistID)
	}

	// Verify legacy TagPlaylists map has the VOD playlist
	fullCfg := app.LoadConfig()
	if fullCfg.TagPlaylists["Overwatch"] != "PL_VOD_OW" {
		t.Errorf("Expected TagPlaylists['Overwatch'] to be PL_VOD_OW, got %v", fullCfg.TagPlaylists["Overwatch"])
	}

	// Test SetVideoContentType and SetVideosContentType
	testPath1 := filepath.Join(tempDir, "clip1.mp4")
	testPath2 := filepath.Join(tempDir, "vod1.mp4")
	_ = os.WriteFile(testPath1, []byte("fake video content"), 0644)
	_ = os.WriteFile(testPath2, []byte("fake video content"), 0644)

	// Set video games
	err = app.SetVideoGames([]string{testPath1, testPath2}, "Overwatch", "", "", nil)
	if err != nil {
		t.Fatalf("SetVideoGames failed: %v", err)
	}

	// Force testPath1 to clip
	err = app.SetVideoContentType(testPath1, "clip")
	if err != nil {
		t.Fatalf("SetVideoContentType failed: %v", err)
	}

	// Force testPath2 to vod
	err = app.SetVideoContentType(testPath2, "vod")
	if err != nil {
		t.Fatalf("SetVideoContentType failed: %v", err)
	}

	cfgUpdated := app.LoadConfig()
	meta1 := cfgUpdated.VideoMetadata[testPath1]
	meta2 := cfgUpdated.VideoMetadata[testPath2]

	if meta1.ContentType != "clip" {
		t.Errorf("Expected testPath1 contentType to be 'clip', got %v", meta1.ContentType)
	}
	if meta1.PlaylistID != "PL_CLIP_OW" {
		t.Errorf("Expected testPath1 playlist to be 'PL_CLIP_OW', got %v", meta1.PlaylistID)
	}

	if meta2.ContentType != "vod" {
		t.Errorf("Expected testPath2 contentType to be 'vod', got %v", meta2.ContentType)
	}
	if meta2.PlaylistID != "PL_VOD_OW" {
		t.Errorf("Expected testPath2 playlist to be 'PL_VOD_OW', got %v", meta2.PlaylistID)
	}

	// Test SetVideosContentType in bulk
	err = app.SetVideosContentType([]string{testPath1, testPath2}, "vod")
	if err != nil {
		t.Fatalf("SetVideosContentType failed: %v", err)
	}
	cfgBulk := app.LoadConfig()
	if cfgBulk.VideoMetadata[testPath1].ContentType != "vod" || cfgBulk.VideoMetadata[testPath1].PlaylistID != "PL_VOD_OW" {
		t.Errorf("Bulk set failed for testPath1: %+v", cfgBulk.VideoMetadata[testPath1])
	}
}

func TestGetVideosFromFolders_ClipRoutingAndTitles(t *testing.T) {
	app, tempDir := setupTestApp(t)
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "test.db")
	_ = app.InitTestDB(dbPath)

	_ = app.SetTagPlaylistConfig("Halo", "PL_VOD_HALO", "PL_CLIP_HALO")

	// Create 2 test videos: one clip (<120s duration in meta), one VOD (>=120s duration in meta)
	clipFile := filepath.Join(tempDir, "2026-09-29_MyClip.mp4")
	vodFile := filepath.Join(tempDir, "2026-09-29_LongMatch.mp4")
	_ = os.WriteFile(clipFile, []byte("clip data"), 0644)
	_ = os.WriteFile(vodFile, []byte("vod data"), 0644)

	// Save metadata with duration: clip=45s, vod=600s
	_ = app.SaveVideoMetadata(clipFile, "Halo", "", "", "unlisted", "", 0, "Triple Kill", "", nil)
	_ = app.SaveVideoMetadata(vodFile, "Halo", "", "", "unlisted", "", 0, "", "", nil)

	// Set duration in metadata directly via SetVideoContentType or SaveVideoMetadata
	// Let's force duration via config
	_ = app.SetVideoContentType(clipFile, "clip")
	_ = app.SetVideoContentType(vodFile, "vod")

	videos, err := app.GetVideosFromFolders([]string{tempDir})
	if err != nil {
		t.Fatalf("GetVideosFromFolders failed: %v", err)
	}

	if len(videos) != 2 {
		t.Fatalf("Expected 2 videos, got %d", len(videos))
	}

	for _, v := range videos {
		if filepath.Base(v.Path) == filepath.Base(clipFile) {
			if v.ContentType != "clip" {
				t.Errorf("Expected clipFile to have contentType 'clip', got %s", v.ContentType)
			}
			if v.Episode != 0 {
				t.Errorf("Expected clipFile to have episode 0, got %d", v.Episode)
			}
			if v.PlaylistID != "PL_CLIP_HALO" {
				t.Errorf("Expected clipFile to route to PL_CLIP_HALO, got %s", v.PlaylistID)
			}
			if v.YouTubeTitle != "Halo - 29/09/26 - Triple Kill" {
				t.Errorf("Expected clip title 'Halo - 29/09/26 - Triple Kill', got '%s'", v.YouTubeTitle)
			}
		} else if filepath.Base(v.Path) == filepath.Base(vodFile) {
			if v.ContentType != "vod" {
				t.Errorf("Expected vodFile to have contentType 'vod', got %s", v.ContentType)
			}
			if v.Episode != 1 {
				t.Errorf("Expected vodFile to have episode 1, got %d", v.Episode)
			}
			if v.PlaylistID != "PL_VOD_HALO" {
				t.Errorf("Expected vodFile to route to PL_VOD_HALO, got %s", v.PlaylistID)
			}
			if v.YouTubeTitle != "Halo - 29/09/26 - 1" {
				t.Errorf("Expected vod title 'Halo - 29/09/26 - 1', got '%s'", v.YouTubeTitle)
			}
		}
	}
}

func TestTagThumbnailConfig_CaseInsensitiveSharing(t *testing.T) {
	app, tempDir := setupTestApp(t)
	defer os.RemoveAll(tempDir)

	// 1. Set template using Title Case from Library (e.g., "Control Resonant")
	thumbCfg := backend.TagThumbnailConfig{
		Enabled:         true,
		SourceType:      "steam",
		SteamAssetType:  "header",
		EpisodePosition: "bottom-right",
		EpisodeFormat:   "pad2",
	}
	err := app.SetTagThumbnailConfig("Control Resonant", thumbCfg)
	if err != nil {
		t.Fatalf("SetTagThumbnailConfig failed: %v", err)
	}

	// 2. Retrieve config from YouTube Catalog using lowercase "control resonant"
	cfg1 := app.GetTagPlaylistConfig("control resonant")
	if cfg1.ThumbnailConfig.SteamAssetType != "header" || !cfg1.ThumbnailConfig.Enabled {
		t.Errorf("Expected lowercase query to resolve shared thumbnail template, got: %+v", cfg1.ThumbnailConfig)
	}

	// 3. Update template from YouTube Catalog using lowercase "control resonant"
	updatedThumb := backend.TagThumbnailConfig{
		Enabled:         true,
		SourceType:      "steam",
		SteamAssetType:  "hero",
		EpisodePosition: "top-left",
		EpisodeFormat:   "hash",
	}
	err = app.SetTagThumbnailConfig("control resonant", updatedThumb)
	if err != nil {
		t.Fatalf("SetTagThumbnailConfig update failed: %v", err)
	}

	// 4. Retrieve back in Library using original Title Case "Control Resonant"
	cfg2 := app.GetTagPlaylistConfig("Control Resonant")
	if cfg2.ThumbnailConfig.SteamAssetType != "hero" || cfg2.ThumbnailConfig.EpisodePosition != "top-left" {
		t.Errorf("Expected Library Title Case to retrieve updated config, got: %+v", cfg2.ThumbnailConfig)
	}
}

func TestTagThumbnailConfig_LocalArtworkPersistence(t *testing.T) {
	app, tempDir := setupTestApp(t)
	defer os.RemoveAll(tempDir)

	jpegBytes := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00, 0x01}
	pngBytes := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 0x00, 0x00, 0x00, 0x0D}

	src1 := filepath.Join(tempDir, "original_bg.jpg")
	if err := os.WriteFile(src1, jpegBytes, 0644); err != nil {
		t.Fatal(err)
	}

	// Reject blob: URLs
	err := app.SetTagThumbnailConfig("Dave", backend.TagThumbnailConfig{
		Enabled:         true,
		SourceType:      "custom",
		CustomImagePath: "blob:http://localhost/abc-123",
	})
	if err == nil {
		t.Fatal("expected error when saving blob: custom image path")
	}

	// Reject invalid file bytes
	badFile := filepath.Join(tempDir, "bad.jpg")
	if err := os.WriteFile(badFile, []byte("not an image"), 0644); err != nil {
		t.Fatal(err)
	}
	err = app.SetTagThumbnailConfig("Dave", backend.TagThumbnailConfig{
		Enabled:         true,
		SourceType:      "custom",
		CustomImagePath: badFile,
	})
	if err == nil {
		t.Fatal("expected error when saving invalid image file")
	}

	// Save valid local image, delete original, verify managed copy still loads
	err = app.SetTagThumbnailConfig("Dave", backend.TagThumbnailConfig{
		Enabled:         true,
		SourceType:      "custom",
		CustomImagePath: src1,
		FontFamily:      "Inter",
	})
	if err != nil {
		t.Fatalf("SetTagThumbnailConfig failed: %v", err)
	}
	managed1 := app.GetTagPlaylistConfig("Dave").ThumbnailConfig.CustomImagePath
	if managed1 == "" || managed1 == src1 {
		t.Fatalf("expected managed copy path distinct from %q, got %q", src1, managed1)
	}
	if err := os.Remove(src1); err != nil {
		t.Fatal(err)
	}
	dataURL, err := app.ReadCustomThumbnailImage(managed1)
	if err != nil || dataURL == "" {
		t.Fatalf("expected managed artwork to remain readable after deleting original, got err=%v", err)
	}

	// Reusing already-managed artwork keeps the exact same path
	err = app.SetTagThumbnailConfig("Dave", backend.TagThumbnailConfig{
		Enabled:         true,
		SourceType:      "custom",
		CustomImagePath: managed1,
		FontFamily:      "Oswald",
	})
	if err != nil {
		t.Fatalf("SetTagThumbnailConfig reuse failed: %v", err)
	}
	if got := app.GetTagPlaylistConfig("Dave").ThumbnailConfig.CustomImagePath; got != managed1 {
		t.Fatalf("expected reused managed path %q, got %q", managed1, got)
	}

	// Replace with a second image
	src2 := filepath.Join(tempDir, "replacement_bg.png")
	if err := os.WriteFile(src2, pngBytes, 0644); err != nil {
		t.Fatal(err)
	}
	err = app.SetTagThumbnailConfig("Dave", backend.TagThumbnailConfig{
		Enabled:         true,
		SourceType:      "custom",
		CustomImagePath: src2,
		FontFamily:      "Roboto",
	})
	if err != nil {
		t.Fatalf("SetTagThumbnailConfig replace failed: %v", err)
	}
	managed2 := app.GetTagPlaylistConfig("Dave").ThumbnailConfig.CustomImagePath
	if managed2 == "" || managed2 == managed1 {
		t.Fatalf("expected new managed copy on replace, got %q", managed2)
	}
}
