import React from "react";
import { Play } from "lucide-react";
import { iconSizes } from "../ui/iconSizes";
import {
  formatPlayHours,
  formatRecordingSummary,
  getPlayLogStatusMeta,
  type LoggedSteamGame,
} from "./steamPlayLogUtils";

export interface SteamPlayLogListItemProps {
  readonly game: LoggedSteamGame;
  readonly isSelected: boolean;
  readonly latestNotePreview?: string | null;
  readonly compact?: boolean;
  readonly onSelect: (appid: number) => void;
}

export function SteamPlayLogListItem({
  game,
  isSelected,
  latestNotePreview,
  compact = false,
  onSelect,
}: SteamPlayLogListItemProps): React.JSX.Element {
  const statusMeta = getPlayLogStatusMeta(game.backlogStatus);
  const previewSource =
    latestNotePreview !== undefined ? (latestNotePreview ?? "") : (game.backlogNotes ?? "");
  const rawNotes = previewSource.trim();
  const hasVideos = game.ytVideosCount > 0;
  const studioLabel = game.developers.trim();
  const dividerClass = compact
    ? `border-t pt-2 ${isSelected ? "border-accent/25" : "border-border-subtle"}`
    : `md:border-l md:pl-4 ${isSelected ? "md:border-accent/25" : "md:border-border-subtle"}`;

  return (
    <button
      type="button"
      data-testid={`backlog-row-${game.appid}`}
      aria-pressed={isSelected}
      onClick={() => onSelect(game.appid)}
      className={`group w-full min-w-0 text-left grid grid-cols-1 rounded-xl border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
        compact
          ? "gap-2.5 p-3"
          : "md:grid-cols-[minmax(280px,420px)_1fr] gap-4 p-3.5"
      } ${
        isSelected
          ? "bg-accent/10 border-accent/45 shadow-xs"
          : "bg-surface border-border-subtle hover:bg-elevated/50 hover:border-border-medium"
      }`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <img
          src={game.headerUrl}
          alt={game.name}
          className={`w-28 aspect-[460/215] rounded-md object-cover border shrink-0 transition-colors duration-150 motion-reduce:transition-none ${
            isSelected ? "border-accent/40" : "border-border-subtle"
          }`}
        />

        <div className="min-w-0 flex-1 flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2 min-w-0">
            <span
              className="text-sm font-semibold text-foreground truncate leading-tight"
              title={game.name}
            >
              {game.name}
            </span>
            <span className="text-xs text-text-secondary tabular-nums shrink-0">
              {formatPlayHours(game.playtimeHours)}
            </span>
          </div>

          {studioLabel && (
            <span className="text-xs text-text-muted truncate">
              {studioLabel}
            </span>
          )}

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span
              className={`text-xs font-medium px-2 py-0.5 rounded border leading-none ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>

            {hasVideos && (
              <span
                data-testid={`playlog-video-badge-${game.appid}`}
                className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded border border-rose-500/25 bg-rose-500/10 text-rose-300 tabular-nums leading-none"
              >
                <Play size={iconSizes.metadata} className="shrink-0" aria-hidden="true" />
                <span>{formatRecordingSummary(game.ytVideosCount, game.ytRecordedHours)}</span>
              </span>
            )}

            {game.personalTier && (
              <span className="text-xs font-medium px-1.5 py-0.5 rounded border border-amber-500/25 bg-amber-500/15 text-amber-300 tabular-nums leading-none">
                Tier {game.personalTier}
              </span>
            )}
          </div>
        </div>
      </div>

      <div
        className={`min-w-0 flex items-start justify-between gap-3 ${dividerClass}`}
      >
        <p
          data-testid={`playlog-row-notes-${game.appid}`}
          className={`text-xs leading-relaxed whitespace-pre-wrap flex-1 min-w-0 ${
            compact ? "line-clamp-2" : "line-clamp-4"
          } ${
            rawNotes ? "text-foreground/90" : "text-text-muted italic"
          }`}
        >
          {rawNotes || "No notes yet — click to open notes"}
        </p>

        {!compact && (
          <span
            className={`text-xs font-medium transition-colors duration-150 motion-reduce:transition-none shrink-0 pt-0.5 ${
              isSelected
                ? "text-accent"
                : "text-text-muted group-hover:text-accent"
            }`}
          >
            {isSelected ? "Selected" : "Open notes"}
          </span>
        )}
      </div>
    </button>
  );
}
