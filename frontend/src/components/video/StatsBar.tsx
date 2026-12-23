import {
  AlertCircle,
  Database,
  Film,
  HardDrive,
  UploadCloud,
} from "lucide-react";
import { VideoFile } from "../../types";
import { formatSize } from "../../utils/videoUtils";
import { Tooltip } from "../ui/Tooltip";

interface StatsBarProps {
  videos: VideoFile[];
  filterUploaded?: boolean;
  onToggleFilterUploaded?: () => void;
  onOpenCleanup?: () => void;
}

export default function StatsBar({
  videos,
  filterUploaded,
  onToggleFilterUploaded,
  onOpenCleanup,
}: StatsBarProps) {
  if (videos.length === 0) return null;

  const totalSize = videos.reduce((acc, v) => acc + v.size, 0);
  const uploadedVideos = videos.filter((v) => Boolean(v.youtubeId));
  const uploadedCount = uploadedVideos.length;
  const uploadedSize = uploadedVideos.reduce((acc, v) => acc + v.size, 0);
  const pendingCount = videos.length - uploadedCount;
  const pendingSize = Math.max(0, totalSize - uploadedSize);
  const uploadPct =
    videos.length > 0 ? Math.round((uploadedCount / videos.length) * 100) : 0;

  const uploadedFilterLabel = filterUploaded
    ? "Show all videos"
    : "Filter to pending uploads only";

  const uploadedProgressContent = (
    <button
      type="button"
      disabled={!onToggleFilterUploaded}
      aria-pressed={onToggleFilterUploaded ? Boolean(filterUploaded) : undefined}
      onClick={onToggleFilterUploaded}
      className={`flex items-center gap-2 shrink-0 bg-transparent border-0 p-0 rounded-sm text-inherit text-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-opacity duration-150 motion-reduce:transition-none ${
        onToggleFilterUploaded
          ? "cursor-pointer hover:opacity-85"
          : "cursor-default"
      }`}
    >
      <UploadCloud
        size={14}
        className="text-text-muted shrink-0"
        aria-hidden="true"
      />
      <span className="tabular-nums">
        <span className="font-semibold text-text-primary">{uploadedCount}</span>
        <span className="text-text-muted"> / {videos.length} uploaded</span>
      </span>
      <span className="text-success tabular-nums">
        {formatSize(uploadedSize)} uploaded
      </span>
      {/* Mini progress bar */}
      <div className="w-16 h-[5px] bg-elevated rounded-full overflow-hidden border border-border-subtle">
        <div
          className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${
            uploadPct === 100 ? "bg-success" : "bg-accent"
          }`}
          style={{ width: `${uploadPct}%` }}
        />
      </div>
      <span className="text-text-muted tabular-nums">{uploadPct}%</span>
    </button>
  );

  const pendingContent = (
    <button
      type="button"
      disabled={!onToggleFilterUploaded}
      aria-pressed={onToggleFilterUploaded ? Boolean(filterUploaded) : undefined}
      onClick={onToggleFilterUploaded}
      className={`flex items-center gap-1.5 shrink-0 text-warning bg-transparent border-0 p-0 rounded-sm text-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-opacity duration-150 motion-reduce:transition-none ${
        onToggleFilterUploaded
          ? "cursor-pointer hover:opacity-85"
          : "cursor-default"
      }`}
    >
      <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
      <span className="font-semibold tabular-nums">{pendingCount}</span>
      <span>pending upload</span>
      <span className="text-warning/80 tabular-nums">
        ({formatSize(pendingSize)} pending)
      </span>
    </button>
  );

  return (
    <div className="desktop-frame flex items-center justify-between gap-x-4 gap-y-2 py-2 bg-surface border-b border-border-subtle shrink-0 text-xs text-text-secondary flex-wrap">
      <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap min-w-0">
        {/* Total videos */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Film
            size={14}
            className="text-text-muted shrink-0"
            aria-hidden="true"
          />
          <span className="font-semibold text-text-primary tabular-nums">
            {videos.length}
          </span>
          <span>videos</span>
        </div>

        <div className="w-px h-3.5 bg-border-subtle shrink-0" />

        {/* Total size */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Database
            size={14}
            className="text-text-muted shrink-0"
            aria-hidden="true"
          />
          <span className="font-semibold text-text-primary tabular-nums">
            {formatSize(totalSize)}
          </span>
          <span>on disk</span>
        </div>

        <div className="w-px h-3.5 bg-border-subtle shrink-0" />

        {/* Uploaded progress */}
        {onToggleFilterUploaded ? (
          <Tooltip label={uploadedFilterLabel}>
            {uploadedProgressContent}
          </Tooltip>
        ) : (
          uploadedProgressContent
        )}

        {pendingCount > 0 && (
          <>
            <div className="w-px h-3.5 bg-border-subtle shrink-0" />
            {onToggleFilterUploaded ? (
              <Tooltip label={uploadedFilterLabel}>{pendingContent}</Tooltip>
            ) : (
              pendingContent
            )}
          </>
        )}
      </div>

      {onOpenCleanup && uploadedCount > 0 && (
        <div className="flex items-center shrink-0 ml-auto">
          <Tooltip label="Review already-uploaded local recordings to reclaim disk space. Nothing is deleted until confirmed.">
            <button
              type="button"
              onClick={onOpenCleanup}
              className="btn btn-sm bg-accent/10 hover:enabled:bg-accent/20 text-accent border border-accent/30 tabular-nums"
            >
              <HardDrive size={14} className="shrink-0" aria-hidden="true" />
              <span>Clean up (Free {formatSize(uploadedSize)})</span>
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
