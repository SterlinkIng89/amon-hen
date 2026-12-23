package backend

import (
	"bytes"
	"context"
	"crypto/md5"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// initCache sets up the on-disk cache directory and the thumbnail semaphore.
func (a *App) initCache() {
	base, err := os.UserCacheDir()
	if err != nil {
		base = os.TempDir()
	}
	a.cacheDir = filepath.Join(base, appDirName(), "cache")
	os.MkdirAll(filepath.Join(a.cacheDir, "thumbs"), 0755)
	os.MkdirAll(filepath.Join(a.cacheDir, "previews"), 0755)
	os.MkdirAll(filepath.Join(a.cacheDir, "durations"), 0755)
	os.MkdirAll(filepath.Join(a.cacheDir, "yt_thumbs"), 0755)
	fmt.Println("Cache directory:", a.cacheDir)

	// Limit concurrent ffmpeg/ffprobe processes to half the available CPU cores
	// (minimum 2) so opening a large folder doesn't saturate the CPU.
	workers := runtime.NumCPU() / 2
	if workers < 2 {
		workers = 2
	}
	a.thumbSem = make(chan struct{}, workers)
	fmt.Printf("Thumbnail worker limit: %d (of %d CPUs)\n", workers, runtime.NumCPU())
}

// CacheKey builds a unique filename from path + mod time
func CacheKey(path string, modTime time.Time) string {
	return cacheKey(path, modTime)
}

func cacheKey(path string, modTime time.Time) string {
	raw := fmt.Sprintf("%s|%d", path, modTime.UnixNano())
	sum := md5.Sum([]byte(raw))
	return fmt.Sprintf("%x", sum)
}

var errMediaCacheInvalidated = errors.New("media cache invalidated during generation")

func mediaEpochKey(path string) string {
	return strings.ToLower(normalizePath(path))
}

func (a *App) currentMediaEpoch(path string) uint64 {
	key := mediaEpochKey(path)
	a.mediaEpochMu.Lock()
	defer a.mediaEpochMu.Unlock()
	if a.mediaEpochs == nil {
		return 0
	}
	return a.mediaEpochs[key]
}

func (a *App) newMediaCacheTempPath(dir, key string) (string, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	f, err := os.CreateTemp(dir, key+".*.tmp")
	if err != nil {
		return "", err
	}
	name := f.Name()
	if err := f.Close(); err != nil {
		_ = os.Remove(name)
		return "", err
	}
	return name, nil
}

func writeTempFile(dir, pattern string, data []byte) (string, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	f, err := os.CreateTemp(dir, pattern)
	if err != nil {
		return "", err
	}
	name := f.Name()
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(name)
		return "", err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(name)
		return "", err
	}
	return name, nil
}

// commitMediaCacheFile publishes tmpPath to destPath only if path's epoch has not changed.
func (a *App) commitMediaCacheFile(path string, expectedEpoch uint64, tmpPath, destPath string) error {
	key := mediaEpochKey(path)
	a.mediaEpochMu.Lock()
	defer a.mediaEpochMu.Unlock()

	if a.mediaEpochs != nil && a.mediaEpochs[key] != expectedEpoch {
		_ = os.Remove(tmpPath)
		return errMediaCacheInvalidated
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

// invalidateMediaCaches bumps each path's cache epoch, removes generated thumb,
// preview, and duration files (leaving yt_thumbs custom artwork untouched), and
// optionally writes a fresh duration file under the same lock.
func (a *App) invalidateMediaCaches(paths []string, timestamps []time.Time, newDurationPath string, newDurationData []byte) error {
	a.mediaEpochMu.Lock()
	defer a.mediaEpochMu.Unlock()

	if a.mediaEpochs == nil {
		a.mediaEpochs = make(map[string]uint64)
	}
	seenEpoch := make(map[string]bool, len(paths))
	for _, p := range paths {
		ek := mediaEpochKey(p)
		if !seenEpoch[ek] {
			a.mediaEpochs[ek]++
			seenEpoch[ek] = true
		}
	}

	if a.cacheDir == "" {
		return nil
	}

	seenKeys := make(map[string]bool, len(paths)*len(timestamps))
	for _, p := range paths {
		for _, ts := range timestamps {
			ck := cacheKey(p, ts)
			if seenKeys[ck] {
				continue
			}
			seenKeys[ck] = true

			for _, rel := range []string{
				filepath.Join("thumbs", ck+".jpg"),
				filepath.Join("thumbs", ck+".png"),
				filepath.Join("previews", ck+".jpg"),
				filepath.Join("durations", ck+".txt"),
			} {
				if err := os.Remove(filepath.Join(a.cacheDir, rel)); err != nil && !os.IsNotExist(err) {
					return err
				}
			}
		}
	}

	if newDurationPath == "" || len(newDurationData) == 0 {
		return nil
	}
	tmpPath, err := writeTempFile(filepath.Dir(newDurationPath), "duration.*.tmp", newDurationData)
	if err != nil {
		return err
	}
	if err := os.Rename(tmpPath, newDurationPath); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

// GetCacheDir exposes the cache directory path to the frontend
func (a *App) GetCacheDir() string {
	return a.cacheDir
}


// GetThumbnail returns a local cache URL for a video file thumbnail.
// It respects the global thumbSem semaphore to cap concurrent ffmpeg processes.
func (a *App) GetThumbnail(path string) (string, error) {
	start := time.Now()
	info, err := os.Stat(path)
	if err != nil {
		appLog("[Media] GetThumbnail failed (file not found): %s", path)
		return "", fmt.Errorf("file not found: %w", err)
	}
	key := cacheKey(path, info.ModTime())
	cachePath := filepath.Join(a.cacheDir, "thumbs", key+".jpg")
	urlPath := "/cache/thumbs/" + key + ".jpg"

	// Cache hit — no ffmpeg needed, skip semaphore.
	if _, err := os.Stat(cachePath); err == nil {
		appLog("[Media] GetThumbnail CACHE HIT for %s in %v", filepath.Base(path), time.Since(start))
		return urlPath, nil
	}

	appLog("[Media] GetThumbnail CACHE MISS for %s (queued for generation)", filepath.Base(path))
	epoch := a.currentMediaEpoch(path)

	// Acquire a worker slot before spawning ffmpeg.
	a.thumbSem <- struct{}{}
	defer func() { <-a.thumbSem }()

	tmpPath, err := a.newMediaCacheTempPath(filepath.Dir(cachePath), key)
	if err != nil {
		appLog("[Media] GetThumbnail failed for %s: temp file error: %v", filepath.Base(path), err)
		return "", fmt.Errorf("failed to prepare thumbnail output: %w", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx,
		"ffmpeg",
		"-y",
		"-ss", "00:00:01",
		"-i", path,
		"-vframes", "1",
		"-vf", "scale=320:-1",
		"-q:v", "5",
		"-f", "image2",
		"-c:v", "mjpeg",
		tmpPath,
	)
	hideWindow(cmd)
	if err := cmd.Run(); err != nil {
		_ = os.Remove(tmpPath)
		appLog("[Media] GetThumbnail failed for %s: ffmpeg error: %v", filepath.Base(path), err)
		return "", fmt.Errorf("failed to generate thumbnail: %w", err)
	}
	if err := a.commitMediaCacheFile(path, epoch, tmpPath, cachePath); err != nil {
		appLog("[Media] GetThumbnail discarded for %s: %v", filepath.Base(path), err)
		return "", fmt.Errorf("failed to commit thumbnail: %w", err)
	}
	appLog("[Media] GetThumbnail GENERATED for %s in %v", filepath.Base(path), time.Since(start))
	return urlPath, nil
}

// RegenerateThumbnail deletes the cached thumbnail and preview for a file,
// then generates and returns a fresh thumbnail. Call this when the user wants
// to force a new frame capture.
func (a *App) RegenerateThumbnail(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("file not found: %w", err)
	}
	key := cacheKey(path, info.ModTime())
	thumbPath := filepath.Join(a.cacheDir, "thumbs", key+".jpg")
	previewPath := filepath.Join(a.cacheDir, "previews", key+".jpg")

	// Delete cached files so GetThumbnail / GetVideoPreview re-generate
	os.Remove(thumbPath)
	os.Remove(previewPath)

	// Generate fresh thumbnail
	return a.GetThumbnail(path)
}

// GetVideoPreview generates a 5x5 sprite sheet preview for a video file.
// It respects the global thumbSem semaphore to cap concurrent ffmpeg processes.
func (a *App) GetVideoPreview(path string) (string, error) {
	start := time.Now()
	info, err := os.Stat(path)
	if err != nil {
		appLog("[Media] GetVideoPreview failed (file not found): %s", path)
		return "", fmt.Errorf("file not found: %w", err)
	}
	key := cacheKey(path, info.ModTime())
	cachePath := filepath.Join(a.cacheDir, "previews", key+".jpg")
	urlPath := "/cache/previews/" + key + ".jpg"

	// Cache hit — no ffmpeg needed, skip semaphore.
	if _, err := os.Stat(cachePath); err == nil {
		appLog("[Media] GetVideoPreview CACHE HIT for %s in %v", filepath.Base(path), time.Since(start))
		return urlPath, nil
	}

	appLog("[Media] GetVideoPreview CACHE MISS for %s (queued for generation)", filepath.Base(path))
	epoch := a.currentMediaEpoch(path)

	// Acquire a worker slot before spawning ffmpeg.
	a.thumbSem <- struct{}{}
	defer func() { <-a.thumbSem }()

	tmpPath, err := a.newMediaCacheTempPath(filepath.Dir(cachePath), key)
	if err != nil {
		appLog("[Media] GetVideoPreview failed for %s: temp file error: %v", filepath.Base(path), err)
		return "", fmt.Errorf("failed to prepare preview output: %w", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx,
		"ffmpeg",
		"-y",
		"-i", path,
		"-vf", "select='not(mod(n,100))',scale=160:-1,tile=5x5",
		"-frames:v", "1",
		"-q:v", "5",
		"-f", "image2",
		"-c:v", "mjpeg",
		tmpPath,
	)
	hideWindow(cmd)
	if err := cmd.Run(); err != nil {
		_ = os.Remove(tmpPath)
		appLog("[Media] GetVideoPreview failed for %s: ffmpeg error: %v", filepath.Base(path), err)
		return "", fmt.Errorf("failed to generate preview: %w", err)
	}
	if err := a.commitMediaCacheFile(path, epoch, tmpPath, cachePath); err != nil {
		appLog("[Media] GetVideoPreview discarded for %s: %v", filepath.Base(path), err)
		return "", fmt.Errorf("failed to commit preview: %w", err)
	}
	appLog("[Media] GetVideoPreview GENERATED for %s in %v", filepath.Base(path), time.Since(start))
	return urlPath, nil
}

// GetVideoDuration returns the duration of the video in seconds using ffprobe.
// Results are cached to disk so repeated calls (e.g. after rescan) are free.
func (a *App) GetVideoDuration(path string) (float64, error) {
	start := time.Now()
	info, err := os.Stat(path)
	if err != nil {
		return 0, fmt.Errorf("file not found: %w", err)
	}
	key := cacheKey(path, info.ModTime())
	cachePath := filepath.Join(a.cacheDir, "durations", key+".txt")

	// Cache hit — skip ffprobe entirely.
	if data, readErr := os.ReadFile(cachePath); readErr == nil {
		if dur, parseErr := strconv.ParseFloat(strings.TrimSpace(string(data)), 64); parseErr == nil {
			appLog("[Media] GetVideoDuration CACHE HIT for %s in %v (%.2fs)", filepath.Base(path), time.Since(start), dur)
			return dur, nil
		}
	}

	appLog("[Media] GetVideoDuration CACHE MISS for %s (running ffprobe)", filepath.Base(path))
	epoch := a.currentMediaEpoch(path)

	// Acquire a worker slot before spawning ffprobe.
	a.thumbSem <- struct{}{}
	defer func() { <-a.thumbSem }()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path)
	hideWindow(cmd)
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		appLog("[Media] GetVideoDuration failed for %s: ffprobe error: %v", filepath.Base(path), err)
		return 0, err
	}
	durStr := strings.TrimSpace(out.String())
	if durStr == "N/A" || durStr == "" {
		return 0, fmt.Errorf("duration N/A")
	}
	duration, err := strconv.ParseFloat(durStr, 64)
	if err != nil {
		return 0, err
	}
	// Persist to disk only if this revision is still current.
	if tmpPath, tmpErr := writeTempFile(filepath.Dir(cachePath), key+".*.tmp", []byte(durStr)); tmpErr == nil {
		if commitErr := a.commitMediaCacheFile(path, epoch, tmpPath, cachePath); commitErr != nil {
			appLog("[Media] GetVideoDuration discarded for %s: %v", filepath.Base(path), commitErr)
			return 0, commitErr
		}
	}
	appLog("[Media] GetVideoDuration GENERATED for %s in %v (%.2fs)", filepath.Base(path), time.Since(start), duration)
	return duration, nil
}

func customThumbKey(videoPath string) string {
	sum := md5.Sum([]byte(videoPath))
	return fmt.Sprintf("yt_%x", sum)
}

// SaveCustomThumbnail decodes a base64 image (data URL or raw base64) and saves it to cache/yt_thumbs/<key>.jpg.
// Returns the absolute file path on disk.
func (a *App) SaveCustomThumbnail(videoPath string, base64Data string) (string, error) {
	if videoPath == "" {
		return "", fmt.Errorf("videoPath cannot be empty")
	}
	dir := filepath.Join(a.cacheDir, "yt_thumbs")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", fmt.Errorf("failed to create yt_thumbs dir: %w", err)
	}

	// Strip potential data URL prefix, e.g. "data:image/jpeg;base64,"
	commaIdx := strings.Index(base64Data, ",")
	rawB64 := base64Data
	if commaIdx != -1 {
		rawB64 = base64Data[commaIdx+1:]
	}

	decoded, err := base64.StdEncoding.DecodeString(rawB64)
	if err != nil {
		return "", fmt.Errorf("invalid base64 image data: %w", err)
	}

	key := customThumbKey(videoPath)
	filePath := filepath.Join(dir, key+".jpg")
	if err := os.WriteFile(filePath, decoded, 0644); err != nil {
		return "", fmt.Errorf("failed to write custom thumbnail: %w", err)
	}

	appLog("[Media] Saved custom thumbnail for %s -> %s", filepath.Base(videoPath), filePath)
	return filePath, nil
}

// GetCustomThumbnail checks if a custom thumbnail exists for the video and returns its URL path (/cache/yt_thumbs/<key>.jpg),
// or an empty string if none exists.
func (a *App) GetCustomThumbnail(videoPath string) (string, error) {
	if videoPath == "" {
		return "", nil
	}
	key := customThumbKey(videoPath)
	filePath := filepath.Join(a.cacheDir, "yt_thumbs", key+".jpg")
	if _, err := os.Stat(filePath); err == nil {
		return "/cache/yt_thumbs/" + key + ".jpg", nil
	}
	return "", nil
}

// DeleteCustomThumbnail deletes the cached custom thumbnail file for the video if it exists.
func (a *App) DeleteCustomThumbnail(videoPath string) error {
	if videoPath == "" {
		return nil
	}
	key := customThumbKey(videoPath)
	filePath := filepath.Join(a.cacheDir, "yt_thumbs", key+".jpg")
	if err := os.Remove(filePath); err != nil && !os.IsNotExist(err) {
		return err
	}
	appLog("[Media] Deleted custom thumbnail for %s", filepath.Base(videoPath))
	return nil
}

// SelectCustomThumbnailImage opens a native file dialog to pick an image file for thumbnail artwork.
func (a *App) SelectCustomThumbnailImage() (string, error) {
	if a.ctx == nil {
		return "", nil
	}
	return wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title: "Select Thumbnail Background Image",
		Filters: []wruntime.FileFilter{
			{
				DisplayName: "Image Files (*.jpg, *.jpeg, *.png, *.webp)",
				Pattern:     "*.jpg;*.jpeg;*.png;*.webp",
			},
		},
	})
}

const maxCustomThumbnailImageBytes = 50 * 1024 * 1024

// validateCustomThumbnailImage reads and validates a local JPG, PNG, or WebP file
// within the custom thumbnail size cap.
func validateCustomThumbnailImage(filePath string) ([]byte, string, error) {
	if strings.TrimSpace(filePath) == "" {
		return nil, "", fmt.Errorf("no custom image file selected; please choose an image file")
	}

	info, err := os.Stat(filePath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, "", fmt.Errorf("selected image file %q was not found; please choose another file", filepath.Base(filePath))
		}
		return nil, "", fmt.Errorf("selected image file could not be accessed (%v); please choose another file", err)
	}
	if info.IsDir() {
		return nil, "", fmt.Errorf("selected path %q is a folder, not an image file; please choose another file", filepath.Base(filePath))
	}
	if info.Size() == 0 {
		return nil, "", fmt.Errorf("selected image file %q is empty; please choose a valid JPG, PNG, or WebP file", filepath.Base(filePath))
	}
	if info.Size() > maxCustomThumbnailImageBytes {
		return nil, "", fmt.Errorf("selected image file %q exceeds the 50 MB limit; please choose a smaller file", filepath.Base(filePath))
	}

	data, err := os.ReadFile(filePath)
	if err != nil {
		return nil, "", fmt.Errorf("selected image file %q could not be read (%v); please choose another file", filepath.Base(filePath), err)
	}

	mimeType := http.DetectContentType(data)
	switch mimeType {
	case "image/jpeg", "image/png", "image/webp":
		return data, mimeType, nil
	default:
		return nil, "", fmt.Errorf("selected file %q is not a supported image format (%s); please choose a JPG, PNG, or WebP file", filepath.Base(filePath), mimeType)
	}
}

func customThumbnailExtForMIME(mimeType string) string {
	switch mimeType {
	case "image/jpeg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	default:
		return ""
	}
}

// importTagThumbnailArtwork copies a validated local image into thumbnail-artwork
// beside the active config.json and returns the managed absolute path.
func (a *App) importTagThumbnailArtwork(sourcePath string) (string, error) {
	destPath, _, err := a.importTagThumbnailArtworkToDir(a.configPath, sourcePath)
	return destPath, err
}

func (a *App) importTagThumbnailArtworkToDir(configPath, sourcePath string) (string, bool, error) {
	trimmed := strings.TrimSpace(sourcePath)
	if trimmed == "" {
		return "", false, fmt.Errorf("no custom image file selected; please choose an image file")
	}
	if strings.TrimSpace(configPath) == "" {
		return "", false, fmt.Errorf("config path is not initialized")
	}

	data, mimeType, err := validateCustomThumbnailImage(trimmed)
	if err != nil {
		return "", false, err
	}

	artworkDir := filepath.Join(filepath.Dir(configPath), "thumbnail-artwork")
	absDir, err := filepath.Abs(artworkDir)
	if err != nil {
		return "", false, fmt.Errorf("failed to resolve thumbnail artwork directory: %w", err)
	}
	absSrc, err := filepath.Abs(trimmed)
	if err != nil {
		absSrc = filepath.Clean(trimmed)
	}

	if isPathWithinRoot(absDir, absSrc, false) {
		return absSrc, false, nil
	}

	if err := os.MkdirAll(absDir, 0755); err != nil {
		return "", false, fmt.Errorf("failed to create thumbnail artwork directory: %w", err)
	}

	var nonce [8]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return "", false, fmt.Errorf("failed to generate artwork filename: %w", err)
	}
	filename := fmt.Sprintf("artwork_%d_%s%s", time.Now().UnixNano(), hex.EncodeToString(nonce[:]), customThumbnailExtForMIME(mimeType))
	destPath := filepath.Join(absDir, filename)
	tmpPath := destPath + ".tmp"

	tmpFile, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0644)
	if err != nil {
		return "", false, fmt.Errorf("failed to create staged artwork file: %w", err)
	}

	ok := false
	defer func() {
		if !ok {
			tmpFile.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmpFile.Write(data); err != nil {
		return "", false, fmt.Errorf("failed to write staged artwork file: %w", err)
	}
	if err := tmpFile.Sync(); err != nil {
		return "", false, fmt.Errorf("failed to sync staged artwork file: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return "", false, fmt.Errorf("failed to close staged artwork file: %w", err)
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		return "", false, fmt.Errorf("failed to finalize artwork file: %w", err)
	}

	ok = true
	return destPath, true, nil
}

// ReadCustomThumbnailImage reads a local custom thumbnail artwork file from disk,
// detects its image content type from the file bytes, and returns a data URL.
func (a *App) ReadCustomThumbnailImage(filePath string) (string, error) {
	data, mimeType, err := validateCustomThumbnailImage(filePath)
	if err != nil {
		return "", err
	}
	return "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}
