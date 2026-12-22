import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { AlertCircle, X } from "lucide-react";
import {
  GetSteamAPIKey, GetSteamID, IsSteamSyncing, GetSteamLibraryPulse, GetEnrichedSteamGames, GetSteamDeveloperStats,
  GetSteamPublisherStats, GetSteamTagStats, GetSteamTierCatalog, GetSteamRecentlyPlayedSignals, UpsertSteamBacklogItem,
  RemoveSteamBacklogItem, RecordSteamBacklogPlay, UpsertSteamGameRating, RemoveSteamGameRating, SyncSteamData,
} from "../../wailsjs/go/backend/App";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import ErrorBoundary from "../components/ui/ErrorBoundary";
import { Tooltip } from "../components/ui/Tooltip";
import { iconSizes } from "../components/ui/iconSizes";
import { SteamStatsSubHeader, SteamLogo, type SteamPageTab } from "../components/steam/SteamStatsSubHeader";
import { SteamPageShell } from "../components/steam/SteamPageShell";
import { SteamLibraryPulseBar } from "../components/steam/SteamLibraryPulseBar";
import { SteamStudioGenrePanel, type SelectedGroupFilter, type StudioSortMode, type SteamStudioStatItem, type SteamTagStatItem } from "../components/steam/SteamStudioGenrePanel";
import { SteamGameInspectorGrid } from "../components/steam/SteamGameInspectorGrid";
import { SteamGameInspectDetail, type SteamInspectorDraft } from "../components/steam/SteamGameInspectDetail";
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
  const inspectorDraftCacheRef = useRef<Record<number, SteamInspectorDraft>>({});

  const clearInspectorDraft = useCallback((appid: number, section: "backlog" | "rating") => {
    const current = inspectorDraftCacheRef.current[appid];
    if (!current) return;
    inspectorDraftCacheRef.current[appid] =
      section === "backlog"
        ? {
            tier: current.tier,
            score: current.score,
            ratingNotes: current.ratingNotes,
          }
        : {
            backlogStatus: current.backlogStatus,
            backlogNotes: current.backlogNotes,
          };
  }, []);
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
    clearInspectorDraft(appid, "backlog");
  };
  const handleRemoveBacklog = async (appid: number) => {
    await runWriteAndRefresh("remove backlog item", () => RemoveSteamBacklogItem(appid), false);
    clearInspectorDraft(appid, "backlog");
  };
  const handleRecordBacklogPlay = async (appid: number, year: number, status: BacklogStatus, notes: string) => {
    await runWriteAndRefresh("record backlog play", () => RecordSteamBacklogPlay(appid, year, status, notes), true);
  };
  const handleSaveRating = async (appid: number, tier: TierLevel, score: number, notes: string) => {
    await runWriteAndRefresh("save rating", () => UpsertSteamGameRating(appid, tier, score, notes), true);
    clearInspectorDraft(appid, "rating");
  };
  const handleRemoveRating = async (appid: number) => {
    await runWriteAndRefresh("remove rating", () => RemoveSteamGameRating(appid), true);
    clearInspectorDraft(appid, "rating");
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
      <div className="desktop-frame flex-1 flex flex-col items-center justify-center py-8 bg-base overflow-auto">
        <div
          role="region"
          aria-labelledby="steam-disconnected-title"
          className="text-center max-w-md w-full bg-surface border border-border-subtle p-8 rounded-xl shadow-sm"
        >
          <SteamLogo className="w-12 h-12 mx-auto mb-4 text-accent" />
          <h2 id="steam-disconnected-title" className="text-lg font-semibold tracking-tight text-text-primary mb-2">
            Steam Not Connected
          </h2>
          <p className="text-xs text-text-secondary leading-relaxed">
            To view your Steam statistics, please open the Settings panel and connect your Steam account.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-base">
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
        <div
          role="alert"
          className="bg-destructive/10 border-b border-destructive/30 text-xs text-destructive"
        >
          <div className="desktop-frame py-2 flex items-center justify-between gap-3">
            <span className="inline-flex min-w-0 items-center gap-2">
              <AlertCircle size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
              <span className="break-words">{error}</span>
            </span>
            <Tooltip label="Dismiss error">
              <button
                type="button"
                onClick={() => setError("")}
                aria-label="Dismiss error"
                className="btn btn-sm btn-ghost w-7 px-0 shrink-0"
              >
                <X size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </div>
      )}

      {refreshError && (
        <div
          role="alert"
          className="bg-warning/10 border-b border-warning/30 text-xs text-warning"
        >
          <div className="desktop-frame py-2 flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex min-w-0 items-center gap-2">
              <AlertCircle size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
              <span className="break-words">{refreshError}</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="steam-refresh-retry-btn"
                onClick={() => void refreshGames("Failed to refresh library")}
                className="btn btn-sm border-warning/40 bg-warning/15 text-warning hover:enabled:bg-warning/25 whitespace-nowrap"
              >
                Retry refresh
              </button>
              <Tooltip label="Dismiss refresh warning">
                <button
                  type="button"
                  onClick={() => setRefreshError("")}
                  aria-label="Dismiss refresh warning"
                  className="btn btn-sm btn-ghost w-7 px-0 shrink-0"
                >
                  <X size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          </div>
        </div>
      )}

      {loading && !hasCreds ? (
        <SteamPageShell contentClassName="gap-5">
          <div
            role="status"
            aria-label="Loading Steam workspace"
            className="flex flex-col gap-4"
          >
            <div className="h-24 w-full rounded-lg border border-border-subtle bg-surface animate-pulse motion-reduce:animate-none" />
            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 min-h-[360px]">
              <div className="md:col-span-3 rounded-lg border border-border-subtle bg-surface animate-pulse motion-reduce:animate-none" />
              <div className="md:col-span-9 rounded-lg border border-border-subtle bg-surface animate-pulse motion-reduce:animate-none" />
            </div>
          </div>
        </SteamPageShell>
      ) : (
        <>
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
            <div className="min-w-0 min-h-0">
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

            <div className="min-w-0 min-h-0">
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
              <div className="min-w-0 min-h-0">
                <ErrorBoundary area="Steam Game Inspector Detail">
                  <SteamGameInspectDetail
                    game={selectedInspectorGame}
                    onRate={handleSaveRating}
                    onRemoveRating={handleRemoveRating}
                    onUpsertBacklog={handleUpsertBacklog}
                    onRemoveBacklog={handleRemoveBacklog}
                    draftCacheRef={inspectorDraftCacheRef}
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
        </>
      )}
    </div>
  );
}
