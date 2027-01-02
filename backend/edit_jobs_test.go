package backend

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

func testEditSource(path string) EditSource {
	return EditSource{
		Path:        path,
		Revision:    "rev-test-1",
		DurationMs:  2 * 60 * 60 * 1000, // two-hour source
		Size:        1024,
		AudioTracks: 1,
		HasOriginal: false,
	}
}

func TestEditJobProgressJSONTags(t *testing.T) {
	p := EditProgress{
		JobID:       "job-1",
		Path:        "C:/videos/rec.mp4",
		Revision:    "rev-1",
		Stage:       "waveform",
		Percent:     42,
		Cancellable: true,
	}
	raw, err := json.Marshal(p)
	if err != nil {
		t.Fatalf("marshal EditProgress: %v", err)
	}
	s := string(raw)
	for _, key := range []string{`"jobId"`, `"path"`, `"revision"`, `"stage"`, `"percent"`, `"cancellable"`} {
		if !strings.Contains(s, key) {
			t.Errorf("EditProgress JSON missing key %s: %s", key, s)
		}
	}
	if strings.Contains(s, `"etaSeconds"`) {
		t.Errorf("EditProgress JSON should omit nil etaSeconds: %s", s)
	}

	eta := 12
	p.EtaSeconds = &eta
	rawWithETA, err := json.Marshal(p)
	if err != nil {
		t.Fatalf("marshal EditProgress with eta: %v", err)
	}
	if !strings.Contains(string(rawWithETA), `"etaSeconds":12`) {
		t.Errorf("EditProgress JSON missing etaSeconds: %s", string(rawWithETA))
	}
}

func TestEditJobCancelIsolatedAndReusable(t *testing.T) {
	app := NewTestApp(t.TempDir())
	srcA := testEditSource("a.mp4")
	srcB := testEditSource("b.mp4")

	startedA := make(chan struct{})
	startedB := make(chan struct{})
	releaseB := make(chan struct{})

	errChA := make(chan error, 1)
	errChB := make(chan error, 1)

	go func() {
		errChA <- app.runEditJob("job-a", srcA, "waveform", func(ctx context.Context, _ func(int)) error {
			close(startedA)
			<-ctx.Done()
			return ctx.Err()
		})
	}()
	go func() {
		errChB <- app.runEditJob("job-b", srcB, "detect", func(ctx context.Context, _ func(int)) error {
			close(startedB)
			select {
			case <-releaseB:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	}()

	<-startedA
	<-startedB

	// Duplicate active ID must be rejected.
	dupErr := app.runEditJob("job-a", srcA, "waveform", func(context.Context, func(int)) error {
		return nil
	})
	if dupErr == nil {
		t.Fatalf("expected duplicate active job ID to be rejected")
	}

	// Cancel job-a; job-b must remain unaffected.
	if err := app.CancelEditJob("job-a"); err != nil {
		t.Fatalf("CancelEditJob(job-a) failed: %v", err)
	}

	if err := <-errChA; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected job-a context.Canceled, got %v", err)
	}

	// Repeated cancel and stale ID return errors and leave no live registrations.
	if err := app.CancelEditJob("job-a"); err == nil {
		t.Fatalf("expected error on repeated cancel of job-a")
	}
	if err := app.CancelEditJob("does-not-exist"); err == nil {
		t.Fatalf("expected error on stale job ID")
	}

	close(releaseB)
	if err := <-errChB; err != nil {
		t.Fatalf("expected job-b to finish cleanly, got %v", err)
	}

	// Reuse IDs after completion must succeed.
	if err := app.runEditJob("job-a", srcA, "render", func(context.Context, func(int)) error {
		return nil
	}); err != nil {
		t.Fatalf("expected job-a ID to be reusable after completion, got %v", err)
	}
}

func TestEditJobPanicLeavesNoRegistration(t *testing.T) {
	app := NewTestApp(t.TempDir())
	src := testEditSource("panic.mp4")

	err := app.runEditJob("job-panic", src, "render", func(context.Context, func(int)) error {
		panic("boom")
	})
	if err == nil || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("expected panic to be returned as error, got %v", err)
	}

	if err := app.CancelEditJob("job-panic"); err == nil {
		t.Fatalf("expected no live registration after panic")
	}

	// Reuse after panic must succeed.
	if err := app.runEditJob("job-panic", src, "verify", func(context.Context, func(int)) error {
		return nil
	}); err != nil {
		t.Fatalf("expected job-panic ID reusable after panic, got %v", err)
	}
}

func TestEditJobTerminalErrorAndStages(t *testing.T) {
	app := NewTestApp(t.TempDir())
	src := testEditSource("stages.mp4")
	wantErr := errors.New("ffmpeg failed")

	for _, stage := range []string{"waveform", "detect", "render", "transfer", "verify", "backup", "commit", "restore"} {
		err := app.runEditJob("stage-"+stage, src, stage, func(context.Context, func(int)) error {
			return wantErr
		})
		if !errors.Is(err, wantErr) {
			t.Fatalf("stage %s: expected %v, got %v", stage, wantErr, err)
		}
	}

	if err := app.runEditJob("bad-stage", src, "unknown", func(context.Context, func(int)) error {
		return nil
	}); err == nil {
		t.Fatalf("expected error for invalid stage")
	}
}

func TestEditJobProgressThrottledAndNoSuccessBeforeCommit(t *testing.T) {
	app := NewTestApp(t.TempDir())
	src := testEditSource("prog.mp4")

	var mu sync.Mutex
	var events []EditProgress
	app.editProgressEmit = func(p EditProgress) {
		mu.Lock()
		events = append(events, p)
		mu.Unlock()
	}

	err := app.runEditJob("job-prog", src, "render", func(ctx context.Context, report func(int)) error {
		for i := 1; i <= 25; i++ {
			report(i * 4)
		}
		time.Sleep(220 * time.Millisecond)
		report(90)

		if err := beginEditCommit(ctx); err != nil {
			return err
		}
		// Inside commit before returning nil, 100 must not be emitted yet.
		report(100)
		return nil
	})
	if err != nil {
		t.Fatalf("runEditJob failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()

	if len(events) == 0 {
		t.Fatalf("expected progress events to be emitted")
	}

	// Render stage should be throttled (initial 0 + at most 1 rapid + 1 after 220ms).
	renderCount := 0
	for _, ev := range events {
		if ev.Stage == "render" {
			renderCount++
		}
		if ev.JobID != "job-prog" || ev.Path != src.Path || ev.Revision != src.Revision {
			t.Fatalf("unexpected event scope: %+v", ev)
		}
	}
	if renderCount > 3 {
		t.Fatalf("expected render events throttled to <=5/s, got %d: %+v", renderCount, events)
	}

	// Verify commit stage emits non-cancellable and final 100% only at the end.
	var commitEvents []EditProgress
	for _, ev := range events {
		if ev.Stage == "commit" {
			commitEvents = append(commitEvents, ev)
		}
	}
	if len(commitEvents) < 2 {
		t.Fatalf("expected commit start and completion events, got %+v", commitEvents)
	}
	if commitEvents[0].Cancellable {
		t.Fatalf("commit stage must be non-cancellable, got %+v", commitEvents[0])
	}
	if commitEvents[0].Percent >= 100 {
		t.Fatalf("commit must not announce 100%% before returning nil, got %+v", commitEvents[0])
	}
	last := commitEvents[len(commitEvents)-1]
	if last.Percent != 100 || last.Cancellable {
		t.Fatalf("expected final commit event 100%% non-cancellable, got %+v", last)
	}
}

func TestEditCommitBarrierRejectsPendingCancel(t *testing.T) {
	app := NewTestApp(t.TempDir())
	src := testEditSource("barrier-before.mp4")

	ready := make(chan struct{})
	proceed := make(chan struct{})
	errCh := make(chan error, 1)

	go func() {
		errCh <- app.runEditJob("job-before", src, "backup", func(ctx context.Context, _ func(int)) error {
			close(ready)
			<-proceed
			return beginEditCommit(ctx)
		})
	}()

	<-ready
	if err := app.CancelEditJob("job-before"); err != nil {
		t.Fatalf("CancelEditJob before barrier failed: %v", err)
	}
	close(proceed)

	if err := <-errCh; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected beginEditCommit to reject pending cancel with context.Canceled, got %v", err)
	}
}

func TestEditCommitBarrierBlocksCancelAfterCommitStarts(t *testing.T) {
	app := NewTestApp(t.TempDir())
	src := testEditSource("barrier-after.mp4")

	inCommit := make(chan struct{})
	release := make(chan struct{})
	errCh := make(chan error, 1)

	go func() {
		errCh <- app.runEditJob("job-after", src, "backup", func(ctx context.Context, _ func(int)) error {
			if err := beginEditCommit(ctx); err != nil {
				return err
			}
			close(inCommit)
			<-release
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return nil
		})
	}()

	<-inCommit
	if err := app.CancelEditJob("job-after"); err == nil {
		t.Fatalf("expected cancel after commit barrier to fail")
	}

	close(release)
	if err := <-errCh; err != nil {
		t.Fatalf("expected protected commit section to complete cleanly, got %v", err)
	}
}

func TestEditJobShutdownCancelsWorkAndWaitsForCommit(t *testing.T) {
	app := NewTestApp(t.TempDir())
	srcRender := testEditSource("shutdown-render.mp4")
	srcCommit := testEditSource("shutdown-commit.mp4")

	renderStarted := make(chan struct{})
	commitStarted := make(chan struct{})
	releaseCommit := make(chan struct{})

	renderErrCh := make(chan error, 1)
	commitErrCh := make(chan error, 1)

	go func() {
		renderErrCh <- app.runEditJob("render-job", srcRender, "render", func(ctx context.Context, _ func(int)) error {
			close(renderStarted)
			<-ctx.Done()
			return ctx.Err()
		})
	}()
	go func() {
		commitErrCh <- app.runEditJob("commit-job", srcCommit, "backup", func(ctx context.Context, _ func(int)) error {
			if err := beginEditCommit(ctx); err != nil {
				return err
			}
			close(commitStarted)
			<-releaseCommit
			return nil
		})
	}()

	<-renderStarted
	<-commitStarted

	shutdownDone := make(chan struct{})
	go func() {
		app.Shutdown(context.Background())
		close(shutdownDone)
	}()

	// Render job should be canceled promptly even while commit is still running.
	select {
	case err := <-renderErrCh:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected render-job canceled on shutdown, got %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for render-job cancellation on shutdown")
	}

	// Shutdown must wait for the protected commit section.
	select {
	case <-shutdownDone:
		t.Fatalf("Shutdown returned before protected commit section finished")
	case <-time.After(100 * time.Millisecond):
	}

	close(releaseCommit)

	select {
	case <-shutdownDone:
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for Shutdown to finish after commit released")
	}

	if err := <-commitErrCh; err != nil {
		t.Fatalf("expected commit-job to finish cleanly, got %v", err)
	}

	// New jobs after shutdown must be rejected.
	if err := app.runEditJob("post-shutdown", srcRender, "waveform", func(context.Context, func(int)) error {
		return nil
	}); err == nil {
		t.Fatalf("expected error starting edit job after shutdown")
	}
}

func TestEditJobTransferStageIsCancellable(t *testing.T) {
	if !isValidEditStage("transfer") {
		t.Fatalf("expected transfer to be a valid edit stage")
	}

	app := NewTestApp(t.TempDir())
	src := testEditSource("transfer.mp4")

	started := make(chan struct{})
	errCh := make(chan error, 1)
	go func() {
		errCh <- app.runEditJob("job-transfer", src, "transfer", func(ctx context.Context, _ func(int)) error {
			close(started)
			<-ctx.Done()
			return ctx.Err()
		})
	}()

	<-started
	if err := app.CancelEditJob("job-transfer"); err != nil {
		t.Fatalf("expected transfer stage to be cancellable, got %v", err)
	}
	if err := <-errCh; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled for transfer job, got %v", err)
	}
}

func TestEditJobETASmoothingAndStageReset(t *testing.T) {
	app := NewTestApp(t.TempDir())
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	entry := &editJobEntry{
		app:         app,
		id:          "job-eta",
		path:        "eta.mp4",
		revision:    "rev-1",
		cancellable: true,
		now:         func() time.Time { return now },
	}

	// Initial event at 0% has no ETA.
	p, ok := app.snapshotEditProgressLocked(entry, "render", 0, true)
	if !ok || p.EtaSeconds != nil {
		t.Fatalf("expected nil ETA at initial 0%%, got ok=%v eta=%v", ok, p.EtaSeconds)
	}

	// Warm-up: percent < 2 after 5s still omits ETA.
	now = now.Add(5 * time.Second)
	p, ok = app.snapshotEditProgressLocked(entry, "render", 1, false)
	if !ok || p.EtaSeconds != nil {
		t.Fatalf("expected nil ETA when percent < 2, got ok=%v eta=%v", ok, p.EtaSeconds)
	}

	// Reset and check warm-up: elapsed < 2s with percent >= 2 still omits ETA.
	p, ok = app.snapshotEditProgressLocked(entry, "detect", 0, true)
	if !ok || p.EtaSeconds != nil {
		t.Fatalf("expected nil ETA on stage reset, got ok=%v eta=%v", ok, p.EtaSeconds)
	}
	now = now.Add(1 * time.Second)
	p, ok = app.snapshotEditProgressLocked(entry, "detect", 10, false)
	if !ok || p.EtaSeconds != nil {
		t.Fatalf("expected nil ETA during <2s warm-up, got ok=%v eta=%v", ok, p.EtaSeconds)
	}

	// Start slow render stage: 20% at 10s -> rate = 2.0 %/s, ETA = 40s.
	p, ok = app.snapshotEditProgressLocked(entry, "render", 0, true)
	if !ok || p.EtaSeconds != nil {
		t.Fatalf("expected nil ETA on render start, got ok=%v eta=%v", ok, p.EtaSeconds)
	}
	now = now.Add(10 * time.Second)
	p, ok = app.snapshotEditProgressLocked(entry, "render", 20, false)
	if !ok || p.EtaSeconds == nil || *p.EtaSeconds != 40 {
		t.Fatalf("expected ETA 40s for render at 20%%/10s, got ok=%v eta=%v", ok, p.EtaSeconds)
	}

	// EMA smoothing: 40% at 12s -> instantRate = 40/12, smoothed = 0.25*(40/12) + 0.75*2 = 7/3, ETA = 60/(7/3) = 26s.
	now = now.Add(2 * time.Second)
	p, ok = app.snapshotEditProgressLocked(entry, "render", 40, false)
	if !ok || p.EtaSeconds == nil || *p.EtaSeconds != 26 {
		t.Fatalf("expected smoothed ETA 26s, got ok=%v eta=%v", ok, p.EtaSeconds)
	}

	// Transition to transfer resets timer and rate so slow render does not pollute transfer ETA.
	p, ok = app.snapshotEditProgressLocked(entry, "transfer", 0, true)
	if !ok || p.EtaSeconds != nil {
		t.Fatalf("expected nil ETA on transfer reset, got ok=%v eta=%v", ok, p.EtaSeconds)
	}
	now = now.Add(2 * time.Second)
	p, ok = app.snapshotEditProgressLocked(entry, "transfer", 50, false)
	if !ok || p.EtaSeconds == nil || *p.EtaSeconds != 2 {
		t.Fatalf("expected ETA 2s for fast transfer (50%%/2s), got ok=%v eta=%v", ok, p.EtaSeconds)
	}

	// Completion on linear stage reports ETA 0.
	now = now.Add(1 * time.Second)
	p, ok = app.snapshotEditProgressLocked(entry, "transfer", 100, false)
	if !ok || p.EtaSeconds == nil || *p.EtaSeconds != 0 {
		t.Fatalf("expected ETA 0s at 100%%, got ok=%v eta=%v", ok, p.EtaSeconds)
	}

	// Non-linear stages always omit ETA.
	for _, stage := range []string{"verify", "backup", "commit"} {
		p, ok = app.snapshotEditProgressLocked(entry, stage, 50, true)
		if !ok || p.EtaSeconds != nil {
			t.Fatalf("expected nil ETA for non-linear stage %s, got ok=%v eta=%v", stage, ok, p.EtaSeconds)
		}
		now = now.Add(5 * time.Second)
		p, ok = app.snapshotEditProgressLocked(entry, stage, 80, false)
		if !ok || p.EtaSeconds != nil {
			t.Fatalf("expected nil ETA for non-linear stage %s after elapsed, got ok=%v eta=%v", stage, ok, p.EtaSeconds)
		}
	}
}
