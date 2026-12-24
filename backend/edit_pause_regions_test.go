package backend

import (
	"bytes"
	"context"
	"math"
	"testing"
)

func cloneFrameWithTileFill(base []byte, row, col int, delta int) []byte {
	out := make([]byte, len(base))
	copy(out, base)
	ys, xs := pauseRegionBounds(editPauseWidth, editPauseHeight)
	for y := ys[row]; y < ys[row+1]; y++ {
		for x := xs[col]; x < xs[col+1]; x++ {
			idx := y*editPauseWidth + x
			v := int(out[idx]) + delta
			if v < 0 {
				v = 0
			} else if v > 255 {
				v = 255
			}
			out[idx] = byte(v)
		}
	}
	return out
}

func cloneFrameWithRectDelta(base []byte, x0, y0, w, h, delta int) []byte {
	out := make([]byte, len(base))
	copy(out, base)
	for y := y0; y < y0+h && y < editPauseHeight; y++ {
		for x := x0; x < x0+w && x < editPauseWidth; x++ {
			if x < 0 || y < 0 {
				continue
			}
			idx := y*editPauseWidth + x
			v := int(out[idx]) + delta
			if v < 0 {
				v = 0
			} else if v > 255 {
				v = 255
			}
			out[idx] = byte(v)
		}
	}
	return out
}

func TestPauseRegionBoundsAndPixelCoverage(t *testing.T) {
	sizes := []struct {
		w, h int
	}{
		{editPauseWidth, editPauseHeight},
		{13, 11},
		{16, 16},
		{19, 17},
	}

	for _, sz := range sizes {
		ys, xs := pauseRegionBounds(sz.w, sz.h)
		if ys[0] != 0 || ys[editPauseRegionRows] != sz.h {
			t.Fatalf("size %dx%d: unexpected y bounds %v", sz.w, sz.h, ys)
		}
		if xs[0] != 0 || xs[editPauseRegionCols] != sz.w {
			t.Fatalf("size %dx%d: unexpected x bounds %v", sz.w, sz.h, xs)
		}

		counts := make([]int, sz.w*sz.h)
		for r := 0; r < editPauseRegionRows; r++ {
			if ys[r] >= ys[r+1] {
				t.Fatalf("size %dx%d: empty row %d in %v", sz.w, sz.h, r, ys)
			}
			for c := 0; c < editPauseRegionCols; c++ {
				if xs[c] >= xs[c+1] {
					t.Fatalf("size %dx%d: empty col %d in %v", sz.w, sz.h, c, xs)
				}
				for y := ys[r]; y < ys[r+1]; y++ {
					for x := xs[c]; x < xs[c+1]; x++ {
						counts[y*sz.w+x]++
					}
				}
			}
		}
		for i, cnt := range counts {
			if cnt != 1 {
				t.Fatalf("size %dx%d: pixel %d visited %d times, want 1", sz.w, sz.h, i, cnt)
			}
		}

		a := make([]byte, sz.w*sz.h)
		b := make([]byte, sz.w*sz.h)
		for i := range a {
			a[i] = byte((i * 19) % 256)
			b[i] = byte((i*37 + 41) % 256)
		}
		wantGlobal := comparePauseFrames(a, b)
		gotRegion := comparePauseFrameRegionsWithSize(a, b, sz.w, sz.h)
		if math.Abs(gotRegion.global.meanDiff-wantGlobal.meanDiff) > 1e-12 {
			t.Fatalf("size %dx%d: global meanDiff = %.12f, want %.12f", sz.w, sz.h, gotRegion.global.meanDiff, wantGlobal.meanDiff)
		}
		if math.Abs(gotRegion.global.changedFrac-wantGlobal.changedFrac) > 1e-12 {
			t.Fatalf("size %dx%d: global changedFrac = %.12f, want %.12f", sz.w, sz.h, gotRegion.global.changedFrac, wantGlobal.changedFrac)
		}
	}

	ys, _ := pauseRegionBounds(editPauseWidth, editPauseHeight)
	wantHeights := [4]int{22, 23, 22, 23}
	for r, want := range wantHeights {
		if got := ys[r+1] - ys[r]; got != want {
			t.Fatalf("160x90 row %d height = %d, want %d", r, got, want)
		}
	}
}

func TestPauseRegionalScorerCases(t *testing.T) {
	base := makePatternedFrame(21)
	altScene := makePatternedFrame(99)
	black := makeGrayFrame(4)

	buildFrames := func(totalSec int, fn func(sec int) []byte) []byte {
		var buf bytes.Buffer
		for sec := 0; sec < totalSec; sec += 5 {
			buf.Write(fn(sec))
		}
		return buf.Bytes()
	}

	cases := []struct {
		name       string
		durationMs int64
		stream     []byte
		wantCount  int
		wantStart  int64
		wantEnd    int64
		note       string
	}{
		{
			name:       "static 150s menu with single corner looping animation",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				if (sec/5)%2 == 0 {
					return base
				}
				return cloneFrameWithTileFill(base, 0, 0, 120)
			}),
			wantCount: 1,
			wantStart: 0,
			wantEnd:   150_000,
		},
		{
			name:       "static menu with ticking corner timer",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				return cloneFrameWithRectDelta(base, 130, 4, 24, 12, ((sec/5)%4)*45)
			}),
			wantCount: 1,
			wantStart: 0,
			wantEnd:   150_000,
		},
		{
			name:       "static menu with small cursor movement",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				x := 10 + ((sec/5)%3)*4
				return cloneFrameWithRectDelta(base, x, 10, 6, 6, 120)
			}),
			wantCount: 1,
			wantStart: 0,
			wantEnd:   150_000,
		},
		{
			name:       "static menu with two-tile animation",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				f := base
				if (sec/5)%2 == 1 {
					f = cloneFrameWithTileFill(f, 0, 0, 100)
					f = cloneFrameWithTileFill(f, 0, 3, -100)
				}
				return f
			}),
			wantCount: 1,
			wantStart: 0,
			wantEnd:   150_000,
		},
		{
			name:       "static menu with subtle texture noise",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				out := make([]byte, len(base))
				for i, px := range base {
					n := ((i + sec) % 3) - 1
					v := int(px) + n
					if v < 0 {
						v = 0
					} else if v > 255 {
						v = 255
					}
					out[i] = byte(v)
				}
				return out
			}),
			wantCount: 1,
			wantStart: 0,
			wantEnd:   150_000,
		},
		{
			name:       "completely still picture",
			durationMs: 150_000,
			stream:     buildFrames(150, func(int) []byte { return base }),
			wantCount:  1,
			wantStart:  0,
			wantEnd:    150_000,
		},
		{
			name:       "camera pan rejected",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				shift := ((sec / 5) * 3) % editPauseWidth
				out := make([]byte, len(base))
				for y := 0; y < editPauseHeight; y++ {
					for x := 0; x < editPauseWidth; x++ {
						out[y*editPauseWidth+x] = base[y*editPauseWidth+((x+shift)%editPauseWidth)]
					}
				}
				return out
			}),
			wantCount: 0,
		},
		{
			name:       "progressive fade rejected against fixed reference",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				delta := -(sec / 5) * 2
				out := make([]byte, len(base))
				for i, px := range base {
					v := int(px) + delta
					if v < 0 {
						v = 0
					}
					out[i] = byte(v)
				}
				return out
			}),
			wantCount: 0,
		},
		{
			name:       "moving object crossing tiles ends candidate when union exceeds two tiles",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				tile := (sec / 5) % editPauseRegionCount
				return cloneFrameWithTileFill(base, tile/editPauseRegionCols, tile%editPauseRegionCols, 120)
			}),
			wantCount: 0,
		},
		{
			name:       "black screen rejected",
			durationMs: 150_000,
			stream:     buildFrames(150, func(int) []byte { return black }),
			wantCount:  0,
		},
		{
			name:       "scene cut splits candidate below minimum duration",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				if sec >= 75 {
					return altScene
				}
				return base
			}),
			wantCount: 0,
		},
		{
			name:       "active gameplay rejected",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				return makePatternedFrame(byte((sec / 5) * 7))
			}),
			wantCount: 0,
		},
		{
			name:       "ambiguous sustained action in single central tile",
			durationMs: 150_000,
			stream: buildFrames(150, func(sec int) []byte {
				if (sec/5)%2 == 0 {
					return cloneFrameWithTileFill(base, 1, 1, 120)
				}
				return base
			}),
			wantCount: 1,
			wantStart: 0,
			wantEnd:   150_000,
			note:      "known false-positive edge case under pure 14/16 regional stillness rule",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := scorePauseFrameStream(context.Background(), bytes.NewReader(tc.stream), "rev-reg-"+tc.name, tc.durationMs, nil)
			if err != nil {
				t.Fatalf("scorePauseFrameStream failed: %v", err)
			}
			if len(got) != tc.wantCount {
				t.Fatalf("got %d candidates (%+v), want %d (note: %s)", len(got), got, tc.wantCount, tc.note)
			}
			if tc.wantCount == 1 {
				if got[0].StartMs != tc.wantStart || got[0].EndMs != tc.wantEnd {
					t.Fatalf("got range [%d, %d], want [%d, %d]", got[0].StartMs, got[0].EndMs, tc.wantStart, tc.wantEnd)
				}
				if got[0].Reason != editPauseReasonLowMotion {
					t.Fatalf("got reason %q, want %q", got[0].Reason, editPauseReasonLowMotion)
				}
			}
		})
	}
}

func TestPauseRegionalSharedAcrossSparseAndRefine(t *testing.T) {
	base := makePatternedFrame(33)
	animated := cloneFrameWithTileFill(base, 0, 0, 120)

	var stream bytes.Buffer
	var timestamps []int64
	for sec := int64(0); sec < 150; sec += 5 {
		timestamps = append(timestamps, sec*1000)
		if (sec/5)%2 == 0 {
			stream.Write(base)
		} else {
			stream.Write(animated)
		}
	}
	raw := stream.Bytes()

	uniform, err := scorePauseFrameStream(context.Background(), bytes.NewReader(raw), "rev-shared", 150_000, nil)
	if err != nil {
		t.Fatalf("uniform stream error: %v", err)
	}
	sparse, err := scorePauseFramesTimed(context.Background(), bytes.NewReader(raw), "rev-shared", 150_000, timestamps, nil)
	if err != nil {
		t.Fatalf("sparse timed error: %v", err)
	}
	if len(uniform) != 1 || len(sparse) != 1 {
		t.Fatalf("expected 1 candidate on both paths, uniform=%+v sparse=%+v", uniform, sparse)
	}
	if uniform[0] != sparse[0] {
		t.Fatalf("uniform and sparse diverged: uniform=%+v sparse=%+v", uniform[0], sparse[0])
	}

	bounds := pauseCandidateBounds{
		candidate:     uniform[0],
		startPrevMs:   0,
		startStableMs: 5_000,
		endStableMs:   145_000,
		endChangedMs:  150_000,
	}
	startSamples := []pauseRefineSample{
		{tsMs: 0, frame: base},
		{tsMs: 1_000, frame: animated},
		{tsMs: 2_000, frame: base},
		{tsMs: 5_000, frame: animated},
	}
	if gotStart := refineStartBoundary(bounds, startSamples, 150_000); gotStart != 0 {
		t.Fatalf("refineStartBoundary with corner animation = %d, want 0", gotStart)
	}
	endSamples := []pauseRefineSample{
		{tsMs: 145_000, frame: base},
		{tsMs: 146_000, frame: animated},
		{tsMs: 147_000, frame: base},
		{tsMs: 148_000, frame: animated},
		{tsMs: 149_000, frame: base},
	}
	if gotEnd := refineEndBoundary(bounds, endSamples, 150_000); gotEnd != 150_000 {
		t.Fatalf("refineEndBoundary with corner animation = %d, want 150000", gotEnd)
	}
}

func BenchmarkPauseRegions(b *testing.B) {
	base := makePatternedFrame(17)
	animated := cloneFrameWithTileFill(base, 0, 0, 120)

	const hourFrames = 720
	hourBuf := make([]byte, hourFrames*editPauseFrameSize)
	for i := 0; i < hourFrames; i++ {
		src := base
		if i%2 == 1 {
			src = animated
		}
		copy(hourBuf[i*editPauseFrameSize:], src)
	}

	b.Run("GlobalCompare", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			_ = comparePauseFrames(base, animated)
		}
	})

	b.Run("RegionalCompare", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			_ = comparePauseFrameRegions(base, animated)
		}
	})

	b.Run("HourStreamGlobal", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			prev := hourBuf[:editPauseFrameSize]
			ref := hourBuf[:editPauseFrameSize]
			tracker := newPauseRunTracker("bench-global", int64(hourFrames)*editPauseSampleIntervalMs)
			for f := 1; f < hourFrames; f++ {
				cur := hourBuf[f*editPauseFrameSize : (f+1)*editPauseFrameSize]
				black := isBlackPauseFrame(cur)
				adj := comparePauseFrames(prev, cur)
				var refDiff editPauseFrameDiff
				if tracker.inRun {
					refDiff = comparePauseFrames(ref, cur)
				}
				if tracker.addSample(int64(f)*editPauseSampleIntervalMs, black, adj, refDiff) {
					ref = prev
				}
				prev = cur
			}
			_ = tracker.finish()
		}
	})

	b.Run("HourStreamRegional", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			_, err := scorePauseFrameStream(context.Background(), bytes.NewReader(hourBuf), "bench-regional", int64(hourFrames)*editPauseSampleIntervalMs, nil)
			if err != nil {
				b.Fatalf("scorePauseFrameStream failed: %v", err)
			}
		}
	})
}
