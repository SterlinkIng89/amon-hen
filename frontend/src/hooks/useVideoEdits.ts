import { useCallback, useMemo, useState } from "react";
import {
  applyEdit,
  isValidRange,
  type EditAction,
  type EditPlan,
  type EditRange,
} from "../utils/videoEdits";
import {
  effectivePlan,
  rangesOverlap,
  wouldDeleteAll,
  type PauseReview,
} from "../utils/pauseReview";

const MAX_HISTORY = 100;

interface EditSnapshot {
  readonly manual: EditPlan;
  readonly reviews: readonly PauseReview[];
}

interface EditHistoryState {
  readonly path: string;
  readonly past: readonly EditSnapshot[];
  readonly present: EditSnapshot;
  readonly future: readonly EditSnapshot[];
  readonly sourceSuggestions: readonly PauseReview[];
}

function createInitialPlan(durationMs: number): EditPlan {
  return {
    durationMs,
    splits: [],
    removed: [],
  };
}

function createInitialState(path: string, durationMs: number): EditHistoryState {
  return {
    path,
    past: [],
    present: {
      manual: createInitialPlan(durationMs),
      reviews: [],
    },
    future: [],
    sourceSuggestions: [],
  };
}

function isCleanState(state: EditHistoryState): boolean {
  return (
    state.past.length === 0 &&
    state.future.length === 0 &&
    state.present.manual.splits.length === 0 &&
    state.present.manual.removed.length === 0 &&
    state.present.reviews.length === 0 &&
    state.sourceSuggestions.length === 0
  );
}

function normalizeSuggestions(
  items: readonly PauseReview[],
  durationMs: number,
): PauseReview[] {
  const seenIds = new Set<string>();
  const normalized: PauseReview[] = [];
  for (const item of items) {
    if (seenIds.has(item.id) || !isValidRange(item, durationMs)) {
      continue;
    }
    seenIds.add(item.id);
    normalized.push({
      id: item.id,
      startMs: item.startMs,
      endMs: item.endMs,
      reason: item.reason,
      decision: "pending",
    });
  }
  return normalized;
}

function suggestionsMatch(
  a: readonly PauseReview[],
  b: readonly PauseReview[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].startMs !== b[i].startMs ||
      a[i].endMs !== b[i].endMs ||
      a[i].reason !== b[i].reason
    ) {
      return false;
    }
  }
  return true;
}

function hasReviewedChoices(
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

function pushSnapshot(
  current: EditHistoryState,
  nextPresent: EditSnapshot,
): EditHistoryState {
  const nextPast = [...current.past, current.present];
  const boundedPast =
    nextPast.length > MAX_HISTORY
      ? nextPast.slice(nextPast.length - MAX_HISTORY)
      : nextPast;
  return {
    ...current,
    past: boundedPast,
    present: nextPresent,
    future: [],
  };
}

export interface UseVideoEditsResult {
  readonly plan: EditPlan;
  readonly manual: EditPlan;
  readonly reviews: PauseReview[];
  readonly dispatch: (action: EditAction) => void;
  readonly seedCached: (items: readonly PauseReview[]) => void;
  readonly loadSuggestions: (items: readonly PauseReview[]) => void;
  readonly review: (
    id: string,
    decision: PauseReview["decision"],
    range: EditRange,
  ) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly dirty: boolean;
  readonly reset: () => void;
}

export function useVideoEdits(
  path: string,
  durationMs: number,
): UseVideoEditsResult {
  const [state, setState] = useState<EditHistoryState>(() =>
    createInitialState(path, durationMs),
  );

  const needsReset =
    state.path !== path ||
    (isCleanState(state) && state.present.manual.durationMs !== durationMs);
  const effectiveState = needsReset
    ? createInitialState(path, durationMs)
    : state;

  // Adjust state synchronously on source switch or clean metadata load
  // so stale history is never exposed for the new source.
  if (needsReset) {
    setState(effectiveState);
  }

  const dispatch = useCallback(
    (action: EditAction) => {
      setState((prev) => {
        const current =
          prev.path !== path ? createInitialState(path, durationMs) : prev;
        const nextManual = applyEdit(current.present.manual, action);
        if (nextManual === current.present.manual) {
          return current === prev ? prev : current;
        }
        return pushSnapshot(current, {
          manual: nextManual,
          reviews: current.present.reviews,
        });
      });
    },
    [path, durationMs],
  );

  const seedCached = useCallback(
    (items: readonly PauseReview[]) => {
      setState((prev) => {
        const current =
          prev.path !== path ? createInitialState(path, durationMs) : prev;
        if (!isCleanState(current)) {
          return current === prev ? prev : current;
        }
        const normalized = normalizeSuggestions(
          items,
          current.present.manual.durationMs,
        );
        if (normalized.length === 0) {
          return current === prev ? prev : current;
        }
        return {
          ...current,
          present: {
            manual: current.present.manual,
            reviews: normalized,
          },
          sourceSuggestions: normalized,
        };
      });
    },
    [path, durationMs],
  );

  const loadSuggestions = useCallback(
    (items: readonly PauseReview[]) => {
      setState((prev) => {
        const current =
          prev.path !== path ? createInitialState(path, durationMs) : prev;
        const targetDuration = current.present.manual.durationMs;
        const normalized = normalizeSuggestions(items, targetDuration);

        if (
          suggestionsMatch(current.sourceSuggestions, normalized) ||
          hasReviewedChoices(current.present.reviews, current.sourceSuggestions)
        ) {
          return current === prev ? prev : current;
        }

        return {
          ...current,
          present: {
            manual: current.present.manual,
            reviews: normalized,
          },
          sourceSuggestions: normalized,
        };
      });
    },
    [path, durationMs],
  );

  const review = useCallback(
    (id: string, decision: PauseReview["decision"], range: EditRange) => {
      setState((prev) => {
        const current =
          prev.path !== path ? createInitialState(path, durationMs) : prev;
        const targetDuration = current.present.manual.durationMs;
        const index = current.present.reviews.findIndex(
          (item) => item.id === id,
        );
        if (index === -1) {
          return current === prev ? prev : current;
        }

        const existing = current.present.reviews[index];
        if (!isValidRange(range, targetDuration)) {
          return current === prev ? prev : current;
        }

        if (
          current.present.reviews.some(
            (other) => other.id !== id && rangesOverlap(other, range),
          )
        ) {
          return current === prev ? prev : current;
        }

        if (
          existing.decision === decision &&
          existing.startMs === range.startMs &&
          existing.endMs === range.endMs
        ) {
          return current === prev ? prev : current;
        }

        const nextReviews = current.present.reviews.map((item, idx) =>
          idx === index
            ? {
                ...item,
                startMs: range.startMs,
                endMs: range.endMs,
                decision,
              }
            : item,
        );

        if (
          decision === "remove" &&
          wouldDeleteAll(current.present.manual, nextReviews)
        ) {
          return current === prev ? prev : current;
        }

        return pushSnapshot(current, {
          manual: current.present.manual,
          reviews: nextReviews,
        });
      });
    },
    [path, durationMs],
  );

  const undo = useCallback(() => {
    setState((prev) => {
      if (prev.path !== path) {
        return createInitialState(path, durationMs);
      }
      if (prev.past.length === 0) {
        return prev;
      }
      const previous = prev.past[prev.past.length - 1];
      return {
        ...prev,
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future],
      };
    });
  }, [path, durationMs]);

  const redo = useCallback(() => {
    setState((prev) => {
      if (prev.path !== path) {
        return createInitialState(path, durationMs);
      }
      if (prev.future.length === 0) {
        return prev;
      }
      const [next, ...remainingFuture] = prev.future;
      return {
        ...prev,
        past: [...prev.past, prev.present],
        present: next,
        future: remainingFuture,
      };
    });
  }, [path, durationMs]);

  const reset = useCallback(() => {
    setState(createInitialState(path, durationMs));
  }, [path, durationMs]);

  const plan = useMemo(
    () => effectivePlan(effectiveState.present.manual, effectiveState.present.reviews),
    [effectiveState.present.manual, effectiveState.present.reviews],
  );

  const reviews = useMemo(
    () => [...effectiveState.present.reviews],
    [effectiveState.present.reviews],
  );

  const dirty =
    effectiveState.present.manual.splits.length > 0 ||
    effectiveState.present.manual.removed.length > 0 ||
    hasReviewedChoices(
      effectiveState.present.reviews,
      effectiveState.sourceSuggestions,
    );

  return {
    plan,
    manual: effectiveState.present.manual,
    reviews,
    dispatch,
    seedCached,
    loadSuggestions,
    review,
    undo,
    redo,
    canUndo: effectiveState.past.length > 0,
    canRedo: effectiveState.future.length > 0,
    dirty,
    reset,
  };
}
