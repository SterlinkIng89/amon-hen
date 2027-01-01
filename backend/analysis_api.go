package backend

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

const analysisChangedThrottle = 200 * time.Millisecond // max 5 events per second

// AnalysisStatus is a bounded, monotone snapshot of background analysis state.
type AnalysisStatus struct {
	Settings        AnalysisSettings `json:"settings"`
	Sequence        int              `json:"sequence"`
	State           string           `json:"state"`
	CurrentPath     string           `json:"currentPath"`
	CurrentRevision string           `json:"currentRevision,omitempty"`
	CurrentStage    string           `json:"currentStage,omitempty"`
	Message         string           `json:"message"`
	Total           int              `json:"total"`
	Completed       int              `json:"completed"`
	Failed          int              `json:"failed"`
	Percent         int              `json:"percent"`
	EtaSeconds      *int             `json:"etaSeconds,omitempty"`
}

// AnalysisQueueItem is a read-only snapshot of a single queued, active, or
// finished analysis entry.
type AnalysisQueueItem struct {
	Path       string `json:"path"`
	Revision   string `json:"revision"`
	State      string `json:"state"`
	Stage      string `json:"stage,omitempty"`
	Percent    int    `json:"percent"`
	EtaSeconds *int   `json:"etaSeconds,omitempty"`
	Manual     bool   `json:"manual"`
	Error      string `json:"error,omitempty"`
}

func (a *App) ensureAnalysisService() *analysisService {
	if a.analysisService == nil {
		a.analysisService = newAnalysisService(a)
		a.analysis = a.analysisService.queue
	}
	return a.analysisService
}

func (s *analysisService) buildStatus() AnalysisStatus {
	s.mu.Lock()
	settings := s.settings
	settingsErr := s.settingsErr
	clearing := s.clearing
	seq := s.seq
	s.mu.Unlock()

	var (
		total           int
		completed       int
		failed          int
		queued          int
		isRunning       bool
		isPaused        bool
		currentPath     string
		currentRevision string
		currentStage    string
		percent         int
		etaSeconds      *int
		lastErr         string
	)
	if s.queue != nil {
		s.queue.mu.Lock()
		isPaused = s.queue.paused
		isRunning = s.queue.running != nil
		currentPath = s.queue.runningPath
		currentRevision = s.queue.runningRevision
		currentStage = s.queue.runningStage
		percent = s.queue.runningPercent
		if isRunning {
			etaSeconds = s.queue.estimateRunningETALocked(s.queue.currentTime())
		}
		lastErr = s.queue.lastErr
		for _, entry := range s.queue.entries {
			total++
			switch entry.state {
			case analysisStateReady:
				completed++
			case analysisStateFailed:
				failed++
			case analysisStateQueued:
				queued++
			}
		}
		s.queue.mu.Unlock()
	}

	state := "idle"
	message := ""
	switch {
	case isRunning:
		state = "running"
	case clearing:
		state = "paused"
		message = "Clearing analysis cache"
	case settings.Paused || isPaused:
		state = "paused"
	case !settings.enabled() && queued == 0:
		if failed > 0 {
			state = "failed"
			message = lastErr
		} else {
			state = "disabled"
		}
	case queued > 0 && s.busy():
		state = "waiting"
		message = "Waiting for foreground activity to finish"
	case failed > 0 && queued == 0:
		state = "failed"
		message = lastErr
	case settingsErr != nil:
		state = "failed"
		message = settingsErr.Error()
	default:
		state = "idle"
	}

	return AnalysisStatus{
		Settings:        settings,
		Sequence:        int(seq),
		State:           state,
		CurrentPath:     currentPath,
		CurrentRevision: currentRevision,
		CurrentStage:    currentStage,
		Message:         message,
		Total:           total,
		Completed:       completed,
		Failed:          failed,
		Percent:         clampEditPercent(percent),
		EtaSeconds:      etaSeconds,
	}
}

func (s *analysisService) handleQueueChange() {
	s.emitStatus(false)
}

func (s *analysisService) emitStatus(force bool) {
	preview := s.buildStatus()

	s.mu.Lock()
	now := s.now()
	stateChanged := s.lastEmittedState != preview.State
	terminal := stateChanged || preview.State == "idle" || preview.State == "paused" || preview.State == "disabled" || preview.State == "failed"
	if !force && !terminal && !s.lastStatusEmit.IsZero() && now.Sub(s.lastStatusEmit) < analysisChangedThrottle {
		s.mu.Unlock()
		return
	}
	s.seq++
	seq := int(s.seq)
	s.lastStatusEmit = now
	s.lastEmittedState = preview.State
	cb := s.onEvent
	app := s.app
	s.mu.Unlock()

	preview.Sequence = seq

	if cb != nil {
		cb(preview)
		return
	}
	if app != nil && hasWailsEvents(app.ctx) {
		wailsRuntime.EventsEmit(app.ctx, "analysis:changed", preview)
	}
}

// GetAnalysisStatus returns the current bounded analysis status snapshot.
func (a *App) GetAnalysisStatus() AnalysisStatus {
	return a.ensureAnalysisService().buildStatus()
}

// EnqueuePauseAnalysis validates a source video path and enqueues a manual
// priority pause-detection and waveform analysis job.
func (a *App) EnqueuePauseAnalysis(path string) error {
	canonPath, info, err := inspectRegularSource(path)
	if err != nil {
		return err
	}
	if isTempEditFilename(filepath.Base(canonPath)) {
		return fmt.Errorf("temporary files cannot be analyzed: %s", filepath.Base(canonPath))
	}

	svc := a.ensureAnalysisService()
	svc.mu.Lock()
	clearing := svc.clearing
	svc.mu.Unlock()
	if clearing {
		return errAnalysisCacheClearing
	}

	revision := editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano())
	svc.queue.enqueue(analysisItem{
		Path:       canonPath,
		Revision:   revision,
		ModifiedNs: info.ModTime().UnixNano(),
		Manual:     true,
		Request:    analysisRequest{Waveform: true, Pauses: true},
	})
	svc.emitStatus(true)
	return nil
}

// CancelPauseAnalysis cancels a queued or currently running analysis item for
// the given path and emits an updated analysis status event.
func (a *App) CancelPauseAnalysis(path string) error {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return fmt.Errorf("source path is required")
	}
	canon := normalizeAnalysisPath(trimmed)
	if resolved, err := canonicalizePath(trimmed); err == nil {
		canon = normalizeAnalysisPath(resolved)
	}

	svc := a.ensureAnalysisService()
	if svc.queue != nil {
		svc.queue.cancelMatching(func(entry *analysisEntry) bool {
			return entry.key.path == canon
		})
	}
	svc.emitStatus(true)
	return nil
}

func analysisQueueStateRank(state analysisState) int {
	switch state {
	case analysisStateRunning:
		return 0
	case analysisStateQueued:
		return 1
	case analysisStateFailed:
		return 2
	case analysisStateReady:
		return 3
	case analysisStateSkipped:
		return 4
	default:
		return 5
	}
}

// GetAnalysisQueueItems returns a deterministic snapshot of analysis queue
// items ordered running first, queued in queue order, then failed/ready.
func (a *App) GetAnalysisQueueItems() []AnalysisQueueItem {
	svc := a.ensureAnalysisService()
	if svc.queue == nil {
		return []AnalysisQueueItem{}
	}

	type rankedItem struct {
		item       AnalysisQueueItem
		rank       int
		recent     bool
		modifiedNs int64
		generation uint64
	}

	q := svc.queue
	q.mu.Lock()
	eta := q.estimateRunningETALocked(q.currentTime())
	ranked := make([]rankedItem, 0, len(q.entries))
	for _, entry := range q.entries {
		qi := AnalysisQueueItem{
			Path:     entry.item.Path,
			Revision: entry.item.Revision,
			State:    string(entry.state),
			Manual:   entry.item.Manual,
		}
		if entry.state == analysisStateRunning && q.running != nil && q.running.key == entry.key {
			qi.Stage = q.runningStage
			qi.Percent = clampEditPercent(q.runningPercent)
			qi.EtaSeconds = eta
		} else if entry.state == analysisStateReady {
			qi.Percent = 100
		}
		if entry.err != nil {
			qi.Error = entry.err.Error()
		}
		ranked = append(ranked, rankedItem{
			item:       qi,
			rank:       analysisQueueStateRank(entry.state),
			recent:     entry.item.Recent,
			modifiedNs: entry.item.ModifiedNs,
			generation: entry.generation,
		})
	}
	q.mu.Unlock()

	sort.Slice(ranked, func(i, j int) bool {
		a, b := ranked[i], ranked[j]
		if a.rank != b.rank {
			return a.rank < b.rank
		}
		if a.rank == 1 {
			if a.item.Manual != b.item.Manual {
				return a.item.Manual
			}
			if a.recent != b.recent {
				return a.recent
			}
			if a.modifiedNs != b.modifiedNs {
				return a.modifiedNs > b.modifiedNs
			}
			if a.generation != b.generation {
				return a.generation < b.generation
			}
		} else if a.generation != b.generation {
			return a.generation > b.generation
		}
		if a.item.Path != b.item.Path {
			return a.item.Path < b.item.Path
		}
		return a.item.Revision < b.item.Revision
	})

	out := make([]AnalysisQueueItem, len(ranked))
	for i, r := range ranked {
		out[i] = r.item
	}
	return out
}

// SetAnalysisSettings persists automatic background analysis preferences and
// updates the live queue state.
func (a *App) SetAnalysisSettings(s AnalysisSettings) error {
	svc := a.ensureAnalysisService()
	svc.cmdMu.Lock()
	defer svc.cmdMu.Unlock()

	if err := svc.setSettings(s); err != nil {
		return err
	}
	svc.emitStatus(true)
	return nil
}

func (s *analysisService) persistPaused(paused bool) error {
	next := s.getSettings()
	next.Paused = paused
	if dir := s.settingsDir(); dir != "" {
		if err := writeAnalysisSettings(dir, next); err != nil {
			return err
		}
	}
	s.mu.Lock()
	s.settings = next
	s.settingsErr = nil
	s.mu.Unlock()
	return nil
}

// ControlAnalysis executes one of the supported analysis queue actions:
// pause, resume, cancel, analyze-missing, retry-failed, or clear-cache.
func (a *App) ControlAnalysis(action string) error {
	svc := a.ensureAnalysisService()
	svc.cmdMu.Lock()
	defer svc.cmdMu.Unlock()

	switch strings.TrimSpace(action) {
	case "pause":
		if err := svc.persistPaused(true); err != nil {
			return err
		}
		svc.queue.pause()
		svc.emitStatus(true)
		return nil

	case "resume":
		if err := svc.persistPaused(false); err != nil {
			return err
		}
		svc.queue.resume()
		svc.signalFullWalk()
		svc.emitStatus(true)
		return nil

	case "cancel":
		if err := svc.persistPaused(true); err != nil {
			return err
		}
		svc.queue.pause()
		svc.queue.cancel()
		svc.emitStatus(true)
		return nil

	case "analyze-missing":
		if err := svc.enqueueMissingManual(context.Background()); err != nil {
			return err
		}
		svc.emitStatus(true)
		return nil

	case "retry-failed":
		svc.retryFailed()
		svc.emitStatus(true)
		return nil

	case "clear-cache":
		if err := svc.clearOwnedCache(); err != nil {
			return err
		}
		svc.emitStatus(true)
		return nil

	default:
		return fmt.Errorf("unsupported analysis action: %q", action)
	}
}

func (s *analysisService) enqueueMissingManual(ctx context.Context) error {
	roots, fSettings := s.snapshotRoots()
	if len(roots) == 0 {
		return nil
	}

	s.mu.Lock()
	if s.clearing {
		s.mu.Unlock()
		return errAnalysisCacheClearing
	}
	s.loadIndexLocked()
	s.mu.Unlock()

	seen := make(map[string]struct{})
	var candidates []analysisCandidate
	for _, root := range roots {
		if strings.TrimSpace(root) == "" || isEditInternal(root) {
			continue
		}
		canonRoot, err := canonicalizePath(root)
		if err != nil {
			continue
		}
		fsCfg := fSettings[root]
		_ = filepath.WalkDir(canonRoot, func(path string, d fs.DirEntry, err error) error {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if isEditInternal(path) {
					return filepath.SkipDir
				}
				if !fsCfg.Recursive && !strings.EqualFold(path, canonRoot) {
					return filepath.SkipDir
				}
				return nil
			}
			canonPath, info, maxDurSecs, ok := s.isEligiblePath(path, roots, fSettings)
			if !ok {
				return nil
			}
			key := analysisCanonKey(canonPath)
			if _, dup := seen[key]; dup {
				return nil
			}
			seen[key] = struct{}{}
			candidates = append(candidates, analysisCandidate{
				canonPath:  canonPath,
				revision:   editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano()),
				modTimeNs:  info.ModTime().UnixNano(),
				size:       info.Size(),
				maxDurSecs: maxDurSecs,
			})
			return nil
		})
	}

	sort.Slice(candidates, func(i, j int) bool {
		return candidates[i].modTimeNs > candidates[j].modTimeNs
	})

	manualAll := AnalysisSettings{Waveform: true, Pauses: true}
	for _, cand := range candidates {
		if err := ctx.Err(); err != nil {
			return err
		}
		s.mu.Lock()
		idxEntry, inIndex := s.index[cand.revision]
		s.mu.Unlock()

		var req analysisRequest
		if inIndex && idxEntry.DurationMs > 0 {
			if cand.maxDurSecs > 0 && idxEntry.DurationMs > int64(cand.maxDurSecs)*1000 {
				continue
			}
			req = s.missingRequestForSource(EditSource{
				Path:        cand.canonPath,
				Revision:    cand.revision,
				DurationMs:  idxEntry.DurationMs,
				Size:        cand.size,
				AudioTracks: idxEntry.AudioTracks,
			}, manualAll)
		} else {
			req = analysisRequest{Waveform: true, Pauses: true}
		}
		if !req.Waveform && !req.Pauses {
			continue
		}
		s.queue.enqueue(analysisItem{
			Path:       cand.canonPath,
			Revision:   cand.revision,
			ModifiedNs: cand.modTimeNs,
			Manual:     true,
			Request:    req,
		})
	}
	return nil
}

func (s *analysisService) retryFailed() {
	s.mu.Lock()
	s.failures = make(map[string]*analysisFailureState)
	s.mu.Unlock()

	if s.queue == nil {
		return
	}
	s.queue.mu.Lock()
	requeued := false
	for _, entry := range s.queue.entries {
		if entry.state == analysisStateFailed {
			entry.state = analysisStateQueued
			entry.err = nil
			entry.generation = s.queue.nextGenerationLocked()
			requeued = true
		}
	}
	if requeued && !s.queue.paused && !s.queue.clearing {
		s.queue.ensureWorkerLocked()
		s.queue.signalLocked()
	}
	s.queue.lastErr = ""
	s.queue.mu.Unlock()

	s.signalFullWalk()
}

func ensureNotLinkOrJunction(baseDir, target string) error {
	cleanBase := filepath.Clean(baseDir)
	cleanTarget := filepath.Clean(target)
	rel, err := filepath.Rel(cleanBase, cleanTarget)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		return fmt.Errorf("analysis cache target escapes cache root: %s", target)
	}
	info, err := os.Lstat(cleanTarget)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("refusing to remove symlinked analysis artifact: %s", cleanTarget)
	}
	evalTarget, err := filepath.EvalSymlinks(cleanTarget)
	if err != nil {
		return err
	}
	evalBase, err := filepath.EvalSymlinks(cleanBase)
	if err != nil {
		return err
	}
	expected := filepath.Join(evalBase, rel)
	if runtime.GOOS == "windows" {
		if !strings.EqualFold(filepath.Clean(evalTarget), filepath.Clean(expected)) {
			return fmt.Errorf("refusing to remove junction or redirected analysis artifact: %s", cleanTarget)
		}
	} else {
		if filepath.Clean(evalTarget) != filepath.Clean(expected) {
			return fmt.Errorf("refusing to remove redirected analysis artifact: %s", cleanTarget)
		}
	}
	return nil
}

func (s *analysisService) clearOwnedCache() error {
	if s.app == nil || strings.TrimSpace(s.app.cacheDir) == "" {
		return fmt.Errorf("analysis cache directory is not configured")
	}

	s.mu.Lock()
	s.clearing = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.clearing = false
		s.mu.Unlock()
	}()

	cacheDir := filepath.Clean(s.app.cacheDir)
	return s.queue.withIdleCache(func() error {
		ownedDirs := []string{
			filepath.Join(cacheDir, editWaveformDirName),
			filepath.Join(cacheDir, editPauseCacheDirName),
		}
		ownedFiles := []string{
			filepath.Join(cacheDir, analysisIndexFileName),
		}

		// Validate all owned targets before deleting anything.
		for _, target := range append(append([]string(nil), ownedDirs...), ownedFiles...) {
			if err := ensureNotLinkOrJunction(cacheDir, target); err != nil {
				return err
			}
		}

		var errs []error
		for _, dir := range ownedDirs {
			if err := os.RemoveAll(dir); err != nil && !errors.Is(err, os.ErrNotExist) {
				errs = append(errs, err)
			}
		}
		for _, file := range ownedFiles {
			if err := os.Remove(file); err != nil && !errors.Is(err, os.ErrNotExist) {
				errs = append(errs, err)
			}
		}
		if len(errs) > 0 {
			return errors.Join(errs...)
		}

		s.mu.Lock()
		s.index = make(map[string]analysisIndexEntry)
		s.indexLoaded = true
		s.failures = make(map[string]*analysisFailureState)
		s.mu.Unlock()

		s.queue.mu.Lock()
		s.queue.clearEntriesLocked()
		s.queue.mu.Unlock()
		return nil
	})
}
