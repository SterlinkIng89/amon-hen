import { FC, useState, useMemo, useCallback, useEffect } from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2, LucideIcon, MinusCircle, XCircle } from "lucide-react";
import { useAppStore } from "../../../store/useAppStore";
import {
  useBatchDescriptionUpdate,
  BatchDescriptionInputItem,
  BatchDescriptionItem,
} from "../../../hooks/useBatchDescriptionUpdate";
import { Tooltip } from "../../ui/Tooltip";
import { iconSizes } from "../../ui/iconSizes";
import { BatchDescriptionConfirmModal } from "./BatchDescriptionConfirmModal";
import { backend } from "../../../../wailsjs/go/models";

export interface BatchDescriptionProgressProps {
  readonly playlistId?: string;
  readonly videos: readonly backend.CatalogVideoDraft[];
  readonly selectedVideoIds?: ReadonlySet<string>;
  readonly onVideoUpdated?: (videoId: string, description: string) => void;
  readonly onCompleted?: () => void;
}

interface PendingAction {
  readonly type: "all" | "selected" | "unsynced" | "unsynced-50";
  readonly targetCount: number;
  readonly quotaUnits: number;
}

function getDescriptionItemStatusDetails(item: BatchDescriptionItem): {
  readonly text: string;
  readonly className: string;
  readonly icon: LucideIcon;
  readonly spinning?: boolean;
} {
  switch (item.status) {
    case "done":
      return { text: "Done", className: "text-success", icon: CheckCircle2 };
    case "failed":
      return { text: item.error || "Failed", className: "text-destructive", icon: XCircle };
    case "uploading":
      return { text: "Updating...", className: "text-accent", icon: Loader2, spinning: true };
    case "skipped":
      return { text: "Skipped", className: "text-text-muted", icon: MinusCircle };
    default:
      return { text: "Pending", className: "text-text-muted", icon: Clock };
  }
}

export const BatchDescriptionProgress: FC<BatchDescriptionProgressProps> = ({
  playlistId,
  videos,
  selectedVideoIds,
  onVideoUpdated,
  onCompleted,
}) => {
  const { defaultVideoDescription } = useAppStore();

  const [customDescription, setCustomDescription] = useState(
    defaultVideoDescription || ""
  );

  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const inputItems: readonly BatchDescriptionInputItem[] = useMemo(() => {
    return videos.map((v) => ({
      videoId: v.videoId,
      title: v.title,
      currentDescription: v.description || "",
    }));
  }, [videos]);

  const {
    items: batchItems,
    running,
    isDone,
    syncedCount,
    unsyncedCount,
    progress,
    storedTargetDescription,
    start,
    startSelected,
    startUnsynced,
    retryFailed,
    cancel,
  } = useBatchDescriptionUpdate({
    playlistId,
    targetDescription: customDescription,
    items: inputItems,
    onVideoUpdated,
    onCompleted,
  });

  useEffect(() => {
    if (storedTargetDescription !== undefined) {
      setCustomDescription(storedTargetDescription);
    } else {
      setCustomDescription(defaultVideoDescription || "");
    }
  }, [playlistId, storedTargetDescription, defaultVideoDescription]);

  const selectedCount = selectedVideoIds ? selectedVideoIds.size : 0;

  const effectiveQuota = useMemo(() => {
    if (selectedCount > 0) return selectedCount * 50;
    if (unsyncedCount > 0) return unsyncedCount * 50;
    return videos.length * 50;
  }, [selectedCount, unsyncedCount, videos.length]);

  const percent =
    progress.total > 0
      ? Math.round((progress.current / progress.total) * 100)
      : 0;

  const isCustomModified =
    customDescription.trim() !== (defaultVideoDescription || "").trim();

  const activeItem = running
    ? batchItems.find((item) => item.status === "uploading")
    : undefined;

  const hasFailures = progress.failCount > 0;
  const isPartialFailure = isDone && hasFailures && progress.successCount > 0;
  const isAllFailed = isDone && hasFailures && progress.successCount === 0;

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

  const handleResetToDefault = useCallback(() => {
    setCustomDescription(defaultVideoDescription || "");
  }, [defaultVideoDescription]);

  const handleOpenConfirm = useCallback(
    (type: PendingAction["type"]) => {
      let targetCount = 0;
      switch (type) {
        case "selected":
          targetCount = selectedCount;
          break;
        case "unsynced":
          targetCount = unsyncedCount;
          break;
        case "unsynced-50":
          targetCount = Math.min(50, unsyncedCount);
          break;
        case "all":
          targetCount = videos.length;
          break;
      }
      setPendingAction({
        type,
        targetCount,
        quotaUnits: targetCount * 50,
      });
    },
    [selectedCount, unsyncedCount, videos.length]
  );

  const handleConfirmAction = useCallback(async () => {
    const action = pendingAction;
    setPendingAction(null);
    if (!action) return;

    switch (action.type) {
      case "selected":
        if (selectedVideoIds && selectedVideoIds.size > 0) {
          await startSelected(Array.from(selectedVideoIds));
        }
        break;
      case "unsynced":
        await startUnsynced();
        break;
      case "unsynced-50":
        await startUnsynced(50);
        break;
      case "all":
        await start();
        break;
    }
  }, [pendingAction, selectedVideoIds, startSelected, startUnsynced, start]);

  const handleCloseModal = useCallback(() => {
    setPendingAction(null);
  }, []);

  const ResultIcon = resultIcon.Icon;

  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-4 space-y-3">
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-text-primary shrink-0">
            YouTube description batch
          </h4>
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap bg-success/10 text-success border border-success/25 tabular-nums">
              Synced: <span className="font-semibold">{syncedCount}</span>/{videos.length}
            </span>
            {unsyncedCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap bg-warning/10 text-warning border border-warning/25 tabular-nums">
                Needs desc: <span className="font-semibold">{unsyncedCount}</span>
              </span>
            )}
            {selectedCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap bg-accent/10 text-accent border border-accent/25 tabular-nums">
                Selected: <span className="font-semibold">{selectedCount}</span>
              </span>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
            <label
              htmlFor={`batch-desc-template-${playlistId || "default"}`}
              className="font-medium text-text-secondary"
            >
              Description template to apply:
            </label>
            <div className="flex items-center gap-2">
              {isCustomModified && (
                <button
                  type="button"
                  onClick={handleResetToDefault}
                  disabled={running}
                  className="text-accent hover:underline text-xs font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                >
                  Use default config
                </button>
              )}
              <span className="font-mono text-xs tabular-nums">
                {customDescription.length} / 5,000
              </span>
            </div>
          </div>
          <textarea
            id={`batch-desc-template-${playlistId || "default"}`}
            value={customDescription}
            onChange={(e) => setCustomDescription(e.target.value)}
            disabled={running}
            rows={3}
            maxLength={5000}
            placeholder="Enter description template to apply to playlist videos..."
            className="w-full bg-elevated/40 border border-border-subtle rounded-lg px-3 py-2 text-xs font-mono text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-150 motion-reduce:transition-none resize-y min-h-[70px] max-h-[160px] disabled:opacity-60"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-0.5">
          <p className="text-xs text-text-secondary">
            Estimated quota:{" "}
            <span className="font-mono text-text-primary font-medium tabular-nums">
              {effectiveQuota} units
            </span>{" "}
            (50 units per video)
          </p>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!running && (
              <>
                {selectedCount > 0 && (
                  <Tooltip label={`Update description for ${selectedCount} selected videos`}>
                    <button
                      type="button"
                      onClick={() => handleOpenConfirm("selected")}
                      disabled={!customDescription.trim()}
                      className="btn btn-primary btn-sm flex items-center gap-1.5"
                    >
                      <span>Update selected</span>
                      <span className="font-mono text-xs tabular-nums opacity-90">
                        ({selectedCount})
                      </span>
                    </button>
                  </Tooltip>
                )}

                {unsyncedCount > 0 && (
                  <>
                    <Tooltip label={`Update description for ${unsyncedCount} unsynced videos`}>
                      <button
                        type="button"
                        onClick={() => handleOpenConfirm("unsynced")}
                        disabled={!customDescription.trim()}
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
                          onClick={() => handleOpenConfirm("unsynced-50")}
                          disabled={!customDescription.trim()}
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

                {(unsyncedCount === 0 || selectedCount > 0) && (
                  <Tooltip
                    label={
                      unsyncedCount === 0
                        ? `Re-sync description for all ${videos.length} videos`
                        : `Update description for all ${videos.length} videos`
                    }
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenConfirm("all")}
                      disabled={videos.length === 0 || !customDescription.trim()}
                      className={`btn btn-sm ${
                        selectedCount > 0 || unsyncedCount > 0
                          ? "btn-secondary"
                          : "btn-primary"
                      }`}
                    >
                      {unsyncedCount === 0
                        ? `Re-sync all (${videos.length})`
                        : `Update all (${videos.length})`}
                    </button>
                  </Tooltip>
                )}

                {isDone && hasFailures && (
                  <button
                    type="button"
                    onClick={retryFailed}
                    className="btn btn-secondary btn-sm"
                  >
                    Retry failed
                  </button>
                )}
              </>
            )}

            {running && (
              <button
                type="button"
                onClick={cancel}
                className="btn btn-danger btn-sm"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>

      {(running || isDone) && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-2 pt-2 border-t border-border-subtle animate-in fade-in duration-150 motion-reduce:animate-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-text-secondary flex items-center gap-1.5 min-w-0">
              {running ? (
                <>
                  <Loader2
                    size={iconSizes.metadata}
                    aria-hidden="true"
                    className="text-accent animate-spin motion-reduce:animate-none shrink-0"
                  />
                  <span className="tabular-nums truncate">
                    Updating video descriptions... ({progress.current} / {progress.total} processed)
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
                      ? "Batch description update failed"
                      : isPartialFailure
                        ? "Batch description update finished with failures"
                        : "Batch description update finished"}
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
                {progress.successCount} succeeded, {progress.failCount} failed
              </span>
            ) : (
              <span className="font-mono text-xs text-accent font-medium tabular-nums shrink-0">
                {percent}%
              </span>
            )}
          </div>

          <div
            role="progressbar"
            aria-label="Batch description update progress"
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

          {running && activeItem && (
            <p className="text-xs text-text-secondary font-mono truncate">
              Current: {activeItem.title || activeItem.videoId}
            </p>
          )}
        </div>
      )}

      {(running || isDone) && batchItems.length > 0 && (
        <div className="max-h-40 overflow-y-auto space-y-1.5 pt-2 border-t border-border-subtle/60 text-xs custom-scrollbar">
          {batchItems.map((item) => {
            const statusDetails = getDescriptionItemStatusDetails(item);
            const StatusIcon = statusDetails.icon;
            return (
              <div
                key={item.videoId}
                className="flex items-center justify-between gap-3 py-0.5 min-w-0"
              >
                <span
                  className="truncate min-w-0 flex-1 text-text-secondary font-mono"
                  title={item.title || item.videoId}
                >
                  {item.title || item.videoId}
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

      {pendingAction && (
        <BatchDescriptionConfirmModal
          isOpen={Boolean(pendingAction)}
          targetCount={pendingAction.targetCount}
          quotaUnits={pendingAction.quotaUnits}
          descriptionPreview={customDescription}
          onConfirm={handleConfirmAction}
          onClose={handleCloseModal}
          isUpdating={running}
        />
      )}
    </div>
  );
};
