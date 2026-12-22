import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Play, Trash2, X } from "lucide-react";
import type { backend } from "../../../wailsjs/go/models";
import { useSteamGameRecordings } from "../../hooks/useSteamGameRecordings";
import { useSteamPlayNotes } from "../../hooks/useSteamPlayNotes";
import type { BacklogStatus } from "../../utils/steamInsightsUtils";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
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
): { readonly label: string; readonly className: string; readonly isConfirmed: boolean } | null {
  if (writeState.status === "saving") {
    return {
      label: "Saving status...",
      className: "text-text-muted font-medium",
      isConfirmed: false,
    };
  }
  if (writeState.status === "saved") {
    return {
      label: "Saved",
      className: "text-success font-medium",
      isConfirmed: true,
    };
  }
  if (writeState.status === "recorded") {
    return {
      label: `Logged to ${writeState.year}`,
      className: "text-success font-medium",
      isConfirmed: true,
    };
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
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-semibold text-foreground tracking-tight leading-tight break-words">
              {game.name}
            </h3>
            {(studioLabel || genreLabel) && (
              <p className="text-xs text-text-muted mt-0.5 truncate">
                {[studioLabel, genreLabel].filter(Boolean).join(" - ")}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Tooltip label="Remove from play log">
              <button
                type="button"
                data-testid={`backlog-remove-${game.appid}`}
                onClick={onRemove}
                aria-label={`Remove ${game.name} from play log`}
                className="btn btn-sm btn-ghost w-7 px-0 text-text-muted hover:enabled:text-destructive hover:enabled:border-destructive/30 hover:enabled:bg-destructive/10 motion-reduce:transition-none"
              >
                <Trash2 size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>

            {showCloseButton && onClose && (
              <Tooltip label="Close (Esc)">
                <button
                  type="button"
                  data-testid="playlog-detail-close"
                  onClick={onClose}
                  aria-label="Close notes panel"
                  className="btn btn-sm btn-ghost w-7 px-0 text-text-muted hover:enabled:text-foreground motion-reduce:transition-none"
                >
                  <X size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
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
              className="inline-flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-md bg-destructive/10 border border-destructive/30 text-destructive font-medium tabular-nums"
            >
              <Play size={iconSizes.metadata} aria-hidden="true" />
              <span>{formatRecordingSummary(game.ytVideosCount, game.ytRecordedHours)}</span>
            </span>
          ) : (
            <span className="text-xs px-2 py-0.5 rounded-md bg-elevated/60 border border-border-subtle text-text-muted">
              No videos linked
            </span>
          )}

          {game.achievementsPct > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-text-muted tabular-nums">
              {Math.round(game.achievementsPct)}% achievements
            </span>
          )}

          {game.personalTier && (
            <span className="text-xs px-2 py-0.5 rounded-md bg-warning/15 border border-warning/30 text-warning font-medium tabular-nums">
              Tier {game.personalTier}
              {game.personalScore ? ` - ${game.personalScore}/10` : ""}
            </span>
          )}
        </div>
      </div>
    </header>
  );

  const renderStatusControls = (stacked: boolean): React.JSX.Element => {
    const recordYearLabel = isValidYear ? parsedYear : recordYear || currentYear;
    const recordButton = (
      <button
        type="button"
        data-testid={`backlog-record-btn-${game.appid}`}
        disabled={isBusy || !isValidYear || !isRecordableStatus}
        onClick={handleRecordPlay}
        className="btn btn-sm btn-secondary motion-reduce:transition-none"
      >
        {writeState.status === "recording"
          ? "Logging..."
          : `Record play in ${recordYearLabel}`}
      </button>
    );

    return (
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
              className="text-xs font-medium text-text-muted"
            >
              Status
            </label>
            <select
              id={`playlog-status-select-${game.appid}`}
              data-testid={`backlog-status-${game.appid}`}
              value={draftStatus}
              onChange={(e) => handleStatusChange(e.target.value as BacklogStatus)}
              className={`h-7 text-xs font-medium px-2.5 rounded-md border cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${statusMeta.badgeClass}`}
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
              <span
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1 text-xs ${saveIndicator.className}`}
              >
                {saveIndicator.isConfirmed && (
                  <Check size={iconSizes.metadata} aria-hidden="true" />
                )}
                <span>{saveIndicator.label}</span>
              </span>
            )}
          </div>

          {onRecordPlay && (
            <div className="flex items-center gap-2 flex-wrap">
              <label
                htmlFor={`playlog-record-year-${game.appid}`}
                className="text-xs text-text-muted"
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
                className="control-sm w-20 tabular-nums motion-reduce:transition-none"
              />
              {isRecordableStatus ? (
                recordButton
              ) : (
                <Tooltip label="Select Playing, Finished, or Paused to log a play year">
                  <span
                    className="inline-flex rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base"
                    tabIndex={0}
                  >
                    {recordButton}
                  </span>
                </Tooltip>
              )}
            </div>
          )}
        </div>

        {writeState.status === "error" && (
          <p
            role="alert"
            data-testid={`backlog-error-${game.appid}`}
            className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2"
          >
            <AlertCircle size={iconSizes.metadata} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span className="min-w-0 break-words">{writeState.message}</span>
          </p>
        )}
      </div>
    );
  };

  const isSplit = layout === "split";

  const recordingsPanel = (
    <SteamGameRecordingsPanel
      appId={game.appid}
      recordings={recordings}
      loadState={recordingsLoadState}
      selectedRecordingRef={selectedRecording?.ref ?? null}
      fillHeight={isSplit}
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

  return (
    <div
      className={
        isSplit
          ? "contents"
          : "bg-surface border border-border-subtle rounded-xl p-5 flex flex-col gap-5 h-full min-h-0 overflow-y-auto custom-scrollbar"
      }
    >
      <section
        data-testid={
          isSplit
            ? `playlog-notes-pane-${game.appid}`
            : `playlog-detail-${game.appid}`
        }
        aria-label={
          isSplit
            ? `Play log notes for ${game.name}`
            : `Play log details for ${game.name}`
        }
        className={
          isSplit
            ? "bg-surface border border-border-subtle rounded-xl p-5 flex flex-col gap-4 min-w-0 min-h-0 overflow-hidden h-full"
            : "contents"
        }
      >
        {renderHeader(!isSplit && Boolean(onClose))}
        <div
          className={
            isSplit
              ? "flex-1 flex flex-col min-w-0 min-h-0"
              : "order-3 flex-1 flex flex-col min-w-0 min-h-[240px]"
          }
        >
          {notesTimeline}
        </div>
      </section>

      <aside
        data-testid={
          isSplit ? `playlog-recordings-pane-${game.appid}` : undefined
        }
        aria-label={
          isSplit ? `Recordings and status for ${game.name}` : undefined
        }
        className={
          isSplit
            ? "bg-surface border border-border-subtle rounded-xl p-4 flex flex-col gap-4 min-w-0 min-h-0 overflow-hidden h-full"
            : "contents"
        }
      >
        <div className={isSplit ? "shrink-0 min-w-0" : "order-1 shrink-0 min-w-0"}>
          {renderStatusControls(isSplit)}
        </div>
        <div
          className={
            isSplit
              ? "border-t border-border-subtle pt-4 min-w-0 flex-1 min-h-0 flex flex-col"
              : "order-2 shrink-0 min-w-0 flex flex-col"
          }
        >
          {recordingsPanel}
        </div>
      </aside>
    </div>
  );
}
