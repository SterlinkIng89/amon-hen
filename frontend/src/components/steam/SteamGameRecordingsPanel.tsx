import React from "react";
import { AlertCircle, HardDrive, Play, Plus, RefreshCw } from "lucide-react";
import type { backend } from "../../../wailsjs/go/models";
import type { RecordingsLoadState } from "../../hooks/useSteamGameRecordings";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

export interface SteamGameRecordingsPanelProps {
  readonly appId: number;
  readonly recordings: readonly backend.SteamGameRecording[];
  readonly loadState: RecordingsLoadState;
  readonly selectedRecordingRef?: string | null;
  readonly fillHeight?: boolean;
  readonly onRetryLoad: () => void;
  readonly onAddNoteForRecording: (recording: backend.SteamGameRecording) => void;
}

function formatRecordingDate(recordedAt: string): string {
  if (!recordedAt) {
    return "Unknown date";
  }
  const date = new Date(recordedAt);
  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatRecordingDuration(durationSeconds: number): string {
  if (!durationSeconds || durationSeconds <= 0) {
    return "—";
  }
  const hours = Math.floor(durationSeconds / 3600);
  const minutes = Math.floor((durationSeconds % 3600) / 60);
  const seconds = durationSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }
  return `${seconds}s`;
}

const SOURCE_BADGE_META: Record<
  string,
  {
    readonly label: string;
    readonly className: string;
    readonly kind: "youtube" | "local";
  }
> = {
  youtube: {
    label: "YouTube",
    className: "bg-destructive/10 border-destructive/30 text-destructive",
    kind: "youtube",
  },
  local: {
    label: "Local",
    className: "bg-info/10 border-info/30 text-info",
    kind: "local",
  },
};

function getSourceBadge(source: string): {
  readonly label: string;
  readonly className: string;
  readonly kind: "youtube" | "local" | "other";
} {
  return (
    SOURCE_BADGE_META[source] ?? {
      label: source || "Recording",
      className: "bg-elevated border-border-subtle text-text-muted",
      kind: "other",
    }
  );
}

export function SteamGameRecordingsPanel({
  appId,
  recordings,
  loadState,
  selectedRecordingRef,
  fillHeight = false,
  onRetryLoad,
  onAddNoteForRecording,
}: SteamGameRecordingsPanelProps): React.JSX.Element {
  return (
    <section
      data-testid={`recordings-panel-${appId}`}
      aria-label="Game recordings"
      className={`flex flex-col gap-2 min-w-0 ${fillHeight ? "flex-1 min-h-0" : ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-foreground">Recordings</h4>
        {loadState.status === "ready" && (
          <span className="text-xs text-text-muted tabular-nums">
            {recordings.length} {recordings.length === 1 ? "recording" : "recordings"}
          </span>
        )}
      </div>

      {loadState.status === "loading" && (
        <div
          data-testid={`recordings-loading-${appId}`}
          aria-label="Loading recordings"
          className="flex flex-col gap-1.5"
        >
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="rounded-lg border border-border-subtle bg-base/50 px-3 py-2 flex items-center justify-between gap-3 animate-pulse motion-reduce:animate-none"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="h-5 w-16 rounded bg-elevated shrink-0" />
                <div className="h-3.5 w-40 rounded bg-elevated" />
              </div>
              <div className="h-7 w-20 rounded bg-elevated shrink-0" />
            </div>
          ))}
        </div>
      )}

      {loadState.status === "error" && (
        <div
          role="alert"
          data-testid={`recordings-error-${appId}`}
          className="rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 flex items-center justify-between gap-3"
        >
          <span className="flex items-start gap-2 text-xs text-destructive min-w-0 break-words">
            <AlertCircle size={iconSizes.metadata} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{loadState.message}</span>
          </span>
          <button
            type="button"
            data-testid={`recordings-retry-${appId}`}
            onClick={onRetryLoad}
            className="btn btn-sm btn-secondary motion-reduce:transition-none"
          >
            <RefreshCw size={iconSizes.metadata} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {loadState.status === "ready" && recordings.length === 0 && (
        <div
          data-testid={`recordings-empty-${appId}`}
          className="rounded-lg border border-dashed border-border-subtle bg-base/30 px-3 py-3 text-center"
        >
          <p className="text-xs text-text-muted">
            No recordings found for this game
          </p>
        </div>
      )}

      {loadState.status === "ready" && recordings.length > 0 && (
        <ul
          data-testid={`recordings-list-${appId}`}
          className={`overflow-y-auto custom-scrollbar pr-0.5 flex flex-col gap-1.5 min-w-0 ${
            fillHeight ? "flex-1 min-h-0" : "max-h-44"
          }`}
        >
          {recordings.map((recording) => {
            const sourceBadge = getSourceBadge(recording.source);
            const isSelected = selectedRecordingRef === recording.ref;
            const displayTitle = recording.title.trim() || recording.ref;

            return (
              <li
                key={`${recording.source}:${recording.ref}`}
                data-testid={`recording-item-${recording.source}-${recording.ref}`}
                className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-3 min-w-0 transition-colors duration-150 motion-reduce:transition-none ${
                  isSelected
                    ? "border-border-accent bg-accent-dim"
                    : "border-border-subtle bg-base/60"
                }`}
              >
                <div className="min-w-0 flex-1 flex flex-col gap-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border font-medium shrink-0 ${sourceBadge.className}`}
                    >
                      {sourceBadge.kind === "youtube" && (
                        <Play size={iconSizes.metadata} aria-hidden="true" />
                      )}
                      {sourceBadge.kind === "local" && (
                        <HardDrive size={iconSizes.metadata} aria-hidden="true" />
                      )}
                      <span>{sourceBadge.label}</span>
                    </span>
                    <span
                      title={displayTitle}
                      className="text-xs font-medium text-foreground truncate min-w-0"
                    >
                      {displayTitle}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-muted tabular-nums">
                    <span>{formatRecordingDate(recording.recordedAt)}</span>
                    <span aria-hidden="true">-</span>
                    <span>{formatRecordingDuration(recording.durationSeconds)}</span>
                  </div>
                </div>

                <Tooltip
                  label={
                    isSelected
                      ? "Selected for the new note"
                      : "Attach this recording to a new note"
                  }
                >
                  <button
                    type="button"
                    data-testid={`recording-add-note-${recording.source}-${recording.ref}`}
                    onClick={() => onAddNoteForRecording(recording)}
                    aria-pressed={isSelected}
                    className={`btn btn-sm shrink-0 whitespace-nowrap motion-reduce:transition-none ${
                      isSelected ? "btn-primary" : "btn-secondary"
                    }`}
                  >
                    <Plus size={iconSizes.metadata} aria-hidden="true" />
                    <span>Add note</span>
                  </button>
                </Tooltip>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
