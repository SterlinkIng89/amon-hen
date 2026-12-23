import React, { useState, useEffect, useMemo } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  Film,
  FolderPlus,
  Minus,
  RefreshCw,
  RotateCcw,
  SearchX,
} from "lucide-react";
import {
  VideoFile,
  VideoGroup,
  GameProfile,
  SortMode,
  LibraryGroupMode,
  CardDensity,
  CARD_DENSITY_CLASSES,
} from "../../types";
import VideoPill from "./VideoPill";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import { useAppStore } from "../../store/useAppStore";
import { formatSize } from "../../utils/videoUtils";
import { LoadConfig } from "../../../wailsjs/go/backend/App";
import type { backend } from "../../../wailsjs/go/models";


interface VideoGridProps {
  folders: string[];
  activeFolders: string[];
  groups: VideoGroup[];
  allVideos: VideoFile[]; // unfiltered, for stats
  sortedVideos: VideoFile[]; // already sorted by Dashboard
  sortMode: SortMode;
  groupMode?: LibraryGroupMode;
  readonly cardDensity?: CardDensity;
  selectedPaths: string[];
  onOpenVideo: (sortedIdx: number, e: React.MouseEvent) => void;
  onSelectToggle?: (sortedIdx: number) => void;
  readonly onSelectGroup?: (paths: string[], select: boolean) => void;
  onUploadTarget: (video: VideoFile) => void;
  readonly onQuickQueue?: (video: VideoFile) => void;
  readonly onOpenInExplorer?: (video: VideoFile) => void;
  readonly exportedPendingPaths?: Set<string>;
  readonly analysisRows?: ReadonlyMap<string, backend.AnalysisRow>;
  readonly scanning?: boolean;
  readonly onAddFolder?: () => void;
  readonly onRescan?: () => void;
  readonly onResetFilters?: () => void;
}

const SORT_LABELS: Record<SortMode, string> = {
  date: "Date",
  name: "Name",
  size: "Size",
  duration: "Duration",
  episode: "Episode",
};

interface EmptyStateProps {
  readonly foldersCount: number;
  readonly totalVideosCount: number;
  readonly scanning: boolean;
  readonly onAddFolder?: () => void;
  readonly onRescan?: () => void;
  readonly onResetFilters?: () => void;
}

type EmptyStateKind = "scanning" | "no-folders" | "no-videos" | "filtered-empty";

function resolveEmptyStateKind(
  scanning: boolean,
  foldersCount: number,
  totalVideosCount: number,
): EmptyStateKind {
  if (scanning) return "scanning";
  if (foldersCount === 0) return "no-folders";
  if (totalVideosCount === 0) return "no-videos";
  return "filtered-empty";
}

function EmptyState({
  foldersCount,
  totalVideosCount,
  scanning,
  onAddFolder,
  onRescan,
  onResetFilters,
}: EmptyStateProps) {
  const kind = resolveEmptyStateKind(scanning, foldersCount, totalVideosCount);

  if (kind === "scanning") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex-1 flex flex-col items-center justify-center gap-4 py-16 px-8"
      >
        <div className="w-16 h-16 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center">
          <RefreshCw
            size={iconSizes.large}
            className="text-info animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        </div>
        <div className="text-center flex flex-col gap-1.5 max-w-sm break-words">
          <p className="text-text-primary font-semibold text-base">
            Scanning folders...
          </p>
          <p className="text-text-secondary text-sm leading-relaxed">
            Looking for recordings in your configured library folders.
          </p>
        </div>
      </div>
    );
  }

  const config: Record<
    Exclude<EmptyStateKind, "scanning">,
    {
      readonly icon: React.ReactNode;
      readonly heading: string;
      readonly description: React.ReactNode;
      readonly actions: React.ReactNode;
    }
  > = {
    "no-folders": {
      icon: (
        <FolderPlus
          size={iconSizes.large}
          className="text-text-secondary"
          aria-hidden="true"
        />
      ),
      heading: "No folders added",
      description: "Add a folder to start managing and uploading your videos.",
      actions: onAddFolder ? (
        <button
          type="button"
          onClick={onAddFolder}
          className="btn btn-primary btn-sm"
        >
          <FolderPlus size={iconSizes.action} aria-hidden="true" />
          Add folder
        </button>
      ) : null,
    },
    "no-videos": {
      icon: (
        <Film
          size={iconSizes.large}
          className="text-text-secondary"
          aria-hidden="true"
        />
      ),
      heading: "No videos found",
      description:
        "Your configured folders do not contain any recordings yet. Rescan after adding files or add another folder.",
      actions: (
        <>
          {onRescan && (
            <button
              type="button"
              onClick={onRescan}
              className="btn btn-primary btn-sm"
            >
              <RefreshCw size={iconSizes.action} aria-hidden="true" />
              Rescan
            </button>
          )}
          {onAddFolder && (
            <button
              type="button"
              onClick={onAddFolder}
              className="btn btn-secondary btn-sm"
            >
              <FolderPlus size={iconSizes.action} aria-hidden="true" />
              Add folder
            </button>
          )}
        </>
      ),
    },
    "filtered-empty": {
      icon: (
        <SearchX
          size={iconSizes.large}
          className="text-text-secondary"
          aria-hidden="true"
        />
      ),
      heading: "No matching videos",
      description: (
        <>
          Active search or filters are hiding all{" "}
          <span className="tabular-nums font-medium text-text-primary">
            {totalVideosCount}
          </span>{" "}
          video{totalVideosCount !== 1 ? "s" : ""}.
        </>
      ),
      actions: onResetFilters ? (
        <button
          type="button"
          onClick={onResetFilters}
          className="btn btn-primary btn-sm"
        >
          <RotateCcw size={iconSizes.action} aria-hidden="true" />
          Reset filters
        </button>
      ) : null,
    },
  };

  const { icon, heading, description, actions } = config[kind];

  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-5 py-16 px-8">
      <div className="w-16 h-16 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center">
        {icon}
      </div>

      <div className="text-center flex flex-col gap-1.5 max-w-sm break-words">
        <p className="text-text-primary font-semibold text-base">{heading}</p>
        <p className="text-text-secondary text-sm leading-relaxed">
          {description}
        </p>
      </div>

      {actions && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}

interface GroupHeaderProps {
  readonly group: VideoGroup;
  readonly selectedCount: number;
  readonly allSelected: boolean;
  readonly partiallySelected: boolean;
  readonly collapsed: boolean;
  readonly onToggleSelectGroup: () => void;
  readonly onToggleCollapse: () => void;
}

/** Date group section header — checkbox + pill label + video count + group size + collapse toggle */
function GroupHeader({
  group,
  selectedCount,
  allSelected,
  partiallySelected,
  collapsed,
  onToggleSelectGroup,
  onToggleCollapse,
}: GroupHeaderProps) {
  const groupSize = group.videos.reduce((acc, v) => acc + v.size, 0);
  const checkboxState = allSelected
    ? "true"
    : partiallySelected
      ? "mixed"
      : "false";

  return (
    <div className="flex items-center gap-3 mb-4 min-w-0">
      {/* Group selection checkbox */}
      <Tooltip label={allSelected ? "Deselect group" : "Select group"}>
        <button
          type="button"
          role="checkbox"
          aria-checked={checkboxState}
          onClick={onToggleSelectGroup}
          aria-label={`Select all videos in ${group.label}`}
          className={`w-5 h-5 rounded border flex items-center justify-center transition-colors duration-150 motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
            allSelected || partiallySelected
              ? "bg-accent border-accent text-accent-foreground"
              : "bg-elevated border-border-subtle text-transparent hover:border-border-medium"
          }`}
        >
          {allSelected ? (
            <Check
              size={iconSizes.metadata}
              strokeWidth={2.5}
              aria-hidden="true"
            />
          ) : partiallySelected ? (
            <Minus
              size={iconSizes.metadata}
              strokeWidth={2.5}
              aria-hidden="true"
            />
          ) : null}
        </button>
      </Tooltip>

      {/* Date pill */}
      <div className="flex items-center gap-2 bg-elevated border border-border-subtle rounded-full px-3 py-0.5 min-w-0 max-w-[320px]">
        <Calendar
          size={iconSizes.metadata}
          className="text-accent shrink-0"
          aria-hidden="true"
        />
        <span className="font-bold text-text-primary text-[13px] truncate">
          {group.label}
        </span>
      </div>

      {/* Count badge */}
      <span className="text-xs text-text-secondary font-semibold tabular-nums bg-elevated/80 border border-border-subtle px-2 py-0.5 rounded-full shrink-0">
        {selectedCount > 0
          ? `${selectedCount}/${group.videos.length} selected`
          : `${group.videos.length} video${group.videos.length !== 1 ? "s" : ""}`}
      </span>

      {/* Group size badge */}
      <span className="text-xs text-text-secondary font-medium tabular-nums bg-elevated/50 border border-border-subtle px-2 py-0.5 rounded-full shrink-0">
        {formatSize(groupSize)}
      </span>

      {/* Collapse / Expand toggle button */}
      <Tooltip label={collapsed ? "Expand group" : "Collapse group"}>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={
            collapsed ? `Expand ${group.label}` : `Collapse ${group.label}`
          }
          aria-expanded={!collapsed}
          className="flex items-center justify-center w-6 h-6 rounded-md text-text-secondary hover:text-text-primary hover:bg-elevated/80 transition-colors duration-150 motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base"
        >
          <ChevronDown
            size={iconSizes.metadata}
            aria-hidden="true"
            className={`transition-transform duration-150 motion-reduce:transition-none ${
              collapsed ? "-rotate-90" : "rotate-0"
            }`}
          />
        </button>
      </Tooltip>

      {/* Gradient divider */}
      <div
        className="flex-1 min-w-0 h-px"
        style={{
          background:
            "linear-gradient(to right, rgba(255,255,255,0.07) 0%, transparent 100%)",
        }}
      />
    </div>
  );
}

export default function VideoGrid({
  folders,
  activeFolders,
  groups,
  allVideos,
  sortedVideos,
  sortMode,
  groupMode: propGroupMode,
  cardDensity: propCardDensity,
  selectedPaths,
  onOpenVideo,
  onSelectToggle,
  onSelectGroup,
  onUploadTarget,
  onQuickQueue,
  onOpenInExplorer,
  exportedPendingPaths,
  analysisRows,
  scanning = false,
  onAddFolder,
  onRescan,
  onResetFilters,
}: VideoGridProps) {
  const {
    queue,
    groupMode: storeGroupMode,
    cardDensity: storeCardDensity,
  } = useAppStore();
  const effectiveGroupMode = propGroupMode ?? storeGroupMode ?? "date";
  const effectiveCardDensity = propCardDensity ?? storeCardDensity ?? "default";
  const densityClass =
    CARD_DENSITY_CLASSES[effectiveCardDensity] ?? CARD_DENSITY_CLASSES.default;
  const useGroups = effectiveGroupMode !== "none" && groups.length > 0;
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});

  const handleToggleCollapse = (dateKey: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [dateKey]: !prev[dateKey],
    }));
  };

  const uploadingProgressMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of queue) {
      if (item.status === "uploading") {
        map.set(item.videoPath, item.progress);
      }
    }
    return map;
  }, [queue]);

  const queuedPathsSet = useMemo(
    () =>
      new Set(
        queue
          .filter((item) => item.status === "pending")
          .map((item) => item.videoPath),
      ),
    [queue],
  );

  const sortedIdxMap = useMemo(() => {
    const map = new Map<string, number>();
    sortedVideos.forEach((v, i) => map.set(v.path, i));
    return map;
  }, [sortedVideos]);

  const selectedPathsSet = useMemo(
    () => new Set(selectedPaths),
    [selectedPaths],
  );

  const [gameProfiles, setGameProfiles] = useState<Record<string, GameProfile>>(
    {},
  );
  useEffect(() => {
    LoadConfig()
      .then((cfg) => {
        setGameProfiles(cfg.game_profiles || {});
      })
      .catch(() => {});
  }, []);

  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-base relative">
      {sortedVideos.length === 0 ? (
        <EmptyState
          foldersCount={folders.length}
          totalVideosCount={allVideos.length}
          scanning={scanning}
          onAddFolder={onAddFolder}
          onRescan={onRescan}
          onResetFilters={onResetFilters}
        />
      ) : (
        <div
          className="desktop-frame flex-1 overflow-y-auto pt-5 pb-10"
          data-scroll-layer
        >
          {useGroups ? (
            /* Date-grouped layout */
            groups.map((group) => {
              const groupPaths = group.videos.map((v) => v.path);
              const selectedCount = group.videos.reduce(
                (count, v) => (selectedPathsSet.has(v.path) ? count + 1 : count),
                0,
              );
              const allSelected =
                group.videos.length > 0 && selectedCount === group.videos.length;
              const partiallySelected =
                selectedCount > 0 && selectedCount < group.videos.length;
              const collapsed = Boolean(collapsedGroups[group.dateKey]);

              return (
                <section key={group.dateKey} className="mb-8 last:mb-0">
                  <GroupHeader
                    group={group}
                    selectedCount={selectedCount}
                    allSelected={allSelected}
                    partiallySelected={partiallySelected}
                    collapsed={collapsed}
                    onToggleSelectGroup={() =>
                      onSelectGroup?.(groupPaths, !allSelected)
                    }
                    onToggleCollapse={() => handleToggleCollapse(group.dateKey)}
                  />
                  {!collapsed && (
                    <div className={`grid ${densityClass}`}>
                      {group.videos.map((video) => {
                        const sortedIdx = sortedIdxMap.get(video.path) ?? -1;
                        const isSelected = selectedPathsSet.has(video.path);
                        return (
                          <VideoPill
                            key={video.path}
                            video={video}
                            selected={isSelected}
                            multiSelected={isSelected}
                            onClick={(e) => onOpenVideo(sortedIdx, e)}
                            onSelectToggle={
                              onSelectToggle
                                ? () => onSelectToggle(sortedIdx)
                                : undefined
                            }
                            onUpload={() => onUploadTarget(video)}
                            onQuickQueue={
                              onQuickQueue ? () => onQuickQueue(video) : undefined
                            }
                            onOpenInExplorer={
                              onOpenInExplorer
                                ? () => onOpenInExplorer(video)
                                : undefined
                            }
                            uploadProgress={uploadingProgressMap.get(video.path)}
                            gameProfiles={gameProfiles}
                            isQueued={queuedPathsSet.has(video.path)}
                            isExportedPending={exportedPendingPaths?.has(video.path)}
                            analysis={analysisRows?.get(video.path)}
                          />
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })
          ) : (
            /* Flat layout for name/size sort */
            <div className={`grid ${densityClass}`}>
              {sortedVideos.map((video, idx) => {
                const isSelected = selectedPathsSet.has(video.path);
                return (
                  <VideoPill
                    key={video.path}
                    video={video}
                    selected={isSelected}
                    multiSelected={isSelected}
                    onClick={(e) => onOpenVideo(idx, e)}
                    onSelectToggle={
                      onSelectToggle ? () => onSelectToggle(idx) : undefined
                    }
                    onUpload={() => onUploadTarget(video)}
                    onQuickQueue={
                      onQuickQueue ? () => onQuickQueue(video) : undefined
                    }
                    onOpenInExplorer={
                      onOpenInExplorer
                        ? () => onOpenInExplorer(video)
                        : undefined
                    }
                    uploadProgress={uploadingProgressMap.get(video.path)}
                    gameProfiles={gameProfiles}
                    isQueued={queuedPathsSet.has(video.path)}
                    isExportedPending={exportedPendingPaths?.has(video.path)}
                    analysis={analysisRows?.get(video.path)}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
