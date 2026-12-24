import React from "react";
import type { backend } from "../../../wailsjs/go/models";
import type { ActiveAutoAnalysis } from "../../store/analysisStatusStore";
import type { PauseScanState } from "../../store/pauseScanStore";
import {
  formatAnalysisOperationLabel,
  formatProgressLabel,
} from "../../utils/analysisProgressLabel";
import { formatDuration } from "../../utils/videoUtils";

export function isPositivePauseAnalysis(
  row?: backend.AnalysisRow,
): row is backend.AnalysisRow {
  return Boolean(row && row.hasPauses && row.pauseCount > 0);
}

export function areAnalysisRowsEqual(
  prev?: backend.AnalysisRow,
  next?: backend.AnalysisRow,
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;
  return (
    prev.path === next.path &&
    prev.revision === next.revision &&
    prev.state === next.state &&
    prev.pauseCount === next.pauseCount &&
    prev.pauseMs === next.pauseMs &&
    prev.hasWaveform === next.hasWaveform &&
    prev.hasPauses === next.hasPauses
  );
}

function getAnalysisStatusLabel(row: backend.AnalysisRow): string {
  switch (row.state) {
    case "ready":
      return row.hasWaveform && !row.hasPauses
        ? "Pause analysis not run"
        : "No pause suggestions";
    case "queued":
      return "Pause analysis queued";
    case "running":
      return "Pause analysis in progress";
    case "failed":
      return "Pause analysis failed";
    case "skipped":
      return "Pause analysis skipped";
    case "missing":
    default:
      return "Pause analysis unavailable";
  }
}

interface ProgressBarRowProps {
  readonly label: string;
  readonly percent: number | null;
  readonly testId: string;
}

function AnalysisProgressRow({
  label,
  percent,
  testId,
}: ProgressBarRowProps): React.ReactElement {
  const isDeterminate = percent !== null;
  const clamped = isDeterminate ? Math.max(0, Math.min(100, percent)) : 0;

  return (
    <div data-testid={testId} className="flex flex-col gap-1 w-full min-w-0">
      <span className="text-xs font-medium text-text-secondary tabular-nums truncate">
        {label}
      </span>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={isDeterminate ? clamped : undefined}
        className="relative h-1.5 w-full overflow-hidden rounded-sm bg-surface-overlay border border-border-subtle"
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
    </div>
  );
}

function renderRowFallback(analysis: backend.AnalysisRow): React.ReactElement {
  const srLabel = (
    <span className="sr-only" data-testid="analysis-status-label">
      {getAnalysisStatusLabel(analysis)}
    </span>
  );

  if (analysis.state === "running") {
    return (
      <>
        {srLabel}
        <AnalysisProgressRow
          label="Analyzing video"
          percent={null}
          testId="analysis-progress-active"
        />
      </>
    );
  }

  if (analysis.state === "queued") {
    return (
      <>
        {srLabel}
        <span
          data-testid="analysis-status-visible"
          className="inline-flex items-center self-start px-1.5 py-0.5 rounded-sm text-xs font-medium bg-surface-overlay text-text-secondary border border-border-subtle max-w-full truncate"
        >
          Analysis queued
        </span>
      </>
    );
  }

  if (analysis.state === "failed") {
    return (
      <>
        {srLabel}
        <span
          data-testid="analysis-status-visible"
          className="inline-flex items-center self-start px-1.5 py-0.5 rounded-sm text-xs font-medium bg-destructive/10 text-destructive border border-destructive/30 max-w-full truncate"
        >
          Analysis failed
        </span>
      </>
    );
  }

  if (isPositivePauseAnalysis(analysis)) {
    const count = analysis.pauseCount;
    const durationText = formatDuration(
      Math.max(0, Math.round(analysis.pauseMs / 1000)),
    );
    const accessibleText = `${count} pause ${
      count === 1 ? "suggestion" : "suggestions"
    } totaling ${durationText}`;

    return (
      <span
        data-testid="analysis-pause-badge"
        className="inline-flex items-center self-start px-1.5 py-0.5 rounded-sm text-xs font-medium bg-surface-overlay text-text-secondary border border-border-subtle tabular-nums max-w-full truncate"
        title={accessibleText}
        aria-label={accessibleText}
      >
        {count} {count === 1 ? "pause" : "pauses"} - {durationText}
      </span>
    );
  }

  return srLabel;
}

interface AnalysisPauseBadgeProps {
  readonly analysis?: backend.AnalysisRow;
  readonly scanState?: PauseScanState;
  readonly autoAnalysis?: ActiveAutoAnalysis | null;
}

export function AnalysisPauseBadge({
  analysis,
  scanState,
  autoAnalysis,
}: AnalysisPauseBadgeProps): React.ReactElement | null {
  if (scanState?.status === "scanning") {
    return (
      <AnalysisProgressRow
        label={formatProgressLabel("Scanning pauses", scanState.percent)}
        percent={scanState.percent}
        testId="analysis-progress-active"
      />
    );
  }

  if (scanState?.status === "queued") {
    const text =
      scanState.position > 1
        ? `Queued for pause scan (${scanState.position})`
        : "Queued for pause scan";
    return (
      <span
        data-testid="analysis-status-visible"
        className="inline-flex items-center self-start px-1.5 py-0.5 rounded-sm text-xs font-medium bg-surface-overlay text-text-secondary border border-border-subtle max-w-full truncate"
      >
        {text}
      </span>
    );
  }

  if (autoAnalysis) {
    const operation = formatAnalysisOperationLabel(autoAnalysis.stage);
    return (
      <AnalysisProgressRow
        label={formatProgressLabel(operation, autoAnalysis.percent)}
        percent={autoAnalysis.percent}
        testId="analysis-progress-active"
      />
    );
  }

  if (scanState?.status === "error") {
    return (
      <span
        data-testid="analysis-status-visible"
        className="inline-flex items-center self-start px-1.5 py-0.5 rounded-sm text-xs font-medium bg-destructive/10 text-destructive border border-destructive/30 max-w-full truncate"
        title={scanState.message}
      >
        Pause scan failed
      </span>
    );
  }

  if (scanState?.status === "empty") {
    return (
      <span
        data-testid="analysis-status-visible"
        className="inline-flex items-center self-start px-1.5 py-0.5 rounded-sm text-xs font-medium bg-surface-overlay text-text-secondary border border-border-subtle max-w-full truncate"
      >
        No pauses found
      </span>
    );
  }

  return analysis ? renderRowFallback(analysis) : null;
}
