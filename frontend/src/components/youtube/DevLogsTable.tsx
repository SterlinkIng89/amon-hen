import { Fragment, type KeyboardEvent } from "react";
import { Check, ChevronDown, ChevronRight, Copy, ScrollText, Zap } from "lucide-react";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import {
  LogDisplayItem,
  opColor,
  durationColor,
} from "../../utils/devLogsUtils";

export interface DevLogsTableProps {
  readonly displayItems: readonly LogDisplayItem[];
  readonly expandedBursts: ReadonlySet<string>;
  readonly onToggleBurst: (id: string) => void;
  readonly expandedErrors: ReadonlySet<number>;
  readonly onToggleError: (id: number) => void;
  readonly copiedErrorId: number | null;
  readonly onCopyError: (id: number, text: string) => void;
}

function fmtTime(ts: number): string {
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function fmtDate(ts: number): string {
  const d = new Date(ts * 1000);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function handleToggleKeyDown(
  event: KeyboardEvent<HTMLTableRowElement>,
  onToggle: () => void,
) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    onToggle();
  }
}

export default function DevLogsTable({
  displayItems,
  expandedBursts,
  onToggleBurst,
  expandedErrors,
  onToggleError,
  copiedErrorId,
  onCopyError,
}: DevLogsTableProps) {
  if (displayItems.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
        <ScrollText
          size={iconSizes.large}
          aria-hidden="true"
          className="text-text-secondary/60"
        />
        <p className="text-xs font-medium text-text-secondary">
          No logs to show.
        </p>
        <p className="text-xs text-text-secondary/80">
          Try widening the scope or clearing active filters.
        </p>
      </div>
    );
  }

  let prevDayKey = "";

  return (
    <table className="w-full min-w-[760px] border-collapse">
      <thead className="sticky top-0 z-10 border-b border-border-subtle bg-surface">
        <tr>
          <th className="w-[1%] whitespace-nowrap py-2 pl-0 pr-3 text-left text-xs font-semibold text-text-secondary">
            Time
          </th>
          <th className="w-[1%] whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-text-secondary">
            Operation
          </th>
          <th className="w-full min-w-[220px] px-3 py-2 text-left text-xs font-semibold text-text-secondary">
            Resource
          </th>
          <th className="w-[1%] whitespace-nowrap px-3 py-2 text-right text-xs font-semibold tabular-nums text-text-secondary">
            Cost
          </th>
          <th className="w-[1%] whitespace-nowrap px-3 py-2 text-right text-xs font-semibold tabular-nums text-text-secondary">
            Duration
          </th>
          <th className="w-[1%] whitespace-nowrap py-2 pl-3 pr-0 text-right text-xs font-semibold text-text-secondary">
            Status
          </th>
        </tr>
      </thead>
      <tbody>
        {displayItems.map((item) => {
          const showDateDivider = item.dayKey !== prevDayKey;
          prevDayKey = item.dayKey;

          if (item.kind === "burst") {
            const isBurstExpanded = expandedBursts.has(item.id);
            const burstOpsSummary = Object.entries(item.opCounts)
              .map(([op, count]) => `${op} x${count}`)
              .join(", ");

            return (
              <Fragment key={item.id}>
                {showDateDivider && (
                  <tr
                    key={`day-${item.dayKey}`}
                    className="border-y border-border-subtle bg-elevated"
                  >
                    <td
                      colSpan={6}
                      className="px-0 py-1.5 text-xs font-semibold text-info"
                    >
                      {item.dayLabel}
                    </td>
                  </tr>
                )}
                <tr
                  role="button"
                  tabIndex={0}
                  aria-expanded={isBurstExpanded}
                  onClick={() => onToggleBurst(item.id)}
                  onKeyDown={(e) =>
                    handleToggleKeyDown(e, () => onToggleBurst(item.id))
                  }
                  className={`cursor-pointer border-b border-border-subtle transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none ${
                    isBurstExpanded
                      ? "bg-card/80"
                      : "bg-elevated/60 hover:bg-card/60"
                  }`}
                >
                  <td className="w-[1%] whitespace-nowrap py-2 pl-0 pr-3 font-mono text-xs tabular-nums text-text-secondary">
                    {fmtTime(item.startTs)} - {fmtTime(item.endTs)}
                  </td>
                  <td className="w-[1%] whitespace-nowrap px-3 py-2">
                    <span className="inline-flex items-center gap-1 rounded-sm border border-info/35 bg-info/15 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-info">
                      <Zap size={iconSizes.metadata} aria-hidden="true" />
                      Sync burst ({item.logs.length} calls)
                    </span>
                  </td>
                  <td className="w-full min-w-[220px] max-w-0 px-3 py-2 text-text-secondary">
                    <span
                      className="block truncate text-xs"
                      title={burstOpsSummary}
                    >
                      {burstOpsSummary}
                    </span>
                  </td>
                  <td className="w-[1%] whitespace-nowrap px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums text-text-primary">
                    {item.totalCost.toLocaleString()}
                  </td>
                  <td
                    className="w-[1%] whitespace-nowrap px-3 py-2 text-right font-mono text-xs tabular-nums"
                    style={{ color: durationColor(item.totalDurationMs) }}
                  >
                    {item.totalDurationMs}ms
                  </td>
                  <td className="w-[1%] whitespace-nowrap py-2 pl-3 pr-0 text-right">
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-info">
                      {isBurstExpanded ? (
                        <ChevronDown size={iconSizes.metadata} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={iconSizes.metadata} aria-hidden="true" />
                      )}
                      {isBurstExpanded ? "Collapse" : "Expand"}
                    </span>
                  </td>
                </tr>
                {isBurstExpanded &&
                  item.logs.map((log) => (
                    <tr
                      key={`child-${log.id}`}
                      className="border-b border-border-subtle/60 bg-base/70"
                    >
                      <td className="w-[1%] whitespace-nowrap py-1.5 pl-4 pr-3 font-mono text-xs tabular-nums text-text-secondary">
                        {fmtTime(log.ts)}
                      </td>
                      <td className="w-[1%] max-w-[260px] whitespace-nowrap px-3 py-1.5">
                        <span
                          className="block truncate font-mono text-xs font-semibold"
                          style={{ color: opColor(log.operation) }}
                          title={log.operation}
                        >
                          {log.operation}
                        </span>
                      </td>
                      <td className="w-full min-w-[220px] max-w-0 px-3 py-1.5 text-text-secondary">
                        <span
                          className="block truncate text-xs"
                          title={log.resourceTitle || log.resourceId}
                        >
                          {log.resourceTitle || log.resourceId || "-"}
                        </span>
                      </td>
                      <td className="w-[1%] whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs tabular-nums text-text-secondary">
                        {log.quotaCost.toLocaleString()}
                      </td>
                      <td
                        className="w-[1%] whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs tabular-nums"
                        style={{ color: durationColor(log.durationMs) }}
                      >
                        {log.durationMs}ms
                      </td>
                      <td className="w-[1%] whitespace-nowrap py-1.5 pl-3 pr-0 text-right">
                        <span className="text-xs font-semibold text-success">
                          OK
                        </span>
                      </td>
                    </tr>
                  ))}
              </Fragment>
            );
          }

          // Single log item
          const log = item.log;
          const isErrorExpanded = !log.success && expandedErrors.has(log.id);

          return (
            <Fragment key={log.id}>
              {showDateDivider && (
                <tr
                  key={`day-${item.dayKey}`}
                  className="border-y border-border-subtle bg-elevated"
                >
                  <td
                    colSpan={6}
                    className="px-3 py-1.5 text-xs font-semibold text-info"
                  >
                    {item.dayLabel}
                  </td>
                </tr>
              )}
              <tr
                role={!log.success ? "button" : undefined}
                tabIndex={!log.success ? 0 : undefined}
                aria-expanded={!log.success ? isErrorExpanded : undefined}
                onClick={!log.success ? () => onToggleError(log.id) : undefined}
                onKeyDown={
                  !log.success
                    ? (e) => handleToggleKeyDown(e, () => onToggleError(log.id))
                    : undefined
                }
                className={`border-b border-border-subtle/70 transition-colors duration-150 motion-reduce:transition-none ${
                  !log.success
                    ? "cursor-pointer bg-destructive/10 hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    : "hover:bg-elevated/40"
                }`}
              >
                <td className="w-[1%] whitespace-nowrap py-2 pl-0 pr-3 text-text-secondary">
                  <span
                    title={fmtDate(log.ts)}
                    className="font-mono text-xs tabular-nums"
                  >
                    {fmtTime(log.ts)}
                  </span>
                </td>
                <td className="w-[1%] max-w-[260px] whitespace-nowrap px-3 py-2">
                  <span
                    className="block truncate font-mono text-xs font-semibold"
                    style={{ color: opColor(log.operation) }}
                    title={log.operation}
                  >
                    {log.operation}
                  </span>
                </td>
                <td className="w-full min-w-[220px] max-w-0 px-3 py-2 text-text-primary">
                  <span
                    className="block truncate text-xs"
                    title={log.resourceTitle || log.resourceId}
                  >
                    {log.resourceTitle || log.resourceId || "-"}
                  </span>
                </td>
                <td
                  className={`w-[1%] whitespace-nowrap px-3 py-2 text-right font-mono text-xs tabular-nums ${
                    log.quotaCost >= 1600
                      ? "font-semibold text-accent"
                      : log.quotaCost >= 50
                        ? "font-semibold text-warning"
                        : "text-text-secondary"
                  }`}
                >
                  {log.quotaCost.toLocaleString()}
                </td>
                <td
                  className="w-[1%] whitespace-nowrap px-3 py-2 text-right font-mono text-xs tabular-nums"
                  style={{ color: durationColor(log.durationMs) }}
                >
                  {log.durationMs}ms
                </td>
                <td className="w-[1%] whitespace-nowrap py-2 pl-3 pr-0 text-right">
                  {log.success ? (
                    <span className="text-xs font-semibold text-success">
                      OK
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-destructive">
                      Error
                      {isErrorExpanded ? (
                        <ChevronDown size={iconSizes.metadata} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={iconSizes.metadata} aria-hidden="true" />
                      )}
                    </span>
                  )}
                </td>
              </tr>
              {isErrorExpanded && (
                <tr
                  key={`err-detail-${log.id}`}
                  className="border-b border-border-subtle bg-base"
                >
                  <td colSpan={6} className="px-0 py-2">
                    <div className="flex flex-col gap-2 rounded-[6px] border border-destructive/30 bg-destructive/10 px-3 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-destructive">
                          Error details ({log.operation})
                        </span>
                        <Tooltip label="Copy error payload to clipboard">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCopyError(log.id, log.errorMsg);
                            }}
                            className={`btn btn-sm ${
                              copiedErrorId === log.id
                                ? "btn-success"
                                : "btn-secondary"
                            }`}
                          >
                            {copiedErrorId === log.id ? (
                              <Check size={iconSizes.metadata} aria-hidden="true" />
                            ) : (
                              <Copy size={iconSizes.metadata} aria-hidden="true" />
                            )}
                            <span>
                              {copiedErrorId === log.id ? "Copied!" : "Copy Error"}
                            </span>
                          </button>
                        </Tooltip>
                      </div>
                      <pre className="m-0 whitespace-pre-wrap break-all font-mono text-xs text-destructive">
                        {log.errorMsg || "Unknown error (empty error payload)"}
                      </pre>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
