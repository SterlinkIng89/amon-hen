import React from "react";
import type { backend } from "../../../wailsjs/go/models";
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
      return "No pause suggestions";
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

interface AnalysisPauseBadgeProps {
  readonly analysis: backend.AnalysisRow;
}

export function AnalysisPauseBadge({
  analysis,
}: AnalysisPauseBadgeProps): React.ReactElement {
  if (!isPositivePauseAnalysis(analysis)) {
    return (
      <span className="sr-only" data-testid="analysis-status-label">
        {getAnalysisStatusLabel(analysis)}
      </span>
    );
  }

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
