import { FC, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, RefreshCw } from "lucide-react";
import { backend } from "../../../../wailsjs/go/models";
import { BatchItem } from "../../../types";
import { titlesMatch } from "../../../utils/videoUtils";
import { Tooltip } from "../../ui/Tooltip";
import { iconSizes } from "../../ui/iconSizes";
import { PlaylistEpisodeRow } from "./PlaylistEpisodeRow";

export type VideoFilter = "all" | "mismatch" | "needs-thumb" | "synced";

export type SortColumn = "video" | "source" | "episode" | "order" | "status";
export type SortDirection = "asc" | "desc";

export interface ColumnSortState {
  readonly column: SortColumn;
  readonly direction: SortDirection;
}

export interface PlaylistEpisodeTableProps {
  readonly videos: readonly backend.CatalogVideoDraft[];
  readonly episodes: Readonly<Record<string, number>>;
  readonly onEpisodeChange: (videoId: string, episode: number) => void;
  readonly batchItems?: readonly BatchItem[];
  readonly selectedVideoIds?: ReadonlySet<string>;
  readonly onSelectionChange?: (nextSelected: Set<string>) => void;
  readonly previewVideoId?: string | null;
  readonly onSelectPreviewVideo?: (videoId: string) => void;
  readonly onUpdateSingleVideo?: (videoId: string) => void;
  readonly isBatchRunning?: boolean;
  readonly isAssetsReady?: boolean;
  readonly onSyncVideoFromTitle?: (videoId: string) => void;
  readonly onSyncAllFromTitle?: () => void;
  readonly chronologyIssueIds?: ReadonlySet<string>;
  readonly isClipPlaylist?: boolean;
  readonly onResolveDuplicate?: (episode: number) => void;
  readonly onFixTitleMismatch?: (video: backend.CatalogVideoDraft) => void;
}

export function isVideoThumbnailSynced(
  video: backend.CatalogVideoDraft,
  assignedEpisode?: number,
  batchItem?: BatchItem
): boolean {
  const currentAssigned = assignedEpisode ?? (video.episode > 0 ? video.episode : 0);
  const recordedEpisode = batchItem?.thumbnailEpisode ?? video.thumbnailEpisode ?? 0;

  if (recordedEpisode > 0 && currentAssigned > 0 && recordedEpisode !== currentAssigned) {
    return false;
  }

  return (
    (batchItem?.thumbnailUpdatedAt ?? video.thumbnailUpdatedAt ?? 0) > 0 ||
    batchItem?.status === "done"
  );
}

interface SortableHeaderProps {
  readonly column: SortColumn;
  readonly label: string;
  readonly activeColumn?: SortColumn;
  readonly direction?: SortDirection;
  readonly className?: string;
  readonly onSort: (col: SortColumn) => void;
}

const SortableHeader: FC<SortableHeaderProps> = ({
  column,
  label,
  activeColumn,
  direction,
  className = "",
  onSort,
}) => {
  const isActive = activeColumn === column;
  const isLeftAligned = className.includes("text-left");
  return (
    <th
      scope="col"
      aria-sort={isActive ? (direction === "asc" ? "ascending" : "descending") : "none"}
      className={`py-2.5 px-3 font-semibold text-xs text-text-secondary ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={`inline-flex items-center gap-1.5 w-full rounded px-1 py-0.5 cursor-pointer select-none transition-colors duration-150 motion-reduce:transition-none hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated ${
          isLeftAligned ? "justify-start" : "justify-center"
        } ${isActive ? "text-text-primary" : ""}`}
      >
        <span>{label}</span>
        {isActive ? (
          direction === "asc" ? (
            <ArrowUp
              size={iconSizes.metadata}
              className="text-accent shrink-0"
              aria-hidden="true"
            />
          ) : (
            <ArrowDown
              size={iconSizes.metadata}
              className="text-accent shrink-0"
              aria-hidden="true"
            />
          )
        ) : (
          <ArrowUpDown
            size={iconSizes.metadata}
            className="text-text-muted shrink-0"
            aria-hidden="true"
          />
        )}
      </button>
    </th>
  );
};

export const PlaylistEpisodeTable: FC<PlaylistEpisodeTableProps> = ({
  videos,
  episodes,
  onEpisodeChange,
  batchItems = [],
  selectedVideoIds,
  onSelectionChange,
  previewVideoId,
  onSelectPreviewVideo,
  onUpdateSingleVideo,
  isBatchRunning = false,
  isAssetsReady = true,
  onSyncVideoFromTitle,
  onSyncAllFromTitle,
  chronologyIssueIds,
  isClipPlaylist = false,
  onResolveDuplicate,
  onFixTitleMismatch,
}) => {
  const [filter, setFilter] = useState<VideoFilter>("all");
  const [sortState, setSortState] = useState<ColumnSortState | null>(null);

  const batchItemMap = useMemo(() => {
    const map = new Map<string, BatchItem>();
    for (const item of batchItems) {
      if (item && item.videoId) {
        map.set(item.videoId, item);
      }
    }
    return map;
  }, [batchItems]);

  const episodeCounts = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const ep of Object.values(episodes)) {
      if (ep > 0) {
        counts[ep] = (counts[ep] || 0) + 1;
      }
    }
    return counts;
  }, [episodes]);

  const mismatchCount = useMemo(() => {
    let count = 0;
    for (const vid of videos) {
      const titleEp = vid.titleEpisode ?? 0;
      const assigned = episodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
      const isEpMismatch = !isClipPlaylist && titleEp > 0 && assigned !== titleEp;
      const isTitleMismatch = Boolean(
        vid.localFile && vid.localTitle && !titlesMatch(vid.title, vid.localTitle)
      );
      if (isEpMismatch || isTitleMismatch) {
        count++;
      }
    }
    return count;
  }, [videos, episodes, isClipPlaylist]);

  const { syncedCount, unsyncedCount } = useMemo(() => {
    let synced = 0;
    for (const vid of videos) {
      const assigned = episodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
      if (isVideoThumbnailSynced(vid, assigned, batchItemMap.get(vid.videoId))) {
        synced++;
      }
    }
    return { syncedCount: synced, unsyncedCount: videos.length - synced };
  }, [videos, episodes, batchItemMap]);

  const filteredVideos = useMemo(() => {
    if (filter === "all") return videos;
    if (filter === "mismatch") {
      return videos.filter((vid) => {
        const titleEp = vid.titleEpisode ?? 0;
        const assigned = episodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
        const isEpMismatch = !isClipPlaylist && titleEp > 0 && assigned !== titleEp;
        const isTitleMismatch = Boolean(
          vid.localFile && vid.localTitle && !titlesMatch(vid.title, vid.localTitle)
        );
        return isEpMismatch || isTitleMismatch;
      });
    }
    return videos.filter((vid) => {
      const assigned = episodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
      const isSynced = isVideoThumbnailSynced(vid, assigned, batchItemMap.get(vid.videoId));
      return filter === "synced" ? isSynced : !isSynced;
    });
  }, [videos, filter, batchItemMap, episodes, isClipPlaylist]);

  const sortedVideos = useMemo(() => {
    if (!sortState) return filteredVideos;

    const { column, direction } = sortState;
    const mult = direction === "asc" ? 1 : -1;

    return [...filteredVideos].sort((a, b) => {
      if (column === "video") {
        const cmp = a.title.localeCompare(b.title);
        return cmp !== 0 ? cmp * mult : a.position - b.position;
      }
      if (column === "source") {
        const srcA = a.source || "";
        const srcB = b.source || "";
        const cmp = srcA.localeCompare(srcB);
        return cmp !== 0 ? cmp * mult : a.position - b.position;
      }
      if (column === "episode") {
        const epA = episodes[a.videoId] ?? (a.episode > 0 ? a.episode : 0);
        const epB = episodes[b.videoId] ?? (b.episode > 0 ? b.episode : 0);
        if (epA !== epB) {
          return (epA - epB) * mult;
        }
        return a.position - b.position;
      }
      if (column === "order") {
        return (a.position - b.position) * mult;
      }
      if (column === "status") {
        const getStatusPriority = (vid: backend.CatalogVideoDraft): number => {
          const assigned = episodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
          const isDuplicate = !isClipPlaylist && assigned > 0 && (episodeCounts[assigned] || 0) > 1;
          const isInvalid = !isClipPlaylist && assigned <= 0;
          if (isDuplicate || isInvalid) return 1;
          if (!isClipPlaylist && chronologyIssueIds?.has(vid.videoId)) return 2;
          const isSynced = isVideoThumbnailSynced(vid, assigned, batchItemMap.get(vid.videoId));
          if (!isSynced) return 3;
          return 4;
        };
        const pA = getStatusPriority(a);
        const pB = getStatusPriority(b);
        return pA !== pB ? (pA - pB) * mult : a.position - b.position;
      }
      return 0;
    });
  }, [filteredVideos, sortState, episodes, episodeCounts, chronologyIssueIds, batchItemMap, isClipPlaylist]);

  const handleToggleSort = (column: SortColumn) => {
    setSortState((prev) => {
      if (prev?.column === column) {
        if (prev.direction === "asc") {
          return { column, direction: "desc" };
        }
        return null;
      }
      return { column, direction: "asc" };
    });
  };

  const allFilteredSelected = useMemo(() => {
    if (!selectedVideoIds || sortedVideos.length === 0) return false;
    return sortedVideos.every((vid) => selectedVideoIds.has(vid.videoId));
  }, [sortedVideos, selectedVideoIds]);

  const handleToggleAllFiltered = () => {
    if (!onSelectionChange) return;
    const next = new Set(selectedVideoIds ? Array.from(selectedVideoIds) : []);
    if (allFilteredSelected) {
      for (const vid of sortedVideos) {
        next.delete(vid.videoId);
      }
    } else {
      for (const vid of sortedVideos) {
        next.add(vid.videoId);
      }
    }
    onSelectionChange(next);
  };

  const handleToggleVideo = (videoId: string) => {
    if (!onSelectionChange) return;
    const next = new Set(selectedVideoIds ? Array.from(selectedVideoIds) : []);
    if (next.has(videoId)) {
      next.delete(videoId);
    } else {
      next.add(videoId);
    }
    onSelectionChange(next);
  };

  const handleSelectUnsynced = () => {
    if (!onSelectionChange) return;
    const next = new Set<string>();
    for (const vid of videos) {
      const assigned = episodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
      if (!isVideoThumbnailSynced(vid, assigned, batchItemMap.get(vid.videoId))) {
        next.add(vid.videoId);
      }
    }
    onSelectionChange(next);
  };

  const handleSelectNext50Unsynced = () => {
    if (!onSelectionChange) return;
    const next = new Set(selectedVideoIds ? Array.from(selectedVideoIds) : []);
    let added = 0;
    for (const vid of videos) {
      const assigned = episodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
      if (!isVideoThumbnailSynced(vid, assigned, batchItemMap.get(vid.videoId)) && !next.has(vid.videoId)) {
        next.add(vid.videoId);
        added++;
        if (added >= 50) break;
      }
    }
    onSelectionChange(next);
  };

  const handleClearSelection = () => {
    onSelectionChange?.(new Set());
  };

  return (
    <div className="border border-border-subtle rounded-xl overflow-hidden bg-surface min-w-0">
      {/* Table Toolbar */}
      <div className="p-3 border-b border-border-subtle bg-elevated/40 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* Status Filters */}
          <div
            role="group"
            aria-label="Filter playlist videos"
            className="inline-flex flex-wrap rounded-lg border border-border-subtle bg-base p-0.5 gap-0.5"
          >
            <button
              type="button"
              aria-pressed={filter === "all"}
              onClick={() => setFilter("all")}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                filter === "all"
                  ? "bg-elevated text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              All <span className="font-mono tabular-nums">({videos.length})</span>
            </button>
            <button
              type="button"
              aria-pressed={filter === "mismatch"}
              onClick={() => setFilter("mismatch")}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                filter === "mismatch"
                  ? "bg-elevated text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Mismatch <span className="font-mono tabular-nums">({mismatchCount})</span>
            </button>
            <button
              type="button"
              aria-pressed={filter === "needs-thumb"}
              onClick={() => setFilter("needs-thumb")}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                filter === "needs-thumb"
                  ? "bg-elevated text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Needs thumbnail <span className="font-mono tabular-nums">({unsyncedCount})</span>
            </button>
            <button
              type="button"
              aria-pressed={filter === "synced"}
              onClick={() => setFilter("synced")}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                filter === "synced"
                  ? "bg-elevated text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Synced <span className="font-mono tabular-nums">({syncedCount})</span>
            </button>
          </div>

          {/* Quick Selection Helpers */}
          {onSelectionChange && (
            <div className="flex flex-wrap items-center gap-1.5 pl-2 border-l border-border-subtle">
              <Tooltip label="Select all videos that need a thumbnail">
                <button
                  type="button"
                  onClick={handleSelectUnsynced}
                  disabled={unsyncedCount === 0 || isBatchRunning}
                  className="btn btn-secondary btn-sm"
                >
                  Select unsynced
                </button>
              </Tooltip>
              {unsyncedCount > 50 && (
                <Tooltip label="Select up to 50 unsynced videos to stay within standard daily quota">
                  <button
                    type="button"
                    onClick={handleSelectNext50Unsynced}
                    disabled={isBatchRunning}
                    className="btn btn-secondary btn-sm"
                  >
                    Select next 50
                  </button>
                </Tooltip>
              )}
              {selectedVideoIds && selectedVideoIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  disabled={isBatchRunning}
                  className="btn btn-ghost btn-sm"
                >
                  Clear <span className="font-mono tabular-nums">({selectedVideoIds.size})</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Episode Actions */}
        {onSyncAllFromTitle && !isClipPlaylist && (
          <div className="flex items-center gap-2">
            <Tooltip label="Synchronize all edited episodes with parsed title episode numbers">
              <button
                type="button"
                onClick={onSyncAllFromTitle}
                disabled={mismatchCount === 0 || isBatchRunning}
                className="btn btn-sm bg-accent/15 hover:enabled:bg-accent/25 border border-accent/40 text-accent"
              >
                <RefreshCw size={iconSizes.metadata} aria-hidden="true" />
                <span>
                  Sync all from title <span className="font-mono tabular-nums">({mismatchCount})</span>
                </span>
              </button>
            </Tooltip>
          </div>
        )}
      </div>

      {/* Table Container */}
      <div
        data-testid="episode-table-scroll"
        className="overflow-x-auto max-h-[clamp(320px,calc(100dvh-28rem),1100px)] min-h-0 overflow-y-auto custom-scrollbar"
      >
        <table className={`w-full text-left text-xs ${isClipPlaylist ? "min-w-[680px]" : "min-w-[1120px]"} table-fixed`}>
          <thead className="sticky top-0 bg-elevated/95 backdrop-blur-xs text-text-secondary border-b border-border-subtle z-10">
            <tr>
              {onSelectionChange && (
                <th scope="col" className="py-2.5 px-3 w-11 min-w-11 max-w-11 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all filtered videos"
                    checked={allFilteredSelected}
                    onChange={handleToggleAllFiltered}
                    disabled={sortedVideos.length === 0 || isBatchRunning}
                    className="rounded border-border-subtle text-accent bg-elevated cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated disabled:opacity-40 disabled:cursor-not-allowed"
                  />
                </th>
              )}
              <th scope="col" className="py-2.5 px-3 font-semibold text-xs w-24 min-w-24">
                Preview
              </th>
              <SortableHeader
                column="video"
                label="Video"
                activeColumn={sortState?.column}
                direction={sortState?.direction}
                className="px-4 min-w-[240px] text-left"
                onSort={handleToggleSort}
              />
              {!isClipPlaylist && (
                <>
                  <SortableHeader
                    column="source"
                    label="Source"
                    activeColumn={sortState?.column}
                    direction={sortState?.direction}
                    className="w-28 min-w-28 text-center"
                    onSort={handleToggleSort}
                  />
                  <SortableHeader
                    column="episode"
                    label="Episode"
                    activeColumn={sortState?.column}
                    direction={sortState?.direction}
                    className="w-64 min-w-64 text-center"
                    onSort={handleToggleSort}
                  />
                  <SortableHeader
                    column="order"
                    label="Order"
                    activeColumn={sortState?.column}
                    direction={sortState?.direction}
                    className="w-36 min-w-36 text-center"
                    onSort={handleToggleSort}
                  />
                </>
              )}
              <SortableHeader
                column="status"
                label="Status"
                activeColumn={sortState?.column}
                direction={sortState?.direction}
                className="w-40 min-w-40 text-center"
                onSort={handleToggleSort}
              />
              <th scope="col" className="py-2.5 px-3 font-semibold text-xs w-32 min-w-32 text-right">
                Thumbnail
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle/50">
            {sortedVideos.length === 0 ? (
              <tr>
                <td
                  colSpan={onSelectionChange ? (isClipPlaylist ? 5 : 8) : (isClipPlaylist ? 4 : 7)}
                  className="py-12 px-4 text-center text-xs text-text-muted"
                >
                  <div className="flex flex-col items-center gap-2">
                    <p>No videos match the selected filter.</p>
                    {filter !== "all" && (
                      <button
                        type="button"
                        onClick={() => setFilter("all")}
                        className="btn btn-secondary btn-sm"
                      >
                        Show all videos
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              sortedVideos.map((vid) => {
                const assigned = episodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
                const isDuplicate = !isClipPlaylist && assigned > 0 && (episodeCounts[assigned] || 0) > 1;
                const isInvalid = !isClipPlaylist && assigned <= 0;
                const isSelected = selectedVideoIds?.has(vid.videoId) ?? false;
                const isPreviewActive = previewVideoId === vid.videoId;
                const isChronologyIssue = !isClipPlaylist && Boolean(
                  chronologyIssueIds ? chronologyIssueIds.has(vid.videoId) : vid.chronologyIssue
                );
                const bItem = batchItemMap.get(vid.videoId);

                return (
                  <PlaylistEpisodeRow
                    key={vid.videoId}
                    video={vid}
                    assignedEpisode={assigned}
                    isDuplicate={isDuplicate}
                    isInvalid={isInvalid}
                    isSelected={isSelected}
                    isPreviewActive={isPreviewActive}
                    isChronologyIssue={isChronologyIssue}
                    isClipPlaylist={isClipPlaylist}
                    isBatchRunning={isBatchRunning}
                    isAssetsReady={isAssetsReady}
                    batchItem={bItem}
                    onToggleSelect={onSelectionChange ? handleToggleVideo : undefined}
                    onSelectPreview={onSelectPreviewVideo}
                    onEpisodeChange={onEpisodeChange}
                    onSyncVideoFromTitle={onSyncVideoFromTitle}
                    onUpdateSingleVideo={onUpdateSingleVideo}
                    onResolveDuplicate={onResolveDuplicate}
                    onFixTitleMismatch={onFixTitleMismatch}
                  />
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
