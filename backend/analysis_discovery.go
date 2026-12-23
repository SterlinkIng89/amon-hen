package backend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	analysisIndexFileName         = "analysis-index.json"
	analysisIndexVersion          = 1
	analysisDefaultStabilityWait  = 2 * time.Second
	analysisDefaultStabilityCount = 3
	analysisDefaultReconcileEvery = 60 * time.Second
	analysisDefaultQuietPeriod    = 15 * time.Second
	analysisDefaultBusyCheckEvery = 1 * time.Second
	analysisMaxTransientRetries   = 3
	analysisStatusThrottle        = 250 * time.Millisecond
)

var errAnalysisDeferred = errors.New("analysis deferred")

type analysisIndexEntry struct {
	Revision    string `json:"revision"`
	DurationMs  int64  `json:"durationMs"`
	AudioTracks int    `json:"audioTracks"`
	WaveformKey string `json:"waveformKey,omitempty"`
	PauseKey    string `json:"pauseKey,omitempty"`
	UpdatedAt   string `json:"updatedAt"`
}

type analysisIndexFile struct {
	Version int                           `json:"version"`
	Entries map[string]analysisIndexEntry `json:"entries"`
}

type analysisFailureState struct {
	revision  string
	attempts  int
	nextRetry time.Time
}

type analysisCandidate struct {
	canonPath  string
	revision   string
	modTimeNs  int64
	size       int64
	maxDurSecs int
	recent     bool
}

type analysisService struct {
	app   *App
	queue *analysisQueue

	mu                 sync.Mutex
	settings           AnalysisSettings
	settingsErr        error
	lastGlobalActivity time.Time
	lastPathActivity   map[string]time.Time
	recentPaths        map[string]struct{}
	playbackLeases     map[string]time.Time
	playbackUnsub      func()
	failures           map[string]*analysisFailureState
	index              map[string]analysisIndexEntry
	indexLoaded        bool
	indexSaveMu        sync.Mutex
	seq                uint64

	ctx     context.Context
	cancel  context.CancelFunc
	started bool
	stopped bool
	wg      sync.WaitGroup
	wakeCh  chan struct{}

	// Shared command lock so background discovery and foreground operations do not overlap setup.
	cmdMu sync.Mutex

	onStatusChange   func()
	onEvent          func(AnalysisStatus)
	lastStatusEmit   time.Time
	lastEmittedState string
	clearing         bool

	probeFn           func(ctx context.Context, path string) (durationMs int64, audioTracks int, err error)
	prepareFn         func(ctx context.Context, src EditSource, req analysisRequest, progress func(int)) error
	stabilityInterval time.Duration
	stabilitySamples  int
	reconcileInterval time.Duration
	quietPeriod       time.Duration
	busyCheckInterval time.Duration
	nowFn             func() time.Time
	retryBackoff      func(attempt int) time.Duration
}

func newAnalysisService(a *App) *analysisService {
	s := &analysisService{
		app:               a,
		lastPathActivity:  make(map[string]time.Time),
		recentPaths:       make(map[string]struct{}),
		failures:          make(map[string]*analysisFailureState),
		index:             make(map[string]analysisIndexEntry),
		wakeCh:            make(chan struct{}, 1),
		stabilityInterval: analysisDefaultStabilityWait,
		stabilitySamples:  analysisDefaultStabilityCount,
		reconcileInterval: analysisDefaultReconcileEvery,
		quietPeriod:       analysisDefaultQuietPeriod,
		busyCheckInterval: analysisDefaultBusyCheckEvery,
		nowFn:             time.Now,
		retryBackoff: func(attempt int) time.Duration {
			if attempt <= 1 {
				return 5 * time.Second
			}
			if attempt == 2 {
				return 15 * time.Second
			}
			return 45 * time.Second
		},
	}
	s.queue = newAnalysisQueue(s.runItem)
	s.queue.onChange = s.handleQueueChange
	return s
}

func (s *analysisService) now() time.Time {
	if s.nowFn != nil {
		return s.nowFn()
	}
	return time.Now()
}

func (s *analysisService) settingsDir() string {
	if s.app == nil {
		return ""
	}
	if strings.TrimSpace(s.app.configPath) != "" {
		return filepath.Dir(s.app.configPath)
	}
	return strings.TrimSpace(s.app.cacheDir)
}

func (s *analysisService) indexPath() string {
	if s.app == nil || strings.TrimSpace(s.app.cacheDir) == "" {
		return ""
	}
	return filepath.Join(s.app.cacheDir, analysisIndexFileName)
}

func (s *analysisService) loadIndexLocked() {
	if s.indexLoaded {
		return
	}
	s.indexLoaded = true
	if s.index == nil {
		s.index = make(map[string]analysisIndexEntry)
	}
	path := s.indexPath()
	if path == "" {
		return
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var parsed analysisIndexFile
	if err := json.Unmarshal(data, &parsed); err != nil {
		return
	}
	if parsed.Version != analysisIndexVersion || parsed.Entries == nil {
		return
	}
	s.index = parsed.Entries
}

func (s *analysisService) saveIndex(path string, payload []byte) {
	if path == "" || len(payload) == 0 {
		return
	}
	s.indexSaveMu.Lock()
	defer s.indexSaveMu.Unlock()
	_ = writeFileAtomic(path, payload, "analysis-index-*.tmp")
}

func (s *analysisService) notifyStatusLocked() {
	cb := s.onStatusChange
	if cb == nil {
		return
	}
	now := s.now()
	if !s.lastStatusEmit.IsZero() && now.Sub(s.lastStatusEmit) < analysisStatusThrottle {
		return
	}
	s.lastStatusEmit = now
	go cb()
}

func (s *analysisService) getSettings() AnalysisSettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.settings
}

func (s *analysisService) setSettings(next AnalysisSettings) error {
	dir := s.settingsDir()
	if dir != "" {
		if err := writeAnalysisSettings(dir, next); err != nil {
			return err
		}
	}
	s.mu.Lock()
	s.settings = next
	s.settingsErr = nil
	s.seq++
	s.notifyStatusLocked()
	s.mu.Unlock()

	if !next.enabled() {
		s.queue.cancelAutomatic()
	} else if !next.Paused {
		s.queue.resume()
		s.signalWake()
	} else {
		s.queue.pause()
	}
	return nil
}

func (s *analysisService) reloadSettings() (AnalysisSettings, error) {
	dir := s.settingsDir()
	loaded, err := readAnalysisSettings(dir)
	s.mu.Lock()
	if err != nil {
		s.settings = AnalysisSettings{}
		s.settingsErr = err
	} else {
		s.settings = loaded
		s.settingsErr = nil
	}
	effective := s.settings
	s.mu.Unlock()
	return effective, err
}

func (s *analysisService) signalWake() {
	select {
	case s.wakeCh <- struct{}{}:
	default:
	}
}

func (s *analysisService) snapshotRoots() ([]string, map[string]FolderConfig) {
	if s.app == nil {
		return nil, nil
	}
	s.app.configMu.RLock()
	roots := make([]string, len(s.app.config.Folders))
	copy(roots, s.app.config.Folders)
	s.app.configMu.RUnlock()

	fSettings := make(map[string]FolderConfig, len(roots))
	for _, root := range roots {
		fSettings[root] = s.app.GetFolderSettings(root)
	}
	return roots, fSettings
}

func (s *analysisService) isEligiblePath(path string, roots []string, fSettings map[string]FolderConfig) (string, os.FileInfo, int, bool) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return "", nil, 0, false
	}
	ext := strings.ToLower(filepath.Ext(trimmed))
	if !supportedVideoExts[ext] || isTempVideoFile(trimmed) || isTempEditFilename(filepath.Base(trimmed)) || isEditInternal(trimmed) {
		return "", nil, 0, false
	}

	canonPath, err := canonicalizePath(trimmed)
	if err != nil {
		return "", nil, 0, false
	}
	canonExt := strings.ToLower(filepath.Ext(canonPath))
	if !supportedVideoExts[canonExt] || isTempVideoFile(canonPath) || isTempEditFilename(filepath.Base(canonPath)) || isEditInternal(canonPath) {
		return "", nil, 0, false
	}
	info, err := os.Stat(canonPath)
	if err != nil || info.IsDir() {
		return "", nil, 0, false
	}

	matched := false
	bestLen := -1
	maxDur := 0
	for _, root := range roots {
		if strings.TrimSpace(root) == "" || isEditInternal(root) {
			continue
		}
		canonRoot, rootErr := canonicalizePath(root)
		if rootErr != nil {
			continue
		}
		if !isPathWithinRoot(canonRoot, canonPath, false) {
			continue
		}
		fsCfg := fSettings[root]
		if !fsCfg.Recursive && !strings.EqualFold(filepath.Dir(canonPath), canonRoot) {
			continue
		}
		if len(canonRoot) > bestLen {
			bestLen = len(canonRoot)
			maxDur = fsCfg.MaxDurationSecs
			matched = true
		}
	}
	if !matched {
		return "", nil, 0, false
	}
	if s.app != nil && s.app.editRecoveryError(canonPath) != nil {
		return "", nil, 0, false
	}
	return canonPath, info, maxDur, true
}

func (s *analysisService) checkFileStable(ctx context.Context, path string) (os.FileInfo, error) {
	samples := s.stabilitySamples
	if samples <= 0 {
		samples = analysisDefaultStabilityCount
	}
	interval := s.stabilityInterval
	if interval < 0 {
		interval = analysisDefaultStabilityWait
	}

	var prevSize int64
	var prevModNs int64
	var lastInfo os.FileInfo
	for i := 0; i < samples; i++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		info, err := os.Stat(path)
		if err != nil {
			return nil, err
		}
		if info.IsDir() {
			return nil, fmt.Errorf("path is a directory: %s", path)
		}
		size := info.Size()
		modNs := info.ModTime().UnixNano()
		if size <= 0 {
			return nil, errAnalysisDeferred
		}
		if i > 0 && (size != prevSize || modNs != prevModNs) {
			return nil, errAnalysisDeferred
		}
		prevSize = size
		prevModNs = modNs
		lastInfo = info
		if i < samples-1 && interval > 0 {
			timer := time.NewTimer(interval)
			select {
			case <-ctx.Done():
				timer.Stop()
				return nil, ctx.Err()
			case <-timer.C:
			}
		}
	}
	return lastInfo, nil
}

func (s *analysisService) probeSource(ctx context.Context, canonPath, revision string) (int64, int, error) {
	if s.probeFn != nil {
		return s.probeFn(ctx, canonPath)
	}
	if s.app == nil {
		return 0, 0, fmt.Errorf("app is required for probing")
	}
	return s.app.analysisProbes.lookup(ctx, revision, func() (int64, int, error) {
		return s.app.probeEditSourceWithLimit(canonPath)
	})
}

func (s *analysisService) hasValidWaveformCache(src EditSource) bool {
	if s.app == nil || s.app.cacheDir == "" {
		return false
	}
	bucketMs, bucketCount := computeWaveformBucketLayout(src.DurationMs)
	cachePath := editWaveformCachePath(s.app.cacheDir, src.Revision, bucketMs)
	_, ok := readEditWaveformCache(cachePath, src.Revision, bucketMs, bucketCount)
	return ok
}

func (s *analysisService) hasValidPauseCache(src EditSource) bool {
	if s.app == nil || s.app.cacheDir == "" {
		return false
	}
	_, ok := readPauseCache(s.app.cacheDir, src)
	return ok
}

func (s *analysisService) missingRequestForSource(src EditSource, settings AnalysisSettings) analysisRequest {
	var req analysisRequest
	if settings.Waveform && src.AudioTracks > 0 && !s.hasValidWaveformCache(src) {
		req.Waveform = true
	}
	if settings.Pauses && src.DurationMs >= editPauseMinDurationMs && !s.hasValidPauseCache(src) {
		req.Pauses = true
	}
	return req
}

func (s *analysisService) canAttemptLocked(canonKey, revision string, now time.Time) bool {
	st, ok := s.failures[canonKey]
	if !ok {
		return true
	}
	if st.revision != revision {
		delete(s.failures, canonKey)
		return true
	}
	if st.attempts >= analysisMaxTransientRetries {
		return false
	}
	return !now.Before(st.nextRetry)
}

func (s *analysisService) recordFailureLocked(canonKey, revision string, now time.Time) {
	st, ok := s.failures[canonKey]
	if !ok || st.revision != revision {
		st = &analysisFailureState{revision: revision}
		s.failures[canonKey] = st
	}
	st.attempts++
	backoff := 5 * time.Second
	if s.retryBackoff != nil {
		backoff = s.retryBackoff(st.attempts)
	}
	st.nextRetry = now.Add(backoff)
}

func (s *analysisService) clearFailureLocked(canonKey string) {
	delete(s.failures, canonKey)
}

func (s *analysisService) recordIndexEntry(src EditSource) {
	if src.Revision == "" || src.DurationMs <= 0 {
		return
	}
	entry := analysisIndexEntry{
		Revision:    src.Revision,
		DurationMs:  src.DurationMs,
		AudioTracks: src.AudioTracks,
		UpdatedAt:   s.now().UTC().Format(time.RFC3339Nano),
	}
	if s.app != nil && s.app.cacheDir != "" {
		if s.hasValidWaveformCache(src) {
			bucketMs, _ := computeWaveformBucketLayout(src.DurationMs)
			entry.WaveformKey = filepath.Base(editWaveformCachePath(s.app.cacheDir, src.Revision, bucketMs))
		}
		if s.hasValidPauseCache(src) {
			entry.PauseKey = filepath.Base(editPauseCachePath(s.app.cacheDir, src.Revision))
		}
	}

	s.mu.Lock()
	s.loadIndexLocked()
	s.index[src.Revision] = entry
	payload, marshalErr := json.Marshal(analysisIndexFile{
		Version: analysisIndexVersion,
		Entries: s.index,
	})
	path := s.indexPath()
	s.notifyStatusLocked()
	s.mu.Unlock()

	if marshalErr == nil {
		s.saveIndex(path, payload)
	}
}

func analysisCanonKey(path string) string {
	return normalizeAnalysisPath(path)
}

// reconcile scans configured library roots once without mutating metadata and queues
// eligible missing analysis work.
func (s *analysisService) reconcile(ctx context.Context, settings AnalysisSettings, recentPath string) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	s.mu.Lock()
	clearing := s.clearing
	s.mu.Unlock()
	if clearing {
		return errAnalysisDeferred
	}
	if !settings.enabled() {
		return nil
	}
	if s.busy() {
		return errAnalysisDeferred
	}

	roots, fSettings := s.snapshotRoots()
	if len(roots) == 0 {
		return nil
	}

	recentKey := ""
	if strings.TrimSpace(recentPath) != "" {
		if canon, err := canonicalizePath(recentPath); err == nil {
			recentKey = analysisCanonKey(canon)
		} else {
			recentKey = analysisCanonKey(normalizePath(recentPath))
		}
	}

	s.mu.Lock()
	s.loadIndexLocked()
	s.settings = settings
	pendingRecent := s.recentPaths
	s.recentPaths = make(map[string]struct{})
	s.mu.Unlock()

	seen := make(map[string]struct{})
	var candidates []analysisCandidate

	for _, root := range roots {
		if err := ctx.Err(); err != nil {
			return err
		}
		if strings.TrimSpace(root) == "" || isEditInternal(root) {
			continue
		}
		canonRoot, err := canonicalizePath(root)
		if err != nil {
			// Missing or unreadable root: defer without erasing cached data.
			continue
		}
		fsCfg := fSettings[root]

		walkErr := filepath.WalkDir(canonRoot, func(path string, d fs.DirEntry, err error) error {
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

			rev := editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano())
			_, wasObserved := pendingRecent[key]
			candidates = append(candidates, analysisCandidate{
				canonPath:  canonPath,
				revision:   rev,
				modTimeNs:  info.ModTime().UnixNano(),
				size:       info.Size(),
				maxDurSecs: maxDurSecs,
				recent:     wasObserved || (recentKey != "" && key == recentKey),
			})
			return nil
		})
		if walkErr != nil && errors.Is(walkErr, context.Canceled) {
			return walkErr
		}
	}

	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].recent != candidates[j].recent {
			return candidates[i].recent
		}
		return candidates[i].modTimeNs > candidates[j].modTimeNs
	})

	now := s.now()
	for _, cand := range candidates {
		if err := ctx.Err(); err != nil {
			return err
		}
		if s.busy() {
			return errAnalysisDeferred
		}

		canonKey := analysisCanonKey(cand.canonPath)
		s.mu.Lock()
		canTry := s.canAttemptLocked(canonKey, cand.revision, now)
		idxEntry, inIndex := s.index[cand.revision]
		s.mu.Unlock()
		if !canTry {
			continue
		}

		// Fast path: validated index entry + validated cache files avoid spawning ffprobe.
		if inIndex && idxEntry.DurationMs > 0 {
			if cand.maxDurSecs > 0 && idxEntry.DurationMs > int64(cand.maxDurSecs)*1000 {
				continue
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
				continue
			}
			s.queue.enqueue(analysisItem{
				Path:       cand.canonPath,
				Revision:   cand.revision,
				ModifiedNs: cand.modTimeNs,
				Recent:     cand.recent,
				Request:    req,
			})
			continue
		}

		// New or unindexed file: wait for stability when newly observed, or probe directly for backfill.
		if cand.recent {
			if _, err := s.checkFileStable(ctx, cand.canonPath); err != nil {
				if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
					return err
				}
				continue
			}
		}

		durMs, audioTracks, err := s.probeSource(ctx, cand.canonPath, cand.revision)
		if err != nil {
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return err
			}
			s.mu.Lock()
			s.recordFailureLocked(canonKey, cand.revision, s.now())
			s.mu.Unlock()
			continue
		}

		// Recheck revision after probe so unstable/replaced files never publish.
		postCanon, postInfo, _, ok := s.isEligiblePath(cand.canonPath, roots, fSettings)
		if !ok {
			continue
		}
		if editSourceRevision(postCanon, postInfo.Size(), postInfo.ModTime().UnixNano()) != cand.revision {
			continue
		}
		if cand.maxDurSecs > 0 && durMs > int64(cand.maxDurSecs)*1000 {
			continue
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
			continue
		}

		s.queue.enqueue(analysisItem{
			Path:       src.Path,
			Revision:   src.Revision,
			ModifiedNs: postInfo.ModTime().UnixNano(),
			Recent:     cand.recent,
			Request:    req,
		})
	}

	return nil
}

func (s *analysisService) runItem(ctx context.Context, item analysisItem, progress func(int)) error {
	if s.busy() {
		return errAnalysisDeferred
	}
	settings := s.getSettings()
	if settings.Paused || (!settings.enabled() && !item.Manual) {
		return errAnalysisDeferred
	}

	roots, fSettings := s.snapshotRoots()
	canonPath, info, maxDurSecs, ok := s.isEligiblePath(item.Path, roots, fSettings)
	if !ok {
		return nil
	}
	currentRev := editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano())
	if currentRev != item.Revision {
		return fmt.Errorf("edit source revision is stale")
	}

	// Refuse background work if an exclusive edit/delete lease or upload holds this path.
	if s.hasActiveLeaseOrUpload(canonPath) {
		return errAnalysisDeferred
	}

	durMs, audioTracks, err := s.probeSource(ctx, canonPath, item.Revision)
	if err != nil {
		if !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
			s.mu.Lock()
			s.recordFailureLocked(analysisCanonKey(canonPath), item.Revision, s.now())
			s.mu.Unlock()
		}
		return err
	}
	if maxDurSecs > 0 && durMs > int64(maxDurSecs)*1000 {
		return nil
	}

	// Recheck source after probe.
	postCanon, postInfo, _, ok := s.isEligiblePath(canonPath, roots, fSettings)
	if !ok {
		return nil
	}
	if editSourceRevision(postCanon, postInfo.Size(), postInfo.ModTime().UnixNano()) != item.Revision {
		return fmt.Errorf("edit source revision is stale")
	}

	src := EditSource{
		Path:        postCanon,
		Revision:    item.Revision,
		DurationMs:  durMs,
		Size:        postInfo.Size(),
		AudioTracks: audioTracks,
	}

	req := item.Request
	if src.AudioTracks <= 0 {
		req.Waveform = false
	}
	if src.DurationMs < editPauseMinDurationMs {
		req.Pauses = false
	}
	if !req.Waveform && !req.Pauses {
		s.recordIndexEntry(src)
		return nil
	}

	workCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	// Monitor foreground activity every second and cancel background work immediately if busy.
	checkEvery := s.busyCheckInterval
	if checkEvery <= 0 {
		checkEvery = analysisDefaultBusyCheckEvery
	}
	monitorDone := make(chan struct{})
	preempted := make(chan struct{}, 1)
	go func() {
		defer close(monitorDone)
		ticker := time.NewTicker(checkEvery)
		defer ticker.Stop()
		for {
			select {
			case <-workCtx.Done():
				return
			case <-ticker.C:
				curSettings := s.getSettings()
				if s.busy() || s.hasActiveLeaseOrUpload(postCanon) || curSettings.Paused || (!curSettings.enabled() && !item.Manual) {
					select {
					case preempted <- struct{}{}:
					default:
					}
					cancel()
					return
				}
			}
		}
	}()

	prepare := s.prepareFn
	if prepare == nil && s.app != nil {
		prepare = s.app.prepareAnalysis
	}
	var runErr error
	if prepare != nil {
		runErr = prepare(workCtx, src, req, progress)
	}
	cancel()
	<-monitorDone

	select {
	case <-preempted:
		return errAnalysisDeferred
	default:
	}

	if runErr != nil {
		if !errors.Is(runErr, context.Canceled) && !errors.Is(runErr, context.DeadlineExceeded) && !errors.Is(runErr, errAnalysisDeferred) {
			s.mu.Lock()
			s.recordFailureLocked(analysisCanonKey(postCanon), item.Revision, s.now())
			s.mu.Unlock()
		}
		return runErr
	}

	// Verify revision and absence of foreground writer ownership before recording index completion.
	finalCanon, finalInfo, _, ok := s.isEligiblePath(postCanon, roots, fSettings)
	if !ok {
		return nil
	}
	if editSourceRevision(finalCanon, finalInfo.Size(), finalInfo.ModTime().UnixNano()) != item.Revision {
		return fmt.Errorf("edit source revision is stale")
	}
	if s.hasActiveWriterLease(finalCanon) {
		return errAnalysisDeferred
	}

	s.mu.Lock()
	s.clearFailureLocked(analysisCanonKey(finalCanon))
	s.mu.Unlock()
	s.recordIndexEntry(src)
	return nil
}
