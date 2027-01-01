package backend

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func setupEditQueueTestHooks(t *testing.T, sources map[string]EditSource) {
	t.Helper()
	origInspect := editSaveInspectFn
	origSave := editQueueSaveFn
	t.Cleanup(func() {
		editSaveInspectFn = origInspect
		editQueueSaveFn = origSave
	})
	editSaveInspectFn = func(_ *App, path string) (EditSource, error) {
		clean := filepath.Clean(path)
		if src, ok := sources[clean]; ok {
			return src, nil
		}
		return EditSource{}, fmt.Errorf("missing test source for %s", path)
	}
}

func makeQueueTestRequest(path, revision, mode string) EditRequest {
	return EditRequest{
		Path:     path,
		Revision: revision,
		Mode:     mode,
		Removed:  []EditRange{{StartMs: 1000, EndMs: 2000}},
	}
}

func waitForQueueCondition(t *testing.T, timeout time.Duration, desc string, fn func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if fn() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", desc)
}

func TestEditQueueSequentialProcessing(t *testing.T) {
	dir := t.TempDir()
	pathA := filepath.Join(dir, "a.mp4")
	pathB := filepath.Join(dir, "b.mp4")
	srcA := testEditSource(pathA)
	srcB := testEditSource(pathB)
	setupEditQueueTestHooks(t, map[string]EditSource{
		filepath.Clean(pathA): srcA,
		filepath.Clean(pathB): srcB,
	})

	app := NewTestApp(t.TempDir())
	var active atomic.Int32
	var maxActive atomic.Int32
	var mu sync.Mutex
	var order []string
	releaseFirst := make(chan struct{})
	firstStarted := make(chan struct{})

	editQueueSaveFn = func(_ *App, jobID string, req EditRequest) (EditResult, error) {
		cur := active.Add(1)
		for {
			prev := maxActive.Load()
			if cur <= prev || maxActive.CompareAndSwap(prev, cur) {
				break
			}
		}
		defer active.Add(-1)

		mu.Lock()
		order = append(order, filepath.Base(req.Path))
		mu.Unlock()

		if filepath.Clean(req.Path) == filepath.Clean(pathA) {
			close(firstStarted)
			<-releaseFirst
		}
		return EditResult{Path: req.Path, Revision: req.Revision + "-new"}, nil
	}

	itemA, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "fast"))
	if err != nil {
		t.Fatalf("EnqueueVideoEdit(a) failed: %v", err)
	}
	<-firstStarted

	itemB, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathB, srcB.Revision, "precise"))
	if err != nil {
		t.Fatalf("EnqueueVideoEdit(b) failed: %v", err)
	}

	// b.mp4 must stay queued while a.mp4 is running.
	queue := app.GetEditQueue()
	if len(queue) != 2 {
		t.Fatalf("expected 2 queue items, got %d", len(queue))
	}
	if queue[0].JobID != itemA.JobID || queue[0].Status != "running" {
		t.Fatalf("expected itemA running, got %+v", queue[0])
	}
	if queue[1].JobID != itemB.JobID || queue[1].Status != "queued" {
		t.Fatalf("expected itemB queued, got %+v", queue[1])
	}

	close(releaseFirst)
	waitForQueueCondition(t, 2*time.Second, "both items done", func() bool {
		items := app.GetEditQueue()
		return len(items) == 2 && items[0].Status == "done" && items[1].Status == "done"
	})

	if maxActive.Load() != 1 {
		t.Fatalf("expected max 1 active render, got %d", maxActive.Load())
	}
	mu.Lock()
	defer mu.Unlock()
	if len(order) != 2 || order[0] != "a.mp4" || order[1] != "b.mp4" {
		t.Fatalf("expected sequential order [a.mp4 b.mp4], got %v", order)
	}
}

func TestEditQueueRejectsDuplicateActiveOrQueuedPath(t *testing.T) {
	dir := t.TempDir()
	pathA := filepath.Join(dir, "dup.mp4")
	srcA := testEditSource(pathA)
	setupEditQueueTestHooks(t, map[string]EditSource{
		filepath.Clean(pathA): srcA,
	})

	app := NewTestApp(t.TempDir())
	started := make(chan struct{})
	release := make(chan struct{})

	editQueueSaveFn = func(_ *App, _ string, req EditRequest) (EditResult, error) {
		close(started)
		<-release
		return EditResult{Path: req.Path}, nil
	}

	if _, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "fast")); err != nil {
		t.Fatalf("first enqueue failed: %v", err)
	}
	<-started

	// Duplicate while running must fail.
	if _, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "precise")); err == nil {
		t.Fatalf("expected duplicate enqueue for running path to fail")
	}

	close(release)
	waitForQueueCondition(t, 2*time.Second, "item done", func() bool {
		items := app.GetEditQueue()
		return len(items) == 1 && items[0].Status == "done"
	})

	// Once terminal, re-enqueuing the same path succeeds.
	if _, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "fast")); err != nil {
		t.Fatalf("expected re-enqueue after completion to succeed, got %v", err)
	}
	app.stopEditJobs()
}

func TestEditQueueProgressPropagationAndEvents(t *testing.T) {
	dir := t.TempDir()
	pathA := filepath.Join(dir, "progress.mp4")
	srcA := testEditSource(pathA)
	setupEditQueueTestHooks(t, map[string]EditSource{
		filepath.Clean(pathA): srcA,
	})

	app := NewTestApp(t.TempDir())
	var eventsMu sync.Mutex
	var eventCount int
	var sawProgressEvent bool
	app.editQueueEmit = func(items []EditQueueItem) {
		eventsMu.Lock()
		eventCount++
		if len(items) == 1 && items[0].Status == "running" && items[0].Stage == "render" && items[0].Percent == 55 && items[0].EtaSeconds != nil && *items[0].EtaSeconds == 12 {
			sawProgressEvent = true
		}
		eventsMu.Unlock()
	}

	inProgress := make(chan struct{})
	release := make(chan struct{})

	origNow := editQueueNowFn
	var nowMu sync.Mutex
	curNow := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	editQueueNowFn = func() time.Time {
		nowMu.Lock()
		defer nowMu.Unlock()
		return curNow
	}
	t.Cleanup(func() {
		editQueueNowFn = origNow
	})

	editQueueSaveFn = func(a *App, jobID string, req EditRequest) (EditResult, error) {
		return EditResult{Path: req.Path}, a.runEditJob(jobID, srcA, "render", func(ctx context.Context, _ func(int)) error {
			nowMu.Lock()
			curNow = curNow.Add(editProgressThrottle + 50*time.Millisecond)
			nowMu.Unlock()
			eta := 12
			a.emitEditProgress(EditProgress{
				JobID:       jobID,
				Path:        req.Path,
				Revision:    req.Revision,
				Stage:       "render",
				Percent:     55,
				Cancellable: true,
				EtaSeconds:  &eta,
			})
			close(inProgress)
			<-release
			return nil
		})
	}

	if _, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "fast")); err != nil {
		t.Fatalf("enqueue failed: %v", err)
	}
	<-inProgress

	items := app.GetEditQueue()
	if len(items) != 1 {
		t.Fatalf("expected 1 queue item, got %d", len(items))
	}
	if items[0].Stage != "render" || items[0].Percent != 55 || !items[0].Cancellable {
		t.Fatalf("unexpected running progress state: %+v", items[0])
	}
	if items[0].EtaSeconds == nil || *items[0].EtaSeconds != 12 {
		t.Fatalf("expected etaSeconds=12, got %v", items[0].EtaSeconds)
	}

	close(release)
	waitForQueueCondition(t, 2*time.Second, "done", func() bool {
		cur := app.GetEditQueue()
		return len(cur) == 1 && cur[0].Status == "done" && cur[0].Percent == 100
	})

	eventsMu.Lock()
	defer eventsMu.Unlock()
	if eventCount < 3 || !sawProgressEvent {
		t.Fatalf("expected editor:queue:changed progress events, count=%d sawProgress=%v", eventCount, sawProgressEvent)
	}
}

func TestEditQueueCancelQueuedRunningAndCommit(t *testing.T) {
	dir := t.TempDir()
	pathA := filepath.Join(dir, "running.mp4")
	pathB := filepath.Join(dir, "queued.mp4")
	pathC := filepath.Join(dir, "commit.mp4")
	srcA := testEditSource(pathA)
	srcB := testEditSource(pathB)
	srcC := testEditSource(pathC)
	setupEditQueueTestHooks(t, map[string]EditSource{
		filepath.Clean(pathA): srcA,
		filepath.Clean(pathB): srcB,
		filepath.Clean(pathC): srcC,
	})

	app := NewTestApp(t.TempDir())
	runningStarted := make(chan struct{})
	commitStarted := make(chan struct{})
	releaseCommit := make(chan struct{})

	editQueueSaveFn = func(a *App, jobID string, req EditRequest) (EditResult, error) {
		switch filepath.Clean(req.Path) {
		case filepath.Clean(pathA):
			return EditResult{}, a.runEditJob(jobID, srcA, "render", func(ctx context.Context, _ func(int)) error {
				close(runningStarted)
				<-ctx.Done()
				return ctx.Err()
			})
		case filepath.Clean(pathC):
			return EditResult{Path: req.Path}, a.runEditJob(jobID, srcC, "backup", func(ctx context.Context, _ func(int)) error {
				if err := beginEditCommit(ctx); err != nil {
					return err
				}
				close(commitStarted)
				<-releaseCommit
				return nil
			})
		default:
			return EditResult{Path: req.Path}, nil
		}
	}

	itemA, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "fast"))
	if err != nil {
		t.Fatalf("enqueue A failed: %v", err)
	}
	<-runningStarted

	itemB, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathB, srcB.Revision, "fast"))
	if err != nil {
		t.Fatalf("enqueue B failed: %v", err)
	}
	itemC, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathC, srcC.Revision, "precise"))
	if err != nil {
		t.Fatalf("enqueue C failed: %v", err)
	}

	// Cancel queued item B.
	if err := app.CancelQueuedEdit(itemB.JobID); err != nil {
		t.Fatalf("CancelQueuedEdit(B) failed: %v", err)
	}
	// Cancel running cancellable item A.
	if err := app.CancelQueuedEdit(itemA.JobID); err != nil {
		t.Fatalf("CancelQueuedEdit(A) failed: %v", err)
	}

	<-commitStarted
	// Cancelling during commit must be rejected.
	if err := app.CancelQueuedEdit(itemC.JobID); err == nil {
		t.Fatalf("expected CancelQueuedEdit during commit to fail")
	}
	close(releaseCommit)

	waitForQueueCondition(t, 2*time.Second, "all items terminal", func() bool {
		cur := app.GetEditQueue()
		return len(cur) == 3 &&
			cur[0].Status == "cancelled" &&
			cur[1].Status == "cancelled" &&
			cur[2].Status == "done"
	})
}

func TestEditQueueRetryAndClearCompleted(t *testing.T) {
	dir := t.TempDir()
	pathA := filepath.Join(dir, "retry.mp4")
	srcA := testEditSource(pathA)
	setupEditQueueTestHooks(t, map[string]EditSource{
		filepath.Clean(pathA): srcA,
	})

	app := NewTestApp(t.TempDir())
	var attempts atomic.Int32
	editQueueSaveFn = func(_ *App, _ string, req EditRequest) (EditResult, error) {
		if attempts.Add(1) == 1 {
			return EditResult{}, fmt.Errorf("%w: unaligned keyframe", errPreciseRequired)
		}
		if req.Mode != "precise" {
			return EditResult{}, errors.New("expected retry to use precise mode")
		}
		return EditResult{Path: req.Path}, nil
	}

	first, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "fast"))
	if err != nil {
		t.Fatalf("initial enqueue failed: %v", err)
	}
	waitForQueueCondition(t, 2*time.Second, "first attempt error", func() bool {
		cur := app.GetEditQueue()
		return len(cur) == 1 && cur[0].Status == "error" && cur[0].PreciseReq
	})

	retried, err := app.RetryQueuedEdit(first.JobID, "")
	if err != nil {
		t.Fatalf("RetryQueuedEdit failed: %v", err)
	}
	if retried.Mode != "precise" {
		t.Fatalf("expected auto-switched precise mode, got %q", retried.Mode)
	}
	waitForQueueCondition(t, 2*time.Second, "retry done", func() bool {
		cur := app.GetEditQueue()
		return len(cur) == 2 && cur[1].Status == "done"
	})

	if err := app.ClearCompletedEdits(); err != nil {
		t.Fatalf("ClearCompletedEdits failed: %v", err)
	}
	if remaining := app.GetEditQueue(); len(remaining) != 0 {
		t.Fatalf("expected 0 items after ClearCompletedEdits, got %d", len(remaining))
	}
}

func TestEditQueueShutdownCancelsQueuedAndWaits(t *testing.T) {
	dir := t.TempDir()
	pathA := filepath.Join(dir, "shut-a.mp4")
	pathB := filepath.Join(dir, "shut-b.mp4")
	srcA := testEditSource(pathA)
	srcB := testEditSource(pathB)
	setupEditQueueTestHooks(t, map[string]EditSource{
		filepath.Clean(pathA): srcA,
		filepath.Clean(pathB): srcB,
	})

	app := NewTestApp(t.TempDir())
	started := make(chan struct{})
	editQueueSaveFn = func(a *App, jobID string, req EditRequest) (EditResult, error) {
		return EditResult{}, a.runEditJob(jobID, srcA, "render", func(ctx context.Context, _ func(int)) error {
			close(started)
			<-ctx.Done()
			return ctx.Err()
		})
	}

	if _, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "fast")); err != nil {
		t.Fatalf("enqueue A failed: %v", err)
	}
	<-started
	if _, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathB, srcB.Revision, "fast")); err != nil {
		t.Fatalf("enqueue B failed: %v", err)
	}

	app.stopEditJobs()

	items := app.GetEditQueue()
	if len(items) != 2 {
		t.Fatalf("expected 2 items after shutdown, got %d", len(items))
	}
	for i, item := range items {
		if item.Status != "cancelled" {
			t.Fatalf("expected item %d cancelled after shutdown, got %+v", i, item)
		}
	}

	if _, err := app.EnqueueVideoEdit(makeQueueTestRequest(pathA, srcA.Revision, "fast")); err == nil {
		t.Fatalf("expected enqueue after shutdown to fail")
	}
}
