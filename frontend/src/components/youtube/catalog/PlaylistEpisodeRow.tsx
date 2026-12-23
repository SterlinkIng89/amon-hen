import { FC, useState } from "react";
import { AlertTriangle, ExternalLink, Upload } from "lucide-react";
import { backend } from "../../../../wailsjs/go/models";
import { BrowserOpenURL } from "../../../../wailsjs/runtime/runtime";
import { BatchItem } from "../../../types";
import { cleanThumbnailUrl } from "../../../utils/thumbnailGenerator";
import { titlesMatch } from "../../../utils/videoUtils";
import { Tooltip } from "../../ui/Tooltip";
import { iconSizes } from "../../ui/iconSizes";
import { isVideoThumbnailSynced } from "./PlaylistEpisodeTable";

const SOURCE_BADGES: Record<string, { readonly label: string; readonly className: string }> = {
  db: { label: "DB", className: "bg-success/15 text-success border-success/30" },
  title: { label: "Title", className: "bg-info/15 text-info border-info/30" },
  order: { label: "Order", className: "bg-warning/15 text-warning border-warning/30" },
};

interface StatusBadgeProps {
  readonly isDuplicate: boolean;
  readonly isInvalid: boolean;
  readonly isSynced: boolean;
  readonly isProcessing?: boolean;
  readonly isStale?: boolean;
  readonly staleEpisode?: number;
  readonly hasLocalPreview?: boolean;
  readonly batchItem?: BatchItem;
  readonly onResolveDuplicate?: () => void;
}

const EpisodeStatusBadge: FC<StatusBadgeProps> = ({
  isDuplicate,
  isInvalid,
  isSynced,
  isProcessing,
  isStale,
  staleEpisode,
  hasLocalPreview,
  batchItem,
  onResolveDuplicate,
}) => {
  if (isDuplicate) {
    if (onResolveDuplicate) {
      return (
        <Tooltip label="Duplicate episode number. Click to resolve sequence.">
          <button
            type="button"
            onClick={onResolveDuplicate}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-destructive/15 hover:bg-destructive/25 text-destructive border border-destructive/40 transition-colors duration-150 motion-reduce:transition-none cursor-pointer whitespace-nowrap min-w-[96px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
          >
            <span>Duplicate</span>
            <span className="text-xs underline font-normal">Resolve</span>
          </button>
        </Tooltip>
      );
    }

    return (
      <span className="inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-medium bg-destructive/15 text-destructive border border-destructive/40 whitespace-nowrap">
        Duplicate
      </span>
    );
  }

  if (isInvalid) {
    return (
      <span className="inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-medium bg-destructive/15 text-destructive border border-destructive/40 whitespace-nowrap">
        Invalid
      </span>
    );
  }

  if (batchItem?.status === "rendering") {
    return (
      <span className="inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-medium bg-accent/15 text-accent border border-accent/30 animate-pulse motion-reduce:animate-none whitespace-nowrap">
        Rendering...
      </span>
    );
  }

  if (batchItem?.status === "uploading") {
    return (
      <span className="inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-medium bg-accent/15 text-accent border border-accent/30 animate-pulse motion-reduce:animate-none whitespace-nowrap">
        Uploading...
      </span>
    );
  }

  if (isProcessing) {
    return (
      <span
        className="inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-medium bg-warning/15 text-warning border border-warning/30 whitespace-nowrap"
        title="Thumbnail is being processed by YouTube CDN"
      >
        Processing
      </span>
    );
  }

  if (isSynced && !isStale) {
    return (
      <span className="inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-medium bg-success/15 text-success border border-success/30 whitespace-nowrap">
        Synced
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap border ${
        isStale
          ? "bg-warning/15 text-warning border-warning/30"
          : "bg-elevated text-text-secondary border-border-subtle"
      }`}
      title={
        isStale
          ? staleEpisode
            ? `Thumbnail has old episode number (${staleEpisode})`
            : "Thumbnail has old episode number"
          : hasLocalPreview
            ? "Custom thumbnail exists locally but has not been uploaded to YouTube"
            : undefined
      }
    >
      Needs thumb
    </span>
  );
};

export interface PlaylistEpisodeRowProps {
  readonly video: backend.CatalogVideoDraft;
  readonly assignedEpisode: number;
  readonly isDuplicate: boolean;
  readonly isInvalid: boolean;
  readonly isSelected: boolean;
  readonly isPreviewActive: boolean;
  readonly isChronologyIssue: boolean;
  readonly isClipPlaylist?: boolean;
  readonly isBatchRunning?: boolean;
  readonly isAssetsReady?: boolean;
  readonly batchItem?: BatchItem;
  readonly onToggleSelect?: (videoId: string) => void;
  readonly onSelectPreview?: (videoId: string) => void;
  readonly onEpisodeChange: (videoId: string, episode: number) => void;
  readonly onSyncVideoFromTitle?: (videoId: string) => void;
  readonly onUpdateSingleVideo?: (videoId: string) => void;
  readonly onResolveDuplicate?: (episode: number) => void;
  readonly onFixTitleMismatch?: (video: backend.CatalogVideoDraft) => void;
}

export const PlaylistEpisodeRow: FC<PlaylistEpisodeRowProps> = ({
  video,
  assignedEpisode,
  isDuplicate,
  isInvalid,
  isSelected,
  isPreviewActive,
  isChronologyIssue,
  isClipPlaylist = false,
  isBatchRunning,
  isAssetsReady,
  batchItem,
  onToggleSelect,
  onSelectPreview,
  onEpisodeChange,
  onSyncVideoFromTitle,
  onUpdateSingleVideo,
  onResolveDuplicate,
  onFixTitleMismatch,
}) => {
  const [isBrokenThumb, setIsBrokenThumb] = useState(false);
  const [isProcessingThumb, setIsProcessingThumb] = useState(false);

  const isTitleMismatch = Boolean(
    video.localFile && video.localTitle && !titlesMatch(video.title, video.localTitle)
  );

  const titleEp = video.titleEpisode ?? 0;
  const isMismatch = titleEp > 0 && assignedEpisode !== titleEp;
  const isSynced = isVideoThumbnailSynced(video, assignedEpisode, batchItem);
  const thumbEp = batchItem?.thumbnailEpisode ?? video.thumbnailEpisode ?? 0;
  const isStale =
    !isClipPlaylist &&
    thumbEp > 0 &&
    assignedEpisode > 0 &&
    thumbEp !== assignedEpisode &&
    ((batchItem?.thumbnailUpdatedAt ?? video.thumbnailUpdatedAt ?? 0) > 0 || batchItem?.status === "done");
  const hasLocalPreview = Boolean(
    !isSynced &&
    video.thumbnailUrl &&
    video.thumbnailUrl.startsWith("/cache/yt_thumbs/")
  );
  const sourceBadge = video.source ? SOURCE_BADGES[video.source] : undefined;

  const handleOpenYouTube = (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = `https://www.youtube.com/watch?v=${video.videoId}`;
    try {
      BrowserOpenURL(url);
    } catch {
      window.open(url, "_blank");
    }
  };

  return (
    <tr
      className={`hover:bg-elevated/30 transition-colors duration-150 motion-reduce:transition-none h-16 ${
        isDuplicate || isInvalid
          ? "bg-destructive/10"
          : isChronologyIssue
          ? "bg-warning/5"
          : isPreviewActive
          ? "bg-accent/10"
          : isSelected
          ? "bg-elevated/25"
          : ""
      }`}
    >
      {/* Selection Checkbox */}
      {onToggleSelect && (
        <td className="py-2.5 px-3 w-11 min-w-11 max-w-11 text-center">
          <input
            type="checkbox"
            aria-label={`Select ${video.title}`}
            checked={isSelected}
            onChange={() => onToggleSelect(video.videoId)}
            disabled={isBatchRunning}
            className="rounded border-border-subtle text-accent bg-elevated cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:opacity-40 disabled:cursor-not-allowed"
          />
        </td>
      )}

      {/* Thumbnail Preview */}
      <td className="py-2.5 px-3 w-24 min-w-24">
        <Tooltip label="Preview episode in thumbnail studio">
          <button
            type="button"
            onClick={() => onSelectPreview?.(video.videoId)}
            aria-label={`Preview ${video.title} in thumbnail studio`}
            className={`relative w-16 aspect-video rounded overflow-hidden border bg-black/40 shrink-0 block transition-colors duration-150 motion-reduce:transition-none group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface ${
              isPreviewActive
                ? "border-accent ring-1 ring-accent"
                : "border-border-subtle hover:border-border-medium"
            }`}
          >
            {video.thumbnailUrl && !isBrokenThumb ? (
              <img
                src={cleanThumbnailUrl(video.thumbnailUrl)}
                alt=""
                className="w-full h-full object-cover"
                loading="lazy"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalWidth <= 120) {
                    setIsProcessingThumb(true);
                  } else if (img.naturalWidth > 120) {
                    setIsProcessingThumb(false);
                  }
                }}
                onError={() => {
                  setIsBrokenThumb(true);
                }}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-text-secondary font-mono leading-none">
                No thumb
              </div>
            )}
            <span className="absolute inset-0 bg-accent/0 group-hover:bg-accent/20 transition-colors duration-150 motion-reduce:transition-none flex items-center justify-center opacity-0 group-hover:opacity-100">
              <span className="text-xs font-medium text-text-primary px-1 rounded bg-black/80">
                View
              </span>
            </span>
          </button>
        </Tooltip>
      </td>

      {/* Video Title & Local File Indicator */}
      <td className="py-2.5 px-4 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {video.videoId && (
            <Tooltip label="Watch video on YouTube">
              <button
                type="button"
                onClick={handleOpenYouTube}
                aria-label={`Watch ${video.title} on YouTube`}
                className="p-1 -ml-1 rounded text-text-secondary hover:text-destructive hover:bg-elevated transition-colors duration-150 motion-reduce:transition-none shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
              >
                <ExternalLink size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
          )}
          <div className="font-medium text-xs text-text-primary truncate" title={video.title}>
            {video.title}
          </div>
          {video.localFile && (
            <span
              className="px-1.5 py-0.5 rounded text-xs font-medium bg-elevated text-text-secondary border border-border-subtle shrink-0"
              title={`Matched local file: ${video.localFile}`}
            >
              Local
            </span>
          )}
          {isTitleMismatch && (
            <Tooltip label={`Recording date title differs: "${video.localTitle}". Click to review and update.`}>
              <button
                type="button"
                onClick={() => onFixTitleMismatch?.(video)}
                aria-label={`Fix title mismatch for ${video.title}`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium bg-warning/15 text-warning hover:bg-warning/25 border border-warning/30 transition-colors duration-150 motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
              >
                <AlertTriangle size={iconSizes.metadata} aria-hidden="true" />
                <span>Mismatch</span>
              </button>
            </Tooltip>
          )}
        </div>
        <div className="text-xs text-text-muted font-mono tabular-nums mt-0.5 truncate">{video.videoId}</div>
      </td>

      {!isClipPlaylist && (
        <>
          {/* Inferred Source Badge */}
          <td className="py-2.5 px-3 w-28 min-w-28 text-center">
            <div className="flex items-center justify-center">
              {sourceBadge ? (
                <span
                  className={`inline-flex items-center justify-center min-w-[60px] px-2 py-0.5 rounded text-xs font-mono border ${sourceBadge.className}`}
                >
                  {sourceBadge.label}
                </span>
              ) : (
                <span className="text-xs text-text-secondary font-mono tabular-nums">
                  {video.episode > 0 ? `Ep ${video.episode}` : "-"}
                </span>
              )}
            </div>
          </td>

          {/* Episode Number Input & Title Suggestion */}
          <td className="py-2.5 px-3 w-64 min-w-64 text-center">
            <div className="flex items-center justify-center gap-2">
              <input
                type="number"
                min="1"
                aria-label={`Episode number for ${video.title}`}
                value={assignedEpisode}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  onEpisodeChange(video.videoId, isNaN(val) ? 0 : val);
                }}
                className={`w-16 h-7 text-center rounded-md bg-elevated border text-text-primary text-xs font-mono tabular-nums transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring ${
                  isDuplicate || isInvalid
                    ? "border-destructive text-destructive bg-destructive/10"
                    : "border-border-subtle hover:border-border-medium"
                }`}
              />
              <div className="w-40 h-7 flex items-center justify-start gap-1.5 shrink-0">
                {isMismatch ? (
                  <>
                    <span
                      className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-mono tabular-nums bg-info/15 text-info border border-info/30 whitespace-nowrap"
                      title={`Parsed episode from title is ${titleEp}`}
                    >
                      Title: {titleEp}
                    </span>
                    <Tooltip label={`Set episode to ${titleEp} from video title`}>
                      <button
                        type="button"
                        onClick={() => {
                          if (onSyncVideoFromTitle) {
                            onSyncVideoFromTitle(video.videoId);
                          } else {
                            onEpisodeChange(video.videoId, titleEp);
                          }
                        }}
                        disabled={isBatchRunning}
                        className="btn btn-sm h-6 px-2 bg-accent/15 hover:enabled:bg-accent/25 border border-accent/30 text-accent whitespace-nowrap"
                      >
                        Use {titleEp}
                      </button>
                    </Tooltip>
                  </>
                ) : null}
              </div>
            </div>
          </td>

          {/* Chronology Order Badge */}
          <td className="py-2.5 px-3 w-36 min-w-36 text-center">
            <div className="flex items-center justify-center">
              {isChronologyIssue ? (
                <span
                  className="inline-flex items-center justify-center px-2.5 py-1 rounded-full text-xs font-medium bg-warning/15 text-warning border border-warning/30 whitespace-nowrap min-w-[96px]"
                  title="Video violates chronological release order relative to its assigned episode"
                >
                  Out of order
                </span>
              ) : (
                <span className="text-xs text-text-muted font-mono">-</span>
              )}
            </div>
          </td>
        </>
      )}

      {/* Thumbnail Status Badge */}
      <td className="py-2.5 px-3 w-40 min-w-40 text-center">
        <div className="flex items-center justify-center">
          <EpisodeStatusBadge
            isDuplicate={isDuplicate}
            isInvalid={isInvalid}
            isSynced={isSynced}
            isProcessing={isProcessingThumb}
            isStale={isStale}
            staleEpisode={thumbEp}
            hasLocalPreview={hasLocalPreview}
            batchItem={batchItem}
            onResolveDuplicate={
              isDuplicate && onResolveDuplicate
                ? () => onResolveDuplicate(assignedEpisode)
                : undefined
            }
          />
        </div>
      </td>

      {/* Single Video Thumbnail Upload Action */}
      <td className="py-2.5 px-3 w-32 min-w-32 text-right">
        <div className="flex items-center justify-end">
          {onUpdateSingleVideo && (() => {
            const isUploadDisabled =
              isBatchRunning || isAssetsReady === false || isDuplicate || isInvalid;
            const uploadButton = (
              <button
                type="button"
                onClick={() => onUpdateSingleVideo(video.videoId)}
                disabled={isUploadDisabled}
                aria-label={`Upload thumbnail for ${video.title}`}
                className="btn btn-secondary btn-sm whitespace-nowrap"
              >
                <Upload size={iconSizes.metadata} aria-hidden="true" />
                <span>Upload thumb</span>
              </button>
            );
            const uploadTooltip =
              isDuplicate || isInvalid
                ? "Resolve episode conflicts before uploading thumbnail"
                : "Generate and upload custom thumbnail to YouTube for this video (50 units)";

            return (
              <Tooltip label={uploadTooltip}>
                {isUploadDisabled ? (
                  <span className="inline-flex">{uploadButton}</span>
                ) : (
                  uploadButton
                )}
              </Tooltip>
            );
          })()}
        </div>
      </td>
    </tr>
  );
};
