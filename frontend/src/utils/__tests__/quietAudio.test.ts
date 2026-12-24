import { describe, it, expect } from "vitest";
import {
  QUIET_AUDIO_MIN_DURATION_MS,
  QUIET_AUDIO_PEAK_THRESHOLD,
  QUIET_CUT_MIN_RUN_MS,
  QUIET_CUT_PADDING_MS,
  quietAudioRanges,
  quietCutSuggestions,
} from "../quietAudio";

describe("quietAudioRanges", () => {
  it("exports the expected threshold and minimum duration constants", () => {
    expect(QUIET_AUDIO_PEAK_THRESHOLD).toBe(0.01);
    expect(QUIET_AUDIO_MIN_DURATION_MS).toBe(5000);
  });

  it("highlights a contiguous run of exactly 5000 ms at or below threshold", () => {
    // 1000ms buckets: quiet at [2000, 7000) -> exact 5000ms
    const peaks = [0.5, 0.5, 0.0, 0.01, 0.005, 0.01, 0.0, 0.2];
    expect(quietAudioRanges(peaks, 1000, 8000)).toEqual([
      { startMs: 2000, endMs: 7000 },
    ]);
  });

  it("excludes runs of 4999 ms just below the minimum duration", () => {
    // 4999ms total duration, all quiet -> clipped to 4999ms -> excluded
    const peaks = [0, 0, 0, 0, 0];
    expect(quietAudioRanges(peaks, 1000, 4999)).toEqual([]);
  });

  it("clips the last bucket to source duration through EOF", () => {
    // 6 buckets of 1000ms = 6000ms nominal, clipped to 5400ms
    const peaks = [0, 0, 0, 0, 0, 0];
    expect(quietAudioRanges(peaks, 1000, 5400)).toEqual([
      { startMs: 0, endMs: 5400 },
    ]);
  });

  it("never returns a range extending past source duration even with extra buckets", () => {
    const peaks = Array.from({ length: 20 }, () => 0);
    expect(quietAudioRanges(peaks, 1000, 7500)).toEqual([
      { startMs: 0, endMs: 7500 },
    ]);
  });

  it("supports variable bucketMs values accurately", () => {
    // 250ms buckets: 20 quiet buckets = 5000ms, 19 quiet buckets = 4750ms
    const exact = [0.5, ...Array.from({ length: 20 }, () => 0.01), 0.5];
    expect(quietAudioRanges(exact, 250, 10_000)).toEqual([
      { startMs: 250, endMs: 5250 },
    ]);

    const short = [0.5, ...Array.from({ length: 19 }, () => 0), 0.5];
    expect(quietAudioRanges(short, 250, 10_000)).toEqual([]);

    // 1500ms buckets: 4 buckets = 6000ms, 3 buckets = 4500ms
    const coarse = [0, 0, 0, 0, 0.2, 0, 0, 0];
    expect(quietAudioRanges(coarse, 1500, 12_000)).toEqual([
      { startMs: 0, endMs: 6000 },
    ]);
  });

  it("splits runs when a single bucket exceeds the threshold", () => {
    // Two 5s quiet runs separated by a single 0.0101 spike
    const peaks = [
      ...Array.from({ length: 5 }, () => 0.01),
      0.0101,
      ...Array.from({ length: 5 }, () => 0),
    ];
    expect(quietAudioRanges(peaks, 1000, 11_000)).toEqual([
      { startMs: 0, endMs: 5000 },
      { startMs: 6000, endMs: 11_000 },
    ]);
  });

  it("does not infer quiet audio from missing trailing buckets", () => {
    // Only 3s of peaks provided for a 20s video -> no highlight
    const peaks = [0, 0, 0];
    expect(quietAudioRanges(peaks, 1000, 20_000)).toEqual([]);
  });

  it("returns empty for empty input and malformed parameters", () => {
    expect(quietAudioRanges([], 1000, 10_000)).toEqual([]);
    expect(quietAudioRanges([0, 0, 0, 0, 0, 0], 0, 10_000)).toEqual([]);
    expect(quietAudioRanges([0, 0, 0, 0, 0, 0], -500, 10_000)).toEqual([]);
    expect(quietAudioRanges([0, 0, 0, 0, 0, 0], Number.NaN, 10_000)).toEqual([]);
    expect(quietAudioRanges([0, 0, 0, 0, 0, 0], Number.POSITIVE_INFINITY, 10_000)).toEqual([]);
    expect(quietAudioRanges([0, 0, 0, 0, 0, 0], 1000, 0)).toEqual([]);
    expect(quietAudioRanges([0, 0, 0, 0, 0, 0], 1000, -1000)).toEqual([]);
    expect(quietAudioRanges([0, 0, 0, 0, 0, 0], 1000, Number.NaN)).toEqual([]);
    expect(quietAudioRanges([0, 0, 0, 0, 0, 0], 1000, Number.POSITIVE_INFINITY)).toEqual([]);
  });

  it("rejects envelopes containing nonfinite or out-of-range peaks", () => {
    const valid = [0, 0, 0, 0, 0, 0];
    expect(quietAudioRanges([...valid, Number.NaN], 1000, 10_000)).toEqual([]);
    expect(quietAudioRanges([...valid, Number.POSITIVE_INFINITY], 1000, 10_000)).toEqual([]);
    expect(quietAudioRanges([...valid, Number.NEGATIVE_INFINITY], 1000, 10_000)).toEqual([]);
    expect(quietAudioRanges([...valid, -0.01], 1000, 10_000)).toEqual([]);
    expect(quietAudioRanges([...valid, 1.01], 1000, 10_000)).toEqual([]);
  });
});

describe("quietCutSuggestions", () => {
  it("exports the expected padding and minimum run constants", () => {
    expect(QUIET_CUT_PADDING_MS).toBe(3000);
    expect(QUIET_CUT_MIN_RUN_MS).toBe(6000);
  });

  it("proposes 13-27s from a 10-30s quiet run with stable quiet id, revision, bounds, and pending decision", () => {
    const result = quietCutSuggestions(
      [{ startMs: 10_000, endMs: 30_000 }],
      60_000,
      "rev-abc",
    );

    expect(result).toEqual([
      {
        id: "quiet:rev-abc:13000-27000",
        startMs: 13_000,
        endMs: 27_000,
        reason: "Quiet audio (low peaks)",
        decision: "pending",
      },
    ]);
  });

  it("excludes 5000ms and 6000ms runs and emits a 1ms suggestion for 6001ms", () => {
    expect(quietCutSuggestions([{ startMs: 0, endMs: 5000 }], 20_000, "r1")).toEqual([]);
    expect(quietCutSuggestions([{ startMs: 0, endMs: 6000 }], 20_000, "r1")).toEqual([]);
    expect(quietCutSuggestions([{ startMs: 0, endMs: 6001 }], 20_000, "r1")).toEqual([
      {
        id: "quiet:r1:3000-3001",
        startMs: 3000,
        endMs: 3001,
        reason: "Quiet audio (low peaks)",
        decision: "pending",
      },
    ]);
  });

  it("handles multiple runs, silence at file edges, partial last buckets, and all-zero valid audio", () => {
    const durationMs = 50_400;
    const ranges = [
      { startMs: 0, endMs: 10_000 }, // leading edge silence -> 3000-7000
      { startMs: 15_000, endMs: 21_000 }, // exact 6000ms -> skipped
      { startMs: 25_000, endMs: 35_000 }, // middle -> 28000-32000
      { startMs: 44_000, endMs: 50_400 }, // trailing partial bucket -> 47000-47400
    ];

    expect(quietCutSuggestions(ranges, durationMs, "rev-edge")).toEqual([
      {
        id: "quiet:rev-edge:3000-7000",
        startMs: 3000,
        endMs: 7000,
        reason: "Quiet audio (low peaks)",
        decision: "pending",
      },
      {
        id: "quiet:rev-edge:28000-32000",
        startMs: 28_000,
        endMs: 32_000,
        reason: "Quiet audio (low peaks)",
        decision: "pending",
      },
      {
        id: "quiet:rev-edge:47000-47400",
        startMs: 47_000,
        endMs: 47_400,
        reason: "Quiet audio (low peaks)",
        decision: "pending",
      },
    ]);

    // All-zero valid audio preserves 3s at both ends
    const allZeroPeaks = Array.from({ length: 12 }, () => 0);
    const allZeroRanges = quietAudioRanges(allZeroPeaks, 1000, 12_000);
    expect(quietCutSuggestions(allZeroRanges, 12_000, "rev-zero")).toEqual([
      {
        id: "quiet:rev-zero:3000-9000",
        startMs: 3000,
        endMs: 9000,
        reason: "Quiet audio (low peaks)",
        decision: "pending",
      },
    ]);
  });

  it("changes IDs when revision changes so stale revisions never collide", () => {
    const a = quietCutSuggestions([{ startMs: 10_000, endMs: 30_000 }], 60_000, "rev-1");
    const b = quietCutSuggestions([{ startMs: 10_000, endMs: 30_000 }], 60_000, "rev-2");
    expect(a[0].id).not.toBe(b[0].id);
  });

  it("returns empty for invalid duration, missing revision, or invalid ranges", () => {
    expect(quietCutSuggestions([{ startMs: 10_000, endMs: 30_000 }], 0, "rev-1")).toEqual([]);
    expect(quietCutSuggestions([{ startMs: 10_000, endMs: 30_000 }], -1, "rev-1")).toEqual([]);
    expect(quietCutSuggestions([{ startMs: 10_000, endMs: 30_000 }], Number.NaN, "rev-1")).toEqual([]);
    expect(quietCutSuggestions([{ startMs: 10_000, endMs: 30_000 }], 60_000, "")).toEqual([]);
    expect(quietCutSuggestions([{ startMs: 10_000, endMs: 30_000 }], 60_000, "   ")).toEqual([]);
    expect(
      quietCutSuggestions(
        [
          { startMs: 10_000, endMs: 70_000 }, // exceeds durationMs
          { startMs: 30_000, endMs: 10_000 }, // reversed
          { startMs: -1000, endMs: 20_000 }, // negative start
          { startMs: Number.NaN, endMs: 20_000 }, // non-finite
        ],
        60_000,
        "rev-1",
      ),
    ).toEqual([]);
  });

  it("processes 150,000 peaks and quiet range suggestion generation linearly", () => {
    const peaks = new Array<number>(150_000);
    for (let i = 0; i < peaks.length; i += 1) {
      // Alternate 100 quiet buckets (10s at 100ms) and 100 loud buckets
      peaks[i] = Math.floor(i / 100) % 2 === 0 ? 0.005 : 0.4;
    }
    const durationMs = 150_000 * 100;

    const rangeStart = performance.now();
    const ranges = quietAudioRanges(peaks, 100, durationMs);
    const rangeElapsedMs = performance.now() - rangeStart;

    const suggestStart = performance.now();
    const suggestions = quietCutSuggestions(ranges, durationMs, "rev-perf");
    const suggestElapsedMs = performance.now() - suggestStart;

    expect(ranges.length).toBe(750);
    expect(suggestions.length).toBe(750);
    expect(suggestions[0]).toMatchObject({ startMs: 3000, endMs: 7000, decision: "pending" });
    expect(rangeElapsedMs).toBeLessThan(2000);
    expect(suggestElapsedMs).toBeLessThan(200);
  });
});
