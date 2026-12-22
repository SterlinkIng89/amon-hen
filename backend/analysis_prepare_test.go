package backend

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func makePreparedTestSource(t *testing.T, durationMs int64, audioTracks int) (*App, string, EditSource) {
	t.Helper()
	tmp := t.TempDir()
	libDir := filepath.Join(tmp, "library")
	if err := os.MkdirAll(libDir, 0o755); err != nil {
		t.Fatal(err)
	}
	mediaPath := filepath.Join(libDir, "source.mp4")
	if err := os.WriteFile(mediaPath, []byte("fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	cacheDir := filepath.Join(tmp, "cache")
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		t.Fatal(err)
	}
	app := NewTestApp(tmp)
	app.cacheDir = cacheDir
	app.config.Folders = []string{libDir}
	app.thumbSem = make(chan struct{}, 1)

	canon, info, err := app.resolveEditSourcePath(mediaPath)
	if err != nil {
		t.Fatal(err)
	}
	rev := editSourceRevision(canon, info.Size(), info.ModTime().UnixNano())
	return app, cacheDir, EditSource{
		Path:        canon,
		Revision:    rev,
		DurationMs:  durationMs,
		Size:        info.Size(),
		AudioTracks: audioTracks,
	}
}

func makeStubWaveform(durationMs int64) EditWaveform {
	bucketMs, count := computeWaveformBucketLayout(durationMs)
	peaks := make([]float64, count)
	for i := range peaks {
		peaks[i] = 0.25
	}
	return EditWaveform{
		BucketMs: bucketMs,
		Peaks:    peaks,
		NoAudio:  false,
	}
}

func TestAnalysisPrepareRoutingAndLaunchCounts(t *testing.T) {
	const eligibleDur = int64(150_000)

	t.Run("dual_miss_uses_single_combined_launch", func(t *testing.T) {
		app, _, src := makePreparedTestSource(t, eligibleDur, 1)

		var combinedCalls, wfCalls, pauseCalls int
		wf := makeStubWaveform(src.DurationMs)
		ops := analysisPrepareOps{
			extractBoth: func(ctx context.Context, s EditSource, progress func(int)) (analysisProducts, error) {
				combinedCalls++
				if len(app.thumbSem) != 0 {
					t.Fatalf("outer thumbSem must not be held when calling extractBoth")
				}
				return analysisProducts{Waveform: &wf, Pauses: []PauseCandidate{}}, nil
			},
			waveform: func(ctx context.Context, s EditSource, progress func(int)) (EditWaveform, error) {
				wfCalls++
				return wf, nil
			},
			pauses: func(ctx context.Context, s EditSource, progress func(int)) ([]PauseCandidate, error) {
				pauseCalls++
				return []PauseCandidate{}, nil
			},
			validateSrc: app.validateMatchingEditSource,
		}

		var got100 bool
		err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: true}, func(pct int) {
			if pct == 100 {
				got100 = true
			}
		}, ops)
		if err != nil {
			t.Fatalf("prepareAnalysisWithOps failed: %v", err)
		}
		if combinedCalls != 1 || wfCalls != 0 || pauseCalls != 0 {
			t.Fatalf("unexpected calls: combined=%d wf=%d pause=%d", combinedCalls, wfCalls, pauseCalls)
		}
		if !got100 {
			t.Fatalf("expected progress(100) after publication")
		}

		// Re-run: both caches now hit (including zero-candidate pause cache) -> 0 launches.
		combinedCalls, wfCalls, pauseCalls = 0, 0, 0
		if err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: true}, nil, ops); err != nil {
			t.Fatalf("second prepareAnalysisWithOps failed: %v", err)
		}
		if combinedCalls != 0 || wfCalls != 0 || pauseCalls != 0 {
			t.Fatalf("expected full cache hit (0 launches), got combined=%d wf=%d pause=%d", combinedCalls, wfCalls, pauseCalls)
		}
	})

	t.Run("single_miss_uses_single_independent_worker", func(t *testing.T) {
		app, cacheDir, src := makePreparedTestSource(t, eligibleDur, 1)

		// Seed waveform cache only.
		wf := makeStubWaveform(src.DurationMs)
		wfPath := editWaveformCachePath(cacheDir, src.Revision, wf.BucketMs)
		if err := writeEditWaveformCacheAtomic(context.Background(), wfPath, src.Revision, wf); err != nil {
			t.Fatal(err)
		}

		var combinedCalls, wfCalls, pauseCalls int
		ops := analysisPrepareOps{
			extractBoth: func(ctx context.Context, s EditSource, progress func(int)) (analysisProducts, error) {
				combinedCalls++
				return analysisProducts{}, nil
			},
			waveform: func(ctx context.Context, s EditSource, progress func(int)) (EditWaveform, error) {
				wfCalls++
				return wf, nil
			},
			pauses: func(ctx context.Context, s EditSource, progress func(int)) ([]PauseCandidate, error) {
				pauseCalls++
				if len(app.thumbSem) != 0 {
					t.Fatalf("outer thumbSem must not be held when calling pauses worker")
				}
				return []PauseCandidate{}, nil
			},
			validateSrc: app.validateMatchingEditSource,
		}

		if err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: true}, nil, ops); err != nil {
			t.Fatalf("prepareAnalysisWithOps failed: %v", err)
		}
		if combinedCalls != 0 || wfCalls != 0 || pauseCalls != 1 {
			t.Fatalf("unexpected calls: combined=%d wf=%d pause=%d", combinedCalls, wfCalls, pauseCalls)
		}
	})

	t.Run("manual_waveform_request_never_triggers_visual_scan", func(t *testing.T) {
		app, _, src := makePreparedTestSource(t, eligibleDur, 1)

		var combinedCalls, wfCalls, pauseCalls int
		ops := analysisPrepareOps{
			extractBoth: func(ctx context.Context, s EditSource, progress func(int)) (analysisProducts, error) {
				combinedCalls++
				return analysisProducts{}, nil
			},
			waveform: func(ctx context.Context, s EditSource, progress func(int)) (EditWaveform, error) {
				wfCalls++
				return makeStubWaveform(s.DurationMs), nil
			},
			pauses: func(ctx context.Context, s EditSource, progress func(int)) ([]PauseCandidate, error) {
				pauseCalls++
				return []PauseCandidate{}, nil
			},
			validateSrc: app.validateMatchingEditSource,
		}

		if err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: false}, nil, ops); err != nil {
			t.Fatalf("prepareAnalysisWithOps failed: %v", err)
		}
		if combinedCalls != 0 || wfCalls != 1 || pauseCalls != 0 {
			t.Fatalf("unexpected calls: combined=%d wf=%d pause=%d", combinedCalls, wfCalls, pauseCalls)
		}
	})

	t.Run("short_file_skips_visual_decode", func(t *testing.T) {
		app, _, src := makePreparedTestSource(t, editPauseMinDurationMs-1, 1)

		var combinedCalls, wfCalls, pauseCalls int
		ops := analysisPrepareOps{
			extractBoth: func(ctx context.Context, s EditSource, progress func(int)) (analysisProducts, error) {
				combinedCalls++
				return analysisProducts{}, nil
			},
			waveform: func(ctx context.Context, s EditSource, progress func(int)) (EditWaveform, error) {
				wfCalls++
				return makeStubWaveform(s.DurationMs), nil
			},
			pauses: func(ctx context.Context, s EditSource, progress func(int)) ([]PauseCandidate, error) {
				pauseCalls++
				return []PauseCandidate{}, nil
			},
			validateSrc: app.validateMatchingEditSource,
		}

		if err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: true}, nil, ops); err != nil {
			t.Fatalf("prepareAnalysisWithOps failed: %v", err)
		}
		if combinedCalls != 0 || wfCalls != 1 || pauseCalls != 0 {
			t.Fatalf("unexpected calls: combined=%d wf=%d pause=%d", combinedCalls, wfCalls, pauseCalls)
		}
	})

	t.Run("no_audio_publishes_explicit_no_audio_waveform", func(t *testing.T) {
		app, cacheDir, src := makePreparedTestSource(t, eligibleDur, 0)

		var combinedCalls, wfCalls, pauseCalls int
		ops := analysisPrepareOps{
			extractBoth: func(ctx context.Context, s EditSource, progress func(int)) (analysisProducts, error) {
				combinedCalls++
				return analysisProducts{}, nil
			},
			waveform: func(ctx context.Context, s EditSource, progress func(int)) (EditWaveform, error) {
				wfCalls++
				return EditWaveform{}, nil
			},
			pauses: func(ctx context.Context, s EditSource, progress func(int)) ([]PauseCandidate, error) {
				pauseCalls++
				return []PauseCandidate{}, nil
			},
			validateSrc: app.validateMatchingEditSource,
		}

		if err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: true}, nil, ops); err != nil {
			t.Fatalf("prepareAnalysisWithOps failed: %v", err)
		}
		if combinedCalls != 0 || wfCalls != 0 || pauseCalls != 1 {
			t.Fatalf("unexpected calls: combined=%d wf=%d pause=%d", combinedCalls, wfCalls, pauseCalls)
		}
		bucketMs, count := computeWaveformBucketLayout(src.DurationMs)
		wfPath := editWaveformCachePath(cacheDir, src.Revision, bucketMs)
		cached, ok := readEditWaveformCache(wfPath, src.Revision, bucketMs, count)
		if !ok || !cached.NoAudio {
			t.Fatalf("expected cached NoAudio waveform, got ok=%v wf=%+v", ok, cached)
		}
	})
}

func TestAnalysisPrepareFallbackAndAbortSemantics(t *testing.T) {
	const eligibleDur = int64(150_000)

	for _, fallbackErr := range []error{errAnalysisSpoolBudgetExceeded, errAnalysisCombinedUnsupported} {
		t.Run("fallback_once_"+fallbackErr.Error(), func(t *testing.T) {
			app, cacheDir, src := makePreparedTestSource(t, eligibleDur, 1)

			var combinedCalls, wfCalls, pauseCalls int
			ops := analysisPrepareOps{
				extractBoth: func(ctx context.Context, s EditSource, progress func(int)) (analysisProducts, error) {
					combinedCalls++
					return analysisProducts{}, fallbackErr
				},
				waveform: func(ctx context.Context, s EditSource, progress func(int)) (EditWaveform, error) {
					wfCalls++
					wf := makeStubWaveform(s.DurationMs)
					wfPath := editWaveformCachePath(cacheDir, s.Revision, wf.BucketMs)
					if err := writeEditWaveformCacheAtomic(ctx, wfPath, s.Revision, wf); err != nil {
						return EditWaveform{}, err
					}
					return wf, nil
				},
				pauses: func(ctx context.Context, s EditSource, progress func(int)) ([]PauseCandidate, error) {
					pauseCalls++
					return nil, errors.New("pause decode failed")
				},
				validateSrc: app.validateMatchingEditSource,
			}

			err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: true}, nil, ops)
			if err == nil {
				t.Fatalf("expected error from failing pause worker")
			}
			if combinedCalls != 1 || wfCalls != 1 || pauseCalls != 1 {
				t.Fatalf("expected exactly one fallback pass, got combined=%d wf=%d pause=%d", combinedCalls, wfCalls, pauseCalls)
			}
			// Independent waveform success must stay reusable in cache.
			bucketMs, count := computeWaveformBucketLayout(src.DurationMs)
			wfPath := editWaveformCachePath(cacheDir, src.Revision, bucketMs)
			if _, ok := readEditWaveformCache(wfPath, src.Revision, bucketMs, count); !ok {
				t.Fatalf("expected valid waveform cache to be preserved after pause failure")
			}
		})
	}

	t.Run("abort_on_disk_full_without_fallback", func(t *testing.T) {
		app, _, src := makePreparedTestSource(t, eligibleDur, 1)

		var wfCalls, pauseCalls int
		ops := analysisPrepareOps{
			extractBoth: func(ctx context.Context, s EditSource, progress func(int)) (analysisProducts, error) {
				return analysisProducts{}, syscall.ENOSPC
			},
			waveform: func(ctx context.Context, s EditSource, progress func(int)) (EditWaveform, error) {
				wfCalls++
				return EditWaveform{}, nil
			},
			pauses: func(ctx context.Context, s EditSource, progress func(int)) ([]PauseCandidate, error) {
				pauseCalls++
				return nil, nil
			},
			validateSrc: app.validateMatchingEditSource,
		}

		err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: true}, nil, ops)
		if !errors.Is(err, syscall.ENOSPC) {
			t.Fatalf("expected ENOSPC, got %v", err)
		}
		if wfCalls != 0 || pauseCalls != 0 {
			t.Fatalf("must abort without fallback on disk full, got wf=%d pause=%d", wfCalls, pauseCalls)
		}
	})

	t.Run("source_replacement_prevents_publish", func(t *testing.T) {
		app, cacheDir, src := makePreparedTestSource(t, eligibleDur, 1)

		wf := makeStubWaveform(src.DurationMs)
		ops := analysisPrepareOps{
			extractBoth: func(ctx context.Context, s EditSource, progress func(int)) (analysisProducts, error) {
				// Simulate source replacement before atomic publish.
				if err := os.WriteFile(s.Path, []byte("replaced-content-with-different-size"), 0o600); err != nil {
					t.Fatal(err)
				}
				return analysisProducts{Waveform: &wf, Pauses: []PauseCandidate{}}, nil
			},
			validateSrc: app.validateMatchingEditSource,
		}

		err := app.prepareAnalysisWithOps(context.Background(), src, analysisRequest{Waveform: true, Pauses: true}, nil, ops)
		if err == nil {
			t.Fatalf("expected stale revision error after source replacement")
		}
		bucketMs, count := computeWaveformBucketLayout(src.DurationMs)
		wfPath := editWaveformCachePath(cacheDir, src.Revision, bucketMs)
		if _, ok := readEditWaveformCache(wfPath, src.Revision, bucketMs, count); ok {
			t.Fatalf("stale waveform must not be published")
		}
		if _, ok := readPauseCache(cacheDir, src); ok {
			t.Fatalf("stale pauses must not be published")
		}
	})
}
