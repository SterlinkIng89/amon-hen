package backend

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func makeGrayFrame(value byte) []byte {
	buf := make([]byte, editPauseFrameSize)
	for i := range buf {
		buf[i] = value
	}
	return buf
}

func makePatternedFrame(seed byte) []byte {
	buf := make([]byte, editPauseFrameSize)
	for i := range buf {
		buf[i] = byte((i*31 + int(seed)*17) % 256)
	}
	return buf
}

func cloneFrameWithBoxChange(base []byte, boxW, boxH int, newVal byte) []byte {
	out := make([]byte, len(base))
	copy(out, base)
	for y := 0; y < boxH && y < editPauseHeight; y++ {
		for x := 0; x < boxW && x < editPauseWidth; x++ {
			out[y*editPauseWidth+x] = newVal
		}
	}
	return out
}

func TestPauseCandidateJSONContract(t *testing.T) {
	c := PauseCandidate{
		ID:      "pause-abc123",
		Reason:  "low-motion",
		StartMs: 2700000,
		EndMs:   4500000,
	}

	raw, err := json.Marshal(c)
	if err != nil {
		t.Fatalf("marshal PauseCandidate: %v", err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal PauseCandidate JSON: %v", err)
	}

	expectedKeys := []string{"id", "reason", "startMs", "endMs"}
	if len(decoded) != len(expectedKeys) {
		t.Fatalf("expected %d JSON keys, got %d: %s", len(expectedKeys), len(decoded), string(raw))
	}
	for _, k := range expectedKeys {
		if _, ok := decoded[k]; !ok {
			t.Fatalf("missing JSON key %q in %s", k, string(raw))
		}
	}
	if decoded["id"] != "pause-abc123" || decoded["reason"] != "low-motion" {
		t.Fatalf("unexpected string fields: %v", decoded)
	}
	if decoded["startMs"] != float64(2700000) || decoded["endMs"] != float64(4500000) {
		t.Fatalf("unexpected range fields: %v", decoded)
	}
}

func TestEditPauseScoringTwoHourSeriesWithMenu(t *testing.T) {
	const (
		totalSeconds = 2 * 60 * 60
		pauseStart   = 45 * 60
		pauseEnd     = 75 * 60
		revision     = "rev-two-hour"
	)

	runScenario := func(rev string) []PauseCandidate {
		tracker := newPauseRunTracker(rev, int64(totalSeconds)*1000)
		stillDiff := editPauseFrameDiff{meanDiff: 0.2, changedFrac: 0.0}
		movingDiff := editPauseFrameDiff{meanDiff: 18.0, changedFrac: 0.45}
		for sec := 0; sec < totalSeconds; sec++ {
			ts := int64(sec) * 1000
			if sec > pauseStart && sec < pauseEnd {
				tracker.addSample(ts, false, stillDiff, stillDiff)
			} else {
				tracker.addSample(ts, false, movingDiff, movingDiff)
			}
		}
		return tracker.finish()
	}

	candidates := runScenario(revision)
	if len(candidates) != 1 {
		t.Fatalf("expected 1 pause candidate, got %d: %+v", len(candidates), candidates)
	}

	got := candidates[0]
	if got.Reason != editPauseReasonLowMotion {
		t.Fatalf("expected reason %q, got %q", editPauseReasonLowMotion, got.Reason)
	}
	wantStart := int64(pauseStart) * 1000
	wantEnd := int64(pauseEnd) * 1000
	if absInt64(got.StartMs-wantStart) > 2000 {
		t.Fatalf("expected startMs near %d, got %d", wantStart, got.StartMs)
	}
	if absInt64(got.EndMs-wantEnd) > 2000 {
		t.Fatalf("expected endMs near %d, got %d", wantEnd, got.EndMs)
	}
	if got.ID == "" {
		t.Fatalf("expected stable non-empty candidate ID")
	}

	candidates2 := runScenario(revision)
	if len(candidates2) != 1 || candidates2[0].ID != got.ID {
		t.Fatalf("expected stable ID %q, got %+v", got.ID, candidates2)
	}

	candidates3 := runScenario("rev-other")
	if len(candidates3) != 1 || candidates3[0].ID == got.ID {
		t.Fatalf("expected different ID for different revision, both were %q", got.ID)
	}
}

func TestEditPauseShortLoadingScreenExcluded(t *testing.T) {
	// 119 seconds of static non-black frame must NOT trigger (min is 120s).
	totalSec := 200
	tracker := newPauseRunTracker("rev-short-load", int64(totalSec)*1000)
	still := editPauseFrameDiff{meanDiff: 0.1, changedFrac: 0.0}
	moving := editPauseFrameDiff{meanDiff: 20.0, changedFrac: 0.5}

	for sec := 0; sec < totalSec; sec++ {
		ts := int64(sec) * 1000
		if sec >= 10 && sec < 129 { // 119 seconds
			if sec == 10 {
				tracker.addSample(ts, false, moving, moving)
			} else {
				tracker.addSample(ts, false, still, still)
			}
		} else {
			tracker.addSample(ts, false, moving, moving)
		}
	}

	got := tracker.finish()
	if len(got) != 0 {
		t.Fatalf("expected no candidates for 119s static loading screen, got %+v", got)
	}
}

func TestEditPauseBlackFramesExcluded(t *testing.T) {
	// A 5-minute pure-black run must never be returned as automatic evidence.
	totalSec := 360
	tracker := newPauseRunTracker("rev-black", int64(totalSec)*1000)
	still := editPauseFrameDiff{meanDiff: 0.0, changedFrac: 0.0}

	for sec := 0; sec < totalSec; sec++ {
		tracker.addSample(int64(sec)*1000, true, still, still)
	}

	got := tracker.finish()
	if len(got) != 0 {
		t.Fatalf("expected no candidates for black-only frames, got %+v", got)
	}

	blackFrame := makeGrayFrame(4)
	if !isBlackPauseFrame(blackFrame) {
		t.Fatalf("expected dark uniform frame to be classified as black")
	}
	litFrame := makePatternedFrame(1)
	if isBlackPauseFrame(litFrame) {
		t.Fatalf("expected patterned frame not to be classified as black")
	}
}

func TestEditPauseQuietMovingGameplayExcluded(t *testing.T) {
	// Subtle camera/character motion throughout a 5-minute quiet segment must not trigger.
	totalSec := 300
	tracker := newPauseRunTracker("rev-moving", int64(totalSec)*1000)
	quietMotion := editPauseFrameDiff{meanDiff: 4.5, changedFrac: 0.08}

	for sec := 0; sec < totalSec; sec++ {
		tracker.addSample(int64(sec)*1000, false, quietMotion, quietMotion)
	}

	got := tracker.finish()
	if len(got) != 0 {
		t.Fatalf("expected no candidates for quiet moving gameplay, got %+v", got)
	}
}

func TestEditPauseBriefCursorMotionTolerated(t *testing.T) {
	// Small cursor movement on a still menu frame stays well within thresholds.
	base := makePatternedFrame(7)
	withCursor := cloneFrameWithBoxChange(base, 6, 6, 255)
	diff := comparePauseFrames(base, withCursor)
	if !isLowMotionDiff(diff, editPauseAdjacentDiffMax, editPauseChangedFracMax) {
		t.Fatalf("expected small cursor motion to be tolerated, got %+v", diff)
	}

	// Build a 150s raw frame stream at 5s interval containing small cursor moves.
	var stream bytes.Buffer
	for sec := 0; sec < 150; sec += 5 {
		if sec%10 == 0 {
			stream.Write(withCursor)
		} else {
			stream.Write(base)
		}
	}

	got, err := scorePauseFrameStream(context.Background(), &stream, "rev-cursor", 150_000, nil)
	if err != nil {
		t.Fatalf("scorePauseFrameStream error: %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("expected 1 unbroken candidate across brief cursor motion, got %+v", got)
	}
	if got[0].StartMs != 0 || got[0].EndMs != 150_000 {
		t.Fatalf("expected [0, 150000], got [%d, %d]", got[0].StartMs, got[0].EndMs)
	}
}

func TestEditPauseSustainedSceneChangeSplitsRuns(t *testing.T) {
	baseA := makePatternedFrame(1)
	baseB := makePatternedFrame(42)
	var stream bytes.Buffer

	// 130s menu A + 5s distinct scene B + 130s menu A at 5s sample interval = 2 separate candidates.
	for sec := 0; sec < 265; sec += 5 {
		if sec == 130 {
			stream.Write(baseB)
		} else {
			stream.Write(baseA)
		}
	}

	got, err := scorePauseFrameStream(context.Background(), &stream, "rev-split", 265_000, nil)
	if err != nil {
		t.Fatalf("scorePauseFrameStream error: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 split candidates, got %d: %+v", len(got), got)
	}
	if got[0].StartMs != 0 || got[0].EndMs != 130_000 {
		t.Fatalf("expected first candidate [0, 130000], got [%d, %d]", got[0].StartMs, got[0].EndMs)
	}
	if got[1].StartMs != 135_000 || got[1].EndMs != 265_000 {
		t.Fatalf("expected second candidate [135000, 265000], got [%d, %d]", got[1].StartMs, got[1].EndMs)
	}
}

func TestEditPauseEndOfFileTrailingPauseClamped(t *testing.T) {
	moving := editPauseFrameDiff{meanDiff: 15.0, changedFrac: 0.4}
	still := editPauseFrameDiff{meanDiff: 0.1, changedFrac: 0.0}
	// Non-multiple of 1000ms duration to verify clamping.
	durationMs := int64(180_400)
	tracker := newPauseRunTracker("rev-eof", durationMs)

	for sec := 0; sec < 181; sec++ {
		ts := int64(sec) * 1000
		if sec >= 30 {
			if sec == 30 {
				tracker.addSample(ts, false, moving, moving)
			} else {
				tracker.addSample(ts, false, still, still)
			}
		} else {
			tracker.addSample(ts, false, moving, moving)
		}
	}

	got := tracker.finish()
	if len(got) != 1 {
		t.Fatalf("expected 1 trailing pause candidate, got %+v", got)
	}
	if got[0].EndMs != durationMs {
		t.Fatalf("expected endMs clamped to %d, got %d", durationMs, got[0].EndMs)
	}
	if got[0].StartMs != 30_000 {
		t.Fatalf("expected startMs 30000, got %d", got[0].StartMs)
	}
}

func TestEditPauseCancellationReturnsNoPartialDecisions(t *testing.T) {
	base := makePatternedFrame(3)
	var stream bytes.Buffer
	// 200s of still frames (would otherwise produce a candidate).
	for sec := 0; sec < 200; sec++ {
		stream.Write(base)
	}

	ctx, cancel := context.WithCancel(context.Background())
	var calls int
	got, err := scorePauseFrameStream(ctx, &stream, "rev-cancel", 200_000, func(pct int) {
		calls++
		if pct >= 50 {
			cancel()
		}
	})
	if err == nil {
		t.Fatalf("expected cancellation error, got nil (candidates: %+v)", got)
	}
	if len(got) != 0 {
		t.Fatalf("expected no partial candidates on cancel, got %+v", got)
	}
	if calls == 0 {
		t.Fatalf("expected progress callback to be invoked before cancellation")
	}
}

func TestDetectEditPausesWithShortFFmpegFixture(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}

	tmpDir := t.TempDir()
	videoPath := filepath.Join(tmpDir, "still_with_tone.mp4")

	// Generate a tiny 3-second disposable fixture with a visible color frame and continuous audio tone.
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx,
		"ffmpeg", "-y",
		"-f", "lavfi", "-i", "testsrc=duration=3:size=160x90:rate=5",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=3",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-shortest",
		videoPath,
	)
	hideWindow(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("failed to create fixture: %v\n%s", err, string(out))
	}

	info, err := os.Stat(videoPath)
	if err != nil {
		t.Fatalf("stat fixture: %v", err)
	}

	app := &App{}
	src := EditSource{
		Path:        videoPath,
		Revision:    editSourceRevision(videoPath, info.Size(), info.ModTime().UnixNano()),
		DurationMs:  3000,
		Size:        info.Size(),
		AudioTracks: 1,
	}

	var lastPct int
	var progressCount int
	got, err := app.detectEditPauses(ctx, src, func(pct int) {
		if pct < lastPct {
			t.Errorf("progress went backwards: %d -> %d", lastPct, pct)
		}
		lastPct = pct
		progressCount++
	})
	if err != nil {
		t.Fatalf("detectEditPauses error: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("expected 0 candidates for 3s fixture, got %+v", got)
	}
	if progressCount == 0 || lastPct != 100 {
		t.Fatalf("expected progress ending at 100, got count=%d lastPct=%d", progressCount, lastPct)
	}

	// Verify cancelling context returns error and no partial results.
	canceledCtx, cancelNow := context.WithCancel(context.Background())
	cancelNow()
	gotCancel, err := app.detectEditPauses(canceledCtx, src, nil)
	if err == nil {
		t.Fatalf("expected error on canceled context")
	}
	if len(gotCancel) != 0 {
		t.Fatalf("expected no candidates on canceled context, got %+v", gotCancel)
	}
}

func absInt64(v int64) int64 {
	if v < 0 {
		return -v
	}
	return v
}

func TestDetectEditPausesSkipsBelowTwoMinutesWithoutThumbSem(t *testing.T) {
	sem := make(chan struct{}, 1)
	sem <- struct{}{} // occupy only slot to prove no worker slot is acquired
	app := &App{
		cacheDir: t.TempDir(),
		thumbSem: sem,
	}
	src := EditSource{
		Path:       filepath.Join(t.TempDir(), "does-not-exist.mp4"),
		Revision:   "rev-119999",
		DurationMs: editPauseMinDurationMs - 1,
	}

	var gotPct int
	var pctCalls int
	got, err := app.detectEditPauses(context.Background(), src, func(pct int) {
		gotPct = pct
		pctCalls++
	})
	if err != nil {
		t.Fatalf("expected nil error for 119999ms source, got %v", err)
	}
	if got == nil || len(got) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", got)
	}
	if pctCalls != 1 || gotPct != 100 {
		t.Fatalf("expected single progress(100), got count=%d pct=%d", pctCalls, gotPct)
	}
}

func TestDetectEditPausesCacheHitSkipsThumbSemAndDecode(t *testing.T) {
	cacheDir := t.TempDir()
	sem := make(chan struct{}, 1)
	sem <- struct{}{} // occupy only slot to prove hits skip thumbSem
	app := &App{
		cacheDir: cacheDir,
		thumbSem: sem,
	}

	src := EditSource{
		Path:       filepath.Join(t.TempDir(), "missing-video.mp4"),
		Revision:   "rev-cache-hit",
		DurationMs: 300_000,
	}
	want := []PauseCandidate{{
		ID:      formatPauseCandidateID(src.Revision, 10_000, 150_000),
		Reason:  editPauseReasonLowMotion,
		StartMs: 10_000,
		EndMs:   150_000,
	}}
	if err := writePauseCache(context.Background(), cacheDir, src, want); err != nil {
		t.Fatalf("seed cache: %v", err)
	}

	var gotPct int
	got, err := app.detectEditPauses(context.Background(), src, func(pct int) {
		gotPct = pct
	})
	if err != nil {
		t.Fatalf("expected cache hit without error, got %v", err)
	}
	if len(got) != 1 || got[0] != want[0] {
		t.Fatalf("cache hit mismatch: want %+v, got %+v", want, got)
	}
	if gotPct != 100 {
		t.Fatalf("expected progress(100) on cache hit, got %d", gotPct)
	}

	// Valid empty list is also a cache hit without acquiring thumbSem or decoding.
	emptySrc := EditSource{
		Path:       filepath.Join(t.TempDir(), "missing-empty.mp4"),
		Revision:   "rev-cache-hit-empty",
		DurationMs: 300_000,
	}
	if err := writePauseCache(context.Background(), cacheDir, emptySrc, []PauseCandidate{}); err != nil {
		t.Fatalf("seed empty cache: %v", err)
	}
	gotEmpty, err := app.detectEditPauses(context.Background(), emptySrc, nil)
	if err != nil {
		t.Fatalf("expected empty cache hit without error, got %v", err)
	}
	if gotEmpty == nil || len(gotEmpty) != 0 {
		t.Fatalf("expected non-nil empty slice on hit, got %#v", gotEmpty)
	}
}

func TestEditPauseRejectsPartialFrameAndZeroFrames(t *testing.T) {
	partial := make([]byte, editPauseFrameSize-1)
	if _, err := scorePauseFrameStream(context.Background(), bytes.NewReader(partial), "rev-partial", 120_000, nil); err == nil {
		t.Fatalf("expected error on partial frame")
	}

	if _, err := scorePauseFrameStream(context.Background(), bytes.NewReader(nil), "rev-zero", editPauseMinDurationMs, nil); err == nil {
		t.Fatalf("expected error on zero decoded frames for eligible video")
	}
}

func generateTwoMinuteTestVideo(t *testing.T, path string) EditSource {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx,
		"ffmpeg", "-y",
		"-f", "lavfi", "-i", "color=c=0x406080:s=160x90:r=1:d=120",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		path,
	)
	hideWindow(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("failed to create 120s fixture: %v\n%s", err, string(out))
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat 120s fixture: %v", err)
	}
	canon, err := canonicalizePath(path)
	if err != nil {
		t.Fatalf("canonicalize 120s fixture: %v", err)
	}
	return EditSource{
		Path:       canon,
		Revision:   editSourceRevision(canon, info.Size(), info.ModTime().UnixNano()),
		DurationMs: editPauseMinDurationMs,
		Size:       info.Size(),
	}
}

func TestDetectEditPausesTwoMinuteCachesAcrossRestart(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	tmpDir := t.TempDir()
	libDir := filepath.Join(tmpDir, "library")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatalf("mkdir library: %v", err)
	}

	videoPath := filepath.Join(libDir, "two_min.mp4")
	src := generateTwoMinuteTestVideo(t, videoPath)

	app1 := NewTestApp(tmpDir)
	app1.cacheDir = cacheDir
	app1.config.Folders = []string{libDir}

	first, err := app1.detectEditPauses(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("first detectEditPauses failed: %v", err)
	}
	if len(first) != 1 {
		t.Fatalf("expected 1 pause candidate for 120s static clip, got %+v", first)
	}

	// Simulate app restart with a fresh App sharing the same cacheDir and occupied thumbSem.
	sem := make(chan struct{}, 1)
	sem <- struct{}{}
	app2 := NewTestApp(tmpDir)
	app2.cacheDir = cacheDir
	app2.config.Folders = []string{libDir}
	app2.thumbSem = sem

	second, err := app2.detectEditPauses(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("second detectEditPauses (cache hit) failed: %v", err)
	}
	if len(second) != len(first) || second[0] != first[0] {
		t.Fatalf("expected identical cached candidate after restart: first=%+v second=%+v", first, second)
	}
}

func TestDetectEditPausesStaleAndCanceledDoNotPublishCache(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	tmpDir := t.TempDir()
	libDir := filepath.Join(tmpDir, "library")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatalf("mkdir library: %v", err)
	}

	// Case 1: Source revision changes mid-analysis.
	stalePath := filepath.Join(libDir, "stale_two_min.mp4")
	staleSrc := generateTwoMinuteTestVideo(t, stalePath)
	app := NewTestApp(tmpDir)
	app.cacheDir = cacheDir
	app.config.Folders = []string{libDir}

	modified := false
	_, err := app.detectEditPauses(context.Background(), staleSrc, func(pct int) {
		if !modified && pct >= 1 {
			modified = true
			newTime := time.Now().Add(10 * time.Second)
			if err := os.Chtimes(stalePath, newTime, newTime); err != nil {
				t.Errorf("chtimes stale fixture: %v", err)
			}
		}
	})
	if err == nil || !strings.Contains(err.Error(), "stale") {
		t.Fatalf("expected stale revision error, got: %v", err)
	}
	if _, ok := readPauseCache(cacheDir, staleSrc); ok {
		t.Fatalf("stale analysis must not publish cache entry")
	}

	// Case 2: Canceled mid-analysis.
	cancelPath := filepath.Join(libDir, "cancel_two_min.mp4")
	cancelSrc := generateTwoMinuteTestVideo(t, cancelPath)
	ctx, cancel := context.WithCancel(context.Background())
	_, err = app.detectEditPauses(ctx, cancelSrc, func(pct int) {
		if pct >= 1 {
			cancel()
		}
	})
	if err == nil {
		t.Fatalf("expected cancellation error, got nil")
	}
	if _, ok := readPauseCache(cacheDir, cancelSrc); ok {
		t.Fatalf("canceled analysis must not publish cache entry")
	}
}

func TestEditPauseSparseSamplesUseRealGaps(t *testing.T) {
	const (
		stepMs     = int64(4000)
		numSamples = 40
		durationMs = int64(numSamples) * stepMs // 160_000 ms
	)
	tracker := newPauseRunTracker("rev-sparse", durationMs)
	still := editPauseFrameDiff{meanDiff: 0.1, changedFrac: 0.0}

	for i := 0; i < numSamples; i++ {
		ts := int64(i) * stepMs
		tracker.addSample(ts, false, still, still)
	}

	got := tracker.finish()
	if len(got) != 1 {
		t.Fatalf("expected 1 candidate for sparse 40x4s still run, got %+v", got)
	}
	wantStart := int64(0)
	wantEnd := durationMs // clamped to source duration
	if got[0].StartMs != wantStart || got[0].EndMs != wantEnd {
		t.Fatalf("expected [%d, %d], got [%d, %d]", wantStart, wantEnd, got[0].StartMs, got[0].EndMs)
	}
	if got[0].EndMs-got[0].StartMs < editPauseMinDurationMs {
		t.Fatalf("expected duration >= %d, got %d", editPauseMinDurationMs, got[0].EndMs-got[0].StartMs)
	}
}

func TestEditPauseSparseSceneChangeClosesImmediately(t *testing.T) {
	const (
		stepMs     = int64(4000)
		durationMs = int64(320_000)
	)
	tracker := newPauseRunTracker("rev-sparse-split", durationMs)
	still := editPauseFrameDiff{meanDiff: 0.1, changedFrac: 0.0}
	moving := editPauseFrameDiff{meanDiff: 18.0, changedFrac: 0.45}

	// Still run from t=0 to t=132s (34 samples: 0, 4s, ..., 132s).
	for ts := int64(0); ts <= 132_000; ts += stepMs {
		tracker.addSample(ts, false, still, still)
	}
	// Scene B starts at t=136s: first significant change closes [0, 136_000] immediately.
	tracker.addSample(136_000, false, moving, moving) // changeStreak=1 -> closes [0, 136_000]
	tracker.addSample(140_000, false, still, moving)  // restarts run at 136_000

	// Still on scene B through t=280s.
	for ts := int64(144_000); ts <= 280_000; ts += stepMs {
		tracker.addSample(ts, false, still, still)
	}

	got := tracker.finish()
	if len(got) != 2 {
		t.Fatalf("expected 2 split candidates on sparse stream, got %d: %+v", len(got), got)
	}
	if got[0].StartMs != 0 || got[0].EndMs != 136_000 {
		t.Fatalf("expected first candidate [0, 136000], got [%d, %d]", got[0].StartMs, got[0].EndMs)
	}
	if got[1].StartMs != 136_000 || got[1].EndMs != 284_000 {
		t.Fatalf("expected second candidate [136000, 284000], got [%d, %d]", got[1].StartMs, got[1].EndMs)
	}
}

func TestScorePauseFramesTimedMatchesUniformStream(t *testing.T) {
	base := makePatternedFrame(7)
	withCursor := cloneFrameWithBoxChange(base, 6, 6, 255)

	var stream bytes.Buffer
	const numFrames = 30
	const durationMs = numFrames * editPauseSampleIntervalMs // 150_000
	timestamps := make([]int64, 0, numFrames)
	for i := 0; i < numFrames; i++ {
		if i%3 == 0 {
			stream.Write(withCursor)
		} else {
			stream.Write(base)
		}
		timestamps = append(timestamps, int64(i)*editPauseSampleIntervalMs)
	}
	raw := stream.Bytes()

	want, err := scorePauseFrameStream(context.Background(), bytes.NewReader(raw), "rev-cursor", durationMs, nil)
	if err != nil {
		t.Fatalf("scorePauseFrameStream error: %v", err)
	}
	got, err := scorePauseFramesTimed(context.Background(), bytes.NewReader(raw), "rev-cursor", durationMs, timestamps, nil)
	if err != nil {
		t.Fatalf("scorePauseFramesTimed error: %v", err)
	}
	if len(got) != len(want) {
		t.Fatalf("length mismatch: got %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("candidate %d mismatch: got %+v, want %+v", i, got[i], want[i])
		}
	}
}

func TestScorePauseFramesTimedThinsDenseSamples(t *testing.T) {
	base := makePatternedFrame(11)
	noise := makePatternedFrame(88)

	// 150s at 250ms spacing = 600 frames. Every 1000ms frame is base;
	// intermediate 250/500/750ms frames are noise that must be ignored by thinning.
	var stream bytes.Buffer
	timestamps := make([]int64, 0, 600)
	for i := 0; i < 600; i++ {
		ts := int64(i) * 250
		if ts%1000 == 0 {
			stream.Write(base)
		} else {
			stream.Write(noise)
		}
		timestamps = append(timestamps, ts)
	}

	got, err := scorePauseFramesTimed(context.Background(), bytes.NewReader(stream.Bytes()), "rev-dense", 150_000, timestamps, nil)
	if err != nil {
		t.Fatalf("scorePauseFramesTimed error: %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("expected 1 unbroken candidate after thinning, got %+v", got)
	}
	if got[0].StartMs != 0 || got[0].EndMs != 150_000 {
		t.Fatalf("expected [0, 150000], got [%d, %d]", got[0].StartMs, got[0].EndMs)
	}
}

func TestScorePauseFramesTimedErrorsOnShortStream(t *testing.T) {
	base := makePatternedFrame(5)
	var stream bytes.Buffer
	stream.Write(base)
	stream.Write(base)
	timestamps := []int64{0, 1000, 2000}

	if _, err := scorePauseFramesTimed(context.Background(), bytes.NewReader(stream.Bytes()), "rev-short", 3000, timestamps, nil); err == nil {
		t.Fatalf("expected error on short stream")
	}
}

func TestScorePauseFramesTimedErrorsOnTrailingData(t *testing.T) {
	base := makePatternedFrame(5)
	var stream bytes.Buffer
	stream.Write(base)
	stream.Write(base)
	stream.Write(base)
	timestamps := []int64{0, 1000}

	if _, err := scorePauseFramesTimed(context.Background(), bytes.NewReader(stream.Bytes()), "rev-trail", 2000, timestamps, nil); err == nil {
		t.Fatalf("expected error on trailing data")
	}
}

func TestBuildSparsePauseArgs(t *testing.T) {
	got := buildSparsePauseArgs("video.mp4")
	want := []string{
		"-v", "info",
		"-nostdin",
		"-hwaccel", "auto",
		"-skip_frame", "nokey",
		"-i", "video.mp4",
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-fps_mode", "passthrough",
		"-vf", "scale=160:90,format=gray,showinfo",
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	}
	if len(got) != len(want) {
		t.Fatalf("length mismatch: got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("arg[%d] mismatch: got %q, want %q (full: %v)", i, got[i], want[i], got)
		}
	}
}

func TestBuildLegacyPauseArgs(t *testing.T) {
	got := buildLegacyPauseArgs("video.mp4")
	want := []string{
		"-v", "error",
		"-nostdin",
		"-i", "video.mp4",
		"-map", "0:v:0",
		"-an", "-sn", "-dn",
		"-vf", "fps=1/5,scale=160:90,format=gray",
		"-f", "rawvideo",
		"-pix_fmt", "gray",
		"pipe:1",
	}
	if len(got) != len(want) {
		t.Fatalf("length mismatch: got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("arg[%d] mismatch: got %q, want %q (full: %v)", i, got[i], want[i], got)
		}
	}
}

func generatePauseFixtureVideo(t *testing.T, path string, gop int) EditSource {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	// 150s static solid color + 90s moving testsrc = 240s total at 30fps.
	cmd := exec.CommandContext(ctx,
		"ffmpeg", "-y", "-v", "error",
		"-f", "lavfi", "-i", "color=c=0x406080:s=160x90:r=30:d=150",
		"-f", "lavfi", "-i", "testsrc=s=160x90:r=30:d=90",
		"-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
		"-map", "[v]",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-g", strconv.Itoa(gop), "-keyint_min", strconv.Itoa(gop), "-sc_threshold", "0",
		path,
	)
	hideWindow(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("failed to create %d-gop fixture: %v\n%s", gop, err, string(out))
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat fixture: %v", err)
	}
	canon, err := canonicalizePath(path)
	if err != nil {
		t.Fatalf("canonicalize fixture: %v", err)
	}
	return EditSource{
		Path:       canon,
		Revision:   editSourceRevision(canon, info.Size(), info.ModTime().UnixNano()),
		DurationMs: 240_000,
		Size:       info.Size(),
	}
}

func TestDetectEditPausesSparseMatchesLegacyWithinTolerance(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}

	tmpDir := t.TempDir()
	libDir := filepath.Join(tmpDir, "library")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatalf("mkdir library: %v", err)
	}

	videoPath := filepath.Join(libDir, "sparse_gop60.mp4")
	src := generatePauseFixtureVideo(t, videoPath, 60)

	app := NewTestApp(tmpDir)
	app.cacheDir = cacheDir
	app.config.Folders = []string{libDir}

	ctx := context.Background()
	got, err := app.detectEditPauses(ctx, src, nil)
	if err != nil {
		t.Fatalf("detectEditPauses failed: %v", err)
	}

	want, err := runPauseFFmpeg(ctx, buildLegacyPauseArgs(src.Path), func(r io.Reader) ([]PauseCandidate, error) {
		return scorePauseFrameStream(ctx, r, src.Revision, src.DurationMs, nil)
	})
	if err != nil {
		t.Fatalf("legacy runPauseFFmpeg failed: %v", err)
	}

	if len(got) != 1 || len(want) != 1 {
		t.Fatalf("expected 1 candidate from both paths, got=%+v want=%+v", got, want)
	}
	if absInt64(got[0].StartMs-want[0].StartMs) > 4000 || absInt64(got[0].EndMs-want[0].EndMs) > 4000 {
		t.Fatalf("sparse candidate [%d, %d] outside +-4000ms of legacy [%d, %d]",
			got[0].StartMs, got[0].EndMs, want[0].StartMs, want[0].EndMs)
	}
}

func TestDetectEditPausesLongGOPFallsBackToLegacy(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}

	tmpDir := t.TempDir()
	libDir := filepath.Join(tmpDir, "library")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatalf("mkdir library: %v", err)
	}

	videoPath := filepath.Join(libDir, "long_gop.mp4")
	// 240s @ 30fps with -g 10000 ensures only a single keyframe at t=0.
	src := generatePauseFixtureVideo(t, videoPath, 10000)

	app := NewTestApp(tmpDir)
	app.cacheDir = cacheDir
	app.config.Folders = []string{libDir}

	got, err := app.detectEditPauses(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("detectEditPauses (fallback) failed: %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("expected 1 candidate via legacy fallback, got %+v", got)
	}
}

func TestParseShowinfoPtsMs(t *testing.T) {
	line := "[Parsed_showinfo_2 @ 000002d24fe91480] n:   4 pts:  12000 pts_time:12.345   duration: 2000 fmt:gray\n"
	ms, ok := parseShowinfoPtsMs(line)
	if !ok || ms != 12345 {
		t.Fatalf("expected (12345, true), got (%d, %v)", ms, ok)
	}
	if _, ok := parseShowinfoPtsMs("frame=10 fps=0.0 pts_time:99.0"); ok {
		t.Fatalf("expected non-showinfo line to be ignored")
	}
	if _, ok := parseShowinfoPtsMs("[Parsed_showinfo_2 @ 0x1] n: 0 pts_time:N/A"); ok {
		t.Fatalf("expected N/A pts_time to be ignored")
	}
}

func TestSparseSampleWindowAnchorsAtFirstSample(t *testing.T) {
	timestamps := []int64{0, 2000, 4000, 6000, 8000, 10000}
	want := []int64{0, 6000, 10000}
	var got []int64
	anchor := timestamps[0]
	lastWindow := int64(-1)
	for i, ts := range timestamps {
		if i == 0 {
			got = append(got, ts)
			lastWindow = 0
			continue
		}
		if w := sparseSampleWindow(anchor, ts, editPauseSampleIntervalMs); w > lastWindow {
			got = append(got, ts)
			lastWindow = w
		}
	}
	if len(got) != len(want) {
		t.Fatalf("selected timestamps mismatch: got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("selected[%d] = %d, want %d (full: %v)", i, got[i], want[i], got)
		}
	}
}

func TestEditPauseFirstSceneChangeClosesRunWithoutBridging(t *testing.T) {
	baseA := makePatternedFrame(1)
	motion := makePatternedFrame(55)
	var stream bytes.Buffer
	// 0..130s static A (27 frames: 0, 5, ..., 130)
	// 135s single changed frame (1 frame -> must close run immediately, not bridge 10s!)
	// 140..270s static A (27 frames)
	for sec := 0; sec <= 270; sec += 5 {
		if sec == 135 {
			stream.Write(motion)
		} else {
			stream.Write(baseA)
		}
	}
	got, err := scorePauseFrameStream(context.Background(), &stream, "rev-first-change", 275_000, nil)
	if err != nil {
		t.Fatalf("scorePauseFrameStream error: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 non-overlapping candidates split on first sampled change, got %d: %+v", len(got), got)
	}
	if got[0].StartMs != 0 || got[0].EndMs != 135_000 {
		t.Fatalf("first candidate = [%d, %d], want [0, 135000]", got[0].StartMs, got[0].EndMs)
	}
	if got[1].StartMs != 140_000 || got[1].EndMs != 275_000 {
		t.Fatalf("second candidate = [%d, %d], want [140000, 275000]", got[1].StartMs, got[1].EndMs)
	}
	if got[1].StartMs < got[0].EndMs {
		t.Fatalf("candidates overlap: %+v", got)
	}
}

func TestEditPauseUniformHourSampleCountAnd119vs120(t *testing.T) {
	const hourMs = int64(3_600_000)
	wantSamples := int64(720)
	gotSamples := (hourMs + editPauseSampleIntervalMs - 1) / editPauseSampleIntervalMs
	if gotSamples != wantSamples {
		t.Fatalf("expected %d uniform samples for 1 hour, got %d", wantSamples, gotSamples)
	}
	if est := estimateAnalysisSpoolBytes(hourMs); est != wantSamples*int64(editPauseFrameSize) {
		t.Fatalf("estimateAnalysisSpoolBytes(1h) = %d, want %d", est, wantSamples*int64(editPauseFrameSize))
	}

	base := makePatternedFrame(12)
	var stream bytes.Buffer
	// 25 frames covers 0..125s at 5s interval.
	for i := 0; i < 25; i++ {
		stream.Write(base)
	}
	raw := stream.Bytes()

	got119, err := scorePauseFrameStream(context.Background(), bytes.NewReader(raw), "rev-119", 119_000, nil)
	if err != nil {
		t.Fatalf("119s stream error: %v", err)
	}
	if len(got119) != 0 {
		t.Fatalf("expected 0 candidates for 119s duration, got %+v", got119)
	}

	got120, err := scorePauseFrameStream(context.Background(), bytes.NewReader(raw), "rev-120", 120_000, nil)
	if err != nil {
		t.Fatalf("120s stream error: %v", err)
	}
	if len(got120) != 1 || got120[0].StartMs != 0 || got120[0].EndMs != 120_000 {
		t.Fatalf("expected [0, 120000] for 120s duration, got %+v", got120)
	}
}

func TestScorePauseFramesTimedSelectsFirstPerFiveSecondWindow(t *testing.T) {
	base := makePatternedFrame(14)
	noise := makePatternedFrame(91)

	// Build sparse timestamps repeating the 0,2,4,6,8,10 pattern across 130s.
	// Frames at offset 2,4,8 within each 10s cycle are noise; frames at 0,6,10 are static base.
	var stream bytes.Buffer
	var timestamps []int64
	for baseSec := int64(0); baseSec <= 120; baseSec += 10 {
		for _, off := range []int64{0, 2, 4, 6, 8} {
			ts := (baseSec + off) * 1000
			if ts > 130_000 {
				continue
			}
			timestamps = append(timestamps, ts)
			if off == 0 || off == 6 {
				stream.Write(base)
			} else {
				stream.Write(noise)
			}
		}
	}
	timestamps = append(timestamps, 130_000)
	stream.Write(base)

	got, err := scorePauseFramesTimed(context.Background(), bytes.NewReader(stream.Bytes()), "rev-window", 130_000, timestamps, nil)
	if err != nil {
		t.Fatalf("scorePauseFramesTimed error: %v", err)
	}
	if len(got) != 1 || got[0].StartMs != 0 || got[0].EndMs != 130_000 {
		t.Fatalf("expected unbroken [0, 130000] selecting first keyframe per 5s window, got %+v", got)
	}
}
