import React, { useState } from "react";
import { X } from "lucide-react";
import { SteamGameInsight, TierLevel } from "../../utils/steamInsightsUtils";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import {
  SCORE_OPTIONS,
  TIERS,
  TIER_CONFIG,
  formatHours,
  getGamePosterUrl,
} from "./steamTierBoardUtils";

export interface SteamTierInlineEditorProps {
  readonly game: SteamGameInsight;
  readonly pending?: boolean;
  readonly onSave: (
    appid: number,
    tier: TierLevel,
    score: number,
    notes: string
  ) => void;
  readonly onRemove: (appid: number) => void;
  readonly onUnlink?: (appid: number) => void;
  readonly onCancel: () => void;
}

export function SteamTierInlineEditor({
  game,
  pending = false,
  onSave,
  onRemove,
  onUnlink,
  onCancel,
}: SteamTierInlineEditorProps): React.JSX.Element {
  const [selectedTier, setSelectedTier] = useState<TierLevel>(
    game.personalTier ?? "A"
  );
  const [selectedScore, setSelectedScore] = useState<number>(
    game.personalScore ?? 8
  );
  const [notes, setNotes] = useState<string>(game.personalNotes ?? "");

  const posterUrl = getGamePosterUrl(game);

  return (
    <div
      data-testid="tier-editor-panel"
      className="p-4 rounded-xl bg-surface border border-accent/40 flex flex-col md:flex-row gap-4 items-start animate-in fade-in duration-200"
    >
      <div className="w-20 aspect-[2/3] rounded-lg overflow-hidden border border-border-subtle bg-black shrink-0 relative hidden sm:block">
        <img
          src={posterUrl}
          alt={game.name}
          className="w-full h-full object-cover"
        />
      </div>

      <div className="flex-1 flex flex-col gap-3 min-w-0 w-full">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-text-primary truncate max-w-md tracking-tight">
              Editing Rating: {game.name}
            </h4>
            <p className="text-xs text-text-muted tabular-nums">
              {formatHours(game.playtimeHours)} Steam playtime -{" "}
              {game.developers || "Unknown Developer"}
            </p>
          </div>

          <Tooltip label="Close editor">
            <button
              type="button"
              data-testid="tier-editor-cancel"
              aria-label="Close editor"
              onClick={onCancel}
              className="btn btn-ghost btn-sm px-1.5 border-transparent bg-transparent shrink-0"
            >
              <X size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-text-muted">
              Tier:
            </span>
            <div className="flex items-center gap-1" role="group" aria-label="Select tier">
              {TIERS.map((tier) => {
                const config = TIER_CONFIG[tier];
                const active = selectedTier === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    aria-pressed={active}
                    data-testid={`tier-select-btn-${tier}`}
                    onClick={() => setSelectedTier(tier)}
                    className={`w-7 h-7 rounded-md text-xs font-bold border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      active
                        ? `${config.badgeClass} ring-2 ring-offset-1 ring-offset-surface ring-accent`
                        : "bg-surface border-border-subtle text-text-muted hover:text-text-primary hover:border-border-medium"
                    }`}
                  >
                    {tier}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <label
              htmlFor="tier-score-select"
              className="text-xs font-medium text-text-muted"
            >
              Score:
            </label>
            <select
              id="tier-score-select"
              data-testid="tier-editor-score"
              value={selectedScore}
              onChange={(e) => setSelectedScore(Number(e.target.value))}
              aria-label="Personal Score"
              className="control-sm font-semibold tabular-nums"
            >
              {SCORE_OPTIONS.map((score) => (
                <option key={score} value={score}>
                  {score}/10
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-1 w-full">
          <label
            htmlFor="tier-notes-input"
            className="text-xs font-medium text-text-muted"
          >
            Personal Notes & Impressions:
          </label>
          <textarea
            id="tier-notes-input"
            data-testid="tier-editor-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Add personal notes, review or impressions..."
            className="w-full px-3 py-2 rounded-lg bg-elevated border border-border-subtle text-xs text-text-primary placeholder:text-text-muted transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:border-accent resize-y"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 mt-1 border-t border-border-subtle">
          <div className="flex flex-wrap items-center gap-2">
            {onUnlink && (
              <Tooltip label="Remove from this year and restore any linked YouTube videos as unlinked cards">
                <button
                  type="button"
                  disabled={pending}
                  data-testid={`tier-unlink-${game.appid}`}
                  onClick={() => onUnlink(game.appid)}
                  className="btn btn-sm text-warning bg-warning/10 border-warning/30 hover:enabled:bg-warning/20"
                >
                  Unlink from Year
                </button>
              </Tooltip>
            )}
            <button
              type="button"
              disabled={pending}
              data-testid={`tier-remove-${game.appid}`}
              onClick={() => onRemove(game.appid)}
              className="btn btn-danger btn-sm"
            >
              Remove Rating
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="btn btn-ghost btn-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={pending}
              data-testid="tier-editor-save"
              onClick={() =>
                onSave(game.appid, selectedTier, selectedScore, notes)
              }
              className="btn btn-primary btn-sm"
            >
              {pending ? "Saving..." : "Save Rating"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
