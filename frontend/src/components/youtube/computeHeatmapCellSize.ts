interface HeatmapSizingOptions {
  readonly containerWidth: number;
  readonly isIsolated: boolean;
  readonly selectedYear: string;
  readonly yearCount: number;
  readonly today: Date;
  readonly labelPadX: number;
}

export function computeHeatmapCellSize({
  containerWidth,
  isIsolated,
  selectedYear,
  yearCount,
  today,
  labelPadX,
}: HeatmapSizingOptions): number {
  const baseCellSize = isIsolated ? 13 : 11;
  const maxCellSize = isIsolated ? 22 : 18;
  if (containerWidth <= 0) return baseCellSize;

  let weeks = Math.max(yearCount * 53, 1);
  let fixedOverhead = labelPadX + 16 + Math.max(0, yearCount - 1) * 15;

  if (isIsolated) {
    const yr = parseInt(selectedYear, 10);
    const maxMonth = yr === today.getFullYear() ? today.getMonth() : 11;
    let cols = 0;
    for (let m = 0; m <= maxMonth; m++) {
      const startDay = new Date(yr, m, 1).getDay();
      const lastDate =
        yr === today.getFullYear() && m === today.getMonth()
          ? today.getDate()
          : new Date(yr, m + 1, 0).getDate();
      cols += Math.ceil((startDay + lastDate) / 7);
    }
    weeks = Math.max(cols, 1);
    fixedOverhead = labelPadX + 16 + maxMonth * 8;
  }

  const usableWidth = Math.max(0, containerWidth - fixedOverhead);
  const fit = Math.floor(usableWidth / weeks);
  return Math.max(baseCellSize, Math.min(maxCellSize, fit));
}
