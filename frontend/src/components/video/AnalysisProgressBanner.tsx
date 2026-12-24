import React, { useSyncExternalStore } from "react";
import { ArrowUpRight, Settings2, X } from "lucide-react";
import type { backend } from "../../../wailsjs/go/models";
import {
  getAnalysisStatusSnapshot,
  subscribeAnalysisStatus,
} from "../../store/analysisStatusStore";
import {
  cancelPauseScan,
  canonicalizeScanPath,
  getActivePauseScansSnapshot,
  subscribeAllPauseScans,
} from "../../store/pauseScanStore";
import {
  formatAnalysisOperationLabel,
  formatProgressLabel,
  getFileBasename,
  normalizeAnalysisPercent,
  normalizeAnalysisStage,
} from "../../utils/analysisProgressLabel";

interface AnalysisProgressBannerProps {
  readonly onOpenVideoByPath: (path: string) => void;
  readonly onOpenSettings: () => void;
}

function AutoAnalysisBannerRow({
  status,
  onOpenSettings,
}: {
  readonly status: backend.AnalysisStatus;
  readonly onOpenSettings: () => void;
}): React.ReactElement {
  const filename = getFileBasename(status.currentPath);
  const stage = normalizeAnalysisStage(status.currentStage);
  const percent = normalizeAnalysisPercent(status.percent);
  const label = formatProgressLabel(formatAnalysisOperationLabel(stage), percent);

  return (
    <div
      data-testid="analysis-banner-auto-item"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-1.5 min-w-0"
    >
      <div className="flex flex-1 flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        <span
          className="font-medium text-text-primary truncate max-w-[240px] sm:max-w-[360px] min-w-0"
          title={status.currentPath}
        >
          {filename}
        </span>
        <span className="shrink-0 tabular-nums text-text-secondary">
          {label}
        </span>
        <div
          role="progressbar"
          aria-label={`${filename} - ${label}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
          className="relative h-1.5 flex-1 min-w-[80px] max-w-xs overflow-hidden rounded-sm bg-surface border border-border-subtle"
        >
          {percent !== null ? (
            <div
              className="h-full bg-info transition-[width] duration-200 motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          ) : (
            <div className="h-full w-1/3 bg-info/80 animate-pulse motion-reduce:animate-none" />
          )}
        </div>
        {status.total > 0 && (
          <span className="shrink-0 tabular-nums text-text-muted">
            Queue {status.completed}/{status.total}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onOpenSettings}
        aria-label="Open analysis queue settings"
        className="btn btn-ghost btn-sm h-6 px-2 text-xs gap-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Settings2 size={12} aria-hidden="true" />
        <span>Settings</span>
      </button>
    </div>
  );
}

export function AnalysisProgressBanner({
  onOpenVideoByPath,
  onOpenSettings,
}: AnalysisProgressBannerProps): React.ReactElement | null {
  const manualScans = useSyncExternalStore(
    subscribeAllPauseScans,
    getActivePauseScansSnapshot,
    getActivePauseScansSnapshot,
  );
  const autoStatus = useSyncExternalStore(
    subscribeAnalysisStatus,
    getAnalysisStatusSnapshot,
    getAnalysisStatusSnapshot,
  );

  const manualCanonPaths = new Set(
    manualScans.map((scan) => canonicalizeScanPath(scan.targetPath)),
  );

  const autoRunning =
    autoStatus !== null &&
    autoStatus.state === "running" &&
    Boolean(autoStatus.currentPath) &&
    !manualCanonPaths.has(canonicalizeScanPath(autoStatus.currentPath));

  const autoWaiting =
    autoStatus !== null &&
    autoStatus.state === "waiting" &&
    autoStatus.total > autoStatus.completed + autoStatus.failed;

  if (manualScans.length === 0 && !autoRunning && !autoWaiting) {
    return null;
  }

  return (
    <div
      data-testid="analysis-progress-banner"
      aria-label="Active video analysis"
      className="flex flex-col divide-y divide-border-subtle border-b border-border-subtle bg-elevated text-xs text-text-secondary w-full min-w-0"
    >
      {manualScans.map((scan) => {
        const filename = getFileBasename(scan.targetPath);
        const isScanning = scan.status === "scanning";
        const isDeterminate = isScanning && scan.percent !== null;
        const operationLabel = isScanning
          ? formatProgressLabel("Scanning pauses", scan.percent)
          : scan.position > 1
            ? `Queued (${scan.position})`
            : "Queued";
        const clamped = isDeterminate
          ? Math.max(0, Math.min(100, scan.percent ?? 0))
          : 0;

        return (
          <div
            key={scan.key}
            data-testid="analysis-banner-manual-item"
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-1.5 min-w-0"
          >
            <div className="flex flex-1 flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              <span
                className="font-medium text-text-primary truncate max-w-[240px] sm:max-w-[360px] min-w-0"
                title={scan.targetPath}
              >
                {filename}
              </span>
              <span className="shrink-0 tabular-nums text-text-secondary">
                {operationLabel}
              </span>
              {isScanning && (
                <div
                  role="progressbar"
                  aria-label={`${filename} - ${operationLabel}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={isDeterminate ? clamped : undefined}
                  className="relative h-1.5 flex-1 min-w-[80px] max-w-xs overflow-hidden rounded-sm bg-surface border border-border-subtle"
                >
                  {isDeterminate ? (
                    <div
                      className="h-full bg-info transition-[width] duration-200 motion-reduce:transition-none"
                      style={{ width: `${clamped}%` }}
                    />
                  ) : (
                    <div className="h-full w-1/3 bg-info/80 animate-pulse motion-reduce:animate-none" />
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onOpenVideoByPath(scan.targetPath)}
                aria-label={`Open ${filename}`}
                className="btn btn-ghost btn-sm h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ArrowUpRight size={12} aria-hidden="true" />
                <span>Open</span>
              </button>
              <button
                type="button"
                onClick={() => cancelPauseScan(scan.key, scan.jobId)}
                aria-label={`Cancel pause scan for ${filename}`}
                className="btn btn-secondary btn-sm h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X size={12} aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
        );
      })}

      {autoRunning && autoStatus && (
        <AutoAnalysisBannerRow
          status={autoStatus}
          onOpenSettings={onOpenSettings}
        />
      )}

      {!autoRunning && autoWaiting && autoStatus && (
        <div
          data-testid="analysis-banner-auto-waiting"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 min-w-0"
        >
          <span className="min-w-0 truncate tabular-nums">
            Background analysis waiting - Queue {autoStatus.completed}/{autoStatus.total}
          </span>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open analysis queue settings"
            className="btn btn-ghost btn-sm h-6 px-2 text-xs gap-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Settings2 size={12} aria-hidden="true" />
            <span>Settings</span>
          </button>
        </div>
      )}
    </div>
  );
}
