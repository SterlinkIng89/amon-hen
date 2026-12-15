import React from "react";
import type { backend } from "../../../wailsjs/go/models";
import type { RecordingsLoadState } from "../../hooks/useSteamGameRecordings";

export interface SteamGameRecordingsPanelProps {
  readonly appId: number;
  readonly recordings: readonly backend.SteamGameRecording[];
  readonly loadState: RecordingsLoadState;
  readonly selectedRecordingRef?: string | null;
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
  { readonly label: string; readonly className: string }
> = {
  youtube: {
    label: "YouTube",
    className: "bg-rose-500/10 border-rose-500/25 text-rose-300",
  },
  local: {
    label: "Local",
    className: "bg-sky-500/10 border-sky-500/25 text-sky-300",
  },
};

function getSourceBadge(source: string): {
  readonly label: string;
  readonly className: string;
} {
  return (
    SOURCE_BADGE_META[source] ?? {
      label: source || "Recording",
      className: "bg-elevated border-border-subtle text-foreground-muted",
    }
  );
}

export function SteamGameRecordingsPanel({
  appId,
  recordings,
  loadState,
  selectedRecordingRef,
  onRetryLoad,
  onAddNoteForRecording,
}: SteamGameRecordingsPanelProps): React.JSX.Element {
  return (
    <section
      data-testid={`recordings-panel-${appId}`}
      aria-label="Game recordings"
      className="flex flex-col gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-foreground">Recordings</h4>
        {loadState.status === "ready" && (
          <span className="text-[11px] text-foreground-muted tabular-nums">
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
              className="rounded-lg border border-border-subtle bg-base/50 px-3 py-2 flex items-center justify-between gap-3 animate-pulse"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="h-4 w-14 rounded bg-elevated shrink-0" />
                <div className="h-3.5 w-40 rounded bg-elevated" />
              </div>
              <div className="h-6 w-16 rounded bg-elevated shrink-0" />
            </div>
          ))}
        </div>
      )}

      {loadState.status === "error" && (
        <div
          role="alert"
          data-testid={`recordings-error-${appId}`}
          className="rounded-lg border border-red-500/20 bg-red-500/10 p-2.5 flex items-center justify-between gap-3"
        >
          <span className="text-xs text-red-400">{loadState.message}</span>
          <button
            type="button"
            data-testid={`recordings-retry-${appId}`}
            onClick={onRetryLoad}
            className="text-xs px-2.5 py-1 rounded-md font-medium bg-surface border border-border-subtle text-foreground hover:bg-elevated transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Retry
          </button>
        </div>
      )}

      {loadState.status === "ready" && recordings.length === 0 && (
        <div
          data-testid={`recordings-empty-${appId}`}
          className="rounded-lg border border-dashed border-border-subtle bg-base/30 px-3 py-3 text-center"
        >
          <p className="text-xs text-foreground-muted">
            No recordings found for this game
          </p>
        </div>
      )}

      {loadState.status === "ready" && recordings.length > 0 && (
        <ul
          data-testid={`recordings-list-${appId}`}
          className="max-h-44 overflow-y-auto custom-scrollbar pr-0.5 flex flex-col gap-1.5"
        >
          {recordings.map((recording) => {
            const sourceBadge = getSourceBadge(recording.source);
            const isSelected = selectedRecordingRef === recording.ref;
            const displayTitle = recording.title.trim() || recording.ref;

            return (
              <li
                key={`${recording.source}:${recording.ref}`}
                data-testid={`recording-item-${recording.source}-${recording.ref}`}
                className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-3 transition-colors ${
                  isSelected
                    ? "border-accent/60 bg-accent/5"
                    : "border-border-subtle bg-base/60"
                }`}
              >
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-[11px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${sourceBadge.className}`}
                    >
                      {sourceBadge.label}
                    </span>
                    <span
                      title={displayTitle}
                      className="text-xs font-medium text-foreground truncate"
                    >
                      {displayTitle}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-foreground-muted tabular-nums">
                    <span>{formatRecordingDate(recording.recordedAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRecordingDuration(recording.durationSeconds)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid={`recording-add-note-${recording.source}-${recording.ref}`}
                  onClick={() => onAddNoteForRecording(recording)}
                  className={`text-xs px-2.5 py-1 rounded-md font-medium border shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    isSelected
                      ? "bg-accent text-accent-foreground border-accent"
                      : "bg-elevated border-border-subtle text-foreground hover:bg-elevated/80"
                  }`}
                >
                  Add note
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
