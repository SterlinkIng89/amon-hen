import type { AnalysisStage } from "../store/analysisStatusStore";

export function normalizeAnalysisStage(raw: unknown): AnalysisStage {
  if (raw === "waveform" || raw === "pauses" || raw === "both") {
    return raw;
  }
  return "";
}

export function normalizeAnalysisPercent(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round(raw)));
}

export function formatAnalysisOperationLabel(stage: AnalysisStage): string {
  switch (stage) {
    case "pauses":
      return "Scanning pauses";
    case "waveform":
      return "Building waveform";
    case "both":
    default:
      return "Analyzing video";
  }
}

export function formatProgressLabel(
  operation: string,
  percent: number | null,
): string {
  if (percent === null) {
    return operation;
  }
  return `${operation} - ${Math.max(0, Math.min(100, Math.round(percent)))}%`;
}

export function getFileBasename(filePath: string): string {
  if (!filePath) return "";
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}
