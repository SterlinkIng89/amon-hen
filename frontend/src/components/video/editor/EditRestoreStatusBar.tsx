import React from "react";
import type {
  FrozenRestoreRequest,
  RestoreState,
} from "../../../hooks/useEditRestore";

interface EditRestoreStatusBarProps {
  readonly restoreState: RestoreState;
  readonly onRetry: (request: FrozenRestoreRequest) => void;
  readonly onDismiss: () => void;
}

export function EditRestoreStatusBar({
  restoreState,
  onRetry,
  onDismiss,
}: EditRestoreStatusBarProps): JSX.Element | null {
  if (restoreState.status !== "restored" && restoreState.status !== "error") {
    return null;
  }

  return (
    <>
      {restoreState.status === "restored" && (
        <div
          role="status"
          data-testid="edit-restore-success"
          className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs text-text-primary"
        >
          <span>
            Original recording restored as the main file. Original backup kept
            locally. YouTube is unchanged.
          </span>
          <button
            type="button"
            onClick={onDismiss}
            className="btn btn-sm btn-ghost h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Dismiss
          </button>
        </div>
      )}

      {restoreState.status === "error" && (
        <div
          role="alert"
          data-testid="edit-restore-error"
          className="flex items-center justify-between gap-2 flex-wrap px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs min-w-0"
        >
          <span className="text-destructive min-w-0 break-words">
            Restore failed - {restoreState.message}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onRetry(restoreState.lastRequest)}
              className="btn btn-sm btn-secondary h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Retry restore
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
