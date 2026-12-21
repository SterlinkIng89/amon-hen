import { renderHook, act } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { useVideoEdits } from "../useVideoEdits";
import { keptRanges } from "../../utils/videoEdits";

function totalMs(plan: ReturnType<typeof useVideoEdits>["plan"]): number {
  return keptRanges(plan).reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
}

describe("useVideoEdits", () => {
  it("initializes cleanly with empty splits, no removals, and disabled undo/redo", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 7200000),
    );

    expect(result.current.plan).toEqual({
      durationMs: 7200000,
      splits: [],
      removed: [],
    });
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
    expect(result.current.dirty).toBe(false);
  });

  it("supports splitting, removing the middle, undo, and redo round-trip", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 7200000),
    );

    act(() => {
      result.current.dispatch({ type: "split", atMs: 2700000 });
      result.current.dispatch({ type: "split", atMs: 4500000 });
    });

    expect(totalMs(result.current.plan)).toBe(7200000);
    expect(result.current.plan.splits).toEqual([2700000, 4500000]);
    expect(result.current.dirty).toBe(true);
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);

    act(() => {
      result.current.dispatch({
        type: "remove",
        range: { startMs: 2700000, endMs: 4500000 },
      });
    });

    expect(totalMs(result.current.plan)).toBe(5400000);
    expect(result.current.plan.removed).toEqual([
      { startMs: 2700000, endMs: 4500000 },
    ]);

    act(() => {
      result.current.undo();
    });

    expect(totalMs(result.current.plan)).toBe(7200000);
    expect(result.current.plan.removed).toEqual([]);
    expect(result.current.plan.splits).toEqual([2700000, 4500000]);
    expect(result.current.canRedo).toBe(true);

    act(() => {
      result.current.redo();
    });

    expect(totalMs(result.current.plan)).toBe(5400000);
    expect(result.current.plan.removed).toEqual([
      { startMs: 2700000, endMs: 4500000 },
    ]);
    expect(result.current.canRedo).toBe(false);

    // Undo all the way back to initial clean state
    act(() => {
      result.current.undo();
      result.current.undo();
      result.current.undo();
    });

    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
    expect(result.current.dirty).toBe(false);
  });

  it("preserves redo stack on no-op actions and clears it on a new effective branch", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );

    act(() => {
      result.current.dispatch({ type: "split", atMs: 2000 });
      result.current.dispatch({ type: "split", atMs: 5000 });
      result.current.undo();
    });

    expect(result.current.canRedo).toBe(true);

    // No-op: duplicate split, invalid split, removing all media
    act(() => {
      result.current.dispatch({ type: "split", atMs: 2000 });
      result.current.dispatch({ type: "split", atMs: 0 });
      result.current.dispatch({
        type: "remove",
        range: { startMs: 0, endMs: 10000 },
      });
    });

    expect(result.current.canRedo).toBe(true);
    expect(result.current.plan.splits).toEqual([2000]);

    // New branch clears redo
    act(() => {
      result.current.dispatch({ type: "split", atMs: 7000 });
    });

    expect(result.current.canRedo).toBe(false);
    expect(result.current.plan.splits).toEqual([2000, 7000]);
  });

  it("bounds undo history to 100 effective changes", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );

    act(() => {
      for (let i = 1; i <= 105; i++) {
        result.current.dispatch({ type: "split", atMs: i * 10 });
      }
    });

    expect(result.current.plan.splits).toHaveLength(105);

    act(() => {
      for (let i = 0; i < 120; i++) {
        result.current.undo();
      }
    });

    expect(result.current.canUndo).toBe(false);
    // Earliest 5 splits remain as the floor state after 100 undos
    expect(result.current.plan.splits).toHaveLength(5);
    expect(result.current.plan.splits[0]).toBe(10);
    expect(result.current.plan.splits[4]).toBe(50);
  });

  it("does not reset on ordinary rerenders with the same path and duration", () => {
    const { result, rerender } = renderHook(
      ({ path, durationMs }) => useVideoEdits(path, durationMs),
      { initialProps: { path: "C:/videos/a.mp4", durationMs: 10000 } },
    );

    act(() => {
      result.current.dispatch({ type: "split", atMs: 3000 });
    });

    rerender({ path: "C:/videos/a.mp4", durationMs: 10000 });

    expect(result.current.plan.splits).toEqual([3000]);
    expect(result.current.dirty).toBe(true);
    expect(result.current.canUndo).toBe(true);
  });

  it("resets history completely when path changes and never applies prior history to the new source", () => {
    const { result, rerender } = renderHook(
      ({ path, durationMs }) => useVideoEdits(path, durationMs),
      { initialProps: { path: "C:/videos/a.mp4", durationMs: 10000 } },
    );

    act(() => {
      result.current.dispatch({ type: "split", atMs: 3000 });
      result.current.dispatch({
        type: "remove",
        range: { startMs: 3000, endMs: 5000 },
      });
      result.current.undo();
    });

    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(true);

    rerender({ path: "C:/videos/b.mp4", durationMs: 20000 });

    expect(result.current.plan).toEqual({
      durationMs: 20000,
      splits: [],
      removed: [],
    });
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
    expect(result.current.dirty).toBe(false);

    // Calling undo/redo on the new source must be a no-op
    act(() => {
      result.current.undo();
      result.current.redo();
    });

    expect(result.current.plan).toEqual({
      durationMs: 20000,
      splits: [],
      removed: [],
    });
  });

  it("resets plan and history when reset() is called explicitly", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );

    act(() => {
      result.current.dispatch({ type: "split", atMs: 4000 });
      result.current.dispatch({
        type: "remove",
        range: { startMs: 4000, endMs: 6000 },
      });
    });

    act(() => {
      result.current.reset();
    });

    expect(result.current.plan).toEqual({
      durationMs: 10000,
      splits: [],
      removed: [],
    });
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
    expect(result.current.dirty).toBe(false);
  });

  it("updates durationMs cleanly when metadata loads for the same unedited path", () => {
    const { result, rerender } = renderHook(
      ({ path, durationMs }) => useVideoEdits(path, durationMs),
      { initialProps: { path: "C:/videos/a.mp4", durationMs: 0 } },
    );

    rerender({ path: "C:/videos/a.mp4", durationMs: 15000 });

    expect(result.current.plan).toEqual({
      durationMs: 15000,
      splits: [],
      removed: [],
    });
    expect(result.current.canUndo).toBe(false);
    expect(result.current.dirty).toBe(false);
  });
});
