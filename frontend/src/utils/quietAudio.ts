import { QUIET_SUGGESTION_PREFIX, type PauseReview } from "./pauseReview";
import { isValidDuration, isValidRange, type EditRange } from "./videoEdits";

export const QUIET_AUDIO_PEAK_THRESHOLD = 0.01;
export const QUIET_AUDIO_MIN_DURATION_MS = 5000;
export const QUIET_CUT_PADDING_MS = 3000;
export const QUIET_CUT_MIN_RUN_MS = QUIET_CUT_PADDING_MS * 2;
export { QUIET_SUGGESTION_PREFIX };
const QUIET_SUGGESTION_REASON = "Quiet audio (low peaks)";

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

export function quietCutSuggestions(
  ranges: readonly EditRange[],
  durationMs: number,
  revision: string,
): PauseReview[] {
  const safeRevision = revision.trim();
  if (!isValidDuration(durationMs) || safeRevision.length === 0 || ranges.length === 0) {
    return [];
  }

  const suggestions: PauseReview[] = [];
  for (let i = 0; i < ranges.length; i += 1) {
    const range = ranges[i];
    if (!isValidRange(range, durationMs)) {
      continue;
    }
    if (range.endMs - range.startMs <= QUIET_CUT_MIN_RUN_MS) {
      continue;
    }

    const startMs = range.startMs + QUIET_CUT_PADDING_MS;
    const endMs = range.endMs - QUIET_CUT_PADDING_MS;
    if (endMs <= startMs) {
      continue;
    }

    suggestions.push({
      id: `${QUIET_SUGGESTION_PREFIX}${safeRevision}:${startMs}-${endMs}`,
      startMs,
      endMs,
      reason: QUIET_SUGGESTION_REASON,
      decision: "pending",
    });
  }

  return suggestions;
}
