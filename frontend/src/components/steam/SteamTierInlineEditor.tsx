import React, { useState } from "react";
import { SteamGameInsight, TierLevel } from "../../utils/steamInsightsUtils";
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
  readonly onCancel: () => void;
}

export function SteamTierInlineEditor({
  game,
  pending = false,
  onSave,
  onRemove,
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
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h4 className="text-sm font-bold text-foreground truncate max-w-md">
              Editing Rating: {game.name}
            </h4>
            <p className="text-xs text-foreground-muted">
              {formatHours(game.playtimeHours)} Steam playtime ·{" "}
              {game.developers || "Unknown Developer"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pending}
              data-testid={`tier-remove-${game.appid}`}
              onClick={() => onRemove(game.appid)}
              className="px-2.5 py-1 text-xs font-medium rounded-lg text-rose-400 bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/20 transition-colors disabled:opacity-50 disabled:pointer-events-none"
            >
              Remove Rating
            </button>
            <button
              type="button"
              data-testid="tier-editor-cancel"
              onClick={onCancel}
              className="p-1 rounded-lg text-foreground-muted hover:text-foreground hover:bg-elevated transition-colors"
              title="Close editor"
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-foreground-muted">
              Tier:
            </span>
            <div className="flex items-center gap-1">
              {TIERS.map((tier) => {
                const config = TIER_CONFIG[tier];
                const active = selectedTier === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    data-testid={`tier-select-btn-${tier}`}
                    onClick={() => setSelectedTier(tier)}
                    className={`w-7 h-7 rounded-md text-xs font-bold border transition-all ${
                      active
                        ? `${config.badgeClass} ring-2 ring-offset-1 ring-offset-surface ring-accent`
                        : "bg-surface border-border-subtle text-foreground-muted hover:text-foreground hover:border-border"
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
              className="text-xs font-medium text-foreground-muted"
            >
              Score:
            </label>
            <select
              id="tier-score-select"
              data-testid="tier-editor-score"
              value={selectedScore}
              onChange={(e) => setSelectedScore(Number(e.target.value))}
              aria-label="Personal Score"
              className="px-2.5 py-1 rounded-md bg-elevated border border-border-subtle text-xs font-semibold text-foreground focus:outline-hidden focus:border-accent"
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
            className="text-xs font-medium text-foreground-muted"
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
            className="w-full px-3 py-2 rounded-lg bg-elevated border border-border-subtle text-xs text-foreground placeholder:text-foreground-muted focus:outline-hidden focus:border-accent resize-y"
          />
        </div>

        <div className="flex items-center justify-end gap-2 mt-1">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 text-xs font-medium text-foreground-muted hover:text-foreground hover:bg-elevated rounded-lg transition-colors"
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
            className="px-4 py-1.5 text-xs font-bold rounded-lg bg-accent text-accent-foreground hover:opacity-90 transition-opacity disabled:opacity-50 disabled:pointer-events-none"
          >
            {pending ? "Saving..." : "Save Rating"}
          </button>
        </div>
      </div>
    </div>
  );
}
