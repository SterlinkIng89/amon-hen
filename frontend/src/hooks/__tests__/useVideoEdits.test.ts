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

describe("useVideoEdits - pause review", () => {
  it("loads suggestions as pending so automatic analysis cannot change the final duration", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 7200000),
    );

    act(() => {
      result.current.loadSuggestions([
        {
          id: "p1",
          startMs: 10000,
          endMs: 20000,
          reason: "pause",
          decision: "remove",
        },
        {
          id: "p2",
          startMs: 30000,
          endMs: 40000,
          reason: "loading screen",
          decision: "pending",
        },
      ]);
    });

    expect(result.current.reviews).toEqual([
      {
        id: "p1",
        startMs: 10000,
        endMs: 20000,
        reason: "pause",
        decision: "pending",
      },
      {
        id: "p2",
        startMs: 30000,
        endMs: 40000,
        reason: "loading screen",
        decision: "pending",
      },
    ]);
    expect(result.current.manual.removed).toEqual([]);
    expect(result.current.plan.removed).toEqual([]);
    expect(totalMs(result.current.plan)).toBe(7200000);
    expect(result.current.dirty).toBe(false);
  });

  it("reverses a remove suggestion back to keep without restoring an overlapping manual cut", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );

    act(() => {
      result.current.dispatch({
        type: "remove",
        range: { startMs: 2000, endMs: 4000 },
      });
      result.current.loadSuggestions([
        {
          id: "s1",
          startMs: 3000,
          endMs: 6000,
          reason: "pause",
          decision: "pending",
        },
      ]);
    });

    act(() => {
      result.current.review("s1", "remove", { startMs: 3000, endMs: 6000 });
    });

    // Overlapping manual [2000, 4000] and suggestion [3000, 6000] union to [2000, 6000]
    expect(result.current.manual.removed).toEqual([{ startMs: 2000, endMs: 4000 }]);
    expect(result.current.plan.removed).toEqual([{ startMs: 2000, endMs: 6000 }]);
    expect(totalMs(result.current.plan)).toBe(6000);

    act(() => {
      result.current.review("s1", "keep", { startMs: 3000, endMs: 6000 });
    });

    expect(result.current.manual.removed).toEqual([{ startMs: 2000, endMs: 4000 }]);
    expect(result.current.plan.removed).toEqual([{ startMs: 2000, endMs: 4000 }]);
    expect(totalMs(result.current.plan)).toBe(8000);
  });

  it("allows adjacent proposals to keep loading screen and remove pause, and trims margins", () => {
    const fortyFive = 45 * 60 * 1000;
    const seventyFive = 75 * 60 * 1000;
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 90 * 60 * 1000),
    );

    act(() => {
      result.current.loadSuggestions([
        {
          id: "loading",
          startMs: 20 * 60 * 1000,
          endMs: fortyFive,
          reason: "loading screen",
          decision: "pending",
        },
        {
          id: "pause",
          startMs: fortyFive,
          endMs: seventyFive,
          reason: "pause",
          decision: "pending",
        },
      ]);
    });

    act(() => {
      result.current.review("loading", "keep", {
        startMs: 20 * 60 * 1000,
        endMs: fortyFive,
      });
      result.current.review("pause", "remove", {
        startMs: fortyFive + 10000,
        endMs: seventyFive - 10000,
      });
    });

    expect(result.current.plan.removed).toEqual([
      { startMs: fortyFive + 10000, endMs: seventyFive - 10000 },
    ]);
    expect(keptRanges(result.current.plan)).toEqual([
      { startMs: 0, endMs: fortyFive + 10000 },
      { startMs: seventyFive - 10000, endMs: 90 * 60 * 1000 },
    ]);
  });

  it("rejects reversed, overlapping adjusted suggestions, or full deletion without clearing redo", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );

    act(() => {
      result.current.loadSuggestions([
        { id: "a", startMs: 1000, endMs: 3000, reason: "pause", decision: "pending" },
        { id: "b", startMs: 4000, endMs: 6000, reason: "pause", decision: "pending" },
      ]);
      result.current.dispatch({ type: "split", atMs: 500 });
      result.current.dispatch({ type: "split", atMs: 700 });
      result.current.undo();
    });

    expect(result.current.canRedo).toBe(true);

    act(() => {
      // Reversed range
      result.current.review("a", "remove", { startMs: 3000, endMs: 1000 });
      // Overlaps suggestion "b"
      result.current.review("a", "remove", { startMs: 1000, endMs: 4500 });
      // Full deletion
      result.current.review("a", "remove", { startMs: 0, endMs: 10000 });
    });

    expect(result.current.canRedo).toBe(true);
    expect(result.current.reviews[0]).toEqual({
      id: "a",
      startMs: 1000,
      endMs: 3000,
      reason: "pause",
      decision: "pending",
    });
    expect(result.current.plan.removed).toEqual([]);
  });

  it("shares one undo/redo sequence for manual edits and reviews without discarding unrelated manual work", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );

    act(() => {
      result.current.loadSuggestions([
        { id: "p1", startMs: 5000, endMs: 7000, reason: "pause", decision: "pending" },
      ]);
      result.current.dispatch({
        type: "remove",
        range: { startMs: 1000, endMs: 2000 },
      });
      result.current.review("p1", "remove", { startMs: 5000, endMs: 7000 });
      result.current.review("p1", "remove", { startMs: 5200, endMs: 6800 });
    });

    expect(result.current.plan.removed).toEqual([
      { startMs: 1000, endMs: 2000 },
      { startMs: 5200, endMs: 6800 },
    ]);

    // Undo bound adjustment
    act(() => result.current.undo());
    expect(result.current.plan.removed).toEqual([
      { startMs: 1000, endMs: 2000 },
      { startMs: 5000, endMs: 7000 },
    ]);

    // Undo review decision -> unrelated manual cut remains intact
    act(() => result.current.undo());
    expect(result.current.manual.removed).toEqual([{ startMs: 1000, endMs: 2000 }]);
    expect(result.current.plan.removed).toEqual([{ startMs: 1000, endMs: 2000 }]);
    expect(result.current.reviews[0].decision).toBe("pending");

    // Redo restores review decision
    act(() => result.current.redo());
    expect(result.current.plan.removed).toEqual([
      { startMs: 1000, endMs: 2000 },
      { startMs: 5000, endMs: 7000 },
    ]);

    // Undo review + undo manual edit
    act(() => {
      result.current.undo();
      result.current.undo();
    });
    expect(result.current.plan.removed).toEqual([]);
    expect(result.current.dirty).toBe(false);
  });

  it("preserves decisions and adjusted bounds on identical rescan and discards changed scans until reset", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );
    const initialScan = [
      { id: "p1", startMs: 2000, endMs: 5000, reason: "pause", decision: "pending" as const },
    ];

    act(() => {
      result.current.loadSuggestions(initialScan);
      result.current.review("p1", "remove", { startMs: 2200, endMs: 4800 });
    });

    // Identical rescan keeps ID, decision, and adjusted bounds
    act(() => {
      result.current.loadSuggestions([
        { id: "p1", startMs: 2000, endMs: 5000, reason: "pause", decision: "pending" },
      ]);
    });

    expect(result.current.reviews).toEqual([
      { id: "p1", startMs: 2200, endMs: 4800, reason: "pause", decision: "remove" },
    ]);

    // Changed scan is discarded while reviewed choices exist
    const changedScan = [
      { id: "p2", startMs: 6000, endMs: 8000, reason: "pause", decision: "pending" as const },
    ];
    act(() => {
      result.current.loadSuggestions(changedScan);
    });

    expect(result.current.reviews).toEqual([
      { id: "p1", startMs: 2200, endMs: 4800, reason: "pause", decision: "remove" },
    ]);

    // Explicit reset allows loading the changed scan
    act(() => {
      result.current.reset();
    });
    act(() => {
      result.current.loadSuggestions(changedScan);
    });

    expect(result.current.reviews).toEqual(changedScan);
  });

  it("seeds cached suggestions as pending baseline once when state is clean without adding history or dirty flag", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );

    act(() => {
      result.current.seedCached([
        {
          id: "c1",
          startMs: 1000,
          endMs: 3000,
          reason: "low-motion",
          decision: "remove",
        },
        {
          id: "c1",
          startMs: 1500,
          endMs: 2500,
          reason: "duplicate",
          decision: "pending",
        },
        {
          id: "bad",
          startMs: 9000,
          endMs: 12000,
          reason: "out-of-bounds",
          decision: "pending",
        },
      ]);
    });

    expect(result.current.reviews).toEqual([
      {
        id: "c1",
        startMs: 1000,
        endMs: 3000,
        reason: "low-motion",
        decision: "pending",
      },
    ]);
    expect(result.current.plan.removed).toEqual([]);
    expect(totalMs(result.current.plan)).toBe(10000);
    expect(result.current.dirty).toBe(false);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);

    // Second seed is ignored because suggestions already exist
    act(() => {
      result.current.seedCached([
        {
          id: "c2",
          startMs: 4000,
          endMs: 6000,
          reason: "low-motion",
          decision: "pending",
        },
      ]);
    });

    expect(result.current.reviews).toEqual([
      {
        id: "c1",
        startMs: 1000,
        endMs: 3000,
        reason: "low-motion",
        decision: "pending",
      },
    ]);
  });

  it("ignores seedCached when manual work, undo/redo history, or edited bounds exist", () => {
    const { result: dirtyHook } = renderHook(() =>
      useVideoEdits("C:/videos/a.mp4", 10000),
    );
    act(() => {
      dirtyHook.current.dispatch({ type: "split", atMs: 2000 });
      dirtyHook.current.seedCached([
        { id: "c1", startMs: 3000, endMs: 5000, reason: "low-motion", decision: "pending" },
      ]);
    });
    expect(dirtyHook.current.reviews).toEqual([]);
    expect(dirtyHook.current.dirty).toBe(true);

    // Undoing back to empty still has future (redo) history -> ignore seedCached
    act(() => {
      dirtyHook.current.undo();
      dirtyHook.current.seedCached([
        { id: "c1", startMs: 3000, endMs: 5000, reason: "low-motion", decision: "pending" },
      ]);
    });
    expect(dirtyHook.current.canRedo).toBe(true);
    expect(dirtyHook.current.reviews).toEqual([]);

    // Redo then seedCached -> still ignored
    act(() => {
      dirtyHook.current.redo();
      dirtyHook.current.seedCached([
        { id: "c1", startMs: 3000, endMs: 5000, reason: "low-motion", decision: "pending" },
      ]);
    });
    expect(dirtyHook.current.reviews).toEqual([]);

    // Edited bounds or review decision -> ignore seedCached
    const { result: editedHook } = renderHook(() =>
      useVideoEdits("C:/videos/b.mp4", 10000),
    );
    act(() => {
      editedHook.current.seedCached([
        { id: "c1", startMs: 2000, endMs: 5000, reason: "low-motion", decision: "pending" },
      ]);
      editedHook.current.review("c1", "pending", { startMs: 2200, endMs: 4800 });
      editedHook.current.seedCached([
        { id: "c2", startMs: 6000, endMs: 8000, reason: "low-motion", decision: "pending" },
      ]);
    });
    expect(editedHook.current.reviews).toEqual([
      { id: "c1", startMs: 2200, endMs: 4800, reason: "low-motion", decision: "pending" },
    ]);
    expect(editedHook.current.dirty).toBe(true);
    expect(editedHook.current.plan.removed).toEqual([]);
  });

  it("exposes hasReviewedChoices accurately for pending, decided, and adjusted suggestions", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/quiet.mp4", 60_000),
    );

    expect(result.current.hasReviewedChoices).toBe(false);

    act(() => {
      result.current.loadSuggestions([
        {
          id: "quiet:r1:13000-27000",
          startMs: 13_000,
          endMs: 27_000,
          reason: "Quiet audio (low peaks)",
          decision: "pending",
        },
      ]);
    });

    expect(result.current.hasReviewedChoices).toBe(false);
    expect(result.current.dirty).toBe(false);

    // Adjust bounds while still pending -> counts as reviewed/adjusted
    act(() => {
      result.current.review("quiet:r1:13000-27000", "pending", {
        startMs: 14_000,
        endMs: 26_000,
      });
    });

    expect(result.current.hasReviewedChoices).toBe(true);
    expect(result.current.dirty).toBe(true);

    // Undo adjustment -> back to untouched pending
    act(() => {
      result.current.undo();
    });

    expect(result.current.hasReviewedChoices).toBe(false);
    expect(result.current.dirty).toBe(false);

    // Decision keep -> counts as reviewed
    act(() => {
      result.current.review("quiet:r1:13000-27000", "keep", {
        startMs: 13_000,
        endMs: 27_000,
      });
    });

    expect(result.current.hasReviewedChoices).toBe(true);
  });

  it("preserves evidence metadata on combined suggestions across review, undo, and redo", () => {
    const { result } = renderHook(() =>
      useVideoEdits("C:/videos/combined.mp4", 180_000),
    );

    act(() => {
      result.current.loadSuggestions([
        {
          id: "combined:r1:motion:0-10000",
          startMs: 0,
          endMs: 10_000,
          reason: "Low motion",
          evidence: "motion",
          decision: "pending",
        },
        {
          id: "combined:r1:both:13000-27000",
          startMs: 13_000,
          endMs: 27_000,
          reason: "Both",
          evidence: "both",
          decision: "pending",
        },
      ]);
    });

    expect(result.current.reviews[0].evidence).toBe("motion");
    expect(result.current.reviews[1].evidence).toBe("both");
    expect(result.current.plan.removed).toEqual([]);

    act(() => {
      result.current.review("combined:r1:both:13000-27000", "remove", {
        startMs: 13_000,
        endMs: 27_000,
      });
    });

    expect(result.current.reviews[1].evidence).toBe("both");
    expect(result.current.plan.removed).toEqual([{ startMs: 13_000, endMs: 27_000 }]);

    act(() => result.current.undo());
    expect(result.current.reviews[1].evidence).toBe("both");
    expect(result.current.plan.removed).toEqual([]);

    act(() => result.current.redo());
    expect(result.current.reviews[1].evidence).toBe("both");
    expect(result.current.plan.removed).toEqual([{ startMs: 13_000, endMs: 27_000 }]);
  });
});
