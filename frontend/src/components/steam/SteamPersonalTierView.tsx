import React, { useState, useMemo, useRef } from "react";
import {
  SteamGameInsight,
  TierLevel,
  computePersonalRankingSummary,
  scoreToDefaultTier,
} from "../../utils/steamInsightsUtils";
import { SteamTierCard } from "./SteamTierCard";
import { SteamTierInlineEditor } from "./SteamTierInlineEditor";
import {
  MoveOperation,
  SCORE_OPTIONS,
  TIERS,
  TIER_CONFIG,
  applyOptimisticMove,
  compareGamesInTier,
  computeMoveTargets,
  formatHours,
} from "./steamTierBoardUtils";

export interface SteamPersonalTierViewProps {
  readonly allGames: readonly SteamGameInsight[];
  readonly onSaveRating: (
    appid: number,
    tier: TierLevel,
    score: number,
    notes: string
  ) => Promise<void> | void;
  readonly onRemoveRating: (appid: number) => Promise<void> | void;
  readonly positions?: Readonly<Record<number, number>>;
  readonly onMoveGame?: (
    appid: number,
    tier: TierLevel,
    beforeAppid: number
  ) => Promise<void>;
  readonly personalPlaytimeKnown?: Readonly<Record<number, boolean>>;
  readonly eligibleAppIds?: ReadonlySet<number>;
}

export type UnratedFilterTab = "top_played" | "unrated_20h" | "perfect" | "all";

const UNRATED_TABS: readonly { readonly id: UnratedFilterTab; readonly label: string }[] = [
  { id: "top_played", label: "Top Played" },
  { id: "unrated_20h", label: "20h+ Unrated" },
  { id: "perfect", label: "100% Achievements" },
  { id: "all", label: "All Unrated" },
];

interface UnratedGameRowProps {
  readonly game: SteamGameInsight;
  readonly pending?: boolean;
  readonly personalPlaytimeKnown?: boolean;
  readonly onSaveRating: (
    appid: number,
    tier: TierLevel,
    score: number,
    notes: string
  ) => Promise<void> | void;
}

function UnratedGameRow({
  game,
  pending = false,
  personalPlaytimeKnown = true,
  onSaveRating,
}: UnratedGameRowProps): React.JSX.Element {
  const [score, setScore] = useState<number>(8);
  const recommendedTier = scoreToDefaultTier(score);

  const handleQuickRate = (tier: TierLevel): void => {
    onSaveRating(game.appid, tier, score, "");
  };

  const handleAutoRate = (): void => {
    onSaveRating(game.appid, recommendedTier, score, "");
  };

  return (
    <div
      data-testid={`unrated-row-${game.appid}`}
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-surface border border-border-subtle hover:border-border transition-colors"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-16 h-8 rounded overflow-hidden bg-black/40 shrink-0 border border-border-subtle">
          {game.headerUrl ? (
            <img
              src={game.headerUrl}
              alt={game.name}
              className="w-full h-full object-cover"
              loading="lazy"
            />
          ) : (
            <div className="w-full h-full bg-elevated" />
          )}
        </div>

        <div className="min-w-0">
          <h5
            className="text-xs font-bold text-foreground truncate"
            title={game.name}
          >
            {game.name}
          </h5>
          <div className="flex items-center gap-2 text-[11px] text-foreground-muted tabular-nums">
            <span>
              {personalPlaytimeKnown
                ? `${formatHours(game.playtimeHours)} played`
                : "Unknown hours"}
            </span>
            {game.achievementsPct > 0 && (
              <>
                <span>·</span>
                <span>{Math.round(game.achievementsPct)}% achievements</span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 self-end sm:self-auto shrink-0">
        <div className="flex items-center gap-1">
          <label
            htmlFor={`score-select-${game.appid}`}
            className="text-[11px] text-foreground-muted hidden md:inline"
          >
            Score:
          </label>
          <select
            id={`score-select-${game.appid}`}
            data-testid={`unrated-score-${game.appid}`}
            value={score}
            onChange={(e) => setScore(Number(e.target.value))}
            aria-label={`Score for ${game.name}`}
            className="px-2 py-1 rounded bg-elevated border border-border-subtle text-xs font-semibold text-foreground focus:outline-hidden focus:border-accent"
          >
            {SCORE_OPTIONS.map((val) => (
              <option key={val} value={val}>
                {val}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          disabled={pending}
          data-testid={`rate-auto-btn-${game.appid}`}
          onClick={handleAutoRate}
          title={`Auto-assign Tier ${recommendedTier} based on ${score}/10`}
          className="px-2 py-1 text-xs font-semibold rounded bg-accent/15 text-accent border border-accent/40 hover:bg-accent/25 transition-colors disabled:opacity-50 disabled:pointer-events-none"
        >
          Auto {recommendedTier} ({score}/10)
        </button>

        <div className="flex items-center gap-1">
          {TIERS.map((tier) => {
            const config = TIER_CONFIG[tier];
            const isRecommended = tier === recommendedTier;
            return (
              <button
                key={tier}
                type="button"
                disabled={pending}
                data-testid={`rate-btn-${game.appid}-${tier}`}
                onClick={() => handleQuickRate(tier)}
                title={`Rate ${tier} (${score}/10)${isRecommended ? " · Recommended" : ""}`}
                className={`w-7 h-7 rounded text-xs font-bold border transition-colors ${config.badgeClass} ${
                  isRecommended ? "ring-2 ring-accent/40 ring-offset-1 ring-offset-surface" : ""
                } hover:opacity-85 disabled:opacity-50 disabled:pointer-events-none`}
              >
                {tier}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface RankingKpiStripProps {
  readonly summary: ReturnType<typeof computePersonalRankingSummary>;
}

function RankingKpiStrip({ summary }: RankingKpiStripProps): React.JSX.Element {
  return (
    <div
      data-testid="ranking-kpi-strip"
      className="flex flex-wrap items-center gap-2 pb-1"
    >
      <div className="px-3 py-1.5 rounded-lg bg-surface border border-border-subtle flex items-center gap-2">
        <span className="text-[11px] text-foreground-muted font-medium">Rated:</span>
        <span
          data-testid="kpi-rated-count"
          className="text-xs font-bold text-foreground tabular-nums"
        >
          {summary.ratedCount}
        </span>
      </div>

      <div className="px-3 py-1.5 rounded-lg bg-surface border border-border-subtle flex items-center gap-2">
        <span className="text-[11px] text-foreground-muted font-medium">Average Score:</span>
        <span
          data-testid="kpi-avg-score"
          className="text-xs font-bold text-amber-400 tabular-nums"
        >
          {summary.ratedCount > 0 ? `${summary.averageScore.toFixed(1)}/10` : "—"}
        </span>
      </div>

      <div className="px-3 py-1.5 rounded-lg bg-surface border border-border-subtle flex items-center gap-2">
        <span className="text-[11px] text-foreground-muted font-medium">Top Studio:</span>
        <span
          data-testid="kpi-top-studio"
          className="text-xs font-semibold text-foreground truncate max-w-[200px]"
          title={summary.topStudio ? `${summary.topStudio.name} (${summary.topStudio.avgScore.toFixed(1)}/10)` : undefined}
        >
          {summary.topStudio ? `${summary.topStudio.name} (${summary.topStudio.avgScore.toFixed(1)}/10)` : "—"}
        </span>
      </div>

      <div className="px-3 py-1.5 rounded-lg bg-surface border border-border-subtle flex items-center gap-2">
        <span className="text-[11px] text-foreground-muted font-medium">Top Masterpiece:</span>
        <span
          data-testid="kpi-top-masterpiece"
          className="text-xs font-semibold text-accent truncate max-w-[220px]"
          title={summary.topMasterpiece ? `${summary.topMasterpiece.name} (${formatHours(summary.topMasterpiece.playtimeHours)})` : undefined}
        >
          {summary.topMasterpiece ? `${summary.topMasterpiece.name} (${formatHours(summary.topMasterpiece.playtimeHours)})` : "—"}
        </span>
      </div>
    </div>
  );
}

export function SteamPersonalTierView({
  allGames,
  onSaveRating,
  onRemoveRating,
  positions,
  onMoveGame,
  personalPlaytimeKnown,
  eligibleAppIds,
}: SteamPersonalTierViewProps): React.JSX.Element {
  const [selectedGameId, setSelectedGameId] = useState<number | null>(null);
  const [boardSearchQuery, setBoardSearchQuery] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [unratedTab, setUnratedTab] = useState<UnratedFilterTab>("top_played");
  const [unratedLimit, setUnratedLimit] = useState<number>(15);
  const [pendingAppIds, setPendingAppIds] = useState<Set<number>>(new Set());
  const pendingAppIdsRef = useRef<Set<number>>(new Set());
  const [mutationError, setMutationError] = useState<string>("");
  const [isMoving, setIsMoving] = useState<boolean>(false);
  const moveInFlightRef = useRef<boolean>(false);
  const [optimisticMove, setOptimisticMove] = useState<MoveOperation | null>(
    null
  );
  const [failedMove, setFailedMove] = useState<MoveOperation | null>(null);
  const [draggedAppid, setDraggedAppid] = useState<number | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const isPlaytimeKnown = (appid: number): boolean =>
    personalPlaytimeKnown ? Boolean(personalPlaytimeKnown[appid]) : true;

  const rankingSummary = useMemo(() => {
    return computePersonalRankingSummary(allGames);
  }, [allGames]);

  // Group rated games by Tier using persisted positions when present, then deterministic fallback
  const authoritativeBuckets = useMemo(() => {
    const buckets: Record<TierLevel, SteamGameInsight[]> = {
      S: [],
      A: [],
      B: [],
      C: [],
      D: [],
    };

    for (const game of allGames) {
      if (game.personalTier && buckets[game.personalTier]) {
        buckets[game.personalTier].push(game);
      }
    }

    for (const tier of TIERS) {
      buckets[tier].sort((a, b) => compareGamesInTier(a, b, positions));
    }

    return buckets;
  }, [allGames, positions]);

  const displayBuckets = useMemo(() => {
    if (!optimisticMove) {
      return authoritativeBuckets;
    }
    return applyOptimisticMove(authoritativeBuckets, optimisticMove);
  }, [authoritativeBuckets, optimisticMove]);

  const ratedGameByAppId = useMemo(() => {
    const map = new Map<number, SteamGameInsight>();
    for (const game of allGames) {
      if (game.personalTier) {
        map.set(game.appid, game);
      }
    }
    return map;
  }, [allGames]);

  const selectedGame = useMemo(() => {
    if (selectedGameId === null) return null;
    return allGames.find((g) => g.appid === selectedGameId) ?? null;
  }, [allGames, selectedGameId]);

  const filteredUnratedGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = allGames.filter((g) => {
      if (g.personalTier || g.isUtility) {
        return false;
      }
      if (eligibleAppIds) {
        if (!eligibleAppIds.has(g.appid)) {
          return false;
        }
      } else if (g.playtimeForever <= 0) {
        return false;
      }
      if (unratedTab === "unrated_20h" && g.playtimeForever < 1200) {
        return false;
      }
      if (unratedTab === "perfect" && Math.round(g.achievementsPct) < 100) {
        return false;
      }
      if (q && !g.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    filtered.sort((a, b) => b.playtimeForever - a.playtimeForever);

    if (unratedTab === "top_played" && !q) {
      return filtered.slice(0, 10);
    }

    return filtered;
  }, [allGames, eligibleAppIds, unratedTab, searchQuery]);

  const visibleUnratedGames = useMemo(() => {
    if (unratedTab === "all" && !searchQuery.trim()) {
      return filteredUnratedGames.slice(0, unratedLimit);
    }
    return filteredUnratedGames;
  }, [filteredUnratedGames, unratedTab, unratedLimit, searchQuery]);

  const hasMoreUnrated =
    unratedTab === "all" &&
    !searchQuery.trim() &&
    filteredUnratedGames.length > unratedLimit;

  const runAppMutation = async (
    appid: number,
    fn: () => Promise<void> | void,
    onSuccess?: () => void
  ): Promise<void> => {
    if (pendingAppIdsRef.current.has(appid)) return;
    pendingAppIdsRef.current.add(appid);
    setPendingAppIds((prev) => new Set(prev).add(appid));
    setMutationError("");
    try {
      await fn();
      onSuccess?.();
    } catch (err: unknown) {
      setMutationError(err instanceof Error ? err.message : String(err));
    } finally {
      pendingAppIdsRef.current.delete(appid);
      setPendingAppIds((prev) => {
        const next = new Set(prev);
        next.delete(appid);
        return next;
      });
    }
  };

  const handleSave = async (
    appid: number,
    tier: TierLevel,
    score: number,
    notes: string
  ): Promise<void> => {
    await runAppMutation(
      appid,
      () => onSaveRating(appid, tier, score, notes),
      () => setSelectedGameId((prev) => (prev === appid ? null : prev))
    );
  };

  const handleRemove = async (appid: number): Promise<void> => {
    await runAppMutation(
      appid,
      () => onRemoveRating(appid),
      () => setSelectedGameId((prev) => (prev === appid ? null : prev))
    );
  };

  const handleQuickScoreChange = async (
    game: SteamGameInsight,
    newScore: number
  ): Promise<void> => {
    const tier = game.personalTier ?? scoreToDefaultTier(newScore);
    await runAppMutation(game.appid, () =>
      onSaveRating(game.appid, tier, newScore, game.personalNotes ?? "")
    );
  };

  const handleQuickRemove = async (appid: number): Promise<void> => {
    await runAppMutation(
      appid,
      () => onRemoveRating(appid),
      () => setSelectedGameId((prev) => (prev === appid ? null : prev))
    );
  };

  const handleUnratedSave = async (
    appid: number,
    tier: TierLevel,
    score: number,
    notes: string
  ): Promise<void> => {
    await runAppMutation(appid, () => onSaveRating(appid, tier, score, notes));
  };

  const handleMoveGame = async (
    appid: number,
    tier: TierLevel,
    beforeAppid: number
  ): Promise<void> => {
    if (!onMoveGame || moveInFlightRef.current) {
      return;
    }
    if (!ratedGameByAppId.has(appid)) {
      return;
    }
    if (beforeAppid !== 0) {
      if (beforeAppid === appid) {
        return;
      }
      const anchorInDest = authoritativeBuckets[tier].some(
        (g) => g.appid === beforeAppid
      );
      if (!anchorInDest) {
        return;
      }
    }

    moveInFlightRef.current = true;
    setIsMoving(true);
    setMutationError("");
    setFailedMove(null);
    setOptimisticMove({ appid, tier, beforeAppid });

    try {
      await onMoveGame(appid, tier, beforeAppid);
    } catch (err: unknown) {
      setMutationError(err instanceof Error ? err.message : String(err));
      setFailedMove({ appid, tier, beforeAppid });
    } finally {
      setOptimisticMove(null);
      moveInFlightRef.current = false;
      setIsMoving(false);
    }
  };

  const extractDraggedAppId = (
    e: React.DragEvent<HTMLElement>
  ): number | null => {
    const raw = e.dataTransfer?.getData("text/plain")?.trim() ?? "";
    const parsed = raw ? Number(raw) : draggedAppid ?? NaN;
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return null;
    }
    if (!ratedGameByAppId.has(parsed)) {
      return null;
    }
    return parsed;
  };

  const normalizedBoardSearch = boardSearchQuery.trim().toLowerCase();

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-elevated/30 border border-border-subtle rounded-xl p-5 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-subtle pb-3">
          <div>
            <h3 className="text-base font-bold text-foreground">
              Personal Tier Board
            </h3>
            <p className="text-xs text-foreground-muted">
              Curate and order your games across S, A, B, C, and D tiers. Tier placement and 1–10 scores are independent.
            </p>
          </div>

          <div className="w-full sm:w-64">
            <input
              type="text"
              data-testid="tier-board-search"
              value={boardSearchQuery}
              onChange={(e) => setBoardSearchQuery(e.target.value)}
              placeholder="Search rated games..."
              aria-label="Search rated games"
              className="w-full px-3 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-foreground placeholder:text-foreground-muted focus:outline-hidden focus:border-accent"
            />
          </div>
        </div>

        <RankingKpiStrip summary={rankingSummary} />

        {mutationError && (
          <div
            data-testid="tier-mutation-error"
            role="alert"
            className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-400 flex items-center justify-between gap-2"
          >
            <span>{mutationError}</span>
            <div className="flex items-center gap-2 shrink-0">
              {failedMove && onMoveGame && (
                <button
                  type="button"
                  data-testid="tier-move-retry"
                  disabled={isMoving}
                  onClick={() => {
                    void handleMoveGame(
                      failedMove.appid,
                      failedMove.tier,
                      failedMove.beforeAppid
                    );
                  }}
                  className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/30 text-rose-200 font-semibold hover:bg-rose-500/30 disabled:opacity-50"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => {
                  setMutationError("");
                  setFailedMove(null);
                }}
                className="text-foreground-muted hover:text-foreground"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2.5">
          {TIERS.map((tier) => {
            const config = TIER_CONFIG[tier];
            const fullGamesInTier = displayBuckets[tier];
            const visibleGamesInTier = normalizedBoardSearch
              ? fullGamesInTier.filter((g) =>
                  g.name.toLowerCase().includes(normalizedBoardSearch)
                )
              : fullGamesInTier;
            const rowDropKey = `row:${tier}`;
            const isRowDropTarget = dropTargetKey === rowDropKey;

            return (
              <div
                key={tier}
                data-testid={`tier-row-${tier}`}
                onDragOver={(e) => {
                  if (!onMoveGame || isMoving) return;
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
                  if (!onMoveGame || isMoving) return;
                  e.preventDefault();
                  setDropTargetKey(null);
                  const sourceAppid = extractDraggedAppId(e);
                  setDraggedAppid(null);
                  if (sourceAppid !== null) {
                    void handleMoveGame(sourceAppid, tier, 0);
                  }
                }}
                className={`flex flex-col sm:flex-row items-stretch sm:items-center gap-3 p-3 rounded-lg bg-surface/50 border transition-colors ${
                  isRowDropTarget ? "border-accent bg-accent/5" : "border-border-subtle"
                }`}
              >
                <div
                  className={`w-14 shrink-0 rounded-lg border flex flex-col items-center justify-center p-2 self-start sm:self-auto ${config.badgeClass}`}
                >
                  <span className="text-xl font-black leading-none">
                    {tier}
                  </span>
                  <span className="text-[10px] font-semibold opacity-80 mt-1 tabular-nums">
                    {fullGamesInTier.length} {fullGamesInTier.length === 1 ? "game" : "games"}
                  </span>
                </div>

                <div className="flex-1 flex flex-wrap items-center gap-2.5 min-h-[96px]">
                  {fullGamesInTier.length === 0 ? (
                    <span className="text-xs text-foreground-muted italic py-4 px-2">
                      No games rated in Tier {tier} yet
                    </span>
                  ) : visibleGamesInTier.length === 0 ? (
                    <span className="text-xs text-foreground-muted italic py-4 px-2">
                      No rated games in Tier {tier} matching &quot;{boardSearchQuery.trim()}&quot;
                    </span>
                  ) : (
                    visibleGamesInTier.map((game) => {
                      const fullIndex = fullGamesInTier.findIndex(
                        (g) => g.appid === game.appid
                      );
                      const moveTargets = onMoveGame
                        ? computeMoveTargets(tier, fullIndex, fullGamesInTier)
                        : [];
                      const cardDropKey = `card:${game.appid}`;

                      return (
                        <SteamTierCard
                          key={game.appid}
                          game={game}
                          isSelected={selectedGameId === game.appid}
                          pending={pendingAppIds.has(game.appid) || isMoving}
                          personalPlaytimeKnown={isPlaytimeKnown(game.appid)}
                          moveTargets={moveTargets}
                          moveDisabled={!onMoveGame}
                          isDropTarget={dropTargetKey === cardDropKey}
                          onSelect={(g) =>
                            setSelectedGameId((prev) =>
                              prev === g.appid ? null : g.appid
                            )
                          }
                          onQuickScoreChange={handleQuickScoreChange}
                          onQuickRemove={handleQuickRemove}
                          onMove={async (destTier, beforeAppid) => {
                            await handleMoveGame(
                              game.appid,
                              destTier,
                              beforeAppid
                            );
                          }}
                          onDragStartCard={(appid) => setDraggedAppid(appid)}
                          onDragEndCard={() => {
                            setDraggedAppid(null);
                            setDropTargetKey(null);
                          }}
                          onDragOverCard={(e) => {
                            if (!onMoveGame || isMoving) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.dataTransfer) {
                              e.dataTransfer.dropEffect = "move";
                            }
                            setDropTargetKey(cardDropKey);
                          }}
                          onDropOnCard={(targetAppid, e) => {
                            if (!onMoveGame || isMoving) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setDropTargetKey(null);
                            const sourceAppid = extractDraggedAppId(e);
                            setDraggedAppid(null);
                            if (
                              sourceAppid !== null &&
                              sourceAppid !== targetAppid
                            ) {
                              void handleMoveGame(
                                sourceAppid,
                                tier,
                                targetAppid
                              );
                            }
                          }}
                        />
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {selectedGame && (
        <SteamTierInlineEditor
          key={selectedGame.appid}
          game={selectedGame}
          pending={pendingAppIds.has(selectedGame.appid)}
          onSave={handleSave}
          onRemove={handleRemove}
          onCancel={() => setSelectedGameId(null)}
        />
      )}

      <div className="bg-elevated/30 border border-border-subtle rounded-xl p-5 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-foreground">
              Rate Your Played Games
            </h4>
            <p className="text-xs text-foreground-muted">
              Quickly assign personal tiers and scores to games in your library.
            </p>
          </div>

          <div className="w-full sm:w-72">
            <input
              type="text"
              data-testid="tier-rate-search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search games to rate..."
              className="w-full px-3 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-foreground placeholder:text-foreground-muted focus:outline-hidden focus:border-accent"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-border-subtle pb-3">
          {UNRATED_TABS.map((tab) => {
            const active = unratedTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`unrated-filter-${tab.id}`}
                onClick={() => {
                  setUnratedTab(tab.id);
                  setUnratedLimit(15);
                }}
                className={`px-3 py-1 rounded-lg text-xs font-medium border transition-colors ${
                  active
                    ? "bg-accent/15 border-accent/40 text-accent"
                    : "bg-surface border-border-subtle text-foreground-muted hover:text-foreground hover:border-border"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2">
          {visibleUnratedGames.length === 0 ? (
            <div className="p-6 text-center text-xs text-foreground-muted bg-surface/50 rounded-lg border border-border-subtle">
              {searchQuery.trim()
                ? `No unrated games matching "${searchQuery}"`
                : "All played games have been rated! Awesome collection."}
            </div>
          ) : (
            visibleUnratedGames.map((game) => (
              <UnratedGameRow
                key={game.appid}
                game={game}
                pending={pendingAppIds.has(game.appid)}
                personalPlaytimeKnown={isPlaytimeKnown(game.appid)}
                onSaveRating={handleUnratedSave}
              />
            ))
          )}

          {hasMoreUnrated && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                data-testid="unrated-load-more"
                onClick={() => setUnratedLimit((prev) => prev + 15)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-surface border border-border-subtle hover:border-border hover:bg-elevated text-foreground transition-colors"
              >
                Load more games ({filteredUnratedGames.length - unratedLimit} remaining)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
