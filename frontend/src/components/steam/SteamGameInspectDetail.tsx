import React, { useEffect, useRef, useState } from "react";
import { Gamepad2, Star } from "lucide-react";
import {
  BacklogStatus,
  SteamGameInsight,
  TierLevel,
  scoreToDefaultTier,
  tierToDefaultScore,
} from "../../utils/steamInsightsUtils";
import { getGameColor } from "../../utils/tagColors";
import { iconSizes } from "../ui/iconSizes";
import { PLAY_LOG_STATUS_META } from "./steamPlayLogUtils";
import { TIER_CONFIG, formatHours } from "./steamTierBoardUtils";

export interface SteamInspectorDraft {
  readonly tier?: TierLevel | null;
  readonly score?: number;
  readonly ratingNotes?: string;
  readonly backlogStatus?: BacklogStatus;
  readonly backlogNotes?: string;
}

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
  readonly draftCacheRef?: React.MutableRefObject<Record<number, SteamInspectorDraft>>;
  readonly className?: string;
}

const TIERS: readonly TierLevel[] = ["S", "A", "B", "C", "D"];
const SCORES: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function getGameTitle(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed : "Untitled game";
}

function resolveInspectorDraft(
  game: SteamGameInsight | null,
  saved?: SteamInspectorDraft,
): Required<SteamInspectorDraft> {
  return {
    tier: saved?.tier !== undefined ? saved.tier : (game?.personalTier ?? null),
    score:
      saved?.score ??
      game?.personalScore ??
      (game?.personalTier ? tierToDefaultScore(game.personalTier) : 8),
    ratingNotes: saved?.ratingNotes ?? game?.personalNotes ?? "",
    backlogStatus: saved?.backlogStatus ?? game?.backlogStatus ?? "up_next",
    backlogNotes: saved?.backlogNotes ?? game?.backlogNotes ?? "",
  };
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
  draftCacheRef,
  className,
}: SteamGameInspectDetailProps): React.JSX.Element {
  const initialDraft = resolveInspectorDraft(
    game,
    game ? draftCacheRef?.current[game.appid] : undefined,
  );
  const [draftTier, setDraftTier] = useState<TierLevel | null>(initialDraft.tier);
  const [draftScore, setDraftScore] = useState<number>(initialDraft.score);
  const [draftRatingNotes, setDraftRatingNotes] = useState<string>(initialDraft.ratingNotes);
  const [draftBacklogStatus, setDraftBacklogStatus] = useState<BacklogStatus>(initialDraft.backlogStatus);
  const [draftBacklogNotes, setDraftBacklogNotes] = useState<string>(initialDraft.backlogNotes);
  const [ratingPending, setRatingPending] = useState(false);
  const [ratingError, setRatingError] = useState("");
  const [backlogPending, setBacklogPending] = useState(false);
  const [backlogError, setBacklogError] = useState("");
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);

  const ratingPendingRef = useRef(false);
  const backlogPendingRef = useRef(false);
  const activeAppIdRef = useRef<number | null>(game?.appid ?? null);

  const updateCachedDraft = (appid: number, patch: Partial<SteamInspectorDraft>) => {
    if (!draftCacheRef) return;
    draftCacheRef.current[appid] = {
      ...draftCacheRef.current[appid],
      ...patch,
    };
  };

  useEffect(() => {
    activeAppIdRef.current = game?.appid ?? null;
    const next = resolveInspectorDraft(
      game,
      game ? draftCacheRef?.current[game.appid] : undefined,
    );
    setDraftTier(next.tier);
    setDraftScore(next.score);
    setDraftRatingNotes(next.ratingNotes);
    setDraftBacklogStatus(next.backlogStatus);
    setDraftBacklogNotes(next.backlogNotes);
    setRatingError("");
    setBacklogError("");
  }, [
    game?.appid,
    game?.personalTier,
    game?.personalScore,
    game?.personalNotes,
    game?.backlogStatus,
    game?.backlogNotes,
    draftCacheRef,
  ]);

  if (!game) {
    return (
      <aside
        data-testid="persistent-game-inspector"
        aria-label="Game inspector"
        className={`bg-elevated/30 border border-border-subtle rounded-xl p-6 flex flex-col items-center justify-center text-center h-full gap-2 ${className ?? ""}`}
      >
        <div className="w-10 h-10 rounded-lg bg-surface border border-border-subtle flex items-center justify-center text-text-muted">
          <Gamepad2 size={iconSizes.emphasis} aria-hidden="true" />
        </div>
        <p className="text-sm font-semibold text-text-primary">
          No game selected
        </p>
        <p className="text-xs text-text-muted max-w-[260px] leading-relaxed">
          Select a game card from the grid to inspect playtime, achievements,
          and YouTube coverage, or to save a rating and backlog status.
        </p>
      </aside>
    );
  }

  const gameTitle = getGameTitle(game.name);
  const artworkUrl = game.headerUrl || game.posterUrl;
  const showArtwork = Boolean(artworkUrl && failedImageUrl !== artworkUrl);

  const genresList = game.genres
    ? game.genres
        .split(",")
        .map((g) => g.trim())
        .filter(Boolean)
        .slice(0, 4)
    : [];
  const isUnrecordedGem = game.ytVideosCount === 0 && game.playtimeHours >= 10;

  const handleSelectTier = (tier: TierLevel) => {
    const nextScore = tierToDefaultScore(tier);
    setDraftTier(tier);
    setDraftScore(nextScore);
    updateCachedDraft(game.appid, { tier, score: nextScore });
    setRatingError("");
  };

  const handleSelectScore = (score: number) => {
    const nextTier = draftTier ?? scoreToDefaultTier(score);
    setDraftScore(score);
    if (!draftTier) {
      setDraftTier(nextTier);
    }
    updateCachedDraft(game.appid, { tier: nextTier, score });
    setRatingError("");
  };

  const runAction = async (
    targetAppId: number,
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
      if (activeAppIdRef.current === targetAppId) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const handleSaveRating = () => {
    const targetAppId = game.appid;
    const effectiveTier = draftTier ?? scoreToDefaultTier(draftScore);
    const notesSnapshot = draftRatingNotes;
    const scoreSnapshot = draftScore;
    return runAction(targetAppId, ratingPendingRef, setRatingPending, setRatingError, () =>
      onRate(targetAppId, effectiveTier, scoreSnapshot, notesSnapshot),
    );
  };

  const handleRemoveRating = () => {
    if (!onRemoveRating) return Promise.resolve();
    const targetAppId = game.appid;
    return runAction(targetAppId, ratingPendingRef, setRatingPending, setRatingError, () =>
      onRemoveRating(targetAppId),
    );
  };

  const handleSaveBacklog = () => {
    const targetAppId = game.appid;
    const statusSnapshot = draftBacklogStatus;
    const notesSnapshot = draftBacklogNotes;
    return runAction(targetAppId, backlogPendingRef, setBacklogPending, setBacklogError, () =>
      onUpsertBacklog(targetAppId, statusSnapshot, notesSnapshot),
    );
  };

  const handleRemoveBacklog = () => {
    if (!onRemoveBacklog) return Promise.resolve();
    const targetAppId = game.appid;
    return runAction(targetAppId, backlogPendingRef, setBacklogPending, setBacklogError, () =>
      onRemoveBacklog(targetAppId),
    );
  };

  return (
    <aside
      data-testid="persistent-game-inspector"
      aria-label="Game inspector"
      className={`bg-elevated/30 border border-border-subtle rounded-xl p-4 flex flex-col gap-4 min-w-0 max-h-[calc(100vh-10rem)] sticky top-0 overflow-y-auto overflow-x-hidden custom-scrollbar ${className ?? ""}`}
    >
      <div className="flex flex-col gap-3">
        <div className="relative w-full aspect-[16/7] rounded-lg overflow-hidden border border-border-subtle bg-surface">
          {showArtwork ? (
            <img
              src={artworkUrl}
              alt={gameTitle}
              className="w-full h-full object-cover"
              loading="lazy"
              onError={() => setFailedImageUrl(artworkUrl)}
            />
          ) : (
            <div
              className="w-full h-full flex items-center justify-center p-4 text-center"
              style={{ backgroundColor: getGameColor(gameTitle) }}
            >
              <span className="text-sm font-bold text-text-primary line-clamp-2">
                {gameTitle}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <h3
              data-testid="inspector-detail-title"
              className="text-base font-bold text-text-primary leading-tight tracking-tight min-w-0 break-words [overflow-wrap:anywhere]"
            >
              {gameTitle}
            </h3>
            {game.personalTier && (
              <span
                data-testid="inspector-detail-rating-pill"
                className={`shrink-0 px-2 py-0.5 rounded border text-xs font-semibold tabular-nums whitespace-nowrap ${TIER_CONFIG[game.personalTier].badgeClass}`}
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
                className="px-2 py-0.5 rounded bg-surface border border-border-subtle text-xs font-medium text-text-secondary"
              >
                {genre}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="bg-surface/60 border border-border-subtle rounded-lg p-2.5 min-w-0">
          <p className="text-xs text-text-muted mb-0.5 truncate">Playtime</p>
          <p className="text-sm font-bold text-text-primary tabular-nums">
            {formatHours(game.playtimeHours)}
          </p>
          {game.playtime2Weeks > 0 && (
            <p className="text-xs text-accent tabular-nums mt-0.5 truncate">
              {formatHours(game.playtime2Weeks / 60)} last 2w
            </p>
          )}
        </div>

        <div className="bg-surface/60 border border-border-subtle rounded-lg p-2.5 min-w-0">
          <p className="text-xs text-text-muted mb-0.5 truncate">Achievements</p>
          <p className="text-sm font-bold text-text-primary tabular-nums">
            {Math.round(game.achievementsPct)}%
          </p>
          {Math.round(game.achievementsPct) === 100 && (
            <p className="text-xs text-warning font-medium mt-0.5 inline-flex items-center gap-1">
              <Star size={iconSizes.metadata} aria-hidden="true" />
              <span>Perfect</span>
            </p>
          )}
        </div>

        <div className="bg-surface/60 border border-border-subtle rounded-lg p-2.5 min-w-0">
          <p className="text-xs text-text-muted mb-0.5 truncate">YouTube</p>
          <p className="text-sm font-bold text-text-primary tabular-nums">
            {game.ytVideosCount} vids
          </p>
          {isUnrecordedGem ? (
            <p className="text-xs text-warning font-medium mt-0.5 truncate">
              Unrecorded gem
            </p>
          ) : (
            <p className="text-xs text-text-secondary tabular-nums mt-0.5 truncate">
              {game.ytRecordedHours.toFixed(1)}h rec
            </p>
          )}
        </div>
      </div>

      <section
        aria-label="Personal rating"
        className="bg-surface/50 border border-border-subtle rounded-xl p-3 flex flex-col gap-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-text-primary">
            Personal rating
          </h4>
          {game.personalTier && onRemoveRating && (
            <button
              type="button"
              data-testid="detail-remove-rating"
              disabled={ratingPending}
              onClick={() => void handleRemoveRating()}
              className="text-xs font-medium text-text-muted hover:text-destructive transition-[color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-1 disabled:opacity-50 disabled:pointer-events-none shrink-0"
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
                aria-pressed={isActive}
                data-testid={`detail-tier-${tier}`}
                disabled={ratingPending}
                onClick={() => handleSelectTier(tier)}
                className={`py-1.5 rounded text-xs font-bold border transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none ${
                  isActive
                    ? TIER_CONFIG[tier].badgeClass
                    : "bg-card text-text-secondary border-border-subtle hover:text-text-primary hover:border-border-medium"
                }`}
              >
                {tier}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-5 gap-1">
          {SCORES.map((score) => {
            const isActive = draftScore === score;
            return (
              <button
                key={score}
                type="button"
                aria-pressed={isActive}
                data-testid={`detail-score-${score}`}
                disabled={ratingPending}
                onClick={() => handleSelectScore(score)}
                className={`py-1 rounded text-xs font-semibold tabular-nums border transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none ${
                  isActive
                    ? "bg-accent/15 text-accent border-accent/40"
                    : "bg-surface text-text-secondary border-border-subtle hover:text-text-primary hover:border-border-medium"
                }`}
              >
                {score}
              </button>
            );
          })}
        </div>

        <textarea
          data-testid="detail-rating-notes"
          aria-label="Personal rating notes"
          value={draftRatingNotes}
          onChange={(e) => {
            const value = e.target.value;
            setDraftRatingNotes(value);
            updateCachedDraft(game.appid, { ratingNotes: value });
          }}
          placeholder="Personal rating notes..."
          rows={2}
          disabled={ratingPending}
          className="w-full bg-surface border border-border-subtle rounded-lg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted break-words [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring resize-none disabled:opacity-50"
        />

        {ratingError && (
          <p
            role="alert"
            data-testid="detail-rating-error"
            className="text-xs text-destructive break-words [overflow-wrap:anywhere]"
          >
            {ratingError}
          </p>
        )}

        <button
          type="button"
          data-testid="detail-save-rating"
          disabled={ratingPending}
          onClick={() => void handleSaveRating()}
          className="btn btn-primary btn-sm w-full"
        >
          {ratingPending ? "Saving..." : "Save rating"}
        </button>
      </section>

      <section
        aria-label="Backlog queue"
        className="bg-surface/50 border border-border-subtle rounded-xl p-3 flex flex-col gap-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-text-primary">
            Backlog status
          </h4>
          {game.backlogStatus && onRemoveBacklog && (
            <button
              type="button"
              data-testid="detail-remove-backlog"
              disabled={backlogPending}
              onClick={() => void handleRemoveBacklog()}
              className="text-xs font-medium text-text-muted hover:text-destructive transition-[color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-1 disabled:opacity-50 disabled:pointer-events-none shrink-0"
            >
              Remove
            </button>
          )}
        </div>

        <select
          data-testid="detail-backlog-status"
          aria-label="Backlog status"
          value={draftBacklogStatus}
          onChange={(e) => {
            const nextStatus = e.target.value as BacklogStatus;
            setDraftBacklogStatus(nextStatus);
            updateCachedDraft(game.appid, { backlogStatus: nextStatus });
          }}
          disabled={backlogPending}
          style={{ colorScheme: "dark" }}
          className="control-sm w-full"
        >
          {PLAY_LOG_STATUS_META.map((opt) => (
            <option
              key={opt.value}
              value={opt.value}
              className="bg-elevated text-text-primary"
            >
              {opt.label}
            </option>
          ))}
        </select>

        <textarea
          data-testid="detail-backlog-notes"
          aria-label="Backlog notes"
          value={draftBacklogNotes}
          onChange={(e) => {
            const value = e.target.value;
            setDraftBacklogNotes(value);
            updateCachedDraft(game.appid, { backlogNotes: value });
          }}
          placeholder="Backlog notes or next goal..."
          rows={2}
          disabled={backlogPending}
          className="w-full bg-surface border border-border-subtle rounded-lg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted break-words [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring resize-none disabled:opacity-50"
        />

        {backlogError && (
          <p
            role="alert"
            data-testid="detail-backlog-error"
            className="text-xs text-destructive break-words [overflow-wrap:anywhere]"
          >
            {backlogError}
          </p>
        )}

        <button
          type="button"
          data-testid="detail-save-backlog"
          disabled={backlogPending}
          onClick={() => void handleSaveBacklog()}
          className="btn btn-secondary btn-sm w-full"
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
