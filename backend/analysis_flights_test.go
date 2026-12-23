package backend

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestAnalysisFlight_SharedExtractionIndependentWaiterCancel(t *testing.T) {
	q := newAnalysisQueue(nil)
	defer q.stop()

	var producerCalls atomic.Int32
	started := make(chan struct{})
	release := make(chan struct{})

	var (
		mu       sync.Mutex
		progA    []int
		progB    []int
		gotErrA  error
		gotErrB  error
		gotResB analysisProducts
		wg      sync.WaitGroup
	)

	ctxA, cancelA := context.WithCancel(context.Background())
	ctxB := context.Background()

	run := func(ctx context.Context, report func(int)) (analysisProducts, error) {
		producerCalls.Add(1)
		close(started)
		report(25)
		<-release
		if err := ctx.Err(); err != nil {
			return analysisProducts{}, err
		}
		report(75)
		return analysisProducts{
			Waveform: &EditWaveform{BucketMs: 50, Peaks: []float64{0.5}},
		}, nil
	}

	wg.Add(2)
	go func() {
		defer wg.Done()
		_, gotErrA = q.join(ctxA, "rev-1|waveform", func(p int) {
			mu.Lock()
			progA = append(progA, p)
			mu.Unlock()
		}, run)
	}()

	<-started

	go func() {
		defer wg.Done()
		gotResB, gotErrB = q.join(ctxB, "rev-1|waveform", func(p int) {
			mu.Lock()
			progB = append(progB, p)
			mu.Unlock()
		}, run)
	}()

	// Wait until subscriber B has attached to the same flight.
	deadline := time.Now().Add(2 * time.Second)
	for {
		q.flights.mu.Lock()
		entry := q.flights.entries["rev-1|waveform"]
		count := 0
		if entry != nil {
			count = len(entry.subscribers)
		}
		q.flights.mu.Unlock()
		if count == 2 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for second subscriber to attach")
		}
		time.Sleep(1 * time.Millisecond)
	}

	// Cancel subscriber A; child and subscriber B must continue undisturbed.
	cancelA()
	close(release)
	wg.Wait()

	if producerCalls.Load() != 1 {
		t.Fatalf("expected 1 shared producer call, got %d", producerCalls.Load())
	}
	if !errors.Is(gotErrA, context.Canceled) {
		t.Fatalf("expected subscriber A context.Canceled, got %v", gotErrA)
	}
	if gotErrB != nil {
		t.Fatalf("expected subscriber B success, got %v", gotErrB)
	}
	if gotResB.Waveform == nil || len(gotResB.Waveform.Peaks) != 1 {
		t.Fatalf("unexpected subscriber B result: %+v", gotResB)
	}
	mu.Lock()
	saw75B := false
	for _, p := range progB {
		if p == 75 {
			saw75B = true
		}
	}
	mu.Unlock()
	if !saw75B {
		t.Fatalf("expected subscriber B to receive progress 75, got %v", progB)
	}
}

func TestAnalysisFlight_LastDetachCancelsAndJoinsBeforeReplacement(t *testing.T) {
	q := newAnalysisQueue(nil)
	defer q.stop()

	firstStarted := make(chan struct{})
	firstAllowExit := make(chan struct{})
	firstExited := make(chan struct{})
	secondStarted := make(chan struct{})

	var calls atomic.Int32
	ctx1, cancel1 := context.WithCancel(context.Background())

	err1Ch := make(chan error, 1)
	go func() {
		_, err := q.join(ctx1, "rev-2|pauses", nil, func(ctx context.Context, _ func(int)) (analysisProducts, error) {
			calls.Add(1)
			close(firstStarted)
			<-ctx.Done()
			<-firstAllowExit
			close(firstExited)
			return analysisProducts{}, ctx.Err()
		})
		err1Ch <- err
	}()

	<-firstStarted
	cancel1()
	if err := <-err1Ch; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled for first caller, got %v", err)
	}

	// Start a replacement caller while the first producer is still cleaning up.
	res2Ch := make(chan error, 1)
	go func() {
		_, err := q.join(context.Background(), "rev-2|pauses", nil, func(ctx context.Context, _ func(int)) (analysisProducts, error) {
			select {
			case <-firstExited:
			default:
				t.Errorf("replacement producer started before previous producer finished cleanup")
			}
			calls.Add(1)
			close(secondStarted)
			return analysisProducts{Pauses: []PauseCandidate{}}, nil
		})
		res2Ch <- err
	}()

	// Verify replacement has not started yet while first cleanup is blocked.
	select {
	case <-secondStarted:
		t.Fatal("replacement producer should not start before first cleanup exits")
	default:
	}

	close(firstAllowExit)
	if err := <-res2Ch; err != nil {
		t.Fatalf("replacement join failed: %v", err)
	}
	if calls.Load() != 2 {
		t.Fatalf("expected 2 total producer calls, got %d", calls.Load())
	}
}

func TestAnalysisFlight_DifferentProductsIndependent(t *testing.T) {
	q := newAnalysisQueue(nil)
	defer q.stop()

	wfStarted := make(chan struct{})
	pausesStarted := make(chan struct{})
	bothStarted := make(chan struct{})

	go func() {
		<-wfStarted
		<-pausesStarted
		close(bothStarted)
	}()

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, err := q.join(context.Background(), "rev-3|waveform", nil, func(ctx context.Context, _ func(int)) (analysisProducts, error) {
			close(wfStarted)
			<-bothStarted
			return analysisProducts{Waveform: &EditWaveform{}}, nil
		})
		if err != nil {
			t.Errorf("waveform join failed: %v", err)
		}
	}()
	go func() {
		defer wg.Done()
		_, err := q.join(context.Background(), "rev-3|pauses", nil, func(ctx context.Context, _ func(int)) (analysisProducts, error) {
			close(pausesStarted)
			<-bothStarted
			return analysisProducts{Pauses: []PauseCandidate{}}, nil
		})
		if err != nil {
			t.Errorf("pauses join failed: %v", err)
		}
	}()
	wg.Wait()
}
