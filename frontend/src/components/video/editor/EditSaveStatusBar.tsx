import React from "react";
import type { EditSaveMode } from "./EditSaveDialog";
import type { FrozenSaveRequest, SaveState } from "../../../hooks/useEditSave";

interface EditSaveStatusBarProps {
  readonly blockedByQueue: boolean;
  readonly saveState: SaveState;
  readonly onRetry: (request: FrozenSaveRequest, mode: EditSaveMode) => void;
  readonly onDismiss: () => void;
}

export function EditSaveStatusBar({
  blockedByQueue,
  saveState,
  onRetry,
  onDismiss,
}: EditSaveStatusBarProps): JSX.Element | null {
  if (!blockedByQueue && saveState.status !== "saved" && saveState.status !== "error") {
    return null;
  }

  return (
    <>
      {blockedByQueue && (
        <div
          data-testid="edit-save-blocked-reason"
          className="px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs text-text-secondary"
        >
          Saving is disabled while an active, pending, or resumable upload queue entry targets this video.
        </div>
      )}

      {saveState.status === "saved" && (
        <div
          role="status"
          data-testid="edit-save-success"
          className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs text-text-primary"
        >
          <span>Edited video saved as the primary library recording. Original backup retained locally.</span>
          <button
            type="button"
            onClick={onDismiss}
            className="btn btn-sm btn-ghost h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Dismiss
          </button>
        </div>
      )}

      {saveState.status === "error" && (
        <div
          role="alert"
          data-testid="edit-save-error"
          className="flex items-center justify-between gap-2 flex-wrap px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs min-w-0"
        >
          <span className="text-destructive min-w-0 break-words">
            Save failed - {saveState.message}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                onRetry(
                  saveState.lastRequest,
                  saveState.preciseRequired ? "precise" : saveState.lastMode,
                )
              }
              className={
                saveState.preciseRequired
                  ? "btn btn-sm btn-primary h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  : "btn btn-sm btn-secondary h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              }
            >
              {saveState.preciseRequired ? "Retry with Precise" : "Retry save"}
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="btn btn-sm btn-ghost h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </>
  );
}
