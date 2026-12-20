import { FC, useMemo, useState, useEffect } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { VideoFile, BatchItem, TagThumbnailConfig } from "../../types";
import { useBatchThumbnailUpdate } from "../../hooks/useBatchThumbnailUpdate";
import { BatchThumbnailProgress } from "../youtube/catalog/BatchThumbnailProgress";
import { GetTagPlaylistConfig } from "../../../wailsjs/go/backend/App";
import { parseTagThumbnailConfig } from "../../utils/tagConfigParser";
import { Tooltip } from "../ui/Tooltip";

export interface BulkThumbnailModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly tag: string;
  readonly videos: VideoFile[];
  readonly onCompleted?: () => void;
}

export const BulkThumbnailModal: FC<BulkThumbnailModalProps> = ({
  isOpen,
  onClose,
  tag,
  videos,
  onCompleted,
}) => {
  const [tagConfig, setTagConfig] = useState<TagThumbnailConfig | undefined>();

  useEffect(() => {
    let active = true;
    if (!tag) {
      setTagConfig(undefined);
      return;
    }
    void GetTagPlaylistConfig(tag)
      .then((cfg) => {
        if (active) {
          setTagConfig(parseTagThumbnailConfig(cfg?.thumbnail_config));
        }
      })
      .catch(() => {
        if (active) setTagConfig(undefined);
      });
    return () => {
      active = false;
    };
  }, [tag]);

  const batchItems: BatchItem[] = useMemo(() => {
    return videos
      .filter((v) => Boolean(v.youtubeId))
      .map((v) => ({
        videoId: v.youtubeId!,
        episode: v.episode || 1,
        cacheKey: `${v.youtubeId}_${v.episode || 1}`,
        status: "pending",
      }));
  }, [videos]);

  const excludedCount = Math.max(0, videos.length - batchItems.length);

  const {
    items: currentBatchItems,
    running: isBatchProcessing,
    start: startBatch,
    cancel: cancelBatch,
    retryFailed,
    estimatedQuota,
  } = useBatchThumbnailUpdate({
    tag,
    config: tagConfig,
    items: batchItems,
    onCompleted,
  });

  const isBatchDone = useMemo(() => {
    return (
      !isBatchProcessing &&
      currentBatchItems.length > 0 &&
      currentBatchItems.some((i) => Boolean(i?.status && i.status !== "pending"))
    );
  }, [isBatchProcessing, currentBatchItems]);

  const batchProgress = useMemo(() => {
    let current = 0;
    let successCount = 0;
    let failCount = 0;
    let total = 0;

    for (const item of currentBatchItems) {
      if (!item) continue;
      total++;
      if (item.status !== "pending") {
        current++;
        if (item.status === "done") successCount++;
        else if (item.status === "failed") failCount++;
      }
    }
    return { current, total, successCount, failCount };
  }, [currentBatchItems]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 animate-fadeIn motion-reduce:animate-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-thumbnail-modal-title"
    >
      <div className="bg-elevated border border-border-medium rounded-xl shadow-sm w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border-subtle bg-surface/50 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h3
              id="bulk-thumbnail-modal-title"
              className="text-base font-semibold text-text-primary leading-tight tracking-tight m-0"
            >
              Update YouTube Thumbnails
            </h3>
            <p className="text-xs text-text-muted mt-0.5 m-0 truncate tabular-nums">
              Tag: <span className="font-mono text-accent">{tag}</span> -{" "}
              {batchItems.length} eligible{" "}
              {batchItems.length === 1 ? "video" : "videos"}
            </p>
          </div>
          <Tooltip label="Close">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close thumbnail dialog"
              className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-card border border-transparent bg-transparent cursor-pointer transition-colors duration-150 motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4 flex-1 custom-scrollbar">
          {/* Target totals */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-border-subtle bg-surface/60 px-3 py-2">
              <div className="text-xs text-text-muted">Eligible</div>
              <div className="text-sm font-semibold text-text-primary tabular-nums mt-0.5">
                {batchItems.length}
              </div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-surface/60 px-3 py-2">
              <div className="text-xs text-text-muted">Skipped</div>
              <div className="text-sm font-semibold text-text-secondary tabular-nums mt-0.5">
                {excludedCount}
              </div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-surface/60 px-3 py-2">
              <div className="text-xs text-text-muted">Estimated quota</div>
              <div className="text-sm font-semibold text-text-primary tabular-nums mt-0.5">
                {estimatedQuota.toLocaleString()} units
              </div>
            </div>
          </div>

          {batchItems.length === 0 && (
            <div
              role="status"
              className="rounded-lg border border-warning/30 bg-warning/10 p-3.5 text-xs text-amber-300 flex items-start gap-2"
            >
              <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span className="min-w-0">
                No eligible videos with a YouTube ID were found for this tag.
                Sync or link uploaded videos before updating thumbnails.
              </span>
            </div>
          )}

          {batchItems.length > 0 && excludedCount > 0 && (
            <div
              role="status"
              className="rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-xs text-blue-300 flex items-start gap-2"
            >
              <Info size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span className="tabular-nums">
                {excludedCount}{" "}
                {excludedCount === 1 ? "video lacks" : "videos lack"} a YouTube
                ID and will be skipped.
              </span>
            </div>
          )}

          {isBatchDone && batchProgress.failCount > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs text-amber-300 flex items-start gap-2"
            >
              <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span className="tabular-nums">
                {batchProgress.failCount}{" "}
                {batchProgress.failCount === 1 ? "thumbnail" : "thumbnails"}{" "}
                failed to update ({batchProgress.successCount} succeeded). Use
                Retry failed below to re-run failed items.
              </span>
            </div>
          )}

          {isBatchDone &&
            batchProgress.failCount === 0 &&
            batchProgress.successCount > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-success/30 bg-success/10 px-3 py-2.5 text-xs text-emerald-300 flex items-start gap-2"
              >
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span className="tabular-nums">
                  Updated {batchProgress.successCount}{" "}
                  {batchProgress.successCount === 1 ? "thumbnail" : "thumbnails"}{" "}
                  successfully.
                </span>
              </div>
            )}

          <BatchThumbnailProgress
            isProcessing={isBatchProcessing}
            isDone={isBatchDone}
            items={currentBatchItems}
            progress={batchProgress}
            quotaEstimate={estimatedQuota}
            onStart={() => void startBatch()}
            onCancel={cancelBatch}
            onRetryFailed={() => void retryFailed()}
          />
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-border-subtle bg-surface/60 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost btn-sm"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
