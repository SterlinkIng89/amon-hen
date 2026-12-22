package backend

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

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
	s.mu.Unlock()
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
	var curRev string
	if canon, err := canonicalizePath(trimmed); err == nil {
		key = analysisCanonKey(canon)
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
	if s.lastPathActivity == nil {
		s.lastPathActivity = make(map[string]time.Time)
	}
	if s.recentPaths == nil {
		s.recentPaths = make(map[string]struct{})
	}
	s.lastGlobalActivity = now
	s.lastPathActivity[key] = now
	s.recentPaths[key] = struct{}{}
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
	s.wg.Add(1)
	s.mu.Unlock()

	go s.loop(ctx)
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

	for {
		select {
		case <-ctx.Done():
			return
		case <-s.wakeCh:
			settings := s.getSettings()
			if !settings.enabled() {
				continue
			}
			err := s.reconcile(ctx, settings, "")
			if errors.Is(err, errAnalysisDeferred) {
				resetTimer(timer, deferCheck)
			} else {
				resetTimer(timer, interval)
			}
		case <-timer.C:
			settings := s.getSettings()
			next := interval
			if settings.enabled() {
				if err := s.reconcile(ctx, settings, ""); errors.Is(err, errAnalysisDeferred) {
					next = deferCheck
				}
			}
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
	s.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	if s.queue != nil {
		s.queue.stop()
	}
	s.wg.Wait()
}
