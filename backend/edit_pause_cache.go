package backend

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	editPauseCacheDirName   = "edit_pauses"
	editPauseCacheVersion   = 5
	editPauseCacheMaxBytes  = 4 * 1024 * 1024
	editPauseSamplingPolicy = "first-per-window"
)

type pauseCacheEntry struct {
	Version    int              `json:"version"`
	Revision   string           `json:"revision"`
	DurationMs int64            `json:"durationMs"`
	AnalyzedAt string           `json:"analyzedAt"`
	Items      []PauseCandidate `json:"items"`
}

func editPauseCacheKey(revision string) string {
	return fmt.Sprintf(
		"v%d|%s|w=%d|h=%d|fps=%s|interval=%d|policy=%s|min=%d|reason=%s|adj=%.6g|ref=%.6g|px=%d|frac=%.6g|bmean=%.6g|bstd=%.6g|confirm=%d|kfgap=%d|mingap=%d|refine_interval=%d|refine_budget=%.6g|refine_maxwin=%d|reg_enabled=%t|reg_cols=%d|reg_rows=%d|reg_still=%d",
		editPauseCacheVersion,
		revision,
		editPauseWidth,
		editPauseHeight,
		editPauseSampleFPSExpr,
		editPauseSampleIntervalMs,
		editPauseSamplingPolicy,
		editPauseMinDurationMs,
		editPauseReasonLowMotion,
		editPauseAdjacentDiffMax,
		editPauseRefDiffMax,
		editPausePixelDeltaThreshold,
		editPauseChangedFracMax,
		editPauseBlackMeanMax,
		editPauseBlackStdMax,
		editPauseChangeConfirmFrames,
		editPauseMaxKeyframeGapMs,
		editPauseMinSampleGapMs,
		editPauseRefineIntervalMs,
		editPauseRefineMaxBudgetFrac,
		editPauseRefineMaxWindows,
		editPauseRegionalExceptionEnabled,
		editPauseRegionCols,
		editPauseRegionRows,
		editPauseRegionStillMin,
	)
}

func editPauseCachePath(dir, revision string) string {
	sum := sha256.Sum256([]byte(editPauseCacheKey(revision)))
	return filepath.Join(dir, editPauseCacheDirName, fmt.Sprintf("%x.json", sum))
}

func validatePauseCandidates(revision string, durationMs int64, items []PauseCandidate) error {
	if items == nil {
		return fmt.Errorf("pause candidates list is nil")
	}
	for i, item := range items {
		if item.Reason != editPauseReasonLowMotion {
			return fmt.Errorf("invalid pause candidate reason %q", item.Reason)
		}
		if item.StartMs < 0 || item.EndMs > durationMs || item.StartMs >= item.EndMs {
			return fmt.Errorf("pause candidate range [%d, %d) out of bounds for duration %d", item.StartMs, item.EndMs, durationMs)
		}
		if item.EndMs-item.StartMs < editPauseMinDurationMs {
			return fmt.Errorf("pause candidate range [%d, %d) shorter than minimum %d", item.StartMs, item.EndMs, editPauseMinDurationMs)
		}
		expectedID := formatPauseCandidateID(revision, item.StartMs, item.EndMs)
		if item.ID != expectedID {
			return fmt.Errorf("pause candidate id %q does not match expected %q", item.ID, expectedID)
		}
		if i > 0 && item.StartMs < items[i-1].EndMs {
			return fmt.Errorf("pause candidates must be sorted and disjoint")
		}
	}
	return nil
}

func readPauseCache(dir string, src EditSource) ([]PauseCandidate, bool) {
	if src.DurationMs <= 0 {
		return nil, false
	}
	return readPauseCacheEntry(dir, src.Revision, src.DurationMs)
}

func readPauseCacheEntry(dir, revision string, expectedDurationMs int64) ([]PauseCandidate, bool) {
	if strings.TrimSpace(dir) == "" || strings.TrimSpace(revision) == "" {
		return nil, false
	}

	cachePath := editPauseCachePath(dir, revision)
	f, err := os.Open(cachePath)
	if err != nil {
		return nil, false
	}
	defer func() { _ = f.Close() }()

	data, err := io.ReadAll(io.LimitReader(f, editPauseCacheMaxBytes+1))
	if err != nil || len(data) > editPauseCacheMaxBytes {
		return nil, false
	}

	var entry pauseCacheEntry
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&entry); err != nil {
		return nil, false
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return nil, false
	}

	if entry.Version != editPauseCacheVersion || entry.Revision != revision || entry.DurationMs <= 0 {
		return nil, false
	}
	if expectedDurationMs > 0 && entry.DurationMs != expectedDurationMs {
		return nil, false
	}
	analyzedAt, err := time.Parse(time.RFC3339Nano, entry.AnalyzedAt)
	if err != nil || analyzedAt.Location() != time.UTC {
		return nil, false
	}
	if err := validatePauseCandidates(revision, entry.DurationMs, entry.Items); err != nil {
		return nil, false
	}

	out := make([]PauseCandidate, len(entry.Items))
	copy(out, entry.Items)
	return out, true
}

func writePauseCache(ctx context.Context, dir string, src EditSource, items []PauseCandidate) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if strings.TrimSpace(dir) == "" {
		return nil
	}
	if strings.TrimSpace(src.Revision) == "" {
		return fmt.Errorf("source revision is required")
	}
	if src.DurationMs <= 0 {
		return fmt.Errorf("source duration must be positive")
	}
	if err := validatePauseCandidates(src.Revision, src.DurationMs, items); err != nil {
		return fmt.Errorf("invalid pause candidates for cache: %w", err)
	}

	cachePath := editPauseCachePath(dir, src.Revision)
	cacheSubDir := filepath.Dir(cachePath)
	if err := os.MkdirAll(cacheSubDir, 0o755); err != nil {
		return fmt.Errorf("create pause cache dir: %w", err)
	}

	payload, err := json.Marshal(pauseCacheEntry{
		Version:    editPauseCacheVersion,
		Revision:   src.Revision,
		DurationMs: src.DurationMs,
		AnalyzedAt: time.Now().UTC().Format(time.RFC3339Nano),
		Items:      items,
	})
	if err != nil {
		return fmt.Errorf("marshal pause cache: %w", err)
	}

	tmpFile, err := os.CreateTemp(cacheSubDir, "pause-*.tmp")
	if err != nil {
		return fmt.Errorf("create pause cache temp file: %w", err)
	}
	tmpPath := tmpFile.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmpFile.Write(payload); err != nil {
		_ = tmpFile.Close()
		return fmt.Errorf("write pause cache temp file: %w", err)
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return fmt.Errorf("sync pause cache temp file: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return fmt.Errorf("close pause cache temp file: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, cachePath); err != nil {
		return fmt.Errorf("publish pause cache: %w", err)
	}
	cleanup = false
	return nil
}
