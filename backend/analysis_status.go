package backend

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const maxAnalysisRowBatch = 200

// AnalysisRow summarizes the cached analysis state of a single library item
// without returning waveform peaks, raw frames, or triggering probes.
type AnalysisRow struct {
	Path        string `json:"path"`
	Revision    string `json:"revision"`
	State       string `json:"state"`
	PauseCount  int    `json:"pauseCount"`
	PauseMs     int64  `json:"pauseMs"`
	HasWaveform bool   `json:"hasWaveform"`
	HasPauses   bool   `json:"hasPauses"`
}

// CachedPauses represents a cache-only lookup for pause candidates.
// Hit distinguishes a validated zero-suggestion result from a cache miss.
type CachedPauses struct {
	Hit   bool             `json:"hit"`
	Items []PauseCandidate `json:"items"`
}

func (a *App) indexEntryForRevision(revision string) (analysisIndexEntry, bool) {
	if a.analysisService == nil || strings.TrimSpace(revision) == "" {
		return analysisIndexEntry{}, false
	}
	s := a.analysisService
	s.mu.Lock()
	s.loadIndexLocked()
	entry, ok := s.index[revision]
	s.mu.Unlock()
	return entry, ok
}

// GetAnalysisRows returns bounded cache-only analysis summaries for up to 200
// requested display paths without probing or rescanning the library.
func (a *App) GetAnalysisRows(paths []string) ([]AnalysisRow, error) {
	if len(paths) == 0 {
		return []AnalysisRow{}, nil
	}
	if len(paths) > maxAnalysisRowBatch {
		return nil, fmt.Errorf("analysis row batch exceeds maximum of %d paths", maxAnalysisRowBatch)
	}

	svc := a.analysisService
	if svc == nil {
		svc = &analysisService{app: a}
	}
	roots, fSettings := svc.snapshotRoots()

	rows := make([]AnalysisRow, len(paths))
	for i, displayPath := range paths {
		row := AnalysisRow{
			Path:  displayPath,
			State: "missing",
		}
		canonPath, info, _, ok := svc.isEligiblePath(displayPath, roots, fSettings)
		if !ok {
			rows[i] = row
			continue
		}

		rev := editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano())
		row.Revision = rev

		idxEntry, inIndex := a.indexEntryForRevision(rev)
		if a.cacheDir != "" {
			if inIndex && idxEntry.DurationMs > 0 {
				if idxEntry.WaveformKey != "" {
					wfPath := filepath.Join(a.cacheDir, editWaveformDirName, filepath.Base(idxEntry.WaveformKey))
					if info, statErr := os.Stat(wfPath); statErr == nil && !info.IsDir() {
						row.HasWaveform = true
					}
				} else {
					bucketMs, bucketCount := computeWaveformBucketLayout(idxEntry.DurationMs)
					wfPath := editWaveformCachePath(a.cacheDir, rev, bucketMs)
					_, row.HasWaveform = readEditWaveformCache(wfPath, rev, bucketMs, bucketCount)
				}
			}
			if items, hit := readPauseCacheEntry(a.cacheDir, rev, idxEntry.DurationMs); hit {
				row.HasPauses = true
				row.PauseCount = len(items)
				var totalMs int64
				for _, item := range items {
					totalMs += item.EndMs - item.StartMs
				}
				row.PauseMs = totalMs
			}
		}

		var qState analysisState
		var inQueue bool
		if a.analysis != nil {
			qState, inQueue = a.analysis.stateOf(canonPath, rev)
		}

		switch {
		case inQueue && (qState == analysisStateRunning || qState == analysisStateQueued || qState == analysisStateFailed || qState == analysisStateSkipped):
			row.State = string(qState)
		case row.HasPauses || row.HasWaveform:
			row.State = string(analysisStateReady)
		default:
			row.State = "missing"
		}
		rows[i] = row
	}

	return rows, nil
}

// GetCachedPauses returns validated cached pause suggestions for the exact
// current revision without spawning FFmpeg/ffprobe. A stale or invalid revision
// returns an error.
func (a *App) GetCachedPauses(path, revision string) (CachedPauses, error) {
	if strings.TrimSpace(revision) == "" {
		return CachedPauses{}, fmt.Errorf("edit source revision is required")
	}
	if _, _, err := a.validateMatchingEditSource(path, revision); err != nil {
		return CachedPauses{}, err
	}
	idxEntry, _ := a.indexEntryForRevision(revision)
	items, ok := readPauseCacheEntry(a.cacheDir, revision, idxEntry.DurationMs)
	if !ok {
		return CachedPauses{Hit: false, Items: []PauseCandidate{}}, nil
	}
	return CachedPauses{Hit: true, Items: items}, nil
}
