import React, { useEffect, useMemo, useRef, useState } from "react";
import { SteamGameInsight, TierLevel } from "../../utils/steamInsightsUtils";
import { RankedGameTile } from "./RankedGameTile";
import { GameNotesDrawer } from "./GameNotesDrawer";
import {
  MoveOperation,
  TIERS,
  TIER_CONFIG,
  UnrankedTraySortMode,
  applyOptimisticMove,
  compareGamesInTier,
  formatHours,
  sortUnrankedGames,
} from "./steamTierBoardUtils";

const DEFAULT_TIER_SCORE: Record<TierLevel, number> = {
  S: 10,
  A: 8,
  B: 6,
  C: 4,
  D: 2,
};

type BoardZone = TierLevel | "unranked";

const BOARD_ZONES: readonly BoardZone[] = [...TIERS, "unranked"];

interface KeyboardGrabState {
  readonly appid: number;
  readonly originZone: BoardZone;
  readonly currentZone: BoardZone;
  readonly currentIndex: number;
}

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

function computeBeforeAppIdForIndex(
  list: readonly SteamGameInsight[],
  appid: number,
  targetIndex: number
): number {
  const withoutMoved = list.filter((g) => g.appid !== appid);
  const clamped = Math.max(0, Math.min(targetIndex, withoutMoved.length));
  const anchor = withoutMoved[clamped];
  return anchor ? anchor.appid : 0;
}

/**
 * Minimal Topsters-style S-to-D tier board with tight 2:3 poster tiles,
 * an Unranked tray below, drag-and-drop, and keyboard pickup/drop support.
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
  const [draggedAppid, setDraggedAppid] = useState<number | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [optimisticMove, setOptimisticMove] = useState<MoveOperation | null>(
    null
  );
  const [pendingAppIds, setPendingAppIds] = useState<ReadonlySet<number>>(
    new Set()
  );
  const pendingRef = useRef<Set<number>>(new Set());
  const [isMoving, setIsMoving] = useState<boolean>(false);
  const moveInFlightRef = useRef<boolean>(false);
  const [mutationError, setMutationError] = useState<string>("");
  const [keyboardGrab, setKeyboardGrab] = useState<KeyboardGrabState | null>(
    null
  );
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>("");
  const [internalUnrankedSort, setInternalUnrankedSort] =
    useState<UnrankedTraySortMode>("most_played");
  const unrankedSort = controlledUnrankedSort ?? internalUnrankedSort;
  const setUnrankedSort = onUnrankedSortChange ?? setInternalUnrankedSort;
  const showInternalSortToggle = !onUnrankedSortChange;
  const [notesAppid, setNotesAppid] = useState<number | null>(null);
  const tileRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    if (!keyboardGrab) {
      return;
    }
    const el = tileRefs.current.get(keyboardGrab.appid);
    if (el && document.activeElement !== el) {
      el.focus();
    }
  }, [keyboardGrab]);

  const gameByAppId = useMemo(() => {
    const map = new Map<number, SteamGameInsight>();
    for (const game of games) {
      map.set(game.appid, game);
    }
    return map;
  }, [games]);

  const notesGame = notesAppid !== null ? gameByAppId.get(notesAppid) ?? null : null;

  const authoritativeBuckets = useMemo(() => {
    const buckets: Record<TierLevel, SteamGameInsight[]> = {
      S: [],
      A: [],
      B: [],
      C: [],
      D: [],
    };

    for (const game of games) {
      if (game.personalTier && buckets[game.personalTier]) {
        buckets[game.personalTier].push(game);
      }
    }

    for (const tier of TIERS) {
      buckets[tier].sort((a, b) => compareGamesInTier(a, b, positions));
    }

    return buckets;
  }, [games, positions]);

  const isAnnual = Boolean(eligibleAppIds);

  const unrankedGames = useMemo(() => {
    const filtered = games.filter((game) => {
      if (game.personalTier || game.isUtility) {
        return false;
      }
      if (eligibleAppIds && !eligibleAppIds.has(game.appid)) {
        return false;
      }
      return true;
    });
    return sortUnrankedGames(filtered, unrankedSort, isAnnual);
  }, [games, eligibleAppIds, unrankedSort, isAnnual]);

  const displayState = useMemo(() => {
    const baseBuckets: Record<TierLevel, SteamGameInsight[]> = optimisticMove
      ? applyOptimisticMove(authoritativeBuckets, optimisticMove)
      : {
          S: [...authoritativeBuckets.S],
          A: [...authoritativeBuckets.A],
          B: [...authoritativeBuckets.B],
          C: [...authoritativeBuckets.C],
          D: [...authoritativeBuckets.D],
        };

    const baseUnranked = [...unrankedGames];

    if (!keyboardGrab) {
      return { buckets: baseBuckets, unranked: baseUnranked };
    }

    const grabbedGame = gameByAppId.get(keyboardGrab.appid);
    if (!grabbedGame) {
      return { buckets: baseBuckets, unranked: baseUnranked };
    }

    for (const tier of TIERS) {
      const idx = baseBuckets[tier].findIndex(
        (g) => g.appid === keyboardGrab.appid
      );
      if (idx !== -1) {
        baseBuckets[tier].splice(idx, 1);
      }
    }
    const unrankedIdx = baseUnranked.findIndex(
      (g) => g.appid === keyboardGrab.appid
    );
    if (unrankedIdx !== -1) {
      baseUnranked.splice(unrankedIdx, 1);
    }

    if (keyboardGrab.currentZone === "unranked") {
      const clamped = Math.max(
        0,
        Math.min(keyboardGrab.currentIndex, baseUnranked.length)
      );
      baseUnranked.splice(clamped, 0, grabbedGame);
    } else {
      const targetList = baseBuckets[keyboardGrab.currentZone];
      const clamped = Math.max(
        0,
        Math.min(keyboardGrab.currentIndex, targetList.length)
      );
      targetList.splice(clamped, 0, grabbedGame);
    }

    return { buckets: baseBuckets, unranked: baseUnranked };
  }, [authoritativeBuckets, unrankedGames, optimisticMove, keyboardGrab, gameByAppId]);

  const runAppMutation = async (
    appid: number,
    fn: () => Promise<void> | void
  ): Promise<void> => {
    if (pendingRef.current.has(appid)) {
      return;
    }
    pendingRef.current.add(appid);
    setPendingAppIds(new Set(pendingRef.current));
    setMutationError("");
    try {
      await fn();
    } catch (err: unknown) {
      setMutationError(err instanceof Error ? err.message : String(err));
    } finally {
      pendingRef.current.delete(appid);
      setPendingAppIds(new Set(pendingRef.current));
    }
  };

  const executeMove = async (
    appid: number,
    tier: TierLevel,
    beforeAppid: number
  ): Promise<void> => {
    if (moveInFlightRef.current) {
      return;
    }
    const game = gameByAppId.get(appid);
    if (!game || !game.personalTier) {
      return;
    }
    if (beforeAppid !== 0) {
      if (beforeAppid === appid) {
        return;
      }
      const anchorExists = authoritativeBuckets[tier].some(
        (g) => g.appid === beforeAppid
      );
      if (!anchorExists) {
        return;
      }
    }

    moveInFlightRef.current = true;
    setIsMoving(true);
    setMutationError("");
    setOptimisticMove({ appid, tier, beforeAppid });

    try {
      await onMoveGame(appid, tier, beforeAppid);
    } catch (err: unknown) {
      setMutationError(err instanceof Error ? err.message : String(err));
    } finally {
      setOptimisticMove(null);
      moveInFlightRef.current = false;
      setIsMoving(false);
    }
  };

  const executeRankFromTray = async (
    appid: number,
    tier: TierLevel,
    beforeAppid: number
  ): Promise<void> => {
    await runAppMutation(appid, async () => {
      await onSaveRating(appid, tier, DEFAULT_TIER_SCORE[tier], "");
      if (beforeAppid > 0) {
        await onMoveGame(appid, tier, beforeAppid);
      }
    });
  };

  const executeDropToTier = (
    sourceAppid: number,
    tier: TierLevel,
    targetAppid: number
  ): void => {
    const sourceGame = gameByAppId.get(sourceAppid);
    if (!sourceGame) {
      return;
    }
    if (sourceGame.personalTier) {
      if (sourceAppid !== targetAppid) {
        void executeMove(sourceAppid, tier, targetAppid);
      }
      return;
    }
    void executeRankFromTray(sourceAppid, tier, targetAppid);
  };

  const executeDropToUnranked = (sourceAppid: number): void => {
    const sourceGame = gameByAppId.get(sourceAppid);
    if (!sourceGame || !sourceGame.personalTier) {
      return;
    }
    void runAppMutation(sourceAppid, () => onRemoveRating(sourceAppid));
  };

  const extractDraggedAppId = (
    e: React.DragEvent<HTMLElement>
  ): number | null => {
    const raw = e.dataTransfer?.getData("text/plain")?.trim() ?? "";
    const parsed = raw ? Number(raw) : draggedAppid ?? NaN;
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return null;
    }
    if (!gameByAppId.has(parsed)) {
      return null;
    }
    return parsed;
  };

  const commitKeyboardDrop = (
    game: SteamGameInsight,
    grab: KeyboardGrabState
  ): void => {
    const finalZone = grab.currentZone;
    const targetList =
      finalZone === "unranked"
        ? displayState.unranked
        : displayState.buckets[finalZone];

    setKeyboardGrab(null);

    if (finalZone === "unranked") {
      if (grab.originZone !== "unranked") {
        setLiveAnnouncement(`Moved ${game.name} to Unranked.`);
        executeDropToUnranked(game.appid);
      } else {
        setLiveAnnouncement(`Dropped ${game.name} in Unranked.`);
      }
      return;
    }

    const beforeAppid = computeBeforeAppIdForIndex(
      targetList,
      game.appid,
      grab.currentIndex
    );
    setLiveAnnouncement(`Dropped ${game.name} in Tier ${finalZone}.`);
    if (grab.originZone === "unranked") {
      void executeRankFromTray(game.appid, finalZone, beforeAppid);
    } else {
      void executeMove(game.appid, finalZone, beforeAppid);
    }
  };

  const handleTileKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    game: SteamGameInsight,
    zone: BoardZone,
    indexInZone: number
  ): void => {
    const isBusy = mutating || isMoving || pendingAppIds.has(game.appid);
    if (isBusy) {
      return;
    }

    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!keyboardGrab) {
        setKeyboardGrab({
          appid: game.appid,
          originZone: zone,
          currentZone: zone,
          currentIndex: indexInZone,
        });
        const zoneLabel = zone === "unranked" ? "Unranked" : `Tier ${zone}`;
        setLiveAnnouncement(
          `Picked up ${game.name} in ${zoneLabel}. Use arrow keys to move, Enter to drop, Escape to cancel.`
        );
        return;
      }

      if (keyboardGrab.appid === game.appid) {
        commitKeyboardDrop(game, keyboardGrab);
      }
      return;
    }

    if (!keyboardGrab || keyboardGrab.appid !== game.appid) {
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      setKeyboardGrab(null);
      setLiveAnnouncement(`Cancelled moving ${game.name}.`);
      return;
    }

    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const currentPos = BOARD_ZONES.indexOf(keyboardGrab.currentZone);
      const nextPos =
        e.key === "ArrowUp"
          ? Math.max(0, currentPos - 1)
          : Math.min(BOARD_ZONES.length - 1, currentPos + 1);
      if (nextPos === currentPos) {
        return;
      }
      const nextZone = BOARD_ZONES[nextPos];
      const nextList =
        nextZone === "unranked"
          ? displayState.unranked
          : displayState.buckets[nextZone];
      setKeyboardGrab({
        ...keyboardGrab,
        currentZone: nextZone,
        currentIndex: nextList.length,
      });
      const label = nextZone === "unranked" ? "Unranked" : `Tier ${nextZone}`;
      setLiveAnnouncement(`${game.name} moved to ${label}.`);
      return;
    }

    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const currentList =
        keyboardGrab.currentZone === "unranked"
          ? displayState.unranked
          : displayState.buckets[keyboardGrab.currentZone];
      const maxIdx = Math.max(0, currentList.length - 1);
      const nextIndex =
        e.key === "ArrowLeft"
          ? Math.max(0, keyboardGrab.currentIndex - 1)
          : Math.min(maxIdx, keyboardGrab.currentIndex + 1);
      if (nextIndex === keyboardGrab.currentIndex) {
        return;
      }
      setKeyboardGrab({
        ...keyboardGrab,
        currentIndex: nextIndex,
      });
      setLiveAnnouncement(
        `${game.name} at position ${nextIndex + 1} of ${currentList.length}.`
      );
    }
  };

  const renderTile = (
    game: SteamGameInsight,
    zone: BoardZone,
    indexInZone: number
  ): React.JSX.Element => {
    const isPending = pendingAppIds.has(game.appid) || isMoving || mutating;
    const isGrabbed = keyboardGrab?.appid === game.appid;
    const tileDropKey = `tile:${game.appid}`;
    const isTileDropTarget = dropTargetKey === tileDropKey;
    const showHours = personalPlaytimeKnown
      ? Boolean(personalPlaytimeKnown[game.appid])
      : true;
    const hoursText = showHours ? formatHours(game.playtimeHours) : null;

    const tileContainerClass = [
      "relative w-16 sm:w-20 shrink-0 group cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
      isPending ? "opacity-60 pointer-events-none" : "",
      isGrabbed ? "ring-2 ring-accent z-10" : "",
      isTileDropTarget ? "ring-2 ring-accent" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const zoneLabel = zone === "unranked" ? "Unranked" : `Tier ${zone}`;

    return (
      <div
        key={game.appid}
        ref={(node) => {
          if (node) {
            tileRefs.current.set(game.appid, node);
          } else {
            tileRefs.current.delete(game.appid);
          }
        }}
        data-testid={`board-tile-${game.appid}`}
        role="button"
        tabIndex={0}
        aria-pressed={isGrabbed}
        aria-label={`${game.name}, ${zoneLabel}${
          isGrabbed
            ? ", picked up. Use arrow keys to move and Enter to drop"
            : ". Press Enter to pick up"
        }`}
        draggable={!isPending}
        onDragStart={(e) => {
          if (isPending) {
            e.preventDefault();
            return;
          }
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", String(game.appid));
          }
          setDraggedAppid(game.appid);
        }}
        onDragEnd={() => {
          setDraggedAppid(null);
          setDropTargetKey(null);
        }}
        onDragOver={(e) => {
          if (zone === "unranked" || isPending) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer) {
            e.dataTransfer.dropEffect = "move";
          }
          setDropTargetKey(tileDropKey);
        }}
        onDrop={(e) => {
          if (zone === "unranked" || isPending) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          setDropTargetKey(null);
          const sourceAppid = extractDraggedAppId(e);
          setDraggedAppid(null);
          if (sourceAppid !== null) {
            executeDropToTier(sourceAppid, zone, game.appid);
          }
        }}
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
        title={game.name}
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
              className="pointer-events-none absolute inset-x-0 bottom-0 px-1 py-0.5 bg-black/75 text-[10px] font-medium text-white tabular-nums text-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"
            >
              {hoursText}
            </div>
          )}
        </RankedGameTile>
      </div>
    );
  };

  const boardClassName = ["flex flex-col gap-4", className]
    .filter(Boolean)
    .join(" ");

  const isUnrankedDropTarget = dropTargetKey === "zone:unranked";

  return (
    <div data-testid="tier-list-board" className={boardClassName}>
      <div className="sr-only" aria-live="polite" data-testid="board-live-region">
        {liveAnnouncement}
      </div>

      {mutationError && (
        <div
          data-testid="tier-board-error"
          role="alert"
          className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400 flex items-center justify-between gap-2"
        >
          <span>{mutationError}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setMutationError("")}
            className="text-foreground-muted hover:text-foreground px-1"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-col border border-border-subtle rounded-lg overflow-hidden bg-surface">
        {TIERS.map((tier, tierIdx) => {
          const config = TIER_CONFIG[tier];
          const tilesInTier = displayState.buckets[tier];
          const rowDropKey = `row:${tier}`;
          const isRowDropTarget = dropTargetKey === rowDropKey;

          return (
            <div
              key={tier}
              data-testid={`tier-row-${tier}`}
              onDragOver={(e) => {
                if (isMoving || mutating) {
                  return;
                }
                e.preventDefault();
                if (e.dataTransfer) {
                  e.dataTransfer.dropEffect = "move";
                }
                setDropTargetKey(rowDropKey);
              }}
              onDragLeave={() => {
                if (dropTargetKey === rowDropKey) {
                  setDropTargetKey(null);
                }
              }}
              onDrop={(e) => {
                if (isMoving || mutating) {
                  return;
                }
                e.preventDefault();
                setDropTargetKey(null);
                const sourceAppid = extractDraggedAppId(e);
                setDraggedAppid(null);
                if (sourceAppid !== null) {
                  executeDropToTier(sourceAppid, tier, 0);
                }
              }}
              className={[
                "flex items-stretch min-h-24 sm:min-h-28 transition-colors",
                tierIdx > 0 ? "border-t border-border-subtle" : "",
                isRowDropTarget ? "bg-accent/10" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <div
                data-testid={`tier-label-${tier}`}
                className={[
                  "w-16 sm:w-20 shrink-0 flex items-center justify-center border-r border-border-subtle select-none",
                  config.badgeClass,
                ].join(" ")}
              >
                <span className="text-xl font-bold leading-none">{tier}</span>
              </div>

              <div className="flex-1 flex flex-wrap items-start content-start gap-0.5 p-0.5">
                {tilesInTier.length === 0 ? (
                  <div
                    data-testid={`tier-empty-hint-${tier}`}
                    className="w-full min-h-24 sm:min-h-28 flex items-center justify-center border border-dashed border-border-subtle rounded text-xs text-foreground-muted"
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

      <section
        aria-label="Unranked tray"
        data-testid="unranked-tray"
        onDragOver={(e) => {
          if (isMoving || mutating) {
            return;
          }
          e.preventDefault();
          if (e.dataTransfer) {
            e.dataTransfer.dropEffect = "move";
          }
          setDropTargetKey("zone:unranked");
        }}
        onDragLeave={() => {
          if (dropTargetKey === "zone:unranked") {
            setDropTargetKey(null);
          }
        }}
        onDrop={(e) => {
          if (isMoving || mutating) {
            return;
          }
          e.preventDefault();
          setDropTargetKey(null);
          const sourceAppid = extractDraggedAppId(e);
          setDraggedAppid(null);
          if (sourceAppid !== null) {
            executeDropToUnranked(sourceAppid);
          }
        }}
        className={[
          "rounded-lg border border-border-subtle bg-surface p-3 flex flex-col gap-2 transition-colors",
          isUnrankedDropTarget ? "border-accent bg-accent/10" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-foreground-muted tabular-nums">
            Unranked ({displayState.unranked.length})
          </h3>
          {showInternalSortToggle && (
            <div
              className="flex items-center gap-1 p-0.5 rounded-lg bg-base border border-border-subtle"
              role="group"
              aria-label="Sort unranked games"
            >
              <button
                type="button"
                data-testid="unranked-sort-most_played"
                aria-pressed={unrankedSort === "most_played"}
                onClick={() => setUnrankedSort("most_played")}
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
                onClick={() => setUnrankedSort("recently_played")}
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

        {displayState.unranked.length === 0 ? (
          <div
            data-testid="unranked-empty"
            className="py-6 text-center text-xs text-foreground-muted border border-dashed border-border-subtle rounded"
          >
            All games are ranked
          </div>
        ) : (
          <div
            data-testid="unranked-grid"
            className="flex flex-wrap gap-0.5"
          >
            {displayState.unranked.map((game, idx) =>
              renderTile(game, "unranked", idx)
            )}
          </div>
        )}
      </section>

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
