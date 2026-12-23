import { FC } from "react";
import { AlertTriangle, ListVideo } from "lucide-react";
import { backend } from "../../../../wailsjs/go/models";
import { getGameColor, getTagBadgeStyle } from "../../../utils/tagColors";
import { cleanThumbnailUrl } from "../../../utils/thumbnailGenerator";

export interface PlaylistBatchStatus {
  readonly running: boolean;
  readonly isDone: boolean;
  readonly current: number;
  readonly total: number;
  readonly successCount: number;
  readonly failCount: number;
}

interface PlaylistCatalogRowProps {
  readonly playlist: backend.CatalogPlaylistSummary;
  readonly isSelected: boolean;
  readonly batchStatus?: PlaylistBatchStatus;
  readonly onSelect: () => void;
}

export const PlaylistCatalogRow: FC<PlaylistCatalogRowProps> = ({
  playlist,
  isSelected,
  batchStatus,
  onSelect,
}) => {
  const isSuggested =
    !playlist.linked && playlist.tagConfidence === "known" && Boolean(playlist.tag);

  const tagColor = playlist.tag ? getGameColor(playlist.tag) : undefined;
  const isTagSameAsTitle =
    Boolean(playlist.tag) &&
    playlist.title.trim().toLowerCase() === playlist.tag.trim().toLowerCase();

  return (
    <button
      type="button"
      aria-pressed={isSelected}
      onClick={onSelect}
      className={`w-full text-left p-2.5 rounded-lg border transition-colors duration-150 motion-reduce:transition-none flex items-center gap-3 cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface ${
        isSelected
          ? "bg-accent/15 border-accent/40"
          : "bg-elevated/40 border-border-subtle hover:bg-elevated hover:border-border-medium"
      }`}
    >
      <div className="w-14 aspect-video rounded-md overflow-hidden bg-base border border-border-subtle shrink-0 flex items-center justify-center shadow-xs">
        {playlist.thumbnailUrl ? (
          <img
            src={cleanThumbnailUrl(playlist.thumbnailUrl)}
            alt={playlist.title}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-150 motion-reduce:transition-none"
          />
        ) : (
          <ListVideo size={18} aria-hidden="true" className="text-text-secondary" />
        )}
      </div>

      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span
            className="text-xs font-semibold truncate text-text-primary min-w-0"
            style={tagColor ? { color: tagColor } : undefined}
          >
            {playlist.title}
          </span>
          <span className="shrink-0 whitespace-nowrap text-xs font-mono tabular-nums text-text-secondary px-1.5 py-0.5 rounded bg-surface border border-border-subtle">
            {playlist.videoCount} {playlist.videoCount === 1 ? "video" : "videos"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {playlist.kind === "clip" && (
            <span className="px-2 py-0.5 rounded text-xs font-medium bg-info/10 text-info border border-info/25">
              Clips
            </span>
          )}

          {playlist.linked ? (
            <span
              className="inline-flex items-center max-w-full truncate px-2 py-0.5 rounded-full text-xs font-medium border"
              style={getTagBadgeStyle(playlist.tag)}
            >
              {isTagSameAsTitle ? "Linked" : playlist.tag}
            </span>
          ) : isSuggested ? (
            <span className="inline-flex items-center gap-1 max-w-full truncate px-2 py-0.5 rounded-full text-xs font-medium bg-warning/10 text-warning border border-warning/30">
              <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />
              <span className="truncate">Suggested: {playlist.tag}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-surface text-text-secondary border border-border-subtle">
              Unlinked
            </span>
          )}

          {batchStatus?.running && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-mono tabular-nums font-medium bg-accent/15 text-accent border border-accent/30">
              Updating {batchStatus.current}/{batchStatus.total}
            </span>
          )}

          {batchStatus && !batchStatus.running && batchStatus.isDone && (
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-mono tabular-nums font-medium border ${
                batchStatus.failCount > 0
                  ? "bg-warning/10 text-warning border-warning/30"
                  : "bg-success/10 text-success border-success/30"
              }`}
            >
              {batchStatus.failCount > 0
                ? `${batchStatus.successCount} done, ${batchStatus.failCount} failed`
                : `Updated (${batchStatus.successCount})`}
            </span>
          )}
        </div>
      </div>
    </button>
  );
};
