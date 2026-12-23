import React, { useEffect, useRef, useState } from "react";
import { type LayoutMode } from "../../hooks/useLayoutMode";
import { SteamGameInsight } from "../../utils/steamInsightsUtils";
import { UnrankedTraySortMode } from "./steamTierBoardUtils";

const STICKY_TOP_OFFSET_PX = 16;
const VIEWPORT_BOTTOM_GUTTER_PX = 20;
const MIN_TRAY_HEIGHT_PX = 200;

function findVerticalScrollParent(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent) {
    const style = window.getComputedStyle(parent);
    if (style.overflowY === "auto" || style.overflowY === "scroll") {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

const UNRANKED_SORT_OPTIONS: readonly {
  readonly mode: UnrankedTraySortMode;
  readonly label: string;
}[] = [
  { mode: "most_played", label: "Most played" },
  { mode: "recently_played", label: "Recently played" },
];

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
  const trayRef = useRef<HTMLElement | null>(null);
  const [measuredMaxHeight, setMeasuredMaxHeight] = useState<number | null>(
    null
  );

  useEffect(() => {
    if (!isUltrawide) {
      setMeasuredMaxHeight(null);
      return;
    }

    const node = trayRef.current;
    if (!node || typeof window === "undefined") {
      return;
    }

    const scrollParent = findVerticalScrollParent(node);

    const updateMaxHeight = () => {
      const containerRect = scrollParent
        ? scrollParent.getBoundingClientRect()
        : null;
      const viewportHeight = containerRect
        ? containerRect.height
        : window.innerHeight;
      const viewportBottom = containerRect
        ? containerRect.bottom
        : window.innerHeight;
      const trayTop = node.getBoundingClientRect().top;

      if (viewportHeight <= 0 || viewportBottom <= 0) {
        setMeasuredMaxHeight(null);
        return;
      }

      const maxWhenPinned =
        viewportHeight - STICKY_TOP_OFFSET_PX - VIEWPORT_BOTTOM_GUTTER_PX;
      const availableFromTop =
        viewportBottom - trayTop - VIEWPORT_BOTTOM_GUTTER_PX;
      const bounded = Math.floor(Math.min(maxWhenPinned, availableFromTop));
      setMeasuredMaxHeight(Math.max(MIN_TRAY_HEIGHT_PX, bounded));
    };

    updateMaxHeight();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => updateMaxHeight())
        : null;
    if (resizeObserver) {
      if (scrollParent) {
        resizeObserver.observe(scrollParent);
      }
      if (node.parentElement) {
        resizeObserver.observe(node.parentElement);
      }
    }

    const scrollTarget: EventTarget = scrollParent ?? window;
    scrollTarget.addEventListener("scroll", updateMaxHeight, { passive: true });
    window.addEventListener("resize", updateMaxHeight, { passive: true });

    return () => {
      resizeObserver?.disconnect();
      scrollTarget.removeEventListener("scroll", updateMaxHeight);
      window.removeEventListener("resize", updateMaxHeight);
    };
  }, [isUltrawide]);

  return (
    <section
      ref={trayRef}
      aria-label="Unranked tray"
      data-testid="unranked-tray"
      data-layout-mode={layoutMode}
      data-drop-target={isDropTarget ? "true" : undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      style={
        isUltrawide && measuredMaxHeight !== null
          ? { maxHeight: `${measuredMaxHeight}px` }
          : undefined
      }
      className={[
        "rounded-lg border bg-surface p-3 flex flex-col gap-2 transition-colors duration-150 motion-reduce:transition-none min-w-0",
        isUltrawide ? "sticky top-4 max-h-[calc(100vh-9rem)]" : "",
        isDropTarget ? "border-info bg-info/10" : "border-border-subtle",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <h3 className="text-xs font-semibold text-text-primary tabular-nums whitespace-nowrap">
          Unranked ({games.length})
        </h3>
        {showSortToggle && (
          <div
            className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-base border border-border-subtle"
            role="group"
            aria-label="Sort unranked games"
          >
            {UNRANKED_SORT_OPTIONS.map(({ mode, label }) => {
              const isActive = unrankedSort === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  data-testid={`unranked-sort-${mode}`}
                  aria-pressed={isActive}
                  onClick={() => onUnrankedSortChange(mode)}
                  className={`h-7 px-2.5 text-xs font-medium rounded-md border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isActive
                      ? "bg-accent/15 text-text-primary border-accent/40"
                      : "border-transparent text-text-muted hover:text-text-primary hover:bg-elevated"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {games.length === 0 ? (
        <div
          data-testid="unranked-empty"
          className={[
            "py-6 px-3 text-center text-xs border border-dashed rounded-lg transition-colors duration-150 motion-reduce:transition-none",
            isDropTarget
              ? "border-info/60 text-text-primary"
              : "border-border-subtle text-text-muted",
          ].join(" ")}
        >
          All games are ranked
        </div>
      ) : (
        <div
          data-testid="unranked-grid"
          className={[
            "flex flex-wrap gap-0.5 content-start min-w-0",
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
