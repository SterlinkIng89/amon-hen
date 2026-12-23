package backend

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestEditMetadata_StaleCacheCommitRejectedAndCustomThumbPreserved(t *testing.T) {
	tmpDir := t.TempDir()
	cacheDir := filepath.Join(tmpDir, "cache")
	for _, sub := range []string{"thumbs", "previews", "durations", "yt_thumbs"} {
		if err := os.MkdirAll(filepath.Join(cacheDir, sub), 0o755); err != nil {
			t.Fatalf("failed to create cache subdir %s: %v", sub, err)
		}
	}

	app := &App{
		cacheDir: cacheDir,
		thumbSem: make(chan struct{}, 2),
	}

	videoPath := filepath.Join(tmpDir, "recording.mp4")
	recorded := time.Date(2026, 3, 10, 12, 0, 0, 0, time.UTC)
	if err := os.WriteFile(videoPath, []byte("video-v1"), 0o644); err != nil {
		t.Fatalf("failed to write fixture video: %v", err)
	}
	if err := os.Chtimes(videoPath, recorded, recorded); err != nil {
		t.Fatalf("failed to set fixture mtime: %v", err)
	}

	// Custom thumbnail must remain completely independent of generated cache invalidation.
	customKey := customThumbKey(videoPath)
	customPath := filepath.Join(cacheDir, "yt_thumbs", customKey+".jpg")
	customBytes := []byte("custom-artwork-bytes")
	if err := os.WriteFile(customPath, customBytes, 0o644); err != nil {
		t.Fatalf("failed to write custom thumb: %v", err)
	}

	// Capture epoch before invalidation (simulating in-flight ffmpeg/ffprobe for old revision).
	oldEpoch := app.currentMediaEpoch(videoPath)

	key := cacheKey(videoPath, recorded)
	thumbDest := filepath.Join(cacheDir, "thumbs", key+".jpg")
	previewDest := filepath.Join(cacheDir, "previews", key+".jpg")
	durDest := filepath.Join(cacheDir, "durations", key+".txt")

	for p, data := range map[string]string{
		thumbDest:   "old-thumb",
		previewDest: "old-preview",
		durDest:     "180.0",
	} {
		if err := os.WriteFile(p, []byte(data), 0o644); err != nil {
			t.Fatalf("failed to seed cache %s: %v", p, err)
		}
	}

	// Invalidate generated caches and bump epoch.
	if err := app.invalidateMediaCaches([]string{videoPath}, []time.Time{recorded}, "", nil); err != nil {
		t.Fatalf("invalidateMediaCaches failed: %v", err)
	}

	// Stale in-flight temp outputs finish after invalidation and must be rejected.
	for _, tc := range []struct {
		name string
		dest string
	}{
		{"thumb", thumbDest},
		{"preview", previewDest},
		{"duration", durDest},
	} {
		tmpFile := filepath.Join(filepath.Dir(tc.dest), tc.name+".stale.tmp")
		if err := os.WriteFile(tmpFile, []byte("stale-"+tc.name), 0o644); err != nil {
			t.Fatalf("failed to write stale temp %s: %v", tc.name, err)
		}
		err := app.commitMediaCacheFile(videoPath, oldEpoch, tmpFile, tc.dest)
		if err == nil {
			t.Fatalf("expected stale %s commit to fail after invalidation", tc.name)
		}
		if _, statErr := os.Stat(tmpFile); !os.IsNotExist(statErr) {
			t.Fatalf("expected stale temp file %s to be cleaned up", tmpFile)
		}
		if _, statErr := os.Stat(tc.dest); !os.IsNotExist(statErr) {
			t.Fatalf("expected invalidated cache file %s to remain absent", tc.dest)
		}
	}

	// Fresh commit with current epoch must succeed.
	newEpoch := app.currentMediaEpoch(videoPath)
	freshTmp := filepath.Join(cacheDir, "durations", "fresh.tmp")
	if err := os.WriteFile(freshTmp, []byte("95.5"), 0o644); err != nil {
		t.Fatalf("failed to write fresh temp: %v", err)
	}
	if err := app.commitMediaCacheFile(videoPath, newEpoch, freshTmp, durDest); err != nil {
		t.Fatalf("expected fresh commit to succeed: %v", err)
	}
	gotDur, err := os.ReadFile(durDest)
	if err != nil || string(gotDur) != "95.5" {
		t.Fatalf("expected fresh duration 95.5, got %q (err=%v)", string(gotDur), err)
	}

	// Custom thumbnail must be untouched.
	gotCustom, err := os.ReadFile(customPath)
	if err != nil {
		t.Fatalf("expected custom thumbnail to remain intact: %v", err)
	}
	if string(gotCustom) != string(customBytes) {
		t.Fatalf("custom thumbnail content changed: got %q, want %q", string(gotCustom), string(customBytes))
	}
}
