import { OperationSummaryItem, opColor } from "../../utils/devLogsUtils";

export interface DevLogsKpiStripProps {
  readonly quotaUsed: number;
  readonly quotaLimit: number;
  readonly quotaRemaining: number;
  readonly remainingUploads: number;
  readonly usedPct: number;
  readonly barColor: string;
  readonly countdownText: string;
  readonly resetClockText: string;
  readonly opSummaries: readonly OperationSummaryItem[];
}

export default function DevLogsKpiStrip({
  quotaUsed,
  quotaLimit,
  quotaRemaining,
  remainingUploads,
  usedPct,
  barColor,
  countdownText,
  resetClockText,
  opSummaries,
}: DevLogsKpiStripProps) {
  const isExhausted = quotaRemaining <= 0 || usedPct >= 100;
  const isLow = !isExhausted && usedPct > 80;
  const isWarning = !isExhausted && !isLow && usedPct > 50;

  const statusLabel = isExhausted
    ? "Exhausted"
    : isLow
      ? "Low"
      : isWarning
        ? "High"
        : "Available";

  const statusClass =
    isExhausted || isLow
      ? "text-destructive"
      : isWarning
        ? "text-warning"
        : "text-success";

  const pctClass =
    isExhausted || isLow
      ? "text-destructive"
      : isWarning
        ? "text-warning"
        : "text-info";

  return (
    <div className="grid shrink-0 grid-cols-1 gap-2.5 border-b border-border-subtle bg-base/60 px-4 py-3 sm:grid-cols-3">
      {/* Card 1: Quota Used Today */}
      <div className="flex min-w-0 flex-col justify-between rounded-md border border-border-subtle bg-elevated px-3 py-2.5">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="truncate text-xs font-medium text-text-secondary">
            Quota used today
          </span>
          <span
            className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${pctClass}`}
          >
            {usedPct.toFixed(1)}%
          </span>
        </div>
        <div className="mb-2 break-words font-mono text-sm font-semibold tabular-nums text-text-primary">
          {quotaUsed.toLocaleString()}{" "}
          <span className="font-sans text-xs font-normal text-text-secondary">
            / {quotaLimit.toLocaleString()} units
          </span>
        </div>
        <div
          className="flex h-1.5 w-full overflow-hidden rounded-full bg-card"
          role="progressbar"
          aria-valuenow={Math.round(usedPct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Daily YouTube API quota usage"
        >
          {opSummaries.map((op) => {
            const segmentWidth = Math.min(100, (op.cost / quotaLimit) * 100);
            if (segmentWidth <= 0) return null;
            return (
              <div
                key={op.operation}
                title={`${op.operation}: ${op.cost.toLocaleString()} units`}
                className="h-full transition-[width] duration-150 motion-reduce:transition-none"
                style={{
                  width: `${segmentWidth}%`,
                  backgroundColor: opColor(op.operation),
                }}
              />
            );
          })}
          {opSummaries.length === 0 && quotaUsed > 0 && (
            <div
              className="h-full transition-[width] duration-150 motion-reduce:transition-none"
              style={{
                width: `${usedPct}%`,
                backgroundColor: barColor,
              }}
            />
          )}
        </div>
      </div>

      {/* Card 2: Remaining Capacity */}
      <div className="flex min-w-0 flex-col justify-between rounded-md border border-border-subtle bg-elevated px-3 py-2.5">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="truncate text-xs font-medium text-text-secondary">
            Remaining capacity
          </span>
          <span className={`shrink-0 text-xs font-semibold ${statusClass}`}>
            {statusLabel}
          </span>
        </div>
        <div className="mb-1 break-words font-mono text-sm font-semibold tabular-nums text-text-primary">
          {quotaRemaining.toLocaleString()} units left
        </div>
        <div className="text-xs tabular-nums text-text-secondary">
          {isExhausted
            ? "No video uploads remaining today"
            : `~${remainingUploads} video uploads available today`}
        </div>
      </div>

      {/* Card 3: Daily Reset */}
      <div className="flex min-w-0 flex-col justify-between rounded-md border border-border-subtle bg-elevated px-3 py-2.5">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="truncate text-xs font-medium text-text-secondary">
            Daily reset
          </span>
          <span className="shrink-0 text-xs text-text-secondary">
            Pacific midnight
          </span>
        </div>
        <div className="mb-1 break-words font-mono text-sm font-semibold tabular-nums text-text-primary">
          Resets in {countdownText}
        </div>
        <div className="text-xs tabular-nums text-text-secondary">
          at {resetClockText} local
        </div>
      </div>
    </div>
  );
}
