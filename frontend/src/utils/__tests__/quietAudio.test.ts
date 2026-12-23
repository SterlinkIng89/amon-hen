import { describe, it, expect } from "vitest";
import {
  QUIET_AUDIO_MIN_DURATION_MS,
  QUIET_AUDIO_PEAK_THRESHOLD,
  quietAudioRanges,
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
