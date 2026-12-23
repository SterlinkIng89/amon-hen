import { describe, it, expect } from "vitest";
import {
  effectivePlan,
  manualCutOverlaps,
  type PauseReview,
} from "../pauseReview";
import { keptRanges, type EditPlan, type EditRange } from "../videoEdits";

function totalMs(ranges: EditRange[]): number {
  return ranges.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
}

function makePlan(durationMs = 7200000, removed: EditRange[] = []): EditPlan {
  const splits = Array.from(
    new Set(
      removed
        .flatMap((r) => [r.startMs, r.endMs])
        .filter((p) => p > 0 && p < durationMs),
    ),
  ).sort((a, b) => a - b);
  return { durationMs, splits, removed };
}

function makeReview(
  id: string,
  startMs: number,
  endMs: number,
  decision: PauseReview["decision"] = "pending",
  reason = "pause",
): PauseReview {
  return { id, startMs, endMs, decision, reason };
}

describe("pauseReview - effectivePlan", () => {
  it("yields zero suggested removal when reviews are pending or keep", () => {
    const manual = makePlan(7200000);
    const reviews: PauseReview[] = [
      makeReview("p1", 10000, 20000, "pending", "pause"),
      makeReview("p2", 30000, 40000, "keep", "loading screen"),
    ];

    const plan = effectivePlan(manual, reviews);
    expect(plan).toEqual(manual);
    expect(totalMs(keptRanges(plan))).toBe(7200000);
  });

  it("includes only explicit remove decisions and keeps adjacent loading screen", () => {
    const manual = makePlan(7200000);
    const reviews: PauseReview[] = [
      makeReview("loading", 2700000, 2760000, "keep", "loading screen"),
      makeReview("pause", 2760000, 4500000, "remove", "pause"),
    ];

    const plan = effectivePlan(manual, reviews);
    expect(plan.removed).toEqual([{ startMs: 2760000, endMs: 4500000 }]);
    expect(plan.splits).toEqual([2760000, 4500000]);
    expect(keptRanges(plan)).toEqual([
      { startMs: 0, endMs: 2760000 },
      { startMs: 4500000, endMs: 7200000 },
    ]);
    expect(totalMs(keptRanges(plan))).toBe(5460000);
  });

  it("suppresses overlapping suggestion removals where keep or pending applies", () => {
    const manual = makePlan(10000);
    const reviews: PauseReview[] = [
      makeReview("rem", 1000, 6000, "remove", "pause"),
      makeReview("keep-mid", 2500, 3500, "keep", "loading screen"),
      makeReview("pend-end", 5000, 7000, "pending", "pause"),
    ];

    const plan = effectivePlan(manual, reviews);
    expect(plan.removed).toEqual([
      { startMs: 1000, endMs: 2500 },
      { startMs: 3500, endMs: 5000 },
    ]);
    expect(totalMs(keptRanges(plan))).toBe(7000);
  });

  it("unions manual exclusions last so keep/pending never restores manual cuts", () => {
    const manual = makePlan(10000, [{ startMs: 2000, endMs: 4000 }]);
    const reviews: PauseReview[] = [
      makeReview("keep-overlap", 1500, 4500, "keep", "loading screen"),
      makeReview("pend-overlap", 2500, 3500, "pending", "pause"),
      makeReview("rem-overlap", 3000, 6000, "remove", "pause"),
    ];

    const plan = effectivePlan(manual, reviews);
    // Keep/pending suppress rem-overlap in [1500, 4500], leaving [4500, 6000].
    // Manual [2000, 4000] is unioned last and stays removed.
    expect(plan.removed).toEqual([
      { startMs: 2000, endMs: 4000 },
      { startMs: 4500, endMs: 6000 },
    ]);
    expect(totalMs(keptRanges(plan))).toBe(6500);
  });

  it("never double counts overlapping manual cuts and remove suggestions", () => {
    const manual = makePlan(10000, [{ startMs: 2000, endMs: 5000 }]);
    const reviews: PauseReview[] = [
      makeReview("rem", 3000, 7000, "remove", "pause"),
    ];

    const plan = effectivePlan(manual, reviews);
    expect(plan.removed).toEqual([{ startMs: 2000, endMs: 7000 }]);
    expect(totalMs(keptRanges(plan))).toBe(5000);
  });

  it("preserves trimmed margins when a proposal range is narrowed", () => {
    const fortyFive = 45 * 60 * 1000;
    const seventyFive = 75 * 60 * 1000;
    const manual = makePlan(90 * 60 * 1000);
    const reviews: PauseReview[] = [
      makeReview("p1", fortyFive + 10000, seventyFive - 10000, "remove", "pause"),
    ];

    const plan = effectivePlan(manual, reviews);
    expect(plan.removed).toEqual([
      { startMs: fortyFive + 10000, endMs: seventyFive - 10000 },
    ]);
    expect(keptRanges(plan)).toEqual([
      { startMs: 0, endMs: fortyFive + 10000 },
      { startMs: seventyFive - 10000, endMs: 90 * 60 * 1000 },
    ]);
  });

  it("rejects reversed, invalid, or out-of-bounds review ranges", () => {
    const manual = makePlan(10000);
    const reviews: PauseReview[] = [
      makeReview("rev", 5000, 2000, "remove"),
      makeReview("empty", 3000, 3000, "remove"),
      makeReview("neg", -100, 1000, "remove"),
      makeReview("over", 8000, 12000, "remove"),
      makeReview("frac", 100.5, 2000, "remove"),
      makeReview("nan", Number.NaN, 2000, "remove"),
    ];

    expect(effectivePlan(manual, reviews)).toEqual(manual);
  });

  it("rejects suggestion removals that would delete the entire duration", () => {
    const manual = makePlan(10000, [{ startMs: 0, endMs: 4000 }]);
    const reviews: PauseReview[] = [
      makeReview("rest", 4000, 10000, "remove", "pause"),
    ];

    expect(effectivePlan(manual, reviews)).toEqual(manual);

    const empty = makePlan(10000);
    expect(
      effectivePlan(empty, [makeReview("all", 0, 10000, "remove", "pause")]),
    ).toEqual(empty);
  });

  it("does not mutate the input manual plan or reviews", () => {
    const manual = makePlan(10000, [{ startMs: 1000, endMs: 2000 }]);
    const reviews: PauseReview[] = [makeReview("r1", 4000, 6000, "remove")];

    const plan = effectivePlan(manual, reviews);
    expect(plan).not.toBe(manual);
    expect(manual.removed).toEqual([{ startMs: 1000, endMs: 2000 }]);
    expect(manual.splits).toEqual([1000, 2000]);
  });

  it("returns manual unchanged when durationMs is invalid", () => {
    const bad: EditPlan = { durationMs: 0, splits: [], removed: [] };
    expect(
      effectivePlan(bad, [makeReview("r1", 0, 100, "remove")]),
    ).toBe(bad);
  });
});

describe("pauseReview - manualCutOverlaps", () => {
  it("returns exact overlapping intervals between a range and manual cuts", () => {
    const manual = makePlan(10000, [
      { startMs: 1000, endMs: 3000 },
      { startMs: 6000, endMs: 9000 },
    ]);

    expect(
      manualCutOverlaps(manual, { startMs: 2000, endMs: 7500 }),
    ).toEqual([
      { startMs: 2000, endMs: 3000 },
      { startMs: 6000, endMs: 7500 },
    ]);
  });

  it("returns empty array for touching or disjoint ranges", () => {
    const manual = makePlan(10000, [{ startMs: 2000, endMs: 4000 }]);
    expect(
      manualCutOverlaps(manual, { startMs: 4000, endMs: 6000 }),
    ).toEqual([]);
    expect(
      manualCutOverlaps(manual, { startMs: 0, endMs: 2000 }),
    ).toEqual([]);
  });
});
