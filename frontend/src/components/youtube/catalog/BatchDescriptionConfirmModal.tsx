import { FC, useEffect, useCallback } from "react";
import { AlignLeft, Info, X } from "lucide-react";
import { Tooltip } from "../../ui/Tooltip";
import { iconSizes } from "../../ui/iconSizes";

export interface BatchDescriptionConfirmModalProps {
  readonly isOpen: boolean;
  readonly targetCount: number;
  readonly quotaUnits: number;
  readonly descriptionPreview: string;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly isUpdating?: boolean;
}

export const BatchDescriptionConfirmModal: FC<BatchDescriptionConfirmModalProps> = ({
  isOpen,
  targetCount,
  quotaUnits,
  descriptionPreview,
  onConfirm,
  onClose,
  isUpdating = false,
}) => {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isUpdating) {
        onClose();
      }
    },
    [isUpdating, onClose]
  );

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, handleKeyDown]);

  if (!isOpen) return null;

  const canConfirm = !isUpdating && targetCount > 0 && descriptionPreview.trim().length > 0;
  const videoLabel = `${targetCount} video${targetCount === 1 ? "" : "s"}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-desc-confirm-title"
      aria-describedby="batch-desc-confirm-summary"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 motion-reduce:animate-none"
    >
      <div className="bg-surface border border-border-subtle rounded-2xl w-full max-w-lg max-h-[90vh] overflow-hidden shadow-sm flex flex-col">
        <div className="px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlignLeft
              size={iconSizes.emphasis}
              aria-hidden="true"
              className="text-accent shrink-0"
            />
            <h3
              id="batch-desc-confirm-title"
              className="text-sm font-semibold text-text-primary truncate"
            >
              Confirm description update
            </h3>
          </div>
          <Tooltip label="Close dialog">
            <button
              type="button"
              onClick={onClose}
              disabled={isUpdating}
              aria-label="Close dialog"
              className="btn btn-secondary btn-sm px-1.5 shrink-0"
            >
              <X size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        <div className="p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar min-h-0">
          <div
            id="batch-desc-confirm-summary"
            className="p-3.5 rounded-xl border border-info/25 bg-info/10 flex items-start gap-3"
          >
            <Info
              size={iconSizes.metadata}
              aria-hidden="true"
              className="text-info shrink-0 mt-0.5"
            />
            <div className="text-xs space-y-2 min-w-0 flex-1">
              <p className="font-medium text-text-primary leading-relaxed">
                Replace descriptions for{" "}
                <span className="font-semibold text-accent font-mono tabular-nums">
                  {videoLabel}
                </span>
                ?
              </p>
              <p className="text-text-secondary leading-relaxed">
                Existing YouTube descriptions will be completely replaced by the template below.
                Videos with identical descriptions will be skipped.
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 border-t border-info/20 text-xs">
                <span className="text-text-secondary">
                  Operation:{" "}
                  <span className="font-medium text-text-primary">Replace</span>
                </span>
                <span className="text-text-secondary">
                  Estimated quota:{" "}
                  <span className="font-mono font-semibold text-text-primary tabular-nums">
                    {quotaUnits} units
                  </span>{" "}
                  (50 units per video)
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
              <span>Example description preview:</span>
              <span className="font-mono tabular-nums shrink-0">
                {descriptionPreview.length} / 5,000 chars
              </span>
            </div>
            <div className="max-h-44 overflow-y-auto custom-scrollbar font-mono text-xs text-text-secondary bg-elevated/50 p-3 rounded-lg border border-border-subtle whitespace-pre-wrap break-words select-text">
              {descriptionPreview || (
                <span className="italic text-text-muted">Empty description</span>
              )}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-border-subtle bg-elevated/20 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isUpdating}
            className="btn btn-secondary btn-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!canConfirm}
            className="btn btn-primary btn-sm flex items-center gap-1.5"
          >
            <span>Apply & update YouTube</span>
            <span className="font-mono text-xs tabular-nums opacity-90">({targetCount})</span>
          </button>
        </div>
      </div>
    </div>
  );
};
