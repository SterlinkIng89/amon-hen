import { useMemo, useRef, useState } from "react";
import {
  DayGameBreakdown,
  MonthGameBreakdown,
} from "../../utils/gameStats";
import { getGameColor } from "../../utils/tagColors";
import { Tooltip } from "../ui/Tooltip";
import { useContainerWidth } from "../youtube/useContainerWidth";

export interface PlaytimeStackedChartProps {
  readonly viewMode: "month" | "year";
  readonly dailyData: readonly DayGameBreakdown[];
  readonly monthlyData: readonly MonthGameBreakdown[];
  readonly topGames: readonly string[];
  readonly selectedKey: string;
  readonly onSelectKey?: (key: string) => void;
  readonly selectedGame?: string | null;
  readonly onSelectGame?: (game: string | null) => void;
}

function formatChartDate(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length < 3) return dateStr;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1;
  const d = parseInt(parts[2], 10);
  const date = new Date(y, m, d);
  if (isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function computeNiceChartMax(rawHours: number): number {
  if (rawHours <= 0) return 2;
  const target = Math.max(rawHours + 1.2, rawHours * 1.2);
  if (target <= 10) {
    return Math.ceil(target);
  }
  if (target <= 30) {
    return Math.ceil(target / 2) * 2;
  }
  return Math.ceil(target / 5) * 5;
}

function formatAxisHours(decimalHours: number): string {
  if (decimalHours <= 0) return "0h";
  const h = Math.floor(decimalHours);
  const m = Math.round((decimalHours - h) * 60);
  if (m === 0) return `${h}h`;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

function formatDigitalHours(decimalHours: number): string {
  if (decimalHours <= 0) return "00:00h";
  const totalMin = Math.round(decimalHours * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}h`;
}

export function getDayLabelStep(plotWidth: number, columnCount: number): number {
  if (plotWidth <= 0 || columnCount <= 0) return 0;
  const colWidth = plotWidth / columnCount;
  if (colWidth >= 24) return 1;
  if (colWidth >= 16) return 2;
  return 5;
}

function getDayLabelClass(
  dayNum: number,
  totalDays: number,
  dayLabelStep: number,
  isHovered: boolean,
): string {
  const base =
    "text-xs leading-none whitespace-nowrap mt-1 tabular-nums transition-colors duration-150 motion-reduce:transition-none";
  if (isHovered) return `${base} text-accent font-bold`;

  const isMilestone = dayNum === 1 || dayNum % 5 === 0 || dayNum === totalDays;
  if (isMilestone) return `${base} text-text-secondary font-medium`;

  if (dayLabelStep === 0) return `${base} hidden sm:block text-text-secondary/75`;
  if (dayLabelStep === 1 || (dayLabelStep === 2 && dayNum % 2 === 1)) {
    return `${base} text-text-secondary/75`;
  }
  return `${base} hidden`;
}

interface StackedBarColumnProps {
  readonly id: string;
  readonly title: string;
  readonly totalHours: number;
  readonly byGame: Readonly<Record<string, number>>;
  readonly totalViewHours: number;
  readonly chartMax: number;
  readonly isSelected: boolean;
  readonly isHovered: boolean;
  readonly hasAnyHovered: boolean;
  readonly highlightedGame?: string | null;
  readonly tooltipSide: "left" | "right";
  readonly barMaxWidthClass: string;
  readonly labelNode: React.ReactNode;
  readonly onSelect?: (key: string) => void;
  readonly onHover: () => void;
  readonly onLeave: () => void;
}

function StackedBarColumn({
  id,
  title,
  totalHours,
  byGame,
  totalViewHours,
  chartMax,
  isSelected,
  isHovered,
  hasAnyHovered,
  highlightedGame,
  tooltipSide,
  barMaxWidthClass,
  labelNode,
  onSelect,
  onHover,
  onLeave,
}: StackedBarColumnProps) {
  const totalHeightPct =
    totalHours > 0 ? Math.max((totalHours / chartMax) * 100, 3) : 0;

  const entries = Object.entries(byGame).sort(([, hA], [, hB]) => hB - hA);

  const pctOfView =
    totalViewHours > 0 ? Math.round((totalHours / totalViewHours) * 100) : 0;

  const isInteractive = totalHours > 0 && Boolean(onSelect);

  return (
    <div
      data-testid={`bar-column-${id}`}
      role={isInteractive ? "button" : undefined}
      tabIndex={isInteractive ? 0 : undefined}
      aria-label={isInteractive ? `${title}: ${formatAxisHours(totalHours)}` : undefined}
      aria-pressed={isInteractive ? isSelected : undefined}
      className={`flex-1 min-w-0 flex flex-col justify-end items-center h-full group relative rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        isInteractive ? "cursor-pointer" : "cursor-default"
      }`}
      onClick={() => {
        if (isInteractive) {
          onSelect?.(id);
        }
      }}
      onKeyDown={(e) => {
        if (!isInteractive) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect?.(id);
        }
      }}
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
      onFocus={onHover}
      onBlur={onLeave}
    >
      {isHovered && (
        <div className="absolute inset-x-0 bottom-6 top-3 rounded-t-xs pointer-events-none bg-card/60" />
      )}

      {isHovered && (
        <div
          className={`absolute top-1/2 -translate-y-1/2 bg-elevated/95 backdrop-blur-md border border-border-medium text-text-primary text-xs p-3 rounded-xl whitespace-nowrap z-40 shadow-sm pointer-events-none flex flex-col gap-2 min-w-[170px] ${
            tooltipSide === "right" ? "left-full ml-3" : "right-full mr-3"
          }`}
        >
          <div className="flex items-center justify-between gap-4 font-bold pb-2 border-b border-border-subtle">
            <span className="text-text-primary">{title}</span>
            <div className="flex items-center gap-1.5 tabular-nums text-xs">
              <span className="text-accent font-bold">
                {formatDigitalHours(totalHours)}
              </span>
              {totalHours > 0 && pctOfView > 0 && (
                <span className="text-text-secondary font-medium">
                  ({pctOfView}%)
                </span>
              )}
            </div>
          </div>

          {entries.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {entries.slice(0, 4).map(([game, h]) => {
                const color = getGameColor(game);
                const pct =
                  totalHours > 0 ? Math.round((h / totalHours) * 100) : 0;
                return (
                  <div
                    key={game}
                    className="flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span className="text-text-primary font-medium truncate max-w-[130px]">
                        {game}
                      </span>
                    </div>
                    <div className="flex items-center justify-end gap-2 shrink-0 tabular-nums font-semibold text-text-secondary">
                      <span className="text-text-primary">
                        {formatDigitalHours(h)}
                      </span>
                      {entries.length > 1 && (
                        <span className="text-xs text-text-secondary font-normal w-10 text-right">
                          ({pct}%)
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              {entries.length > 4 && (
                <span className="text-xs text-text-secondary italic pt-0.5">
                  +{entries.length - 4} more
                </span>
              )}
            </div>
          ) : (
            <span className="text-xs text-text-secondary">
              No playtime recorded
            </span>
          )}
        </div>
      )}

      {totalHours === 0 ? (
        <div
          data-testid={`empty-bar-stub-${id}`}
          className={`w-full ${barMaxWidthClass} h-[2px] rounded-t-xs bg-border-subtle/70 group-hover:bg-border-medium transition-colors duration-150 motion-reduce:transition-none relative z-10`}
        />
      ) : (
        <div
          data-testid={`stacked-bar-${id}`}
          className={`w-full ${barMaxWidthClass} rounded-t-sm overflow-hidden flex flex-col-reverse gap-[1.5px] transition-all duration-150 motion-reduce:transition-none relative z-10 ${
            isSelected ? "ring-2 ring-accent" : ""
          } ${
            isHovered
              ? "brightness-125 ring-1 ring-border-medium"
              : hasAnyHovered
                ? "opacity-35"
                : "opacity-100"
          }`}
          style={{ height: `${totalHeightPct}%` }}
        >
          {entries.map(([game, h]) => {
            const segPct = totalHours > 0 ? (h / totalHours) * 100 : 0;
            const color = getGameColor(game);
            const isDimmed = Boolean(
              highlightedGame && highlightedGame !== game
            );
            return (
              <div
                key={game}
                style={{
                  height: `${segPct}%`,
                  backgroundColor: color,
                }}
                className={`w-full shrink-0 transition-opacity duration-150 motion-reduce:transition-none ${
                  isDimmed ? "opacity-20" : "opacity-100"
                }`}
              />
            );
          })}
        </div>
      )}

      {labelNode}
    </div>
  );
}

export function PlaytimeStackedChart({
  viewMode,
  dailyData,
  monthlyData,
  topGames,
  selectedKey,
  onSelectKey,
  selectedGame,
  onSelectGame,
}: PlaytimeStackedChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [hoveredLegendGame, setHoveredLegendGame] = useState<string | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const plotWidth = useContainerWidth(plotRef);

  const highlightedGame = hoveredLegendGame ?? selectedGame ?? null;

  const currentViewItems: readonly { readonly totalHours: number }[] =
    viewMode === "month" ? dailyData : monthlyData;

  const chartMax = useMemo(() => {
    const raw = Math.max(...currentViewItems.map((item) => item.totalHours), 0);
    return computeNiceChartMax(raw);
  }, [currentViewItems]);

  const totalViewHours = useMemo(() => {
    return currentViewItems.reduce((acc, item) => acc + item.totalHours, 0);
  }, [currentViewItems]);

  const gameHoursMap = useMemo(() => {
    const map: Record<string, number> = {};
    const items = viewMode === "month" ? dailyData : monthlyData;
    for (const item of items) {
      for (const [game, hours] of Object.entries(item.byGame)) {
        map[game] = (map[game] || 0) + hours;
      }
    }
    return map;
  }, [viewMode, dailyData, monthlyData]);

  const { avgActiveHours, activeCount } = useMemo(() => {
    const active = currentViewItems.filter((item) => item.totalHours > 0);
    const count = active.length;
    if (count === 0) return { avgActiveHours: 0, activeCount: 0 };
    const sum = active.reduce((acc, item) => acc + item.totalHours, 0);
    return { avgActiveHours: sum / count, activeCount: count };
  }, [currentViewItems]);

  const avgHeightPct = useMemo(() => {
    if (activeCount < 2 || avgActiveHours <= 0 || chartMax <= 0) return null;
    return Math.min(Math.max((avgActiveHours / chartMax) * 100, 5), 95);
  }, [activeCount, avgActiveHours, chartMax]);

  const legendItems = useMemo(() => {
    return topGames
      .slice(0, 5)
      .map((game) => ({
        name: game,
        color: getGameColor(game),
        hours: gameHoursMap[game] || 0,
      }))
      .sort((a, b) => b.hours - a.hours);
  }, [topGames, gameHoursMap]);

  const hasAnyHovered = hoveredIndex !== null;
  const activeCountTotal =
    viewMode === "month" ? dailyData.length : monthlyData.length;
  const dayLabelStep = useMemo(
    () => getDayLabelStep(plotWidth, dailyData.length),
    [plotWidth, dailyData.length],
  );
  const tooltipMidpoint = Math.ceil(activeCountTotal / 2);

  return (
    <div className="bg-surface/60 border border-border-subtle rounded-lg p-4 sm:p-5 flex flex-col gap-2 w-full min-w-0 mt-2">
      <div className="flex gap-2 w-full min-w-0 items-stretch">
        <div className="flex flex-col justify-between items-end pb-6 pt-3 text-xs text-text-secondary font-medium shrink-0 min-w-[52px] tabular-nums select-none pr-1.5">
          <span title="Scale ceiling">{formatAxisHours(chartMax)}</span>
          <span className="text-text-secondary">
            {formatAxisHours(chartMax / 2)}
          </span>
          <span>0h</span>
        </div>

        <div
          ref={plotRef}
          data-testid="playtime-chart-plot"
          className="h-44 flex-1 min-w-0 flex items-end gap-1 sm:gap-1.5 pb-6 pt-3 px-1 relative border-b border-border-subtle"
        >
          <div className="absolute inset-x-0 top-3 border-b border-dashed border-border-subtle/60 pointer-events-none" />
          <div className="absolute inset-x-0 top-1/2 -translate-y-1.5 border-b border-dashed border-border-subtle/40 pointer-events-none" />

          {avgHeightPct !== null && (
            <div className="absolute inset-x-0 bottom-6 top-3 pointer-events-none select-none z-20">
              <div
                className="absolute inset-x-0 border-b border-dashed border-accent/45"
                style={{ bottom: `${avgHeightPct}%` }}
              >
                <span
                  data-testid="avg-reference-badge"
                  className={`absolute right-1 ${
                    avgHeightPct > 82 ? "top-1" : "bottom-1"
                  } px-1.5 py-0.5 rounded bg-elevated/90 backdrop-blur-xs border border-accent/30 text-xs leading-tight font-semibold text-accent tabular-nums whitespace-nowrap shadow-xs transition-opacity duration-150 motion-reduce:transition-none ${
                    hasAnyHovered ? "opacity-15" : "opacity-90"
                  }`}
                >
                  Avg {formatAxisHours(avgActiveHours)}
                </span>
              </div>
            </div>
          )}

          {viewMode === "month"
            ? dailyData.map((day, idx) => (
                <StackedBarColumn
                  key={day.date}
                  id={day.date}
                  title={formatChartDate(day.date)}
                  totalHours={day.totalHours}
                  byGame={day.byGame}
                  totalViewHours={totalViewHours}
                  chartMax={chartMax}
                  isSelected={selectedKey === day.date}
                  isHovered={hoveredIndex === idx}
                  hasAnyHovered={hasAnyHovered}
                  highlightedGame={highlightedGame}
                  tooltipSide={idx < tooltipMidpoint ? "right" : "left"}
                  barMaxWidthClass="max-w-[28px]"
                  onSelect={onSelectKey}
                  onHover={() => setHoveredIndex(idx)}
                  onLeave={() => setHoveredIndex(null)}
                  labelNode={
                    <span
                      className={getDayLabelClass(
                        day.dayNum,
                        dailyData.length,
                        dayLabelStep,
                        hoveredIndex === idx,
                      )}
                    >
                      {day.dayNum}
                    </span>
                  }
                />
              ))
            : monthlyData.map((month, idx) => (
                <StackedBarColumn
                  key={month.monthKey}
                  id={month.monthKey}
                  title={month.monthLabel}
                  totalHours={month.totalHours}
                  byGame={month.byGame}
                  totalViewHours={totalViewHours}
                  chartMax={chartMax}
                  isSelected={selectedKey === month.monthKey}
                  isHovered={hoveredIndex === idx}
                  hasAnyHovered={hasAnyHovered}
                  highlightedGame={highlightedGame}
                  tooltipSide={idx < tooltipMidpoint ? "right" : "left"}
                  barMaxWidthClass="max-w-[36px]"
                  onSelect={onSelectKey}
                  onHover={() => setHoveredIndex(idx)}
                  onLeave={() => setHoveredIndex(null)}
                  labelNode={
                    <span
                      className={`text-xs leading-none whitespace-nowrap mt-1 tabular-nums transition-colors duration-150 motion-reduce:transition-none ${
                        hoveredIndex === idx
                          ? "text-accent font-bold"
                          : "text-text-secondary font-medium"
                      }`}
                    >
                      {month.monthLabel}
                    </span>
                  }
                />
              ))}
        </div>
      </div>

      {legendItems.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 pt-2 pb-1 text-xs text-text-secondary">
          {legendItems.map((item) => {
            const isSelected = selectedGame === item.name;
            const isAnotherSelected = Boolean(selectedGame && !isSelected);

            return (
              <Tooltip key={item.name} label={item.name}>
                <button
                  type="button"
                  data-testid={`legend-chip-${item.name}`}
                  aria-pressed={isSelected}
                  onClick={() =>
                    onSelectGame?.(isSelected ? null : item.name)
                  }
                  onMouseEnter={() => setHoveredLegendGame(item.name)}
                  onMouseLeave={() => setHoveredLegendGame(null)}
                  onFocus={() => setHoveredLegendGame(item.name)}
                  onBlur={() => setHoveredLegendGame(null)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border transition-colors duration-150 motion-reduce:transition-none cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isSelected
                      ? "bg-card border-border-medium text-text-primary ring-1 ring-accent/50 font-semibold"
                      : isAnotherSelected
                        ? "bg-elevated/40 border-border-subtle text-text-secondary opacity-60 hover:opacity-100 hover:text-text-primary hover:border-border-medium"
                        : "bg-elevated/40 border-border-subtle text-text-secondary hover:text-text-primary hover:border-border-medium"
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="truncate max-w-[160px] font-medium">
                    {item.name}
                  </span>
                </button>
              </Tooltip>
            );
          })}

          {topGames.length > 5 && (
            <span className="text-xs text-text-secondary px-1 tabular-nums">
              +{topGames.length - 5} more
            </span>
          )}

          {selectedGame && (
            <button
              type="button"
              data-testid="legend-reset-button"
              onClick={() => onSelectGame?.(null)}
              className="text-xs text-accent hover:underline font-medium px-1.5 py-0.5 cursor-pointer ml-1 select-none transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
            >
              Reset
            </button>
          )}
        </div>
      )}
    </div>
  );
}
