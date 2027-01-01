package backend

import (
	"context"
	"fmt"
	"math"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const (
	editProgressThrottle = 200 * time.Millisecond // max 5 events per second
	editETAWarmupPercent = 2
	editETAWarmupElapsed = 2 * time.Second
	editETAAlpha         = 0.25
)

// EditProgress describes a throttled progress update for an active editor job.
type EditProgress struct {
	JobID       string `json:"jobId"`
	Path        string `json:"path"`
	Revision    string `json:"revision"`
	Stage       string `json:"stage"`
	Percent     int    `json:"percent"`
	Cancellable bool   `json:"cancellable"`
	EtaSeconds  *int   `json:"etaSeconds,omitempty"`
}

type editJobContextKey struct{}

type editJobEntry struct {
	app             *App
	id              string
	path            string
	revision        string
	stage           string
	percent         int
	cancel          context.CancelFunc
	cancellable     bool
	cancelRequested bool
	lastStage       string
	lastEmitAt      time.Time
	hasEmitted      bool
	stageStartedAt  time.Time
	smoothedRate    float64
	hasRate         bool
	now             func() time.Time
}

func (e *editJobEntry) currentTime() time.Time {
	if e.now != nil {
		return e.now()
	}
	return time.Now()
}

func isValidEditStage(stage string) bool {
	switch stage {
	case "waveform", "detect", "render", "transfer", "verify", "backup", "commit", "restore":
		return true
	default:
		return false
	}
}

func isLinearEditStage(stage string) bool {
	switch stage {
	case "waveform", "detect", "render", "transfer":
		return true
	default:
		return false
	}
}

func estimateEditETASeconds(entry *editJobEntry, stage string, percent int, now time.Time) *int {
	if !isLinearEditStage(stage) {
		return nil
	}
	if percent >= 100 {
		zero := 0
		return &zero
	}
	elapsed := now.Sub(entry.stageStartedAt)
	if percent < editETAWarmupPercent || elapsed < editETAWarmupElapsed {
		return nil
	}
	instantRate := float64(percent) / elapsed.Seconds()
	if !entry.hasRate {
		entry.smoothedRate = instantRate
		entry.hasRate = true
	} else {
		entry.smoothedRate = editETAAlpha*instantRate + (1-editETAAlpha)*entry.smoothedRate
	}
	remaining := int(math.Round(float64(100-percent) / entry.smoothedRate))
	if remaining < 0 {
		remaining = 0
	}
	return &remaining
}

func clampEditPercent(percent int) int {
	if percent < 0 {
		return 0
	}
	if percent > 100 {
		return 100
	}
	return percent
}

func (a *App) emitEditProgress(p EditProgress) {
	a.onEditQueueProgress(p)
	if a.editProgressEmit != nil {
		a.editProgressEmit(p)
		return
	}
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "editor:progress", p)
	}
}

func (a *App) snapshotEditProgressLocked(entry *editJobEntry, stage string, percent int, force bool) (EditProgress, bool) {
	now := entry.currentTime()
	stageChanged := !entry.hasEmitted || entry.lastStage != stage
	if !force && !stageChanged && now.Sub(entry.lastEmitAt) < editProgressThrottle {
		return EditProgress{}, false
	}
	if stageChanged {
		entry.stageStartedAt = now
		entry.smoothedRate = 0
		entry.hasRate = false
	}

	entry.stage = stage
	entry.percent = percent
	entry.lastStage = stage
	entry.lastEmitAt = now
	entry.hasEmitted = true

	return EditProgress{
		JobID:       entry.id,
		Path:        entry.path,
		Revision:    entry.revision,
		Stage:       stage,
		Percent:     percent,
		Cancellable: entry.cancellable,
		EtaSeconds:  estimateEditETASeconds(entry, stage, percent, now),
	}, true
}

// runEditJob runs an editor background operation under a synchronized per-App registry.
// It enforces unique active job IDs, throttled editor:progress events, panic cleanup,
// and cancellation without a hard-coded short timeout.
func (a *App) runEditJob(jobID string, src EditSource, stage string, work func(context.Context, func(int)) error) (retErr error) {
	if jobID == "" {
		return fmt.Errorf("edit job id is required")
	}
	if !isValidEditStage(stage) {
		return fmt.Errorf("unsupported edit job stage: %s", stage)
	}
	if work == nil {
		return fmt.Errorf("edit job work function is required")
	}

	baseCtx := context.Background()
	ctx, cancel := context.WithCancel(baseCtx)
	entry := &editJobEntry{
		app:         a,
		id:          jobID,
		path:        src.Path,
		revision:    src.Revision,
		stage:       stage,
		cancel:      cancel,
		cancellable: stage != "commit",
	}
	jobCtx := context.WithValue(ctx, editJobContextKey{}, entry)

	a.editJobsMu.Lock()
	if a.editShuttingDown {
		a.editJobsMu.Unlock()
		cancel()
		return fmt.Errorf("cannot start edit job %s: app is shutting down", jobID)
	}
	if a.editJobs == nil {
		a.editJobs = make(map[string]*editJobEntry)
	}
	if _, active := a.editJobs[jobID]; active {
		a.editJobsMu.Unlock()
		cancel()
		return fmt.Errorf("edit job already active for id: %s", jobID)
	}
	a.editJobs[jobID] = entry
	a.editJobsWG.Add(1)
	initEvent, emitInit := a.snapshotEditProgressLocked(entry, stage, 0, true)
	a.editJobsMu.Unlock()

	if emitInit {
		a.emitEditProgress(initEvent)
	}

	defer func() {
		if r := recover(); r != nil {
			retErr = fmt.Errorf("edit job %s panicked: %v", jobID, r)
		}
		a.editJobsMu.Lock()
		if a.editJobs[jobID] == entry {
			delete(a.editJobs, jobID)
		}
		a.editJobsMu.Unlock()
		cancel()
		a.editJobsWG.Done()
	}()

	report := func(percent int) {
		clamped := clampEditPercent(percent)
		a.editJobsMu.Lock()
		curStage := entry.stage
		if curStage == "commit" && clamped >= 100 {
			clamped = 99
		}
		ev, shouldEmit := a.snapshotEditProgressLocked(entry, curStage, clamped, false)
		a.editJobsMu.Unlock()
		if shouldEmit {
			a.emitEditProgress(ev)
		}
	}

	err := work(jobCtx, report)
	if err != nil {
		return err
	}

	a.editJobsMu.Lock()
	var doneEvent EditProgress
	emitDone := false
	if !entry.cancellable && entry.stage == "commit" {
		doneEvent, emitDone = a.snapshotEditProgressLocked(entry, "commit", 100, true)
	}
	a.editJobsMu.Unlock()

	if emitDone {
		a.emitEditProgress(doneEvent)
	}
	return nil
}

// beginEditCommit atomically rejects pending cancellation or marks the active job
// as non-cancellable before entering the protected commit section.
func beginEditCommit(ctx context.Context) error {
	if ctx == nil {
		return fmt.Errorf("edit commit barrier requires a non-nil context")
	}
	entry, ok := ctx.Value(editJobContextKey{}).(*editJobEntry)
	if !ok || entry == nil || entry.app == nil {
		if err := ctx.Err(); err != nil {
			return err
		}
		return fmt.Errorf("edit commit barrier requires an active edit job context")
	}

	a := entry.app
	a.editJobsMu.Lock()
	if entry.cancelRequested || ctx.Err() != nil {
		a.editJobsMu.Unlock()
		if err := ctx.Err(); err != nil {
			return err
		}
		return context.Canceled
	}
	if !entry.cancellable {
		a.editJobsMu.Unlock()
		return nil
	}
	entry.cancellable = false
	ev, emit := a.snapshotEditProgressLocked(entry, "commit", clampEditPercent(entry.percent), true)
	a.editJobsMu.Unlock()

	if emit {
		a.emitEditProgress(ev)
	}
	return nil
}

// CancelEditJob requests cancellation for an active, cancellable editor job.
func (a *App) CancelEditJob(jobID string) error {
	a.editJobsMu.Lock()
	entry, ok := a.editJobs[jobID]
	if !ok {
		a.editJobsMu.Unlock()
		return fmt.Errorf("no active edit job found for id: %s", jobID)
	}
	if !entry.cancellable {
		a.editJobsMu.Unlock()
		return fmt.Errorf("edit job %s is no longer cancellable", jobID)
	}
	entry.cancelRequested = true
	cancel := entry.cancel
	a.editJobsMu.Unlock()

	cancel()
	return nil
}

// stopEditJobs rejects new editor jobs, cancels all cancellable jobs, and waits
// for both cancelled work and protected commit sections to finish.
func (a *App) stopEditJobs() {
	a.editJobsMu.Lock()
	a.editShuttingDown = true
	var toCancel []context.CancelFunc
	for _, entry := range a.editJobs {
		if entry.cancellable && !entry.cancelRequested {
			entry.cancelRequested = true
			toCancel = append(toCancel, entry.cancel)
		}
	}
	a.editJobsMu.Unlock()

	for _, cancel := range toCancel {
		cancel()
	}
	a.cancelQueuedEditsForShutdown()
	if a.analysis != nil {
		a.analysis.flights.stop()
	}
	a.editJobsWG.Wait()
	a.waitEditQueueShutdown()
}
