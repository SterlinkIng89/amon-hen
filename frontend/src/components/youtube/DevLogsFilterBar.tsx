import { AlertTriangle, Layers, Search, X } from "lucide-react";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import {
  LogTimeScope,
  LogFilterTier,
  OperationSummaryItem,
  opColor,
} from "../../utils/devLogsUtils";

export interface DevLogsFilterBarProps {
  readonly scope: LogTimeScope;
  readonly onScopeChange: (scope: LogTimeScope) => void;
  readonly tier: LogFilterTier;
  readonly onTierChange: (tier: LogFilterTier) => void;
  readonly selectedOp: string | null;
  readonly onSelectedOpChange: (op: string | null) => void;
  readonly groupBursts: boolean;
  readonly onGroupBurstsChange: (group: boolean) => void;
  readonly searchQuery: string;
  readonly onSearchQueryChange: (query: string) => void;
  readonly opSummaries: readonly OperationSummaryItem[];
  readonly allCount: number;
  readonly writesCount: number;
  readonly readsCount: number;
  readonly errorsCount: number;
  readonly totalShownCount: number;
  readonly totalScopeCount: number;
  readonly totalCostInView: number;
}

export default function DevLogsFilterBar({
  scope,
  onScopeChange,
  tier,
  onTierChange,
  selectedOp,
  onSelectedOpChange,
  groupBursts,
  onGroupBurstsChange,
  searchQuery,
  onSearchQueryChange,
  opSummaries,
  allCount,
  writesCount,
  readsCount,
  errorsCount,
  totalShownCount,
  totalScopeCount,
  totalCostInView,
}: DevLogsFilterBarProps) {
  return (
    <>
      {/* Scope toggle & Interactive Operation Pills */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-border-subtle px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-text-secondary">
              Scope:
            </span>
            <div className="inline-flex rounded-[6px] border border-border-subtle bg-elevated p-0.5">
              <button
                type="button"
                aria-pressed={scope === "today"}
                onClick={() => onScopeChange("today")}
                className={`rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
                  scope === "today"
                    ? "bg-accent-dim text-accent"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                Today
              </button>
              <button
                type="button"
                aria-pressed={scope === "all"}
                onClick={() => onScopeChange("all")}
                className={`rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
                  scope === "all"
                    ? "bg-accent-dim text-accent"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                Last 200 calls
              </button>
            </div>
          </div>
          {selectedOp && (
            <button
              type="button"
              onClick={() => onSelectedOpChange(null)}
              className="btn btn-sm btn-ghost max-w-full"
            >
              <X size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
              <span className="truncate">Clear operation filter ({selectedOp})</span>
            </button>
          )}
        </div>

        {/* Operation pills */}
        <div className="flex flex-wrap gap-1.5">
          {opSummaries.map((op) => {
            const isSelected = selectedOp === op.operation;
            const color = opColor(op.operation);
            return (
              <button
                key={op.operation}
                type="button"
                aria-pressed={isSelected}
                onClick={() =>
                  onSelectedOpChange(isSelected ? null : op.operation)
                }
                className={`inline-flex max-w-full items-center gap-1.5 rounded-[5px] border px-2 py-1 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
                  isSelected
                    ? "border-border-accent bg-accent-dim text-text-primary"
                    : "border-border-subtle bg-elevated text-text-secondary hover:border-border-medium hover:text-text-primary"
                }`}
              >
                <span
                  className="truncate font-mono font-semibold"
                  style={{ color }}
                >
                  {op.operation}
                </span>
                <span className="shrink-0 tabular-nums text-text-secondary">
                  x{op.count}
                </span>
                <span className="shrink-0 font-medium tabular-nums text-text-primary">
                  {op.cost.toLocaleString()} units
                </span>
                {op.errors > 0 && (
                  <span className="inline-flex shrink-0 items-center gap-1 font-semibold tabular-nums text-destructive">
                    <AlertTriangle size={iconSizes.metadata} aria-hidden="true" />
                    {op.errors} err
                  </span>
                )}
              </button>
            );
          })}
          {opSummaries.length === 0 && (
            <span className="text-xs text-text-secondary">
              No API calls recorded in this scope.
            </span>
          )}
        </div>
      </div>

      {/* Filter bar: Tabs + Search input */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter logs by type">
            {(
              [
                { key: "all", label: `All (${allCount})` },
                { key: "writes", label: `Writes (${writesCount})` },
                { key: "reads", label: `Reads (${readsCount})` },
                { key: "errors", label: `Errors (${errorsCount})` },
              ] as const
            ).map((tab) => {
              const isActive = tier === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onTierChange(tab.key)}
                  className={`btn btn-sm tabular-nums ${
                    isActive
                      ? "border-border-accent bg-accent-dim text-accent hover:enabled:bg-accent-dim"
                      : "border-transparent bg-transparent text-text-secondary hover:enabled:bg-elevated hover:enabled:text-text-primary"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-pressed={groupBursts}
            onClick={() => onGroupBurstsChange(!groupBursts)}
            className={`btn btn-sm ${
              groupBursts
                ? "border-info/40 bg-info/15 text-info hover:enabled:bg-info/25 aria-pressed:border-info/40 aria-pressed:bg-info/15"
                : "btn-secondary"
            }`}
          >
            <Layers size={iconSizes.metadata} aria-hidden="true" />
            <span>Group bursts</span>
          </button>
        </div>

        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2.5">
          <div className="relative flex w-full min-w-[200px] max-w-full items-center sm:w-72 lg:w-80">
            <Search
              size={iconSizes.metadata}
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 text-text-secondary"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Filter by operation, title, ID, or error..."
              aria-label="Filter API logs"
              className="control-sm w-full pl-8 pr-8"
            />
            {searchQuery && (
              <Tooltip label="Clear search">
                <button
                  type="button"
                  onClick={() => onSearchQueryChange("")}
                  aria-label="Clear search"
                  className="absolute right-1 inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-text-secondary transition-colors duration-150 hover:bg-card hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  <X size={iconSizes.metadata} aria-hidden="true" />
                </button>
              </Tooltip>
            )}
          </div>
          <span className="font-mono text-xs tabular-nums text-text-secondary sm:whitespace-nowrap">
            {totalShownCount} shown of {totalScopeCount} calls -{" "}
            {totalCostInView.toLocaleString()} units in view
          </span>
        </div>
      </div>
    </>
  );
}
