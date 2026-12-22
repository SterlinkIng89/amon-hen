package backend

import (
	"context"
	"runtime"
	"testing"
	"time"
)

func TestAnalysisLifecycleConstructsNoGoroutinesAndStopsCleanly(t *testing.T) {
	cacheDir := t.TempDir()
	app := NewTestApp(cacheDir)

	before := runtime.NumGoroutine()
	svc := newAnalysisService(app)
	app.analysisService = svc
	app.analysis = svc.queue

	afterConstruct := runtime.NumGoroutine()
	if afterConstruct > before+1 {
		t.Fatalf("expected constructor to avoid spawning background work: before=%d after=%d", before, afterConstruct)
	}

	svc.start()
	// Repeated shutdown must be safe and unblock promptly.
	app.Shutdown(context.Background())
	app.Shutdown(context.Background())
}

func TestAnalysisLifecycleStopEditJobsUnblocksAnalysisFlights(t *testing.T) {
	cacheDir := t.TempDir()
	app := NewTestApp(cacheDir)
	svc := newAnalysisService(app)
	app.analysisService = svc
	app.analysis = svc.queue
	svc.start()

	flightStarted := make(chan struct{})
	flightDone := make(chan error, 1)
	go func() {
		_, err := app.analysis.join(context.Background(), "rev|waveform", nil, func(ctx context.Context, report func(int)) (analysisProducts, error) {
			close(flightStarted)
			<-ctx.Done()
			return analysisProducts{}, ctx.Err()
		})
		flightDone <- err
	}()

	<-flightStarted
	app.stopEditJobs()

	select {
	case err := <-flightDone:
		if err == nil {
			t.Fatalf("expected flight to terminate on stopEditJobs")
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for stopEditJobs to unblock analysis flight")
	}

	app.Shutdown(context.Background())
}
