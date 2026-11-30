package backend

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestSanitizeClipTitle(t *testing.T) {
	cases := []struct {
		input    string
		expected string
	}{
		{"Lethal Company - Clip", "Lethal Company - Clip"},
		{"Game / Clip : 1 <best>", "Game _ Clip _ 1 _best_"},
		{"   Padded Title   ", "Padded Title"},
		{`Invalid\Chars*?"<>|`, "Invalid_Chars______"},
	}

	for _, c := range cases {
		got := sanitizeClipTitle(c.input)
		if got != c.expected {
			t.Errorf("sanitizeClipTitle(%q) = %q, expected %q", c.input, got, c.expected)
		}
	}
}

func TestApplyClipMetadata_OmitGameTag(t *testing.T) {
	app := &App{
		config: Config{
			VideoMetadata: map[string]VideoMeta{
				"/videos/parent.mp4": {
					Game:         "Lethal Company",
					YouTubeTitle: "Parent VOD",
					Description:  "Fun stream",
					Privacy:      "unlisted",
					PlaylistID:   "PL123",
					Episode:      2,
					GameMode:     "Co-op",
					CustomVars: map[string]string{
						"map": "Experimentation",
					},
				},
			},
			VideoGames: map[string]string{
				"/videos/parent.mp4": "Lethal Company",
				// Simulate stale entry for clipPath if it previously existed
				"/videos/clip.mp4": "Lethal Company",
			},
		},
	}

	app.applyClipMetadata("/videos/parent.mp4", "/videos/clip.mp4", "Lethal Company - clip - Clip", 45)

	clipMeta, exists := app.config.VideoMetadata["/videos/clip.mp4"]
	if !exists {
		t.Fatalf("expected clip metadata to exist in VideoMetadata")
	}

	// Must NOT inherit game tag in VideoMetadata.Game
	if clipMeta.Game != "" {
		t.Errorf("expected clip Game to be empty string, got %q", clipMeta.Game)
	}

	// Must NOT inherit or preserve entry in config.VideoGames
	if gameTag, hasGame := app.config.VideoGames["/videos/clip.mp4"]; hasGame {
		t.Errorf("expected clip to be omitted from VideoGames, got %q", gameTag)
	}

	// Other metadata must be preserved
	if clipMeta.YouTubeTitle != "Lethal Company - clip - Clip" {
		t.Errorf("expected YouTubeTitle %q, got %q", "Lethal Company - clip - Clip", clipMeta.YouTubeTitle)
	}
	if clipMeta.Event != "Lethal Company - clip - Clip" {
		t.Errorf("expected Event %q, got %q", "Lethal Company - clip - Clip", clipMeta.Event)
	}
	if clipMeta.Description != "Fun stream" {
		t.Errorf("expected Description %q, got %q", "Fun stream", clipMeta.Description)
	}
	if clipMeta.Privacy != "unlisted" {
		t.Errorf("expected Privacy %q, got %q", "unlisted", clipMeta.Privacy)
	}
	if clipMeta.PlaylistID != "PL123" {
		t.Errorf("expected PlaylistID %q, got %q", "PL123", clipMeta.PlaylistID)
	}
	if clipMeta.Episode != 2 {
		t.Errorf("expected Episode 2, got %d", clipMeta.Episode)
	}
	if clipMeta.DurationSecs != 45 {
		t.Errorf("expected DurationSecs 45, got %d", clipMeta.DurationSecs)
	}
	if clipMeta.GameMode != "Co-op" {
		t.Errorf("expected GameMode %q, got %q", "Co-op", clipMeta.GameMode)
	}
	if clipMeta.CustomVars["map"] != "Experimentation" {
		t.Errorf("expected CustomVars['map'] to be %q, got %q", "Experimentation", clipMeta.CustomVars["map"])
	}
}

func TestApplyClipMetadata_WithoutParentMeta(t *testing.T) {
	app := &App{
		config: Config{
			VideoMetadata: map[string]VideoMeta{},
			VideoGames:    map[string]string{},
		},
	}

	app.applyClipMetadata("/videos/untracked.mp4", "/videos/clip.mp4", "Untracked - Clip", 30)

	clipMeta, exists := app.config.VideoMetadata["/videos/clip.mp4"]
	if !exists {
		t.Fatalf("expected clip metadata to exist in VideoMetadata")
	}

	if clipMeta.Game != "" {
		t.Errorf("expected clip Game to be empty string, got %q", clipMeta.Game)
	}
	if clipMeta.YouTubeTitle != "Untracked - Clip" {
		t.Errorf("expected YouTubeTitle %q, got %q", "Untracked - Clip", clipMeta.YouTubeTitle)
	}
	if clipMeta.DurationSecs != 30 {
		t.Errorf("expected DurationSecs 30, got %d", clipMeta.DurationSecs)
	}
	if _, hasGame := app.config.VideoGames["/videos/clip.mp4"]; hasGame {
		t.Errorf("expected clip to be omitted from VideoGames")
	}
}

func TestBuildClipFFmpegArgs(t *testing.T) {
	mp4Args := buildClipFFmpegArgs("/in/vod.mp4", "/out/clip.mp4", ".mp4", 120.5, 45.25)
	expectedMP4 := []string{
		"-y",
		"-ss", "120.500",
		"-i", "/in/vod.mp4",
		"-t", "45.250",
		"-map", "0:v:0",
		"-map", "0:a?",
		"-map_metadata", "-1",
		"-map_chapters", "-1",
		"-c", "copy",
		"-avoid_negative_ts", "make_zero",
		"-movflags", "+faststart",
		"/out/clip.mp4",
	}
	if !reflect.DeepEqual(mp4Args, expectedMP4) {
		t.Errorf("mp4 args = %v, expected %v", mp4Args, expectedMP4)
	}

	mkvArgs := buildClipFFmpegArgs("/in/vod.mkv", "/out/clip.mkv", ".mkv", 10.0, 20.0)
	expectedMKV := []string{
		"-y",
		"-ss", "10.000",
		"-i", "/in/vod.mkv",
		"-t", "20.000",
		"-map", "0:v:0",
		"-map", "0:a?",
		"-map_metadata", "-1",
		"-map_chapters", "-1",
		"-c", "copy",
		"-avoid_negative_ts", "make_zero",
		"/out/clip.mkv",
	}
	if !reflect.DeepEqual(mkvArgs, expectedMKV) {
		t.Errorf("mkv args = %v, expected %v", mkvArgs, expectedMKV)
	}
}

func TestResolveClipDurationSecs(t *testing.T) {
	// Accepts keyframe-aligned probed duration
	got := resolveClipDurationSecs("/out/clip.mp4", 136.0, func(string) (float64, error) {
		return 139.4, nil
	})
	if got != 139.4 {
		t.Errorf("expected probed duration 139.4, got %.2f", got)
	}

	// Rejects bogus parent-length duration and falls back to expected clip duration
	got = resolveClipDurationSecs("/out/clip.mp4", 136.0, func(string) (float64, error) {
		return 3801.0, nil
	})
	if got != 136.0 {
		t.Errorf("expected fallback duration 136.0, got %.2f", got)
	}

	// Falls back when probe fails
	got = resolveClipDurationSecs("/out/clip.mp4", 42.5, func(string) (float64, error) {
		return 0, fmt.Errorf("ffprobe error")
	})
	if got != 42.5 {
		t.Errorf("expected fallback duration 42.5, got %.2f", got)
	}
}

func TestCacheClipDuration_OverridesGetVideoDuration(t *testing.T) {
	tmpDir := t.TempDir()
	cacheDir := filepath.Join(tmpDir, "cache")
	clipPath := filepath.Join(tmpDir, "clip.mp4")

	if err := os.WriteFile(clipPath, []byte("clip-bytes"), 0644); err != nil {
		t.Fatalf("failed to write temp clip: %v", err)
	}
	modTime := time.Date(2026, 11, 27, 22, 35, 57, 0, time.UTC)
	if err := os.Chtimes(clipPath, modTime, modTime); err != nil {
		t.Fatalf("failed to set modtime: %v", err)
	}

	app := &App{cacheDir: cacheDir}
	app.cacheClipDuration(clipPath, 136.5)

	dur, err := app.GetVideoDuration(clipPath)
	if err != nil {
		t.Fatalf("GetVideoDuration returned error: %v", err)
	}
	if dur != 136.5 {
		t.Errorf("expected cached duration 136.5, got %.2f", dur)
	}
}
