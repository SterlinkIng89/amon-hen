import { useCallback, useState } from "react";
import {
  applyEdit,
  type EditAction,
  type EditPlan,
} from "../utils/videoEdits";

const MAX_HISTORY = 100;

interface EditHistoryState {
  readonly path: string;
  readonly past: readonly EditPlan[];
  readonly present: EditPlan;
  readonly future: readonly EditPlan[];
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
    present: createInitialPlan(durationMs),
    future: [],
  };
}

function isCleanState(state: EditHistoryState): boolean {
  return (
    state.past.length === 0 &&
    state.future.length === 0 &&
    state.present.splits.length === 0 &&
    state.present.removed.length === 0
  );
}

export interface UseVideoEditsResult {
  readonly plan: EditPlan;
  readonly dispatch: (action: EditAction) => void;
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
    (isCleanState(state) && state.present.durationMs !== durationMs);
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
        const nextPresent = applyEdit(current.present, action);
        if (nextPresent === current.present) {
          return current === prev ? prev : current;
        }
        const nextPast = [...current.past, current.present];
        const boundedPast =
          nextPast.length > MAX_HISTORY
            ? nextPast.slice(nextPast.length - MAX_HISTORY)
            : nextPast;
        return {
          path: current.path,
          past: boundedPast,
          present: nextPresent,
          future: [],
        };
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
        path: prev.path,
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
        path: prev.path,
        past: [...prev.past, prev.present],
        present: next,
        future: remainingFuture,
      };
    });
  }, [path, durationMs]);

  const reset = useCallback(() => {
    setState(createInitialState(path, durationMs));
  }, [path, durationMs]);

  const dirty =
    effectiveState.present.splits.length > 0 ||
    effectiveState.present.removed.length > 0;

  return {
    plan: effectiveState.present,
    dispatch,
    undo,
    redo,
    canUndo: effectiveState.past.length > 0,
    canRedo: effectiveState.future.length > 0,
    dirty,
    reset,
  };
}
