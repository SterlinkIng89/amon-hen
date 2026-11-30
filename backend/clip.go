package backend

import (
	"context"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var sanitizeRegex = regexp.MustCompile(`[\\/:*?"<>|]`)

// sanitizeClipTitle cleans user-provided title for safe filesystem usage.
func sanitizeClipTitle(title string) string {
	cleaned := sanitizeRegex.ReplaceAllString(title, "_")
	cleaned = strings.TrimSpace(cleaned)
	return cleaned
}

// CreateVideoClip extracts a segment from sourcePath using FFmpeg stream copy.
// startSec and endSec are in seconds. The new clip inherits the parent video's timeline/date and metadata.
// Returns the absolute path of the generated clip.
func (a *App) CreateVideoClip(sourcePath string, startSec float64, endSec float64, clipTitle string) (string, error) {
	start := time.Now()

	sourceInfo, err := os.Stat(sourcePath)
	if err != nil {
		appLog("[Clip] CreateVideoClip failed (source not found): %s", sourcePath)
		return "", fmt.Errorf("source video not found: %w", err)
	}

	if startSec < 0 {
		startSec = 0
	}
	if endSec <= startSec || (endSec-startSec) < 1.0 {
		return "", fmt.Errorf("invalid clip range: duration must be at least 1 second")
	}

	sourceDir := filepath.Dir(sourcePath)
	sourceExt := filepath.Ext(sourcePath)
	if sourceExt == "" {
		sourceExt = ".mp4"
	}
	sourceBase := strings.TrimSuffix(filepath.Base(sourcePath), sourceExt)

	safeTitle := sanitizeClipTitle(clipTitle)
	if safeTitle == "" {
		safeTitle = fmt.Sprintf("%s_clip_%d", sourceBase, time.Now().Unix())
	}

	outFileName := safeTitle + sourceExt
	outPath := filepath.Join(sourceDir, outFileName)

	collisionIndex := 1
	for {
		if _, err := os.Stat(outPath); os.IsNotExist(err) {
			break
		}
		outFileName = fmt.Sprintf("%s (%d)%s", safeTitle, collisionIndex, sourceExt)
		outPath = filepath.Join(sourceDir, outFileName)
		collisionIndex++
	}

	durationSec := endSec - startSec

	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()

	args := buildClipFFmpegArgs(sourcePath, outPath, sourceExt, startSec, durationSec)
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	hideWindow(cmd)

	if output, err := cmd.CombinedOutput(); err != nil {
		appLog("[Clip] FFmpeg clip failed for %s -> %s: %v | Output: %s", sourcePath, outPath, err, string(output))
		_ = os.Remove(outPath)
		return "", fmt.Errorf("ffmpeg clip error: %w", err)
	}

	// Preserve original recording timestamp from parent video
	parentModTime := sourceInfo.ModTime()
	if err := os.Chtimes(outPath, parentModTime, parentModTime); err != nil {
		appLog("[Clip] Warning: failed to set modification time on clip: %v", err)
	}

	actualDuration := resolveClipDurationSecs(outPath, durationSec, a.GetVideoDuration)
	a.cacheClipDuration(outPath, actualDuration)

	appLog("[Clip] Created clip %s (%.2fs - %.2fs, duration %.2fs) in %v", outPath, startSec, endSec, actualDuration, time.Since(start))

	a.applyClipMetadata(sourcePath, outPath, safeTitle, int(math.Round(actualDuration)))
	_ = a.saveConfig()

	return outPath, nil
}

// buildClipFFmpegArgs constructs FFmpeg arguments for stream-copying a clip
// without inheriting parent container metadata, chapters, or duration headers.
func buildClipFFmpegArgs(sourcePath, outPath, sourceExt string, startSec, durationSec float64) []string {
	args := []string{
		"-y",
		"-ss", fmt.Sprintf("%.3f", startSec),
		"-i", sourcePath,
		"-t", fmt.Sprintf("%.3f", durationSec),
		"-map", "0:v:0",
		"-map", "0:a?",
		"-map_metadata", "-1",
		"-map_chapters", "-1",
		"-c", "copy",
		"-avoid_negative_ts", "make_zero",
	}

	ext := strings.ToLower(sourceExt)
	if ext == ".mp4" || ext == ".mov" || ext == ".m4v" {
		args = append(args, "-movflags", "+faststart")
	}

	return append(args, outPath)
}

// resolveClipDurationSecs probes the generated clip's duration and guards against
// container headers that still report the parent video's full length.
func resolveClipDurationSecs(outPath string, expectedDurationSec float64, probeFn func(string) (float64, error)) float64 {
	if probeFn != nil {
		if probed, err := probeFn(outPath); err == nil && probed > 0 {
			// Allow keyframe-alignment overshoot, but reject parent-length container durations.
			maxReasonable := expectedDurationSec*2 + 30
			if probed <= maxReasonable {
				return probed
			}
			appLog("[Clip] Probed duration %.2fs for %s exceeds expected %.2fs; using expected clip duration", probed, filepath.Base(outPath), expectedDurationSec)
		}
	}
	return expectedDurationSec
}

// cacheClipDuration persists the resolved clip duration so subsequent GetVideoDuration
// calls and folder scans read the accurate trimmed duration.
func (a *App) cacheClipDuration(outPath string, duration float64) {
	if a.cacheDir == "" || duration <= 0 {
		return
	}
	info, err := os.Stat(outPath)
	if err != nil {
		return
	}
	durDir := filepath.Join(a.cacheDir, "durations")
	_ = os.MkdirAll(durDir, 0755)
	cachePath := filepath.Join(durDir, cacheKey(outPath, info.ModTime())+".txt")
	_ = os.WriteFile(cachePath, []byte(strconv.FormatFloat(duration, 'f', 6, 64)), 0644)
}

// applyClipMetadata initializes metadata for a newly created clip.
// Clips retain descriptions, custom vars, and episode, but remain untagged
// by default to prevent cluttering game-filtered VOD collections.
func (a *App) applyClipMetadata(sourcePath string, outPath string, safeTitle string, durationSecs int) {
	a.configMu.Lock()
	defer a.configMu.Unlock()

	if a.config.VideoMetadata == nil {
		a.config.VideoMetadata = make(map[string]VideoMeta)
	}
	if a.config.VideoGames == nil {
		a.config.VideoGames = make(map[string]string)
	}

	delete(a.config.VideoGames, outPath)

	parentMeta, exists := a.config.VideoMetadata[sourcePath]
	if exists {
		var clonedVars map[string]string
		if parentMeta.CustomVars != nil {
			clonedVars = make(map[string]string, len(parentMeta.CustomVars))
			for k, v := range parentMeta.CustomVars {
				clonedVars[k] = v
			}
		}

		clipMeta := VideoMeta{
			Game:         "",
			YouTubeTitle: safeTitle,
			Description:  parentMeta.Description,
			Privacy:      parentMeta.Privacy,
			PlaylistID:   parentMeta.PlaylistID,
			Episode:      parentMeta.Episode,
			DurationSecs: durationSecs,
			Event:        safeTitle,
			GameMode:     parentMeta.GameMode,
			CustomVars:   clonedVars,
		}

		a.config.VideoMetadata[outPath] = clipMeta
	} else {
		a.config.VideoMetadata[outPath] = VideoMeta{
			YouTubeTitle: safeTitle,
			DurationSecs: durationSecs,
			Event:        safeTitle,
		}
	}
}
