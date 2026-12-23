package backend

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestAnalysisQueue_PriorityAndSingleWorker(t *testing.T) {
	var (
		running    atomic.Int32
		peak       atomic.Int32
		mu         sync.Mutex
		order      []string
		started    = make(chan string, 10)
		releaseRun = make(chan struct{})
	)

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		cur := running.Add(1)
		for {
			prev := peak.Load()
			if cur <= prev || peak.CompareAndSwap(prev, cur) {
				break
			}
		}
		defer running.Add(-1)

		mu.Lock()
		order = append(order, item.Revision)
		mu.Unlock()

		started <- item.Revision
		<-releaseRun
		return nil
	})
	defer q.stop()

	// Pause first so all items are enqueued before the worker picks the first one.
	q.pause()
	q.enqueue(analysisItem{Path: "/lib/hist-old.mp4", Revision: "hist-old", ModifiedNs: 100, Recent: false, Request: analysisRequest{Waveform: true}})
	q.enqueue(analysisItem{Path: "/lib/hist-new.mp4", Revision: "hist-new", ModifiedNs: 300, Recent: false, Request: analysisRequest{Waveform: true}})
	q.enqueue(analysisItem{Path: "/lib/new-old.mp4", Revision: "new-old", ModifiedNs: 150, Recent: true, Request: analysisRequest{Waveform: true}})
	q.enqueue(analysisItem{Path: "/lib/new-new.mp4", Revision: "new-new", ModifiedNs: 250, Recent: true, Request: analysisRequest{Waveform: true}})
	q.resume()

	expected := []string{"new-new", "new-old", "hist-new", "hist-old"}
	for _, want := range expected {
		select {
		case got := <-started:
			if got != want {
				t.Fatalf("expected revision %q, got %q", want, got)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("timed out waiting for %q to start", want)
		}
		releaseRun <- struct{}{}
	}

	if peak.Load() != 1 {
		t.Fatalf("expected peak running worker count 1, got %d", peak.Load())
	}
	if len(order) != len(expected) {
		t.Fatalf("expected %d runs, got %d: %v", len(expected), len(order), order)
	}
}

func TestAnalysisQueue_DuplicateMergeAndPermanentFailureNoLoop(t *testing.T) {
	var (
		mu       sync.Mutex
		calls    []analysisRequest
		failErr  = errors.New("permanent decode failure")
		runCount atomic.Int32
		doneCh   = make(chan struct{}, 2)
	)

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		mu.Lock()
		calls = append(calls, item.Request)
		mu.Unlock()
		n := runCount.Add(1)
		if item.Revision == "fail-rev" {
			doneCh <- struct{}{}
			return failErr
		}
		if n == 1 || item.Revision == "sentinel-rev" {
			doneCh <- struct{}{}
		}
		return nil
	})
	defer q.stop()

	q.pause()
	q.enqueue(analysisItem{Path: "/lib/dup.mp4", Revision: "dup-rev", ModifiedNs: 10, Recent: true, Request: analysisRequest{Waveform: true}})
	q.enqueue(analysisItem{Path: "/lib/dup.mp4", Revision: "dup-rev", ModifiedNs: 20, Recent: true, Request: analysisRequest{Pauses: true}})
	q.resume()

	select {
	case <-doneCh:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for merged duplicate item")
	}

	mu.Lock()
	if len(calls) != 1 {
		mu.Unlock()
		t.Fatalf("expected 1 merged run, got %d", len(calls))
	}
	if !calls[0].Waveform || !calls[0].Pauses {
		mu.Unlock()
		t.Fatalf("expected merged waveform+pauses request, got %+v", calls[0])
	}
	mu.Unlock()

	q.enqueue(analysisItem{Path: "/lib/bad.mp4", Revision: "fail-rev", ModifiedNs: 30, Recent: true, Request: analysisRequest{Waveform: true}})
	select {
	case <-doneCh:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for failing item")
	}

	// Enqueue and wait for a sentinel item on the single worker so fail-rev has finished transitioning.
	sentinelDone := make(chan struct{})
	q.enqueue(analysisItem{Path: "/lib/sentinel.mp4", Revision: "sentinel-rev", ModifiedNs: 1, Recent: false, Request: analysisRequest{Waveform: true}})
	go func() {
		<-doneCh
		close(sentinelDone)
	}()
	select {
	case <-sentinelDone:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for sentinel item")
	}
	q.stop()

	if st, ok := q.stateOf("/lib/bad.mp4", "fail-rev"); !ok || st != analysisStateFailed {
		t.Fatalf("expected failed state for fail-rev, got %q (ok=%v)", st, ok)
	}
}

func TestAnalysisQueue_PermanentFailureIgnoredOnRescan(t *testing.T) {
	failDone := make(chan struct{}, 2)
	var failCalls atomic.Int32
	sentinelDone := make(chan struct{}, 2)

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		if item.Revision == "fail-rev" {
			failCalls.Add(1)
			failDone <- struct{}{}
			return errors.New("permanent error")
		}
		sentinelDone <- struct{}{}
		return nil
	})
	defer q.stop()

	q.enqueue(analysisItem{Path: "/lib/bad.mp4", Revision: "fail-rev", ModifiedNs: 10, Recent: true, Request: analysisRequest{Waveform: true}})
	<-failDone

	// Ensure worker finished committing failed state by running a sentinel.
	q.enqueue(analysisItem{Path: "/lib/s1.mp4", Revision: "s1", ModifiedNs: 1, Recent: false, Request: analysisRequest{Waveform: true}})
	<-sentinelDone

	// Re-enqueue the exact same failed revision; it must not run again.
	q.enqueue(analysisItem{Path: "/lib/bad.mp4", Revision: "fail-rev", ModifiedNs: 10, Recent: true, Request: analysisRequest{Waveform: true}})
	q.enqueue(analysisItem{Path: "/lib/s2.mp4", Revision: "s2", ModifiedNs: 1, Recent: false, Request: analysisRequest{Waveform: true}})
	<-sentinelDone

	if failCalls.Load() != 1 {
		t.Fatalf("expected permanent failure not to loop, got %d runs", failCalls.Load())
	}
}

func TestAnalysisQueue_SupersedeCancelsOldRevision(t *testing.T) {
	startedV1 := make(chan struct{})
	canceledV1 := make(chan struct{})
	startedV2 := make(chan struct{})
	doneV2 := make(chan struct{})

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		switch item.Revision {
		case "rev-1":
			close(startedV1)
			<-ctx.Done()
			close(canceledV1)
			return ctx.Err()
		case "rev-2":
			close(startedV2)
			close(doneV2)
			return nil
		}
		return nil
	})
	defer q.stop()

	q.enqueue(analysisItem{Path: "/lib/clip.mp4", Revision: "rev-1", ModifiedNs: 10, Recent: true, Request: analysisRequest{Waveform: true}})
	<-startedV1

	q.enqueue(analysisItem{Path: "/lib/clip.mp4", Revision: "rev-2", ModifiedNs: 20, Recent: true, Request: analysisRequest{Waveform: true}})
	select {
	case <-canceledV1:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for rev-1 cancellation")
	}
	select {
	case <-startedV2:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for rev-2 to start")
	}
	<-doneV2

	if st, ok := q.stateOf("/lib/clip.mp4", "rev-1"); !ok || st == analysisStateReady {
		t.Fatalf("superseded rev-1 must not publish ready, got %q (ok=%v)", st, ok)
	}
}

func TestAnalysisQueue_ForegroundPreemptsAndResumes(t *testing.T) {
	var runs atomic.Int32
	startedFirst := make(chan struct{})
	canceledFirst := make(chan struct{})
	resumedSecond := make(chan struct{})

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		n := runs.Add(1)
		if n == 1 {
			close(startedFirst)
			<-ctx.Done()
			close(canceledFirst)
			return ctx.Err()
		}
		close(resumedSecond)
		return nil
	})
	defer q.stop()

	q.enqueue(analysisItem{Path: "/lib/long.mp4", Revision: "rev-long", ModifiedNs: 10, Recent: true, Request: analysisRequest{Waveform: true, Pauses: true}})
	<-startedFirst

	release, err := q.foreground(context.Background(), "/lib/long.mp4")
	if err != nil {
		t.Fatalf("foreground failed: %v", err)
	}
	select {
	case <-canceledFirst:
	default:
		t.Fatal("foreground returned before overlapping background worker finished cleanup")
	}

	// Idempotent release must be safe to call multiple times.
	release()
	release()

	select {
	case <-resumedSecond:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for preempted item to resume after foreground release")
	}
}

func TestAnalysisQueue_PauseResumeCancelAndStop(t *testing.T) {
	started := make(chan string, 5)
	unblock := make(chan struct{})

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		started <- item.Revision
		select {
		case <-unblock:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})

	// Repeated pause/resume retains work.
	q.pause()
	q.pause()
	q.enqueue(analysisItem{Path: "/lib/a.mp4", Revision: "a", ModifiedNs: 10, Recent: true, Request: analysisRequest{Waveform: true}})
	q.enqueue(analysisItem{Path: "/lib/b.mp4", Revision: "b", ModifiedNs: 5, Recent: true, Request: analysisRequest{Waveform: true}})
	q.resume()
	q.resume()

	select {
	case got := <-started:
		if got != "a" {
			t.Fatalf("expected 'a', got %q", got)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for 'a'")
	}

	// Cancel clears pending 'b' and cancels running 'a'.
	q.cancel()
	close(unblock)

	// Stop rejects future intake and is idempotent.
	q.stop()
	q.stop()

	q.enqueue(analysisItem{Path: "/lib/after.mp4", Revision: "after", ModifiedNs: 100, Recent: true, Request: analysisRequest{Waveform: true}})
	if _, err := q.foreground(context.Background(), "/lib/after.mp4"); !errors.Is(err, errAnalysisQueueStopped) {
		t.Fatalf("expected errAnalysisQueueStopped after stop, got %v", err)
	}
	if _, ok := q.stateOf("/lib/b.mp4", "b"); ok {
		t.Fatal("expected canceled pending item 'b' to be cleared")
	}
}

func TestAnalysisQueue_WithIdleCacheGuards(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, report func(int)) error {
		report(42)
		close(started)
		<-release
		return nil
	})
	defer q.stop()

	// Not paused: must fail.
	if err := q.withIdleCache(func() error { return nil }); err == nil {
		t.Fatal("expected withIdleCache to fail when queue is not paused")
	}

	// Active background worker: must fail even when paused.
	q.enqueue(analysisItem{Path: "/lib/run.mp4", Revision: "rev-run", ModifiedNs: 10, Recent: true, Request: analysisRequest{Waveform: true}})
	<-started
	q.pause()
	if err := q.withIdleCache(func() error { return nil }); err == nil {
		t.Fatal("expected withIdleCache to fail while worker is still running")
	}
	close(release)

	// Wait for worker to go idle.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if st, ok := q.stateOf("/lib/run.mp4", "rev-run"); ok && st == analysisStateReady {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	// Active foreground user: must fail.
	releaseFG, err := q.foreground(context.Background(), "/lib/fg.mp4")
	if err != nil {
		t.Fatalf("foreground failed: %v", err)
	}
	if err := q.withIdleCache(func() error { return nil }); err == nil {
		t.Fatal("expected withIdleCache to fail while foreground user is active")
	}
	releaseFG()

	// Idle and paused: must succeed, block concurrent producers while clear runs, and not hold q.mu.
	clearEntered := make(chan struct{})
	clearRelease := make(chan struct{})
	clearDone := make(chan error, 1)
	go func() {
		clearDone <- q.withIdleCache(func() error {
			close(clearEntered)
			// Calling stateOf inside clear verifies q.mu is not held during clear.
			_, _ = q.stateOf("/lib/run.mp4", "rev-run")
			<-clearRelease
			return nil
		})
	}()
	<-clearEntered

	if _, err := q.foreground(context.Background(), "/lib/new.mp4"); err == nil {
		t.Fatal("expected foreground producer to be rejected while cache maintenance is active")
	}
	if err := q.withIdleCache(func() error { return nil }); err == nil {
		t.Fatal("expected concurrent withIdleCache to be rejected while cache maintenance is active")
	}

	close(clearRelease)
	if err := <-clearDone; err != nil {
		t.Fatalf("expected withIdleCache to succeed when idle and paused, got: %v", err)
	}
}

func TestAnalysisQueue_ChangeCallbackInvokedOutsideLock(t *testing.T) {
	var calls atomic.Int32
	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, report func(int)) error {
		report(50)
		return nil
	})
	defer q.stop()

	q.onChange = func() {
		calls.Add(1)
		// Acquiring stateOf inside callback would deadlock if q.mu were held.
		_, _ = q.stateOf("/lib/cb.mp4", "rev-cb")
	}

	q.pause()
	q.enqueue(analysisItem{Path: "/lib/cb.mp4", Revision: "rev-cb", ModifiedNs: 10, Recent: true, Request: analysisRequest{Waveform: true}})
	rel, err := q.foreground(context.Background(), "/lib/cb.mp4")
	if err != nil {
		t.Fatalf("foreground failed: %v", err)
	}
	rel()
	q.resume()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if st, ok := q.stateOf("/lib/cb.mp4", "rev-cb"); ok && st == analysisStateReady {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	if calls.Load() == 0 {
		t.Fatal("expected onChange callback to be invoked on queue transitions and progress")
	}
}

func TestAnalysisQueue_DeferredWorkResumesInsteadOfSkipping(t *testing.T) {
	var busy atomic.Bool
	busy.Store(true)

	deferredHit := make(chan struct{}, 1)
	completed := make(chan struct{}, 1)

	q := newAnalysisQueue(func(ctx context.Context, item analysisItem, _ func(int)) error {
		if busy.Load() {
			select {
			case deferredHit <- struct{}{}:
			default:
			}
			return errAnalysisDeferred
		}
		select {
		case completed <- struct{}{}:
		default:
		}
		return nil
	})
	defer q.stop()

	q.enqueue(analysisItem{
		Path:       "/lib/manual.mp4",
		Revision:   "rev-manual",
		ModifiedNs: 100,
		Manual:     true,
		Request:    analysisRequest{Waveform: true, Pauses: true},
	})

	select {
	case <-deferredHit:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for initial deferred attempt")
	}

	// Wait briefly for the worker to process the errAnalysisDeferred return.
	time.Sleep(50 * time.Millisecond)
	st, ok := q.stateOf("/lib/manual.mp4", "rev-manual")
	if !ok {
		t.Fatal("expected deferred manual entry to remain in queue")
	}
	if st == analysisStateSkipped {
		t.Fatalf("expected deferred work to remain queued, got %q", st)
	}

	busy.Store(false)
	q.wakeDeferred()

	select {
	case <-completed:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for deferred manual entry to complete after wake")
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if st, _ = q.stateOf("/lib/manual.mp4", "rev-manual"); st == analysisStateReady {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if st != analysisStateReady {
		t.Fatalf("expected deferred entry to reach ready, got %q", st)
	}
}
