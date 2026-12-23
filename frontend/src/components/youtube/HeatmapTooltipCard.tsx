import React from "react";
import { EnrichedDailyCount } from "../../utils/gameStats";
import { formatPlaytimeHoursMinutes } from "../../utils/videoUtils";
import { getGameColor } from "../../utils/tagColors";

export interface HeatmapTooltipCardProps {
  readonly dateLabel: string;
  readonly entry: EnrichedDailyCount | null;
  readonly label: string;
}

export function HeatmapTooltipCard({
  dateLabel,
  entry,
  label,
}: HeatmapTooltipCardProps) {
  const count = entry?.count ?? 0;
  const totalHours = entry?.totalHours ?? 0;
  const games = entry?.games ?? [];
  const localCount = entry?.localCount ?? 0;
  const youtubeCount = entry?.youtubeCount ?? 0;

  return (
    <div className="px-3 py-2.5 rounded-lg bg-elevated text-text-primary text-xs shadow-sm border border-border-medium min-w-[190px] max-w-[270px] flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <span className="text-xs font-medium text-text-muted tabular-nums">
          {dateLabel}
        </span>
        {count > 0 ? (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-text-primary tabular-nums">
              {count} {label}
              {count === 1 ? "" : "s"}
            </span>
            {totalHours > 0 && (
              <span className="text-xs font-semibold text-accent tabular-nums shrink-0">
                {formatPlaytimeHoursMinutes(totalHours)}
              </span>
            )}
          </div>
        ) : (
          <span className="text-xs font-medium text-text-secondary">
            No {label}s
          </span>
        )}
      </div>

      {count > 0 && games.length > 0 && (
        <div className="flex flex-col gap-1.5 pt-1.5 border-t border-border-subtle">
          {games.slice(0, 4).map((g) => (
            <div
              key={g.game}
              className="flex items-center justify-between gap-3 min-w-0"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: getGameColor(g.game) }}
                  aria-hidden="true"
                />
                <span className="text-xs font-medium text-text-primary truncate">
                  {g.game}
                </span>
              </div>
              <span className="text-xs text-text-secondary tabular-nums shrink-0">
                {g.count}x
                {g.hours > 0 ? ` · ${formatPlaytimeHoursMinutes(g.hours)}` : ""}
              </span>
            </div>
          ))}
          {games.length > 4 && (
            <span className="text-xs text-text-muted tabular-nums">
              +{games.length - 4} more games
            </span>
          )}
        </div>
      )}

      {count > 0 && (localCount > 0 || youtubeCount > 0) && (
        <div className="flex items-center gap-3 pt-1.5 border-t border-border-subtle text-xs tabular-nums">
          {localCount > 0 && (
            <span className="font-medium text-success">
              {localCount} Local
            </span>
          )}
          {youtubeCount > 0 && (
            <span className="font-medium text-accent">
              {youtubeCount} YouTube
            </span>
          )}
        </div>
      )}
    </div>
  );
}
