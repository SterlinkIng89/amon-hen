import {
  addSplits,
  isValidDuration,
  isValidRange,
  mergeRanges,
  subtractRange,
  type EditPlan,
  type EditRange,
} from "./videoEdits";

export type PauseReview = EditRange & {
  id: string;
  reason: string;
  decision: "pending" | "keep" | "remove";
};

export type SuggestionSourceKind = "motion" | "quiet";

export const QUIET_SUGGESTION_PREFIX = "quiet:";

export function isQuietSuggestion(item: Pick<PauseReview, "id">): boolean {
  return item.id.startsWith(QUIET_SUGGESTION_PREFIX);
}

export function suggestionSourceKind(
  reviews: readonly PauseReview[],
): SuggestionSourceKind | null {
  if (reviews.length === 0) return null;
  return reviews.some(isQuietSuggestion) ? "quiet" : "motion";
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
