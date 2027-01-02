package backend

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const (
	editQueueStatusQueued    = "queued"
	editQueueStatusRunning   = "running"
	editQueueStatusDone      = "done"
	editQueueStatusError     = "error"
	editQueueStatusCancelled = "cancelled"
)

var (
	editQueueSaveFn = func(a *App, jobID string, req EditRequest) (EditResult, error) {
		return a.SaveVideoEdit(jobID, req)
	}
	editQueueNowFn = time.Now
)

// EditQueueItem represents a single video edit save operation tracked by the sequential queue.
type EditQueueItem struct {
	JobID       string      `json:"jobId"`
	Path        string      `json:"path"`
	FileName    string      `json:"fileName"`
	Revision    string      `json:"revision"`
	Mode        string      `json:"mode"`   // "fast" | "precise"
	Status      string      `json:"status"` // "queued" | "running" | "done" | "error" | "cancelled"
	Stage       string      `json:"stage"`
	Percent     int         `json:"percent"`
	EtaSeconds  *int        `json:"etaSeconds,omitempty"`
	Cancellable bool        `json:"cancellable"`
	Error       string      `json:"error,omitempty"`
	PreciseReq  bool        `json:"preciseRequired,omitempty"`
	Result      *EditResult `json:"result,omitempty"`
	EnqueuedAt  int64       `json:"enqueuedAt"`
	FinishedAt  int64       `json:"finishedAt,omitempty"`
	Request     EditRequest `json:"-"`
}

type editQueueEntry struct {
	item            EditQueueItem
	canonKey        string
	cancelRequested bool
	lastEmitAt      time.Time
	hasEmitted      bool
}

type editQueueState struct {
	mu            sync.Mutex
	items         []*editQueueEntry
	workerRunning bool
	shuttingDown  bool
	wg            sync.WaitGroup
}

func (a *App) ensureEditQueue() *editQueueState {
	a.editQueueMu.Lock()
	defer a.editQueueMu.Unlock()
	if a.editQueue == nil {
		a.editQueue = &editQueueState{}
	}
	return a.editQueue
}

func newEditQueueJobID() (string, error) {
	suffix, err := randomHexSuffix(8)
	if err != nil {
		return "", fmt.Errorf("failed to generate edit queue job id: %w", err)
	}
	return "edit-" + suffix, nil
}

func cloneEditRequest(req EditRequest) EditRequest {
	cloned := req
	if req.Removed != nil {
		cloned.Removed = make([]EditRange, len(req.Removed))
		copy(cloned.Removed, req.Removed)
	}
	return cloned
}

func cloneEditQueueItem(src EditQueueItem) EditQueueItem {
	dst := src
	dst.Request = cloneEditRequest(src.Request)
	if src.EtaSeconds != nil {
		eta := *src.EtaSeconds
		dst.EtaSeconds = &eta
	}
	if src.Result != nil {
		res := *src.Result
		dst.Result = &res
	}
	return dst
}

func snapshotEditQueueLocked(q *editQueueState) []EditQueueItem {
	out := make([]EditQueueItem, len(q.items))
	for i, entry := range q.items {
		out[i] = cloneEditQueueItem(entry.item)
	}
	return out
}

func (a *App) emitEditQueueChanged(snapshot []EditQueueItem) {
	if a.editQueueEmit != nil {
		a.editQueueEmit(snapshot)
		return
	}
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "editor:queue:changed", snapshot)
	}
}

func (a *App) isEditShuttingDown() bool {
	a.editJobsMu.Lock()
	defer a.editJobsMu.Unlock()
	return a.editShuttingDown
}

// EnqueueVideoEdit validates the edit request upfront, rejects duplicate active/queued
// entries for the same canonical path, and schedules sequential background execution.
func (a *App) EnqueueVideoEdit(req EditRequest) (EditQueueItem, error) {
	if a.isEditShuttingDown() {
		return EditQueueItem{}, errors.New("cannot enqueue video edit: app is shutting down")
	}

	src, err := editSaveInspectFn(a, req.Path)
	if err != nil {
		return EditQueueItem{}, err
	}
	if _, err := validateEditRequest(src, req); err != nil {
		return EditQueueItem{}, err
	}

	canonPath, canonKey, err := editGuardKey(src.Path)
	if err != nil {
		return EditQueueItem{}, err
	}
	jobID, err := newEditQueueJobID()
	if err != nil {
		return EditQueueItem{}, err
	}

	clonedReq := cloneEditRequest(req)
	clonedReq.Path = canonPath
	clonedReq.Revision = src.Revision

	item := EditQueueItem{
		JobID:       jobID,
		Path:        canonPath,
		FileName:    filepath.Base(canonPath),
		Revision:    src.Revision,
		Mode:        clonedReq.Mode,
		Status:      editQueueStatusQueued,
		Stage:       editQueueStatusQueued,
		Percent:     0,
		Cancellable: true,
		EnqueuedAt:  editQueueNowFn().UnixMilli(),
		Request:     clonedReq,
	}

	q := a.ensureEditQueue()
	q.mu.Lock()
	if q.shuttingDown {
		q.mu.Unlock()
		return EditQueueItem{}, errors.New("cannot enqueue video edit: app is shutting down")
	}
	for _, existing := range q.items {
		if existing.canonKey == canonKey && (existing.item.Status == editQueueStatusQueued || existing.item.Status == editQueueStatusRunning) {
			status := existing.item.Status
			q.mu.Unlock()
			return EditQueueItem{}, fmt.Errorf("video %s is already %s in the edit queue", filepath.Base(canonPath), status)
		}
	}

	q.items = append(q.items, &editQueueEntry{
		item:     item,
		canonKey: canonKey,
	})
	startWorker := false
	if !q.workerRunning {
		q.workerRunning = true
		q.wg.Add(1)
		startWorker = true
	}
	snapshot := snapshotEditQueueLocked(q)
	q.mu.Unlock()

	if startWorker {
		go a.runEditQueueWorker(q)
	}
	a.emitEditQueueChanged(snapshot)
	return cloneEditQueueItem(item), nil
}

// GetEditQueue returns a snapshot of all queued, running, and completed edit queue items.
func (a *App) GetEditQueue() []EditQueueItem {
	q := a.ensureEditQueue()
	q.mu.Lock()
	snapshot := snapshotEditQueueLocked(q)
	q.mu.Unlock()
	return snapshot
}

// CancelQueuedEdit cancels a queued item immediately or delegates to CancelEditJob for a
// running cancellable item. Cancellation is rejected once the job enters commit.
func (a *App) CancelQueuedEdit(jobID string) error {
	q := a.ensureEditQueue()
	q.mu.Lock()
	var target *editQueueEntry
	for _, entry := range q.items {
		if entry.item.JobID == jobID {
			target = entry
			break
		}
	}
	if target == nil {
		q.mu.Unlock()
		return fmt.Errorf("no edit queue item found for id: %s", jobID)
	}

	switch target.item.Status {
	case editQueueStatusQueued:
		target.item.Status = editQueueStatusCancelled
		target.item.Cancellable = false
		target.item.EtaSeconds = nil
		target.item.FinishedAt = editQueueNowFn().UnixMilli()
		target.cancelRequested = true
		snapshot := snapshotEditQueueLocked(q)
		q.mu.Unlock()
		a.emitEditQueueChanged(snapshot)
		return nil
	case editQueueStatusRunning:
		if !target.item.Cancellable {
			q.mu.Unlock()
			return fmt.Errorf("edit job %s is no longer cancellable", jobID)
		}
		target.cancelRequested = true
		q.mu.Unlock()
		if err := a.CancelEditJob(jobID); err != nil {
			q.mu.Lock()
			if target.item.Status == editQueueStatusRunning {
				target.cancelRequested = false
			}
			q.mu.Unlock()
			return err
		}
		return nil
	default:
		status := target.item.Status
		q.mu.Unlock()
		return fmt.Errorf("edit job %s cannot be cancelled in status %s", jobID, status)
	}
}

// RetryQueuedEdit clones a failed or cancelled item (optionally overriding mode) and re-enqueues it.
func (a *App) RetryQueuedEdit(jobID string, mode string) (EditQueueItem, error) {
	q := a.ensureEditQueue()
	q.mu.Lock()
	var found *EditQueueItem
	for _, entry := range q.items {
		if entry.item.JobID == jobID {
			copied := cloneEditQueueItem(entry.item)
			found = &copied
			break
		}
	}
	q.mu.Unlock()

	if found == nil {
		return EditQueueItem{}, fmt.Errorf("no edit queue item found for id: %s", jobID)
	}
	if found.Status != editQueueStatusError && found.Status != editQueueStatusCancelled {
		return EditQueueItem{}, fmt.Errorf("edit job %s cannot be retried in status %s", jobID, found.Status)
	}

	nextMode := found.Request.Mode
	if mode != "" {
		nextMode = mode
	} else if found.PreciseReq {
		nextMode = "precise"
	}
	if nextMode != "fast" && nextMode != "precise" {
		return EditQueueItem{}, fmt.Errorf("unsupported edit mode %q", nextMode)
	}

	req := cloneEditRequest(found.Request)
	req.Mode = nextMode
	return a.EnqueueVideoEdit(req)
}

// ClearCompletedEdits removes terminal (done, error, cancelled) items while keeping active ones.
func (a *App) ClearCompletedEdits() error {
	q := a.ensureEditQueue()
	q.mu.Lock()
	kept := make([]*editQueueEntry, 0, len(q.items))
	removed := false
	for _, entry := range q.items {
		if entry.item.Status == editQueueStatusQueued || entry.item.Status == editQueueStatusRunning {
			kept = append(kept, entry)
		} else {
			removed = true
		}
	}
	var snapshot []EditQueueItem
	if removed {
		q.items = kept
		snapshot = snapshotEditQueueLocked(q)
	}
	q.mu.Unlock()

	if removed {
		a.emitEditQueueChanged(snapshot)
	}
	return nil
}

func (a *App) onEditQueueProgress(p EditProgress) {
	a.editQueueMu.Lock()
	q := a.editQueue
	a.editQueueMu.Unlock()
	if q == nil {
		return
	}

	now := editQueueNowFn()
	var snapshot []EditQueueItem
	emit := false

	q.mu.Lock()
	for _, entry := range q.items {
		if entry.item.JobID != p.JobID || entry.item.Status != editQueueStatusRunning {
			continue
		}
		stageChanged := entry.item.Stage != p.Stage
		cancellableChanged := entry.item.Cancellable != p.Cancellable

		entry.item.Stage = p.Stage
		entry.item.Percent = p.Percent
		entry.item.Cancellable = p.Cancellable
		if p.EtaSeconds != nil {
			eta := *p.EtaSeconds
			entry.item.EtaSeconds = &eta
		} else {
			entry.item.EtaSeconds = nil
		}

		if !entry.hasEmitted || stageChanged || cancellableChanged || now.Sub(entry.lastEmitAt) >= editProgressThrottle {
			entry.hasEmitted = true
			entry.lastEmitAt = now
			snapshot = snapshotEditQueueLocked(q)
			emit = true
		}
		break
	}
	q.mu.Unlock()

	if emit {
		a.emitEditQueueChanged(snapshot)
	}
}

func (a *App) runEditQueueWorker(q *editQueueState) {
	defer q.wg.Done()

	for {
		q.mu.Lock()
		var next *editQueueEntry
		if !q.shuttingDown {
			for _, entry := range q.items {
				if entry.item.Status == editQueueStatusQueued {
					next = entry
					break
				}
			}
		}
		if next == nil {
			q.workerRunning = false
			q.mu.Unlock()
			return
		}

		next.item.Status = editQueueStatusRunning
		next.item.Stage = "render"
		next.item.Percent = 0
		next.item.EtaSeconds = nil
		next.item.Cancellable = true
		next.hasEmitted = true
		next.lastEmitAt = editQueueNowFn()
		jobID := next.item.JobID
		req := cloneEditRequest(next.item.Request)
		snapshot := snapshotEditQueueLocked(q)
		q.mu.Unlock()

		a.emitEditQueueChanged(snapshot)

		res, err := editQueueSaveFn(a, jobID, req)
		finishedAt := editQueueNowFn().UnixMilli()

		q.mu.Lock()
		next.item.Cancellable = false
		next.item.EtaSeconds = nil
		next.item.FinishedAt = finishedAt
		switch {
		case err == nil:
			resCopy := res
			next.item.Status = editQueueStatusDone
			next.item.Stage = "commit"
			next.item.Percent = 100
			next.item.Error = ""
			next.item.PreciseReq = false
			next.item.Result = &resCopy
		case errors.Is(err, context.Canceled) || next.cancelRequested:
			next.item.Status = editQueueStatusCancelled
			next.item.Error = err.Error()
		default:
			next.item.Status = editQueueStatusError
			next.item.Error = err.Error()
			next.item.PreciseReq = errors.Is(err, errPreciseRequired)
		}
		doneSnapshot := snapshotEditQueueLocked(q)
		q.mu.Unlock()

		a.emitEditQueueChanged(doneSnapshot)
	}
}

func (a *App) cancelQueuedEditsForShutdown() {
	a.editQueueMu.Lock()
	q := a.editQueue
	a.editQueueMu.Unlock()
	if q == nil {
		return
	}

	now := editQueueNowFn().UnixMilli()
	q.mu.Lock()
	q.shuttingDown = true
	changed := false
	for _, entry := range q.items {
		if entry.item.Status == editQueueStatusQueued {
			entry.item.Status = editQueueStatusCancelled
			entry.item.Cancellable = false
			entry.item.EtaSeconds = nil
			entry.item.FinishedAt = now
			entry.cancelRequested = true
			changed = true
		}
	}
	var snapshot []EditQueueItem
	if changed {
		snapshot = snapshotEditQueueLocked(q)
	}
	q.mu.Unlock()

	if changed {
		a.emitEditQueueChanged(snapshot)
	}
}

func (a *App) waitEditQueueShutdown() {
	a.editQueueMu.Lock()
	q := a.editQueue
	a.editQueueMu.Unlock()
	if q == nil {
		return
	}
	q.wg.Wait()
}
