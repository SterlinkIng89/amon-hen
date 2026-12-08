import { SteamGameInsight, TierLevel } from "../../utils/steamInsightsUtils";
import { TierMoveTarget } from "./SteamTierCard";

export const TIERS: readonly TierLevel[] = ["S", "A", "B", "C", "D"];

export const SCORE_OPTIONS: readonly number[] = [
  10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
];

export const TIER_CONFIG: Record<
  TierLevel,
  {
    readonly badgeClass: string;
    readonly borderClass: string;
    readonly textClass: string;
  }
> = {
  S: {
    badgeClass: "bg-amber-500/15 text-amber-400 border-amber-500/40",
    borderClass: "border-amber-500/40",
    textClass: "text-amber-400",
  },
  A: {
    badgeClass: "bg-accent/15 text-accent border-accent/40",
    borderClass: "border-accent/40",
    textClass: "text-accent",
  },
  B: {
    badgeClass: "bg-sky-500/15 text-sky-400 border-sky-500/40",
    borderClass: "border-sky-500/40",
    textClass: "text-sky-400",
  },
  C: {
    badgeClass: "bg-emerald-500/15 text-emerald-400 border-emerald-500/40",
    borderClass: "border-emerald-500/40",
    textClass: "text-emerald-400",
  },
  D: {
    badgeClass: "bg-zinc-500/15 text-zinc-400 border-zinc-500/40",
    borderClass: "border-zinc-500/40",
    textClass: "text-zinc-400",
  },
};

export interface MoveOperation {
  readonly appid: number;
  readonly tier: TierLevel;
  readonly beforeAppid: number;
}

export function isTierLevel(value: string): value is TierLevel {
  return (TIERS as readonly string[]).includes(value);
}

export function formatHours(hours: number): string {
  if (hours % 1 === 0) {
    return `${hours}h`;
  }
  return `${hours.toFixed(1)}h`;
}

export function getGamePosterUrl(game: SteamGameInsight): string {
  return (
    game.posterUrl ||
    `https://cdn.akamai.steamstatic.com/steam/apps/${game.appid}/library_600x900_2x.jpg`
  );
}

export function compareGamesInTier(
  a: SteamGameInsight,
  b: SteamGameInsight,
  positions?: Readonly<Record<number, number>>
): number {
  if (positions) {
    const posA = positions[a.appid];
    const posB = positions[b.appid];
    if (posA !== undefined && posB !== undefined && posA !== posB) {
      return posA - posB;
    }
    if (posA !== undefined && posB === undefined) {
      return -1;
    }
    if (posA === undefined && posB !== undefined) {
      return 1;
    }
  }

  const scoreA = a.personalScore ?? 0;
  const scoreB = b.personalScore ?? 0;
  if (scoreB !== scoreA) {
    return scoreB - scoreA;
  }
  if (b.playtimeForever !== a.playtimeForever) {
    return b.playtimeForever - a.playtimeForever;
  }
  const nameCmp = a.name.localeCompare(b.name);
  if (nameCmp !== 0) {
    return nameCmp;
  }
  return a.appid - b.appid;
}

export function applyOptimisticMove(
  buckets: Record<TierLevel, SteamGameInsight[]>,
  move: MoveOperation
): Record<TierLevel, SteamGameInsight[]> {
  let movedGame: SteamGameInsight | null = null;
  const next: Record<TierLevel, SteamGameInsight[]> = {
    S: [],
    A: [],
    B: [],
    C: [],
    D: [],
  };

  for (const tier of TIERS) {
    for (const game of buckets[tier]) {
      if (game.appid === move.appid) {
        movedGame = game;
      } else {
        next[tier].push(game);
      }
    }
  }

  if (!movedGame) {
    return buckets;
  }

  const dest = next[move.tier];
  if (move.beforeAppid > 0) {
    const anchorIdx = dest.findIndex((g) => g.appid === move.beforeAppid);
    if (anchorIdx !== -1) {
      dest.splice(anchorIdx, 0, movedGame);
      return next;
    }
  }
  dest.push(movedGame);
  return next;
}

export type UnrankedTraySortMode = "most_played" | "recently_played";

function parseLastPlayedTimestamp(lastPlayedAt: string | undefined): number {
  if (!lastPlayedAt) {
    return 0;
  }
  const parsed = Date.parse(lastPlayedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Sorts unranked tray games by most played or recently played, using
 * annual fields (playedSeconds / lastPlayedAt) or global fields
 * (playtimeForever / rtime_last_played) with deterministic name/appid tiebreakers.
 */
export function sortUnrankedGames(
  games: readonly SteamGameInsight[],
  sortMode: UnrankedTraySortMode,
  isAnnual: boolean
): SteamGameInsight[] {
  const copy = [...games];
  copy.sort((a, b) => {
    const playedA = isAnnual ? (a.playedSeconds ?? 0) : a.playtimeForever;
    const playedB = isAnnual ? (b.playedSeconds ?? 0) : b.playtimeForever;
    const recentA = isAnnual
      ? parseLastPlayedTimestamp(a.lastPlayedAt)
      : (a.rtime_last_played ?? 0);
    const recentB = isAnnual
      ? parseLastPlayedTimestamp(b.lastPlayedAt)
      : (b.rtime_last_played ?? 0);

    const primaryDiff =
      sortMode === "recently_played" ? recentB - recentA : playedB - playedA;
    if (primaryDiff !== 0) {
      return primaryDiff;
    }

    const secondaryDiff =
      sortMode === "recently_played" ? playedB - playedA : recentB - recentA;
    if (secondaryDiff !== 0) {
      return secondaryDiff;
    }

    const nameCmp = a.name.localeCompare(b.name);
    if (nameCmp !== 0) {
      return nameCmp;
    }
    return a.appid - b.appid;
  });
  return copy;
}

export function computeMoveTargets(
  tier: TierLevel,
  index: number,
  fullTierGames: readonly SteamGameInsight[]
): TierMoveTarget[] {
  const targets: TierMoveTarget[] = [];
  if (index > 0) {
    targets.push({
      tier,
      beforeAppid: fullTierGames[index - 1].appid,
      label: "Move left",
    });
  }
  if (index < fullTierGames.length - 1) {
    const afterNext = fullTierGames[index + 2];
    targets.push({
      tier,
      beforeAppid: afterNext ? afterNext.appid : 0,
      label: "Move right",
    });
  }
  for (const otherTier of TIERS) {
    if (otherTier !== tier) {
      targets.push({
        tier: otherTier,
        beforeAppid: 0,
        label: `Move to Tier ${otherTier}`,
      });
    }
  }
  return targets;
}
