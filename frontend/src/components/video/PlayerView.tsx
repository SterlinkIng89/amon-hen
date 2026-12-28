import React from "react";
import {
  ArrowLeft,
  ChevronsLeft,
  ChevronsRight,
  Film,
} from "lucide-react";
import { VideoFile, GameProfile } from "../../types";
import VideoPill from "./VideoPill";
import InlinePlayer from "./InlinePlayer";
import { QueueItem } from "../youtube/UploadQueue";
import { useAppStore } from "../../store/useAppStore";
import { useHasBackgroundEdit } from "../../store/editSaveQueue";
import { YouTubeTitleUpdateModal } from "../youtube/catalog/YouTubeTitleUpdateModal";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import {
  ApplySingleVideoTitleUpdate,
  LoadConfig,
} from "../../../wailsjs/go/backend/App";
import { backend } from "../../../wailsjs/go/models";
import { computeExpectedLocalTitle } from "../../utils/videoUtils";

interface PlayerViewProps {
  sortedVideos: VideoFile[];
  allVideos: VideoFile[];
  selectedVideo: VideoFile | null;
  selectedIndex: number;
  streamPort: number;
  listRef: React.RefObject<HTMLDivElement>;
  listRoot: HTMLElement | null;
  selectedPaths: string[];
  onGoTo: (index: number) => void;
  onVideoClick: (sortedIdx: number, e: React.MouseEvent) => void;
  onUploadTarget: (video: VideoFile) => void;
  onTagSaved?: () => void;
  onFilesDeleted?: () => void;
  onAddToQueue: (item: QueueItem) => void;
}

const STORAGE_LIST_COLLAPSED_KEY = "player_list_collapsed";

export default function PlayerView({
  sortedVideos,
  allVideos,
  selectedVideo,
  selectedIndex,
  streamPort,
  listRef,
  listRoot,
  selectedPaths,
  onGoTo,
  onVideoClick,
  onUploadTarget,
  onTagSaved,
  onFilesDeleted,
  onAddToQueue,
}: PlayerViewProps) {
  const { queue, setView } = useAppStore();
  const editingSelection = useHasBackgroundEdit(selectedVideo?.path ?? "");
  const [isListCollapsed, setIsListCollapsed] = React.useState<boolean>(
    () => localStorage.getItem(STORAGE_LIST_COLLAPSED_KEY) === "true",
  );

  React.useEffect(() => {
    localStorage.setItem(STORAGE_LIST_COLLAPSED_KEY, String(isListCollapsed));
  }, [isListCollapsed]);

  const [gameProfiles, setGameProfiles] = React.useState<
    Record<string, GameProfile>
  >({});

  React.useEffect(() => {
    LoadConfig()
      .then((cfg: { game_profiles?: Record<string, GameProfile> }) => {
        setGameProfiles(cfg.game_profiles || {});
      })
      .catch(() => {});
  }, []);

  const [mismatchModalVideo, setMismatchModalVideo] =
    React.useState<VideoFile | null>(null);
  const [isMismatchModalOpen, setIsMismatchModalOpen] = React.useState(false);
  const [isApplyingMismatch, setIsApplyingMismatch] = React.useState(false);
  const [mismatchResult, setMismatchResult] =
    React.useState<backend.CatalogTitleUpdateResult | null>(null);
  const [mismatchError, setMismatchError] = React.useState<string | null>(null);

  const handleFixTitleMismatch = React.useCallback((video: VideoFile) => {
    setMismatchModalVideo(video);
    setMismatchResult(null);
    setMismatchError(null);
    setIsMismatchModalOpen(true);
  }, []);

  const handleConfirmMismatchUpdate = React.useCallback(async () => {
    if (!mismatchModalVideo?.youtubeId) return;
    setIsApplyingMismatch(true);
    setMismatchError(null);
    try {
      const expectedTitle = computeExpectedLocalTitle(
        mismatchModalVideo,
        gameProfiles,
      );
      await ApplySingleVideoTitleUpdate(
        mismatchModalVideo.youtubeId,
        expectedTitle,
      );
      setMismatchResult(
        backend.CatalogTitleUpdateResult.createFrom({
          updated: [mismatchModalVideo.youtubeId],
          failed: {},
          skipped: [],
        }),
      );
      onTagSaved?.();
    } catch (err: unknown) {
      setMismatchError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsApplyingMismatch(false);
    }
  }, [mismatchModalVideo, gameProfiles, onTagSaved]);

  const mismatchChanges: backend.CatalogTitleChange[] = React.useMemo(() => {
    if (!mismatchModalVideo?.youtubeId) return [];
    const expectedTitle = computeExpectedLocalTitle(
      mismatchModalVideo,
      gameProfiles,
    );
    return [
      backend.CatalogTitleChange.createFrom({
        videoId: mismatchModalVideo.youtubeId,
        oldTitle:
          mismatchModalVideo.remoteYouTubeTitle ||
          mismatchModalVideo.youtubeTitle ||
          "",
        newTitle: expectedTitle,
        oldEpisode: mismatchModalVideo.episode || 0,
        newEpisode: mismatchModalVideo.episode || 0,
      }),
    ];
  }, [mismatchModalVideo, gameProfiles]);

  const uploadingProgressMap = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const item of queue) {
      if (item.status === "uploading") {
        map.set(item.videoPath, item.progress);
      }
    }
    return map;
  }, [queue]);

  const queuedPathsSet = React.useMemo(
    () =>
      new Set(
        queue
          .filter((item) => item.status === "pending")
          .map((item) => item.videoPath),
      ),
    [queue],
  );

  return (
    <div className="flex-1 flex overflow-hidden min-w-0">
      <aside
        aria-label="Video list"
        className={`${
          isListCollapsed
            ? "w-12 items-center py-3"
            : "w-[clamp(240px,20%,360px)]"
        } flex flex-col border-r border-border-subtle bg-surface shrink-0 min-w-0 overflow-hidden z-10 transition-[width] duration-200 motion-reduce:transition-none`}
      >
        {isListCollapsed ? (
          <div className="flex flex-col items-center gap-2">
            <Tooltip label="Back to Grid">
              <button
                type="button"
                onClick={() => setView("grid")}
                className="btn btn-ghost btn-sm h-8 w-8 p-0 text-text-secondary hover:text-text-primary motion-reduce:transition-none"
                aria-label="Back to Grid"
              >
                <ArrowLeft size={iconSizes.navigation} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip label="Expand video list">
              <button
                type="button"
                onClick={() => setIsListCollapsed(false)}
                className="btn btn-ghost btn-sm h-8 w-8 p-0 text-text-secondary hover:text-text-primary motion-reduce:transition-none"
                aria-label="Expand video list"
              >
                <ChevronsRight size={iconSizes.navigation} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border-subtle shrink-0">
              <button
                type="button"
                onClick={() => setView("grid")}
                className="btn btn-ghost btn-sm gap-1.5 min-w-0 text-text-secondary hover:text-text-primary motion-reduce:transition-none"
                aria-label="Back to Grid"
              >
                <ArrowLeft
                  size={iconSizes.navigation}
                  className="shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">Back to Grid</span>
              </button>
              <Tooltip label="Collapse video list">
                <button
                  type="button"
                  onClick={() => setIsListCollapsed(true)}
                  className="btn btn-ghost btn-sm h-7 w-7 p-0 text-text-secondary hover:text-text-primary motion-reduce:transition-none"
                  aria-label="Collapse video list"
                >
                  <ChevronsLeft size={iconSizes.navigation} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
            <div
              className="flex-1 overflow-y-auto overflow-x-hidden p-3 flex flex-col gap-2.5 custom-scrollbar"
              ref={listRef}
            >
              {sortedVideos.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-8 gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-md border border-border-subtle bg-elevated text-text-secondary">
                    <Film size={iconSizes.emphasis} aria-hidden="true" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <p className="text-sm font-medium text-text-primary">
                      No videos in this list
                    </p>
                    <p className="text-xs text-text-secondary leading-relaxed">
                      Adjust your active filters or return to the library grid.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setView("grid")}
                    className="btn btn-secondary btn-sm motion-reduce:transition-none"
                  >
                    <ArrowLeft size={iconSizes.metadata} aria-hidden="true" />
                    <span>Back to Grid</span>
                  </button>
                </div>
              ) : (
                sortedVideos.map((video, idx) => {
                  const isSelected = Boolean(
                    selectedVideo &&
                      video.path === selectedVideo.path &&
                      selectedPaths.length === 0,
                  );
                  return (
                    <div
                      key={video.path}
                      className={`rounded-md transition-colors duration-150 motion-reduce:transition-none ${
                        isSelected
                          ? "bg-accent/10 ring-1 ring-accent/40"
                          : ""
                      }`}
                    >
                      <VideoPill
                        video={video}
                        selected={isSelected}
                        multiSelected={selectedPaths.includes(video.path)}
                        viewMode="list"
                        compact={true}
                        onClick={(e) => onVideoClick(idx, e)}
                        onUpload={() => onUploadTarget(video)}
                        uploadProgress={uploadingProgressMap.get(video.path)}
                        gameProfiles={gameProfiles}
                        isQueued={queuedPathsSet.has(video.path)}
                        onFixTitleMismatch={handleFixTitleMismatch}
                      />
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </aside>
      <main className="flex-1 flex flex-col bg-base overflow-hidden relative min-w-0">
        {editingSelection ? (
          <div className="m-auto max-w-md p-6 text-center">
            <h2 className="text-sm font-medium text-text-primary">Background edit</h2>
            <p className="mt-2 text-sm leading-relaxed text-text-secondary">
              Choose another recording while this edit is in the queue.
            </p>
            <button type="button" onClick={() => setView("grid")}
              className="btn btn-secondary btn-sm mt-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Browse library
            </button>
          </div>
        ) : selectedVideo ? (
          (() => {
            const currentFilteredIdx = sortedVideos.findIndex(
              (v) => v.path === selectedVideo.path,
            );

            const handlePrev = () => {
              if (currentFilteredIdx > 0) {
                const prevVideo = sortedVideos[currentFilteredIdx - 1];
                const sortedIdx = allVideos.findIndex(
                  (v) => v.path === prevVideo.path,
                );
                if (sortedIdx !== -1) onGoTo(sortedIdx);
              }
            };

            const handleNext = () => {
              if (
                currentFilteredIdx >= 0 &&
                currentFilteredIdx < sortedVideos.length - 1
              ) {
                const nextVideo = sortedVideos[currentFilteredIdx + 1];
                const sortedIdx = allVideos.findIndex(
                  (v) => v.path === nextVideo.path,
                );
                if (sortedIdx !== -1) onGoTo(sortedIdx);
              }
            };

            return (
              <InlinePlayer
                video={selectedVideo}
                streamPort={streamPort}
                selectedPaths={selectedPaths}
                onPrev={currentFilteredIdx > 0 ? handlePrev : null}
                onNext={
                  currentFilteredIdx >= 0 &&
                  currentFilteredIdx < sortedVideos.length - 1
                    ? handleNext
                    : null
                }
                onAddToQueue={onAddToQueue}
                onTagSaved={onTagSaved}
                onDelete={onFilesDeleted}
                onFixTitleMismatch={() => handleFixTitleMismatch(selectedVideo)}
                gameProfiles={gameProfiles}
              />
            );
          })()
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-md border border-border-subtle bg-surface text-text-secondary">
              <Film size={iconSizes.large} aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1 max-w-sm">
              <p className="text-base font-medium text-text-primary">
                Select a video
              </p>
              <p className="text-xs text-text-secondary leading-relaxed">
                {sortedVideos.length === 0
                  ? "No videos match the current list. Return to the grid to adjust filters."
                  : "Choose a video from the list to play it or edit its metadata."}
              </p>
            </div>
            {sortedVideos.length === 0 && (
              <button
                type="button"
                onClick={() => setView("grid")}
                className="btn btn-secondary btn-sm motion-reduce:transition-none"
              >
                <ArrowLeft size={iconSizes.metadata} aria-hidden="true" />
                <span>Back to Grid</span>
              </button>
            )}
          </div>
        )}
      </main>

      <YouTubeTitleUpdateModal
        isOpen={isMismatchModalOpen}
        changes={mismatchChanges}
        title="Correct video title"
        description="Update video title on YouTube to match local recording date."
        confirmLabel="Apply corrected title"
        isApplying={isApplyingMismatch}
        result={mismatchResult}
        error={mismatchError}
        onConfirm={() => void handleConfirmMismatchUpdate()}
        onClose={() => {
          setIsMismatchModalOpen(false);
          setMismatchModalVideo(null);
          setMismatchResult(null);
          setMismatchError(null);
        }}
      />
    </div>
  );
}
