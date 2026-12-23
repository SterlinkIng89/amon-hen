package backend

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func roundPositiveSecs(secs float64) int {
	if secs <= 0 {
		return 0
	}
	rounded := int(math.Round(secs))
	if rounded == 0 {
		return 1
	}
	return rounded
}

// refreshEditedMedia updates library metadata and derived media caches after an
// in-place edit or restore without changing the recording's chronological mtime,
// episode identity, effective content type, custom artwork, or YouTube links.
func (a *App) refreshEditedMedia(path string, recordedNs, durationMs int64) error {
	if strings.TrimSpace(path) == "" {
		return fmt.Errorf("video path is required")
	}
	if durationMs < 0 {
		return fmt.Errorf("duration cannot be negative: %d", durationMs)
	}

	info, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("failed to stat edited media: %w", err)
	}
	oldModTime := info.ModTime()
	targetModTime := oldModTime
	if recordedNs > 0 {
		targetModTime = time.Unix(0, recordedNs)
	}

	// Read any cached prior duration outside configMu.
	var cachedPriorDurationSecs int
	if a.cacheDir != "" {
		for _, ts := range []time.Time{targetModTime, oldModTime} {
			durFile := filepath.Join(a.cacheDir, "durations", cacheKey(path, ts)+".txt")
			if data, readErr := os.ReadFile(durFile); readErr == nil {
				if parsed, parseErr := strconv.ParseFloat(strings.TrimSpace(string(data)), 64); parseErr == nil && parsed > 0 {
					cachedPriorDurationSecs = roundPositiveSecs(parsed)
					break
				}
			}
		}
	}

	var newDurationSecs int
	var newDurationStr string
	if durationMs > 0 {
		durFloat := float64(durationMs) / 1000.0
		newDurationSecs = roundPositiveSecs(durFloat)
		newDurationStr = strconv.FormatFloat(durFloat, 'f', -1, 64)
	}

	a.configMu.Lock()
	if a.config.VideoMetadata == nil {
		a.config.VideoMetadata = make(map[string]VideoMeta)
	}
	prevMeta, hadPrev := a.config.VideoMetadata[path]
	meta := prevMeta

	// Preserve prior resolved content classification even if a VOD crosses below 120s.
	priorCheck := prevMeta
	if priorCheck.ContentType != "clip" && priorCheck.ContentType != "vod" && priorCheck.DurationSecs <= 0 && cachedPriorDurationSecs > 0 {
		priorCheck.DurationSecs = cachedPriorDurationSecs
	}
	meta.ContentType = a.resolveContentType(priorCheck, "")

	if durationMs > 0 {
		meta.DurationSecs = newDurationSecs
	}
	a.config.VideoMetadata[path] = meta
	a.configMu.Unlock()

	rollbackMeta := func() {
		a.configMu.Lock()
		if hadPrev {
			a.config.VideoMetadata[path] = prevMeta
		} else {
			delete(a.config.VideoMetadata, path)
		}
		a.configMu.Unlock()
	}

	if err := a.saveConfig(); err != nil {
		rollbackMeta()
		return fmt.Errorf("failed to persist refreshed video metadata: %w", err)
	}

	// Restore original recording mtime so chronological sorting stays unchanged.
	if recordedNs > 0 && oldModTime.UnixNano() != recordedNs {
		if err := os.Chtimes(path, targetModTime, targetModTime); err != nil {
			rollbackMeta()
			_ = a.saveConfig()
			return fmt.Errorf("failed to preserve recording mtime: %w", err)
		}
	}

	paths := []string{path}
	if canon, canonErr := canonicalizePath(path); canonErr == nil && canon != "" && canon != path {
		paths = append(paths, canon)
	}
	timestamps := []time.Time{oldModTime}
	if targetModTime.UnixNano() != oldModTime.UnixNano() {
		timestamps = append(timestamps, targetModTime)
	}

	var newDurationPath string
	var newDurationData []byte
	if newDurationStr != "" && a.cacheDir != "" {
		newDurationPath = filepath.Join(a.cacheDir, "durations", cacheKey(path, targetModTime)+".txt")
		newDurationData = []byte(newDurationStr)
	}

	if err := a.invalidateMediaCaches(paths, timestamps, newDurationPath, newDurationData); err != nil {
		return fmt.Errorf("failed to refresh derived media caches: %w", err)
	}

	return nil
}
