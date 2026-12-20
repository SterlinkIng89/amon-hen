import { useState, useEffect, useRef } from "react";
import { TierLevel, scoreToDefaultTier } from "../../utils/steamInsightsUtils";
import { TIER_CONFIG } from "./steamTierBoardUtils";

export interface SteamGameRatingPopoverProps {
  appid: number;
  initialTier?: TierLevel | null;
  initialScore?: number;
  onRate: (tier: TierLevel, score: number) => Promise<void> | void;
  onRemoveRating?: () => Promise<void> | void;
  onClose: () => void;
}

const TIERS: readonly TierLevel[] = ["S", "A", "B", "C", "D"];
const SCORES: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function SteamGameRatingPopover({
  appid,
  initialTier,
  initialScore,
  onRate,
  onRemoveRating,
  onClose,
}: SteamGameRatingPopoverProps): React.JSX.Element {
  const popoverRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef(false);
  const [popoverPlacement, setPopoverPlacement] = useState<"up" | "down">("down");
  const [draftTier, setDraftTier] = useState<TierLevel | null>(initialTier ?? null);
  const [customScoreInput, setCustomScoreInput] = useState<string>(
    initialScore !== undefined ? String(initialScore) : ""
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const roomBelow = window.innerHeight - rect.bottom;
    if (roomBelow < 20 && rect.top > rect.height) {
      setPopoverPlacement("up");
    } else {
      setPopoverPlacement("down");
    }

    const handleClickOutside = (e: MouseEvent) => {
      if (!pendingRef.current && el && !el.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!pendingRef.current && e.key === "Escape") {
        onClose();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  const runMutation = async (fn: () => Promise<void> | void, shouldCloseOnSuccess: boolean) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    try {
      await fn();
      if (shouldCloseOnSuccess) {
        onClose();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const handleApplyCustomScore = () => {
    if (pendingRef.current) return;
    const trimmed = customScoreInput.trim();
    const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
      setError("Enter a whole number from 1 to 10.");
      return;
    }
    const effectiveTier = draftTier ?? initialTier ?? scoreToDefaultTier(parsed);
    void runMutation(() => onRate(effectiveTier, parsed), true);
  };

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Personal rating"
      data-testid={`quick-rate-popover-${appid}`}
      onClick={(e) => e.stopPropagation()}
      className={`absolute right-0 z-40 bg-elevated border border-border-medium rounded-xl p-3 shadow-sm w-64 flex flex-col gap-2.5 ${
        popoverPlacement === "up" ? "bottom-full mb-1.5" : "top-full mt-1.5"
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-xs pb-1.5 border-b border-border-subtle">
        <span className="font-bold text-text-primary">Personal rating</span>
        {initialTier && onRemoveRating && (
          <button
            type="button"
            disabled={pending}
            data-testid={`popover-remove-rating-${appid}`}
            onClick={(e) => {
              e.stopPropagation();
              void runMutation(() => onRemoveRating(), true);
            }}
            className="text-xs text-destructive hover:text-destructive/80 font-medium transition-[color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-1 disabled:opacity-50 disabled:pointer-events-none shrink-0"
          >
            Remove
          </button>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-xs text-text-muted font-medium">Tier</span>
        <div className="grid grid-cols-5 gap-1">
          {TIERS.map((tier) => {
            const isSelectedTier = (draftTier ?? initialTier) === tier;
            return (
              <button
                key={tier}
                type="button"
                aria-pressed={isSelectedTier}
                disabled={pending}
                data-testid={`popover-tier-${appid}-${tier}`}
                onClick={() => {
                  if (pendingRef.current) return;
                  setDraftTier(tier);
                  if (initialTier && initialScore !== undefined) {
                    void runMutation(() => onRate(tier, initialScore), false);
                  }
                }}
                className={`text-xs font-bold py-1.5 rounded border transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none ${
                  isSelectedTier
                    ? TIER_CONFIG[tier].badgeClass
                    : "bg-surface border-border-subtle hover:bg-card hover:border-border-medium text-text-secondary hover:text-text-primary"
                }`}
              >
                {tier}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-text-muted font-medium">Score</span>
          <span className="text-xs text-text-muted tabular-nums">
            {customScoreInput || (initialScore !== undefined ? `${initialScore}/10` : "1-10")}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1">
          {SCORES.map((score) => {
            const effectiveTier = draftTier ?? initialTier ?? scoreToDefaultTier(score);
            const isCurrentScore = initialScore === score;
            return (
              <button
                key={score}
                type="button"
                aria-pressed={isCurrentScore}
                disabled={pending}
                data-testid={`popover-score-${appid}-${score}`}
                onClick={() => {
                  if (pendingRef.current) return;
                  setCustomScoreInput(String(score));
                  void runMutation(() => onRate(effectiveTier, score), true);
                }}
                className={`text-xs font-semibold py-1.5 rounded border tabular-nums transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none ${
                  isCurrentScore
                    ? "bg-accent/15 text-accent border-accent/40"
                    : "bg-surface border-border-subtle hover:bg-card hover:border-border-medium text-text-secondary hover:text-text-primary"
                }`}
              >
                {score}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-1.5 pt-1.5 border-t border-border-subtle">
        <span className="text-xs text-text-muted font-medium shrink-0">Exact:</span>
        <input
          type="number"
          min="1"
          max="10"
          step="1"
          disabled={pending}
          aria-label="Exact score from 1 to 10"
          data-testid={`popover-score-input-${appid}`}
          value={customScoreInput}
          onChange={(e) => {
            setError("");
            setCustomScoreInput(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleApplyCustomScore();
            }
          }}
          placeholder="1-10"
          className="control-sm flex-1 min-w-0 tabular-nums"
        />
        <button
          type="button"
          disabled={pending}
          data-testid={`popover-score-apply-${appid}`}
          onClick={handleApplyCustomScore}
          className="btn btn-primary btn-sm shrink-0"
        >
          {pending ? "Saving..." : "Set"}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          data-testid={`popover-error-${appid}`}
          className="text-xs text-destructive leading-snug"
        >
          {error}
        </p>
      )}
    </div>
  );
}
