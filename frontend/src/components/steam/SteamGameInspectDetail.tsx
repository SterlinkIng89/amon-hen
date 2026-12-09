import React, { useEffect, useRef, useState } from "react";
import {
  BacklogStatus,
  SteamGameInsight,
  TierLevel,
  scoreToDefaultTier,
  tierToDefaultScore,
} from "../../utils/steamInsightsUtils";
import { getGameColor } from "../../utils/tagColors";

export interface SteamGameInspectDetailProps {
  readonly game: SteamGameInsight | null;
  readonly onRate: (
    appid: number,
    tier: TierLevel,
    score: number,
    notes: string,
  ) => Promise<void> | void;
  readonly onRemoveRating?: (appid: number) => Promise<void> | void;
  readonly onUpsertBacklog: (
    appid: number,
    status: BacklogStatus,
    notes: string,
  ) => Promise<void> | void;
  readonly onRemoveBacklog?: (appid: number) => Promise<void> | void;
  readonly className?: string;
}

const TIERS: readonly TierLevel[] = ["S", "A", "B", "C", "D"];
const SCORES: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const BACKLOG_OPTIONS: readonly { value: BacklogStatus; label: string }[] = [
  { value: "playing", label: "Playing" },
  { value: "up_next", label: "Up next" },
  { value: "candidate", label: "Candidate" },
  { value: "on_hold", label: "On hold" },
  { value: "dropped", label: "Dropped" },
  { value: "played", label: "Played" },
  { value: "completed", label: "Completed" },
];

function formatHours(hours: number): string {
  return hours % 1 === 0 ? `${hours}h` : `${hours.toFixed(1)}h`;
}

/**
 * Persistent game inspector panel shown on ultrawide viewports.
 * Replaces row popovers for rating, personal notes, and backlog management.
 */
export function SteamGameInspectDetail({
  game,
  onRate,
  onRemoveRating,
  onUpsertBacklog,
  onRemoveBacklog,
  className,
}: SteamGameInspectDetailProps): React.JSX.Element {
  const [draftTier, setDraftTier] = useState<TierLevel | null>(
    game?.personalTier ?? null,
  );
  const [draftScore, setDraftScore] = useState<number>(
    game?.personalScore ??
      (game?.personalTier ? tierToDefaultScore(game.personalTier) : 8),
  );
  const [draftRatingNotes, setDraftRatingNotes] = useState<string>(
    game?.personalNotes ?? "",
  );
  const [draftBacklogStatus, setDraftBacklogStatus] = useState<BacklogStatus>(
    game?.backlogStatus ?? "up_next",
  );
  const [draftBacklogNotes, setDraftBacklogNotes] = useState<string>(
    game?.backlogNotes ?? "",
  );
  const [ratingPending, setRatingPending] = useState(false);
  const [ratingError, setRatingError] = useState("");
  const [backlogPending, setBacklogPending] = useState(false);
  const [backlogError, setBacklogError] = useState("");

  const ratingPendingRef = useRef(false);
  const backlogPendingRef = useRef(false);

  useEffect(() => {
    setDraftTier(game?.personalTier ?? null);
    setDraftScore(
      game?.personalScore ??
        (game?.personalTier ? tierToDefaultScore(game.personalTier) : 8),
    );
    setDraftRatingNotes(game?.personalNotes ?? "");
    setDraftBacklogStatus(game?.backlogStatus ?? "up_next");
    setDraftBacklogNotes(game?.backlogNotes ?? "");
    setRatingError("");
    setBacklogError("");
  }, [
    game?.appid,
    game?.personalTier,
    game?.personalScore,
    game?.personalNotes,
    game?.backlogStatus,
    game?.backlogNotes,
  ]);

  if (!game) {
    return (
      <aside
        data-testid="persistent-game-inspector"
        aria-label="Game inspector"
        className={`bg-elevated/30 border border-border-subtle rounded-xl p-5 flex flex-col items-center justify-center text-center h-full ${className ?? ""}`}
      >
        <p className="text-sm font-semibold text-text-primary mb-1">
          No game selected
        </p>
        <p className="text-xs text-text-muted max-w-[260px] leading-relaxed">
          Select a game card from the grid to inspect stats, save a rating, or
          manage its backlog status.
        </p>
      </aside>
    );
  }

  const genresList = game.genres
    ? game.genres
        .split(",")
        .map((g) => g.trim())
        .filter(Boolean)
        .slice(0, 4)
    : [];
  const isUnrecordedGem = game.ytVideosCount === 0 && game.playtimeHours >= 10;

  const handleSelectTier = (tier: TierLevel) => {
    setDraftTier(tier);
    setDraftScore(tierToDefaultScore(tier));
    setRatingError("");
  };

  const handleSelectScore = (score: number) => {
    setDraftScore(score);
    if (!draftTier) {
      setDraftTier(scoreToDefaultTier(score));
    }
    setRatingError("");
  };

  const runAction = async (
    pendingRef: React.MutableRefObject<boolean>,
    setPending: React.Dispatch<React.SetStateAction<boolean>>,
    setError: React.Dispatch<React.SetStateAction<string>>,
    action: () => Promise<void> | void,
  ) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const handleSaveRating = () =>
    runAction(ratingPendingRef, setRatingPending, setRatingError, () => {
      const effectiveTier = draftTier ?? scoreToDefaultTier(draftScore);
      return onRate(game.appid, effectiveTier, draftScore, draftRatingNotes);
    });

  const handleRemoveRating = () => {
    if (!onRemoveRating) return Promise.resolve();
    return runAction(ratingPendingRef, setRatingPending, setRatingError, () =>
      onRemoveRating(game.appid),
    );
  };

  const handleSaveBacklog = () =>
    runAction(backlogPendingRef, setBacklogPending, setBacklogError, () =>
      onUpsertBacklog(game.appid, draftBacklogStatus, draftBacklogNotes),
    );

  const handleRemoveBacklog = () => {
    if (!onRemoveBacklog) return Promise.resolve();
    return runAction(backlogPendingRef, setBacklogPending, setBacklogError, () =>
      onRemoveBacklog(game.appid),
    );
  };

  return (
    <aside
      data-testid="persistent-game-inspector"
      aria-label="Game inspector"
      className={`bg-elevated/30 border border-border-subtle rounded-xl p-4 flex flex-col gap-4 h-full overflow-y-auto custom-scrollbar ${className ?? ""}`}
    >
      <div className="flex flex-col gap-3">
        <div className="relative w-full aspect-[16/7] rounded-lg overflow-hidden border border-border-subtle bg-surface">
          {game.headerUrl || game.posterUrl ? (
            <img
              src={game.headerUrl || game.posterUrl}
              alt={game.name}
              className="w-full h-full object-cover"
              loading="lazy"
            />
          ) : (
            <div
              className="w-full h-full flex items-center justify-center p-4 text-center"
              style={{ backgroundColor: getGameColor(game.name) }}
            >
              <span className="text-sm font-bold text-white line-clamp-2">
                {game.name}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-start justify-between gap-2">
            <h3
              data-testid="inspector-detail-title"
              className="text-base font-bold text-text-primary leading-tight tracking-tight"
            >
              {game.name}
            </h3>
            {game.personalTier && (
              <span
                data-testid="inspector-detail-rating-pill"
                className="shrink-0 px-2 py-0.5 rounded bg-surface border border-border-medium text-xs font-semibold text-text-primary tabular-nums"
              >
                Tier {game.personalTier} ·{" "}
                {game.personalScore ?? tierToDefaultScore(game.personalTier)}/10
              </span>
            )}
          </div>
          <p className="text-xs text-text-secondary truncate">
            {game.developers || game.publishers || "Unknown studio"}
          </p>
        </div>

        {genresList.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {genresList.map((genre) => (
              <span
                key={genre}
                className="px-2 py-0.5 rounded bg-surface border border-border-subtle text-[11px] font-medium text-text-secondary"
              >
                {genre}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="bg-surface/60 border border-border-subtle rounded-lg p-2.5">
          <p className="text-[11px] text-text-muted mb-0.5">Playtime</p>
          <p className="text-sm font-bold text-text-primary tabular-nums">
            {formatHours(game.playtimeHours)}
          </p>
          {game.playtime2Weeks > 0 && (
            <p className="text-[10px] text-accent tabular-nums mt-0.5">
              {formatHours(game.playtime2Weeks / 60)} last 2w
            </p>
          )}
        </div>

        <div className="bg-surface/60 border border-border-subtle rounded-lg p-2.5">
          <p className="text-[11px] text-text-muted mb-0.5">Achievements</p>
          <p className="text-sm font-bold text-text-primary tabular-nums">
            {game.achievementsPct}%
          </p>
          {game.achievementsPct === 100 && (
            <p className="text-[10px] text-amber-300 font-medium mt-0.5">
              ★ Perfect
            </p>
          )}
        </div>

        <div className="bg-surface/60 border border-border-subtle rounded-lg p-2.5">
          <p className="text-[11px] text-text-muted mb-0.5">YouTube</p>
          <p className="text-sm font-bold text-text-primary tabular-nums">
            {game.ytVideosCount} vids
          </p>
          {isUnrecordedGem ? (
            <p className="text-[10px] text-amber-300 font-medium mt-0.5">
              Unrecorded gem
            </p>
          ) : (
            <p className="text-[10px] text-text-secondary tabular-nums mt-0.5">
              {game.ytRecordedHours.toFixed(1)}h rec
            </p>
          )}
        </div>
      </div>

      <section
        aria-label="Personal rating"
        className="bg-surface/50 border border-border-subtle rounded-xl p-3 flex flex-col gap-2.5"
      >
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold text-text-primary">
            Personal rating
          </h4>
          {game.personalTier && onRemoveRating && (
            <button
              type="button"
              data-testid="detail-remove-rating"
              disabled={ratingPending}
              onClick={() => void handleRemoveRating()}
              className="text-[11px] font-medium text-text-muted hover:text-red-400 transition-colors disabled:opacity-50 disabled:pointer-events-none"
            >
              Remove
            </button>
          )}
        </div>

        <div className="grid grid-cols-5 gap-1">
          {TIERS.map((tier) => {
            const isActive = draftTier === tier;
            return (
              <button
                key={tier}
                type="button"
                data-testid={`detail-tier-${tier}`}
                disabled={ratingPending}
                onClick={() => handleSelectTier(tier)}
                className={`py-1 rounded text-xs font-bold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50 disabled:pointer-events-none ${
                  isActive
                    ? "bg-accent text-white border-accent"
                    : "bg-card text-text-secondary border-border-subtle hover:text-text-primary hover:border-border-medium"
                }`}
              >
                {tier}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-10 gap-1">
          {SCORES.map((score) => {
            const isActive = draftScore === score;
            return (
              <button
                key={score}
                type="button"
                data-testid={`detail-score-${score}`}
                disabled={ratingPending}
                onClick={() => handleSelectScore(score)}
                className={`py-1 rounded text-[11px] font-semibold tabular-nums border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50 disabled:pointer-events-none ${
                  isActive
                    ? "bg-card text-accent border-accent/60"
                    : "bg-surface text-text-muted border-border-subtle hover:text-text-primary"
                }`}
              >
                {score}
              </button>
            );
          })}
        </div>

        <textarea
          data-testid="detail-rating-notes"
          value={draftRatingNotes}
          onChange={(e) => setDraftRatingNotes(e.target.value)}
          placeholder="Personal rating notes..."
          rows={2}
          disabled={ratingPending}
          className="w-full bg-surface border border-border-subtle rounded-lg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-border-medium focus:ring-1 focus:ring-accent/50 resize-none disabled:opacity-50"
        />

        {ratingError && (
          <p
            role="alert"
            data-testid="detail-rating-error"
            className="text-[11px] text-red-400"
          >
            {ratingError}
          </p>
        )}

        <button
          type="button"
          data-testid="detail-save-rating"
          disabled={ratingPending}
          onClick={() => void handleSaveRating()}
          className="w-full py-1.5 px-3 rounded-lg text-xs font-semibold bg-accent text-white hover:bg-accent/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50 disabled:pointer-events-none"
        >
          {ratingPending ? "Saving..." : "Save rating"}
        </button>
      </section>

      <section
        aria-label="Backlog queue"
        className="bg-surface/50 border border-border-subtle rounded-xl p-3 flex flex-col gap-2.5"
      >
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold text-text-primary">
            Backlog status
          </h4>
          {game.backlogStatus && onRemoveBacklog && (
            <button
              type="button"
              data-testid="detail-remove-backlog"
              disabled={backlogPending}
              onClick={() => void handleRemoveBacklog()}
              className="text-[11px] font-medium text-text-muted hover:text-red-400 transition-colors disabled:opacity-50 disabled:pointer-events-none"
            >
              Remove
            </button>
          )}
        </div>

        <select
          data-testid="detail-backlog-status"
          aria-label="Backlog status"
          value={draftBacklogStatus}
          onChange={(e) => setDraftBacklogStatus(e.target.value as BacklogStatus)}
          disabled={backlogPending}
          style={{ colorScheme: "dark" }}
          className="w-full bg-surface border border-border-subtle rounded-lg px-2.5 py-1.5 text-xs font-medium text-text-primary focus:outline-none focus:border-border-medium focus:ring-1 focus:ring-accent/50 disabled:opacity-50"
        >
          {BACKLOG_OPTIONS.map((opt) => (
            <option
              key={opt.value}
              value={opt.value}
              className="bg-[#18181b] text-text-primary"
            >
              {opt.label}
            </option>
          ))}
        </select>

        <textarea
          data-testid="detail-backlog-notes"
          value={draftBacklogNotes}
          onChange={(e) => setDraftBacklogNotes(e.target.value)}
          placeholder="Backlog notes or next goal..."
          rows={2}
          disabled={backlogPending}
          className="w-full bg-surface border border-border-subtle rounded-lg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-border-medium focus:ring-1 focus:ring-accent/50 resize-none disabled:opacity-50"
        />

        {backlogError && (
          <p
            role="alert"
            data-testid="detail-backlog-error"
            className="text-[11px] text-red-400"
          >
            {backlogError}
          </p>
        )}

        <button
          type="button"
          data-testid="detail-save-backlog"
          disabled={backlogPending}
          onClick={() => void handleSaveBacklog()}
          className="w-full py-1.5 px-3 rounded-lg text-xs font-semibold bg-card hover:bg-elevated text-text-primary border border-border-subtle hover:border-border-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50 disabled:pointer-events-none"
        >
          {backlogPending
            ? "Saving..."
            : game.backlogStatus
            ? "Update backlog"
            : "Add to backlog"}
        </button>
      </section>
    </aside>
  );
}
