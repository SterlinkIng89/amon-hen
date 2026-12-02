import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  GetSteamAPIKey, GetSteamID, IsSteamSyncing, GetSteamLibraryPulse, GetEnrichedSteamGames, GetSteamDeveloperStats,
  GetSteamPublisherStats, GetSteamTagStats, GetSteamTierCatalog, UpsertSteamBacklogItem, ReorderSteamBacklog,
  RemoveSteamBacklogItem, RecordSteamBacklogPlay, UpsertSteamGameRating, RemoveSteamGameRating, SyncSteamData,
} from "../../wailsjs/go/backend/App";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import ErrorBoundary from "../components/ui/ErrorBoundary";
import { SteamStatsSubHeader, SteamLogo, type SteamPageTab } from "../components/steam/SteamStatsSubHeader";
import { SteamLibraryPulseBar } from "../components/steam/SteamLibraryPulseBar";
import { SteamStudioGenrePanel, type SelectedGroupFilter, type StudioSortMode, type SteamStudioStatItem, type SteamTagStatItem } from "../components/steam/SteamStudioGenrePanel";
import { SteamGameInspectorGrid } from "../components/steam/SteamGameInspectorGrid";
import { SteamBacklogView } from "../components/steam/SteamBacklogView";
import { SteamRankingsWorkspace } from "../components/steam/SteamRankingsWorkspace";
import {
  filterSteamGames,
  normalizeGameInsight,
  computeGroupRatingMap,
  type PlaytimeBucket,
  type AchievementFilter,
  type RatingStatusFilter,
  type InspectorSortMode,
  type BacklogStatus,
  type TierLevel,
  type SteamGameInsight,
  type SteamLibraryPulse,
} from "../utils/steamInsightsUtils";

export type { SteamPageTab };

const DEFAULT_PULSE: SteamLibraryPulse = {
  totalGames: 0, totalHours: 0, unplayedGames: 0, triedGames: 0, playedGames: 0, obsessionGames: 0,
  top10SharePct: 0, totalAchievements: 0, unlockedAchievements: 0, perfectGamesCount: 0, almostThereCount: 0, recordedGamesCount: 0,
};

export default function SteamStats(): React.JSX.Element {
  const [tab, setTab] = useState<SteamPageTab>("insights");
  const [hideUtilities, setHideUtilities] = useState<boolean>(() => localStorage.getItem("steam:hideUtilities") !== "false");
  const [pulse, setPulse] = useState<SteamLibraryPulse | null>(null);
  const [allGames, setAllGames] = useState<SteamGameInsight[]>([]);
  const [tierCatalogGames, setTierCatalogGames] = useState<SteamGameInsight[]>([]);
  const [devs, setDevs] = useState<SteamStudioStatItem[]>([]);
  const [pubs, setPubs] = useState<SteamStudioStatItem[]>([]);
  const [tags, setTags] = useState<SteamTagStatItem[]>([]);
  const [sortBy, setSortBy] = useState<StudioSortMode>("hours");
  const [activeBucket, setActiveBucket] = useState<PlaytimeBucket>("all");
  const [activeAchievementFilter, setActiveAchievementFilter] = useState<AchievementFilter>("all");
  const [activeRatingFilter, setActiveRatingFilter] = useState<RatingStatusFilter>("all");
  const [inspectorSortBy, setInspectorSortBy] = useState<InspectorSortMode>("hours");
  const [selectedGroup, setSelectedGroup] = useState<SelectedGroupFilter | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [hasCreds, setHasCreds] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState("");
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");

  const loadData = useCallback(async (showLoading = true) => {
    try {
      if (showLoading) setLoading(true);
      setError("");
      const [apiKey, id] = await Promise.all([GetSteamAPIKey(), GetSteamID()]);
      if (!apiKey || !id) {
        setHasCreds(false);
        if (showLoading) setLoading(false);
        return;
      }
      setHasCreds(true);

      const backendSort = sortBy === "rating" ? "hours" : sortBy;
      const [pulseData, gamesData, catalogData, dStats, pStats, tStats] = await Promise.all([
        GetSteamLibraryPulse(hideUtilities),
        GetEnrichedSteamGames(hideUtilities),
        GetSteamTierCatalog(false),
        GetSteamDeveloperStats(backendSort),
        GetSteamPublisherStats(backendSort),
        GetSteamTagStats(backendSort),
      ]);

      setPulse(pulseData || null);
      setAllGames((gamesData || []).map(normalizeGameInsight));
      setTierCatalogGames((catalogData || []).map((item) => normalizeGameInsight(item.game)));
      setDevs(dStats || []);
      setPubs(pStats || []);
      setTags(tStats || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [hideUtilities, sortBy]);

  const refreshGames = useCallback(async (failurePrefix = "Failed to refresh library"): Promise<boolean> => {
    try {
      setRefreshError("");
      const [pulseData, gamesData, catalogData] = await Promise.all([
        GetSteamLibraryPulse(hideUtilities),
        GetEnrichedSteamGames(hideUtilities),
        GetSteamTierCatalog(false),
      ]);
      if (pulseData) setPulse(pulseData);
      if (gamesData) setAllGames(gamesData.map(normalizeGameInsight));
      if (catalogData) setTierCatalogGames(catalogData.map((item) => normalizeGameInsight(item.game)));
      return true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("Failed to refresh steam games:", err);
      setRefreshError(`${failurePrefix}: ${message}`);
      return false;
    }
  }, [hideUtilities]);

  useEffect(() => {
    loadData(true);
    IsSteamSyncing().then((active: boolean) => active && setSyncing(true)).catch(() => {});
    const unsubProgress = EventsOn("steam:sync-progress", (msg: string) => { setSyncing(true); setSyncProgress(msg); });
    const unsubGamesUpdated = EventsOn("steam:games-updated", () => loadData(false));
    const unsubDone = EventsOn("steam:sync-done", () => { setSyncing(false); setSyncProgress(""); loadData(false); });
    const unsubError = EventsOn("steam:sync-error", (msg: string) => { setSyncing(false); setSyncProgress(""); setError(msg); });
    const unsubAuth = EventsOn("steam:auth-complete", () => loadData(true));
    const unsubDisconnect = EventsOn("steam:auth-disconnected", () => loadData(false));
    return () => { unsubProgress(); unsubGamesUpdated(); unsubDone(); unsubError(); unsubAuth(); unsubDisconnect(); };
  }, [loadData]);

  const handleToggleUtilities = () => {
    setHideUtilities((prev) => {
      const next = !prev;
      localStorage.setItem("steam:hideUtilities", String(next));
      return next;
    });
  };

  const handleSync = async () => {
    setSyncing(true); setError(""); setSyncProgress("Starting sync...");
    try {
      await SyncSteamData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setSyncing(false); setSyncProgress("");
    }
  };

  const runWriteAndRefresh = useCallback(
    async (actionLabel: string, writeFn: () => Promise<void>, rethrowWriteError: boolean) => {
      setError("");
      setRefreshError("");
      try {
        await writeFn();
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setError(`Failed to ${actionLabel}: ${message}`);
        if (rethrowWriteError) {
          throw err;
        }
        return;
      }
      await refreshGames("Changes were saved, but failed to refresh library");
    },
    [refreshGames],
  );

  const handleQuickQueue = async (appid: number, status: BacklogStatus) => {
    const game = allGames.find((g) => g.appid === appid);
    if (!game) {
      setError("Game not found in loaded library. Refreshing library...");
      await refreshGames("Failed to refresh library");
      return;
    }
    await runWriteAndRefresh(
      "update backlog status",
      () => UpsertSteamBacklogItem(appid, status, game.backlogNotes ?? ""),
      false,
    );
  };
  const handleQuickRate = async (appid: number, tier: TierLevel, score: number) => {
    const game = allGames.find((g) => g.appid === appid);
    if (!game) {
      setError("Game not found in loaded library. Refreshing library...");
      await refreshGames("Failed to refresh library");
      throw new Error("Game not found in loaded library");
    }
    await runWriteAndRefresh(
      "save rating",
      () => UpsertSteamGameRating(appid, tier, score, game.personalNotes ?? ""),
      true,
    );
  };
  const handleUpsertBacklog = async (appid: number, status: BacklogStatus, notes: string) => {
    await runWriteAndRefresh("save backlog item", () => UpsertSteamBacklogItem(appid, status, notes), false);
  };
  const handleReorderBacklog = async (orderedAppIds: number[]) => {
    await runWriteAndRefresh("reorder backlog", () => ReorderSteamBacklog(orderedAppIds), false);
  };
  const handleRemoveBacklog = async (appid: number) => {
    await runWriteAndRefresh("remove backlog item", () => RemoveSteamBacklogItem(appid), false);
  };
  const handleRecordBacklogPlay = async (appid: number, year: number, status: BacklogStatus, notes: string) => {
    await runWriteAndRefresh("record backlog play", () => RecordSteamBacklogPlay(appid, year, status, notes), true);
  };
  const handleSaveRating = async (appid: number, tier: TierLevel, score: number, notes: string) => {
    await runWriteAndRefresh("save rating", () => UpsertSteamGameRating(appid, tier, score, notes), true);
  };
  const handleRemoveRating = async (appid: number) => {
    await runWriteAndRefresh("remove rating", () => RemoveSteamGameRating(appid), true);
  };
  const handleGlobalRatingChanged = useCallback(async () => {
    await refreshGames("Failed to refresh library");
  }, [refreshGames]);

  const filteredGames = useMemo(() => {
    return filterSteamGames(allGames, {
      search: searchQuery,
      bucket: activeBucket,
      achievementFilter: activeAchievementFilter,
      ratingStatusFilter: activeRatingFilter,
      developer: selectedGroup?.type === "developers" ? selectedGroup.name : null,
      publisher: selectedGroup?.type === "publishers" ? selectedGroup.name : null,
      tag: selectedGroup && (selectedGroup.type === "genres" || selectedGroup.type === "features") ? selectedGroup.name : null,
    });
  }, [allGames, searchQuery, activeBucket, activeAchievementFilter, activeRatingFilter, selectedGroup]);

  const personalQueuedCount = useMemo(() => allGames.filter((g) => Boolean(g.backlogStatus)).length, [allGames]);
  const personalRatedCount = useMemo(() => allGames.filter((g) => Boolean(g.personalTier)).length, [allGames]);
  const backlogSourceGames = useMemo(
    () => (tierCatalogGames.length > 0 ? tierCatalogGames : allGames),
    [tierCatalogGames, allGames],
  );
  const queuedCount = useMemo(
    () => backlogSourceGames.filter((g) => Boolean(g.backlogStatus)).length,
    [backlogSourceGames],
  );
  const globalRatedCount = useMemo(
    () => (tierCatalogGames.length > 0 ? tierCatalogGames : allGames).filter((g) => Boolean(g.personalTier)).length,
    [tierCatalogGames, allGames],
  );
  const unrated10hCount = useMemo(
    () => allGames.filter((g) => !g.personalTier && !g.isUtility && g.playtimeForever >= 600).length,
    [allGames]
  );
  const unrecordedGemsCount = useMemo(() => allGames.filter((g) => g.playtimeForever >= 1200 && g.ytVideosCount === 0).length, [allGames]);
  const topDevs = useMemo(() => devs.slice(0, 10).map((d) => d.name), [devs]);
  const topGenres = useMemo(() => tags.filter((t) => !t.category || t.category === "genre").slice(0, 10).map((t) => t.tag), [tags]);
  const groupRatingMap = useMemo(() => computeGroupRatingMap(allGames), [allGames]);

  const hasActiveFilter =
    activeBucket !== "all" ||
    activeAchievementFilter !== "all" ||
    activeRatingFilter !== "all" ||
    selectedGroup !== null ||
    searchQuery.trim() !== "";
  const activeFilterTitle = selectedGroup
    ? selectedGroup.name
    : activeBucket !== "all"
      ? `Bucket: ${activeBucket}`
      : activeAchievementFilter !== "all"
        ? `Filter: ${activeAchievementFilter}`
        : activeRatingFilter !== "all"
          ? `Rating: ${activeRatingFilter}`
          : "";

  if (!hasCreds && !loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-base">
        <div className="text-center max-w-md bg-surface border border-border-subtle p-8 rounded-2xl">
          <SteamLogo className="w-16 h-16 mx-auto mb-4 text-accent" />
          <h2 className="text-xl font-bold text-text-primary mb-2">Steam Not Connected</h2>
          <p className="text-xs text-text-muted mb-4 leading-relaxed">
            To view your Steam statistics, please open the Settings panel and connect your Steam account.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-base">
      <SteamStatsSubHeader
        tab={tab}
        queuedCount={queuedCount}
        ratedCount={globalRatedCount}
        syncing={syncing}
        syncProgress={syncProgress}
        hideUtilities={hideUtilities}
        onSelectTab={setTab}
        onToggleUtilities={handleToggleUtilities}
        onSync={handleSync}
      />

      {error && (
        <div className="px-5 py-2 bg-red-500/10 border-b border-red-500/20 text-xs text-red-400 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} className="text-text-muted hover:text-text-primary">✕</button>
        </div>
      )}

      {refreshError && (
        <div className="px-5 py-2 bg-amber-500/10 border-b border-amber-500/20 text-xs text-amber-300 flex items-center justify-between gap-3">
          <span>{refreshError}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="steam-refresh-retry-btn"
              onClick={() => void refreshGames("Failed to refresh library")}
              className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-medium transition-colors"
            >
              Retry refresh
            </button>
            <button type="button" onClick={() => setRefreshError("")} className="text-text-muted hover:text-text-primary">✕</button>
          </div>
        </div>
      )}

      {tab === "insights" && (
        <div className="flex-1 flex flex-col overflow-y-auto custom-scrollbar p-5 gap-5">
          <ErrorBoundary area="Steam Library Pulse">
            <SteamLibraryPulseBar
              pulse={pulse || DEFAULT_PULSE}
              activeBucket={activeBucket}
              activeAchievementFilter={activeAchievementFilter}
              unrecordedGemsCount={unrecordedGemsCount}
              onSelectBucket={setActiveBucket}
              onSelectAchievementFilter={setActiveAchievementFilter}
              activeRatingFilter={activeRatingFilter}
              ratedGamesCount={personalRatedCount}
              unrated10hGamesCount={unrated10hCount}
              queuedGamesCount={personalQueuedCount}
              onSelectRatingFilter={setActiveRatingFilter}
            />
          </ErrorBoundary>

          <div className="flex-1 flex gap-5 min-h-[600px]">
            <div className="w-[35%] shrink-0">
              <ErrorBoundary area="Steam Studio & Genre Panel">
                <SteamStudioGenrePanel
                  developers={devs}
                  publishers={pubs}
                  tags={tags}
                  sortBy={sortBy}
                  onSortChange={setSortBy}
                  selectedGroup={selectedGroup}
                  onSelectGroup={setSelectedGroup}
                  ratingStatsMap={groupRatingMap}
                />
              </ErrorBoundary>
            </div>

            <div className="flex-1 min-w-0">
              <ErrorBoundary area="Steam Game Inspector Grid">
                <SteamGameInspectorGrid
                  games={filteredGames}
                  activeFilterTitle={activeFilterTitle}
                  hasActiveFilter={hasActiveFilter}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  onClearFilters={() => {
                    setActiveBucket("all");
                    setActiveAchievementFilter("all");
                    setActiveRatingFilter("all");
                    setSelectedGroup(null);
                    setSearchQuery("");
                  }}
                  onQuickQueue={handleQuickQueue}
                  onQuickRate={handleQuickRate}
                  onRemoveRating={handleRemoveRating}
                  onRemoveBacklog={handleRemoveBacklog}
                  sortBy={inspectorSortBy}
                  onSortChange={setInspectorSortBy}
                />
              </ErrorBoundary>
            </div>
          </div>
        </div>
      )}

      {tab === "backlog" && (
        <div className="flex-1 overflow-y-auto custom-scrollbar p-5">
          <ErrorBoundary area="Steam Backlog View">
            <SteamBacklogView
              allGames={backlogSourceGames}
              topGenres={topGenres}
              topDevs={topDevs}
              onUpsertBacklog={handleUpsertBacklog}
              onReorderBacklog={handleReorderBacklog}
              onRemoveBacklog={handleRemoveBacklog}
              onRecordPlay={handleRecordBacklogPlay}
            />
          </ErrorBoundary>
        </div>
      )}

      {tab === "rankings" && (
        <div className="flex-1 overflow-y-auto custom-scrollbar p-5">
          <ErrorBoundary area="Steam Rankings Workspace">
            <SteamRankingsWorkspace
              onGlobalRatingChanged={handleGlobalRatingChanged}
            />
          </ErrorBoundary>
        </div>
      )}
    </div>
  );
}
