import React, { useEffect, useRef, useState } from "react";
import type { BacklogStatus } from "../../utils/steamInsightsUtils";
import {
  PLAY_LOG_STATUS_META,
  RECORDABLE_PLAY_LOG_STATUSES,
  formatPlayHours,
  formatRecordingSummary,
  getPlayLogErrorMessage,
  getPlayLogStatusMeta,
  type LoggedSteamGame,
} from "./steamPlayLogUtils";

export interface SteamPlayLogDetailPanelProps {
  readonly game: LoggedSteamGame;
  readonly onUpsert: (status: BacklogStatus, notes: string) => Promise<void> | void;
  readonly onRecordPlay?: (
    year: number,
    status: BacklogStatus,
    notes: string,
  ) => Promise<void>;
  readonly onRemove: () => void;
}

type DetailWriteState =
  | { readonly status: "idle" }
  | { readonly status: "saving" }
  | { readonly status: "recording" }
  | { readonly status: "saved" }
  | { readonly status: "recorded"; readonly year: number }
  | { readonly status: "error"; readonly message: string };

function getSaveIndicator(
  isDirty: boolean,
  writeState: DetailWriteState,
): { readonly label: string; readonly className: string } | null {
  if (isDirty) {
    return { label: "Unsaved changes", className: "text-amber-300 font-medium" };
  }
  if (writeState.status === "saved") {
    return { label: "Saved", className: "text-emerald-400 font-medium" };
  }
  if (writeState.status === "recorded") {
    return { label: `Logged to ${writeState.year}`, className: "text-emerald-400 font-medium" };
  }
  return null;
}

export function SteamPlayLogDetailPanel({
  game,
  onUpsert,
  onRecordPlay,
  onRemove,
}: SteamPlayLogDetailPanelProps): React.JSX.Element {
  const currentYear = new Date().getFullYear();
  const propNotes = game.backlogNotes ?? "";

  const [draftStatus, setDraftStatus] = useState<BacklogStatus>(game.backlogStatus);
  const [draftNotes, setDraftNotes] = useState<string>(propNotes);
  const [recordYear, setRecordYear] = useState<string>(String(currentYear));
  const [writeState, setWriteState] = useState<DetailWriteState>({ status: "idle" });

  const prevSyncedRef = useRef({
    appid: game.appid,
    status: game.backlogStatus,
    notes: propNotes,
  });
  const requestSeqRef = useRef(0);

  useEffect(() => {
    const prev = prevSyncedRef.current;
    if (prev.appid !== game.appid) {
      setDraftStatus(game.backlogStatus);
      setDraftNotes(propNotes);
      setRecordYear(String(currentYear));
      setWriteState({ status: "idle" });
      prevSyncedRef.current = {
        appid: game.appid,
        status: game.backlogStatus,
        notes: propNotes,
      };
      return;
    }

    setDraftStatus((current) =>
      current === prev.status ? game.backlogStatus : current,
    );
    setDraftNotes((current) => (current === prev.notes ? propNotes : current));
    prevSyncedRef.current = {
      appid: game.appid,
      status: game.backlogStatus,
      notes: propNotes,
    };
  }, [game.appid, game.backlogStatus, propNotes, currentYear]);

  const isBusy = writeState.status === "saving" || writeState.status === "recording";
  const isDirty = draftStatus !== game.backlogStatus || draftNotes !== propNotes;

  const parsedYear = Number.parseInt(recordYear, 10);
  const isValidYear =
    Number.isInteger(parsedYear) && parsedYear >= 1970 && parsedYear <= currentYear;
  const isRecordableStatus = RECORDABLE_PLAY_LOG_STATUSES.has(draftStatus);
  const statusMeta = getPlayLogStatusMeta(draftStatus);
  const saveIndicator = getSaveIndicator(isDirty, writeState);
  const hasVideos = game.ytVideosCount > 0;
  const studioLabel = game.developers.trim();
  const genreLabel = game.genres.trim();

  const runWrite = async (
    pendingStatus: "saving" | "recording",
    successState: DetailWriteState,
    action: () => Promise<void> | void,
  ): Promise<void> => {
    const seq = ++requestSeqRef.current;
    setWriteState({ status: pendingStatus });
    try {
      await Promise.resolve(action());
      if (requestSeqRef.current === seq) {
        setWriteState(successState);
      }
    } catch (err: unknown) {
      if (requestSeqRef.current === seq) {
        setWriteState({ status: "error", message: getPlayLogErrorMessage(err) });
      }
    }
  };

  const handleStatusChange = (nextStatus: BacklogStatus): void => {
    setDraftStatus(nextStatus);
    void runWrite("saving", { status: "saved" }, () => onUpsert(nextStatus, draftNotes));
  };

  const handleSaveNotes = (): void => {
    void runWrite("saving", { status: "saved" }, () => onUpsert(draftStatus, draftNotes));
  };

  const handleDiscardDraft = (): void => {
    setDraftStatus(game.backlogStatus);
    setDraftNotes(propNotes);
    setWriteState({ status: "idle" });
  };

  const handleRecordPlay = (): void => {
    if (!onRecordPlay || !isValidYear || !isRecordableStatus) {
      return;
    }
    void runWrite("recording", { status: "recorded", year: parsedYear }, () =>
      onRecordPlay(parsedYear, draftStatus, draftNotes),
    );
  };

  const handleNotesKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!isBusy && (isDirty || writeState.status === "error")) {
        handleSaveNotes();
      }
    }
  };

  return (
    <section
      data-testid={`playlog-detail-${game.appid}`}
      aria-label={`Play log details for ${game.name}`}
      className="bg-surface border border-border-subtle rounded-xl p-5 flex flex-col gap-5 h-full min-h-0"
    >
      <header className="flex flex-col sm:flex-row sm:items-start gap-4 pb-4 border-b border-border-subtle">
        <img
          src={game.headerUrl}
          alt={game.name}
          className="w-full sm:w-44 aspect-[460/215] rounded-lg object-cover border border-border-subtle shrink-0"
        />

        <div className="min-w-0 flex-1 flex flex-col gap-2">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-foreground tracking-tight leading-tight truncate">
                {game.name}
              </h3>
              {(studioLabel || genreLabel) && (
                <p className="text-xs text-foreground-muted mt-0.5 truncate">
                  {[studioLabel, genreLabel].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>

            <button
              type="button"
              data-testid={`backlog-remove-${game.appid}`}
              onClick={onRemove}
              aria-label={`Remove ${game.name} from play log`}
              title="Remove from play log"
              className="p-1.5 rounded-md text-foreground-muted hover:text-red-400 hover:bg-elevated border border-transparent hover:border-border-subtle transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shrink-0"
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
              </svg>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="text-xs px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-foreground tabular-nums">
              {formatPlayHours(game.playtimeHours)} played
            </span>

            {hasVideos ? (
              <span
                data-testid={`playlog-detail-videos-${game.appid}`}
                className="inline-flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/25 text-rose-300 font-medium tabular-nums"
              >
                <svg
                  className="w-3.5 h-3.5 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polygon points="6 4 20 12 6 20 6 4" />
                </svg>
                <span>{formatRecordingSummary(game.ytVideosCount, game.ytRecordedHours)}</span>
              </span>
            ) : (
              <span className="text-xs px-2 py-0.5 rounded-md bg-elevated/60 border border-border-subtle text-foreground-muted">
                No videos linked
              </span>
            )}

            {game.achievementsPct > 0 && (
              <span className="text-xs px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-foreground-muted tabular-nums">
                {Math.round(game.achievementsPct)}% achievements
              </span>
            )}

            {game.personalTier && (
              <span className="text-xs px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/25 text-amber-300 font-medium tabular-nums">
                Tier {game.personalTier}
                {game.personalScore ? ` · ${game.personalScore}/10` : ""}
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <label
            htmlFor={`playlog-status-select-${game.appid}`}
            className="text-xs font-medium text-foreground-muted"
          >
            Status
          </label>
          <select
            id={`playlog-status-select-${game.appid}`}
            data-testid={`backlog-status-${game.appid}`}
            value={draftStatus}
            onChange={(e) => handleStatusChange(e.target.value as BacklogStatus)}
            className={`text-xs font-medium px-2.5 py-1.5 rounded-lg border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${statusMeta.badgeClass}`}
          >
            {PLAY_LOG_STATUS_META.map((opt) => (
              <option
                key={opt.value}
                value={opt.value}
                className="bg-surface text-foreground"
              >
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {onRecordPlay && (
          <div className="flex items-center gap-1.5">
            <label
              htmlFor={`playlog-record-year-${game.appid}`}
              className="text-xs text-foreground-muted"
            >
              Annual log
            </label>
            <input
              id={`playlog-record-year-${game.appid}`}
              type="number"
              min={1970}
              max={currentYear}
              aria-label={`Play year for ${game.name}`}
              data-testid={`backlog-record-year-${game.appid}`}
              value={recordYear}
              onChange={(e) => setRecordYear(e.target.value)}
              className="w-16 text-xs px-2 py-1 rounded-md bg-elevated border border-border-subtle text-foreground tabular-nums focus:outline-none focus:border-accent"
            />
            <button
              type="button"
              data-testid={`backlog-record-btn-${game.appid}`}
              disabled={isBusy || !isValidYear || !isRecordableStatus}
              title={
                !isRecordableStatus
                  ? "Select Playing, Played, Completed, On hold, or Dropped to log a play year"
                  : undefined
              }
              onClick={handleRecordPlay}
              className="text-xs px-2.5 py-1 rounded-md font-medium bg-elevated border border-border-subtle text-foreground hover:bg-elevated/80 disabled:opacity-40 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {writeState.status === "recording"
                ? "Logging..."
                : `Record play in ${isValidYear ? parsedYear : recordYear || currentYear}`}
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 flex flex-col gap-2 min-h-0">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`playlog-notes-${game.appid}`}
            className="text-xs font-semibold text-foreground"
          >
            Play &amp; video notes
          </label>
          <div className="flex items-center gap-2 text-[11px] text-foreground-muted tabular-nums">
            {saveIndicator && (
              <span className={saveIndicator.className}>{saveIndicator.label}</span>
            )}
            <span>{draftNotes.length} chars</span>
          </div>
        </div>

        <textarea
          id={`playlog-notes-${game.appid}`}
          data-testid={`backlog-note-${game.appid}`}
          value={draftNotes}
          onChange={(e) => {
            setDraftNotes(e.target.value);
            if (writeState.status === "saved" || writeState.status === "recorded") {
              setWriteState({ status: "idle" });
            }
          }}
          onKeyDown={handleNotesKeyDown}
          placeholder="Write playthrough notes, recording highlights, episode progress, or impressions..."
          className="flex-1 min-h-[240px] w-full text-sm leading-relaxed p-3.5 rounded-lg bg-base/70 border border-border-subtle text-foreground placeholder:text-foreground-muted/60 focus:outline-none focus:border-accent resize-none custom-scrollbar"
        />

        {writeState.status === "error" && (
          <p
            role="alert"
            data-testid={`backlog-error-${game.appid}`}
            className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-md px-3 py-2"
          >
            {writeState.message}
          </p>
        )}

        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-[11px] text-foreground-muted">
            Tip: Press Ctrl+S to save notes
          </span>

          <div className="flex items-center gap-2">
            {isDirty && (
              <button
                type="button"
                data-testid={`backlog-discard-${game.appid}`}
                disabled={isBusy}
                onClick={handleDiscardDraft}
                className="text-xs px-3 py-1.5 rounded-lg font-medium bg-elevated border border-border-subtle text-foreground-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Discard
              </button>
            )}
            <button
              type="button"
              data-testid={`backlog-save-${game.appid}`}
              disabled={isBusy || (!isDirty && writeState.status !== "error")}
              onClick={handleSaveNotes}
              className="text-xs px-4 py-1.5 rounded-lg font-medium bg-accent text-accent-foreground hover:opacity-90 disabled:opacity-40 disabled:pointer-events-none transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {writeState.status === "saving" ? "Saving..." : "Save notes"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
