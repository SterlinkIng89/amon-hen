import React, { useState } from "react";
import { AlertCircle } from "lucide-react";
import { useLayoutMode } from "../../hooks/useLayoutMode";
import { SteamGameInsight, TierLevel } from "../../utils/steamInsightsUtils";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import { RankedGameTile } from "./RankedGameTile";
import { GameNotesDrawer } from "./GameNotesDrawer";
import { UnrankedTray } from "./UnrankedTray";
import { BoardZone, useTierBoardDnd } from "./useTierBoardDnd";
import {
  TIERS,
  TIER_CONFIG,
  UnrankedTraySortMode,
  formatHours,
} from "./steamTierBoardUtils";

export interface TierListBoardProps {
  readonly games: readonly SteamGameInsight[];
  readonly positions?: Readonly<Record<number, number>>;
  readonly personalPlaytimeKnown?: Readonly<Record<number, boolean>>;
  readonly eligibleAppIds?: ReadonlySet<number>;
  readonly onSaveRating: (
    appid: number,
    tier: TierLevel,
    score: number,
    notes: string
  ) => Promise<void> | void;
  readonly onRemoveRating: (appid: number) => Promise<void> | void;
  readonly onMoveGame: (
    appid: number,
    tier: TierLevel,
    beforeAppid: number
  ) => Promise<void>;
  readonly onSelectGame?: (game: SteamGameInsight) => void;
  readonly onSaveNotes?: (
    appid: number,
    notes: string
  ) => Promise<void> | void;
  readonly scopeLabel?: string;
  readonly isGlobalScope?: boolean;
  readonly unrankedSort?: UnrankedTraySortMode;
  readonly onUnrankedSortChange?: (mode: UnrankedTraySortMode) => void;
  readonly mutating?: boolean;
  readonly className?: string;
}

const TILE_WIDTH_CLASS = "w-16 sm:w-20 2xl:w-24 ultra:w-28";
const TIER_ROW_MIN_HEIGHT_CLASS =
  "min-h-24 sm:min-h-[7.5rem] 2xl:min-h-36 ultra:min-h-[10.5rem]";

/**
 * Minimal Topsters-style S-to-D tier board with tight 2:3 poster tiles,
 * an Unranked tray (stacked below in standard mode, sticky side column on
 * ultrawide), drag-and-drop, and keyboard pickup/drop support.
 */
export function TierListBoard({
  games,
  positions,
  personalPlaytimeKnown,
  eligibleAppIds,
  onSaveRating,
  onRemoveRating,
  onMoveGame,
  onSelectGame,
  onSaveNotes,
  scopeLabel,
  isGlobalScope = false,
  unrankedSort: controlledUnrankedSort,
  onUnrankedSortChange,
  mutating = false,
  className = "",
}: TierListBoardProps): React.JSX.Element {
  const layoutMode = useLayoutMode();
  const isUltrawide = layoutMode === "ultrawide";
  const [internalUnrankedSort, setInternalUnrankedSort] =
    useState<UnrankedTraySortMode>("most_played");
  const unrankedSort = controlledUnrankedSort ?? internalUnrankedSort;
  const setUnrankedSort = onUnrankedSortChange ?? setInternalUnrankedSort;
  const showInternalSortToggle = !onUnrankedSortChange;
  const [notesAppid, setNotesAppid] = useState<number | null>(null);

  const {
    displayState,
    gameByAppId,
    dropTargetKey,
    keyboardGrab,
    liveAnnouncement,
    mutationError,
    clearMutationError,
    isTilePending,
    registerTileRef,
    handleTileDragStart,
    handleTileDragEnd,
    handleTileDragOver,
    handleTileDrop,
    handleTileKeyDown,
    handleTierRowDragOver,
    handleTierRowDragLeave,
    handleTierRowDrop,
    handleUnrankedDragOver,
    handleUnrankedDragLeave,
    handleUnrankedDrop,
  } = useTierBoardDnd({
    games,
    positions,
    eligibleAppIds,
    unrankedSort,
    mutating,
    onSaveRating,
    onRemoveRating,
    onMoveGame,
  });

  const notesGame =
    notesAppid !== null ? gameByAppId.get(notesAppid) ?? null : null;

  const renderTile = (
    game: SteamGameInsight,
    zone: BoardZone,
    indexInZone: number
  ): React.JSX.Element => {
    const isPending = isTilePending(game.appid);
    const isGrabbed = keyboardGrab?.appid === game.appid;
    const isTileDropTarget = dropTargetKey === `tile:${game.appid}`;
    const showHours = personalPlaytimeKnown
      ? Boolean(personalPlaytimeKnown[game.appid])
      : true;
    const hoursText = showHours ? formatHours(game.playtimeHours) : null;

    const stateRingClass = isTileDropTarget
      ? "ring-2 ring-info z-10"
      : isGrabbed
        ? "ring-2 ring-accent ring-offset-1 ring-offset-surface z-10"
        : "";

    const tileContainerClass = [
      `relative ${TILE_WIDTH_CLASS} shrink-0 group cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface`,
      isPending ? "opacity-60 pointer-events-none" : "",
      stateRingClass,
    ]
      .filter(Boolean)
      .join(" ");

    const zoneLabel = zone === "unranked" ? "Unranked" : `Tier ${zone}`;

    return (
      <Tooltip key={game.appid} label={game.name}>
        <div
          ref={(node) => registerTileRef(game.appid, node)}
          data-testid={`board-tile-${game.appid}`}
          data-grabbed={isGrabbed ? "true" : undefined}
          data-drop-target={isTileDropTarget ? "true" : undefined}
          role="button"
          tabIndex={0}
          aria-pressed={isGrabbed}
          aria-label={`${game.name}, ${zoneLabel}${
            isGrabbed
              ? ", picked up. Use arrow keys to move and Enter to drop"
              : ". Press Enter to pick up"
          }`}
          draggable={!isPending}
          onDragStart={(e) => handleTileDragStart(e, game.appid)}
          onDragEnd={handleTileDragEnd}
          onDragOver={(e) => handleTileDragOver(e, zone, game.appid)}
          onDrop={(e) => handleTileDrop(e, zone, game.appid)}
          onKeyDown={(e) => handleTileKeyDown(e, game, zone, indexInZone)}
          onClick={() => {
            if (keyboardGrab) {
              return;
            }
            if (onSelectGame) {
              onSelectGame(game);
            }
            if (onSaveNotes) {
              setNotesAppid(game.appid);
            }
          }}
          className={tileContainerClass}
        >
          <RankedGameTile
            name={game.name}
            appid={game.appid}
            className="rounded-none border-0"
          >
            {hoursText && (
              <div
                data-testid={`tile-hours-${game.appid}`}
                className="pointer-events-none absolute inset-x-0 bottom-0 px-1 py-0.5 bg-black/80 text-xs leading-tight font-medium text-white tabular-nums text-center truncate opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150 motion-reduce:transition-none"
              >
                {hoursText}
              </div>
            )}
          </RankedGameTile>
        </div>
      </Tooltip>
    );
  };

  const boardClassName = [
    "flex flex-col gap-4 w-full",
    isUltrawide ? "max-w-none" : "max-w-[1600px]",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div data-testid="tier-list-board" className={boardClassName}>
      <div
        className="sr-only"
        aria-live="polite"
        data-testid="board-live-region"
      >
        {liveAnnouncement}
      </div>

      {mutationError && (
        <div
          data-testid="tier-board-error"
          role="alert"
          className="px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <AlertCircle
              size={iconSizes.action}
              aria-hidden="true"
              className="shrink-0"
            />
            <span className="break-words">{mutationError}</span>
          </span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={clearMutationError}
            className="btn btn-sm btn-ghost shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        data-testid="tier-board-layout"
        data-layout-mode={layoutMode}
        className={
          isUltrawide
            ? "grid grid-cols-[minmax(0,1fr)_360px] items-start gap-4"
            : "flex flex-col gap-4"
        }
      >
        <div className="flex flex-col border border-border-subtle rounded-lg overflow-hidden bg-surface min-w-0">
          {TIERS.map((tier, tierIdx) => {
            const config = TIER_CONFIG[tier];
            const tilesInTier = displayState.buckets[tier];
            const isRowDropTarget = dropTargetKey === `row:${tier}`;

            return (
              <div
                key={tier}
                role="region"
                aria-label={`Tier ${tier}, ${tilesInTier.length} ${
                  tilesInTier.length === 1 ? "game" : "games"
                }`}
                data-testid={`tier-row-${tier}`}
                data-drop-target={isRowDropTarget ? "true" : undefined}
                onDragOver={(e) => handleTierRowDragOver(e, tier)}
                onDragLeave={() => handleTierRowDragLeave(tier)}
                onDrop={(e) => handleTierRowDrop(e, tier)}
                className={[
                  `flex items-stretch ${TIER_ROW_MIN_HEIGHT_CLASS} transition-colors duration-150 motion-reduce:transition-none`,
                  tierIdx > 0 ? "border-t border-border-subtle" : "",
                  isRowDropTarget ? "bg-info/10" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <div
                  data-testid={`tier-label-${tier}`}
                  data-tier={tier}
                  aria-label={`Tier ${tier}`}
                  className={[
                    `${TILE_WIDTH_CLASS} shrink-0 flex items-center justify-center border-r border-border-subtle select-none`,
                    config.badgeClass,
                  ].join(" ")}
                >
                  <span className="text-xl font-bold leading-none">{tier}</span>
                </div>

                <div className="flex-1 flex flex-wrap items-start content-start gap-0.5 min-w-0">
                  {tilesInTier.length === 0 ? (
                    <div
                      data-testid={`tier-empty-hint-${tier}`}
                      className={[
                        `w-full ${TIER_ROW_MIN_HEIGHT_CLASS} flex items-center justify-center border border-dashed rounded px-3 text-xs transition-colors duration-150 motion-reduce:transition-none`,
                        isRowDropTarget
                          ? "border-info/60 text-text-primary"
                          : "border-border-subtle text-text-muted",
                      ].join(" ")}
                    >
                      Drop games here
                    </div>
                  ) : (
                    tilesInTier.map((game, idx) => renderTile(game, tier, idx))
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <UnrankedTray
          games={displayState.unranked}
          isDropTarget={dropTargetKey === "zone:unranked"}
          unrankedSort={unrankedSort}
          showSortToggle={showInternalSortToggle}
          layoutMode={layoutMode}
          onUnrankedSortChange={setUnrankedSort}
          onDragOver={handleUnrankedDragOver}
          onDragLeave={handleUnrankedDragLeave}
          onDrop={handleUnrankedDrop}
          renderTile={renderTile}
        />
      </div>

      {onSaveNotes && (
        <GameNotesDrawer
          game={notesGame}
          scopeLabel={scopeLabel}
          isGlobalScope={isGlobalScope}
          personalPlaytimeKnown={
            notesGame ? (personalPlaytimeKnown?.[notesGame.appid] ?? true) : true
          }
          pending={mutating}
          onSave={onSaveNotes}
          onClose={() => setNotesAppid(null)}
        />
      )}
    </div>
  );
}
