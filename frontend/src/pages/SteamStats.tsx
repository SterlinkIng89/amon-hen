import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  GetSteamAPIKey, GetSteamID, IsSteamSyncing, GetSteamLibraryPulse, GetEnrichedSteamGames, GetSteamDeveloperStats,
  GetSteamPublisherStats, GetSteamTagStats, GetSteamTierCatalog, GetSteamRecentlyPlayedSignals, UpsertSteamBacklogItem,
  RemoveSteamBacklogItem, RecordSteamBacklogPlay, UpsertSteamGameRating, RemoveSteamGameRating, SyncSteamData,
} from "../../wailsjs/go/backend/App";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import ErrorBoundary from "../components/ui/ErrorBoundary";
import { SteamStatsSubHeader, SteamLogo, type SteamPageTab } from "../components/steam/SteamStatsSubHeader";
import { SteamPageShell } from "../components/steam/SteamPageShell";
import { SteamLibraryPulseBar } from "../components/steam/SteamLibraryPulseBar";
import { SteamStudioGenrePanel, type SelectedGroupFilter, type StudioSortMode, type SteamStudioStatItem, type SteamTagStatItem } from "../components/steam/SteamStudioGenrePanel";
import { SteamGameInspectorGrid } from "../components/steam/SteamGameInspectorGrid";
import { SteamGameInspectDetail } from "../components/steam/SteamGameInspectDetail";
import { SteamPlayJournalView } from "../components/steam/SteamPlayJournalView";
import type { SteamPlaySignalItem } from "../components/steam/SteamCurrentlyPlayingStrip";
import { SteamRankingsWorkspace } from "../components/steam/SteamRankingsWorkspace";
import { useLayoutMode } from "../hooks/useLayoutMode";
import {
  filterSteamGames,
  sortSteamGames,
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

const RECENT_SIGNAL_WINDOW_DAYS = 14;

const DEFAULT_PULSE: SteamLibraryPulse = {
  totalGames: 0, totalHours: 0, unplayedGames: 0, triedGames: 0, playedGames: 0, obsessionGames: 0,
  top10SharePct: 0, totalAchievements: 0, unlockedAchievements: 0, perfectGamesCount: 0, almostThereCount: 0, recordedGamesCount: 0,
};

export default function SteamStats(): React.JSX.Element {
  const layoutMode = useLayoutMode();
  const isUltrawide = layoutMode === "ultrawide";
  const [tab, setTab] = useState<SteamPageTab>("insights");
  const [hideUtilities, setHideUtilities] = useState<boolean>(() => localStorage.getItem("steam:hideUtilities") !== "false");
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => localStorage.getItem("steam:insightsRailCollapsed") === "true");
  const [selectedAppId, setSelectedAppId] = useState<number | null>(null);
  const [pulse, setPulse] = useState<SteamLibraryPulse | null>(null);
  const [allGames, setAllGames] = useState<SteamGameInsight[]>([]);
  const [tierCatalogGames, setTierCatalogGames] = useState<SteamGameInsight[]>([]);
  const [recentSignals, setRecentSignals] = useState<SteamPlaySignalItem[]>([]);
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
      const [pulseData, gamesData, catalogData, dStats, pStats, tStats, signalsData] = await Promise.all([
        GetSteamLibraryPulse(hideUtilities),
        GetEnrichedSteamGames(hideUtilities),
        GetSteamTierCatalog(false),
        GetSteamDeveloperStats(backendSort),
        GetSteamPublisherStats(backendSort),
        GetSteamTagStats(backendSort),
        GetSteamRecentlyPlayedSignals(RECENT_SIGNAL_WINDOW_DAYS).catch(() => []),
      ]);

      setPulse(pulseData || null);
      setAllGames((gamesData || []).map(normalizeGameInsight));
      setTierCatalogGames((catalogData || []).map((item) => normalizeGameInsight(item.game)));
      setDevs(dStats || []);
      setPubs(pStats || []);
      setTags(tStats || []);
      setRecentSignals(signalsData || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [hideUtilities, sortBy]);

  const refreshGames = useCallback(async (failurePrefix = "Failed to refresh library"): Promise<boolean> => {
    try {
      setRefreshError("");
      const [pulseData, gamesData, catalogData, signalsData] = await Promise.all([
        GetSteamLibraryPulse(hideUtilities),
        GetEnrichedSteamGames(hideUtilities),
        GetSteamTierCatalog(false),
        GetSteamRecentlyPlayedSignals(RECENT_SIGNAL_WINDOW_DAYS).catch(() => null),
      ]);
      if (pulseData) setPulse(pulseData);
      if (gamesData) setAllGames(gamesData.map(normalizeGameInsight));
      if (catalogData) setTierCatalogGames(catalogData.map((item) => normalizeGameInsight(item.game)));
      if (signalsData) setRecentSignals(signalsData);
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

  const handleToggleRail = () => {
    setRailCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("steam:insightsRailCollapsed", String(next));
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

  const sortedFilteredGames = useMemo(
    () => sortSteamGames(filteredGames, inspectorSortBy),
    [filteredGames, inspectorSortBy],
  );
  const selectedInspectorGame = useMemo(() => {
    if (sortedFilteredGames.length === 0) return null;
    return (
      sortedFilteredGames.find((g) => g.appid === selectedAppId) ??
      sortedFilteredGames[0]
    );
  }, [sortedFilteredGames, selectedAppId]);

  const railTrack = railCollapsed
    ? "48px"
    : isUltrawide
    ? "minmax(300px, 320px)"
    : "minmax(260px, 280px)";
  const insightsGridColumns = isUltrawide
    ? `${railTrack} minmax(0, 1fr) minmax(380px, 400px)`
    : `${railTrack} minmax(0, 1fr)`;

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
  const unrecordedGemsCount = useMemo(() => allGames.filter((g) => g.playtimeForever >= 1200 && g.ytVideosCount === 0).length, [allGames]);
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
        <SteamPageShell contentClassName="gap-5">
          <ErrorBoundary area="Steam Library Pulse">
            <SteamLibraryPulseBar
              pulse={pulse || DEFAULT_PULSE}
              unrecordedGemsCount={unrecordedGemsCount}
              onUnrecordedGemsClick={() =>
                setActiveAchievementFilter((prev) =>
                  prev === "unrecorded_gems" ? "all" : "unrecorded_gems",
                )
              }
            />
          </ErrorBoundary>

          <div
            data-testid="insights-layout-grid"
            data-layout-mode={layoutMode}
            className="flex-1 grid gap-5 min-h-[600px]"
            style={{ gridTemplateColumns: insightsGridColumns }}
          >
            <div className="min-w-0">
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
                  collapsed={railCollapsed}
                  onToggleCollapse={handleToggleRail}
                />
              </ErrorBoundary>
            </div>

            <div className="min-w-0">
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
                  activeBucket={activeBucket}
                  onBucketChange={setActiveBucket}
                  activeAchievementFilter={activeAchievementFilter}
                  onAchievementFilterChange={setActiveAchievementFilter}
                  activeRatingFilter={activeRatingFilter}
                  onRatingFilterChange={setActiveRatingFilter}
                  selectedGroup={selectedGroup}
                  onClearGroup={() => setSelectedGroup(null)}
                  selectedAppId={selectedAppId}
                  onSelectGame={setSelectedAppId}
                  isUltrawide={isUltrawide}
                />
              </ErrorBoundary>
            </div>

            {isUltrawide && (
              <div className="min-w-0">
                <ErrorBoundary area="Steam Game Inspector Detail">
                  <SteamGameInspectDetail
                    game={selectedInspectorGame}
                    onRate={handleSaveRating}
                    onRemoveRating={handleRemoveRating}
                    onUpsertBacklog={handleUpsertBacklog}
                    onRemoveBacklog={handleRemoveBacklog}
                  />
                </ErrorBoundary>
              </div>
            )}
          </div>
        </SteamPageShell>
      )}

      {tab === "backlog" && (
        <SteamPageShell
          className="lg:overflow-hidden"
          contentClassName="lg:min-h-0"
        >
          <ErrorBoundary area="Steam Play Journal View">
            <SteamPlayJournalView
              allGames={backlogSourceGames}
              recentSignals={recentSignals}
              isUltrawide={isUltrawide}
              onUpsertBacklog={handleUpsertBacklog}
              onRemoveBacklog={handleRemoveBacklog}
              onRecordPlay={handleRecordBacklogPlay}
            />
          </ErrorBoundary>
        </SteamPageShell>
      )}

      {tab === "rankings" && (
        <SteamPageShell>
          <ErrorBoundary area="Steam Rankings Workspace">
            <SteamRankingsWorkspace
              onGlobalRatingChanged={handleGlobalRatingChanged}
            />
          </ErrorBoundary>
        </SteamPageShell>
      )}
    </div>
  );
}
