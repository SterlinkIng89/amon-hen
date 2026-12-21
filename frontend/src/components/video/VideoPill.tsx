import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Ellipsis,
  ExternalLink,
  FolderOpen,
  Gamepad2,
  Pencil,
  Play,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { YTVideo, VideoFile, GameProfile } from "../../types";
import {
  extractDatePart,
  formatSize,
  formatDuration,
  getVideoTitleSegments,
  computeExpectedLocalTitle,
  isVideoTitleMismatched,
} from "../../utils/videoUtils";
import { useWatchedProgress } from "../../hooks/useWatchedProgress";
import { RecordingFavoriteButton } from "./RecordingFavoriteButton";
import { getTagColor } from "../../utils/tagColors";
import { useInView } from "../../hooks/useInView";
import { useAppStore } from "../../store/useAppStore";
import { useCustomThumbnail } from "../../hooks/useCustomThumbnail";
import { cleanThumbnailUrl } from "../../utils/thumbnailGenerator";
import {
  enqueueThumb,
  enqueueDuration,
  enqueuePreview,
  getCachedThumb,
  setCachedThumb,
  getCachedDuration,
  setCachedDuration,
  getCachedPreview,
  setCachedPreview,
} from "../../hooks/useThumbnailQueue";
import {
  GetThumbnail,
  GetVideoPreview,
  GetVideoDuration,
} from "../../../wailsjs/go/backend/App";
import { BrowserOpenURL } from "../../../wailsjs/runtime/runtime";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import VideoStatusBadge from "../youtube/VideoStatusBadge";
import {
  VideoActionMenu,
  type VideoActionMenuAnchor,
  type VideoActionMenuItem,
} from "./VideoActionMenu";

export interface VideoPillProps {
  video: YTVideo | VideoFile;
  selected?: boolean;
  multiSelected?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onUpload?: () => void;
  onUpdate?: () => void;
  viewMode?: "grid" | "list";
  compact?: boolean;
  uploadProgress?: number; // 0-100 while uploading, undefined otherwise
  uploadSpeed?: number; // bytes per second while uploading
  readOnlyThumbnail?: boolean;
  gameProfiles?: Record<string, GameProfile>;
  onThumbLoaded?: (url: string) => void;
  onSelectToggle?: (e: React.MouseEvent) => void;
  duplicateCount?: number;
  onDelete?: () => void;
  readonly isQueued?: boolean;
  readonly isExportedPending?: boolean;
  readonly onQuickQueue?: () => void;
  readonly onOpenInExplorer?: () => void;
  readonly onEdit?: () => void;
  readonly onFixTitleMismatch?: (video: VideoFile) => void;
}

function VideoPillComponent({
  video,
  selected,
  multiSelected,
  onClick,
  onUpload,
  onUpdate,
  viewMode = "grid",
  compact = false,
  uploadProgress,
  uploadSpeed,
  readOnlyThumbnail = false,
  gameProfiles = {},
  onThumbLoaded,
  onSelectToggle,
  duplicateCount,
  onDelete,
  isQueued = false,
  isExportedPending = false,
  onQuickQueue,
  onOpenInExplorer,
  onEdit,
  onFixTitleMismatch,
}: VideoPillProps) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);
  const { cardDensity } = useAppStore();

  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;
  const onUploadRef = useRef(onUpload);
  onUploadRef.current = onUpload;
  const onSelectToggleRef = useRef(onSelectToggle);
  onSelectToggleRef.current = onSelectToggle;
  const onDeleteRef = useRef(onDelete);
  onDeleteRef.current = onDelete;
  const onThumbLoadedRef = useRef(onThumbLoaded);
  onThumbLoadedRef.current = onThumbLoaded;
  const onQuickQueueRef = useRef(onQuickQueue);
  onQuickQueueRef.current = onQuickQueue;
  const onOpenInExplorerRef = useRef(onOpenInExplorer);
  onOpenInExplorerRef.current = onOpenInExplorer;
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const onFixTitleMismatchRef = useRef(onFixTitleMismatch);
  onFixTitleMismatchRef.current = onFixTitleMismatch;

  // Helper: Is it a YouTube video or a Local file?
  const isYT = "id" in video && !("path" in video);
  const isLocal = "path" in video;
  const localFile = isLocal ? (video as VideoFile) : null;
  const ytVideo = isYT ? (video as YTVideo) : null;
  const localPath = localFile ? localFile.path : "";
  const fallbackKey =
    localFile && localFile.youtubeId
      ? `${localFile.youtubeId}_${localFile.episode || 1}`
      : undefined;

  const customThumb = useCustomThumbnail(localPath, isLocal && inView, fallbackKey);

  // States for local files initialized immediately from memory cache if present
  const [thumb, setThumb] = useState<string>(() =>
    isLocal ? getCachedThumb(localPath) || "" : "",
  );
  const [sprite, setSprite] = useState<string>(() =>
    isLocal ? getCachedPreview(localPath) || "" : "",
  );
  const [bgPos, setBgPos] = useState("0% 0%");
  const [hovered, setHovered] = useState(false);
  const [thumbLoaded, setThumbLoaded] = useState<boolean>(() =>
    isLocal ? !!getCachedThumb(localPath) : false,
  );
  const [imgLoaded, setImgLoaded] = useState<boolean>(() =>
    isLocal ? !!getCachedThumb(localPath) : false,
  );
  const [localDuration, setLocalDuration] = useState<number | null>(() =>
    isLocal ? (getCachedDuration(localPath) ?? null) : null,
  );
  const watchedProgress = useWatchedProgress(localPath, isLocal);
  const menuId = useId();
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [menuState, setMenuState] = useState<VideoActionMenuAnchor>({ open: false });

  // Data normalization
  const activeProfile = isLocal
    ? gameProfiles[(video as VideoFile).game || ""]
    : undefined;
  const isTitleMismatch = Boolean(
    localFile && isVideoTitleMismatched(localFile, gameProfiles),
  );
  const expectedLocalTitle =
    isTitleMismatch && localFile
      ? computeExpectedLocalTitle(localFile, gameProfiles)
      : "";
  const { fullTitle: title, segments: titleSegments } = getVideoTitleSegments(
    video,
    activeProfile,
  );
  const thumbnail = isYT ? video.thumbnailUrl : customThumb || thumb;
  const publishedAt = isYT
    ? new Date(video.publishedAt).toLocaleDateString()
    : "";
  const localDate = localFile
    ? extractDatePart(localFile.name, localFile.modTime)
    : "";
  const gameName = isLocal
    ? localFile?.game?.trim() || ""
    : ytVideo?.gameTag?.trim() || "";
  const episodeNumber = isLocal ? localFile?.episode : ytVideo?.episode;
  const hasEpisode =
    typeof episodeNumber === "number" &&
    episodeNumber > 0 &&
    !(isLocal && customThumb);
  const hasGameTagInTitle = titleSegments.some((segment) => segment.isGameTag);
  const showGameLabel = gameName ? !hasGameTagInTitle : isLocal;
  const showQueuedBadge =
    isLocal && !video.youtubeId && isQueued && uploadProgress === undefined;
  const showExportedPendingBadge =
    isLocal &&
    !video.youtubeId &&
    isExportedPending &&
    uploadProgress === undefined;
  const isUploading = !isYT && uploadProgress !== undefined;
  const isUploadedLocal = Boolean(isLocal && localFile?.youtubeId && !isUploading);
  const hasDuplicateBadge = duplicateCount !== undefined && duplicateCount > 1;
  const hasTopRightStatus =
    isUploading ||
    isUploadedLocal ||
    showQueuedBadge ||
    showExportedPendingBadge ||
    hasDuplicateBadge;

  // Duration normalization
  const parseYTDuration = (isoDuration: string) => {
    const regex = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/;
    const matches = isoDuration.match(regex);
    if (!matches) return "0:00";
    const h = parseInt(matches[1] || "0");
    const m = parseInt(matches[2] || "0");
    const s = parseInt(matches[3] || "0");
    if (h > 0)
      return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const displayDuration = isYT
    ? parseYTDuration(video.duration)
    : localDuration !== null
      ? formatDuration(localDuration)
      : "";

  const formatNumber = (num: number) => {
    if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
    if (num >= 1000) return (num / 1000).toFixed(1) + "K";
    return num.toString();
  };

  // Primary thumbnail & duration loading when entering viewport
  useEffect(() => {
    if (isLocal && inView && localPath) {
      if (!thumb && !thumbLoaded) {
        enqueueThumb(() => GetThumbnail(localPath))
          .then((d) => {
            if (d) {
              setCachedThumb(localPath, d);
              setThumb(d);
              if (onThumbLoadedRef.current) onThumbLoadedRef.current(d);
            }
            setThumbLoaded(true);
          })
          .catch(() => {
            setThumbLoaded(true);
          });
      }
      if (localDuration === null) {
        enqueueDuration(() => GetVideoDuration(localPath))
          .then((s) => {
            if (s > 0) {
              setCachedDuration(localPath, s);
              setLocalDuration(s);
            }
          })
          .catch(() => {});
      }
    }
  }, [
    inView,
    isLocal,
    localPath,
    thumb,
    thumbLoaded,
    localDuration,
  ]);

  // Secondary preview sprite loading — ONLY triggered when user hovers over card
  useEffect(() => {
    if (isLocal && hovered && !sprite && localPath) {
      enqueuePreview(() => GetVideoPreview(localPath))
        .then((d) => {
          if (d) {
            setCachedPreview(localPath, d);
            setSprite(d);
          }
        })
        .catch(() => {});
    }
  }, [isLocal, hovered, sprite, localPath]);

  useEffect(() => {
    if (selected && ref.current && viewMode === "list") {
      ref.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [selected, viewMode]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!sprite || !hovered) return;
    const r = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const frame = Math.floor(pct * 25);
    const col = frame % 5;
    const row = Math.floor(frame / 5);
    setBgPos(`${(col / 4) * 100}% ${(row / 4) * 100}%`);
  };

  const isList = viewMode === "list";
  const isCompactGrid = !isList && cardDensity === "compact";
  const isCinematicGrid = !isList && cardDensity === "large";
  const hasUploadSpeed =
    isUploading && uploadSpeed !== undefined && uploadSpeed > 0;
  const showFooter = !isCompactGrid || hasUploadSpeed;
  const thumbWidth = compact ? "120px" : "200px";
  const heightClass = isList
    ? compact
      ? "h-16 min-h-[64px]"
      : "h-28 min-h-[112px]"
    : "h-full";
  const thumbHeightClass = isList ? "h-full" : "aspect-video";

  const hasYouTubeId = Boolean(localFile?.youtubeId);
  const canQuickQueue = Boolean(
    isLocal && onQuickQueue && !hasYouTubeId && !isQueued && uploadProgress === undefined,
  );
  const canUpload = Boolean(isLocal && onUpload && !hasYouTubeId);

  const menuItems: VideoActionMenuItem[] = [];
  if (isLocal && onOpenInExplorer) {
    menuItems.push({
      id: "open-explorer",
      label: "Show in Explorer",
      icon: <FolderOpen size={iconSizes.action} className="shrink-0" aria-hidden="true" />,
      onSelect: () => onOpenInExplorerRef.current?.(),
    });
  }
  if (ytVideo && onEdit) {
    menuItems.push({
      id: "edit",
      label: "Edit video metadata",
      icon: <Pencil size={iconSizes.action} className="shrink-0" aria-hidden="true" />,
      onSelect: () => onEditRef.current?.(),
    });
  }
  if (ytVideo) {
    menuItems.push({
      id: "open-youtube",
      label: "Open on YouTube",
      icon: <ExternalLink size={iconSizes.action} className="shrink-0" aria-hidden="true" />,
      onSelect: () => BrowserOpenURL(`https://www.youtube.com/watch?v=${ytVideo.id}`),
    });
  }
  if (onDelete) {
    menuItems.push({
      id: "delete",
      label: isLocal ? "Delete local file" : "Delete from YouTube",
      icon: <Trash2 size={iconSizes.action} className="shrink-0" aria-hidden="true" />,
      destructive: true,
      onSelect: () => onDeleteRef.current?.(),
    });
  }

  const canOpenMenu = !readOnlyThumbnail && menuItems.length > 0;
  const showQuickActions = (isLocal && (canQuickQueue || canUpload)) || canOpenMenu;
  const isCardSelected = Boolean(selected || multiSelected);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setMenuState({ open: false });
    if (restoreFocus) {
      const target = openerRef.current ?? moreButtonRef.current;
      openerRef.current = null;
      target?.focus();
    } else {
      openerRef.current = null;
    }
  }, []);

  const openMenuAtAnchor = useCallback(() => {
    if (!canOpenMenu) return;
    const triggerEl = moreButtonRef.current ?? ref.current;
    const rect = triggerEl?.getBoundingClientRect();
    setMenuState({
      open: true,
      anchorX: rect ? rect.right : 8,
      anchorY: rect ? rect.bottom : 8,
      fromPointer: false,
    });
  }, [canOpenMenu]);

  const handleCardContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canOpenMenu) return;
    e.preventDefault();
    e.stopPropagation();
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : moreButtonRef.current;
    setMenuState({
      open: true,
      anchorX: e.clientX,
      anchorY: e.clientY,
      fromPointer: true,
    });
  };

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!canOpenMenu || !e.shiftKey || e.key !== "F10") return;
    e.preventDefault();
    e.stopPropagation();
    openerRef.current =
      e.target instanceof HTMLElement ? e.target : moreButtonRef.current;
    openMenuAtAnchor();
  };

  const quickActionButtonClassName = `bg-black/80 text-white border border-white/25 rounded-md p-1 transition-[opacity,background-color,border-color] duration-150 motion-reduce:transition-none hover:bg-accent hover:border-accent hover:text-accent-foreground pointer-events-auto cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:opacity-100 ${
    hovered || menuState.open
      ? "opacity-100"
      : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
  }`;
  const bottomBadgeClassName = `inline-block max-w-full truncate rounded-sm border border-white/15 bg-black/85 font-semibold text-white tabular-nums text-xs leading-tight ${
    isList && compact ? "px-1 py-0" : "px-1.5 py-0.5"
  }`;

  const hasWatchedProgress = isLocal && watchedProgress !== null;

  return (
    <div
      ref={ref}
      onClick={(e) => onClickRef.current?.(e)}
      onContextMenu={handleCardContextMenu}
      onKeyDown={handleCardKeyDown}
      onMouseEnter={() => {
        if (!readOnlyThumbnail) setHovered(true);
      }}
      onMouseLeave={() => {
        if (!readOnlyThumbnail) {
          setHovered(false);
          setBgPos("0% 0%");
        }
      }}
      className={`group flex select-none rounded-xl overflow-hidden transition-[color,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none ${onClick ? "cursor-pointer" : "cursor-default"} shrink-0 ${
        isList ? "flex-row" : "flex-col"
      } ${heightClass} border ${
        multiSelected
          ? "bg-accent/15 border-accent ring-1 ring-accent/60"
          : selected
            ? "bg-accent/10 border-accent"
            : "bg-card border-border-subtle/50 hover:border-accent/40 hover:bg-elevated"
      }`}
    >
      {/* Thumbnail Area */}
      <div
        className={`relative bg-black shrink-0 overflow-hidden ${isList ? "" : "w-full"} ${thumbHeightClass}`}
        style={{ width: isList ? thumbWidth : "100%" }}
        onMouseMove={handleMouseMove}
      >
        {/* Top-left: Selection Overlay */}
        {onSelectToggle && (
          <div className="absolute top-1.5 left-1.5 z-30 flex items-center gap-1 pointer-events-none">
            <Tooltip label={multiSelected ? "Deselect video" : "Select video"}>
              <button
                type="button"
                aria-pressed={Boolean(multiSelected)}
                className={`w-5 h-5 rounded border shadow-xs flex items-center justify-center transition-[opacity,background-color,border-color,color] duration-150 motion-reduce:transition-none pointer-events-auto cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:opacity-100 ${
                  multiSelected
                    ? "bg-accent border-accent text-accent-foreground opacity-100"
                    : isCardSelected
                      ? "bg-black/70 border-accent text-accent opacity-100 hover:bg-accent hover:text-accent-foreground"
                      : `bg-black/60 border-white/60 text-transparent hover:border-white ${
                          hovered ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                        }`
                }`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectToggleRef.current?.(e);
                }}
                aria-label={multiSelected ? "Deselect video" : "Select video"}
              >
                <Check size={12} strokeWidth={3} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        )}

        {isLocal && !thumbLoaded && !customThumb && (
          <div className="absolute inset-0 bg-elevated bg-[length:200%_100%] animate-shimmer motion-reduce:animate-none bg-gradient-to-r from-elevated via-card to-elevated" />
        )}

        {isLocal && sprite && hovered ? (
          <div
            className="absolute inset-0 w-full h-full transition-opacity duration-150 motion-reduce:transition-none"
            style={{
              backgroundImage: `url(${sprite})`,
              backgroundSize: "500% 500%",
              backgroundPosition: bgPos,
            }}
          />
        ) : (
          <img
            key={thumbnail}
            src={cleanThumbnailUrl(thumbnail) || "/placeholder-thumb.jpg"}
            alt={title}
            onLoad={() => setImgLoaded(true)}
            className={`w-full h-full object-cover transition-opacity duration-200 motion-reduce:transition-none ${
              imgLoaded ? "opacity-100" : "opacity-0"
            }`}
          />
        )}

        {/* Play Icon on Hover */}
        <div
          className={`absolute inset-0 bg-black/40 flex items-center justify-center transition-opacity duration-150 motion-reduce:transition-none pointer-events-none ${
            hovered ? "opacity-100" : "opacity-0"
          }`}
        >
          <div className="w-11 h-11 bg-black/70 border border-white/25 rounded-full flex items-center justify-center text-white shadow-sm">
            <Play size={iconSizes.large} className="ml-0.5 fill-current" aria-hidden="true" />
          </div>
        </div>

        {/* Top-right: Upload / Duplicate Status Badge */}
        {hasTopRightStatus && (
          <div
            className={`absolute top-1.5 right-1.5 z-20 flex items-center justify-end gap-1 max-w-[calc(100%-3.5rem)] pointer-events-none transition-opacity duration-150 motion-reduce:transition-none ${
              showQuickActions
                ? menuState.open
                  ? "opacity-0"
                  : "group-hover:opacity-0 group-focus-within:opacity-0"
                : ""
            }`}
          >
            {hasDuplicateBadge && (
              <div
                className="inline-flex items-center gap-1 rounded-sm border border-warning/40 bg-black/85 px-1.5 py-0.5 text-xs font-medium text-warning tabular-nums truncate"
                title={`Duplicate video (${duplicateCount} occurrences in this playlist)`}
              >
                <Copy size={iconSizes.metadata} className="shrink-0" aria-hidden="true" />
                <span className="truncate">Duplicate ({duplicateCount}x)</span>
              </div>
            )}

            {isUploading && (
              <div
                className="inline-flex items-center gap-1 rounded-sm border border-accent/50 bg-black/85 px-1.5 py-0.5 text-xs font-medium text-accent tabular-nums"
                title={
                  uploadSpeed !== undefined && uploadSpeed > 0
                    ? `Uploading: ${uploadProgress}% (${formatSize(uploadSpeed)}/s)`
                    : `Uploading: ${uploadProgress}%`
                }
                aria-label={`Uploading ${uploadProgress}%`}
              >
                <Upload size={iconSizes.metadata} className="shrink-0" aria-hidden="true" />
                <span>{uploadProgress}%</span>
              </div>
            )}

            {isUploadedLocal && (
              <div
                className="inline-flex items-center gap-1 rounded-sm border border-success/40 bg-black/85 px-1.5 py-0.5 text-xs font-medium text-success"
                title="Uploaded to YouTube"
                aria-label="Uploaded to YouTube"
              >
                <Check size={iconSizes.metadata} className="shrink-0" aria-hidden="true" />
                <span className={isList && compact ? "sr-only" : ""}>Uploaded</span>
              </div>
            )}

            {showQueuedBadge && (
              <div
                className="inline-flex items-center gap-1 rounded-sm border border-warning/40 bg-black/85 px-1.5 py-0.5 text-xs font-medium text-warning"
                title="Pending in upload queue"
                aria-label="Pending in upload queue"
              >
                <Clock size={iconSizes.metadata} className="shrink-0" aria-hidden="true" />
                <span className={isList && compact ? "sr-only" : ""}>Queued</span>
              </div>
            )}

            {showExportedPendingBadge && (
              <div
                className="inline-flex items-center gap-1 rounded-sm border border-border-medium bg-black/85 px-1.5 py-0.5 text-xs font-medium text-text-primary max-w-full truncate"
                title="Exported for YouTube Studio upload (pending sync)"
                aria-label="Exported for YouTube Studio upload (pending sync)"
              >
                <Upload size={iconSizes.metadata} className="shrink-0" aria-hidden="true" />
                <span className={isList && compact ? "sr-only" : "truncate"}>
                  Exported (Pending YT)
                </span>
              </div>
            )}
          </div>
        )}

        {/* Top-right: Primary Upload Actions & More Actions Menu */}
        {showQuickActions && (
          <div className="absolute top-1.5 right-1.5 flex items-center gap-1 z-30 pointer-events-none">
            {canQuickQueue && (
              <Tooltip label="Add to upload queue">
                <button
                  type="button"
                  className={quickActionButtonClassName}
                  aria-label="Add to upload queue"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onQuickQueueRef.current?.();
                  }}
                >
                  <Plus size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
            )}

            {canUpload && (
              <Tooltip label="Upload to YouTube">
                <button
                  type="button"
                  className={quickActionButtonClassName}
                  aria-label="Upload to YouTube"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onUploadRef.current?.();
                  }}
                >
                  <Upload size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
            )}

            {canOpenMenu && (
              <Tooltip label="More actions">
                <button
                  ref={moreButtonRef}
                  type="button"
                  className={quickActionButtonClassName}
                  aria-label="More actions"
                  aria-haspopup="menu"
                  aria-expanded={menuState.open}
                  aria-controls={menuState.open ? menuId : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (menuState.open) {
                      closeMenu(true);
                    } else {
                      openerRef.current = e.currentTarget;
                      openMenuAtAnchor();
                    }
                  }}
                >
                  <Ellipsis size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
            )}
          </div>
        )}

        {/* Bottom row: Lower-left episode & Lower-right duration (reserved above progress tracks) */}
        {(hasEpisode || displayDuration) && (
          <div
            className={`absolute inset-x-1.5 flex items-end justify-between gap-1.5 z-10 pointer-events-none ${
              hasWatchedProgress && isUploading ? "bottom-2" : "bottom-1.5"
            }`}
          >
            <div className="min-w-0 max-w-[48%]">
              {hasEpisode && (
                <span className={bottomBadgeClassName}>
                  Ep {episodeNumber}
                </span>
              )}
            </div>
            <div className="min-w-0 max-w-[48%] shrink-0">
              {displayDuration && (
                <span className={bottomBadgeClassName}>
                  {displayDuration}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Upload Progress Track */}
        {isUploading && (
          <div
            className={`absolute inset-x-0 h-[3px] bg-white/10 z-20 pointer-events-none ${
              hasWatchedProgress ? "bottom-[3px]" : "bottom-0"
            }`}
            aria-hidden="true"
          >
            <div
              className="h-full bg-accent transition-[width] duration-200 motion-reduce:transition-none"
              style={{ width: `${Math.max(0, Math.min(100, uploadProgress))}%` }}
            />
          </div>
        )}

        {/* Watched Progress Track */}
        {hasWatchedProgress && (
          <div
            role="progressbar"
            aria-label="Watched progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(watchedProgress)}
            className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15 z-20 pointer-events-none"
          >
            <div
              className="h-full bg-info transition-[width] duration-200 motion-reduce:transition-none"
              style={{ width: `${watchedProgress}%` }}
            />
          </div>
        )}
      </div>

      {/* Info Panel */}
      <div
        className={`flex flex-col flex-1 min-w-0 ${
          isList
            ? "px-3 py-1.5 justify-between gap-1"
            : isCompactGrid
              ? "p-2 gap-1"
              : isCinematicGrid
                ? "p-3 gap-1.5"
                : "p-2.5 gap-1.5"
        }`}
      >
        <div className="flex flex-col gap-1 min-w-0">
          {/* Game row (hidden when title already displays the game tag) */}
          {(showGameLabel || isTitleMismatch) && (
            <div className="flex items-center justify-between gap-1.5 min-w-0">
              {showGameLabel && (
                <span
                  className={`inline-flex items-center gap-1 min-w-0 text-xs font-medium ${
                    gameName ? "text-text-secondary" : "text-text-muted"
                  }`}
                  title={gameName || "Untagged"}
                >
                  <Gamepad2
                    size={iconSizes.metadata}
                    className="shrink-0"
                    style={gameName ? { color: getTagColor(gameName) } : undefined}
                    aria-hidden="true"
                  />
                  <span className="truncate">{gameName || "Untagged"}</span>
                </span>
              )}

              {isTitleMismatch && (
                <Tooltip
                  label={`Recording date title differs: "${expectedLocalTitle}". Click to review and update.`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (localFile) {
                        onFixTitleMismatchRef.current?.(localFile);
                      }
                    }}
                    aria-label={`Fix title mismatch for ${title}`}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-xs font-medium bg-warning/15 text-warning hover:bg-warning/25 border border-warning/35 transition-colors duration-150 motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <AlertCircle size={iconSizes.metadata} aria-hidden="true" />
                    <span className={isList && compact ? "sr-only" : ""}>Mismatch</span>
                  </button>
                </Tooltip>
              )}
            </div>
          )}

          {/* Title on its own line */}
          <h3
            className={`font-semibold text-text-primary leading-snug break-words min-w-0 ${
              isList && compact
                ? "line-clamp-1 text-xs"
                : isList
                  ? "line-clamp-2 text-xs"
                  : isCinematicGrid
                    ? "line-clamp-2 text-sm"
                    : "line-clamp-2 text-[13px]"
            }`}
            title={title}
          >
            {titleSegments.map((segment, idx) => {
              if (segment.isGameTag) {
                return (
                  <span
                    key={idx}
                    style={{ color: getTagColor(segment.text) }}
                    className="font-bold"
                  >
                    {segment.text}
                  </span>
                );
              }
              if (segment.isPlaceholder) {
                return (
                  <span
                    key={idx}
                    className="text-amber-400 font-semibold bg-amber-500/15 px-1 py-0.5 rounded-sm text-xs"
                    title={`Unfilled variable: ${segment.varName || segment.text}`}
                  >
                    {segment.text}
                  </span>
                );
              }
              return (
                <span key={idx} className="text-text-primary">
                  {segment.text}
                </span>
              );
            })}
          </h3>
        </div>

        {/* Footer: date - size (local) or status / stats (YT) */}
        {showFooter && (
          <div
            className={`flex items-center justify-between gap-2 text-xs text-text-secondary min-w-0 ${
              isList ? "" : "mt-auto pt-1"
            }`}
          >
            {isCompactGrid ? (
              hasUploadSpeed && (
                <span className="text-xs text-accent font-medium tabular-nums shrink-0 ml-auto">
                  {formatSize(uploadSpeed)}/s
                </span>
              )
            ) : isYT ? (
              <div className="flex items-center gap-1.5 min-w-0 text-text-secondary font-medium truncate">
                <VideoStatusBadge
                  monetizationStatus={ytVideo?.monetizationStatus}
                  rejectionReason={ytVideo?.rejectionReason}
                  statusIssues={ytVideo?.statusIssues}
                  compact={isList && compact}
                />
                {ytVideo?.privacy === "private" && (
                  <span
                    className="text-amber-400 font-semibold shrink-0"
                    title="Private video"
                  >
                    Private
                  </span>
                )}
                {ytVideo?.privacy === "unlisted" && (
                  <span
                    className="text-sky-400 font-semibold shrink-0"
                    title="Unlisted video"
                  >
                    Unlisted
                  </span>
                )}
                <span className="truncate tabular-nums">
                  {formatNumber(ytVideo?.viewCount ?? 0)} views -{" "}
                  {formatNumber(ytVideo?.likeCount ?? 0)} likes
                  {publishedAt && ` - ${publishedAt}`}
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 w-full min-w-0">
                <span className="truncate tabular-nums font-medium min-w-0">
                  {localDate} - {formatSize(video.size)}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {hasUploadSpeed && (
                    <span className="text-xs text-accent font-medium tabular-nums shrink-0">
                      {formatSize(uploadSpeed)}/s
                    </span>
                  )}
                  {!isList && localPath && (
                    <RecordingFavoriteButton path={localPath} />
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {canOpenMenu && (
        <VideoActionMenu
          id={menuId}
          anchor={menuState}
          items={menuItems}
          triggerRef={moreButtonRef}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}

export function areVideoPillPropsEqual(
  prev: VideoPillProps,
  next: VideoPillProps,
): boolean {
  if (prev.video !== next.video) {
    const prevIsLocal = "path" in prev.video;
    const nextIsLocal = "path" in next.video;
    if (prevIsLocal !== nextIsLocal) return false;

    if (prevIsLocal && nextIsLocal) {
      const p = prev.video as VideoFile;
      const n = next.video as VideoFile;
      if (
        p.path !== n.path ||
        p.modTime !== n.modTime ||
        p.size !== n.size ||
        p.youtubeId !== n.youtubeId ||
        p.game !== n.game ||
        p.episode !== n.episode ||
        p.youtubeTitle !== n.youtubeTitle ||
        p.remoteYouTubeTitle !== n.remoteYouTubeTitle ||
        p.name !== n.name ||
        p.contentType !== n.contentType
      ) {
        return false;
      }
    } else {
      const p = prev.video as YTVideo;
      const n = next.video as YTVideo;
      if (
        p.id !== n.id ||
        p.title !== n.title ||
        p.privacy !== n.privacy ||
        p.viewCount !== n.viewCount ||
        p.likeCount !== n.likeCount ||
        p.monetizationStatus !== n.monetizationStatus ||
        p.thumbnailUrl !== n.thumbnailUrl ||
        p.gameTag !== n.gameTag ||
        p.episode !== n.episode
      ) {
        return false;
      }
    }
  }

  return (
    prev.selected === next.selected &&
    prev.multiSelected === next.multiSelected &&
    prev.uploadProgress === next.uploadProgress &&
    prev.uploadSpeed === next.uploadSpeed &&
    prev.viewMode === next.viewMode &&
    prev.compact === next.compact &&
    prev.duplicateCount === next.duplicateCount &&
    prev.readOnlyThumbnail === next.readOnlyThumbnail &&
    prev.gameProfiles === next.gameProfiles &&
    prev.isQueued === next.isQueued &&
    prev.isExportedPending === next.isExportedPending &&
    Boolean(prev.onDelete) === Boolean(next.onDelete) &&
    Boolean(prev.onOpenInExplorer) === Boolean(next.onOpenInExplorer) &&
    Boolean(prev.onUpload) === Boolean(next.onUpload) &&
    Boolean(prev.onQuickQueue) === Boolean(next.onQuickQueue) &&
    Boolean(prev.onEdit) === Boolean(next.onEdit) &&
    Boolean(prev.onFixTitleMismatch) === Boolean(next.onFixTitleMismatch)
  );
}

const VideoPill = React.memo(VideoPillComponent, areVideoPillPropsEqual);
export default VideoPill;

