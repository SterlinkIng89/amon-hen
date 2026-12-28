import React from "react";
import type { EditSaveMode } from "./EditSaveDialog";

interface EditSaveProgressDialogProps {
  readonly mode: EditSaveMode;
  readonly stage: string;
  readonly percent: number;
  readonly cancellable: boolean;
  readonly onCancel: () => void;
}

export function formatStageLabel(stage: string): string {
  switch (stage) {
    case "render":
      return "Rendering";
    case "verify":
      return "Verifying";
    case "backup":
      return "Backing up original";
    case "commit":
      return "Committing";
    default:
      return stage;
  }
}

export function EditSaveProgressDialog({
  mode,
  stage,
  percent,
  cancellable,
  onCancel,
}: EditSaveProgressDialogProps): JSX.Element {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Saving edited video"
      data-testid="edit-save-progress"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-sm max-h-[calc(100vh-2rem)] overflow-y-auto custom-scrollbar rounded-md bg-elevated border border-border-medium p-4 flex flex-col gap-3 shadow-sm text-text-primary">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-sm">Saving edited video</span>
          <span className="tabular-nums text-text-secondary">{percent}%</span>
        </div>
        <div className="text-xs text-text-secondary">
          {formatStageLabel(stage)} - {mode === "precise" ? "Precise" : "Fast"} mode
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-2 w-full rounded-sm bg-base border border-border-subtle overflow-hidden"
        >
          <div
            className="h-full bg-accent transition-all duration-150"
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="flex items-center justify-end gap-2">
          {cancellable && stage !== "commit" ? (
            <button
              type="button"
              onClick={onCancel}
              aria-label="Cancel save"
              className="btn btn-sm btn-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Cancel
            </button>
          ) : (
            <span className="text-xs text-text-secondary">
              Committing edited recording. Do not close this window.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
