package backend

import (
	"context"
	"errors"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
)

type analysisState string

const (
	analysisStateQueued  analysisState = "queued"
	analysisStateRunning analysisState = "running"
	analysisStateReady   analysisState = "ready"
	analysisStateFailed  analysisState = "failed"
	analysisStateSkipped analysisState = "skipped"
)

var errAnalysisQueueStopped = errors.New("analysis queue is stopped")

// analysisItem describes a background analysis request for a media revision.
type analysisItem struct {
	Path       string
	Revision   string
	ModifiedNs int64
	Recent     bool
	Request    analysisRequest
}

type analysisKey struct {
	path     string
	revision string
}

type analysisEntry struct {
	key        analysisKey
	item       analysisItem
	state      analysisState
	generation uint64
	err        error
	pendingReq analysisRequest
	hasPending bool
}

type analysisRunning struct {
	key       analysisKey
	gen       uint64
	cancel    context.CancelFunc
	done      chan struct{}
	preempted bool
}

type analysisFlightSubscriber struct {
	id       uint64
	report   func(int)
	mu       sync.Mutex
	canceled bool
}

type analysisFlight struct {
	key         string
	cancel      context.CancelFunc
	done        chan struct{}
	subscribers map[uint64]*analysisFlightSubscriber
	result      analysisProducts
	err         error
}

// analysisFlights coordinates concurrent editor subscribers sharing the same
// revision and product extraction. Zero-value safe.
type analysisFlights struct {
	mu           sync.Mutex
	nextID       uint64
	shuttingDown bool
	entries      map[string]*analysisFlight
	retiring     map[string]chan struct{}
}

func (f *analysisFlights) stop() {
	f.mu.Lock()
	f.shuttingDown = true
	var toCancel []context.CancelFunc
	var toWait []chan struct{}
	for _, entry := range f.entries {
		if entry.cancel != nil {
			toCancel = append(toCancel, entry.cancel)
		}
		if entry.done != nil {
			toWait = append(toWait, entry.done)
		}
	}
	for _, done := range f.retiring {
		if done != nil {
			toWait = append(toWait, done)
		}
	}
	f.mu.Unlock()

	for _, cancel := range toCancel {
		cancel()
	}
	for _, done := range toWait {
		<-done
	}
}

func normalizeAnalysisPath(path string) string {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return ""
	}
	cleaned := filepath.Clean(trimmed)
	if runtime.GOOS == "windows" {
		return strings.ToLower(cleaned)
	}
	return cleaned
}

func mergeAnalysisRequest(base, extra analysisRequest) (merged analysisRequest, added bool) {
	merged.Waveform = base.Waveform || extra.Waveform
	merged.Pauses = base.Pauses || extra.Pauses
	added = (merged.Waveform && !base.Waveform) || (merged.Pauses && !base.Pauses)
	return merged, added
}

type analysisQueue struct {
	mu         sync.Mutex
	wake       chan struct{}
	run        func(context.Context, analysisItem, func(int)) error
	paused     bool
	stopped    bool
	started    bool
	nextGen    uint64
	workerDone chan struct{}
	activePath map[string]string
	entries    map[analysisKey]*analysisEntry
	running    *analysisRunning
	fgCount    map[string]int
	flights    analysisFlights
}

func newAnalysisQueue(run func(context.Context, analysisItem, func(int)) error) *analysisQueue {
	return &analysisQueue{
		wake:       make(chan struct{}, 1),
		run:        run,
		activePath: make(map[string]string),
		entries:    make(map[analysisKey]*analysisEntry),
		fgCount:    make(map[string]int),
	}
}

func (q *analysisQueue) signalLocked() {
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

func (q *analysisQueue) nextGenerationLocked() uint64 {
	q.nextGen++
	return q.nextGen
}

func (q *analysisQueue) ensureWorkerLocked() {
	if q.started || q.stopped {
		return
	}
	q.started = true
	done := make(chan struct{})
	q.workerDone = done
	go q.worker(done)
}

func (q *analysisQueue) enqueue(item analysisItem) {
	canon := normalizeAnalysisPath(item.Path)
	rev := strings.TrimSpace(item.Revision)
	if canon == "" || rev == "" || (!item.Request.Waveform && !item.Request.Pauses) {
		return
	}

	var cancelSuperseded context.CancelFunc

	q.mu.Lock()
	if q.stopped {
		q.mu.Unlock()
		return
	}
	if q.activePath == nil {
		q.activePath = make(map[string]string)
	}
	if q.entries == nil {
		q.entries = make(map[analysisKey]*analysisEntry)
	}

	// Supersede any previous revision for the same canonical path.
	if prevRev, ok := q.activePath[canon]; ok && prevRev != rev {
		prevKey := analysisKey{path: canon, revision: prevRev}
		if prevEntry, exists := q.entries[prevKey]; exists {
			if prevEntry.state == analysisStateQueued || prevEntry.state == analysisStateRunning {
				prevEntry.state = analysisStateSkipped
				prevEntry.hasPending = false
				prevEntry.generation = q.nextGenerationLocked()
			}
		}
		if q.running != nil && q.running.key == prevKey {
			q.running.preempted = false
			cancelSuperseded = q.running.cancel
		}
	}
	q.activePath[canon] = rev

	shouldWake := true
	key := analysisKey{path: canon, revision: rev}
	if existing, ok := q.entries[key]; ok {
		switch existing.state {
		case analysisStateQueued:
			existing.item.Request, _ = mergeAnalysisRequest(existing.item.Request, item.Request)
			existing.item.Recent = existing.item.Recent || item.Recent
			if item.ModifiedNs > existing.item.ModifiedNs {
				existing.item.ModifiedNs = item.ModifiedNs
			}
			if item.Path != "" {
				existing.item.Path = item.Path
			}
		case analysisStateRunning:
			if _, missingFromRun := mergeAnalysisRequest(existing.item.Request, item.Request); missingFromRun {
				existing.pendingReq, _ = mergeAnalysisRequest(existing.pendingReq, item.Request)
				existing.hasPending = true
			}
			existing.item.Recent = existing.item.Recent || item.Recent
			if item.ModifiedNs > existing.item.ModifiedNs {
				existing.item.ModifiedNs = item.ModifiedNs
			}
		case analysisStateReady:
			merged, added := mergeAnalysisRequest(existing.item.Request, item.Request)
			if added {
				existing.item.Request = merged
				existing.item.Recent = existing.item.Recent || item.Recent
				if item.ModifiedNs > existing.item.ModifiedNs {
					existing.item.ModifiedNs = item.ModifiedNs
				}
				existing.state = analysisStateQueued
				existing.generation = q.nextGenerationLocked()
			}
		case analysisStateFailed:
			// Never loop on a permanent failure for the same path and revision.
			shouldWake = false
		case analysisStateSkipped:
			existing.item = item
			existing.item.Revision = rev
			existing.state = analysisStateQueued
			existing.err = nil
			existing.hasPending = false
			existing.pendingReq = analysisRequest{}
			existing.generation = q.nextGenerationLocked()
		}
	} else {
		item.Revision = rev
		q.entries[key] = &analysisEntry{
			key:        key,
			item:       item,
			state:      analysisStateQueued,
			generation: q.nextGenerationLocked(),
		}
	}

	if shouldWake {
		q.ensureWorkerLocked()
		q.signalLocked()
	}
	q.mu.Unlock()

	if cancelSuperseded != nil {
		cancelSuperseded()
	}
}

func (q *analysisQueue) pickNextLocked() *analysisEntry {
	var candidates []*analysisEntry
	for _, entry := range q.entries {
		if entry.state != analysisStateQueued {
			continue
		}
		if q.fgCount[entry.key.path] > 0 {
			continue
		}
		candidates = append(candidates, entry)
	}
	if len(candidates) == 0 {
		return nil
	}
	sort.Slice(candidates, func(i, j int) bool {
		a, b := candidates[i], candidates[j]
		if a.item.Recent != b.item.Recent {
			return a.item.Recent
		}
		if a.item.ModifiedNs != b.item.ModifiedNs {
			return a.item.ModifiedNs > b.item.ModifiedNs
		}
		return a.generation < b.generation
	})
	return candidates[0]
}

func (q *analysisQueue) worker(workerDone chan struct{}) {
	defer close(workerDone)

	for {
		q.mu.Lock()
		if q.stopped {
			q.mu.Unlock()
			return
		}
		if q.paused {
			q.mu.Unlock()
			<-q.wake
			continue
		}
		next := q.pickNextLocked()
		if next == nil {
			q.mu.Unlock()
			<-q.wake
			continue
		}

		gen := q.nextGenerationLocked()
		next.state = analysisStateRunning
		next.generation = gen
		next.err = nil
		next.hasPending = false
		next.pendingReq = analysisRequest{}

		runCtx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		running := &analysisRunning{
			key:    next.key,
			gen:    gen,
			cancel: cancel,
			done:   done,
		}
		q.running = running
		runFn := q.run
		item := next.item
		q.mu.Unlock()

		var err error
		if runFn != nil {
			err = runFn(runCtx, item, func(int) {})
		}
		wasCanceled := runCtx.Err() != nil
		cancel()

		q.mu.Lock()
		wasPreempted := running.preempted
		curEntry := q.entries[running.key]
		isCurrentGen := curEntry != nil && curEntry.generation == gen && !q.stopped
		if isCurrentGen {
			if wasPreempted {
				if curEntry.hasPending {
					curEntry.item.Request, _ = mergeAnalysisRequest(curEntry.item.Request, curEntry.pendingReq)
					curEntry.hasPending = false
					curEntry.pendingReq = analysisRequest{}
				}
				curEntry.state = analysisStateQueued
				curEntry.generation = q.nextGenerationLocked()
			} else if wasCanceled || errors.Is(err, context.Canceled) || errors.Is(err, errAnalysisDeferred) {
				curEntry.state = analysisStateSkipped
				curEntry.hasPending = false
				curEntry.pendingReq = analysisRequest{}
			} else if err != nil {
				curEntry.state = analysisStateFailed
				curEntry.err = err
				curEntry.hasPending = false
				curEntry.pendingReq = analysisRequest{}
			} else if curEntry.hasPending {
				curEntry.item.Request, _ = mergeAnalysisRequest(curEntry.item.Request, curEntry.pendingReq)
				curEntry.hasPending = false
				curEntry.pendingReq = analysisRequest{}
				curEntry.state = analysisStateQueued
				curEntry.generation = q.nextGenerationLocked()
			} else {
				curEntry.state = analysisStateReady
				curEntry.err = nil
			}
		}
		q.running = nil
		close(done)
		q.mu.Unlock()
	}
}

func (q *analysisQueue) pause() {
	q.mu.Lock()
	q.paused = true
	q.mu.Unlock()
}

func (q *analysisQueue) resume() {
	q.mu.Lock()
	q.paused = false
	q.signalLocked()
	q.mu.Unlock()
}

func (q *analysisQueue) cancel() {
	var cancelRunning context.CancelFunc

	q.mu.Lock()
	for key, entry := range q.entries {
		if entry.state == analysisStateQueued {
			entry.state = analysisStateSkipped
			entry.hasPending = false
			entry.pendingReq = analysisRequest{}
			entry.generation = q.nextGenerationLocked()
			delete(q.entries, key)
		}
	}
	if q.running != nil {
		q.running.preempted = false
		if entry, ok := q.entries[q.running.key]; ok {
			entry.state = analysisStateSkipped
			entry.hasPending = false
			entry.pendingReq = analysisRequest{}
			entry.generation = q.nextGenerationLocked()
		}
		cancelRunning = q.running.cancel
	}
	q.signalLocked()
	q.mu.Unlock()

	if cancelRunning != nil {
		cancelRunning()
	}
}

func (q *analysisQueue) stop() {
	var (
		cancelRunning context.CancelFunc
		workerDone    chan struct{}
	)

	q.mu.Lock()
	if !q.stopped {
		q.stopped = true
		for key, entry := range q.entries {
			if entry.state == analysisStateQueued {
				entry.state = analysisStateSkipped
				entry.generation = q.nextGenerationLocked()
				delete(q.entries, key)
			}
		}
		if q.running != nil {
			q.running.preempted = false
			if entry, ok := q.entries[q.running.key]; ok {
				entry.state = analysisStateSkipped
				entry.generation = q.nextGenerationLocked()
			}
			cancelRunning = q.running.cancel
		}
		q.signalLocked()
	}
	workerDone = q.workerDone
	q.mu.Unlock()

	if cancelRunning != nil {
		cancelRunning()
	}
	q.flights.stop()
	if workerDone != nil {
		<-workerDone
	}
}

func (q *analysisQueue) foreground(ctx context.Context, path string) (func(), error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	canon := normalizeAnalysisPath(path)
	if canon == "" {
		return func() {}, nil
	}

	var (
		cancelOverlap context.CancelFunc
		waitDone      chan struct{}
	)

	q.mu.Lock()
	if q.stopped {
		q.mu.Unlock()
		return nil, errAnalysisQueueStopped
	}
	if q.fgCount == nil {
		q.fgCount = make(map[string]int)
	}
	q.fgCount[canon]++

	if q.running != nil && q.running.key.path == canon {
		q.running.preempted = true
		cancelOverlap = q.running.cancel
		waitDone = q.running.done
	}
	q.mu.Unlock()

	if cancelOverlap != nil {
		cancelOverlap()
	}
	if waitDone != nil {
		select {
		case <-waitDone:
		case <-ctx.Done():
			q.releaseForeground(canon)
			return nil, ctx.Err()
		}
	}

	var once sync.Once
	release := func() {
		once.Do(func() {
			q.releaseForeground(canon)
		})
	}
	return release, nil
}

func (q *analysisQueue) releaseForeground(canon string) {
	q.mu.Lock()
	if count := q.fgCount[canon]; count <= 1 {
		delete(q.fgCount, canon)
	} else {
		q.fgCount[canon] = count - 1
	}
	q.signalLocked()
	q.mu.Unlock()
}

func (q *analysisQueue) stateOf(path, revision string) (analysisState, bool) {
	canon := normalizeAnalysisPath(path)
	key := analysisKey{path: canon, revision: strings.TrimSpace(revision)}
	q.mu.Lock()
	defer q.mu.Unlock()
	entry, ok := q.entries[key]
	if !ok {
		return "", false
	}
	return entry.state, true
}
