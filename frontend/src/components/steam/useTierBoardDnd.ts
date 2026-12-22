import React, { useEffect, useMemo, useRef, useState } from "react";
import { type LayoutMode } from "../../hooks/useLayoutMode";
import { SteamGameInsight, TierLevel } from "../../utils/steamInsightsUtils";
import {
  MoveOperation,
  TIERS,
  UnrankedTraySortMode,
  applyOptimisticMove,
  compareGamesInTier,
  sortUnrankedGames,
} from "./steamTierBoardUtils";

const DEFAULT_TIER_SCORE: Record<TierLevel, number> = {
  S: 10,
  A: 8,
  B: 6,
  C: 4,
  D: 2,
};

export type BoardZone = TierLevel | "unranked";

const BOARD_ZONES: readonly BoardZone[] = [...TIERS, "unranked"];

export interface KeyboardGrabState {
  readonly appid: number;
  readonly originZone: BoardZone;
  readonly currentZone: BoardZone;
  readonly currentIndex: number;
}

export interface TierBoardDisplayState {
  readonly buckets: Record<TierLevel, SteamGameInsight[]>;
  readonly unranked: SteamGameInsight[];
}

export interface UseTierBoardDndParams {
  readonly games: readonly SteamGameInsight[];
  readonly positions?: Readonly<Record<number, number>>;
  readonly eligibleAppIds?: ReadonlySet<number>;
  readonly unrankedSort: UnrankedTraySortMode;
  readonly mutating: boolean;
  readonly layoutMode?: LayoutMode;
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
}

export interface UseTierBoardDndResult {
  readonly displayState: TierBoardDisplayState;
  readonly gameByAppId: ReadonlyMap<number, SteamGameInsight>;
  readonly dropTargetKey: string | null;
  readonly keyboardGrab: KeyboardGrabState | null;
  readonly liveAnnouncement: string;
  readonly mutationError: string;
  readonly clearMutationError: () => void;
  readonly isTilePending: (appid: number) => boolean;
  readonly registerTileRef: (appid: number, node: HTMLDivElement | null) => void;
  readonly handleTileDragStart: (
    e: React.DragEvent<HTMLDivElement>,
    appid: number
  ) => void;
  readonly handleTileDragEnd: () => void;
  readonly handleTileDragOver: (
    e: React.DragEvent<HTMLDivElement>,
    zone: BoardZone,
    appid: number
  ) => void;
  readonly handleTileDrop: (
    e: React.DragEvent<HTMLDivElement>,
    zone: BoardZone,
    appid: number
  ) => void;
  readonly handleTileKeyDown: (
    e: React.KeyboardEvent<HTMLDivElement>,
    game: SteamGameInsight,
    zone: BoardZone,
    indexInZone: number
  ) => void;
  readonly handleTierRowDragOver: (
    e: React.DragEvent<HTMLDivElement>,
    tier: TierLevel
  ) => void;
  readonly handleTierRowDragLeave: (tier: TierLevel) => void;
  readonly handleTierRowDrop: (
    e: React.DragEvent<HTMLDivElement>,
    tier: TierLevel
  ) => void;
  readonly handleUnrankedDragOver: (e: React.DragEvent<HTMLElement>) => void;
  readonly handleUnrankedDragLeave: () => void;
  readonly handleUnrankedDrop: (e: React.DragEvent<HTMLElement>) => void;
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
 * Manages drag-and-drop, keyboard pickup/drop, optimistic moves, and
 * in-flight mutation state for `TierListBoard`.
 */
export function useTierBoardDnd({
  games,
  positions,
  eligibleAppIds,
  unrankedSort,
  mutating,
  layoutMode,
  onSaveRating,
  onRemoveRating,
  onMoveGame,
}: UseTierBoardDndParams): UseTierBoardDndResult {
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
  const tileRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    setDropTargetKey(null);
  }, [layoutMode]);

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

  const displayState = useMemo((): TierBoardDisplayState => {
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
  }, [
    authoritativeBuckets,
    unrankedGames,
    optimisticMove,
    keyboardGrab,
    gameByAppId,
  ]);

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

  const isTilePending = (appid: number): boolean =>
    pendingAppIds.has(appid) || isMoving || mutating;

  const registerTileRef = (
    appid: number,
    node: HTMLDivElement | null
  ): void => {
    if (node) {
      tileRefs.current.set(appid, node);
    } else {
      tileRefs.current.delete(appid);
    }
  };

  const handleTileKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    game: SteamGameInsight,
    zone: BoardZone,
    indexInZone: number
  ): void => {
    if (isTilePending(game.appid)) {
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

  const handleTileDragStart = (
    e: React.DragEvent<HTMLDivElement>,
    appid: number
  ): void => {
    if (isTilePending(appid)) {
      e.preventDefault();
      return;
    }
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(appid));
    }
    setDraggedAppid(appid);
  };

  const handleTileDragEnd = (): void => {
    setDraggedAppid(null);
    setDropTargetKey(null);
  };

  const handleTileDragOver = (
    e: React.DragEvent<HTMLDivElement>,
    zone: BoardZone,
    appid: number
  ): void => {
    if (zone === "unranked" || isTilePending(appid)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
    setDropTargetKey(`tile:${appid}`);
  };

  const handleTileDrop = (
    e: React.DragEvent<HTMLDivElement>,
    zone: BoardZone,
    appid: number
  ): void => {
    if (zone === "unranked" || isTilePending(appid)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setDropTargetKey(null);
    const sourceAppid = extractDraggedAppId(e);
    setDraggedAppid(null);
    if (sourceAppid !== null) {
      executeDropToTier(sourceAppid, zone, appid);
    }
  };

  const beginZoneDragOver = (
    e: React.DragEvent<HTMLElement>,
    targetKey: string
  ): void => {
    if (isMoving || mutating) {
      return;
    }
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
    setDropTargetKey(targetKey);
  };

  const clearDropTargetIf = (targetKey: string): void => {
    if (dropTargetKey === targetKey) {
      setDropTargetKey(null);
    }
  };

  const consumeZoneDrop = (
    e: React.DragEvent<HTMLElement>,
    onValidSource: (sourceAppid: number) => void
  ): void => {
    if (isMoving || mutating) {
      return;
    }
    e.preventDefault();
    setDropTargetKey(null);
    const sourceAppid = extractDraggedAppId(e);
    setDraggedAppid(null);
    if (sourceAppid !== null) {
      onValidSource(sourceAppid);
    }
  };

  const handleTierRowDragOver = (
    e: React.DragEvent<HTMLDivElement>,
    tier: TierLevel
  ): void => beginZoneDragOver(e, `row:${tier}`);

  const handleTierRowDragLeave = (tier: TierLevel): void =>
    clearDropTargetIf(`row:${tier}`);

  const handleTierRowDrop = (
    e: React.DragEvent<HTMLDivElement>,
    tier: TierLevel
  ): void =>
    consumeZoneDrop(e, (sourceAppid) => executeDropToTier(sourceAppid, tier, 0));

  const handleUnrankedDragOver = (e: React.DragEvent<HTMLElement>): void =>
    beginZoneDragOver(e, "zone:unranked");

  const handleUnrankedDragLeave = (): void =>
    clearDropTargetIf("zone:unranked");

  const handleUnrankedDrop = (e: React.DragEvent<HTMLElement>): void =>
    consumeZoneDrop(e, executeDropToUnranked);

  return {
    displayState,
    gameByAppId,
    dropTargetKey,
    keyboardGrab,
    liveAnnouncement,
    mutationError,
    clearMutationError: () => setMutationError(""),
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
  };
}
