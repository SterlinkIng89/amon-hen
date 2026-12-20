import { FC, useState, useEffect, useCallback } from "react";
import { ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { backend } from "../../../../wailsjs/go/models";
import { BrowserOpenURL } from "../../../../wailsjs/runtime/runtime";
import { getVideoCalendarDate } from "../../../hooks/usePlaylistCatalog";
import { cleanThumbnailUrl } from "../../../utils/thumbnailGenerator";
import { formatVideoDuration, formatPublishedTime } from "../../../utils/videoUtils";
import { Tooltip } from "../../ui/Tooltip";
import { iconSizes } from "../../ui/iconSizes";

export interface DuplicateEpisodeDialogProps {
  readonly episode: number;
  readonly videos: readonly backend.CatalogVideoDraft[];
  readonly shiftedCount: number;
  readonly onConfirm: (orderedVideoIds: readonly string[]) => void;
  readonly onCancel: () => void;
}

export const DuplicateEpisodeDialog: FC<DuplicateEpisodeDialogProps> = ({
  episode,
  videos,
  shiftedCount,
  onConfirm,
  onCancel,
}) => {
  const [items, setItems] = useState<readonly backend.CatalogVideoDraft[]>(videos);

  useEffect(() => {
    setItems(videos);
  }, [videos]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCancel();
      }
    },
    [onCancel]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  const handleMoveUp = (index: number) => {
    if (index <= 0) return;
    const next = [...items];
    const temp = next[index - 1];
    next[index - 1] = next[index];
    next[index] = temp;
    setItems(next);
  };

  const handleMoveDown = (index: number) => {
    if (index >= items.length - 1) return;
    const next = [...items];
    const temp = next[index + 1];
    next[index + 1] = next[index];
    next[index] = temp;
    setItems(next);
  };

  const handleOpenYouTube = (e: React.MouseEvent, videoId: string) => {
    e.stopPropagation();
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    try {
      BrowserOpenURL(url);
    } catch {
      window.open(url, "_blank");
    }
  };

  const handleApply = () => {
    onConfirm(items.map((item) => item.videoId));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 motion-reduce:animate-none"
    >
      <div className="w-full max-w-2xl bg-surface border border-border-subtle rounded-2xl p-6 shadow-sm flex flex-col gap-5">
        {/* Header */}
        <div className="flex flex-col gap-1.5">
          <h3 id="duplicate-dialog-title" className="text-base font-semibold text-text-primary leading-tight">
            Resolve duplicate episode {episode}
          </h3>
          <p className="text-xs text-text-secondary leading-relaxed">
            Order the videos that currently share episode{" "}
            <span className="font-mono tabular-nums text-text-primary">{episode}</span>. Reordering
            assigns sequential numbers starting at{" "}
            <span className="font-mono tabular-nums text-text-primary">{episode}</span> and shifts{" "}
            <span className="font-medium text-text-primary font-mono tabular-nums">
              {shiftedCount} subsequent episode{shiftedCount === 1 ? "" : "s"}
            </span>{" "}
            forward by{" "}
            <span className="font-mono tabular-nums text-text-primary">
              +{Math.max(1, items.length - 1)}
            </span>
            .
          </p>
        </div>

        {/* Video List */}
        <div className="flex flex-col gap-2 max-h-80 overflow-y-auto custom-scrollbar pr-1">
          {items.map((vid, idx) => {
            const assignedEp = episode + idx;
            const calendarDate = getVideoCalendarDate(vid);
            const formattedDuration = formatVideoDuration(vid.duration);
            const publishedTime = formatPublishedTime(vid.publishedAt);
            const hasOriginalChange = vid.episode > 0 && vid.episode !== assignedEp;

            return (
              <div
                key={vid.videoId}
                className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border-subtle bg-elevated/40"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="flex flex-col items-center gap-0.5 shrink-0 min-w-[68px]">
                    <span className="inline-flex items-center justify-center w-full px-2 py-0.5 rounded-md text-xs font-mono tabular-nums font-medium bg-accent/15 text-accent border border-accent/30">
                      Ep {assignedEp}
                    </span>
                    {hasOriginalChange && (
                      <span className="text-xs font-mono tabular-nums text-text-muted">
                        was {vid.episode}
                      </span>
                    )}
                  </div>

                  {/* Thumbnail preview with duration */}
                  <div className="relative w-20 aspect-video rounded overflow-hidden border border-border-subtle bg-black/40 shrink-0">
                    {vid.thumbnailUrl ? (
                      <img
                        src={cleanThumbnailUrl(vid.thumbnailUrl)}
                        alt=""
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-text-secondary font-mono">
                        No thumb
                      </div>
                    )}
                    {formattedDuration && (
                      <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-xs leading-tight font-mono tabular-nums text-white pointer-events-none">
                        {formattedDuration}
                      </span>
                    )}
                  </div>

                  {/* Title and metadata */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {vid.videoId && (
                        <Tooltip label="Watch video on YouTube">
                          <button
                            type="button"
                            onClick={(e) => handleOpenYouTube(e, vid.videoId)}
                            aria-label={`Watch ${vid.title} on YouTube`}
                            className="p-1 -ml-1 rounded text-text-secondary hover:text-destructive hover:bg-elevated transition-colors duration-150 motion-reduce:transition-none shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
                          >
                            <ExternalLink size={iconSizes.metadata} aria-hidden="true" />
                          </button>
                        </Tooltip>
                      )}
                      <p className="text-xs font-medium text-text-primary truncate" title={vid.title}>
                        {vid.title}
                      </p>
                      {vid.localFile && (
                        <span
                          className="px-1.5 py-0.5 rounded text-xs font-medium bg-elevated text-text-secondary border border-border-subtle shrink-0"
                          title={`Matched local file: ${vid.localFile}`}
                        >
                          Local
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 text-xs text-text-secondary font-mono tabular-nums">
                      {calendarDate && <span>{calendarDate}</span>}
                      {publishedTime && <span>{publishedTime}</span>}
                      {formattedDuration && (
                        <span className="px-1.5 py-0.5 rounded bg-elevated text-text-secondary font-mono tabular-nums">
                          {formattedDuration}
                        </span>
                      )}
                      <span aria-hidden="true">-</span>
                      <span className="truncate text-text-muted">{vid.videoId}</span>
                    </div>
                  </div>
                </div>

                {/* Move Controls */}
                <div className="flex items-center gap-1 shrink-0">
                  <Tooltip label={`Move to episode ${Math.max(episode, assignedEp - 1)}`}>
                    <button
                      type="button"
                      aria-label={`Move ${vid.title} up`}
                      disabled={idx === 0}
                      onClick={() => handleMoveUp(idx)}
                      className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-elevated border border-transparent hover:border-border-subtle disabled:opacity-40 disabled:pointer-events-none transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
                    >
                      <ChevronUp size={iconSizes.action} aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip label={`Move to episode ${assignedEp + 1}`}>
                    <button
                      type="button"
                      aria-label={`Move ${vid.title} down`}
                      disabled={idx === items.length - 1}
                      onClick={() => handleMoveDown(idx)}
                      className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-elevated border border-transparent hover:border-border-subtle disabled:opacity-40 disabled:pointer-events-none transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
                    >
                      <ChevronDown size={iconSizes.action} aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border-subtle">
          <button
            type="button"
            onClick={onCancel}
            className="btn btn-secondary btn-sm px-3"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="btn btn-primary btn-sm px-4"
          >
            Apply sequence
          </button>
        </div>
      </div>
    </div>
  );
};
