import React from "react";
import {
  formatPlayHours,
  formatRecordingSummary,
  getNotesPreview,
  getPlayLogStatusMeta,
  type LoggedSteamGame,
} from "./steamPlayLogUtils";

export interface SteamPlayLogListItemProps {
  readonly game: LoggedSteamGame;
  readonly isSelected: boolean;
  readonly onSelect: (appid: number) => void;
}

export function SteamPlayLogListItem({
  game,
  isSelected,
  onSelect,
}: SteamPlayLogListItemProps): React.JSX.Element {
  const statusMeta = getPlayLogStatusMeta(game.backlogStatus);
  const notesPreview = getNotesPreview(game.backlogNotes);
  const hasVideos = game.ytVideosCount > 0;

  return (
    <button
      type="button"
      data-testid={`backlog-row-${game.appid}`}
      aria-pressed={isSelected}
      onClick={() => onSelect(game.appid)}
      className={`w-full text-left flex items-start gap-3 p-2.5 rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        isSelected
          ? "bg-elevated border-accent/50 shadow-xs"
          : "bg-surface/80 border-border-subtle hover:bg-elevated/50 hover:border-border"
      }`}
    >
      <img
        src={game.headerUrl}
        alt={game.name}
        className="w-20 aspect-[460/215] rounded-md object-cover border border-border-subtle shrink-0 mt-0.5"
      />

      <div className="min-w-0 flex-1 flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium text-foreground truncate leading-tight">
            {game.name}
          </span>
          <span className="text-[11px] text-foreground-muted tabular-nums shrink-0">
            {formatPlayHours(game.playtimeHours)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`text-[11px] font-medium px-1.5 py-0.5 rounded border leading-none ${statusMeta.badgeClass}`}
          >
            {statusMeta.label}
          </span>

          {hasVideos && (
            <span
              data-testid={`playlog-video-badge-${game.appid}`}
              className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded border border-rose-500/25 bg-rose-500/10 text-rose-300 tabular-nums leading-none"
            >
              <svg
                className="w-3 h-3 shrink-0"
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
          )}
        </div>

        <p
          className={`text-xs truncate leading-snug ${
            notesPreview ? "text-foreground-muted" : "text-foreground-muted/50 italic"
          }`}
        >
          {notesPreview || "No notes yet"}
        </p>
      </div>
    </button>
  );
}
