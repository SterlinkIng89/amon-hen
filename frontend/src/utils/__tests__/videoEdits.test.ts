import { describe, it, expect } from "vitest";
import {
  applyEdit,
  keptRanges,
  type EditPlan,
  type EditRange,
} from "../videoEdits";

function totalMs(ranges: EditRange[]): number {
  return ranges.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
}

function makePlan(durationMs = 7200000): EditPlan {
  return { durationMs, splits: [], removed: [] };
}

describe("videoEdits - split", () => {
  it("keeps full duration intact after two interior splits and preserves sorted unique order", () => {
    const initial = makePlan(7200000);
    const afterFirst = applyEdit(initial, { type: "split", atMs: 4500000 });
    const afterSecond = applyEdit(afterFirst, { type: "split", atMs: 2700000 });

    expect(afterSecond.splits).toEqual([2700000, 4500000]);
    expect(afterSecond.removed).toEqual([]);
    expect(keptRanges(afterSecond)).toEqual([{ startMs: 0, endMs: 7200000 }]);
    expect(totalMs(keptRanges(afterSecond))).toBe(7200000);
    // Original plan is not mutated
    expect(initial.splits).toEqual([]);
    expect(afterFirst.splits).toEqual([4500000]);
  });

  it("treats repeated split at an existing point as a no-op", () => {
    const once = applyEdit(makePlan(10000), { type: "split", atMs: 5000 });
    const twice = applyEdit(once, { type: "split", atMs: 5000 });
    expect(twice).toBe(once);
  });

  it("rejects endpoints, out-of-bounds, fractional, NaN, and Infinity split points", () => {
    const plan = makePlan(10000);
    const invalidPoints = [0, 10000, -1, 10001, 5000.5, NaN, Infinity, -Infinity];

    for (const atMs of invalidPoints) {
      expect(applyEdit(plan, { type: "split", atMs })).toBe(plan);
    }
  });
});

describe("videoEdits - remove", () => {
  it("removes a middle segment and updates keptRanges without renumbering source time", () => {
    let plan = makePlan(7200000);
    plan = applyEdit(plan, { type: "split", atMs: 2700000 });
    plan = applyEdit(plan, { type: "split", atMs: 4500000 });
    plan = applyEdit(plan, {
      type: "remove",
      range: { startMs: 2700000, endMs: 4500000 },
    });

    expect(plan.splits).toEqual([2700000, 4500000]);
    expect(plan.removed).toEqual([{ startMs: 2700000, endMs: 4500000 }]);
    expect(keptRanges(plan)).toEqual([
      { startMs: 0, endMs: 2700000 },
      { startMs: 4500000, endMs: 7200000 },
    ]);
    expect(totalMs(keptRanges(plan))).toBe(5400000);
  });

  it("adds interior split points for removal edges and excludes endpoints on first/last trims", () => {
    const startTrim = applyEdit(makePlan(10000), {
      type: "remove",
      range: { startMs: 0, endMs: 2000 },
    });
    expect(startTrim.splits).toEqual([2000]);
    expect(keptRanges(startTrim)).toEqual([{ startMs: 2000, endMs: 10000 }]);

    const endTrim = applyEdit(startTrim, {
      type: "remove",
      range: { startMs: 8000, endMs: 10000 },
    });
    expect(endTrim.splits).toEqual([2000, 8000]);
    expect(endTrim.removed).toEqual([
      { startMs: 0, endMs: 2000 },
      { startMs: 8000, endMs: 10000 },
    ]);
    expect(keptRanges(endTrim)).toEqual([{ startMs: 2000, endMs: 8000 }]);
  });

  it("unions touching and overlapping cuts while preserving interior boundaries", () => {
    let plan = makePlan(10000);
    plan = applyEdit(plan, {
      type: "remove",
      range: { startMs: 1000, endMs: 3000 },
    });
    plan = applyEdit(plan, {
      type: "remove",
      range: { startMs: 3000, endMs: 5000 },
    });

    expect(plan.removed).toEqual([{ startMs: 1000, endMs: 5000 }]);
    expect(plan.splits).toEqual([1000, 3000, 5000]);

    const overlapping = applyEdit(plan, {
      type: "remove",
      range: { startMs: 4000, endMs: 6000 },
    });
    expect(overlapping.removed).toEqual([{ startMs: 1000, endMs: 6000 }]);
    expect(overlapping.splits).toEqual([1000, 3000, 4000, 5000, 6000]);
  });

  it("is a no-op when re-removing an already excluded range with existing split edges", () => {
    let plan = makePlan(10000);
    plan = applyEdit(plan, {
      type: "remove",
      range: { startMs: 2000, endMs: 5000 },
    });
    const repeated = applyEdit(plan, {
      type: "remove",
      range: { startMs: 2000, endMs: 5000 },
    });
    expect(repeated).toBe(plan);
  });

  it("rejects removing all media directly or cumulatively", () => {
    const empty = makePlan(10000);
    expect(
      applyEdit(empty, { type: "remove", range: { startMs: 0, endMs: 10000 } })
    ).toBe(empty);

    const trimmedStart = applyEdit(empty, {
      type: "remove",
      range: { startMs: 0, endMs: 4000 },
    });
    expect(
      applyEdit(trimmedStart, {
        type: "remove",
        range: { startMs: 4000, endMs: 10000 },
      })
    ).toBe(trimmedStart);

    // Overlapping second cut that would finish removing everything
    expect(
      applyEdit(trimmedStart, {
        type: "remove",
        range: { startMs: 3000, endMs: 10000 },
      })
    ).toBe(trimmedStart);
  });

  it("rejects invalid ranges (empty, reversed, out-of-bounds, fractional, non-finite)", () => {
    const plan = makePlan(10000);
    const invalidRanges: EditRange[] = [
      { startMs: 2000, endMs: 2000 },
      { startMs: 5000, endMs: 2000 },
      { startMs: -1, endMs: 2000 },
      { startMs: 2000, endMs: 10001 },
      { startMs: 100.5, endMs: 2000 },
      { startMs: 100, endMs: 2000.5 },
      { startMs: NaN, endMs: 2000 },
      { startMs: 0, endMs: Infinity },
    ];

    for (const range of invalidRanges) {
      expect(applyEdit(plan, { type: "remove", range })).toBe(plan);
    }
  });
});

describe("videoEdits - restore", () => {
  it("supports nested restore inside a removed interval and records restoration edges", () => {
    let plan = makePlan(10000);
    plan = applyEdit(plan, {
      type: "remove",
      range: { startMs: 1000, endMs: 6000 },
    });
    plan = applyEdit(plan, {
      type: "restore",
      range: { startMs: 2500, endMs: 4000 },
    });

    expect(plan.removed).toEqual([
      { startMs: 1000, endMs: 2500 },
      { startMs: 4000, endMs: 6000 },
    ]);
    expect(plan.splits).toEqual([1000, 2500, 4000, 6000]);
    expect(keptRanges(plan)).toEqual([
      { startMs: 0, endMs: 1000 },
      { startMs: 2500, endMs: 4000 },
      { startMs: 6000, endMs: 10000 },
    ]);
  });

  it("supports full restore while preserving existing split boundaries", () => {
    let plan = makePlan(10000);
    plan = applyEdit(plan, {
      type: "remove",
      range: { startMs: 2000, endMs: 6000 },
    });
    plan = applyEdit(plan, {
      type: "restore",
      range: { startMs: 2000, endMs: 6000 },
    });

    expect(plan.removed).toEqual([]);
    expect(plan.splits).toEqual([2000, 6000]);
    expect(keptRanges(plan)).toEqual([{ startMs: 0, endMs: 10000 }]);
  });

  it("is a no-op when restoring a range with no excluded overlap", () => {
    const plan = applyEdit(makePlan(10000), {
      type: "remove",
      range: { startMs: 1000, endMs: 2000 },
    });
    expect(
      applyEdit(plan, { type: "restore", range: { startMs: 5000, endMs: 6000 } })
    ).toBe(plan);
  });

  it("handles partial left/right overlap restores and rejects invalid restore ranges", () => {
    let plan = makePlan(10000);
    plan = applyEdit(plan, {
      type: "remove",
      range: { startMs: 2000, endMs: 6000 },
    });

    const trimmedLeft = applyEdit(plan, {
      type: "restore",
      range: { startMs: 0, endMs: 3000 },
    });
    expect(trimmedLeft.removed).toEqual([{ startMs: 3000, endMs: 6000 }]);
    expect(trimmedLeft.splits).toEqual([2000, 3000, 6000]);

    const trimmedRight = applyEdit(trimmedLeft, {
      type: "restore",
      range: { startMs: 5000, endMs: 10000 },
    });
    expect(trimmedRight.removed).toEqual([{ startMs: 3000, endMs: 5000 }]);
    expect(trimmedRight.splits).toEqual([2000, 3000, 5000, 6000]);

    expect(
      applyEdit(trimmedRight, {
        type: "restore",
        range: { startMs: 4000, endMs: 3000 },
      })
    ).toBe(trimmedRight);
  });
});

describe("videoEdits - invalid duration handling", () => {
  it("returns plan unchanged and empty keptRanges when durationMs is invalid", () => {
    const badPlans: EditPlan[] = [
      { durationMs: 0, splits: [], removed: [] },
      { durationMs: -500, splits: [], removed: [] },
      { durationMs: 100.5, splits: [], removed: [] },
      { durationMs: NaN, splits: [], removed: [] },
    ];

    for (const bad of badPlans) {
      expect(applyEdit(bad, { type: "split", atMs: 50 })).toBe(bad);
      expect(keptRanges(bad)).toEqual([]);
    }
  });
});
