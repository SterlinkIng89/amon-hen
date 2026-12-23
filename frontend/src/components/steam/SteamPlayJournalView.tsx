import React, { useCallback, useMemo, useRef, useState } from "react";
import { BookOpen, SearchX } from "lucide-react";
import { useLayoutMode } from "../../hooks/useLayoutMode";
import type {
  BacklogStatus,
  SteamGameInsight,
} from "../../utils/steamInsightsUtils";
import { iconSizes } from "../ui/iconSizes";
import {
  SteamCurrentlyPlayingStrip,
  type SteamPlaySignalItem,
} from "./SteamCurrentlyPlayingStrip";
import { SteamPlayLogDetailPanel } from "./SteamPlayLogDetailPanel";
import { SteamPlayLogListItem } from "./SteamPlayLogListItem";
import {
  PLAY_LOG_STATUS_META,
  formatPlayHours,
  matchesRecordingFilter,
  sortPlayLogGames,
  type LoggedSteamGame,
  type PlayLogSortMode,
  type PlayLogStatusFilter,
  type RecordingFilter,
} from "./steamPlayLogUtils";

export interface SteamPlayJournalViewProps {
  readonly allGames: readonly SteamGameInsight[];
  readonly recentSignals?: readonly SteamPlaySignalItem[];
  readonly isUltrawide?: boolean;
  readonly onUpsertBacklog: (
    appid: number,
    status: BacklogStatus,
    notes: string,
  ) => Promise<void> | void;
  readonly onRemoveBacklog: (appid: number) => Promise<void> | void;
  readonly onRecordPlay?: (
    appid: number,
    year: number,
    status: BacklogStatus,
    notes: string,
  ) => Promise<void>;
}

const STATUS_FILTER_TABS: readonly {
  readonly id: PlayLogStatusFilter;
  readonly label: string;
}[] = [
  { id: "all", label: "All" },
  ...PLAY_LOG_STATUS_META.map((item) => ({ id: item.value, label: item.label })),
];

const RECORDING_FILTER_OPTIONS: readonly {
  readonly id: RecordingFilter;
  readonly label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "recorded", label: "Recorded" },
  { id: "unrecorded", label: "Unrecorded" },
];

function resolveNotePreview(
  game: LoggedSteamGame,
  latestNotesByAppId: Readonly<Record<number, string>>,
): string {
  return latestNotesByAppId[game.appid] ?? game.backlogNotes ?? "";
}

export function SteamPlayJournalView({
  allGames,
  recentSignals = [],
  isUltrawide,
  onUpsertBacklog,
  onRemoveBacklog,
  onRecordPlay,
}: SteamPlayJournalViewProps): React.JSX.Element {
  const layoutMode = useLayoutMode();
  const resolvedUltrawide = isUltrawide ?? layoutMode === "ultrawide";
  const [statusFilter, setStatusFilter] = useState<PlayLogStatusFilter>("all");
  const [recordingFilter, setRecordingFilter] = useState<RecordingFilter>("all");
  const [sortBy, setSortBy] = useState<PlayLogSortMode>("status");
  const [listSearchQuery, setListSearchQuery] = useState("");
  const [addSearchQuery, setAddSearchQuery] = useState("");
  const [selectedAppId, setSelectedAppId] = useState<number | null>(null);
  const [latestNotesByAppId, setLatestNotesByAppId] = useState<Readonly<Record<number, string>>>({});
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const handleSelectGame = useCallback((appid: number) => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement) {
      lastTriggerRef.current = active;
    }
    setSelectedAppId(appid);
  }, []);

  const handleCloseDrawer = useCallback(() => {
    const closingAppId = selectedAppId;
    setSelectedAppId(null);
    requestAnimationFrame(() => {
      const trigger = lastTriggerRef.current;
      lastTriggerRef.current = null;
      if (trigger && trigger.isConnected) {
        trigger.focus();
        return;
      }
      if (closingAppId !== null) {
        const fallback = document.querySelector<HTMLButtonElement>(
          `[data-testid="backlog-row-${closingAppId}"]`,
        );
        fallback?.focus();
      }
    });
  }, [selectedAppId]);

  const handleLatestNoteChange = useCallback((appid: number, latestBody: string) => {
    setLatestNotesByAppId((prev) =>
      prev[appid] === latestBody ? prev : { ...prev, [appid]: latestBody },
    );
  }, []);

  const loggedGames = useMemo<readonly LoggedSteamGame[]>(() => {
    const filtered = allGames.filter(
      (game): game is LoggedSteamGame => Boolean(game.backlogStatus),
    );
    return sortPlayLogGames(filtered, sortBy);
  }, [allGames, sortBy]);

  const recordedCount = useMemo(
    () => loggedGames.filter((game) => game.ytVideosCount > 0).length,
    [loggedGames],
  );
  const unrecordedCount = loggedGames.length - recordedCount;
  const withNotesCount = useMemo(
    () =>
      loggedGames.filter((game) =>
        Boolean(resolveNotePreview(game, latestNotesByAppId).trim()),
      ).length,
    [loggedGames, latestNotesByAppId],
  );

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: 0 };
    for (const game of loggedGames) {
      if (!matchesRecordingFilter(game.ytVideosCount, recordingFilter)) continue;
      counts.all += 1;
      counts[game.backlogStatus] = (counts[game.backlogStatus] ?? 0) + 1;
    }
    return counts;
  }, [loggedGames, recordingFilter]);

  const displayedGames = useMemo(() => {
    const query = listSearchQuery.trim().toLowerCase();
    return loggedGames.filter((game) => {
      if (statusFilter !== "all" && game.backlogStatus !== statusFilter) {
        return false;
      }
      if (!matchesRecordingFilter(game.ytVideosCount, recordingFilter)) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        game.name.toLowerCase().includes(query) ||
        game.developers.toLowerCase().includes(query) ||
        resolveNotePreview(game, latestNotesByAppId).toLowerCase().includes(query)
      );
    });
  }, [loggedGames, statusFilter, recordingFilter, listSearchQuery, latestNotesByAppId]);

  const selectedGame = useMemo(() => {
    if (selectedAppId === null) {
      return null;
    }
    return loggedGames.find((game) => game.appid === selectedAppId) ?? null;
  }, [loggedGames, selectedAppId]);

  const effectiveSelectedGame = useMemo(() => {
    if (selectedGame) {
      return selectedGame;
    }
    return resolvedUltrawide ? (displayedGames[0] ?? null) : null;
  }, [selectedGame, resolvedUltrawide, displayedGames]);

  const addCandidates = useMemo(() => {
    const query = addSearchQuery.trim().toLowerCase();
    if (!query) {
      return [];
    }
    return allGames
      .filter(
        (game) =>
          !game.backlogStatus &&
          !game.isUtility &&
          game.name.toLowerCase().includes(query),
      )
      .slice(0, 8);
  }, [allGames, addSearchQuery]);

  const hasActiveFilters =
    statusFilter !== "all" ||
    recordingFilter !== "all" ||
    listSearchQuery.trim().length > 0;

  const handleClearFilters = (): void => {
    setStatusFilter("all");
    setRecordingFilter("all");
    setListSearchQuery("");
  };

  const handleAddGame = (appid: number, status: BacklogStatus): void => {
    onUpsertBacklog(appid, status, "");
    setSelectedAppId(appid);
    setAddSearchQuery("");
    if (statusFilter !== "all" && statusFilter !== status) {
      setStatusFilter("all");
    }
  };

  const handleAddSuggestedGame = (appid: number): Promise<void> | void => {
    if (statusFilter !== "all" && statusFilter !== "playing") {
      setStatusFilter("all");
    }
    return onUpsertBacklog(appid, "playing", "");
  };

  const listPane = (
    <div
      data-testid="playlog-list-pane"
      className="bg-elevated/30 border border-border-subtle rounded-xl p-4 flex flex-col gap-3 flex-1 min-w-0 min-h-0 h-full"
    >
      <div className="flex flex-col gap-2.5 shrink-0">
        <input
          type="text"
          data-testid="playlog-filter-search"
          value={listSearchQuery}
          onChange={(e) => setListSearchQuery(e.target.value)}
          placeholder="Search games or notes..."
          aria-label="Search logged games or notes"
          className="control w-full min-w-0"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {STATUS_FILTER_TABS.map((tab) => {
              const count = statusCounts[tab.id] ?? 0;
              const isActive = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`playlog-status-tab-${tab.id}`}
                  aria-pressed={isActive}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-[6px] border text-xs font-medium leading-none tabular-nums transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                    isActive
                      ? "bg-accent/15 text-accent border-accent/35"
                      : "bg-surface hover:bg-elevated text-text-secondary hover:text-text-primary border-border-subtle hover:border-border-medium"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-xs tabular-nums ${
                      isActive ? "text-accent" : "text-text-muted"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              data-testid="playlog-recording-filter"
              aria-label="Filter by YouTube recording status"
              value={recordingFilter}
              onChange={(e) => setRecordingFilter(e.target.value as RecordingFilter)}
              className="control-sm cursor-pointer tabular-nums"
            >
              {RECORDING_FILTER_OPTIONS.map((option) => {
                const count =
                  option.id === "all"
                    ? loggedGames.length
                    : option.id === "recorded"
                      ? recordedCount
                      : unrecordedCount;
                return (
                  <option key={option.id} value={option.id}>
                    Recording: {option.label} ({count})
                  </option>
                );
              })}
            </select>

            <select
              data-testid="playlog-sort-select"
              aria-label="Sort logged games"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as PlayLogSortMode)}
              className="control-sm cursor-pointer shrink-0"
            >
              <option value="status">Sort: Status</option>
              <option value="hours">Sort: Playtime</option>
              <option value="videos">Sort: Videos</option>
              <option value="name">Sort: Name</option>
            </select>
          </div>
        </div>
      </div>

      {displayedGames.length === 0 ? (
        <div
          data-testid={
            loggedGames.length === 0
              ? "playlog-empty-journal"
              : "playlog-empty-filtered"
          }
          className="flex-1 flex flex-col items-center justify-center text-center px-4 py-12 gap-2.5"
        >
          {loggedGames.length === 0 ? (
            <BookOpen
              size={iconSizes.large}
              className="text-text-muted"
              aria-hidden="true"
            />
          ) : (
            <SearchX
              size={iconSizes.large}
              className="text-text-muted"
              aria-hidden="true"
            />
          )}
          <p className="text-sm font-medium text-foreground">
            {loggedGames.length === 0
              ? "Your play log is empty"
              : "No matching games"}
          </p>
          <p className="text-xs text-text-secondary max-w-sm leading-relaxed">
            {loggedGames.length === 0
              ? "Search for any Steam game above to start tracking what you play and record."
              : "Try adjusting your status, recording filter, or search query."}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              data-testid="playlog-clear-filters"
              onClick={handleClearFilters}
              className="btn btn-sm btn-secondary mt-1 motion-reduce:transition-none"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar flex flex-col gap-2.5 pr-0.5">
          {displayedGames.map((game) => (
            <SteamPlayLogListItem
              key={game.appid}
              game={game}
              compact={resolvedUltrawide}
              isSelected={effectiveSelectedGame?.appid === game.appid}
              latestNotePreview={latestNotesByAppId[game.appid]}
              onSelect={handleSelectGame}
            />
          ))}
        </div>
      )}
    </div>
  );

  const detailPanel = effectiveSelectedGame ? (
    <SteamPlayLogDetailPanel
      layout={resolvedUltrawide ? "split" : "drawer"}
      game={effectiveSelectedGame}
      onUpsert={(status, notes) =>
        onUpsertBacklog(effectiveSelectedGame.appid, status, notes)
      }
      onRecordPlay={
        onRecordPlay
          ? (year, status, notes) =>
              onRecordPlay(effectiveSelectedGame.appid, year, status, notes)
          : undefined
      }
      onLatestNoteChange={handleLatestNoteChange}
      onRemove={() => {
        onRemoveBacklog(effectiveSelectedGame.appid);
        setSelectedAppId(null);
      }}
      onClose={resolvedUltrawide ? undefined : handleCloseDrawer}
    />
  ) : null;

  return (
    <div
      data-testid="steam-playlog-workspace"
      data-layout-mode={resolvedUltrawide ? "ultrawide" : "standard"}
      className="flex flex-col gap-4 flex-1 min-h-0 min-w-0"
    >
      <SteamCurrentlyPlayingStrip
        signals={recentSignals}
        allGames={allGames}
        onAddToJournal={handleAddSuggestedGame}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface border border-border-subtle rounded-xl px-4 py-3 shrink-0">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground tracking-tight">
            Play log &amp; notes
          </h2>
          <p className="text-xs text-text-secondary tabular-nums mt-0.5">
            {loggedGames.length} {loggedGames.length === 1 ? "game" : "games"} logged
            {" - "}
            {recordedCount} recorded
            {" - "}
            {withNotesCount} with notes
          </p>
        </div>

        <div className="relative w-full sm:w-80 shrink-0">
          <input
            type="text"
            data-testid="backlog-add-search"
            value={addSearchQuery}
            onChange={(e) => setAddSearchQuery(e.target.value)}
            placeholder="Add a game to your play log..."
            aria-label="Add a game to your play log"
            className="control w-full"
          />

          {addCandidates.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1.5 bg-surface border border-border-medium rounded-lg shadow-sm z-30 max-h-64 overflow-y-auto p-1.5 flex flex-col gap-1 custom-scrollbar">
              {addCandidates.map((candidate) => (
                <div
                  key={candidate.appid}
                  className="flex items-center justify-between gap-2 p-1.5 rounded-md hover:bg-elevated/70 transition-colors duration-150 motion-reduce:transition-none text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <img
                      src={candidate.headerUrl}
                      alt=""
                      className="w-11 aspect-[460/215] rounded object-cover border border-border-subtle shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-foreground font-medium">
                        {candidate.name}
                      </div>
                      <div className="text-xs text-text-muted tabular-nums">
                        {formatPlayHours(candidate.playtimeHours)}
                        {candidate.ytVideosCount > 0
                          ? ` - ${candidate.ytVideosCount} ${candidate.ytVideosCount === 1 ? "video" : "videos"}`
                          : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      data-testid={`backlog-add-playing-${candidate.appid}`}
                      onClick={() => handleAddGame(candidate.appid, "playing")}
                      className="btn btn-sm btn-secondary motion-reduce:transition-none"
                    >
                      Playing
                    </button>
                    <button
                      type="button"
                      data-testid={`backlog-add-game-${candidate.appid}`}
                      onClick={() => handleAddGame(candidate.appid, "finished")}
                      className="btn btn-sm bg-accent/15 text-accent border-accent/30 hover:enabled:bg-accent/25 motion-reduce:transition-none"
                    >
                      + Finished
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div
        data-testid={resolvedUltrawide ? "playlog-ultrawide-grid" : undefined}
        className={
          resolvedUltrawide
            ? "grid grid-cols-[380px_minmax(0,1fr)_360px] gap-4 flex-1 min-h-0 min-w-0 items-stretch"
            : "flex flex-col flex-1 min-h-0 min-w-0"
        }
      >
        {listPane}

        {effectiveSelectedGame ? (
          <div
            data-testid={resolvedUltrawide ? undefined : "playlog-detail-drawer"}
            role={resolvedUltrawide ? undefined : "dialog"}
            aria-modal={resolvedUltrawide ? undefined : true}
            aria-label={
              resolvedUltrawide
                ? undefined
                : `Notes for ${effectiveSelectedGame.name}`
            }
            className={
              resolvedUltrawide
                ? "contents"
                : "fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[1px]"
            }
            onClick={
              resolvedUltrawide
                ? undefined
                : (event) => {
                    if (event.target === event.currentTarget) {
                      handleCloseDrawer();
                    }
                  }
            }
          >
            <div
              className={
                resolvedUltrawide
                  ? "contents"
                  : "w-full max-w-2xl h-full p-3 sm:p-4 flex flex-col min-h-0"
              }
            >
              {detailPanel}
            </div>
          </div>
        ) : resolvedUltrawide ? (
          <>
            <section
              data-testid="playlog-notes-pane-empty"
              className="bg-surface border border-border-subtle rounded-xl p-6 flex flex-col items-center justify-center text-center min-w-0 min-h-0 h-full"
            >
              <p className="text-sm font-medium text-foreground">
                No game selected
              </p>
              <p className="text-xs text-foreground-muted mt-1 max-w-xs">
                Select a game from the play log to view or add dated session notes.
              </p>
            </section>
            <aside
              data-testid="playlog-recordings-pane-empty"
              className="bg-surface border border-border-subtle rounded-xl p-6 flex flex-col items-center justify-center text-center min-w-0 min-h-0 h-full"
            >
              <p className="text-sm font-medium text-foreground">
                Recordings &amp; status
              </p>
              <p className="text-xs text-foreground-muted mt-1 max-w-xs">
                Status controls and linked recordings appear here once a game is selected.
              </p>
            </aside>
          </>
        ) : null}
      </div>
    </div>
  );
}
