package backend

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestAnalysisProbeCache_RememberLookupAndFIFO(t *testing.T) {
	var cache analysisProbeCache

	cache.remember(EditSource{
		Revision:    "rev-a",
		DurationMs:  12345,
		AudioTracks: 2,
	})

	var calls atomic.Int32
	dur, tracks, err := cache.lookup(context.Background(), "rev-a", func() (int64, int, error) {
		calls.Add(1)
		return 0, 0, errors.New("should not probe on cache hit")
	})
	if err != nil {
		t.Fatalf("unexpected lookup error: %v", err)
	}
	if dur != 12345 || tracks != 2 {
		t.Fatalf("got (%d, %d), want (12345, 2)", dur, tracks)
	}
	if calls.Load() != 0 {
		t.Fatalf("expected 0 probe calls on hit, got %d", calls.Load())
	}

	// Fill past maxAnalysisProbeEntries to trigger FIFO eviction of oldest entries.
	for i := 0; i < maxAnalysisProbeEntries; i++ {
		cache.remember(EditSource{
			Revision:    fmt.Sprintf("rev-%d", i),
			DurationMs:  int64(1000 + i),
			AudioTracks: 1,
		})
	}

	// rev-a should have been evicted.
	dur, tracks, err = cache.lookup(context.Background(), "rev-a", func() (int64, int, error) {
		calls.Add(1)
		return 5555, 1, nil
	})
	if err != nil {
		t.Fatalf("unexpected lookup error after eviction: %v", err)
	}
	if dur != 5555 || tracks != 1 || calls.Load() != 1 {
		t.Fatalf("expected miss reprobe after FIFO eviction, got dur=%d tracks=%d calls=%d", dur, tracks, calls.Load())
	}
}

func TestAnalysisProbeCache_FailedProbeDoesNotPoison(t *testing.T) {
	var cache analysisProbeCache
	var calls atomic.Int32

	_, _, err := cache.lookup(context.Background(), "rev-fail", func() (int64, int, error) {
		calls.Add(1)
		return 0, 0, errors.New("transient ffprobe failure")
	})
	if err == nil {
		t.Fatal("expected error from failing probe")
	}

	dur, tracks, err := cache.lookup(context.Background(), "rev-fail", func() (int64, int, error) {
		calls.Add(1)
		return 4200, 1, nil
	})
	if err != nil {
		t.Fatalf("expected retry to succeed, got %v", err)
	}
	if dur != 4200 || tracks != 1 || calls.Load() != 2 {
		t.Fatalf("unexpected result after retry: dur=%d tracks=%d calls=%d", dur, tracks, calls.Load())
	}
}

func TestAnalysisProbeCache_CoalescesConcurrentMisses(t *testing.T) {
	var cache analysisProbeCache
	started := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int32

	probe := func() (int64, int, error) {
		if calls.Add(1) == 1 {
			close(started)
		}
		<-release
		return 9876, 2, nil
	}

	const waiters = 5
	var wg sync.WaitGroup
	errs := make(chan error, waiters)
	results := make(chan [2]int64, waiters)

	for i := 0; i < waiters; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			dur, tracks, err := cache.lookup(context.Background(), "rev-shared", probe)
			if err != nil {
				errs <- err
				return
			}
			results <- [2]int64{dur, int64(tracks)}
		}()
	}

	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for probe to start")
	}
	close(release)
	wg.Wait()
	close(errs)
	close(results)

	for err := range errs {
		t.Fatalf("waiter failed: %v", err)
	}
	if calls.Load() != 1 {
		t.Fatalf("expected 1 coalesced probe call, got %d", calls.Load())
	}
	count := 0
	for res := range results {
		count++
		if res[0] != 9876 || res[1] != 2 {
			t.Fatalf("unexpected waiter result: %v", res)
		}
	}
	if count != waiters {
		t.Fatalf("got %d results, want %d", count, waiters)
	}
}

func TestAnalysisProbeCache_CanceledWaiterLeavesIndependently(t *testing.T) {
	var cache analysisProbeCache
	started := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int32

	probe := func() (int64, int, error) {
		if calls.Add(1) == 1 {
			close(started)
		}
		<-release
		return 7777, 1, nil
	}

	ctxCancel, cancel := context.WithCancel(context.Background())
	canceledErrCh := make(chan error, 1)
	okCh := make(chan int64, 1)

	go func() {
		_, _, err := cache.lookup(ctxCancel, "rev-cancel", probe)
		canceledErrCh <- err
	}()

	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for probe to start")
	}

	go func() {
		dur, _, err := cache.lookup(context.Background(), "rev-cancel", probe)
		if err != nil {
			t.Errorf("second waiter failed: %v", err)
			return
		}
		okCh <- dur
	}()

	cancel()
	select {
	case err := <-canceledErrCh:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled, got %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("canceled waiter did not return promptly")
	}

	close(release)
	select {
	case dur := <-okCh:
		if dur != 7777 {
			t.Fatalf("got duration %d, want 7777", dur)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("second waiter did not complete")
	}

	if calls.Load() != 1 {
		t.Fatalf("expected 1 probe call total, got %d", calls.Load())
	}
}

func TestAnalysisProbeCache_Evict(t *testing.T) {
	var cache analysisProbeCache
	cache.remember(EditSource{Revision: "rev-evict", DurationMs: 1000, AudioTracks: 1})
	cache.evict("rev-evict")

	var calls atomic.Int32
	dur, _, err := cache.lookup(context.Background(), "rev-evict", func() (int64, int, error) {
		calls.Add(1)
		return 2000, 0, nil
	})
	if err != nil {
		t.Fatalf("lookup after evict failed: %v", err)
	}
	if dur != 2000 || calls.Load() != 1 {
		t.Fatalf("expected miss after evict, got dur=%d calls=%d", dur, calls.Load())
	}
}

func TestAnalysisProbeCache_AppInstancesIsolated(t *testing.T) {
	appA := NewTestApp(t.TempDir())
	appB := NewTestApp(t.TempDir())

	appA.analysisProbes.remember(EditSource{Revision: "shared-rev", DurationMs: 3000, AudioTracks: 1})

	var callsB atomic.Int32
	dur, _, err := appB.analysisProbes.lookup(context.Background(), "shared-rev", func() (int64, int, error) {
		callsB.Add(1)
		return 4000, 2, nil
	})
	if err != nil {
		t.Fatalf("appB lookup failed: %v", err)
	}
	if dur != 4000 || callsB.Load() != 1 {
		t.Fatalf("expected appB miss due to isolated cache, got dur=%d calls=%d", dur, callsB.Load())
	}
}
