import { FC, useEffect, useCallback, useState } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Info, Loader2, X, XCircle } from "lucide-react";
import { backend } from "../../../../wailsjs/go/models";
import { EventsOn } from "../../../../wailsjs/runtime/runtime";
import { Tooltip } from "../../ui/Tooltip";

export interface CatalogTitleProgress {
  readonly current: number;
  readonly total: number;
  readonly videoId: string;
  readonly title: string;
  readonly percentage: number;
}

export interface YouTubeTitleUpdateModalProps {
  readonly isOpen: boolean;
  readonly changes: readonly backend.CatalogTitleChange[];
  readonly isLoadingPreview?: boolean;
  readonly isApplying: boolean;
  readonly result: backend.CatalogTitleUpdateResult | null;
  readonly error?: string | null;
  readonly progress?: CatalogTitleProgress | null;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly title?: string;
  readonly description?: string;
  readonly confirmLabel?: string;
}

export const YouTubeTitleUpdateModal: FC<YouTubeTitleUpdateModalProps> = ({
  isOpen,
  changes,
  isLoadingPreview = false,
  isApplying,
  result,
  error,
  progress: externalProgress,
  onConfirm,
  onClose,
  title,
  description,
  confirmLabel,
}) => {
  const [internalProgress, setInternalProgress] = useState<CatalogTitleProgress | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setInternalProgress(null);
      return;
    }
    const unsub = EventsOn(
      "catalog:title-update-progress",
      (data: CatalogTitleProgress) => {
        setInternalProgress(data);
      }
    );
    return () => {
      unsub();
    };
  }, [isOpen]);

  const activeProgress = externalProgress ?? internalProgress;
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isApplying) {
        onClose();
      }
    },
    [isApplying, onClose]
  );

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, handleKeyDown]);

  if (!isOpen) return null;

  const quotaCost = changes.length * 50;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="title-update-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 motion-reduce:animate-none"
    >
      <div className="w-full max-w-xl bg-surface border border-border-subtle rounded-2xl p-6 shadow-sm flex flex-col gap-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="title-update-modal-title" className="text-sm font-semibold text-text-primary">
              {title || "Update YouTube video titles"}
            </h3>
            <p className="text-xs text-text-secondary mt-1">
              {description || "Synchronize video titles on YouTube to match renumbered episode numbers."}
            </p>
          </div>
          {!isApplying && (
            <Tooltip label="Close dialog">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="btn btn-secondary btn-sm px-1.5 shrink-0 motion-reduce:transition-none"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </Tooltip>
          )}
        </div>

        {/* Destination & Quota Info Alert */}
        <div className="p-3 rounded-xl border border-info/25 bg-info/10 text-info text-xs flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Info size={14} aria-hidden="true" className="shrink-0" />
            <span>
              {changes.length} video title{changes.length === 1 ? "" : "s"} will be updated via YouTube API.
            </span>
          </div>
          <span className="font-mono text-xs font-semibold tabular-nums shrink-0">
            ~{quotaCost} quota units
          </span>
        </div>

        {/* Live Progress Bar during Update */}
        {isApplying && (
          <div className="p-3.5 rounded-xl border border-info/30 bg-info/10 flex flex-col gap-2.5 animate-in fade-in duration-150 motion-reduce:animate-none">
            <div className="flex items-center justify-between gap-2 text-xs font-medium">
              <span className="text-text-primary flex items-center gap-2 min-w-0">
                <Loader2 size={14} aria-hidden="true" className="text-info animate-spin motion-reduce:animate-none shrink-0" />
                <span className="tabular-nums">
                  {activeProgress
                    ? `Updating video ${activeProgress.current} of ${activeProgress.total}...`
                    : "Preparing title updates on YouTube..."}
                </span>
              </span>
              <span className="font-mono text-info font-semibold text-xs tabular-nums shrink-0">
                {activeProgress ? `${activeProgress.percentage}%` : "0%"}
              </span>
            </div>

            {/* Progress Bar Track */}
            <div className="w-full h-2 rounded-full bg-elevated overflow-hidden border border-border-subtle">
              <div
                role="progressbar"
                aria-valuenow={activeProgress?.percentage ?? 0}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-full bg-info transition-all duration-200 ease-out rounded-full motion-reduce:transition-none"
                style={{ width: `${Math.max(2, Math.min(100, activeProgress?.percentage ?? 0))}%` }}
              />
            </div>

            {activeProgress?.title && (
              <p className="text-xs text-text-secondary truncate font-mono" title={activeProgress.title}>
                {activeProgress.title}
              </p>
            )}
          </div>
        )}

        {/* Result notification */}
        {result && (
          <div className="p-3 rounded-xl border border-success/25 bg-success/10 text-success text-xs flex flex-col gap-1">
            <p className="font-medium flex items-center gap-1.5 tabular-nums">
              <CheckCircle2 size={14} aria-hidden="true" className="shrink-0" />
              Successfully updated {result.updated.length} title{result.updated.length === 1 ? "" : "s"} on YouTube.
            </p>
            {Object.keys(result.failed).length > 0 && (
              <p className="text-destructive flex items-center gap-1.5 tabular-nums">
                <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
                {Object.keys(result.failed).length} video{Object.keys(result.failed).length === 1 ? "" : "s"} failed to update.
              </p>
            )}
          </div>
        )}

        {/* Error notification */}
        {error && (
          <div role="alert" className="p-3 rounded-xl border border-destructive/40 bg-destructive/10 text-destructive text-xs flex items-start gap-2">
            <AlertCircle size={14} aria-hidden="true" className="shrink-0 mt-0.5" />
            <span className="break-words">{error}</span>
          </div>
        )}

        {/* Changes List */}
        <div className="flex flex-col gap-2 max-h-72 overflow-y-auto custom-scrollbar pr-1">
          {isLoadingPreview ? (
            <div className="py-8 text-center text-xs text-text-secondary">
              Loading preview changes...
            </div>
          ) : changes.length === 0 ? (
            <div className="py-8 text-center text-xs text-text-secondary">
              No title changes needed. All video titles already match their assigned episode.
            </div>
          ) : (
            changes.map((ch) => {
              const isCurrent = isApplying && activeProgress?.videoId === ch.videoId;
              const isDone = result?.updated.includes(ch.videoId);
              const failedMessage = result?.failed[ch.videoId];
              const isFailed = Boolean(failedMessage);

              return (
                <div
                  key={ch.videoId}
                  className={`p-3 rounded-xl border transition-colors duration-150 motion-reduce:transition-none flex flex-col gap-1.5 ${
                    isCurrent
                      ? "border-info/60 bg-info/10"
                      : isDone
                      ? "border-success/30 bg-success/5"
                      : isFailed
                      ? "border-destructive/30 bg-destructive/5"
                      : "border-border-subtle bg-elevated/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-mono">
                    <span className="text-text-secondary truncate">{ch.videoId}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {isCurrent && (
                        <span className="inline-flex items-center gap-1 text-info font-medium text-xs">
                          <Loader2 size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                          Updating...
                        </span>
                      )}
                      {isDone && (
                        <span className="inline-flex items-center gap-1 text-success font-medium text-xs">
                          <CheckCircle2 size={14} aria-hidden="true" />
                          Updated
                        </span>
                      )}
                      {isFailed && (
                        <span className="inline-flex items-center gap-1 text-destructive font-medium text-xs">
                          <XCircle size={14} aria-hidden="true" />
                          Failed
                        </span>
                      )}
                      {ch.oldEpisode !== ch.newEpisode &&
                      ((ch.oldEpisode && ch.oldEpisode > 0) || (ch.newEpisode && ch.newEpisode > 0)) ? (
                        <div className="flex items-center gap-1 shrink-0 text-xs font-mono tabular-nums">
                          <span className="text-destructive">Ep {ch.oldEpisode}</span>
                          <ArrowRight size={14} aria-hidden="true" className="text-text-secondary" />
                          <span className="text-success font-semibold">Ep {ch.newEpisode}</span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div className="text-xs space-y-1.5 mt-1">
                    {ch.oldTitle && (
                      <div className="flex items-start gap-2 text-xs">
                        <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-destructive/10 text-destructive shrink-0 border border-destructive/25">
                          Current
                        </span>
                        <span className="text-text-secondary line-through break-words">
                          {ch.oldTitle}
                        </span>
                      </div>
                    )}
                    <div className="flex items-start gap-2 text-xs">
                      <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-success/10 text-success shrink-0 border border-success/25">
                        Corrected
                      </span>
                      <span className="text-text-primary font-medium break-words">
                        {ch.newTitle}
                      </span>
                    </div>
                    {failedMessage && (
                      <p className="text-xs text-destructive break-words pt-0.5">
                        {failedMessage}
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border-subtle">
          <button
            type="button"
            onClick={onClose}
            disabled={isApplying}
            className="btn btn-secondary btn-sm motion-reduce:transition-none"
          >
            {result ? "Close" : "Cancel"}
          </button>
          {!result && changes.length > 0 && (
            <button
              type="button"
              onClick={onConfirm}
              disabled={isApplying || isLoadingPreview}
              className="btn btn-primary btn-sm px-4 motion-reduce:transition-none"
            >
              {isApplying
                ? activeProgress
                  ? `Updating (${activeProgress.current}/${activeProgress.total})...`
                  : "Updating on YouTube..."
                : confirmLabel || (changes.length === 1 ? "Update title" : `Update ${changes.length} titles`)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default YouTubeTitleUpdateModal;
