package backend

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

const (
	analysisPlaybackEvent      = "analysis:playback"
	analysisPlaybackLeaseTTL   = 15 * time.Second
	analysisPlaybackMaxEntries = 32
	analysisPlaybackMaxIDLen   = 128
)

func isValidPlaybackID(id string) bool {
	if len(id) == 0 || len(id) > analysisPlaybackMaxIDLen {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
		if !isAlphaNum && c != '-' && c != '_' && c != '.' && c != ':' {
			return false
		}
	}
	return true
}

func hasWailsEvents(ctx context.Context) bool {
	return ctx != nil && ctx.Value("events") != nil
}

func (s *analysisService) pruneExpiredPlaybackLocked(now time.Time) {
	for id, exp := range s.playbackLeases {
		if !now.Before(exp) {
			delete(s.playbackLeases, id)
		}
	}
}

func (s *analysisService) playback(id string, active bool) {
	if !isValidPlaybackID(id) {
		return
	}
	now := s.now()

	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		return
	}
	s.pruneExpiredPlaybackLocked(now)
	if !active {
		delete(s.playbackLeases, id)
		becameIdle := len(s.playbackLeases) == 0
		q := s.queue
		s.mu.Unlock()
		if becameIdle && q != nil {
			q.wakeDeferred()
		}
		return
	}
	if s.playbackLeases == nil {
		s.playbackLeases = make(map[string]time.Time)
	}
	if _, exists := s.playbackLeases[id]; !exists && len(s.playbackLeases) >= analysisPlaybackMaxEntries {
		s.mu.Unlock()
		return
	}
	s.playbackLeases[id] = now.Add(analysisPlaybackLeaseTTL)
	s.mu.Unlock()
}

func (s *analysisService) handlePlaybackEvent(optionalData ...interface{}) {
	if len(optionalData) != 2 {
		return
	}
	id, okID := optionalData[0].(string)
	active, okActive := optionalData[1].(bool)
	if !okID || !okActive {
		return
	}
	s.playback(id, active)
}

func (s *analysisService) hasActiveLeaseOrUpload(canonPath string) bool {
	if s.app == nil {
		return false
	}
	_, key, err := editGuardKey(canonPath)
	if err != nil {
		return false
	}

	s.app.uploadsMu.Lock()
	uploadCount := len(s.app.uploads)
	s.app.uploadsMu.Unlock()
	if uploadCount > 0 {
		return true
	}

	s.app.editGuardMu.Lock()
	lease := s.app.editGuardLeases[key]
	active := lease != nil && (lease.writers > 0 || lease.readers > 0)
	s.app.editGuardMu.Unlock()
	return active
}

func (s *analysisService) hasActiveWriterLease(canonPath string) bool {
	if s.app == nil {
		return false
	}
	_, key, err := editGuardKey(canonPath)
	if err != nil {
		return false
	}

	s.app.editGuardMu.Lock()
	lease := s.app.editGuardLeases[key]
	active := lease != nil && lease.writers > 0
	s.app.editGuardMu.Unlock()
	return active
}

// busy reports whether any foreground activity (uploads, editor jobs, leases,
// or recent eligible writes within the quiet period) should preempt automatic analysis.
// Snapshots each subsystem under its own short lock without holding locks across waits.
func (s *analysisService) busy() bool {
	if s.app != nil {
		s.app.uploadsMu.Lock()
		hasUploads := len(s.app.uploads) > 0
		s.app.uploadsMu.Unlock()
		if hasUploads {
			return true
		}

		s.app.editJobsMu.Lock()
		hasJobs := len(s.app.editJobs) > 0
		s.app.editJobsMu.Unlock()
		if hasJobs {
			return true
		}

		s.app.editGuardMu.Lock()
		hasLeases := len(s.app.editGuardLeases) > 0
		s.app.editGuardMu.Unlock()
		if hasLeases {
			return true
		}
	}

	quiet := s.quietPeriod
	if quiet <= 0 {
		quiet = analysisDefaultQuietPeriod
	}
	now := s.now()

	s.mu.Lock()
	last := s.lastGlobalActivity
	s.pruneExpiredPlaybackLocked(now)
	hasPlayback := len(s.playbackLeases) > 0
	s.mu.Unlock()
	if hasPlayback {
		return true
	}
	if !last.IsZero() && now.Sub(last) < quiet {
		return true
	}

	return false
}

// observe records an eligible create, rename, or write signal immediately (before debounce),
// resets failure state when the revision changes, and wakes the service loop.
func (s *analysisService) observe(path string) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return
	}
	ext := strings.ToLower(filepath.Ext(trimmed))
	if !supportedVideoExts[ext] {
		return
	}
	if isTempVideoFile(trimmed) || isTempEditFilename(filepath.Base(trimmed)) || isEditInternal(trimmed) {
		return
	}

	key := analysisCanonKey(normalizePath(trimmed))
	obsPath := normalizePath(trimmed)
	var curRev string
	if canon, err := canonicalizePath(trimmed); err == nil {
		key = analysisCanonKey(canon)
		obsPath = canon
		if info, statErr := os.Stat(canon); statErr == nil && !info.IsDir() {
			curRev = editSourceRevision(canon, info.Size(), info.ModTime().UnixNano())
		}
	}
	now := s.now()

	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		return
	}
	s.lastGlobalActivity = now
	s.retainPendingLocked(key, obsPath)
	// Reset failure state if the file revision changed since last failure.
	if st, ok := s.failures[key]; ok && curRev != "" && curRev != st.revision {
		delete(s.failures, key)
	}
	s.mu.Unlock()

	s.signalWake()
}

func (s *analysisService) start() {
	s.mu.Lock()
	if s.started || s.stopped {
		s.mu.Unlock()
		return
	}
	s.started = true
	ctx, cancel := context.WithCancel(context.Background())
	s.ctx = ctx
	s.cancel = cancel
	app := s.app
	s.wg.Add(1)
	s.mu.Unlock()

	if app != nil && hasWailsEvents(app.ctx) {
		unsub := wailsRuntime.EventsOn(app.ctx, analysisPlaybackEvent, s.handlePlaybackEvent)
		s.mu.Lock()
		if s.stopped {
			s.mu.Unlock()
			if unsub != nil {
				unsub()
			}
		} else {
			s.playbackUnsub = unsub
			s.mu.Unlock()
		}
	}

	go s.loop(ctx)
}

func (s *analysisService) runReconcileStep(ctx context.Context, settings AnalysisSettings, forceFull bool) bool {
	if !settings.enabled() {
		return false
	}
	var err error
	if forceFull || s.fullWalkNeeded() {
		err = s.reconcile(ctx, settings, "")
	} else if s.hasPendingPaths() {
		err = s.reconcilePaths(ctx, settings)
	}
	return errors.Is(err, errAnalysisDeferred)
}

func (s *analysisService) loop(ctx context.Context) {
	defer s.wg.Done()

	_, _ = s.reloadSettings()

	interval := s.reconcileInterval
	if interval <= 0 {
		interval = analysisDefaultReconcileEvery
	}
	deferCheck := s.busyCheckInterval
	if deferCheck <= 0 {
		deferCheck = analysisDefaultBusyCheckEvery
	}
	timer := time.NewTimer(0)
	defer timer.Stop()
	scheduledWalkDue := true

	for {
		select {
		case <-ctx.Done():
			return
		case <-s.wakeCh:
			settings := s.getSettings()
			if !settings.enabled() {
				continue
			}
			if s.runReconcileStep(ctx, settings, false) {
				scheduledWalkDue = false
				resetTimer(timer, deferCheck)
			} else {
				scheduledWalkDue = true
				resetTimer(timer, interval)
			}
		case <-timer.C:
			settings := s.getSettings()
			next := interval
			nextScheduled := true
			if s.runReconcileStep(ctx, settings, scheduledWalkDue) {
				next = deferCheck
				nextScheduled = false
			}
			if !s.busy() && s.queue != nil {
				s.queue.wakeDeferred()
			}
			scheduledWalkDue = nextScheduled
			resetTimer(timer, next)
		}
	}
}

func resetTimer(t *time.Timer, d time.Duration) {
	if !t.Stop() {
		select {
		case <-t.C:
		default:
		}
	}
	t.Reset(d)
}

// stop cancels all background work, stops timers, drains the queue, and waits for exit.
// Safe to call multiple times.
func (s *analysisService) stop() {
	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		return
	}
	s.stopped = true
	cancel := s.cancel
	unsub := s.playbackUnsub
	s.playbackUnsub = nil
	s.playbackLeases = nil
	s.mu.Unlock()

	if unsub != nil {
		unsub()
	}
	if cancel != nil {
		cancel()
	}
	if s.queue != nil {
		s.queue.stop()
	}
	s.wg.Wait()
}
