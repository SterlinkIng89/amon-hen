import { describe, it, expect } from "vitest";
import {
  COMBINED_SUGGESTION_PREFIX,
  combinePauseEvidence,
  effectivePlan,
  isCombinedSuggestion,
  manualCutOverlaps,
  suggestionSourceKind,
  summarizeProposedMs,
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

describe("pauseReview - combinePauseEvidence", () => {
  it("splits low motion 0-150s around quiet audio 10-30s preserving both 3s margins", () => {
    const result = combinePauseEvidence(
      [{ startMs: 10_000, endMs: 30_000 }],
      [{ startMs: 0, endMs: 150_000 }],
      180_000,
      "rev-1",
    );

    expect(result).toEqual([
      {
        id: `${COMBINED_SUGGESTION_PREFIX}rev-1:motion:0-10000`,
        startMs: 0,
        endMs: 10_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
      {
        id: `${COMBINED_SUGGESTION_PREFIX}rev-1:both:13000-27000`,
        startMs: 13_000,
        endMs: 27_000,
        reason: "Both",
        evidence: "both",
        decision: "pending",
      },
      {
        id: `${COMBINED_SUGGESTION_PREFIX}rev-1:motion:30000-150000`,
        startMs: 30_000,
        endMs: 150_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
    ]);

    // Verify chronological, non-overlapping, and unique IDs
    for (let i = 1; i < result.length; i += 1) {
      expect(result[i].startMs).toBeGreaterThanOrEqual(result[i - 1].endMs);
      expect(result[i].id).not.toBe(result[i - 1].id);
    }
    expect(result.every((item) => item.decision === "pending")).toBe(true);
    expect(result.every(isCombinedSuggestion)).toBe(true);
    expect(suggestionSourceKind(result)).toBe("combined");
    expect(summarizeProposedMs(result)).toBe(10_000 + 14_000 + 120_000);
  });

  it("handles identical, touching, nested, partial, and disjoint ranges", () => {
    // Identical: quiet [10k, 30k], motion [10k, 30k] -> only inner Both [13k, 27k]
    expect(
      combinePauseEvidence(
        [{ startMs: 10_000, endMs: 30_000 }],
        [{ startMs: 10_000, endMs: 30_000 }],
        60_000,
        "rev-id",
      ),
    ).toEqual([
      {
        id: "combined:rev-id:both:13000-27000",
        startMs: 13_000,
        endMs: 27_000,
        reason: "Both",
        evidence: "both",
        decision: "pending",
      },
    ]);

    // Touching motion ranges merge; gap is never bridged
    expect(
      combinePauseEvidence(
        [],
        [
          { startMs: 0, endMs: 5_000 },
          { startMs: 5_000, endMs: 10_000 },
          { startMs: 12_000, endMs: 15_000 },
        ],
        20_000,
        "rev-touch",
      ),
    ).toEqual([
      {
        id: "combined:rev-touch:motion:0-10000",
        startMs: 0,
        endMs: 10_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
      {
        id: "combined:rev-touch:motion:12000-15000",
        startMs: 12_000,
        endMs: 15_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
    ]);

    // Nested motion inside quiet inner region: quiet [0, 30k] -> inner [3k, 27k], motion [10k, 15k]
    expect(
      combinePauseEvidence(
        [{ startMs: 0, endMs: 30_000 }],
        [{ startMs: 10_000, endMs: 15_000 }],
        40_000,
        "rev-nest",
      ),
    ).toEqual([
      {
        id: "combined:rev-nest:quiet:3000-10000",
        startMs: 3_000,
        endMs: 10_000,
        reason: "Quiet audio",
        evidence: "quiet",
        decision: "pending",
      },
      {
        id: "combined:rev-nest:both:10000-15000",
        startMs: 10_000,
        endMs: 15_000,
        reason: "Both",
        evidence: "both",
        decision: "pending",
      },
      {
        id: "combined:rev-nest:quiet:15000-27000",
        startMs: 15_000,
        endMs: 27_000,
        reason: "Quiet audio",
        evidence: "quiet",
        decision: "pending",
      },
    ]);

    // Partial overlap: quiet [10k, 30k] (inner 13k-27k, margins 10k-13k & 27k-30k), motion [20k, 40k]
    expect(
      combinePauseEvidence(
        [{ startMs: 10_000, endMs: 30_000 }],
        [{ startMs: 20_000, endMs: 40_000 }],
        50_000,
        "rev-part",
      ),
    ).toEqual([
      {
        id: "combined:rev-part:quiet:13000-20000",
        startMs: 13_000,
        endMs: 20_000,
        reason: "Quiet audio",
        evidence: "quiet",
        decision: "pending",
      },
      {
        id: "combined:rev-part:both:20000-27000",
        startMs: 20_000,
        endMs: 27_000,
        reason: "Both",
        evidence: "both",
        decision: "pending",
      },
      {
        id: "combined:rev-part:motion:30000-40000",
        startMs: 30_000,
        endMs: 40_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
    ]);

    // Disjoint ranges
    expect(
      combinePauseEvidence(
        [{ startMs: 0, endMs: 10_000 }],
        [{ startMs: 20_000, endMs: 30_000 }],
        40_000,
        "rev-disj",
      ),
    ).toEqual([
      {
        id: "combined:rev-disj:quiet:3000-7000",
        startMs: 3_000,
        endMs: 7_000,
        reason: "Quiet audio",
        evidence: "quiet",
        decision: "pending",
      },
      {
        id: "combined:rev-disj:motion:20000-30000",
        startMs: 20_000,
        endMs: 30_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
    ]);
  });

  it("handles multiple quiet sections inside one visual pause and skips ineligible <=6000ms quiet runs", () => {
    const result = combinePauseEvidence(
      [
        { startMs: 10_000, endMs: 20_000 }, // eligible -> inner 13k-17k
        { startMs: 30_000, endMs: 36_000 }, // exact 6000ms -> ineligible, no margin cut
        { startMs: 50_000, endMs: 70_000 }, // eligible -> inner 53k-67k
      ],
      [{ startMs: 0, endMs: 100_000 }],
      100_000,
      "rev-multi",
    );

    expect(result).toEqual([
      {
        id: "combined:rev-multi:motion:0-10000",
        startMs: 0,
        endMs: 10_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
      {
        id: "combined:rev-multi:both:13000-17000",
        startMs: 13_000,
        endMs: 17_000,
        reason: "Both",
        evidence: "both",
        decision: "pending",
      },
      {
        id: "combined:rev-multi:motion:20000-50000",
        startMs: 20_000,
        endMs: 50_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
      {
        id: "combined:rev-multi:both:53000-67000",
        startMs: 53_000,
        endMs: 67_000,
        reason: "Both",
        evidence: "both",
        decision: "pending",
      },
      {
        id: "combined:rev-multi:motion:70000-100000",
        startMs: 70_000,
        endMs: 100_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
    ]);
  });

  it("handles missing signals, invalid inputs, and revision isolation", () => {
    expect(
      combinePauseEvidence([{ startMs: 0, endMs: 10_000 }], [], 20_000, "r1"),
    ).toEqual([
      {
        id: "combined:r1:quiet:3000-7000",
        startMs: 3_000,
        endMs: 7_000,
        reason: "Quiet audio",
        evidence: "quiet",
        decision: "pending",
      },
    ]);

    expect(combinePauseEvidence([], [], 20_000, "r1")).toEqual([]);
    expect(combinePauseEvidence([], [{ startMs: 0, endMs: 5_000 }], 0, "r1")).toEqual([]);
    expect(combinePauseEvidence([], [{ startMs: 0, endMs: 5_000 }], 20_000, "   ")).toEqual([]);

    const rev1 = combinePauseEvidence([], [{ startMs: 0, endMs: 5_000 }], 20_000, "rev-1");
    const rev2 = combinePauseEvidence([], [{ startMs: 0, endMs: 5_000 }], 20_000, "rev-2");
    expect(rev1[0].id).not.toBe(rev2[0].id);

    // summarizeProposedMs never double-counts overlapping inputs
    expect(
      summarizeProposedMs([
        { startMs: 0, endMs: 10_000 },
        { startMs: 5_000, endMs: 15_000 },
      ]),
    ).toBe(15_000);
  });

  it("combines thousands of intervals on a multi-hour synthetic timeline quickly", () => {
    const quiet: EditRange[] = [];
    const motion: EditRange[] = [];
    const count = 2000;
    const stepMs = 15_000;
    const durationMs = count * stepMs; // 30,000,000 ms (~8.3 hours)

    for (let i = 0; i < count; i += 1) {
      const base = i * stepMs;
      quiet.push({ startMs: base + 1_000, endMs: base + 11_000 }); // 10s eligible
      if (i % 2 === 0) {
        motion.push({ startMs: base, endMs: base + 14_000 });
      }
    }

    const start = performance.now();
    const combined = combinePauseEvidence(quiet, motion, durationMs, "rev-perf");
    const elapsedMs = performance.now() - start;

    expect(combined.length).toBeGreaterThan(count);
    for (let i = 1; i < combined.length; i += 1) {
      expect(combined[i].startMs).toBeGreaterThanOrEqual(combined[i - 1].endMs);
    }
    expect(elapsedMs).toBeLessThan(500);
  });
});
