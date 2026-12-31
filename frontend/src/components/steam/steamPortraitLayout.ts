import { SteamGameInsight, TierLevel } from "../../utils/steamInsightsUtils";
import { TIERS, compareGamesInTier, isTierLevel } from "./steamTierBoardUtils";

export type PortraitFormat = "story" | "post";

export type PortraitGame = Readonly<
  Pick<SteamGameInsight, "appid" | "name"> & { hours?: number; score?: number }
>;

export interface PortraitOptions {
  readonly format: PortraitFormat;
  readonly mode: "single" | "carousel";
  readonly style: "classic" | "blurred" | "editorial";
  readonly hidden: ReadonlySet<number>;
  readonly hours: boolean;
  readonly scores: boolean;
  readonly summary: boolean;
  readonly emptyTiers: boolean;
}

export interface PortraitInput {
  readonly games: readonly SteamGameInsight[];
  readonly positions?: Readonly<Record<number, number>>;
  readonly year: number;
  readonly personalPlaytimeKnown: Readonly<Record<number, boolean>>;
}

export class PortraitOverflowError extends Error {
  constructor(message = "Ranked games exceed the minimum cover size for a single image.") {
    super(message);
    this.name = "PortraitOverflowError";
  }
}

export interface PortraitRow {
  readonly tier: TierLevel;
  readonly games: readonly PortraitGame[];
}

export interface PortraitPage {
  readonly columns: number;
  readonly width: number;
  readonly options: PortraitOptions;
  readonly totalHours?: number;
  readonly meanScore?: number;
  readonly scope: string;
  readonly format: PortraitFormat;
  readonly total: number;
  readonly number: number;
  readonly count: number;
  readonly rows: readonly PortraitRow[];
}

const COVER_AREA_WIDTH = 888;
const COVER_GAP_X = 6;
const ROW_GAP_Y = 10;
const SUMMARY_RESERVE_PX = 64;
const MIN_COVER_WIDTH = 48;

const FORMAT_CONFIG: Readonly<
  Record<PortraitFormat, { readonly bandHeight: number; readonly startColumns: number }>
> = {
  story: { bandHeight: 1600, startColumns: 5 },
  post: { bandHeight: 1230, startColumns: 6 },
};

function computeCoverWidth(columns: number): number {
  return 2 * Math.floor((COVER_AREA_WIDTH - COVER_GAP_X * (columns - 1)) / (2 * columns));
}

function computeRowCapacity(availableHeight: number, coverWidth: number): number {
  const coverHeight = 1.5 * coverWidth;
  return Math.floor((availableHeight + ROW_GAP_Y) / (coverHeight + ROW_GAP_Y));
}

function projectGame(
  game: SteamGameInsight,
  personalPlaytimeKnown: Readonly<Record<number, boolean>>
): PortraitGame {
  const projected: { appid: number; name: string; hours?: number; score?: number } = {
    appid: game.appid,
    name: game.name,
  };

  if (
    personalPlaytimeKnown[game.appid] === true &&
    typeof game.playtimeHours === "number" &&
    Number.isFinite(game.playtimeHours) &&
    game.playtimeHours >= 0
  ) {
    projected.hours = game.playtimeHours;
  }

  if (
    typeof game.personalScore === "number" &&
    Number.isFinite(game.personalScore) &&
    game.personalScore >= 1 &&
    game.personalScore <= 10
  ) {
    projected.score = game.personalScore;
  }

  return projected;
}

function bucketProjectedGames(
  input: PortraitInput,
  hidden: ReadonlySet<number>
): { buckets: Record<TierLevel, PortraitGame[]>; count: number } {
  const rawBuckets: Record<TierLevel, SteamGameInsight[]> = {
    S: [],
    A: [],
    B: [],
    C: [],
    D: [],
  };
  const seenRankedIds = new Set<number>();

  for (const game of input.games) {
    if (!game.personalTier || !isTierLevel(game.personalTier)) {
      continue;
    }
    if (seenRankedIds.has(game.appid)) {
      throw new Error(`Duplicate ranked appid: ${game.appid}`);
    }
    seenRankedIds.add(game.appid);
    rawBuckets[game.personalTier].push(game);
  }

  const buckets: Record<TierLevel, PortraitGame[]> = {
    S: [],
    A: [],
    B: [],
    C: [],
    D: [],
  };
  let count = 0;

  for (const tier of TIERS) {
    const sorted = [...rawBuckets[tier]].sort((a, b) =>
      compareGamesInTier(a, b, input.positions)
    );
    for (const game of sorted) {
      if (hidden.has(game.appid)) {
        continue;
      }
      buckets[tier].push(projectGame(game, input.personalPlaytimeKnown));
      count += 1;
    }
  }

  return { buckets, count };
}

function buildRows(
  buckets: Readonly<Record<TierLevel, readonly PortraitGame[]>>,
  columns: number,
  includeEmptyTiers: boolean
): PortraitRow[] {
  const rows: PortraitRow[] = [];

  for (const tier of TIERS) {
    const games = buckets[tier];
    if (games.length === 0) {
      if (includeEmptyTiers) {
        rows.push({ tier, games: [] });
      }
      continue;
    }

    for (let i = 0; i < games.length; i += columns) {
      rows.push({ tier, games: games.slice(i, i + columns) });
    }
  }

  return rows;
}

function computeSummaryMetrics(
  buckets: Readonly<Record<TierLevel, readonly PortraitGame[]>>
): { totalHours?: number; meanScore?: number } {
  let hoursSum = 0;
  let knownHoursCount = 0;
  let scoreSum = 0;
  let explicitScoreCount = 0;

  for (const tier of TIERS) {
    for (const game of buckets[tier]) {
      if (game.hours !== undefined) {
        hoursSum += game.hours;
        knownHoursCount += 1;
      }
      if (game.score !== undefined) {
        scoreSum += game.score;
        explicitScoreCount += 1;
      }
    }
  }

  const metrics: { totalHours?: number; meanScore?: number } = {};
  if (knownHoursCount > 0) {
    metrics.totalHours = hoursSum;
  }
  if (explicitScoreCount > 0) {
    metrics.meanScore = Math.round((scoreSum / explicitScoreCount) * 10) / 10;
  }
  return metrics;
}

function resolveSingleLayout(
  buckets: Readonly<Record<TierLevel, readonly PortraitGame[]>>,
  startColumns: number,
  availableHeight: number,
  includeEmptyTiers: boolean
): { columns: number; width: number; rows: PortraitRow[] } {
  for (let columns = startColumns; ; columns += 1) {
    const width = computeCoverWidth(columns);
    if (width < MIN_COVER_WIDTH) {
      throw new PortraitOverflowError();
    }
    const rowCapacity = computeRowCapacity(availableHeight, width);
    const rows = buildRows(buckets, columns, includeEmptyTiers);
    if (rows.length <= rowCapacity) {
      return { columns, width, rows };
    }
  }
}

export function buildPortraitPages(
  input: PortraitInput,
  options: PortraitOptions
): readonly PortraitPage[] {
  const { buckets, count } = bucketProjectedGames(input, options.hidden);
  if (count === 0) {
    return [];
  }

  const optionsSnapshot: PortraitOptions = {
    ...options,
    hidden: new Set(options.hidden),
  };
  const { bandHeight, startColumns } = FORMAT_CONFIG[options.format];
  const availableHeight = bandHeight - (options.summary ? SUMMARY_RESERVE_PX : 0);
  const scope = input.year === 0 ? "Global" : String(input.year);
  const metrics = computeSummaryMetrics(buckets);

  if (options.mode === "single") {
    const { columns, width, rows } = resolveSingleLayout(
      buckets,
      startColumns,
      availableHeight,
      options.emptyTiers
    );
    return [
      {
        columns,
        width,
        options: optionsSnapshot,
        ...metrics,
        scope,
        format: options.format,
        total: 1,
        number: 1,
        count,
        rows,
      },
    ];
  }

  const width = computeCoverWidth(startColumns);
  const rowCapacity = Math.max(1, computeRowCapacity(availableHeight, width));
  const allRows = buildRows(buckets, startColumns, options.emptyTiers);
  const totalPages = Math.ceil(allRows.length / rowCapacity);
  const pages: PortraitPage[] = [];

  for (let i = 0; i < totalPages; i += 1) {
    const start = i * rowCapacity;
    pages.push({
      columns: startColumns,
      width,
      options: optionsSnapshot,
      ...metrics,
      scope,
      format: options.format,
      total: totalPages,
      number: i + 1,
      count,
      rows: allRows.slice(start, start + rowCapacity),
    });
  }

  return pages;
}
