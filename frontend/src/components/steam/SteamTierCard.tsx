import React, { useState } from "react";
import { SteamGameInsight, TierLevel } from "../../utils/steamInsightsUtils";
import {
  SCORE_OPTIONS,
  formatHours,
  getGamePosterUrl,
  isTierLevel,
} from "./steamTierBoardUtils";

export interface TierMoveTarget {
  readonly tier: TierLevel;
  readonly beforeAppid: number;
  readonly label: string;
}

export interface SteamTierCardProps {
  readonly game: SteamGameInsight;
  readonly isSelected: boolean;
  readonly onSelect: (game: SteamGameInsight) => void;
  readonly onQuickScoreChange: (
    game: SteamGameInsight,
    score: number
  ) => Promise<void> | void;
  readonly onQuickRemove: (appid: number) => Promise<void> | void;
  readonly onMove: (tier: TierLevel, beforeAppid: number) => Promise<void>;
  readonly pending: boolean;
  readonly personalPlaytimeKnown: boolean;
  readonly moveTargets: readonly TierMoveTarget[];
  readonly moveDisabled?: boolean;
  readonly error?: string | null;
  readonly onDragStartCard?: (appid: number) => void;
  readonly onDragEndCard?: () => void;
  readonly onDragOverCard?: (e: React.DragEvent<HTMLDivElement>) => void;
  readonly onDropOnCard?: (
    targetAppid: number,
    e: React.DragEvent<HTMLDivElement>
  ) => void;
  readonly isDropTarget?: boolean;
}

export function SteamTierCard({
  game,
  isSelected,
  onSelect,
  onQuickScoreChange,
  onQuickRemove,
  onMove,
  pending,
  personalPlaytimeKnown,
  moveTargets,
  moveDisabled = false,
  error = null,
  onDragStartCard,
  onDragEndCard,
  onDragOverCard,
  onDropOnCard,
  isDropTarget = false,
}: SteamTierCardProps): React.JSX.Element {
  const [failedSrcs, setFailedSrcs] = useState<Readonly<Record<string, boolean>>>(
    {}
  );

  const primaryUrl = getGamePosterUrl(game);
  const activeSrc = !failedSrcs[primaryUrl]
    ? primaryUrl
    : game.headerUrl && !failedSrcs[game.headerUrl]
      ? game.headerUrl
      : null;

  const leftTarget = moveTargets.find((t) =>
    t.label.toLowerCase().includes("left")
  );
  const rightTarget = moveTargets.find((t) =>
    t.label.toLowerCase().includes("right")
  );

  const canMove = !pending && !moveDisabled;
  const hoursLabel = personalPlaytimeKnown
    ? formatHours(game.playtimeHours)
    : "Unknown hours";

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!canMove) {
      e.preventDefault();
      return;
    }
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(game.appid));
    }
    onDragStartCard?.(game.appid);
  };

  return (
    <div
      data-testid={`tier-card-${game.appid}`}
      draggable={canMove}
      onDragStart={handleDragStart}
      onDragEnd={() => onDragEndCard?.()}
      onDragOver={(e) => onDragOverCard?.(e)}
      onDrop={(e) => onDropOnCard?.(game.appid, e)}
      onClick={() => onSelect(game)}
      title={`${game.name} · Score: ${game.personalScore ?? "-"}/10 · Click to edit`}
      className={`w-28 rounded-lg overflow-hidden border bg-surface relative group flex flex-col transition-colors select-none ${
        isDropTarget
          ? "border-accent ring-2 ring-accent/50"
          : isSelected
            ? "border-accent ring-2 ring-accent/30"
            : "border-border-subtle hover:border-border"
      } ${pending ? "opacity-70" : ""}`}
    >
      <div className="relative w-full aspect-[2/3] overflow-hidden bg-black/40">
        {activeSrc ? (
          <img
            src={activeSrc}
            alt={game.name}
            className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 pointer-events-none"
            loading="lazy"
            onError={() => {
              setFailedSrcs((prev) => ({ ...prev, [activeSrc]: true }));
            }}
          />
        ) : (
          <div
            data-testid={`tier-card-fallback-${game.appid}`}
            className="absolute inset-0 flex items-center justify-center p-2 bg-elevated text-center"
          >
            <span className="text-[11px] font-semibold text-foreground-muted line-clamp-3">
              {game.name}
            </span>
          </div>
        )}

        {/* Quick remove button */}
        <div className="absolute top-1.5 left-1.5 z-20 flex items-center gap-1">
          <button
            type="button"
            disabled={pending}
            data-testid={`tier-card-remove-${game.appid}`}
            aria-label={`Remove rating for ${game.name}`}
            title="Remove rating"
            onClick={(e) => {
              e.stopPropagation();
              void onQuickRemove(game.appid);
            }}
            className="w-5 h-5 rounded flex items-center justify-center bg-black/80 text-foreground-muted hover:text-rose-400 border border-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors disabled:opacity-50 disabled:pointer-events-none"
          >
            <svg
              className="w-3 h-3"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>

          {!moveDisabled && (
            <span
              data-testid={`tier-card-drag-${game.appid}`}
              aria-hidden="true"
              title="Drag card to reorder"
              className="w-5 h-5 rounded flex items-center justify-center bg-black/70 text-foreground-muted border border-white/10 cursor-grab active:cursor-grabbing"
            >
              <svg
                className="w-3 h-3"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <circle cx="9" cy="6" r="1.5" />
                <circle cx="15" cy="6" r="1.5" />
                <circle cx="9" cy="12" r="1.5" />
                <circle cx="15" cy="12" r="1.5" />
                <circle cx="9" cy="18" r="1.5" />
                <circle cx="15" cy="18" r="1.5" />
              </svg>
            </span>
          )}
        </div>

        {/* Quick score selector */}
        <div className="absolute top-1.5 right-1.5 z-20">
          <select
            disabled={pending}
            data-testid={`tier-card-score-${game.appid}`}
            aria-label={`Score for ${game.name}`}
            value={game.personalScore ?? 8}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              e.stopPropagation();
              void onQuickScoreChange(game, Number(e.target.value));
            }}
            className="px-1 py-0.5 rounded text-[10px] font-bold tabular-nums bg-black/80 text-foreground border border-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            {SCORE_OPTIONS.map((score) => (
              <option key={score} value={score}>
                {score}/10
              </option>
            ))}
          </select>
        </div>

        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 via-45% to-transparent pointer-events-none" />

        <div className="absolute bottom-0 left-0 right-0 p-1.5 z-10 flex flex-col">
          <button
            type="button"
            data-testid={`tier-card-edit-${game.appid}`}
            aria-pressed={isSelected}
            aria-label={`Edit rating for ${game.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(game);
            }}
            className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-xs"
          >
            <span
              className="block text-[11px] font-semibold text-white truncate leading-tight"
              title={game.name}
            >
              {game.name}
            </span>
          </button>
          <span
            data-testid={`tier-card-hours-${game.appid}`}
            className="text-[9px] text-foreground-muted tabular-nums"
          >
            {hoursLabel}
          </span>
        </div>
      </div>

      {/* Keyboard-operable move controls */}
      <div
        className="flex items-center gap-1 p-1 bg-elevated/60 border-t border-border-subtle"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          data-testid={`tier-card-move-left-${game.appid}`}
          aria-label={`Move ${game.name} left`}
          title="Move left"
          disabled={!canMove || !leftTarget}
          onClick={(e) => {
            e.stopPropagation();
            if (leftTarget) {
              void onMove(leftTarget.tier, leftTarget.beforeAppid);
            }
          }}
          className="w-5 h-5 shrink-0 rounded flex items-center justify-center text-[10px] font-bold bg-surface border border-border-subtle text-foreground-muted hover:text-foreground hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:pointer-events-none"
        >
          ←
        </button>

        <select
          data-testid={`tier-card-move-${game.appid}`}
          aria-label={`Move ${game.name} to tier or position`}
          disabled={!canMove || moveTargets.length === 0}
          value=""
          onChange={(e) => {
            e.stopPropagation();
            const val = e.target.value;
            if (!val) return;
            const sepIndex = val.indexOf(":");
            if (sepIndex === -1) return;
            const rawTier = val.slice(0, sepIndex);
            if (!isTierLevel(rawTier)) return;
            const beforeAppid = Number(val.slice(sepIndex + 1));
            void onMove(rawTier, beforeAppid);
          }}
          className="flex-1 min-w-0 px-1 py-0.5 rounded bg-surface border border-border-subtle text-[10px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:pointer-events-none"
        >
          <option value="">Move</option>
          {moveTargets.map((target) => (
            <option
              key={`${target.tier}:${target.beforeAppid}:${target.label}`}
              value={`${target.tier}:${target.beforeAppid}`}
            >
              {target.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          data-testid={`tier-card-move-right-${game.appid}`}
          aria-label={`Move ${game.name} right`}
          title="Move right"
          disabled={!canMove || !rightTarget}
          onClick={(e) => {
            e.stopPropagation();
            if (rightTarget) {
              void onMove(rightTarget.tier, rightTarget.beforeAppid);
            }
          }}
          className="w-5 h-5 shrink-0 rounded flex items-center justify-center text-[10px] font-bold bg-surface border border-border-subtle text-foreground-muted hover:text-foreground hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:pointer-events-none"
        >
          →
        </button>
      </div>

      {error && (
        <div
          role="alert"
          data-testid={`tier-card-error-${game.appid}`}
          className="px-1.5 py-1 bg-rose-500/15 border-t border-rose-500/30 text-[9px] text-rose-300 leading-tight"
        >
          {error}
        </div>
      )}
    </div>
  );
}
