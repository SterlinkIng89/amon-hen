import { SlidersHorizontal } from "lucide-react";
import { Tooltip } from "../ui/Tooltip";

export interface PlaytimeToolbarProps {
  readonly viewMode: "month" | "year";
  readonly onViewModeChange: (mode: "month" | "year") => void;
  readonly years: readonly string[];
  readonly selectedYear: string;
  readonly onYearSelect: (year: string) => void;
  readonly selectedMonthKey: string; // "YYYY-MM"
  readonly onMonthSelect: (monthKey: string) => void;
  readonly monthsWithData: ReadonlySet<string>; // set of "YYYY-MM"
  readonly className?: string;
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const SEGMENT_BASE =
  "rounded-md text-xs border transition-colors duration-150 motion-reduce:transition-none whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base";
const SEGMENT_ACTIVE = "font-semibold bg-accent/15 border-accent/40 text-accent";
const SEGMENT_INACTIVE =
  "font-medium border-transparent text-text-secondary hover:text-text-primary hover:bg-elevated/60";

export function PlaytimeToolbar({
  viewMode,
  onViewModeChange,
  years,
  selectedYear,
  onYearSelect,
  selectedMonthKey,
  onMonthSelect,
  monthsWithData,
  className = "",
}: PlaytimeToolbarProps) {
  const currentMonthNum = parseInt(selectedMonthKey.split("-")[1] || "1", 10);

  return (
    <div
      className={`flex flex-wrap items-center gap-3 min-w-0 ${className}`.trim()}
      role="group"
      aria-label="Playtime filters"
    >
      <span className="inline-flex items-center text-text-secondary shrink-0" aria-hidden="true">
        <SlidersHorizontal className="w-3.5 h-3.5" />
      </span>

      {/* 1. Mode Switcher (By month / By year) */}
      <div className="flex items-center gap-1 bg-surface p-1 rounded-lg border border-border-subtle shrink-0">
        <button
          type="button"
          aria-pressed={viewMode === "month"}
          onClick={() => onViewModeChange("month")}
          className={`px-3 py-1 font-semibold ${SEGMENT_BASE} ${
            viewMode === "month" ? SEGMENT_ACTIVE : SEGMENT_INACTIVE
          }`}
        >
          By month
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "year"}
          onClick={() => onViewModeChange("year")}
          className={`px-3 py-1 font-semibold ${SEGMENT_BASE} ${
            viewMode === "year" ? SEGMENT_ACTIVE : SEGMENT_INACTIVE
          }`}
        >
          By year
        </button>
      </div>

      {/* 2. Year Pills */}
      <div className="flex items-center gap-1 bg-surface p-1 rounded-lg border border-border-subtle overflow-x-auto max-w-full scrollbar-none">
        {years.map((y) => {
          const isSelected = selectedYear === y;
          return (
            <button
              key={y}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onYearSelect(y)}
              className={`px-2.5 py-1 tabular-nums ${SEGMENT_BASE} ${
                isSelected ? SEGMENT_ACTIVE : SEGMENT_INACTIVE
              }`}
            >
              {y}
            </button>
          );
        })}
      </div>

      {/* 3. Month Pills (Visible in "month" view) */}
      {viewMode === "month" && (
        <div className="flex items-center gap-0.5 bg-surface p-1 rounded-lg border border-border-subtle overflow-x-auto max-w-full scrollbar-none">
          {MONTH_NAMES.map((name, idx) => {
            const monthNum = idx + 1;
            const monthKey = `${selectedYear}-${String(monthNum).padStart(2, "0")}`;
            const isSelected = currentMonthNum === monthNum;
            const hasData = monthsWithData.has(monthKey);
            const label = hasData ? `${name} ${selectedYear}` : `No data for ${name}`;

            const button = (
              <button
                type="button"
                disabled={!hasData}
                aria-pressed={isSelected}
                onClick={() => onMonthSelect(monthKey)}
                className={`px-2 py-1 ${SEGMENT_BASE} ${
                  isSelected
                    ? SEGMENT_ACTIVE
                    : hasData
                      ? SEGMENT_INACTIVE
                      : "font-medium border-transparent text-text-muted/40 cursor-not-allowed"
                }`}
              >
                {name}
              </button>
            );

            return hasData ? (
              <Tooltip key={name} label={label}>
                {button}
              </Tooltip>
            ) : (
              <Tooltip key={name} label={label}>
                <span className="inline-flex">{button}</span>
              </Tooltip>
            );
          })}
        </div>
      )}
    </div>
  );
}
