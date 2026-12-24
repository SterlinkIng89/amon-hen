package backend

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestPauseRefineZeroCandidatesZeroSeeks(t *testing.T) {
	var calls int
	got, stats, err := refinePauseCandidatesWithDecoder(
		context.Background(),
		"rev-empty",
		300_000,
		nil,
		func(ctx context.Context, w pauseRefineWindow) ([]pauseRefineSample, error) {
			calls++
			return nil, nil
		},
		nil,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if calls != 0 || stats.ffmpegStarts != 0 || stats.windows != 0 || stats.decodedMs != 0 {
		t.Fatalf("expected zero refinement seeks, got calls=%d stats=%+v", calls, stats)
	}
	if len(got) != 0 {
		t.Fatalf("expected 0 candidates, got %+v", got)
	}
}

func TestPauseRefinePlanMergesClampsAndEnforcesBudgets(t *testing.T) {
	t.Run("merge_within_budget", func(t *testing.T) {
		bounds := []pauseCandidateBounds{
			{
				candidate:     PauseCandidate{StartMs: 15_000, EndMs: 140_000},
				startPrevMs:   -2_000,
				startStableMs: 20_000,
				endStableMs:   135_000,
				endChangedMs:  140_000,
			},
			{
				candidate:     PauseCandidate{StartMs: 140_000, EndMs: 300_000},
				startPrevMs:   138_000,
				startStableMs: 145_000,
				endStableMs:   295_000,
				endChangedMs:  305_000,
			},
		}
		wins, skip := planPauseRefineWindows(bounds, 1_000_000)
		if skip != "" {
			t.Fatalf("expected within budget, got skip=%q", skip)
		}
		want := []pauseRefineWindow{
			{startMs: 0, endMs: 20_000},
			{startMs: 135_000, endMs: 145_000},
			{startMs: 295_000, endMs: 305_000},
		}
		if !reflect.DeepEqual(wins, want) {
			t.Fatalf("merged windows = %+v, want %+v", wins, want)
		}
	})

	t.Run("high_coverage_skips_refinement", func(t *testing.T) {
		// 200s total duration, 10% budget = 20s; window total = 25s -> skip.
		bounds := []pauseCandidateBounds{
			{
				candidate:     PauseCandidate{StartMs: 15_000, EndMs: 150_000},
				startPrevMs:   10_000,
				startStableMs: 25_000,
				endStableMs:   145_000,
				endChangedMs:  155_000,
			},
		}
		wins, skip := planPauseRefineWindows(bounds, 200_000)
		if wins != nil || !strings.Contains(skip, "budget_") {
			t.Fatalf("expected budget skip, got wins=%+v skip=%q", wins, skip)
		}
	})

	t.Run("many_tiny_windows_skips_refinement", func(t *testing.T) {
		// 33 disjoint 1s windows -> exceeds editPauseRefineMaxWindows (32).
		bounds := make([]pauseCandidateBounds, 33)
		for i := range bounds {
			base := int64(i) * 10_000
			bounds[i] = pauseCandidateBounds{
				candidate:     PauseCandidate{StartMs: base, EndMs: base + 120_000},
				startPrevMs:   base,
				startStableMs: base + 1_000,
				endStableMs:   0,
				endChangedMs:  0,
			}
		}
		wins, skip := planPauseRefineWindows(bounds, 10_000_000)
		if wins != nil || !strings.Contains(skip, "window_count_") {
			t.Fatalf("expected window count skip, got wins=%+v skip=%q", wins, skip)
		}
	})
}

func TestPauseRefineTransitionsEdgesMinDurationAndNoCrossChange(t *testing.T) {
	static := makePatternedFrame(11)
	movingA := makePatternedFrame(50)
	movingB := makePatternedFrame(99)

	buildSamples := func(startSec, endSec int, isStatic func(sec int) bool) []pauseRefineSample {
		out := make([]pauseRefineSample, 0, endSec-startSec+1)
		for s := startSec; s <= endSec; s++ {
			f := movingA
			if s%2 == 1 {
				f = movingB
			}
			if isStatic(s) {
				f = static
			}
			out = append(out, pauseRefineSample{tsMs: int64(s) * 1000, frame: f})
		}
		return out
	}

	t.Run("between_sample_transitions_within_1s", func(t *testing.T) {
		// Ground truth static menu is [13s, 138s] inside a 500s video.
		// Coarse 5s scan saw [15s, 140s].
		bounds := []pauseCandidateBounds{
			{
				candidate:     PauseCandidate{StartMs: 15_000, EndMs: 140_000},
				startPrevMs:   10_000,
				startStableMs: 20_000,
				endStableMs:   135_000,
				endChangedMs:  140_000,
			},
		}
		var progressValues []int
		got, stats, err := refinePauseCandidatesWithDecoder(
			context.Background(),
			"rev-mid",
			500_000,
			bounds,
			func(ctx context.Context, w pauseRefineWindow) ([]pauseRefineSample, error) {
				return buildSamples(int(w.startMs/1000), int(w.endMs/1000), func(sec int) bool {
					return sec >= 13 && sec < 138
				}), nil
			},
			func(pct int) {
				progressValues = append(progressValues, pct)
			},
		)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if stats.ffmpegStarts != 2 || stats.decodedMs != 15_000 {
			t.Fatalf("unexpected stats: %+v", stats)
		}
		if len(got) != 1 {
			t.Fatalf("expected 1 refined candidate, got %+v", got)
		}
		if got[0].StartMs != 13_000 || got[0].EndMs != 138_000 {
			t.Fatalf("got [%d, %d], want [13000, 138000]", got[0].StartMs, got[0].EndMs)
		}
		if got[0].ID != formatPauseCandidateID("rev-mid", 13_000, 138_000) {
			t.Fatalf("unexpected candidate ID %q", got[0].ID)
		}
		for i := 1; i < len(progressValues); i++ {
			if progressValues[i] < progressValues[i-1] {
				t.Fatalf("non-monotonic progress: %v", progressValues)
			}
		}
	})

	t.Run("drops_candidate_shrinking_below_120s", func(t *testing.T) {
		bounds := []pauseCandidateBounds{
			{
				candidate:     PauseCandidate{StartMs: 15_000, EndMs: 135_000},
				startPrevMs:   10_000,
				startStableMs: 20_000,
				endStableMs:   130_000,
				endChangedMs:  135_000,
			},
		}
		got, _, err := refinePauseCandidatesWithDecoder(
			context.Background(),
			"rev-shrink",
			500_000,
			bounds,
			func(ctx context.Context, w pauseRefineWindow) ([]pauseRefineSample, error) {
				// Actual static range is [18s, 133s] = 115s < 120s.
				return buildSamples(int(w.startMs/1000), int(w.endMs/1000), func(sec int) bool {
					return sec >= 18 && sec < 133
				}), nil
			},
			nil,
		)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 0 {
			t.Fatalf("expected shrunk 115s candidate to be dropped, got %+v", got)
		}
	})

	t.Run("file_edge_and_partial_tail_with_variable_timestamps", func(t *testing.T) {
		// Pause covers [0s, 138s] with durationMs=138_400 (partial tail) in a 138_400ms file.
		// Test budget check uses a 300s scenario with EOF at 298_400ms so window fits in 10%.
		const durMs = int64(298_400)
		bounds := []pauseCandidateBounds{
			{
				candidate:     PauseCandidate{StartMs: 0, EndMs: durMs},
				startPrevMs:   0,
				startStableMs: 5_000,
				endStableMs:   295_000,
				endChangedMs:  durMs,
			},
		}
		got, _, err := refinePauseCandidatesWithDecoder(
			context.Background(),
			"rev-edges",
			durMs,
			bounds,
			func(ctx context.Context, w pauseRefineWindow) ([]pauseRefineSample, error) {
				if w.startMs == 0 {
					// Variable timestamps inside [0, 5000].
					return []pauseRefineSample{
						{tsMs: 0, frame: static},
						{tsMs: 1200, frame: static},
						{tsMs: 3100, frame: static},
						{tsMs: 5000, frame: static},
					}, nil
				}
				return []pauseRefineSample{
					{tsMs: 295_000, frame: static},
					{tsMs: 296_300, frame: static},
					{tsMs: 297_800, frame: static},
				}, nil
			},
			nil,
		)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 1 || got[0].StartMs != 0 || got[0].EndMs != durMs {
			t.Fatalf("expected [0, %d], got %+v", durMs, got)
		}
	})

	t.Run("never_expands_across_confirmed_change", func(t *testing.T) {
		// Candidate end window is bounded at endChangedMs=135_000 even if decoder returns 136_000 static.
		bounds := []pauseCandidateBounds{
			{
				candidate:     PauseCandidate{StartMs: 10_000, EndMs: 135_000},
				startPrevMs:   10_000,
				startStableMs: 15_000,
				endStableMs:   130_000,
				endChangedMs:  135_000,
			},
		}
		got, _, err := refinePauseCandidatesWithDecoder(
			context.Background(),
			"rev-nocross",
			500_000,
			bounds,
			func(ctx context.Context, w pauseRefineWindow) ([]pauseRefineSample, error) {
				return []pauseRefineSample{
					{tsMs: w.startMs, frame: static},
					{tsMs: w.endMs, frame: static},
					{tsMs: w.endMs + 1_000, frame: static},
				}, nil
			},
			nil,
		)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 1 || got[0].StartMs != 10_000 || got[0].EndMs != 135_000 {
			t.Fatalf("expected clamped [10000, 135000], got %+v", got)
		}
	})

	t.Run("cancellation_aborts_refinement", func(t *testing.T) {
		bounds := []pauseCandidateBounds{
			{
				candidate:     PauseCandidate{StartMs: 15_000, EndMs: 140_000},
				startPrevMs:   10_000,
				startStableMs: 20_000,
				endStableMs:   135_000,
				endChangedMs:  140_000,
			},
		}
		ctx, cancel := context.WithCancel(context.Background())
		_, _, err := refinePauseCandidatesWithDecoder(
			ctx,
			"rev-cancel",
			500_000,
			bounds,
			func(ctx context.Context, w pauseRefineWindow) ([]pauseRefineSample, error) {
				cancel()
				return nil, context.Canceled
			},
			nil,
		)
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled, got %v", err)
		}
	})
}

func TestPauseRefineFFmpegGroundTruthBetweenFiveSecondSamples(t *testing.T) {
	requireFFmpeg(t)
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}

	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	cacheDir := filepath.Join(tmp, "cache")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Ground truth: 13s moving gameplay + 125s static menu [13s, 138s] + 62s moving gameplay = 200s total.
	// Transitions at 13s and 138s sit strictly BETWEEN 5s samples (10/15 and 135/140).
	// Coarse 5s sampling places them at ~15s and ~140s; 1s refinement must be within 1s of ground truth.
	const (
		truthStartMs = int64(13_000)
		truthEndMs   = int64(138_000)
	)
	mediaPath := filepath.Join(libDir, "refined_ground_truth.mp4")
	cmd := exec.Command("ffmpeg",
		"-y", "-v", "error", "-nostdin",
		"-f", "lavfi", "-i", "testsrc=size=160x90:rate=5:duration=13",
		"-f", "lavfi", "-i", "color=c=0x406080:size=160x90:rate=5:duration=125",
		"-f", "lavfi", "-i", "testsrc=size=160x90:rate=5:duration=62",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=200",
		"-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
		"-map", "[v]", "-map", "3:a:0",
		"-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-keyint_min", "10", "-sc_threshold", "0",
		"-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "16000", "-ac", "1",
		mediaPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("generate ground-truth fixture: %v\n%s", err, string(out))
	}

	src := makeVariantSource(t, mediaPath)
	app := NewTestApp(tmp)
	app.cacheDir = cacheDir
	app.config.Folders = []string{libDir}
	app.thumbSem = make(chan struct{}, 1)

	var progress []int
	manual, err := app.detectEditPauses(context.Background(), src, func(pct int) {
		progress = append(progress, pct)
	})
	if err != nil {
		t.Fatalf("detectEditPauses failed: %v", err)
	}
	if len(manual) != 1 {
		t.Fatalf("expected 1 candidate, got %+v", manual)
	}
	if absInt64(manual[0].StartMs-truthStartMs) > 1000 || absInt64(manual[0].EndMs-truthEndMs) > 1000 {
		t.Fatalf("refined candidate [%d, %d] exceeds 1s tolerance from ground truth [%d, %d]",
			manual[0].StartMs, manual[0].EndMs, truthStartMs, truthEndMs)
	}
	for i := 1; i < len(progress); i++ {
		if progress[i] < progress[i-1] {
			t.Fatalf("non-monotonic manual progress: %v", progress)
		}
	}
	if len(progress) == 0 || progress[len(progress)-1] != 100 {
		t.Fatalf("expected final progress 100, got %v", progress)
	}

	// Automatic combined extraction must agree with manual scan and leave waveform peaks intact.
	extractApp := NewTestApp(tmp)
	extractApp.cacheDir = filepath.Join(tmp, "cache-extract")
	extractApp.config.Folders = []string{libDir}
	extractApp.thumbSem = make(chan struct{}, 1)
	if err := os.MkdirAll(extractApp.cacheDir, 0o755); err != nil {
		t.Fatal(err)
	}

	products, err := extractApp.extractBoth(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("extractBoth failed: %v", err)
	}
	if !reflect.DeepEqual(products.Pauses, manual) {
		t.Fatalf("extractBoth pauses %+v != manual %+v", products.Pauses, manual)
	}
	wfIndep, err := extractApp.editWaveform(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("editWaveform failed: %v", err)
	}
	assertWaveformsEqual(t, *products.Waveform, wfIndep)
	assertNoSpoolDirsLeft(t, extractApp.cacheDir)

	// Cache hit must skip both passes and still emit progress(100).
	var hitProgress []int
	cached, err := app.detectEditPauses(context.Background(), src, func(pct int) {
		hitProgress = append(hitProgress, pct)
	})
	if err != nil {
		t.Fatalf("cached detectEditPauses failed: %v", err)
	}
	if !reflect.DeepEqual(cached, manual) {
		t.Fatalf("cached result mismatch: %+v vs %+v", cached, manual)
	}
	if !reflect.DeepEqual(hitProgress, []int{100}) {
		t.Fatalf("expected cache hit progress [100], got %v", hitProgress)
	}
}

func TestScorePauseFrameStreamBoundsCapturesAdjacentSamples(t *testing.T) {
	base := makePatternedFrame(14)
	moving := makePatternedFrame(77)
	var stream bytes.Buffer
	// 0..10 moving, 15..140 static (26 frames), 145 moving = 150s total.
	for sec := 0; sec < 150; sec += 5 {
		if sec >= 15 && sec <= 140 {
			stream.Write(base)
		} else {
			stream.Write(moving)
		}
	}
	bounds, err := scorePauseFrameStreamBounds(context.Background(), &stream, "rev-bounds", 150_000, nil)
	if err != nil {
		t.Fatalf("scorePauseFrameStreamBounds error: %v", err)
	}
	if len(bounds) != 1 {
		t.Fatalf("expected 1 bound entry, got %+v", bounds)
	}
	b := bounds[0]
	if b.startPrevMs != 10_000 || b.startStableMs != 20_000 || b.endStableMs != 140_000 || b.endChangedMs != 145_000 {
		t.Fatalf("unexpected bounds: %+v (want startPrev=10000 startStable=20000 endStable=140000 endChanged=145000)", b)
	}
}
