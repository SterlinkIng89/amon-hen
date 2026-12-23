import React, { useMemo, useState } from "react";
import { X } from "lucide-react";
import type { SteamGameInsight } from "../../utils/steamInsightsUtils";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

function cn(...classes: ReadonlyArray<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export interface SteamPlaySignalItem {
  readonly appid: number;
  readonly name: string;
  readonly playtime2WeeksMinutes: number;
  readonly lastYoutubeVideoAt: string;
  readonly lastLocalRecordingAt: string;
  readonly lastActivityAt: string;
}

export interface SteamCurrentlyPlayingStripProps {
  readonly signals: readonly SteamPlaySignalItem[];
  readonly allGames: readonly SteamGameInsight[];
  readonly onAddToJournal: (appid: number) => Promise<void> | void;
  readonly className?: string;
}

export const DISMISSED_PLAY_SIGNALS_STORAGE_KEY = "steam:dismissedPlaySignals";

function readDismissedAppIds(): ReadonlySet<number> {
  try {
    const raw = localStorage.getItem(DISMISSED_PLAY_SIGNALS_STORAGE_KEY);
    if (!raw) {
      return new Set();
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return new Set();
    }
    const validIds = parsed.filter(
      (item): item is number => typeof item === "number" && Number.isInteger(item) && item > 0,
    );
    return new Set(validIds);
  } catch {
    return new Set();
  }
}

function writeDismissedAppIds(ids: ReadonlySet<number>): void {
  try {
    localStorage.setItem(
      DISMISSED_PLAY_SIGNALS_STORAGE_KEY,
      JSON.stringify(Array.from(ids)),
    );
  } catch {
    // Ignore storage quota or privacy mode errors.
  }
}

function formatActivityDate(isoString: string): string {
  if (!isoString) {
    return "";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const currentYear = new Date().getFullYear();
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== currentYear ? { year: "numeric" } : {}),
  });
}

function resolvePosterUrl(appid: number, game: SteamGameInsight | undefined): string {
  if (game?.posterUrl) {
    return game.posterUrl;
  }
  if (game?.headerUrl) {
    return game.headerUrl;
  }
  return `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/library_600x900_2x.jpg`;
}

export function SteamCurrentlyPlayingStrip({
  signals,
  allGames,
  onAddToJournal,
  className,
}: SteamCurrentlyPlayingStripProps): React.JSX.Element | null {
  const [dismissedAppIds, setDismissedAppIds] = useState<ReadonlySet<number>>(() =>
    readDismissedAppIds(),
  );
  const [addedAppIds, setAddedAppIds] = useState<ReadonlySet<number>>(() => new Set());

  const gameByAppId = useMemo(() => {
    const map = new Map<number, SteamGameInsight>();
    for (const game of allGames) {
      map.set(game.appid, game);
    }
    return map;
  }, [allGames]);

  const visibleSignals = useMemo(
    () =>
      signals.filter(
        (signal) =>
          signal.appid > 0 &&
          !gameByAppId.get(signal.appid)?.backlogStatus &&
          !dismissedAppIds.has(signal.appid) &&
          !addedAppIds.has(signal.appid),
      ),
    [signals, gameByAppId, dismissedAppIds, addedAppIds],
  );

  if (visibleSignals.length === 0) {
    return null;
  }

  const handleDismiss = (appid: number): void => {
    setDismissedAppIds((prev) => {
      const next = new Set(prev);
      next.add(appid);
      writeDismissedAppIds(next);
      return next;
    });
  };

  const handleAdd = (appid: number): void => {
    setAddedAppIds((prev) => {
      const next = new Set(prev);
      next.add(appid);
      return next;
    });

    Promise.resolve(onAddToJournal(appid)).catch(() => {
      setAddedAppIds((prev) => {
        if (!prev.has(appid)) {
          return prev;
        }
        const next = new Set(prev);
        next.delete(appid);
        return next;
      });
    });
  };

  return (
    <section
      aria-label="Currently playing suggestions"
      data-testid="currently-playing-strip"
      className={cn(
        "bg-surface border border-border-subtle rounded-xl px-4 py-3 shrink-0 flex flex-col gap-2.5",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-baseline gap-2 min-w-0">
          <h3 className="text-xs font-semibold text-foreground tracking-tight shrink-0">
            Currently playing
          </h3>
          <span className="text-xs text-text-secondary truncate">
            Recent activity from the last 14 days
          </span>
        </div>
        <span className="text-xs font-medium px-2 py-0.5 rounded border border-border-subtle bg-elevated text-text-secondary tabular-nums shrink-0 leading-none">
          {visibleSignals.length}
        </span>
      </div>

      <div className="flex items-stretch gap-2.5 overflow-x-auto custom-scrollbar pb-1">
        {visibleSignals.map((signal) => {
          const matchedGame = gameByAppId.get(signal.appid);
          const displayName =
            signal.name.trim() || matchedGame?.name.trim() || `App ${signal.appid}`;
          const posterUrl = resolvePosterUrl(signal.appid, matchedGame);
          const activityDateLabel = formatActivityDate(signal.lastActivityAt);

          const hasYoutubeSignal = Boolean(signal.lastYoutubeVideoAt);
          const hasLocalSignal = Boolean(signal.lastLocalRecordingAt);
          const hasSteamSignal =
            signal.playtime2WeeksMinutes > 0 ||
            (!hasYoutubeSignal && !hasLocalSignal && Boolean(signal.lastActivityAt));

          return (
            <article
              key={signal.appid}
              data-testid={`currently-playing-card-${signal.appid}`}
              className="w-72 sm:w-80 shrink-0 flex items-center gap-3 p-2.5 rounded-lg bg-elevated/50 border border-border-subtle"
            >
              <img
                src={posterUrl}
                alt={displayName}
                className="w-12 aspect-[2/3] rounded object-cover border border-border-subtle shrink-0 bg-base"
              />

              <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-1.5 min-w-0">
                  <div className="min-w-0 flex-1">
                    <h4
                      className="text-xs font-semibold text-foreground truncate leading-tight"
                      title={displayName}
                    >
                      {displayName}
                    </h4>
                    {activityDateLabel && (
                      <p
                        data-testid={`currently-playing-date-${signal.appid}`}
                        className="text-xs text-text-muted tabular-nums mt-0.5 truncate"
                      >
                        Last activity {activityDateLabel}
                      </p>
                    )}
                  </div>

                  <Tooltip label={`Dismiss ${displayName}`}>
                    <button
                      type="button"
                      data-testid={`currently-playing-dismiss-${signal.appid}`}
                      aria-label={`Dismiss ${displayName}`}
                      onClick={() => handleDismiss(signal.appid)}
                      className="inline-flex items-center justify-center p-1 -mr-1 -mt-0.5 rounded-[6px] text-text-muted hover:text-text-primary hover:bg-surface transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                    >
                      <X size={iconSizes.action} aria-hidden="true" />
                      <span className="sr-only">Dismiss</span>
                    </button>
                  </Tooltip>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {hasSteamSignal && (
                    <span className="text-xs font-medium px-1.5 py-0.5 rounded border border-sky-500/25 bg-sky-500/10 text-sky-300 leading-none">
                      Steam
                    </span>
                  )}
                  {hasYoutubeSignal && (
                    <span className="text-xs font-medium px-1.5 py-0.5 rounded border border-rose-500/25 bg-rose-500/10 text-rose-300 leading-none">
                      YouTube
                    </span>
                  )}
                  {hasLocalSignal && (
                    <span className="text-xs font-medium px-1.5 py-0.5 rounded border border-emerald-500/25 bg-emerald-500/10 text-emerald-300 leading-none">
                      Local
                    </span>
                  )}
                </div>

                <div className="pt-0.5 min-w-0">
                  <button
                    type="button"
                    data-testid={`currently-playing-add-${signal.appid}`}
                    onClick={() => handleAdd(signal.appid)}
                    className="btn btn-sm w-full bg-accent/15 text-accent border-accent/30 hover:enabled:bg-accent/25 motion-reduce:transition-none"
                  >
                    Add to journal
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
