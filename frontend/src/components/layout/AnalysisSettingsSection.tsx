import { useEffect, useId, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { backend } from "../../../wailsjs/go/models";
import { useAnalysisStatus } from "../../hooks/useAnalysisStatus";

type AnalysisDisplayState =
  | "disabled"
  | "waiting"
  | "idle"
  | "running"
  | "paused"
  | "failed";

const STATE_LABELS: Record<AnalysisDisplayState, string> = {
  disabled: "Disabled",
  waiting: "Waiting",
  idle: "Idle",
  running: "Running",
  paused: "Paused",
  failed: "Failed",
};

const STATE_BADGE_CLASSES: Record<AnalysisDisplayState, string> = {
  disabled: "bg-surface text-text-secondary border-border-subtle",
  waiting: "bg-warning/10 text-warning border-warning/30",
  idle: "bg-surface text-text-primary border-border-subtle",
  running: "bg-accent/15 text-accent border-accent/30",
  paused: "bg-surface text-text-secondary border-border-medium",
  failed: "bg-destructive/10 text-destructive border-destructive/30",
};

function normalizeState(state: string | undefined): AnalysisDisplayState {
  switch (state) {
    case "running":
    case "paused":
    case "waiting":
    case "failed":
    case "disabled":
    case "idle":
      return state;
    default:
      return "idle";
  }
}

function getBasename(filePath: string): string {
  if (!filePath) return "";
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function AnalysisSettingsSection(): JSX.Element {
  const { status, busy, error, refresh, save, command } = useAnalysisStatus();
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const waveformLabelId = useId();
  const pausesLabelId = useId();
  const progressId = useId();
  const confirmTitleId = useId();
  const confirmDescId = useId();

  useEffect(() => {
    if (!confirmClearOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setConfirmClearOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [confirmClearOpen]);

  const settings = status?.settings ?? backend.AnalysisSettings.createFrom({
    waveform: false,
    pauses: false,
    paused: false,
  });

  const displayState = normalizeState(status?.state);
  const isClearing =
    status?.state === "paused" &&
    status?.message === "Clearing analysis cache";
  const canToggle = !busy && status !== null;
  const canAnalyzeMissing = !busy && status !== null && !isClearing;
  const canTogglePause = !busy && status !== null && !isClearing;
  const canCancel =
    !busy &&
    status !== null &&
    (displayState === "running" || displayState === "waiting");
  const canRetryFailed = !busy && status !== null && status.failed > 0;
  const canClearCache =
    !busy && status !== null && displayState === "paused" && !isClearing;

  const currentBasename = status?.currentPath
    ? getBasename(status.currentPath)
    : "";
  const percent = status ? Math.max(0, Math.min(100, status.percent)) : 0;

  const toggleSetting = (field: "waveform" | "pauses") => {
    if (!canToggle) return;
    void save(
      backend.AnalysisSettings.createFrom({
        waveform: field === "waveform" ? !settings.waveform : settings.waveform,
        pauses: field === "pauses" ? !settings.pauses : settings.pauses,
        paused: settings.paused,
      }),
    );
  };

  const handleConfirmClear = async () => {
    setConfirmClearOpen(false);
    await command("clear-cache");
  };

  return (
    <>
      <section
        aria-label="Video analysis"
        className="w-full min-w-0 bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle"
      >
        <div className="p-3.5 flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-text-primary">
              Video Analysis
            </h3>
            {status ? (
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${STATE_BADGE_CLASSES[displayState]}`}
              >
                {STATE_LABELS[displayState]}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
                <Loader2
                  size={12}
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none shrink-0"
                />
                <span>Loading...</span>
              </span>
            )}
          </div>
          <p className="text-xs text-text-secondary leading-relaxed">
            No recording is modified. Cached waveforms and pause markers are stored separately in the app cache. The first scan can take longer on large collections and pending work resumes after a restart unless paused.
          </p>
        </div>

        <div className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p
              id={waveformLabelId}
              className="text-xs font-medium text-text-primary"
            >
              Automatic audio waveforms
            </p>
            <p className="text-xs text-text-secondary mt-0.5 leading-relaxed">
              Precompute audio waveforms using the first audio track for faster editing.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.waveform}
            aria-labelledby={waveformLabelId}
            disabled={!canToggle}
            onClick={() => toggleSetting("waveform")}
            className={`relative w-10 h-5 rounded-full transition-colors duration-150 motion-reduce:transition-none border shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated ${
              settings.waveform
                ? "bg-accent border-accent/60"
                : "bg-surface border-border-medium"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none ${
                settings.waveform ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p
              id={pausesLabelId}
              className="text-xs font-medium text-text-primary"
            >
              Automatic visual pause analysis
            </p>
            <p className="text-xs text-text-secondary mt-0.5 leading-relaxed">
              Detect idle stretches with at least two minutes of low motion.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.pauses}
            aria-labelledby={pausesLabelId}
            disabled={!canToggle}
            onClick={() => toggleSetting("pauses")}
            className={`relative w-10 h-5 rounded-full transition-colors duration-150 motion-reduce:transition-none border shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated ${
              settings.pauses
                ? "bg-accent border-accent/60"
                : "bg-surface border-border-medium"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none ${
                settings.pauses ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="p-3.5 flex flex-col gap-3">
          {error && (
            <div
              role="alert"
              className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <span className="inline-flex items-start gap-1.5 min-w-0">
                <AlertCircle
                  size={14}
                  aria-hidden="true"
                  className="shrink-0 mt-0.5"
                />
                <span className="break-words">{error}</span>
              </span>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={busy}
                className="btn btn-secondary btn-sm shrink-0 self-start sm:self-center"
              >
                Retry
              </button>
            </div>
          )}

          {status && (
            <div className="flex flex-col gap-2 rounded-md bg-base border border-border-subtle px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <label
                  htmlFor={progressId}
                  className="font-medium text-text-primary"
                >
                  Queue progress
                </label>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-text-secondary tabular-nums">
                  <span>
                    {status.completed}/{status.total}
                  </span>
                  <span aria-hidden="true">-</span>
                  <span>{percent}%</span>
                  {status.failed > 0 && (
                    <>
                      <span aria-hidden="true">-</span>
                      <span className="text-destructive font-medium">
                        {status.failed} failed
                      </span>
                    </>
                  )}
                </div>
              </div>

              <progress
                id={progressId}
                max={100}
                value={percent}
                className="w-full h-2 overflow-hidden rounded-full bg-surface accent-accent"
              >
                {percent}%
              </progress>

              {currentBasename && (
                <p
                  className="text-text-secondary truncate min-w-0"
                  title={status.currentPath}
                  aria-label={`Current file: ${status.currentPath}`}
                >
                  {currentBasename}
                </p>
              )}

              {status.message && (
                <p className="text-text-secondary leading-relaxed break-words">
                  {status.message}
                </p>
              )}

              {displayState === "paused" && (
                <p className="text-text-secondary leading-relaxed">
                  Queue stays paused after cancel until you resume.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
            <button
              type="button"
              disabled={!canAnalyzeMissing}
              onClick={() => void command("analyze-missing")}
              className="btn btn-secondary btn-sm justify-center sm:justify-start"
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>Analyze missing</span>
            </button>

            {displayState === "paused" ? (
              <button
                type="button"
                disabled={!canTogglePause}
                onClick={() => void command("resume")}
                className="btn btn-secondary btn-sm justify-center sm:justify-start"
              >
                <Play size={14} aria-hidden="true" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!canTogglePause}
                onClick={() => void command("pause")}
                className="btn btn-secondary btn-sm justify-center sm:justify-start"
              >
                <Pause size={14} aria-hidden="true" />
                <span>Pause</span>
              </button>
            )}

            <button
              type="button"
              disabled={!canCancel}
              onClick={() => void command("cancel")}
              className="btn btn-ghost btn-sm justify-center sm:justify-start"
            >
              <XCircle size={14} aria-hidden="true" />
              <span>Cancel</span>
            </button>

            {status && status.failed > 0 && (
              <button
                type="button"
                disabled={!canRetryFailed}
                onClick={() => void command("retry-failed")}
                className="btn btn-secondary btn-sm justify-center sm:justify-start"
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Retry failures</span>
              </button>
            )}

            <button
              type="button"
              disabled={!canClearCache}
              onClick={() => setConfirmClearOpen(true)}
              className="btn btn-ghost btn-sm justify-center sm:justify-start text-destructive hover:text-destructive"
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Clear analysis cache</span>
            </button>
          </div>
        </div>
      </section>

      {confirmClearOpen && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={confirmTitleId}
            aria-describedby={confirmDescId}
            className="w-full max-w-[460px] overflow-hidden rounded-md border border-warning/40 bg-elevated text-text-primary shadow-sm"
          >
            <div className="flex items-start gap-3 border-b border-warning/25 bg-warning/10 px-5 py-4">
              <AlertTriangle
                size={20}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-warning"
              />
              <div className="min-w-0 flex-1">
                <h2
                  id={confirmTitleId}
                  className="text-base font-semibold leading-tight tracking-tight text-text-primary"
                >
                  Clear analysis cache
                </h2>
                <p
                  id={confirmDescId}
                  className="mt-1.5 break-words text-sm leading-relaxed text-text-secondary"
                >
                  This removes cached waveforms, pause markers, and the analysis index. Original video recordings and other caches are not touched.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="btn btn-ghost btn-sm"
              >
                Keep cache
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmClear()}
                className="btn btn-secondary btn-sm text-destructive hover:text-destructive"
              >
                Clear cache
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
