package backend

import (
	"context"
	"errors"
	"sort"
	"time"
)

func (s *analysisService) signalFullWalk() {
	s.mu.Lock()
	s.fullWalkPending = true
	s.mu.Unlock()
	s.signalWake()
}

func (s *analysisService) hasPendingPaths() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.pendingPaths) > 0
}

func (s *analysisService) fullWalkNeeded() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.fullWalkPending || s.pendingOverflow
}

func (s *analysisService) pendingLimitLocked() int {
	if s.maxPendingPaths > 0 {
		return s.maxPendingPaths
	}
	return analysisDefaultMaxPendingPaths
}

func (s *analysisService) retainPendingLocked(key, path string) {
	if key == "" || path == "" {
		return
	}
	if s.pendingPaths == nil {
		s.pendingPaths = make(map[string]string)
	}
	if _, exists := s.pendingPaths[key]; exists {
		s.pendingPaths[key] = path
		return
	}
	if len(s.pendingPaths) >= s.pendingLimitLocked() {
		s.pendingOverflow = true
		return
	}
	s.pendingPaths[key] = path
}

func (s *analysisService) retainPendingPaths(paths map[string]string, markFullWalk bool) {
	s.mu.Lock()
	if markFullWalk {
		s.fullWalkPending = true
	}
	for k, p := range paths {
		s.retainPendingLocked(k, p)
	}
	s.mu.Unlock()
}

func (s *analysisService) retainCandidates(candidates []analysisCandidate, onlyRecent, markFullWalk bool) {
	s.mu.Lock()
	if markFullWalk {
		s.fullWalkPending = true
	}
	for _, rem := range candidates {
		if !onlyRecent || rem.recent {
			s.retainPendingLocked(analysisCanonKey(rem.canonPath), rem.canonPath)
		}
	}
	s.mu.Unlock()
}

func (s *analysisService) processCandidates(
	ctx context.Context,
	settings AnalysisSettings,
	roots []string,
	fSettings map[string]FolderConfig,
	candidates []analysisCandidate,
	isFullWalk bool,
) error {
	now := s.now()
	anyDeferred := false
	for i, cand := range candidates {
		if err := ctx.Err(); err != nil {
			s.retainCandidates(candidates[i:], isFullWalk, isFullWalk)
			return err
		}
		if s.busy() {
			s.retainCandidates(candidates[i:], isFullWalk, isFullWalk)
			return errAnalysisDeferred
		}

		deferPath, err := s.processCandidate(ctx, settings, roots, fSettings, cand, now)
		if deferPath {
			s.mu.Lock()
			s.retainPendingLocked(analysisCanonKey(cand.canonPath), cand.canonPath)
			s.mu.Unlock()
			anyDeferred = true
		}
		if err != nil {
			s.retainCandidates(candidates[i+1:], isFullWalk, isFullWalk)
			return err
		}
	}
	if anyDeferred {
		return errAnalysisDeferred
	}
	return nil
}

// processCandidate evaluates one eligible file revision, using the validated index fast path
// when possible, verifying stability for recently observed files, and rechecking revision after probing.
// Returns deferPath=true when the path should be retained for a follow-up reconcile pass.
func (s *analysisService) processCandidate(
	ctx context.Context,
	settings AnalysisSettings,
	roots []string,
	fSettings map[string]FolderConfig,
	cand analysisCandidate,
	now time.Time,
) (bool, error) {
	canonKey := analysisCanonKey(cand.canonPath)
	s.mu.Lock()
	canTry := s.canAttemptLocked(canonKey, cand.revision, now)
	idxEntry, inIndex := s.index[cand.revision]
	s.mu.Unlock()
	if !canTry {
		return false, nil
	}

	// Fast path: validated index entry + validated cache files avoid spawning ffprobe.
	if inIndex && idxEntry.DurationMs > 0 {
		if cand.maxDurSecs > 0 && idxEntry.DurationMs > int64(cand.maxDurSecs)*1000 {
			return false, nil
		}
		cachedSrc := EditSource{
			Path:        cand.canonPath,
			Revision:    cand.revision,
			DurationMs:  idxEntry.DurationMs,
			Size:        cand.size,
			AudioTracks: idxEntry.AudioTracks,
		}
		req := s.missingRequestForSource(cachedSrc, settings)
		if !req.Waveform && !req.Pauses {
			return false, nil
		}
		s.queue.enqueue(analysisItem{
			Path:       cand.canonPath,
			Revision:   cand.revision,
			ModifiedNs: cand.modTimeNs,
			Recent:     cand.recent,
			Request:    req,
		})
		return false, nil
	}

	// New or unindexed file: wait for stability when newly observed, or probe directly for backfill.
	if cand.recent {
		if _, err := s.checkFileStable(ctx, cand.canonPath); err != nil {
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return true, err
			}
			if errors.Is(err, errAnalysisDeferred) {
				return true, nil
			}
			return false, nil
		}
	}

	durMs, audioTracks, err := s.probeSource(ctx, cand.canonPath, cand.revision)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return true, err
		}
		s.mu.Lock()
		s.recordFailureLocked(canonKey, cand.revision, s.now())
		s.mu.Unlock()
		return false, nil
	}

	// Recheck revision after probe so unstable/replaced files never publish.
	postCanon, postInfo, _, ok := s.isEligiblePath(cand.canonPath, roots, fSettings)
	if !ok {
		return false, nil
	}
	if editSourceRevision(postCanon, postInfo.Size(), postInfo.ModTime().UnixNano()) != cand.revision {
		return true, nil
	}
	if cand.maxDurSecs > 0 && durMs > int64(cand.maxDurSecs)*1000 {
		return false, nil
	}

	src := EditSource{
		Path:        postCanon,
		Revision:    cand.revision,
		DurationMs:  durMs,
		Size:        postInfo.Size(),
		AudioTracks: audioTracks,
	}
	req := s.missingRequestForSource(src, settings)
	if !req.Waveform && !req.Pauses {
		s.recordIndexEntry(src)
		return false, nil
	}

	s.queue.enqueue(analysisItem{
		Path:       src.Path,
		Revision:   src.Revision,
		ModifiedNs: postInfo.ModTime().UnixNano(),
		Recent:     cand.recent,
		Request:    req,
	})
	return false, nil
}

// reconcilePaths processes only recently observed canonical paths without walking library roots.
// Deferred or interrupted paths are retained in pendingPaths for the next idle pass.
func (s *analysisService) reconcilePaths(ctx context.Context, settings AnalysisSettings) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	s.mu.Lock()
	clearing := s.clearing
	s.mu.Unlock()
	if clearing || settings.Paused {
		return errAnalysisDeferred
	}
	if !settings.enabled() {
		return nil
	}
	if s.busy() {
		return errAnalysisDeferred
	}

	s.mu.Lock()
	s.loadIndexLocked()
	s.settings = settings
	if len(s.pendingPaths) == 0 {
		s.mu.Unlock()
		return nil
	}
	pending := s.pendingPaths
	s.pendingPaths = make(map[string]string)
	s.mu.Unlock()

	roots, fSettings := s.snapshotRoots()
	if len(roots) == 0 {
		return nil
	}

	s.pathReconcileCount.Add(1)

	seen := make(map[string]struct{}, len(pending))
	candidates := make([]analysisCandidate, 0, len(pending))
	for _, path := range pending {
		canonPath, info, maxDurSecs, ok := s.isEligiblePath(path, roots, fSettings)
		if !ok {
			continue
		}
		key := analysisCanonKey(canonPath)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		candidates = append(candidates, analysisCandidate{
			canonPath:  canonPath,
			revision:   editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano()),
			modTimeNs:  info.ModTime().UnixNano(),
			size:       info.Size(),
			maxDurSecs: maxDurSecs,
			recent:     true,
		})
	}

	sort.Slice(candidates, func(i, j int) bool {
		return candidates[i].modTimeNs > candidates[j].modTimeNs
	})

	return s.processCandidates(ctx, settings, roots, fSettings, candidates, false)
}
