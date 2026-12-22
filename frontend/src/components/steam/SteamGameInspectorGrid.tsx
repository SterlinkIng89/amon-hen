import React, { useState, useMemo, useRef, useEffect } from "react";
import { Plus, X } from "lucide-react";
import {
  SteamGameInsight,
  BacklogStatus,
  TierLevel,
  InspectorSortMode,
  PlaytimeBucket,
  AchievementFilter,
  RatingStatusFilter,
  sortSteamGames,
  tierToDefaultScore,
} from "../../utils/steamInsightsUtils";
import { getGameColor } from "../../utils/tagColors";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import { SteamGameRatingPopover } from "./SteamGameRatingPopover";
import { PLAY_LOG_STATUS_META } from "./steamPlayLogUtils";
import { TIER_CONFIG, formatHours } from "./steamTierBoardUtils";
import { SteamInsightsFilterBar } from "./SteamInsightsFilterBar";
import type { SelectedGroupFilter } from "./SteamStudioGenrePanel";

export interface SteamGameInspectorGridProps {
  readonly games: readonly SteamGameInsight[];
  readonly activeFilterTitle: string;
  readonly hasActiveFilter: boolean;
  readonly searchQuery: string;
  readonly onSearchChange: (q: string) => void;
  readonly onClearFilters: () => void;
  readonly onQuickQueue: (appid: number, status: BacklogStatus) => void;
  readonly onQuickRate: (appid: number, tier: TierLevel, score: number) => Promise<void> | void;
  readonly onRemoveRating?: (appid: number) => Promise<void> | void;
  readonly onRemoveBacklog?: (appid: number) => void;
  readonly sortBy?: InspectorSortMode;
  readonly onSortChange?: (sort: InspectorSortMode) => void;
  readonly activeBucket?: PlaytimeBucket;
  readonly onBucketChange?: (bucket: PlaytimeBucket) => void;
  readonly activeAchievementFilter?: AchievementFilter;
  readonly onAchievementFilterChange?: (filter: AchievementFilter) => void;
  readonly activeRatingFilter?: RatingStatusFilter;
  readonly onRatingFilterChange?: (filter: RatingStatusFilter) => void;
  readonly selectedGroup?: SelectedGroupFilter | null;
  readonly onClearGroup?: () => void;
  readonly selectedAppId?: number | null;
  readonly onSelectGame?: (appid: number) => void;
  readonly isUltrawide?: boolean;
}

const PAGE_SIZE = 24;
const WIDE_LIST_PANE_BREAKPOINT = 780;

const TIER_OPTIONS: readonly { tier: TierLevel; score: number }[] = [
  { tier: "S", score: 10 },
  { tier: "A", score: 8 },
  { tier: "B", score: 6 },
  { tier: "C", score: 4 },
  { tier: "D", score: 2 },
];


function getGameTitle(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed : "Untitled game";
}

function GameCoverArtwork({
  src,
  alt,
  fallback,
  className,
}: {
  readonly src: string;
  readonly alt: string;
  readonly fallback: React.ReactNode;
  readonly className: string;
}): React.JSX.Element {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return <>{fallback}</>;
  }
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setFailedSrc(src)}
    />
  );
}

function YouTubeBridgeBadge({
  count,
  hours,
  appid,
}: {
  count: number;
  hours: number;
  appid?: number;
}): React.JSX.Element | null {
  if (count <= 0) return null;
  return (
    <span
      data-testid={appid !== undefined ? `yt-badge-${appid}` : undefined}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium bg-destructive/15 text-destructive border border-destructive/30 whitespace-nowrap"
      title={`${count} recorded YouTube videos totaling ${hours.toFixed(1)}h`}
    >
      <svg
        className="w-3 h-3 fill-current shrink-0"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
      </svg>
      <span>{count} YT vids</span>
    </span>
  );
}

function AchievementBadge({
  pct,
  unrecordedGem,
  appid,
  hidePerfect = false,
}: {
  pct: number;
  unrecordedGem?: boolean;
  appid?: number;
  hidePerfect?: boolean;
}): React.JSX.Element | null {
  const roundedPct = Math.round(pct);

  if (unrecordedGem) {
    return (
      <span
        data-testid={appid !== undefined ? `unrecorded-gem-${appid}` : "unrecorded-gem-badge"}
        className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-warning/15 text-warning border border-warning/30 whitespace-nowrap"
        title="Unrecorded Gem: played 10+ hours with zero recorded YouTube coverage"
      >
        Unrecorded gem
      </span>
    );
  }

  if (roundedPct === 100) {
    if (hidePerfect) return null;
    return (
      <span
        data-testid="perfect-game-badge"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium bg-warning/15 text-warning border border-warning/30 whitespace-nowrap"
      >
        <span aria-hidden="true">★</span>
        <span>100%</span>
      </span>
    );
  }

  if (roundedPct >= 80) {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-surface text-text-secondary border border-border-subtle tabular-nums whitespace-nowrap">
        {roundedPct}%
      </span>
    );
  }

  return null;
}

export function SteamGameInspectorGrid({
  games,
  activeFilterTitle,
  hasActiveFilter,
  searchQuery,
  onSearchChange,
  onClearFilters,
  onQuickQueue,
  onQuickRate,
  onRemoveRating,
  onRemoveBacklog,
  sortBy,
  onSortChange,
  activeBucket,
  onBucketChange,
  activeAchievementFilter,
  onAchievementFilterChange,
  activeRatingFilter,
  onRatingFilterChange,
  selectedGroup,
  onClearGroup,
  selectedAppId: controlledSelectedAppId,
  onSelectGame,
  isUltrawide = false,
}: SteamGameInspectorGridProps): React.JSX.Element {
  const [internalSelectedAppId, setInternalSelectedAppId] = useState<number | null>(null);
  const selectedAppId =
    controlledSelectedAppId !== undefined
      ? controlledSelectedAppId
      : internalSelectedAppId;
  const handleSelectGame = (appid: number) => {
    setInternalSelectedAppId(appid);
    onSelectGame?.(appid);
  };
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [internalSortBy, setInternalSortBy] = useState<InspectorSortMode>("hours");
  const [editingRateAppId, setEditingRateAppId] = useState<number | null>(null);
  const [pendingRateAppIds, setPendingRateAppIds] = useState<Set<number>>(new Set());
  const pendingRateRef = useRef<Set<number>>(new Set());
  const listPaneRef = useRef<HTMLDivElement | null>(null);
  const [listPaneWidth, setListPaneWidth] = useState(0);
  const [quickRateErrors, setQuickRateErrors] = useState<Record<number, string>>({});

  useEffect(() => {
    const el = listPaneRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const updateWidth = (width: number) => {
      setListPaneWidth(width);
    };
    updateWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        updateWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [games.length]);

  const isWideListPane = listPaneWidth >= WIDE_LIST_PANE_BREAKPOINT;
  const listGridColumns = isUltrawide
    ? "minmax(0, 1fr) 6.5rem 8.5rem 4.75rem 13.5rem"
    : "minmax(0, 1fr) 6.5rem 8.5rem 4.75rem auto";

  const runQuickRowAction = async (appid: number, fn: () => Promise<void> | void) => {
    if (pendingRateRef.current.has(appid)) return;
    pendingRateRef.current.add(appid);
    setPendingRateAppIds((prev) => new Set(prev).add(appid));
    setQuickRateErrors((prev) => {
      if (!(appid in prev)) return prev;
      const next = { ...prev };
      delete next[appid];
      return next;
    });
    try {
      await fn();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setQuickRateErrors((prev) => ({ ...prev, [appid]: message }));
    } finally {
      pendingRateRef.current.delete(appid);
      setPendingRateAppIds((prev) => {
        const next = new Set(prev);
        next.delete(appid);
        return next;
      });
    }
  };

  const toggleRatingPopover = (e: React.MouseEvent, appid: number) => {
    e.stopPropagation();
    setEditingRateAppId((prev) => (prev === appid ? null : appid));
  };

  const effectiveSortBy = sortBy ?? internalSortBy;
  const handleSortChange = (newSort: InspectorSortMode) => {
    if (onSortChange) {
      onSortChange(newSort);
    } else {
      setInternalSortBy(newSort);
    }
  };

  const sortedGames = useMemo(() => {
    return sortSteamGames(games, effectiveSortBy);
  }, [games, effectiveSortBy]);

  const spotlightIndex = useMemo(() => {
    if (sortedGames.length === 0) return -1;
    const idx = sortedGames.findIndex((g) => g.appid === selectedAppId);
    return idx >= 0 ? idx : 0;
  }, [sortedGames, selectedAppId]);

  const spotlightGame = spotlightIndex >= 0 ? sortedGames[spotlightIndex] : null;
  const spotlightRank = spotlightIndex + 1;

  const visibleGames = sortedGames.slice(0, visibleCount);
  const hasMore = sortedGames.length > visibleCount;

  return (
    <div className="bg-elevated/30 border border-border-subtle rounded-xl p-4 flex flex-col gap-4 h-full">
      <SteamInsightsFilterBar
        gamesCount={games.length}
        activeFilterTitle={activeFilterTitle}
        hasActiveFilter={hasActiveFilter}
        searchQuery={searchQuery}
        onSearchChange={onSearchChange}
        sortBy={effectiveSortBy}
        onSortChange={handleSortChange}
        activeBucket={activeBucket}
        onBucketChange={onBucketChange}
        activeAchievementFilter={activeAchievementFilter}
        onAchievementFilterChange={onAchievementFilterChange}
        activeRatingFilter={activeRatingFilter}
        onRatingFilterChange={onRatingFilterChange}
        selectedGroup={selectedGroup}
        onClearGroup={onClearGroup}
        onClearFilters={onClearFilters}
      />

      {games.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-surface/40 border border-dashed border-border-subtle rounded-xl my-4">
          <p className="text-sm font-semibold text-text-primary mb-1">No matching games found</p>
          <p className="text-xs text-text-muted mb-4">
            Try adjusting your search query or clear the active filter.
          </p>
          <button
            type="button"
            data-testid="empty-reset-filters"
            onClick={onClearFilters}
            className="btn btn-primary btn-sm"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="flex-1 flex flex-col md:flex-row gap-4 min-h-0 overflow-hidden">
          {!isUltrawide && spotlightGame && (() => {
            const spotlightTitle = getGameTitle(spotlightGame.name);
            return (
            <div className="w-full md:w-[190px] shrink-0">
              <div
                data-testid="inspector-spotlight-card"
                className="relative w-full aspect-[2/3] rounded-xl overflow-hidden border border-border-subtle bg-surface shadow-xs group"
              >
                <GameCoverArtwork
                  src={spotlightGame.posterUrl}
                  alt={spotlightTitle}
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02] motion-reduce:transition-none"
                  fallback={
                    <div className="absolute inset-0 bg-surface flex flex-col items-center justify-center p-3 text-center">
                      <span
                        className="text-xl font-bold mb-1 tabular-nums"
                        style={{ color: getGameColor(spotlightTitle) }}
                      >
                        #{spotlightRank}
                      </span>
                      <span className="text-xs font-semibold text-text-primary line-clamp-3">
                        {spotlightTitle}
                      </span>
                    </div>
                  }
                />

                <div className="absolute inset-0 bg-gradient-to-t from-surface via-surface/80 via-35% to-transparent opacity-95 pointer-events-none" />

                <div className="absolute bottom-0 left-0 right-0 p-2.5 flex flex-col gap-1 z-10 min-w-0">
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface/90 border w-fit text-xs"
                    style={{ borderColor: getGameColor(spotlightTitle) }}
                  >
                    <span className="font-bold text-text-primary tabular-nums">
                      #{spotlightRank}{" "}
                    </span>
                    <span className="text-text-secondary">
                      {selectedAppId !== null
                        ? "selected"
                        : effectiveSortBy === "hours"
                        ? "Top played"
                        : "Spotlight"}
                    </span>
                  </span>

                  <h4 className="text-xs font-bold text-text-primary line-clamp-2 leading-snug">
                    {spotlightTitle}
                  </h4>

                  {spotlightGame.personalTier && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-xs font-semibold w-fit tabular-nums ${TIER_CONFIG[spotlightGame.personalTier].badgeClass}`}
                    >
                      Tier {spotlightGame.personalTier} · {spotlightGame.personalScore ?? tierToDefaultScore(spotlightGame.personalTier)}/10
                    </span>
                  )}

                  <div className="flex items-baseline gap-1.5 flex-wrap">
                    <span className="text-sm font-bold text-text-primary tabular-nums">
                      {formatHours(spotlightGame.playtimeHours)}
                    </span>
                    {spotlightGame.playtime2Weeks > 0 && (
                      <span className="text-xs text-accent font-medium tabular-nums">
                        {formatHours(spotlightGame.playtime2Weeks / 60)} last 2w
                      </span>
                    )}
                  </div>

                  {spotlightGame.personalNotes && (
                    <p className="text-xs text-text-muted italic line-clamp-2 border-t border-border-subtle pt-1 mt-0.5">
                      {spotlightGame.personalNotes}
                    </p>
                  )}

                  <div className="pt-0.5">
                    <AchievementBadge
                      pct={spotlightGame.achievementsPct}
                      unrecordedGem={
                        spotlightGame.ytVideosCount === 0 && spotlightGame.playtimeHours >= 10
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
            );
          })()}

          <div
            ref={listPaneRef}
            data-testid="inspector-game-list"
            data-list-density={isWideListPane ? "columns" : "compact"}
            className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto overflow-x-hidden pr-1 custom-scrollbar"
          >
            {isWideListPane && (
              <div
                aria-hidden="true"
                className="grid items-center gap-3 px-2.5 pb-1.5 text-xs font-medium text-text-muted border-b border-border-subtle/60 mb-2"
                style={{ gridTemplateColumns: listGridColumns }}
              >
                <span className="max-w-[44ch]">Game</span>
                <span className="text-right">Recordings</span>
                <span className="text-right">Achievements</span>
                <span className="text-right">Hours</span>
                <span className="text-right">Rating &amp; queue</span>
              </div>
            )}
            <div className="grid grid-cols-1 gap-2">
              {visibleGames.map((game, index) => {
                const gameTitle = getGameTitle(game.name);
                const isSelected = (spotlightGame?.appid ?? -1) === game.appid;
                const isUnrecordedGem =
                  game.ytVideosCount === 0 && game.playtimeHours >= 10;
                const rank = index + 1;

                const rowStatusControls = isUltrawide ? (
                  <div className="flex items-center justify-end gap-1.5 flex-wrap">
                    {game.backlogStatus && (
                      <span
                        data-testid={`ultrawide-backlog-pill-${game.appid}`}
                        className="text-xs font-medium px-1.5 py-0.5 rounded bg-surface border border-border-subtle text-text-secondary whitespace-nowrap"
                      >
                        {game.backlogStatus.replace("_", " ")}
                      </span>
                    )}
                    {game.personalTier && (
                      <span
                        data-testid={`ultrawide-rating-pill-${game.appid}`}
                        className={`text-xs font-semibold px-1.5 py-0.5 rounded border tabular-nums whitespace-nowrap ${TIER_CONFIG[game.personalTier].badgeClass}`}
                      >
                        Tier {game.personalTier} ·{" "}
                        {game.personalScore ??
                          tierToDefaultScore(game.personalTier)}
                        /10
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-end gap-1.5 flex-wrap">
                    {game.backlogStatus ? (
                      <div
                        data-testid={`quick-queue-${game.appid}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-surface border border-border-subtle hover:border-border-medium transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none text-xs text-text-primary shrink-0"
                      >
                        <select
                          data-testid={`quick-queue-select-${game.appid}`}
                          aria-label={`Backlog status for ${gameTitle}`}
                          value={game.backlogStatus}
                          onChange={(e) =>
                            onQuickQueue(game.appid, e.target.value as BacklogStatus)
                          }
                          style={{ colorScheme: "dark" }}
                          className="bg-transparent text-xs font-medium text-text-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded pr-0.5"
                        >
                          {PLAY_LOG_STATUS_META.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-elevated text-text-primary">
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <Tooltip label="Remove from queue">
                          <button
                            type="button"
                            data-testid={`quick-queue-clear-${game.appid}`}
                            aria-label={`Remove ${gameTitle} from queue`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveBacklog?.(game.appid);
                            }}
                            className="inline-flex items-center justify-center p-0.5 rounded text-text-muted hover:text-destructive transition-[color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <X size={iconSizes.metadata} aria-hidden="true" />
                          </button>
                        </Tooltip>
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-testid={`quick-queue-${game.appid}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickQueue(game.appid, "up_next");
                        }}
                        className="btn btn-secondary btn-sm shrink-0"
                      >
                        <Plus size={iconSizes.metadata} aria-hidden="true" />
                        <span>Up next</span>
                      </button>
                    )}

                    <div className="relative">
                      {game.personalTier ? (
                        <div
                          data-testid={`quick-rate-${game.appid}`}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 shrink-0"
                        >
                          <button
                            type="button"
                            data-testid={`quick-rate-edit-${game.appid}`}
                            onClick={(e) => toggleRatingPopover(e, game.appid)}
                            className={`text-xs font-semibold px-2 py-0.5 rounded border transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none shrink-0 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${TIER_CONFIG[game.personalTier].badgeClass}`}
                          >
                            Tier {game.personalTier} ·{" "}
                            {game.personalScore ??
                              tierToDefaultScore(game.personalTier)}
                            /10
                          </button>
                          <Tooltip label="Remove rating">
                            <button
                              type="button"
                              disabled={pendingRateAppIds.has(game.appid)}
                              data-testid={`quick-rate-clear-${game.appid}`}
                              aria-label={`Remove rating for ${gameTitle}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!onRemoveRating) return;
                                void runQuickRowAction(game.appid, async () => {
                                  await onRemoveRating(game.appid);
                                  setEditingRateAppId((prev) => (prev === game.appid ? null : prev));
                                });
                              }}
                              className="inline-flex items-center justify-center p-1 rounded text-text-muted hover:text-destructive hover:bg-card transition-[color,background-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                            >
                              <X size={iconSizes.metadata} aria-hidden="true" />
                            </button>
                          </Tooltip>
                        </div>
                      ) : (
                        <div
                          data-testid={`quick-rate-${game.appid}`}
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center gap-0.5 bg-surface border border-border-subtle p-0.5 rounded shrink-0"
                        >
                          {TIER_OPTIONS.map(({ tier, score }) => (
                            <button
                              key={tier}
                              type="button"
                              disabled={pendingRateAppIds.has(game.appid)}
                              data-tier={tier}
                              aria-label={`Rate ${gameTitle} tier ${tier}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                void runQuickRowAction(game.appid, () =>
                                  onQuickRate(game.appid, tier, score),
                                );
                              }}
                              className="text-xs font-semibold min-w-[1.25rem] h-5 px-1 rounded text-text-muted hover:text-text-primary hover:bg-card transition-[color,background-color] duration-150 motion-reduce:transition-none flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                            >
                              {tier}
                            </button>
                          ))}
                          <button
                            type="button"
                            data-testid={`quick-score-open-${game.appid}`}
                            aria-label={`Open score selector for ${gameTitle}`}
                            onClick={(e) => toggleRatingPopover(e, game.appid)}
                            className="text-xs font-semibold px-1.5 h-5 rounded text-text-muted hover:text-accent hover:bg-card transition-[color,background-color] duration-150 motion-reduce:transition-none flex items-center justify-center border-l border-border-subtle ml-0.5 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            1-10
                          </button>
                        </div>
                      )}

                      {quickRateErrors[game.appid] && (
                        <p
                          role="alert"
                          data-testid={`quick-rate-error-${game.appid}`}
                          className="text-xs text-destructive mt-1 text-right"
                        >
                          {quickRateErrors[game.appid]}
                        </p>
                      )}

                      {editingRateAppId === game.appid && (
                        <SteamGameRatingPopover
                          appid={game.appid}
                          initialTier={game.personalTier}
                          initialScore={game.personalScore}
                          onRate={(tier, score) =>
                            onQuickRate(game.appid, tier, score)
                          }
                          onRemoveRating={
                            onRemoveRating
                              ? () => onRemoveRating(game.appid)
                              : undefined
                          }
                          onClose={() => setEditingRateAppId(null)}
                        />
                      )}
                    </div>
                  </div>
                );

                return (
                  <div
                    key={game.appid}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    data-testid={`game-card-${game.appid}`}
                    onClick={() => handleSelectGame(game.appid)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        handleSelectGame(game.appid);
                      }
                    }}
                    style={isWideListPane ? { gridTemplateColumns: listGridColumns } : undefined}
                    className={`p-2.5 rounded-xl border transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isWideListPane
                        ? "grid items-center gap-3"
                        : "flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                    } ${
                      isSelected
                        ? "bg-accent/10 border-accent/40 shadow-xs"
                        : "bg-surface/60 hover:bg-card/70 border-border-subtle hover:border-border-medium"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1 w-full sm:w-auto">
                      <div className="relative w-20 h-10 rounded-md overflow-hidden bg-elevated shrink-0 border border-border-subtle">
                        <GameCoverArtwork
                          src={game.headerUrl}
                          alt={gameTitle}
                          className="w-full h-full object-cover"
                          fallback={
                            <div
                              className="w-full h-full flex items-center justify-center px-1 text-center text-xs font-bold text-text-primary tabular-nums"
                              style={{ backgroundColor: getGameColor(gameTitle) }}
                            >
                              #{rank}
                            </div>
                          }
                        />
                      </div>

                      <div className="min-w-0 flex-1 max-w-[44ch]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <h4 className="text-xs font-bold text-text-primary truncate min-w-0">
                            {gameTitle}
                          </h4>
                          {Math.round(game.achievementsPct) === 100 && (
                            <span
                              className="text-xs text-warning font-bold shrink-0"
                              title="100% Achievements"
                              aria-label="100% achievements"
                            >
                              ★
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-text-secondary truncate">
                          {game.developers || game.publishers || "Unknown studio"}
                        </p>
                      </div>
                    </div>

                    {isWideListPane ? (
                      <>
                        <div className="flex items-center justify-end min-w-0">
                          <YouTubeBridgeBadge
                            appid={game.appid}
                            count={game.ytVideosCount}
                            hours={game.ytRecordedHours}
                          />
                        </div>
                        <div className="flex items-center justify-end min-w-0">
                          <AchievementBadge
                            appid={game.appid}
                            pct={game.achievementsPct}
                            unrecordedGem={isUnrecordedGem}
                            hidePerfect
                          />
                        </div>
                        <span className="text-xs font-bold text-text-primary tabular-nums text-right whitespace-nowrap">
                          {formatHours(game.playtimeHours)}
                        </span>
                        <div className="flex items-center justify-end min-w-0">
                          {rowStatusControls}
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col sm:items-end gap-1.5 shrink-0 w-full sm:w-auto">
                        <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <YouTubeBridgeBadge
                              appid={game.appid}
                              count={game.ytVideosCount}
                              hours={game.ytRecordedHours}
                            />
                            <AchievementBadge
                              appid={game.appid}
                              pct={game.achievementsPct}
                              unrecordedGem={isUnrecordedGem}
                              hidePerfect
                            />
                          </div>
                          <span className="text-xs font-bold text-text-primary tabular-nums sm:min-w-[4rem] text-right shrink-0">
                            {formatHours(game.playtimeHours)}
                          </span>
                        </div>
                        {rowStatusControls}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {hasMore && (
              <button
                type="button"
                data-testid="inspector-load-more"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                className="btn btn-secondary btn-sm w-full mt-3"
              >
                Load more ({games.length - visibleCount} remaining)
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
