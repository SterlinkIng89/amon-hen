import React, { useEffect, useMemo, useRef, useState } from "react";
import type { backend } from "../../../wailsjs/go/models";
import { useSteamGameRecordings } from "../../hooks/useSteamGameRecordings";
import { useSteamPlayNotes } from "../../hooks/useSteamPlayNotes";
import type { BacklogStatus } from "../../utils/steamInsightsUtils";
import { PlayNoteTimeline } from "./PlayNoteTimeline";
import { SteamGameRecordingsPanel } from "./SteamGameRecordingsPanel";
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
  readonly layout?: "drawer" | "split";
  readonly onUpsert: (status: BacklogStatus, notes: string) => Promise<void> | void;
  readonly onRecordPlay?: (
    year: number,
    status: BacklogStatus,
    notes: string,
  ) => Promise<void>;
  readonly onLatestNoteChange?: (appid: number, latestBody: string) => void;
  readonly onRemove: () => void;
  readonly onClose?: () => void;
}

type DetailWriteState =
  | { readonly status: "idle" }
  | { readonly status: "saving" }
  | { readonly status: "recording" }
  | { readonly status: "saved" }
  | { readonly status: "recorded"; readonly year: number }
  | { readonly status: "error"; readonly message: string };

function getSaveIndicator(
  writeState: DetailWriteState,
): { readonly label: string; readonly className: string } | null {
  if (writeState.status === "saving") {
    return { label: "Saving status...", className: "text-foreground-muted font-medium" };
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
  layout = "drawer",
  onUpsert,
  onRecordPlay,
  onLatestNoteChange,
  onRemove,
  onClose,
}: SteamPlayLogDetailPanelProps): React.JSX.Element {
  const currentYear = new Date().getFullYear();

  const [draftStatus, setDraftStatus] = useState<BacklogStatus>(game.backlogStatus);
  const [recordYear, setRecordYear] = useState<string>(String(currentYear));
  const [writeState, setWriteState] = useState<DetailWriteState>({ status: "idle" });
  const [selectedRecording, setSelectedRecording] =
    useState<backend.SteamGameRecording | null>(null);

  const {
    recordings,
    loadState: recordingsLoadState,
    reload: reloadRecordings,
  } = useSteamGameRecordings(game.appid);

  const {
    notes,
    loadState,
    mutating: notesMutating,
    reload: reloadNotes,
    addNote,
    updateNote,
    deleteNote,
  } = useSteamPlayNotes(game.appid);

  const recordingTitleByRef = useMemo(() => {
    const map = new Map<string, string>();
    for (const rec of recordings) {
      map.set(rec.ref, rec.title.trim() || rec.ref);
    }
    return map;
  }, [recordings]);

  const prevSyncedRef = useRef({
    appid: game.appid,
    status: game.backlogStatus,
  });
  const requestSeqRef = useRef(0);

  useEffect(() => {
    const prev = prevSyncedRef.current;
    if (prev.appid !== game.appid) {
      setDraftStatus(game.backlogStatus);
      setRecordYear(String(currentYear));
      setWriteState({ status: "idle" });
      setSelectedRecording(null);
      prevSyncedRef.current = {
        appid: game.appid,
        status: game.backlogStatus,
      };
      return;
    }

    setDraftStatus((current) =>
      current === prev.status ? game.backlogStatus : current,
    );
    prevSyncedRef.current = {
      appid: game.appid,
      status: game.backlogStatus,
    };
  }, [game.appid, game.backlogStatus, currentYear]);

  useEffect(() => {
    if (loadState.status === "ready" && onLatestNoteChange) {
      onLatestNoteChange(game.appid, notes[0]?.body ?? "");
    }
  }, [game.appid, loadState.status, notes, onLatestNoteChange]);

  useEffect(() => {
    if (layout === "split" || !onClose) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [layout, onClose]);

  const isBusy = writeState.status === "saving" || writeState.status === "recording";
  const latestNoteBody =
    loadState.status === "ready" ? (notes[0]?.body ?? "") : (game.backlogNotes ?? "");

  const parsedYear = Number.parseInt(recordYear, 10);
  const isValidYear =
    Number.isInteger(parsedYear) && parsedYear >= 1970 && parsedYear <= currentYear;
  const isRecordableStatus = RECORDABLE_PLAY_LOG_STATUSES.has(draftStatus);
  const statusMeta = getPlayLogStatusMeta(draftStatus);
  const saveIndicator = getSaveIndicator(writeState);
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
    void runWrite("saving", { status: "saved" }, () =>
      onUpsert(nextStatus, latestNoteBody),
    );
  };

  const handleRecordPlay = (): void => {
    if (!onRecordPlay || !isValidYear || !isRecordableStatus) {
      return;
    }
    void runWrite("recording", { status: "recorded", year: parsedYear }, () =>
      onRecordPlay(parsedYear, draftStatus, latestNoteBody),
    );
  };

  const renderHeader = (showCloseButton: boolean): React.JSX.Element => (
    <header className="flex flex-col sm:flex-row sm:items-start gap-4 pb-4 border-b border-border-subtle shrink-0">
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

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid={`backlog-remove-${game.appid}`}
              onClick={onRemove}
              aria-label={`Remove ${game.name} from play log`}
              title="Remove from play log"
              className="p-1.5 rounded-md text-foreground-muted hover:text-red-400 hover:bg-elevated border border-transparent hover:border-border-subtle transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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

            {showCloseButton && onClose && (
              <button
                type="button"
                data-testid="playlog-detail-close"
                onClick={onClose}
                aria-label="Close notes panel"
                title="Close (Esc)"
                className="p-1.5 rounded-md text-foreground-muted hover:text-foreground hover:bg-elevated border border-transparent hover:border-border-subtle transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>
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
  );

  const renderStatusControls = (stacked: boolean): React.JSX.Element => (
    <div className="flex flex-col gap-2.5 shrink-0">
      <div
        className={
          stacked
            ? "flex flex-col gap-2.5"
            : "flex flex-wrap items-center justify-between gap-3"
        }
      >
        <div className="flex items-center gap-2.5 flex-wrap">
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
          {saveIndicator && (
            <span className={`text-[11px] ${saveIndicator.className}`}>
              {saveIndicator.label}
            </span>
          )}
        </div>

        {onRecordPlay && (
          <div className="flex items-center gap-1.5 flex-wrap">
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
                  ? "Select Playing, Finished, or Paused to log a play year"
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

      {writeState.status === "error" && (
        <p
          role="alert"
          data-testid={`backlog-error-${game.appid}`}
          className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-md px-3 py-2"
        >
          {writeState.message}
        </p>
      )}
    </div>
  );

  const recordingsPanel = (
    <SteamGameRecordingsPanel
      appId={game.appid}
      recordings={recordings}
      loadState={recordingsLoadState}
      selectedRecordingRef={selectedRecording?.ref ?? null}
      onRetryLoad={() => void reloadRecordings()}
      onAddNoteForRecording={(recording) => setSelectedRecording(recording)}
    />
  );

  const notesTimeline = (
    <PlayNoteTimeline
      appId={game.appid}
      notes={notes}
      loadState={loadState}
      mutating={notesMutating}
      selectedRecording={selectedRecording}
      recordingTitleByRef={recordingTitleByRef}
      onClearSelectedRecording={() => setSelectedRecording(null)}
      onRetryLoad={() => void reloadNotes()}
      onAddNote={addNote}
      onUpdateNote={updateNote}
      onDeleteNote={deleteNote}
    />
  );

  if (layout === "split") {
    return (
      <>
        <section
          data-testid={`playlog-notes-pane-${game.appid}`}
          aria-label={`Play log notes for ${game.name}`}
          className="bg-surface border border-border-subtle rounded-xl p-5 flex flex-col gap-4 min-w-0 min-h-0 overflow-hidden"
        >
          {renderHeader(false)}
          {notesTimeline}
        </section>

        <aside
          data-testid={`playlog-recordings-pane-${game.appid}`}
          aria-label={`Recordings and status for ${game.name}`}
          className="bg-surface border border-border-subtle rounded-xl p-4 flex flex-col gap-4 min-w-0 min-h-0 overflow-y-auto custom-scrollbar"
        >
          {renderStatusControls(true)}
          <div className="border-t border-border-subtle pt-4 min-w-0">
            {recordingsPanel}
          </div>
        </aside>
      </>
    );
  }

  return (
    <section
      data-testid={`playlog-detail-${game.appid}`}
      aria-label={`Play log details for ${game.name}`}
      className="bg-surface border border-border-subtle rounded-xl p-5 flex flex-col gap-5 h-full min-h-0"
    >
      {renderHeader(Boolean(onClose))}
      {renderStatusControls(false)}
      {recordingsPanel}
      {notesTimeline}
    </section>
  );
}
