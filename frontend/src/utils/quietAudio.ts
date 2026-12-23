import type { EditRange } from "./videoEdits";

export const QUIET_AUDIO_PEAK_THRESHOLD = 0.01;
export const QUIET_AUDIO_MIN_DURATION_MS = 5000;

export function quietAudioRanges(
  peaks: readonly number[],
  bucketMs: number,
  durationMs: number,
): readonly EditRange[] {
  if (
    peaks.length === 0 ||
    !Number.isFinite(bucketMs) ||
    bucketMs <= 0 ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0
  ) {
    return [];
  }

  const ranges: EditRange[] = [];
  let runStartMs: number | null = null;
  let runEndMs = 0;

  for (let i = 0; i < peaks.length; i += 1) {
    const peak = peaks[i];
    if (!Number.isFinite(peak) || peak < 0 || peak > 1) {
      return [];
    }

    const bucketStartMs = i * bucketMs;
    if (bucketStartMs >= durationMs) {
      continue;
    }

    const bucketEndMs = Math.min((i + 1) * bucketMs, durationMs);

    if (peak <= QUIET_AUDIO_PEAK_THRESHOLD) {
      if (runStartMs === null) {
        runStartMs = bucketStartMs;
      }
      runEndMs = bucketEndMs;
    } else if (runStartMs !== null) {
      if (runEndMs - runStartMs >= QUIET_AUDIO_MIN_DURATION_MS) {
        ranges.push({ startMs: runStartMs, endMs: runEndMs });
      }
      runStartMs = null;
    }
  }

  if (runStartMs !== null && runEndMs - runStartMs >= QUIET_AUDIO_MIN_DURATION_MS) {
    ranges.push({ startMs: runStartMs, endMs: runEndMs });
  }

  return ranges;
}
