import React from "react";
import { type LayoutMode } from "../../hooks/useLayoutMode";
import { SteamGameInsight } from "../../utils/steamInsightsUtils";
import { UnrankedTraySortMode } from "./steamTierBoardUtils";

export interface UnrankedTrayProps {
  readonly games: readonly SteamGameInsight[];
  readonly isDropTarget: boolean;
  readonly unrankedSort: UnrankedTraySortMode;
  readonly showSortToggle: boolean;
  readonly layoutMode?: LayoutMode;
  readonly onUnrankedSortChange: (mode: UnrankedTraySortMode) => void;
  readonly onDragOver: (e: React.DragEvent<HTMLElement>) => void;
  readonly onDragLeave: () => void;
  readonly onDrop: (e: React.DragEvent<HTMLElement>) => void;
  readonly renderTile: (
    game: SteamGameInsight,
    zone: "unranked",
    indexInZone: number
  ) => React.JSX.Element;
}

/**
 * Unranked games tray rendered below the S-to-D tier board in standard mode
 * or as a sticky, independently scrollable side column in ultrawide mode.
 */
export function UnrankedTray({
  games,
  isDropTarget,
  unrankedSort,
  showSortToggle,
  layoutMode = "standard",
  onUnrankedSortChange,
  onDragOver,
  onDragLeave,
  onDrop,
  renderTile,
}: UnrankedTrayProps): React.JSX.Element {
  const isUltrawide = layoutMode === "ultrawide";

  return (
    <section
      aria-label="Unranked tray"
      data-testid="unranked-tray"
      data-layout-mode={layoutMode}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={[
        "rounded-lg border border-border-subtle bg-surface p-3 flex flex-col gap-2 transition-colors",
        isUltrawide ? "sticky top-4 max-h-[calc(100vh-9rem)]" : "",
        isDropTarget ? "border-accent bg-accent/10" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground-muted tabular-nums">
          Unranked ({games.length})
        </h3>
        {showSortToggle && (
          <div
            className="flex items-center gap-1 p-0.5 rounded-lg bg-base border border-border-subtle"
            role="group"
            aria-label="Sort unranked games"
          >
            <button
              type="button"
              data-testid="unranked-sort-most_played"
              aria-pressed={unrankedSort === "most_played"}
              onClick={() => onUnrankedSortChange("most_played")}
              className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                unrankedSort === "most_played"
                  ? "bg-elevated text-text-primary shadow-xs"
                  : "text-text-muted hover:text-text-primary"
              }`}
            >
              Most played
            </button>
            <button
              type="button"
              data-testid="unranked-sort-recently_played"
              aria-pressed={unrankedSort === "recently_played"}
              onClick={() => onUnrankedSortChange("recently_played")}
              className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                unrankedSort === "recently_played"
                  ? "bg-elevated text-text-primary shadow-xs"
                  : "text-text-muted hover:text-text-primary"
              }`}
            >
              Recently played
            </button>
          </div>
        )}
      </div>

      {games.length === 0 ? (
        <div
          data-testid="unranked-empty"
          className="py-6 text-center text-xs text-foreground-muted border border-dashed border-border-subtle rounded"
        >
          All games are ranked
        </div>
      ) : (
        <div
          data-testid="unranked-grid"
          className={[
            "flex flex-wrap gap-0.5 content-start",
            isUltrawide
              ? "flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1"
              : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {games.map((game, idx) => renderTile(game, "unranked", idx))}
        </div>
      )}
    </section>
  );
}
