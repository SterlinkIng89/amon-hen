import {
  addSplits,
  isValidDuration,
  isValidRange,
  mergeRanges,
  subtractRange,
  type EditPlan,
  type EditRange,
} from "./videoEdits";

export type PauseEvidenceKind = "quiet" | "motion" | "both";

export type PauseReview = EditRange & {
  id: string;
  reason: string;
  decision: "pending" | "keep" | "remove";
  evidence?: PauseEvidenceKind;
};

export type SuggestionSourceKind = "motion" | "quiet" | "combined";

export const QUIET_SUGGESTION_PREFIX = "quiet:";
export const COMBINED_SUGGESTION_PREFIX = "combined:";
export const QUIET_CUT_PADDING_MS = 3000;
export const QUIET_CUT_MIN_RUN_MS = QUIET_CUT_PADDING_MS * 2;

export const EVIDENCE_LABEL: Record<PauseEvidenceKind, string> = {
  quiet: "Quiet audio",
  motion: "Low motion",
  both: "Both",
};

export function isQuietSuggestion(item: Pick<PauseReview, "id">): boolean {
  return item.id.startsWith(QUIET_SUGGESTION_PREFIX);
}

export function isCombinedSuggestion(item: Pick<PauseReview, "id">): boolean {
  return item.id.startsWith(COMBINED_SUGGESTION_PREFIX);
}

export function suggestionSourceKind(
  reviews: readonly PauseReview[],
): SuggestionSourceKind | null {
  if (reviews.length === 0) return null;
  if (reviews.some(isCombinedSuggestion)) return "combined";
  return reviews.some(isQuietSuggestion) ? "quiet" : "motion";
}

interface SweepEvent {
  readonly timeMs: number;
  readonly kind: "motion" | "quiet" | "protected";
  readonly delta: 1 | -1;
}

export function combinePauseEvidence(
  rawQuietRanges: readonly EditRange[],
  motionRanges: readonly EditRange[],
  durationMs: number,
  revision: string,
): PauseReview[] {
  const safeRevision = revision.trim();
  if (!isValidDuration(durationMs) || safeRevision.length === 0) {
    return [];
  }

  const mergedQuiet = mergeRanges(
    rawQuietRanges.filter((range) => isValidRange(range, durationMs)),
  );
  const mergedMotion = mergeRanges(
    motionRanges.filter((range) => isValidRange(range, durationMs)),
  );

  const events: SweepEvent[] = [];

  for (const range of mergedQuiet) {
    if (range.endMs - range.startMs <= QUIET_CUT_MIN_RUN_MS) {
      continue;
    }
    const innerStartMs = range.startMs + QUIET_CUT_PADDING_MS;
    const innerEndMs = range.endMs - QUIET_CUT_PADDING_MS;
    events.push({ timeMs: range.startMs, kind: "protected", delta: 1 });
    events.push({ timeMs: innerStartMs, kind: "protected", delta: -1 });
    events.push({ timeMs: innerStartMs, kind: "quiet", delta: 1 });
    events.push({ timeMs: innerEndMs, kind: "quiet", delta: -1 });
    events.push({ timeMs: innerEndMs, kind: "protected", delta: 1 });
    events.push({ timeMs: range.endMs, kind: "protected", delta: -1 });
  }

  for (const range of mergedMotion) {
    events.push({ timeMs: range.startMs, kind: "motion", delta: 1 });
    events.push({ timeMs: range.endMs, kind: "motion", delta: -1 });
  }

  if (events.length === 0) {
    return [];
  }

  events.sort((a, b) => a.timeMs - b.timeMs);

  const segments: Array<{ startMs: number; endMs: number; evidence: PauseEvidenceKind }> = [];
  let motionCount = 0;
  let quietCount = 0;
  let protectedCount = 0;
  let i = 0;

  while (i < events.length) {
    const timeMs = events[i].timeMs;
    while (i < events.length && events[i].timeMs === timeMs) {
      const event = events[i];
      if (event.kind === "motion") motionCount += event.delta;
      else if (event.kind === "quiet") quietCount += event.delta;
      else protectedCount += event.delta;
      i += 1;
    }

    if (i >= events.length) {
      break;
    }

    const nextTimeMs = events[i].timeMs;
    if (nextTimeMs <= timeMs || protectedCount > 0) {
      continue;
    }

    let evidence: PauseEvidenceKind | null = null;
    if (motionCount > 0 && quietCount > 0) {
      evidence = "both";
    } else if (motionCount > 0) {
      evidence = "motion";
    } else if (quietCount > 0) {
      evidence = "quiet";
    }

    if (evidence === null) {
      continue;
    }

    const prev = segments[segments.length - 1];
    if (prev && prev.endMs === timeMs && prev.evidence === evidence) {
      prev.endMs = nextTimeMs;
    } else {
      segments.push({ startMs: timeMs, endMs: nextTimeMs, evidence });
    }
  }

  return segments.map((seg) => ({
    id: `${COMBINED_SUGGESTION_PREFIX}${safeRevision}:${seg.evidence}:${seg.startMs}-${seg.endMs}`,
    startMs: seg.startMs,
    endMs: seg.endMs,
    reason: EVIDENCE_LABEL[seg.evidence],
    evidence: seg.evidence,
    decision: "pending",
  }));
}

export function summarizeProposedMs(ranges: readonly EditRange[]): number {
  const valid = ranges.filter(
    (range) =>
      Number.isFinite(range.startMs) &&
      Number.isFinite(range.endMs) &&
      range.startMs >= 0 &&
      range.endMs > range.startMs,
  );
  if (valid.length === 0) return 0;
  return mergeRanges(valid).reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
}

export function hasReviewedChoices(
  reviews: readonly PauseReview[],
  sourceSuggestions: readonly PauseReview[],
): boolean {
  if (reviews.length === 0) return false;
  const sourceById = new Map(sourceSuggestions.map((item) => [item.id, item]));
  return reviews.some((item) => {
    if (item.decision !== "pending") return true;
    const source = sourceById.get(item.id);
    return (
      !source ||
      source.startMs !== item.startMs ||
      source.endMs !== item.endMs
    );
  });
}

export function rangesOverlap(a: EditRange, b: EditRange): boolean {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}

function isFullDeletion(removed: readonly EditRange[], durationMs: number): boolean {
  return (
    removed.length === 1 &&
    removed[0].startMs === 0 &&
    removed[0].endMs === durationMs
  );
}

function computeSuggestionRemovals(
  reviews: readonly PauseReview[],
  durationMs: number,
): EditRange[] {
  const validRemoves: EditRange[] = [];
  const validSuppressions: EditRange[] = [];

  for (const item of reviews) {
    if (!isValidRange(item, durationMs)) {
      continue;
    }
    if (item.decision === "remove") {
      validRemoves.push({ startMs: item.startMs, endMs: item.endMs });
    } else {
      validSuppressions.push({ startMs: item.startMs, endMs: item.endMs });
    }
  }

  let suggestionRemovals = mergeRanges(validRemoves);
  for (const suppression of mergeRanges(validSuppressions)) {
    suggestionRemovals = subtractRange(suggestionRemovals, suppression);
  }
  return suggestionRemovals;
}

export function manualCutOverlaps(
  manual: EditPlan,
  range: EditRange,
): EditRange[] {
  if (!isValidDuration(manual.durationMs) || !isValidRange(range, manual.durationMs)) {
    return [];
  }
  const overlaps: EditRange[] = [];
  for (const cut of mergeRanges(manual.removed)) {
    const startMs = Math.max(cut.startMs, range.startMs);
    const endMs = Math.min(cut.endMs, range.endMs);
    if (startMs < endMs) {
      overlaps.push({ startMs, endMs });
    }
  }
  return overlaps;
}

export function wouldDeleteAll(
  manual: EditPlan,
  reviews: readonly PauseReview[],
): boolean {
  if (!isValidDuration(manual.durationMs)) {
    return false;
  }
  const suggestionRemovals = computeSuggestionRemovals(reviews, manual.durationMs);
  if (suggestionRemovals.length === 0) {
    return false;
  }
  const combinedRemoved = mergeRanges([
    ...suggestionRemovals,
    ...mergeRanges(manual.removed),
  ]);
  return isFullDeletion(combinedRemoved, manual.durationMs);
}

export function effectivePlan(
  manual: EditPlan,
  reviews: readonly PauseReview[],
): EditPlan {
  const { durationMs } = manual;
  if (!isValidDuration(durationMs)) {
    return manual;
  }

  const suggestionRemovals = computeSuggestionRemovals(reviews, durationMs);
  if (suggestionRemovals.length === 0) {
    return manual;
  }

  const combinedRemoved = mergeRanges([
    ...suggestionRemovals,
    ...mergeRanges(manual.removed),
  ]);

  if (isFullDeletion(combinedRemoved, durationMs)) {
    return manual;
  }

  return {
    durationMs,
    splits: addSplits(
      manual.splits,
      suggestionRemovals.flatMap((r) => [r.startMs, r.endMs]),
      durationMs,
    ),
    removed: combinedRemoved,
  };
}
