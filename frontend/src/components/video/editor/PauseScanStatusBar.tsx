import { RotateCcw } from "lucide-react";
import type { PauseScanState } from "../../../hooks/usePauseDetection";
import { formatProgressLabel } from "../../../utils/analysisProgressLabel";

interface PauseScanStatusBarProps {
  readonly state: PauseScanState;
  readonly onCancel: () => void;
  readonly onRetry: () => void;
}

function ScanningStatusContent({
  percent,
  onCancel,
}: {
  readonly percent: number | null;
  readonly onCancel: () => void;
}): JSX.Element {
  const isDeterminate = percent !== null;
  const clamped = isDeterminate ? Math.max(0, Math.min(100, percent)) : 0;
  const label = formatProgressLabel("Scanning pauses", percent);

  return (
    <>
      <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0">
        <span className="shrink-0 tabular-nums text-text-primary font-medium">
          {label}
        </span>
        <div
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={isDeterminate ? clamped : undefined}
          className="relative h-1.5 flex-1 min-w-[80px] max-w-sm overflow-hidden rounded-sm bg-surface border border-border-subtle"
        >
          {isDeterminate ? (
            <div
              data-testid="pause-scan-progress-fill"
              className="h-full bg-info transition-[width] duration-200 motion-reduce:transition-none"
              style={{ width: `${clamped}%` }}
            />
          ) : (
            <div
              data-testid="pause-scan-progress-indeterminate"
              className="h-full w-1/3 bg-info/80 animate-pulse motion-reduce:animate-none"
            />
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel pause scan"
        className="btn btn-sm btn-secondary h-6 px-2 text-xs shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Cancel
      </button>
    </>
  );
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
      className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs text-text-secondary min-w-0"
    >
      {state.status === "queued" && (
        <>
          <span className="min-w-0 truncate">
            {state.position > 1
              ? `Waiting for another pause scan (position ${state.position})`
              : "Waiting for another pause scan"}
          </span>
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
        <ScanningStatusContent percent={state.percent} onCancel={onCancel} />
      )}
      {state.status === "empty" && (
        <span>No pauses detected. Manual cuts are unchanged.</span>
      )}
      {state.status === "error" && (
        <>
          <span className="text-destructive truncate min-w-0">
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
