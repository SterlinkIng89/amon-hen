import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Info, X } from "lucide-react";
import { SteamGameInsight } from "../../utils/steamInsightsUtils";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import { RankedGameTile } from "./RankedGameTile";
import { TIER_CONFIG, formatHours } from "./steamTierBoardUtils";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "a[href]",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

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
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const gameAppId = game?.appid;
  const gameNotes = game?.personalNotes;
  const isOpen = game !== null;
  const requiresGlobalTier = Boolean(game && isGlobalScope && !game.personalTier);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const active = document.activeElement;
    previousFocusRef.current = active instanceof HTMLElement ? active : null;
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (gameAppId === undefined) {
      return;
    }
    setNotes(gameNotes ?? "");
    setLocalError("");
    if (requiresGlobalTier) {
      closeButtonRef.current?.focus();
    } else {
      textareaRef.current?.focus();
    }
  }, [gameAppId, gameNotes, scopeLabel, requiresGlobalTier]);

  useEffect(() => {
    if (!game) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) {
        return;
      }
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const outside = !drawerRef.current.contains(active);
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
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
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Notes for ${game.name}`}
        data-testid="game-notes-drawer"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-full sm:max-w-sm h-full bg-surface border-l border-border-subtle flex flex-col justify-between p-5 overflow-y-auto custom-scrollbar shadow-sm"
      >
        <div className="flex flex-col gap-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="w-16 shrink-0">
                <RankedGameTile name={game.name} appid={game.appid} />
              </div>

              <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                <h3
                  data-testid="game-notes-title"
                  className="text-sm font-semibold text-foreground leading-tight break-words"
                >
                  {game.name}
                </h3>

                <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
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
                      className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border border-border-subtle bg-elevated text-text-muted"
                    >
                      Unranked
                    </span>
                  )}
                </div>

                {scopeLabel && (
                  <p
                    data-testid="game-notes-scope"
                    className="text-xs text-text-muted break-words"
                  >
                    Scope: {scopeLabel}
                  </p>
                )}
              </div>
            </div>

            <Tooltip label="Close notes drawer (Esc)">
              <button
                ref={closeButtonRef}
                type="button"
                data-testid="game-notes-close"
                aria-label="Close notes drawer"
                onClick={onClose}
                className="btn btn-sm btn-ghost w-7 px-0 text-text-muted hover:enabled:text-foreground motion-reduce:transition-none"
              >
                <X size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>

          {displayError && (
            <div
              role="alert"
              data-testid="game-notes-error"
              className="flex items-start gap-2 px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive"
            >
              <AlertCircle size={iconSizes.metadata} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span className="min-w-0 break-words">{displayError}</span>
            </div>
          )}

          {requiresGlobalTier && (
            <div
              data-testid="game-notes-unranked-hint"
              className="flex items-start gap-2 px-3 py-2 rounded-lg bg-elevated border border-border-subtle text-xs text-text-muted"
            >
              <Info size={iconSizes.metadata} className="shrink-0 mt-0.5 text-info" aria-hidden="true" />
              <span className="min-w-0 leading-relaxed">
                Drag this game into a tier first to save notes in Global scope.
              </span>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="game-notes-textarea"
              className="text-xs font-medium text-text-muted"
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
              className="w-full px-3 py-2 rounded-lg bg-elevated border border-border-subtle text-xs text-foreground leading-relaxed placeholder:text-text-muted/70 transition-colors duration-150 motion-reduce:transition-none hover:enabled:border-border-medium focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring resize-y disabled:opacity-50 disabled:pointer-events-none custom-scrollbar"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-4 mt-4 border-t border-border-subtle">
          <button
            type="button"
            data-testid="game-notes-cancel"
            onClick={onClose}
            className="btn btn-sm btn-secondary motion-reduce:transition-none"
          >
            Close
          </button>
          <button
            type="button"
            data-testid="game-notes-save"
            disabled={isPending || requiresGlobalTier}
            onClick={() => void handleSave()}
            className="btn btn-sm btn-primary motion-reduce:transition-none"
          >
            {isPending ? "Saving..." : "Save"}
          </button>
        </div>
      </aside>
    </div>
  );
}
