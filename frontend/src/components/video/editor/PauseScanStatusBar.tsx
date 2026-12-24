import { RotateCcw } from "lucide-react";
import type { PauseScanState } from "../../../hooks/usePauseDetection";

interface PauseScanStatusBarProps {
  readonly state: PauseScanState;
  readonly onCancel: () => void;
  readonly onRetry: () => void;
}

export function PauseScanStatusBar({
  state,
  onCancel,
  onRetry,
}: PauseScanStatusBarProps): JSX.Element | null {
  if (state.status === "idle") {
    return null;
  }

  return (
    <div
      data-testid="pause-scan-status"
      className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs text-text-secondary"
    >
      {state.status === "queued" && (
        <>
          <span>Waiting for another pause scan...</span>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel pause scan"
            className="btn btn-sm btn-secondary h-6 px-2 text-xs shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Cancel
          </button>
        </>
      )}
      {state.status === "scanning" && (
        <>
          <span className="animate-pulse">Scanning pauses...</span>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel pause scan"
            className="btn btn-sm btn-secondary h-6 px-2 text-xs shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Cancel
          </button>
        </>
      )}
      {state.status === "empty" && (
        <span>No pauses detected. Manual cuts are unchanged.</span>
      )}
      {state.status === "error" && (
        <>
          <span className="text-destructive truncate">
            Pause detection unavailable - {state.message}
          </span>
          <button
            type="button"
            onClick={onRetry}
            aria-label="Retry pause detection"
            className="btn btn-sm btn-secondary h-6 px-2 text-xs gap-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </>
      )}
      {state.status === "done" && (
        <span>
          Found {state.count} pause suggestion{state.count === 1 ? "" : "s"}. Review below - nothing is removed automatically.
        </span>
      )}
    </div>
  );
}
