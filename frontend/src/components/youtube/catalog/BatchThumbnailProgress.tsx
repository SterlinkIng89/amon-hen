import { FC, useMemo } from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2, LucideIcon, MinusCircle, XCircle } from "lucide-react";
import { BatchItem } from "../../../types";
import { Tooltip } from "../../ui/Tooltip";
import { iconSizes } from "../../ui/iconSizes";

export interface BatchThumbnailProgressProps {
  readonly isProcessing: boolean;
  readonly isDone: boolean;
  readonly isAssetsReady?: boolean;
  readonly items: readonly BatchItem[];
  readonly selectedVideoIds?: ReadonlySet<string>;
  readonly progress: {
    readonly current: number;
    readonly total: number;
    readonly successCount: number;
    readonly failCount: number;
  };
  readonly quotaEstimate: number;
  readonly onStart: () => void;
  readonly onStartSelected?: () => void;
  readonly onStartUnsynced?: (maxCount?: number) => void;
  readonly onCancel: () => void;
  readonly onRetryFailed: () => void;
}

function getBatchItemStatusDetails(item?: BatchItem): {
  readonly text: string;
  readonly className: string;
  readonly icon: LucideIcon;
  readonly spinning?: boolean;
} {
  switch (item?.status) {
    case "done":
      return { text: "Done", className: "text-success", icon: CheckCircle2 };
    case "failed":
      return { text: item.error || "Failed", className: "text-destructive", icon: XCircle };
    case "rendering":
      return { text: "Rendering...", className: "text-accent", icon: Loader2, spinning: true };
    case "uploading":
      return { text: "Uploading...", className: "text-accent", icon: Loader2, spinning: true };
    case "skipped":
      return { text: "Skipped", className: "text-text-muted", icon: MinusCircle };
    default:
      return { text: "Pending", className: "text-text-muted", icon: Clock };
  }
}

export const BatchThumbnailProgress: FC<BatchThumbnailProgressProps> = ({
  isProcessing,
  isDone,
  isAssetsReady = true,
  items,
  selectedVideoIds,
  progress,
  quotaEstimate,
  onStart,
  onStartSelected,
  onStartUnsynced,
  onCancel,
  onRetryFailed,
}) => {
  const currentProgress = progress ?? { current: 0, total: 0, successCount: 0, failCount: 0 };
  const percent =
    currentProgress.total > 0
      ? Math.round((currentProgress.current / currentProgress.total) * 100)
      : 0;

  const { validItems, syncedCount, unsyncedCount } = useMemo(() => {
    const valid: BatchItem[] = [];
    let synced = 0;
    for (const item of items) {
      if (!item) continue;
      valid.push(item);
      if ((item.thumbnailUpdatedAt ?? 0) > 0 || item.status === "done") {
        synced++;
      }
    }
    return {
      validItems: valid,
      syncedCount: synced,
      unsyncedCount: valid.length - synced,
    };
  }, [items]);

  const selectedCount = selectedVideoIds ? selectedVideoIds.size : 0;

  const effectiveQuota = useMemo(() => {
    if (selectedCount > 0) return selectedCount * 50;
    if (onStartUnsynced && unsyncedCount > 0) return unsyncedCount * 50;
    return quotaEstimate > 0 ? quotaEstimate : validItems.length * 50;
  }, [selectedCount, onStartUnsynced, unsyncedCount, quotaEstimate, validItems.length]);

  const activeItem = isProcessing
    ? validItems.find((item) => item.status === "rendering" || item.status === "uploading")
    : undefined;

  const hasFailures = currentProgress.failCount > 0;
  const isPartialFailure = isDone && hasFailures && currentProgress.successCount > 0;
  const isAllFailed = isDone && hasFailures && currentProgress.successCount === 0;

  const resultIcon = isAllFailed
    ? { Icon: XCircle, className: "text-destructive" }
    : isPartialFailure
      ? { Icon: AlertTriangle, className: "text-warning" }
      : { Icon: CheckCircle2, className: "text-success" };

  const progressBarClass = isAllFailed
    ? "bg-destructive"
    : isPartialFailure
      ? "bg-warning"
      : isDone
        ? "bg-success"
        : "bg-accent";

  const ResultIcon = resultIcon.Icon;

  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-4 space-y-3">
      {/* Header and Controls */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-text-primary shrink-0">
            YouTube thumbnail batch
          </h4>
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap bg-success/10 text-success border border-success/25 tabular-nums">
              Synced: <span className="font-semibold">{syncedCount}</span>/{items.length}
            </span>
            {unsyncedCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap bg-warning/10 text-warning border border-warning/25 tabular-nums">
                Needs thumb: <span className="font-semibold">{unsyncedCount}</span>
              </span>
            )}
            {selectedCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap bg-accent/10 text-accent border border-accent/25 tabular-nums">
                Selected: <span className="font-semibold">{selectedCount}</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-0.5">
          <p className="text-xs text-text-secondary">
            Estimated quota:{" "}
            <span className="font-mono text-text-primary font-medium tabular-nums">
              {effectiveQuota} units
            </span>{" "}
            (50 units per video)
          </p>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isProcessing && (
              <>
                {/* Selected videos batch button */}
                {selectedCount > 0 && onStartSelected && (
                  <Tooltip label={`Update custom thumbnails for ${selectedCount} selected videos`}>
                    <button
                      type="button"
                      onClick={onStartSelected}
                      disabled={!isAssetsReady}
                      className="btn btn-primary btn-sm flex items-center gap-1.5"
                    >
                      <span>Update selected</span>
                      <span className="font-mono text-xs tabular-nums opacity-90">
                        ({selectedCount})
                      </span>
                    </button>
                  </Tooltip>
                )}

                {/* Unsynced videos batch button */}
                {unsyncedCount > 0 && onStartUnsynced && (
                  <>
                    <Tooltip label={`Update thumbnails for ${unsyncedCount} unsynced videos`}>
                      <button
                        type="button"
                        onClick={() => onStartUnsynced()}
                        disabled={!isAssetsReady}
                        className={`btn btn-sm flex items-center gap-1.5 ${
                          selectedCount > 0 ? "btn-secondary" : "btn-primary"
                        }`}
                      >
                        <span>Update unsynced</span>
                        <span className="font-mono text-xs tabular-nums opacity-90">
                          ({unsyncedCount})
                        </span>
                      </button>
                    </Tooltip>

                    {unsyncedCount > 50 && (
                      <Tooltip label="Update next 50 unsynced videos to stay within daily API quota (2,500 units)">
                        <button
                          type="button"
                          onClick={() => onStartUnsynced(50)}
                          disabled={!isAssetsReady}
                          className="btn btn-secondary btn-sm flex items-center gap-1.5"
                        >
                          <span>Update next 50</span>
                          <span className="font-mono text-xs tabular-nums opacity-90">
                            (2,500 units)
                          </span>
                        </button>
                      </Tooltip>
                    )}
                  </>
                )}

                {/* Fallback Update All / Re-sync All Button */}
                {(!onStartUnsynced || unsyncedCount === 0 || selectedCount > 0) && (
                  <Tooltip
                    label={
                      unsyncedCount === 0
                        ? `Re-sync thumbnails for all ${items.length} videos`
                        : `Update thumbnails for all ${items.length} videos`
                    }
                  >
                    <button
                      type="button"
                      onClick={onStart}
                      disabled={items.length === 0 || !isAssetsReady}
                      className={`btn btn-sm ${
                        selectedCount > 0 || (onStartUnsynced && unsyncedCount > 0)
                          ? "btn-secondary"
                          : "btn-primary"
                      }`}
                    >
                      {unsyncedCount === 0
                        ? `Re-sync all (${items.length})`
                        : `Update all (${items.length})`}
                    </button>
                  </Tooltip>
                )}

                {isDone && hasFailures && (
                  <button
                    type="button"
                    onClick={onRetryFailed}
                    className="btn btn-secondary btn-sm"
                  >
                    Retry failed
                  </button>
                )}
              </>
            )}

            {isProcessing && (
              <button
                type="button"
                onClick={onCancel}
                className="btn btn-danger btn-sm"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Asset readiness alert */}
      {!isAssetsReady && !isProcessing && (
        <div
          role="alert"
          className="text-xs text-warning bg-warning/10 border border-warning/25 rounded-lg px-2.5 py-2 flex items-start gap-2"
        >
          <AlertTriangle size={iconSizes.metadata} aria-hidden="true" className="shrink-0 mt-0.5" />
          <span>
            Thumbnail artwork assets are loading or incomplete. Updates are disabled until assets are ready.
          </span>
        </div>
      )}

      {/* Progress Bar and Statistics */}
      {(isProcessing || isDone) && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-2 pt-2 border-t border-border-subtle animate-in fade-in duration-150 motion-reduce:animate-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-text-secondary flex items-center gap-1.5 min-w-0">
              {isProcessing ? (
                <>
                  <Loader2
                    size={iconSizes.metadata}
                    aria-hidden="true"
                    className="text-accent animate-spin motion-reduce:animate-none shrink-0"
                  />
                  <span className="tabular-nums truncate">
                    {currentProgress.current} / {currentProgress.total} processed
                  </span>
                </>
              ) : (
                <>
                  <ResultIcon
                    size={iconSizes.metadata}
                    aria-hidden="true"
                    className={`${resultIcon.className} shrink-0`}
                  />
                  <span className="text-text-primary font-medium truncate">
                    {isAllFailed
                      ? "Batch thumbnail update failed"
                      : isPartialFailure
                        ? "Batch thumbnail update finished with failures"
                        : "Batch thumbnail update finished"}
                  </span>
                </>
              )}
            </span>
            {isDone ? (
              <span
                className={`font-mono text-xs tabular-nums shrink-0 ${
                  isAllFailed
                    ? "text-destructive"
                    : isPartialFailure
                      ? "text-warning"
                      : "text-success"
                }`}
              >
                {currentProgress.successCount} succeeded, {currentProgress.failCount} failed
              </span>
            ) : (
              <span className="font-mono text-xs text-accent font-medium tabular-nums shrink-0">
                {percent}%
              </span>
            )}
          </div>
          <div
            role="progressbar"
            aria-label="Batch thumbnail update progress"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="w-full bg-elevated rounded-full h-1.5 overflow-hidden"
          >
            <div
              className={`h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none ${progressBarClass}`}
              style={{ width: `${percent}%` }}
            />
          </div>
          {isProcessing && activeItem && (
            <p className="text-xs text-text-secondary font-mono truncate tabular-nums">
              Current: Ep {activeItem.episode} ({activeItem.videoId})
            </p>
          )}
        </div>
      )}

      {/* Item list details when active */}
      {(isProcessing || isDone) && validItems.length > 0 && (
        <div className="max-h-40 overflow-y-auto space-y-1.5 pt-2 border-t border-border-subtle/60 text-xs custom-scrollbar">
          {validItems.map((item) => {
            const statusDetails = getBatchItemStatusDetails(item);
            const StatusIcon = statusDetails.icon;
            return (
              <div
                key={item.videoId}
                className="flex items-center justify-between gap-3 py-0.5 min-w-0"
              >
                <span
                  className="truncate min-w-0 flex-1 text-text-secondary font-mono tabular-nums"
                  title={`Ep ${item.episode} (${item.videoId})`}
                >
                  Ep {item.episode} ({item.videoId})
                </span>
                <span
                  className={`inline-flex items-center gap-1 font-medium shrink-0 max-w-[45%] min-w-0 ${statusDetails.className}`}
                  title={statusDetails.text}
                >
                  <StatusIcon
                    size={iconSizes.metadata}
                    aria-hidden={true}
                    className={`shrink-0 ${
                      statusDetails.spinning ? "animate-spin motion-reduce:animate-none" : ""
                    }`}
                  />
                  <span className="truncate">{statusDetails.text}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
