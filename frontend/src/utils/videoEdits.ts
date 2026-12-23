export type EditRange = { startMs: number; endMs: number };

export type EditPlan = {
  durationMs: number;
  splits: number[];
  removed: EditRange[];
};

export type EditAction =
  | { type: "split"; atMs: number }
  | { type: "remove" | "restore"; range: EditRange };

export function isValidDuration(durationMs: number): boolean {
  return Number.isInteger(durationMs) && durationMs > 0;
}

function isInteriorPoint(atMs: number, durationMs: number): boolean {
  return Number.isInteger(atMs) && atMs > 0 && atMs < durationMs;
}

export function isValidRange(range: EditRange, durationMs: number): boolean {
  return (
    Number.isInteger(range.startMs) &&
    Number.isInteger(range.endMs) &&
    range.startMs >= 0 &&
    range.endMs <= durationMs &&
    range.startMs < range.endMs
  );
}

export function addSplits(
  existing: readonly number[],
  candidates: readonly number[],
  durationMs: number,
): number[] {
  const unique = new Set<number>(existing);
  for (const point of candidates) {
    if (isInteriorPoint(point, durationMs)) {
      unique.add(point);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function mergeRanges(ranges: readonly EditRange[]): EditRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort(
    (a, b) => a.startMs - b.startMs || a.endMs - b.endMs,
  );
  const merged: EditRange[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    const last = merged[merged.length - 1];
    if (current.startMs <= last.endMs) {
      if (current.endMs > last.endMs) {
        last.endMs = current.endMs;
      }
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

export function subtractRange(
  removed: readonly EditRange[],
  restore: EditRange,
): EditRange[] {
  const result: EditRange[] = [];
  for (const r of removed) {
    if (r.endMs <= restore.startMs || r.startMs >= restore.endMs) {
      result.push({ ...r });
      continue;
    }
    if (r.startMs < restore.startMs) {
      result.push({ startMs: r.startMs, endMs: restore.startMs });
    }
    if (r.endMs > restore.endMs) {
      result.push({ startMs: restore.endMs, endMs: r.endMs });
    }
  }
  return result;
}

function numbersEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function rangesEqual(a: readonly EditRange[], b: readonly EditRange[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].startMs !== b[i].startMs || a[i].endMs !== b[i].endMs) {
      return false;
    }
  }
  return true;
}

export function applyEdit(plan: EditPlan, action: EditAction): EditPlan {
  const { durationMs } = plan;
  if (!isValidDuration(durationMs)) {
    return plan;
  }

  if (action.type === "split") {
    if (!isInteriorPoint(action.atMs, durationMs)) {
      return plan;
    }
    if (plan.splits.includes(action.atMs)) {
      return plan;
    }
    return {
      durationMs,
      splits: addSplits(plan.splits, [action.atMs], durationMs),
      removed: plan.removed.map((r) => ({ ...r })),
    };
  }

  if (!isValidRange(action.range, durationMs)) {
    return plan;
  }

  const normalizedRemoved = mergeRanges(plan.removed);

  if (action.type === "remove") {
    const nextRemoved = mergeRanges([...normalizedRemoved, action.range]);
    if (
      nextRemoved.length === 1 &&
      nextRemoved[0].startMs === 0 &&
      nextRemoved[0].endMs === durationMs
    ) {
      return plan;
    }

    const nextSplits = addSplits(
      plan.splits,
      [action.range.startMs, action.range.endMs],
      durationMs,
    );

    if (
      rangesEqual(normalizedRemoved, nextRemoved) &&
      numbersEqual(plan.splits, nextSplits)
    ) {
      return plan;
    }

    return {
      durationMs,
      splits: nextSplits,
      removed: nextRemoved,
    };
  }

  const nextRemoved = subtractRange(normalizedRemoved, action.range);
  if (rangesEqual(normalizedRemoved, nextRemoved)) {
    return plan;
  }

  const nextSplits = addSplits(
    plan.splits,
    [action.range.startMs, action.range.endMs],
    durationMs,
  );

  return {
    durationMs,
    splits: nextSplits,
    removed: nextRemoved,
  };
}

export function keptRanges(plan: EditPlan): EditRange[] {
  if (!isValidDuration(plan.durationMs)) {
    return [];
  }

  const merged = mergeRanges(plan.removed);
  const kept: EditRange[] = [];
  let cursor = 0;

  for (const r of merged) {
    const start = Math.max(0, r.startMs);
    const end = Math.min(plan.durationMs, r.endMs);
    if (end <= start) continue;
    if (cursor < start) {
      kept.push({ startMs: cursor, endMs: start });
    }
    if (end > cursor) {
      cursor = end;
    }
  }

  if (cursor < plan.durationMs) {
    kept.push({ startMs: cursor, endMs: plan.durationMs });
  }

  return kept;
}
