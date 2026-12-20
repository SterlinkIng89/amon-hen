import React from "react";
import type { TopGame, TopGamesScope } from "../../utils/heatmapTopGames";
import { getGameColor } from "../../utils/tagColors";
import { Tooltip } from "../ui/Tooltip";

interface HeatmapGameLegendProps {
  readonly games: readonly TopGame[];
  readonly scope: TopGamesScope;
  readonly onScopeChange: (scope: TopGamesScope) => void;
  readonly showScopeToggle: boolean;
}

export const HeatmapGameLegend: React.FC<HeatmapGameLegendProps> = ({
  games,
  scope,
  onScopeChange,
  showScopeToggle,
}) => {
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary min-w-0">
      {games.length === 0 ? (
        <span className="text-text-muted text-xs">No game activity</span>
      ) : (
        games.map((g) => (
          <Tooltip
            key={g.game}
            label={`${g.game} - ${g.hours.toFixed(1)}h - ${g.sessions} ${g.sessions === 1 ? "session" : "sessions"}`}
          >
            <div
              tabIndex={0}
              className="flex items-center gap-1.5 min-w-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                className="w-2.5 h-2.5 rounded-sm shrink-0"
                style={{ backgroundColor: getGameColor(g.game) }}
                aria-hidden="true"
              />
              <span className="truncate max-w-[140px] text-text-secondary hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none">
                {g.game}
              </span>
              <span className="text-text-muted tabular-nums shrink-0">
                ({g.sessions})
              </span>
            </div>
          </Tooltip>
        ))
      )}

      {showScopeToggle && (
        <div
          role="group"
          aria-label="Top games scope"
          className="flex items-center bg-base p-0.5 rounded-md border border-border-subtle ml-1"
        >
          <button
            type="button"
            aria-pressed={scope === "year"}
            onClick={() => onScopeChange("year")}
            className={`px-2 py-0.5 text-xs rounded border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              scope === "year"
                ? "bg-accent/15 text-accent border-accent/35 font-semibold"
                : "text-text-muted hover:text-text-primary border-transparent font-medium"
            }`}
          >
            Year
          </button>
          <button
            type="button"
            aria-pressed={scope === "all"}
            onClick={() => onScopeChange("all")}
            className={`px-2 py-0.5 text-xs rounded border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              scope === "all"
                ? "bg-accent/15 text-accent border-accent/35 font-semibold"
                : "text-text-muted hover:text-text-primary border-transparent font-medium"
            }`}
          >
            All time
          </button>
        </div>
      )}
    </div>
  );
};
