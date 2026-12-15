import React, { useEffect, useRef, useState } from "react";
import { SteamGameInsight } from "../../utils/steamInsightsUtils";
import { RankedGameTile } from "./RankedGameTile";
import { TIER_CONFIG, formatHours } from "./steamTierBoardUtils";

export interface GameNotesDrawerProps {
  readonly game: SteamGameInsight | null;
  readonly scopeLabel?: string;
  readonly personalPlaytimeKnown?: boolean;
  readonly isGlobalScope?: boolean;
  readonly pending?: boolean;
  readonly error?: string;
  readonly onSave: (appid: number, notes: string) => Promise<void> | void;
  readonly onClose: () => void;
}

/**
 * Slim side drawer for reading and saving scope-specific personal notes
 * when a game tile is clicked on the tier board.
 */
export function GameNotesDrawer({
  game,
  scopeLabel,
  personalPlaytimeKnown = true,
  isGlobalScope = false,
  pending = false,
  error = "",
  onSave,
  onClose,
}: GameNotesDrawerProps): React.JSX.Element | null {
  const [notes, setNotes] = useState<string>(game?.personalNotes ?? "");
  const [localPending, setLocalPending] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string>("");
  const mountedRef = useRef<boolean>(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const gameAppId = game?.appid;
  const gameNotes = game?.personalNotes;

  useEffect(() => {
    if (gameAppId === undefined) {
      return;
    }
    setNotes(gameNotes ?? "");
    setLocalError("");
    textareaRef.current?.focus();
  }, [gameAppId, gameNotes, scopeLabel]);

  useEffect(() => {
    if (!game) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [game, onClose]);

  if (!game) {
    return null;
  }

  const isPending = pending || localPending;
  const requiresGlobalTier = isGlobalScope && !game.personalTier;
  const displayError = error || localError;
  const tierConfig = game.personalTier ? TIER_CONFIG[game.personalTier] : null;
  const hoursLabel = personalPlaytimeKnown
    ? `${formatHours(game.playtimeHours)} played`
    : "Unknown hours";

  const handleSave = async (): Promise<void> => {
    if (isPending || requiresGlobalTier) {
      return;
    }
    setLocalError("");
    setLocalPending(true);
    try {
      await onSave(game.appid, notes);
    } catch (err: unknown) {
      if (mountedRef.current) {
        setLocalError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setLocalPending(false);
      }
    }
  };

  return (
    <div
      data-testid="game-notes-drawer-backdrop"
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-black/50"
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Notes for ${game.name}`}
        data-testid="game-notes-drawer"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm h-full bg-surface border-l border-border-subtle flex flex-col justify-between p-5 overflow-y-auto shadow-sm"
      >
        <div className="flex flex-col gap-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-16 shrink-0">
                <RankedGameTile name={game.name} appid={game.appid} />
              </div>

              <div className="flex flex-col gap-1.5 min-w-0">
                <h3
                  data-testid="game-notes-title"
                  className="text-sm font-semibold text-foreground leading-tight break-words"
                >
                  {game.name}
                </h3>

                <div className="flex flex-wrap items-center gap-2 text-xs text-foreground-muted">
                  <span data-testid="game-notes-hours" className="tabular-nums">
                    {hoursLabel}
                  </span>

                  {game.personalTier && tierConfig ? (
                    <span
                      data-testid="game-notes-tier"
                      aria-label={`Tier ${game.personalTier} (read-only)`}
                      className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold border ${tierConfig.badgeClass}`}
                    >
                      Tier {game.personalTier}
                    </span>
                  ) : (
                    <span
                      data-testid="game-notes-tier"
                      aria-label="Unranked (read-only)"
                      className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border border-border-subtle bg-elevated text-foreground-muted"
                    >
                      Unranked
                    </span>
                  )}
                </div>

                {scopeLabel && (
                  <p
                    data-testid="game-notes-scope"
                    className="text-xs text-foreground-muted"
                  >
                    Scope: {scopeLabel}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              data-testid="game-notes-close"
              aria-label="Close notes drawer"
              onClick={onClose}
              className="p-1.5 rounded-lg text-foreground-muted hover:text-foreground hover:bg-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>

          {displayError && (
            <div
              role="alert"
              data-testid="game-notes-error"
              className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300"
            >
              {displayError}
            </div>
          )}

          {requiresGlobalTier && (
            <div
              data-testid="game-notes-unranked-hint"
              className="px-3 py-2 rounded-lg bg-elevated border border-border-subtle text-xs text-foreground-muted"
            >
              Drag this game into a tier first to save notes in Global scope.
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="game-notes-textarea"
              className="text-xs font-medium text-foreground-muted"
            >
              Notes
            </label>
            <textarea
              ref={textareaRef}
              id="game-notes-textarea"
              data-testid="game-notes-textarea"
              rows={7}
              value={notes}
              disabled={isPending || requiresGlobalTier}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Write your notes for this game..."
              className="w-full px-3 py-2 rounded-lg bg-elevated border border-border-subtle text-xs text-foreground leading-relaxed placeholder:text-foreground-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent resize-y disabled:opacity-50 disabled:pointer-events-none"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-4 mt-4 border-t border-border-subtle">
          <button
            type="button"
            data-testid="game-notes-cancel"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-medium text-foreground-muted hover:text-foreground hover:bg-elevated rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Close
          </button>
          <button
            type="button"
            data-testid="game-notes-save"
            disabled={isPending || requiresGlobalTier}
            onClick={() => void handleSave()}
            className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-accent text-accent-foreground hover:opacity-90 transition-opacity disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {isPending ? "Saving..." : "Save"}
          </button>
        </div>
      </aside>
    </div>
  );
}
