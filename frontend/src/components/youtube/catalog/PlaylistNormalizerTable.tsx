import { FC, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Filter, ListVideo, RotateCcw, Save, Upload, X } from "lucide-react";
import {
  usePlaylistNormalizer,
  type NormalizerRowStatus,
} from "../../../hooks/usePlaylistNormalizer";
import type { GameProfile, YTVideo } from "../../../types";
import { PlaylistNormalizerRow } from "./PlaylistNormalizerRow";

export type NormalizerFilter = "all" | NormalizerRowStatus;

export interface PlaylistNormalizerTableProps {
  readonly playlistId: string;
  readonly defaultGameTag?: string;
  readonly gameProfiles: Record<string, GameProfile>;
  readonly recentFieldValues?: Record<string, string[]>;
  readonly refreshTrigger?: number;
  readonly onWatchVideo: (video: YTVideo, gameTag: string) => void;
}

const FILTER_OPTIONS: ReadonlyArray<{
  readonly key: NormalizerFilter;
  readonly label: string;
}> = [
  { key: "all", label: "All" },
  { key: "needs_review", label: "Needs review" },
  { key: "ready", label: "Ready" },
  { key: "already_normalized", label: "Already normalized" },
  { key: "synced", label: "Synced" },
];

export const PlaylistNormalizerTable: FC<PlaylistNormalizerTableProps> = ({
  playlistId,
  defaultGameTag = "",
  gameProfiles,
  refreshTrigger = 0,
  onWatchVideo,
}) => {
  const {
    rows,
    isLoading,
    error,
    selectedGameTag,
    setSelectedGameTag,
    updateRowField,
    saveDraft,
    saveAllDirtyDrafts,
    syncSingleVideo,
    syncBatch,
    cancelBatchSync,
    batchProgress,
    estimateQuotaCost,
    reload,
  } = usePlaylistNormalizer({
    playlistId,
    initialGameTag: defaultGameTag,
  });

  const lastRefreshTriggerRef = useRef(refreshTrigger);
  useEffect(() => {
    if (refreshTrigger > 0 && refreshTrigger !== lastRefreshTriggerRef.current) {
      lastRefreshTriggerRef.current = refreshTrigger;
      void reload();
    }
  }, [refreshTrigger, reload]);

  const [filter, setFilter] = useState<NormalizerFilter>("all");
  const [isSavingAll, setIsSavingAll] = useState(false);

  const counts = useMemo(() => {
    const next: Record<NormalizerFilter, number> = {
      all: rows.length,
      needs_review: 0,
      ready: 0,
      already_normalized: 0,
      synced: 0,
    };

    for (const row of rows) {
      next[row.status]++;
    }
    return next;
  }, [rows]);

  const dirtyCount = useMemo(
    () => rows.filter((row) => row.isDirty).length,
    [rows],
  );

  const filteredRows = useMemo(() => {
    if (filter === "all") return rows;
    return rows.filter((row) => row.status === filter);
  }, [rows, filter]);

  const visibleReadyIds = useMemo(
    () =>
      filteredRows
        .filter((row) => row.status === "ready")
        .map((row) => row.video.id),
    [filteredRows],
  );

  const syncableCount = counts.ready;
  const quotaUnits = estimateQuotaCost(syncableCount);
  const activeProfile = selectedGameTag
    ? gameProfiles[selectedGameTag]
    : undefined;
  const profileKeys = useMemo(() => Object.keys(gameProfiles), [gameProfiles]);

  const handleSaveAllDrafts = async () => {
    if (dirtyCount === 0 || isSavingAll) return;
    setIsSavingAll(true);
    try {
      await saveAllDirtyDrafts();
    } finally {
      setIsSavingAll(false);
    }
  };

  const handleSyncReady = () => {
    if (visibleReadyIds.length === 0 || batchProgress.running) return;
    void syncBatch(visibleReadyIds);
  };

  const progressPercent =
    batchProgress.total > 0
      ? Math.round((batchProgress.current / batchProgress.total) * 100)
      : 0;

  if (isLoading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading playlist normalizer"
        className="border border-border-subtle rounded-xl overflow-hidden bg-surface p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="h-8 w-44 rounded bg-elevated animate-pulse motion-reduce:animate-none" />
          <div className="h-8 w-64 rounded bg-elevated animate-pulse motion-reduce:animate-none" />
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-16 w-full rounded-lg bg-elevated/60 animate-pulse motion-reduce:animate-none"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="border border-destructive/40 rounded-xl bg-destructive/10 p-4 flex items-center justify-between gap-4"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertCircle size={16} aria-hidden="true" className="text-destructive shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <h3 className="text-xs font-semibold text-destructive">
              Failed to load playlist videos
            </h3>
            <p className="text-xs text-text-secondary break-words">{error}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          className="btn btn-secondary btn-sm shrink-0 motion-reduce:transition-none"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="border border-border-subtle rounded-xl overflow-hidden bg-surface min-w-0">
      {/* Toolbar */}
      <div className="p-3 border-b border-border-subtle bg-elevated/40 flex flex-col gap-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            {/* Profile Selector */}
            <label className="inline-flex items-center gap-2 text-xs text-text-secondary shrink-0">
              <span className="font-medium">Profile</span>
              <select
                aria-label="Profile"
                value={selectedGameTag}
                onChange={(e) => setSelectedGameTag(e.target.value)}
                disabled={batchProgress.running}
                className="control-sm cursor-pointer motion-reduce:transition-none"
              >
                <option value="">Singleplayer / Default</option>
                {profileKeys.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </label>

            {/* Filter Pills */}
            <div
              role="group"
              aria-label="Filter videos by status"
              className="inline-flex flex-wrap gap-0.5 rounded-lg border border-border-subtle bg-base p-0.5"
            >
              {FILTER_OPTIONS.map((option) => {
                const isActive = filter === option.key;
                return (
                  <button
                    key={option.key}
                    type="button"
                    onClick={() => setFilter(option.key)}
                    aria-pressed={isActive}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isActive
                        ? "bg-accent/15 text-accent border border-accent/30"
                        : "text-text-secondary border border-transparent hover:text-text-primary hover:bg-elevated/60"
                    }`}
                  >
                    {option.label}{" "}
                    <span className="font-mono tabular-nums">
                      ({counts[option.key]})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quota & Batch Actions */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <span
              data-testid="quota-indicator"
              className="text-xs text-text-secondary font-mono tabular-nums"
            >
              {syncableCount} {syncableCount === 1 ? "video" : "videos"} ·{" "}
              {quotaUnits} quota units
            </span>

            <button
              type="button"
              onClick={() => void handleSaveAllDrafts()}
              disabled={dirtyCount === 0 || isSavingAll || batchProgress.running}
              className="btn btn-secondary btn-sm motion-reduce:transition-none"
            >
              <Save size={16} aria-hidden="true" />
              <span>Save All Drafts</span>
              {dirtyCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent font-mono tabular-nums text-xs leading-none">
                  {dirtyCount}
                </span>
              )}
            </button>

            {batchProgress.running ? (
              <button
                type="button"
                onClick={cancelBatchSync}
                className="btn btn-danger btn-sm motion-reduce:transition-none"
              >
                <X size={16} aria-hidden="true" />
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSyncReady}
                disabled={visibleReadyIds.length === 0}
                className="btn btn-primary btn-sm motion-reduce:transition-none"
              >
                <Upload size={16} aria-hidden="true" />
                Sync Ready{" "}
                <span className="font-mono tabular-nums">
                  ({visibleReadyIds.length})
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Batch Sync Progress */}
        {batchProgress.running && (
          <div className="space-y-1.5 pt-2 border-t border-border-subtle">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
              <span className="tabular-nums">
                Syncing titles ({batchProgress.current}/{batchProgress.total}) ·{" "}
                {batchProgress.successCount} succeeded, {batchProgress.failCount} failed
              </span>
              <span className="font-mono tabular-nums text-text-primary font-medium">
                {progressPercent}%
              </span>
            </div>
            <div className="w-full bg-elevated rounded-full h-1.5 overflow-hidden border border-border-subtle">
              <div
                className="bg-accent h-1.5 rounded-full transition-all duration-150 motion-reduce:transition-none"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Table */}
      {rows.length === 0 ? (
        <div className="py-12 px-4 text-center flex flex-col items-center gap-2.5">
          <ListVideo size={24} aria-hidden="true" className="text-text-muted" />
          <div className="space-y-1">
            <p className="text-xs font-medium text-text-primary">
              No videos found in this playlist.
            </p>
            <p className="text-xs text-text-secondary">
              Refresh the playlist to fetch videos and evaluate title templates.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void reload()}
            className="btn btn-secondary btn-sm mt-1 motion-reduce:transition-none"
          >
            <RotateCcw size={16} aria-hidden="true" />
            Reload
          </button>
        </div>
      ) : (
        <div
          data-testid="normalizer-table-scroll"
          className="overflow-x-auto max-h-[clamp(320px,calc(100dvh-21rem),1200px)] min-h-0 overflow-y-auto custom-scrollbar"
        >
          <table className="w-full text-left text-xs min-w-[960px]">
            <thead className="sticky top-0 bg-elevated/95 text-text-secondary border-b border-border-subtle z-10">
              <tr>
                <th scope="col" className="py-2.5 px-3 font-semibold text-xs w-24">
                  Preview
                </th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-xs">
                  Original title
                </th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-xs">
                  Fields
                </th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-xs">
                  Proposed title
                </th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-xs w-36 text-center">
                  Status
                </th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-xs w-52 text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle/50">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center">
                    <div className="flex flex-col items-center gap-2 text-xs text-text-secondary">
                      <Filter size={20} aria-hidden="true" className="text-text-muted" />
                      <span>
                        No videos match the selected filter.
                      </span>
                      <button
                        type="button"
                        onClick={() => setFilter("all")}
                        className="btn btn-secondary btn-sm motion-reduce:transition-none"
                      >
                        Show all
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <PlaylistNormalizerRow
                    key={row.video.id}
                    row={row}
                    activeProfile={activeProfile}
                    isBatchRunning={batchProgress.running}
                    onUpdateField={updateRowField}
                    onWatchVideo={(video) => onWatchVideo(video, selectedGameTag)}
                    onSaveDraft={(videoId) => void saveDraft(videoId)}
                    onSyncRow={(videoId) => void syncSingleVideo(videoId)}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
