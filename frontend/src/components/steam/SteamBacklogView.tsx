import React, { useMemo, useState } from "react";
import type {
  BacklogStatus,
  SteamGameInsight,
} from "../../utils/steamInsightsUtils";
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

export interface SteamBacklogViewProps {
  readonly allGames: readonly SteamGameInsight[];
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

export function SteamBacklogView({
  allGames,
  onUpsertBacklog,
  onRemoveBacklog,
  onRecordPlay,
}: SteamBacklogViewProps): React.JSX.Element {
  const [statusFilter, setStatusFilter] = useState<PlayLogStatusFilter>("all");
  const [recordingFilter, setRecordingFilter] = useState<RecordingFilter>("all");
  const [sortBy, setSortBy] = useState<PlayLogSortMode>("status");
  const [listSearchQuery, setListSearchQuery] = useState("");
  const [addSearchQuery, setAddSearchQuery] = useState("");
  const [selectedAppId, setSelectedAppId] = useState<number | null>(null);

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
      loggedGames.filter((game) => Boolean(game.backlogNotes?.trim())).length,
    [loggedGames],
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
        (game.backlogNotes ?? "").toLowerCase().includes(query)
      );
    });
  }, [loggedGames, statusFilter, recordingFilter, listSearchQuery]);

  const selectedGame = useMemo(() => {
    if (displayedGames.length === 0) {
      return null;
    }
    if (selectedAppId !== null) {
      const match = displayedGames.find((game) => game.appid === selectedAppId);
      if (match) {
        return match;
      }
    }
    return displayedGames[0];
  }, [displayedGames, selectedAppId]);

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

  return (
    <div
      data-testid="steam-playlog-workspace"
      className="flex flex-col gap-4 h-full min-h-0"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface border border-border-subtle rounded-xl px-4 py-3 shrink-0">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground tracking-tight">
            Play log &amp; notes
          </h2>
          <p className="text-xs text-foreground-muted tabular-nums mt-0.5">
            {loggedGames.length} {loggedGames.length === 1 ? "game" : "games"} logged
            {" · "}
            {recordedCount} recorded
            {" · "}
            {withNotesCount} with notes
          </p>
        </div>

        <div className="relative w-full sm:w-80">
          <input
            type="text"
            data-testid="backlog-add-search"
            value={addSearchQuery}
            onChange={(e) => setAddSearchQuery(e.target.value)}
            placeholder="Add a game to your play log..."
            aria-label="Add a game to your play log"
            className="w-full text-xs px-3 py-2 rounded-lg bg-base/80 border border-border-subtle text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-accent"
          />

          {addCandidates.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1.5 bg-surface border border-border rounded-lg shadow-sm z-30 max-h-64 overflow-y-auto p-1.5 flex flex-col gap-1 custom-scrollbar">
              {addCandidates.map((candidate) => (
                <div
                  key={candidate.appid}
                  className="flex items-center justify-between gap-2 p-1.5 rounded-md hover:bg-elevated/70 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src={candidate.headerUrl}
                      alt=""
                      className="w-11 aspect-[460/215] rounded object-cover border border-border-subtle shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-foreground font-medium">
                        {candidate.name}
                      </div>
                      <div className="text-[11px] text-foreground-muted tabular-nums">
                        {formatPlayHours(candidate.playtimeHours)}
                        {candidate.ytVideosCount > 0
                          ? ` · ${candidate.ytVideosCount} ${candidate.ytVideosCount === 1 ? "video" : "videos"}`
                          : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      data-testid={`backlog-add-playing-${candidate.appid}`}
                      onClick={() => handleAddGame(candidate.appid, "playing")}
                      className="px-2 py-1 rounded text-[11px] font-medium bg-elevated border border-border-subtle text-foreground hover:border-border transition-colors"
                    >
                      Playing
                    </button>
                    <button
                      type="button"
                      data-testid={`backlog-add-game-${candidate.appid}`}
                      onClick={() => handleAddGame(candidate.appid, "played")}
                      className="px-2 py-1 rounded text-[11px] font-medium bg-accent/15 text-accent border border-accent/25 hover:bg-accent/25 transition-colors"
                    >
                      + Played
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(320px,400px)_1fr] gap-4 flex-1 min-h-0">
        <aside
          aria-label="Logged games list"
          className="bg-elevated/30 border border-border-subtle rounded-xl p-3.5 flex flex-col gap-3 min-h-0"
        >
          <div className="flex flex-col gap-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <input
                type="text"
                data-testid="playlog-filter-search"
                value={listSearchQuery}
                onChange={(e) => setListSearchQuery(e.target.value)}
                placeholder="Search games or notes..."
                aria-label="Search logged games or notes"
                className="flex-1 min-w-0 text-xs px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-accent"
              />

              <select
                data-testid="playlog-sort-select"
                aria-label="Sort logged games"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as PlayLogSortMode)}
                className="text-xs px-2 py-1.5 rounded-lg bg-surface border border-border-subtle text-foreground focus:outline-none focus:border-accent cursor-pointer shrink-0"
              >
                <option value="status">Sort: Status</option>
                <option value="hours">Sort: Playtime</option>
                <option value="videos">Sort: Videos</option>
                <option value="name">Sort: Name</option>
              </select>
            </div>

            <div
              role="group"
              aria-label="Filter by YouTube recording status"
              className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-surface border border-border-subtle"
            >
              {RECORDING_FILTER_OPTIONS.map((option) => {
                const count =
                  option.id === "all"
                    ? loggedGames.length
                    : option.id === "recorded"
                      ? recordedCount
                      : unrecordedCount;
                const isActive = recordingFilter === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`playlog-recording-${option.id}`}
                    aria-pressed={isActive}
                    onClick={() => setRecordingFilter(option.id)}
                    className={`text-xs py-1 px-2 rounded-md font-medium transition-colors flex items-center justify-center gap-1.5 tabular-nums ${
                      isActive
                        ? "bg-elevated text-foreground shadow-xs"
                        : "text-foreground-muted hover:text-foreground"
                    }`}
                  >
                    <span>{option.label}</span>
                    <span className="text-[10px] text-foreground-muted">{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1 pt-0.5 border-b border-border-subtle pb-2.5">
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
                    className={`text-[11px] px-2 py-1 rounded-md font-medium transition-colors flex items-center gap-1 tabular-nums ${
                      isActive
                        ? "bg-accent text-accent-foreground"
                        : "bg-surface hover:bg-elevated text-foreground-muted hover:text-foreground border border-border-subtle"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] ${
                        isActive ? "text-accent-foreground/80" : "text-foreground-muted"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {displayedGames.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-10 gap-2.5">
              <p className="text-sm font-medium text-foreground">
                {loggedGames.length === 0
                  ? "Your play log is empty"
                  : "No matching games"}
              </p>
              <p className="text-xs text-foreground-muted max-w-[240px] leading-relaxed">
                {loggedGames.length === 0
                  ? "Search for any Steam game above to start tracking what you play and record."
                  : "Try adjusting your status, recording filter, or search query."}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  data-testid="playlog-clear-filters"
                  onClick={handleClearFilters}
                  className="mt-1 text-xs px-3 py-1.5 rounded-lg font-medium bg-surface border border-border-subtle text-foreground hover:bg-elevated transition-colors"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-2 pr-0.5">
              {displayedGames.map((game) => (
                <SteamPlayLogListItem
                  key={game.appid}
                  game={game}
                  isSelected={selectedGame?.appid === game.appid}
                  onSelect={setSelectedAppId}
                />
              ))}
            </div>
          )}
        </aside>

        <div className="min-w-0 min-h-0 flex flex-col">
          {selectedGame ? (
            <SteamPlayLogDetailPanel
              game={selectedGame}
              onUpsert={(status, notes) =>
                onUpsertBacklog(selectedGame.appid, status, notes)
              }
              onRecordPlay={
                onRecordPlay
                  ? (year, status, notes) =>
                      onRecordPlay(selectedGame.appid, year, status, notes)
                  : undefined
              }
              onRemove={() => onRemoveBacklog(selectedGame.appid)}
            />
          ) : (
            <div
              data-testid="playlog-detail-empty"
              className="flex-1 bg-surface border border-border-subtle rounded-xl p-8 flex flex-col items-center justify-center text-center gap-2"
            >
              <p className="text-sm font-semibold text-foreground">
                Select a game to view or edit notes
              </p>
              <p className="text-xs text-foreground-muted max-w-sm leading-relaxed">
                Keep track of playthrough progress, video highlights, and impressions for every game in your log.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
