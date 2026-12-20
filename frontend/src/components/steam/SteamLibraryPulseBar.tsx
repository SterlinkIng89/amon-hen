import React from "react";
import type { SteamLibraryPulse } from "../../utils/steamInsightsUtils";

export interface SteamLibraryPulseBarProps {
  readonly pulse: SteamLibraryPulse;
  readonly unrecordedGemsCount: number;
  readonly onUnrecordedGemsClick?: () => void;
}

interface StatItem {
  readonly key: string;
  readonly testId?: string;
  readonly content: React.ReactNode;
}

/**
 * Compact single-row library summary bar for Steam Insights.
 * Renders on one row at >= 1280px (xl) and wraps cleanly on smaller viewports.
 */
export function SteamLibraryPulseBar({
  pulse,
  unrecordedGemsCount,
  onUnrecordedGemsClick,
}: SteamLibraryPulseBarProps): React.JSX.Element {
  const totalGames = pulse.totalGames || 0;
  const totalHours = pulse.totalHours || 0;
  const unplayedGames = pulse.unplayedGames || 0;
  const playedGames = Math.max(0, totalGames - unplayedGames);
  const totalAchievements = pulse.totalAchievements || 0;
  const unlockedAchievements = pulse.unlockedAchievements || 0;
  const completionPct =
    totalAchievements > 0
      ? Math.round((unlockedAchievements / totalAchievements) * 100)
      : 0;
  const top10SharePct = Math.round(pulse.top10SharePct || 0);

  const stats: readonly StatItem[] = [
    {
      key: "total-games",
      testId: "pulse-stat-total-games",
      content: (
        <>
          <strong className="text-text-primary font-semibold tabular-nums">{totalGames}</strong>{" "}
          <span>games</span>
        </>
      ),
    },
    {
      key: "total-hours",
      testId: "pulse-stat-total-hours",
      content: (
        <>
          <strong className="text-text-primary font-semibold tabular-nums">{totalHours}h</strong>{" "}
          <span>total</span>
        </>
      ),
    },
    {
      key: "played",
      testId: "pulse-stat-played",
      content: (
        <>
          <strong className="text-text-primary font-semibold tabular-nums">{playedGames}</strong>{" "}
          <span>played</span>
        </>
      ),
    },
    {
      key: "unplayed",
      testId: "pulse-stat-unplayed",
      content: (
        <>
          <strong className="text-text-primary font-semibold tabular-nums">{unplayedGames}</strong>{" "}
          <span>unplayed</span>
        </>
      ),
    },
    {
      key: "achievements",
      testId: "pulse-stat-achievements",
      content: (
        <>
          <strong className="text-text-primary font-semibold tabular-nums">{completionPct}%</strong>{" "}
          <span>achievements ({unlockedAchievements}/{totalAchievements})</span>
        </>
      ),
    },
    {
      key: "top10-share",
      testId: "pulse-pareto-badge",
      content: (
        <>
          <span>Top 10 share</span>{" "}
          <strong className="text-text-primary font-semibold tabular-nums">{top10SharePct}%</strong>
        </>
      ),
    },
  ];

  return (
    <div
      data-testid="steam-library-pulse-bar"
      className="bg-elevated/30 border border-border-subtle rounded-xl px-4 py-2.5 flex flex-wrap xl:flex-nowrap items-center justify-between gap-x-4 gap-y-2 shadow-xs"
    >
      <div className="flex flex-wrap xl:flex-nowrap items-center gap-x-3 gap-y-1.5 min-w-0">
        <span className="text-sm font-bold text-text-primary shrink-0 whitespace-nowrap leading-none">
          Library pulse
        </span>

        <span className="hidden xl:block h-3.5 w-px bg-border-subtle/80 shrink-0" aria-hidden="true" />

        <div className="flex flex-wrap xl:flex-nowrap items-center gap-x-3 gap-y-1.5 min-w-0">
          {stats.map((stat, idx) => (
            <React.Fragment key={stat.key}>
              {idx > 0 && (
                <span className="hidden xl:block h-3 w-px bg-border-subtle/60 shrink-0" aria-hidden="true" />
              )}
              <span
                data-testid={stat.testId}
                className="text-xs leading-none text-text-secondary tabular-nums whitespace-nowrap shrink-0 flex items-baseline gap-1"
              >
                {stat.content}
              </span>
            </React.Fragment>
          ))}
        </div>
      </div>

      {unrecordedGemsCount > 0 && (
        <button
          type="button"
          data-testid="pulse-unrecorded-gems-hint"
          onClick={onUnrecordedGemsClick}
          className="text-xs leading-none text-text-secondary hover:text-text-primary underline decoration-border-default underline-offset-2 transition-colors duration-150 motion-reduce:transition-none tabular-nums whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base rounded-xs"
        >
          {unrecordedGemsCount} unrecorded {unrecordedGemsCount === 1 ? "gem" : "gems"} (20h+)
        </button>
      )}
    </div>
  );
}
