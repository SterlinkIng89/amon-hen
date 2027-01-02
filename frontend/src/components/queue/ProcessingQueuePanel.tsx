import {
  Clapperboard,
  Layers,
  ScanSearch,
  Trash2,
  X,
  RotateCcw,
} from "lucide-react";
import {
  useProcessingQueueStore,
  type AnalysisQueueItem,
  type EditQueueItem,
} from "../../store/processingQueueStore";
import { formatEta } from "../../utils/etaFormat";
import { getFileBasename } from "../../utils/analysisProgressLabel";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function isActiveEdit(status: string): boolean {
  return status === "queued" || status === "running";
}

function isFinishedEdit(status: string): boolean {
  return status === "done" || status === "error" || status === "cancelled";
}

function isActiveAnalysis(state: string): boolean {
  return state === "queued" || state === "running";
}

function formatEditModeLabel(mode: string): string {
  return mode === "precise" ? "Precise" : "Fast";
}

const EDIT_STAGE_LABELS: Record<string, string> = {
  queued: "Queued",
  render: "Rendering",
  verify: "Verifying",
  transfer: "Transferring to library drive",
  backup: "Backing up original",
  commit: "Committing",
  waveform: "Building waveform",
  detect: "Detecting pauses",
  restore: "Restoring original",
};

function formatEditStageLabel(status: string, stage: string): string {
  if (status === "done") return "Completed";
  if (status === "error") return "Failed";
  if (status === "cancelled") return "Cancelled";
  if (status === "queued") return "Queued";
  return EDIT_STAGE_LABELS[stage] ?? "Processing";
}

function formatAnalysisStateLabel(state: string): string {
  switch (state) {
    case "queued":
      return "Queued";
    case "running":
      return "Scanning";
    case "ready":
    case "done":
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "skipped":
      return "Skipped";
    default:
      return "Scanning";
  }
}

function getStageTextClass(statusOrState: string): string {
  switch (statusOrState) {
    case "running":
      return "text-accent";
    case "done":
    case "ready":
    case "completed":
      return "text-success";
    case "error":
    case "failed":
      return "text-destructive";
    case "cancelled":
    case "skipped":
      return "text-warning";
    default:
      return "text-text-secondary";
  }
}

function getProgressBarClass(statusOrState: string): string {
  switch (statusOrState) {
    case "done":
    case "ready":
    case "completed":
      return "bg-success";
    case "error":
    case "failed":
      return "bg-destructive";
    case "cancelled":
    case "skipped":
      return "bg-warning";
    case "queued":
      return "bg-text-muted";
    default:
      return "bg-accent";
  }
}

interface EditJobRowProps {
  readonly item: EditQueueItem;
  readonly onCancel: (jobId: string) => void;
  readonly onRetry: (jobId: string, mode?: string) => void;
}

function EditJobRow({ item, onCancel, onRetry }: EditJobRowProps) {
  const active = isActiveEdit(item.status);
  const canCancel =
    item.status === "queued" || (item.status === "running" && item.cancellable);
  const canRetry = item.status === "error" || item.status === "cancelled";
  const showPreciseRetry =
    canRetry && (item.mode !== "precise" || Boolean(item.preciseRequired));
  const percent = clampPercent(item.percent);
  const stageLabel = formatEditStageLabel(item.status, item.stage);
  const modeLabel = formatEditModeLabel(item.mode);
  const etaLabel = active ? formatEta(item.etaSeconds) : null;
  const displayName = item.fileName || getFileBasename(item.path);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-lg bg-card border border-border-subtle min-w-0">
      {/* File metadata */}
      <div className="min-w-0 flex-1 flex flex-col gap-1">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="text-sm font-medium text-text-primary truncate min-w-0"
            title={displayName}
          >
            {displayName}
          </span>
          <span
            className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium shrink-0 border ${
              item.mode === "precise"
                ? "bg-accent/10 text-accent border-accent/25"
                : "bg-elevated text-text-secondary border-border-subtle"
            }`}
          >
            {modeLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs min-w-0">
          <span className={`font-medium ${getStageTextClass(item.status)}`}>
            {stageLabel}
          </span>
          {etaLabel && (
            <>
              <span className="text-text-muted" aria-hidden="true">
                -
              </span>
              <span className="text-text-secondary tabular-nums">{etaLabel}</span>
            </>
          )}
        </div>

        {item.error && (
          <p className="text-xs text-destructive break-words">{item.error}</p>
        )}
      </div>

      {/* Progress bar */}
      <div className="flex items-center gap-2.5 sm:w-44 md:w-56 shrink-0 min-w-0">
        <div
          className="flex-1 min-w-0 h-1.5 bg-elevated rounded-full overflow-hidden"
          role="progressbar"
          aria-label={`Edit progress for ${displayName}`}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${getProgressBarClass(item.status)}`}
            style={{ width: `${percent}%` }}
          />
        </div>
        <span className="text-xs font-medium tabular-nums text-text-secondary w-9 text-right shrink-0">
          {percent}%
        </span>
      </div>

      {/* Actions */}
      {(canCancel || canRetry) && (
        <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap justify-end">
          {canCancel && (
            <button
              type="button"
              onClick={() => onCancel(item.jobId)}
              aria-label={`Cancel edit ${displayName}`}
              className="btn btn-secondary btn-sm gap-1 whitespace-nowrap motion-reduce:transition-none"
            >
              <X size={14} aria-hidden="true" />
              <span>Cancel</span>
            </button>
          )}
          {canRetry && (
            <button
              type="button"
              onClick={() => onRetry(item.jobId)}
              aria-label={`Retry edit ${displayName}`}
              className="btn btn-secondary btn-sm gap-1 whitespace-nowrap motion-reduce:transition-none"
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
          {showPreciseRetry && (
            <button
              type="button"
              onClick={() => onRetry(item.jobId, "precise")}
              aria-label={`Retry ${displayName} with Precise`}
              className="btn btn-primary btn-sm gap-1 whitespace-nowrap motion-reduce:transition-none"
            >
              <span>Retry with Precise</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface AnalysisJobRowProps {
  readonly item: AnalysisQueueItem;
  readonly onCancel: (path: string) => void;
}

function AnalysisJobRow({ item, onCancel }: AnalysisJobRowProps) {
  const active = isActiveAnalysis(item.state);
  const percent = clampPercent(item.percent);
  const statusLabel = formatAnalysisStateLabel(item.state);
  const etaLabel = active ? formatEta(item.etaSeconds) : null;
  const displayName = getFileBasename(item.path);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-lg bg-card border border-border-subtle min-w-0">
      {/* File metadata */}
      <div className="min-w-0 flex-1 flex flex-col gap-1">
        <span
          className="text-sm font-medium text-text-primary truncate min-w-0"
          title={displayName}
        >
          {displayName}
        </span>

        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs min-w-0">
          <span className={`font-medium ${getStageTextClass(item.state)}`}>
            {statusLabel}
          </span>
          {etaLabel && (
            <>
              <span className="text-text-muted" aria-hidden="true">
                -
              </span>
              <span className="text-text-secondary tabular-nums">{etaLabel}</span>
            </>
          )}
        </div>

        {item.error && (
          <p className="text-xs text-destructive break-words">{item.error}</p>
        )}
      </div>

      {/* Progress bar */}
      <div className="flex items-center gap-2.5 sm:w-44 md:w-56 shrink-0 min-w-0">
        <div
          className="flex-1 min-w-0 h-1.5 bg-elevated rounded-full overflow-hidden"
          role="progressbar"
          aria-label={`Pause scan progress for ${displayName}`}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${getProgressBarClass(item.state)}`}
            style={{ width: `${percent}%` }}
          />
        </div>
        <span className="text-xs font-medium tabular-nums text-text-secondary w-9 text-right shrink-0">
          {percent}%
        </span>
      </div>

      {/* Actions */}
      {active && (
        <div className="flex items-center gap-2 shrink-0 justify-end">
          <button
            type="button"
            onClick={() => onCancel(item.path)}
            aria-label={`Cancel pause scan ${displayName}`}
            className="btn btn-secondary btn-sm gap-1 whitespace-nowrap motion-reduce:transition-none"
          >
            <X size={14} aria-hidden="true" />
            <span>Cancel</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function ProcessingQueuePanel() {
  const editItems = useProcessingQueueStore((s) => s.editItems);
  const analysisItems = useProcessingQueueStore((s) => s.analysisItems);
  const cancelEdit = useProcessingQueueStore((s) => s.cancelEdit);
  const retryEdit = useProcessingQueueStore((s) => s.retryEdit);
  const clearCompletedEdits = useProcessingQueueStore(
    (s) => s.clearCompletedEdits,
  );
  const cancelPauseAnalysis = useProcessingQueueStore(
    (s) => s.cancelPauseAnalysis,
  );

  const hasCompletedEdits = editItems.some((item) =>
    isFinishedEdit(item.status),
  );
  const isEmpty = editItems.length === 0 && analysisItems.length === 0;

  if (isEmpty) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 py-16 animate-fadeIn motion-reduce:animate-none">
        <div className="w-16 h-16 rounded-2xl bg-elevated border border-border-subtle flex items-center justify-center">
          <Layers
            size={24}
            strokeWidth={1.75}
            className="text-text-muted"
            aria-hidden="true"
          />
        </div>
        <div className="text-center max-w-sm">
          <p className="text-sm font-semibold text-text-primary">
            No processing jobs
          </p>
          <p className="text-xs text-text-secondary leading-relaxed mt-1.5">
            Background video edits and pause detection scans will appear here
            with live progress and controls.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 pb-12 min-w-0">
      {/* Section: Video Edits */}
      <section aria-label={`Video Edits (${editItems.length})`} className="min-w-0">
        <div className="flex items-center justify-between gap-2 mb-2 px-1 min-w-0">
          <h2 className="text-xs font-semibold text-text-secondary flex items-center gap-1.5 tabular-nums min-w-0">
            <Clapperboard size={14} aria-hidden="true" className="shrink-0" />
            <span className="truncate">Video Edits ({editItems.length})</span>
          </h2>
          {hasCompletedEdits && (
            <button
              type="button"
              onClick={() => void clearCompletedEdits()}
              className="btn btn-secondary btn-sm gap-1.5 whitespace-nowrap shrink-0 motion-reduce:transition-none"
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Clear completed</span>
            </button>
          )}
        </div>

        {editItems.length === 0 ? (
          <p className="text-xs text-text-muted px-3 py-4 rounded-lg border border-border-subtle bg-elevated/40">
            No video edit jobs queued or active.
          </p>
        ) : (
          <div className="flex flex-col gap-2 min-w-0">
            {editItems.map((item) => (
              <EditJobRow
                key={item.jobId}
                item={item}
                onCancel={(jobId) => void cancelEdit(jobId)}
                onRetry={(jobId, mode) => void retryEdit(jobId, mode)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Section: Pause Detection */}
      <section
        aria-label={`Pause Detection (${analysisItems.length})`}
        className="min-w-0"
      >
        <h2 className="text-xs font-semibold text-text-secondary mb-2 px-1 flex items-center gap-1.5 tabular-nums min-w-0">
          <ScanSearch size={14} aria-hidden="true" className="shrink-0" />
          <span className="truncate">
            Pause Detection ({analysisItems.length})
          </span>
        </h2>

        {analysisItems.length === 0 ? (
          <p className="text-xs text-text-muted px-3 py-4 rounded-lg border border-border-subtle bg-elevated/40">
            No pause detection scans queued or active.
          </p>
        ) : (
          <div className="flex flex-col gap-2 min-w-0">
            {analysisItems.map((item) => (
              <AnalysisJobRow
                key={`${item.path}:${item.revision}`}
                item={item}
                onCancel={(path) => void cancelPauseAnalysis(path)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
