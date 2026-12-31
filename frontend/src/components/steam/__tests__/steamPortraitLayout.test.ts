import { describe, it, expect } from "vitest";
import type { SteamGameInsight, TierLevel } from "../../../utils/steamInsightsUtils";
import {
  buildPortraitPages,
  PortraitOverflowError,
  type PortraitInput,
  type PortraitOptions,
} from "../steamPortraitLayout";

function makeGame(
  overrides: Partial<SteamGameInsight> & { appid: number; name: string }
): SteamGameInsight {
  return {
    playtimeHours: 10,
    playtimeForever: 600,
    playtime2Weeks: 0,
    headerUrl: "https://example.com/header.jpg",
    posterUrl: "https://example.com/poster.jpg",
    achievementsPct: 50,
    developers: "Secret Studio",
    publishers: "Secret Publisher",
    genres: "Action",
    ytVideosCount: 1,
    ytRecordedHours: 2,
    personalNotes: "Private note should never leak",
    backlogNotes: "Private backlog note",
    ...overrides,
  };
}

function makeOptions(overrides: Partial<PortraitOptions> = {}): PortraitOptions {
  return {
    format: "story",
    mode: "single",
    style: "classic",
    hidden: new Set<number>(),
    hours: false,
    scores: false,
    summary: false,
    emptyTiers: false,
    ...overrides,
  };
}

function makeDistribution(
  counts: Readonly<Record<TierLevel, number>>
): { games: SteamGameInsight[]; known: Record<number, boolean>; positions: Record<number, number> } {
  const games: SteamGameInsight[] = [];
  const known: Record<number, boolean> = {};
  const positions: Record<number, number> = {};
  let nextId = 1;
  const tiers: readonly TierLevel[] = ["S", "A", "B", "C", "D"];

  for (const tier of tiers) {
    for (let i = 0; i < counts[tier]; i++) {
      const appid = nextId++;
      games.push(
        makeGame({
          appid,
          name: `${tier} Game ${i + 1}`,
          personalTier: tier,
          personalScore: 10 - tiers.indexOf(tier),
          playtimeHours: 10 + i,
          playtimeForever: (10 + i) * 60,
        })
      );
      known[appid] = true;
      positions[appid] = i;
    }
  }

  return { games, known, positions };
}

function flattenIds(pages: ReturnType<typeof buildPortraitPages>): number[] {
  const ids: number[] = [];
  for (const page of pages) {
    for (const row of page.rows) {
      for (const game of row.games) {
        ids.push(game.appid);
      }
    }
  }
  return ids;
}

describe("buildPortraitPages", () => {
  it("returns empty array when games list is empty even with emptyTiers enabled", () => {
    const input: PortraitInput = {
      games: [],
      year: 2026,
      personalPlaytimeKnown: {},
    };

    expect(buildPortraitPages(input, makeOptions({ emptyTiers: true }))).toEqual([]);
  });

  it("returns empty array when all ranked games are hidden even with emptyTiers enabled", () => {
    const games = [
      makeGame({ appid: 1, name: "Hidden S", personalTier: "S" }),
      makeGame({ appid: 2, name: "Hidden A", personalTier: "A" }),
    ];
    const input: PortraitInput = {
      games,
      year: 2026,
      personalPlaytimeKnown: { 1: true, 2: true },
    };

    const pages = buildPortraitPages(
      input,
      makeOptions({ hidden: new Set([1, 2]), emptyTiers: true })
    );
    expect(pages).toEqual([]);
  });

  it("ignores unranked games and invalid personalTier values", () => {
    const games = [
      makeGame({ appid: 1, name: "Unranked" }),
      makeGame({
        appid: 2,
        name: "Invalid Tier",
        personalTier: "F" as TierLevel,
      }),
      makeGame({ appid: 3, name: "Valid", personalTier: "B", personalScore: 7 }),
    ];
    const input: PortraitInput = {
      games,
      year: 2025,
      personalPlaytimeKnown: { 1: true, 2: true, 3: true },
    };

    const pages = buildPortraitPages(input, makeOptions());
    expect(pages).toHaveLength(1);
    expect(flattenIds(pages)).toEqual([3]);
    expect(pages[0].count).toBe(1);
    expect(pages[0].scope).toBe("2025");
  });

  it("throws when duplicate ranked appids exist even if one is hidden", () => {
    const games = [
      makeGame({ appid: 42, name: "First", personalTier: "S" }),
      makeGame({ appid: 42, name: "Duplicate", personalTier: "A" }),
    ];
    const input: PortraitInput = {
      games,
      year: 2026,
      personalPlaytimeKnown: { 42: true },
    };

    expect(() =>
      buildPortraitPages(input, makeOptions({ hidden: new Set([42]) }))
    ).toThrow(/duplicate/i);
  });

  it("sorts tied scores using positions without mutating frozen inputs", () => {
    const games = Object.freeze([
      Object.freeze(
        makeGame({
          appid: 10,
          name: "Alpha",
          personalTier: "A",
          personalScore: 8,
          playtimeForever: 1000,
        })
      ),
      Object.freeze(
        makeGame({
          appid: 20,
          name: "Beta",
          personalTier: "A",
          personalScore: 8,
          playtimeForever: 2000,
        })
      ),
      Object.freeze(
        makeGame({
          appid: 30,
          name: "Gamma",
          personalTier: "A",
          personalScore: 8,
          playtimeForever: 3000,
        })
      ),
    ]);
    const positions = Object.freeze({ 30: 0, 10: 1, 20: 2 });
    const known = Object.freeze({ 10: true, 20: true, 30: true });
    const input: PortraitInput = Object.freeze({
      games,
      positions,
      year: 0,
      personalPlaytimeKnown: known,
    });
    const options = Object.freeze(makeOptions());

    const pages = buildPortraitPages(input, options);
    expect(pages).toHaveLength(1);
    expect(pages[0].scope).toBe("Global");
    expect(flattenIds(pages)).toEqual([30, 10, 20]);
    expect(games.map((g) => g.appid)).toEqual([10, 20, 30]);
  });

  it("handles a single game in both formats and modes", () => {
    const input: PortraitInput = {
      games: [
        makeGame({
          appid: 99,
          name: "Solo",
          personalTier: "S",
          personalScore: 10,
          playtimeHours: 12.5,
        }),
      ],
      year: 2026,
      personalPlaytimeKnown: { 99: true },
    };

    for (const format of ["story", "post"] as const) {
      for (const mode of ["single", "carousel"] as const) {
        const pages = buildPortraitPages(input, makeOptions({ format, mode }));
        expect(pages).toHaveLength(1);
        expect(pages[0].format).toBe(format);
        expect(pages[0].number).toBe(1);
        expect(pages[0].total).toBe(1);
        expect(pages[0].count).toBe(1);
        expect(pages[0].columns).toBe(format === "story" ? 5 : 6);
        expect(flattenIds(pages)).toEqual([99]);
      }
    }
  });

  it("fits 47-game S/A/B/C/D = 6/13/14/9/5 fixture at 7 columns (Story) and 9 columns (Post) without summary", () => {
    const { games, known, positions } = makeDistribution({ S: 6, A: 13, B: 14, C: 9, D: 5 });
    const input: PortraitInput = { games, positions, year: 2026, personalPlaytimeKnown: known };

    const storyPages = buildPortraitPages(
      input,
      makeOptions({ format: "story", mode: "single", summary: false })
    );
    expect(storyPages).toHaveLength(1);
    expect(storyPages[0].columns).toBe(7);
    expect(storyPages[0].width).toBe(120);
    expect(storyPages[0].count).toBe(47);
    expect(storyPages[0].rows).toHaveLength(8);
    expect(flattenIds(storyPages)).toEqual(games.map((g) => g.appid));

    const postPages = buildPortraitPages(
      input,
      makeOptions({ format: "post", mode: "single", summary: false })
    );
    expect(postPages).toHaveLength(1);
    expect(postPages[0].columns).toBe(9);
    expect(postPages[0].width).toBe(92);
    expect(postPages[0].count).toBe(47);
    expect(postPages[0].rows).toHaveLength(7);
    expect(flattenIds(postPages)).toEqual(games.map((g) => g.appid));
  });

  it("accounts for the 64px summary reserve in layout calculation", () => {
    const { games, known } = makeDistribution({ S: 6, A: 13, B: 14, C: 9, D: 5 });
    const input: PortraitInput = { games, year: 2026, personalPlaytimeKnown: known };

    // At 7 columns in Story: height = 180, row step = 190.
    // With summary reserve (64px): available = 1536, capacity = floor(1546/190) = 8 -> still fits 8 rows.
    const storyWithSummary = buildPortraitPages(
      input,
      makeOptions({ format: "story", mode: "single", summary: true })
    );
    expect(storyWithSummary).toHaveLength(1);
    expect(storyWithSummary[0].columns).toBe(7);

    // Carousel Story without summary: 5 cols, width 172, height 258, rowCap = floor(1610/268) = 6 -> ceil(11/6) = 2 pages
    // Carousel Story with summary: available = 1536, rowCap = floor(1546/268) = 5 -> ceil(11/5) = 3 pages
    const carouselNoSummary = buildPortraitPages(
      input,
      makeOptions({ format: "story", mode: "carousel", summary: false })
    );
    const carouselWithSummary = buildPortraitPages(
      input,
      makeOptions({ format: "story", mode: "carousel", summary: true })
    );
    expect(carouselNoSummary).toHaveLength(2);
    expect(carouselWithSummary).toHaveLength(3);
  });

  it("paginates 47-game fixture in carousel mode preserving order and constant dimensions", () => {
    const { games, known, positions } = makeDistribution({ S: 6, A: 13, B: 14, C: 9, D: 5 });
    const input: PortraitInput = { games, positions, year: 2026, personalPlaytimeKnown: known };

    for (const format of ["story", "post"] as const) {
      const pages = buildPortraitPages(
        input,
        makeOptions({ format, mode: "carousel" })
      );
      const expectedColumns = format === "story" ? 5 : 6;
      const expectedWidth = format === "story" ? 172 : 142;

      expect(pages.length).toBeGreaterThan(1);
      pages.forEach((page, idx) => {
        expect(page.number).toBe(idx + 1);
        expect(page.total).toBe(pages.length);
        expect(page.columns).toBe(expectedColumns);
        expect(page.width).toBe(expectedWidth);
        expect(page.count).toBe(47);
      });
      expect(flattenIds(pages)).toEqual(games.map((g) => g.appid));
    }
  });

  it("handles 47 games in a single tier", () => {
    const { games, known, positions } = makeDistribution({ S: 0, A: 0, B: 47, C: 0, D: 0 });
    const input: PortraitInput = { games, positions, year: 2026, personalPlaytimeKnown: known };

    const single = buildPortraitPages(input, makeOptions({ format: "story", mode: "single" }));
    expect(single).toHaveLength(1);
    expect(single[0].count).toBe(47);
    expect(flattenIds(single)).toEqual(games.map((g) => g.appid));

    const carousel = buildPortraitPages(input, makeOptions({ format: "post", mode: "carousel" }));
    expect(carousel.length).toBeGreaterThan(1);
    expect(flattenIds(carousel)).toEqual(games.map((g) => g.appid));
  });

  it("throws PortraitOverflowError for an oversized Global list in single mode", () => {
    const { games, known, positions } = makeDistribution({ S: 60, A: 70, B: 80, C: 70, D: 60 });
    const input: PortraitInput = { games, positions, year: 0, personalPlaytimeKnown: known };

    expect(() =>
      buildPortraitPages(input, makeOptions({ format: "story", mode: "single" }))
    ).toThrow(PortraitOverflowError);

    expect(() =>
      buildPortraitPages(input, makeOptions({ format: "post", mode: "single" }))
    ).toThrow(PortraitOverflowError);

    const carousel = buildPortraitPages(
      input,
      makeOptions({ format: "story", mode: "carousel" })
    );
    expect(carousel.length).toBeGreaterThan(1);
    expect(carousel[0].scope).toBe("Global");
    expect(flattenIds(carousel)).toEqual(games.map((g) => g.appid));
  });

  it("excludes hidden games from rows, count, totalHours and meanScore", () => {
    const games = [
      makeGame({ appid: 1, name: "Keep 1", personalTier: "S", personalScore: 10, playtimeHours: 10 }),
      makeGame({ appid: 2, name: "Hide Me", personalTier: "S", personalScore: 2, playtimeHours: 500 }),
      makeGame({ appid: 3, name: "Keep 2", personalTier: "A", personalScore: 8, playtimeHours: 20 }),
    ];
    const input: PortraitInput = {
      games,
      year: 2026,
      personalPlaytimeKnown: { 1: true, 2: true, 3: true },
    };

    const pages = buildPortraitPages(
      input,
      makeOptions({ hidden: new Set([2]), summary: true })
    );
    expect(flattenIds(pages)).toEqual([1, 3]);
    expect(pages[0].count).toBe(2);
    expect(pages[0].totalHours).toBe(30);
    expect(pages[0].meanScore).toBe(9);
  });

  it("omits unknown, negative, non-finite hours and out-of-range scores without leaking private fields", () => {
    const games = [
      makeGame({
        appid: 1,
        name: "Known Valid",
        personalTier: "S",
        playtimeHours: 12.5,
        personalScore: 9,
      }),
      makeGame({
        appid: 2,
        name: "Unknown Hours",
        personalTier: "S",
        playtimeHours: 99,
        personalScore: 8,
      }),
      makeGame({
        appid: 3,
        name: "Negative Hours",
        personalTier: "S",
        playtimeHours: -5,
        personalScore: 11,
      }),
      makeGame({
        appid: 4,
        name: "NaN Values",
        personalTier: "S",
        playtimeHours: Number.NaN,
        personalScore: Number.POSITIVE_INFINITY,
      }),
      makeGame({
        appid: 5,
        name: "Zero Score",
        personalTier: "S",
        playtimeHours: 0,
        personalScore: 0,
      }),
    ];
    const input: PortraitInput = {
      games,
      year: 2026,
      personalPlaytimeKnown: { 1: true, 3: true, 4: true, 5: true },
    };

    const pages = buildPortraitPages(input, makeOptions({ summary: true }));
    const projected = pages[0].rows[0].games;
    const byId = new Map(projected.map((g) => [g.appid, g]));

    expect(byId.get(1)).toEqual({ appid: 1, name: "Known Valid", hours: 12.5, score: 9 });
    expect(byId.get(2)).toEqual({ appid: 2, name: "Unknown Hours", score: 8 });
    expect(byId.get(3)).toEqual({ appid: 3, name: "Negative Hours" });
    expect(byId.get(4)).toEqual({ appid: 4, name: "NaN Values" });
    expect(byId.get(5)).toEqual({ appid: 5, name: "Zero Score", hours: 0 });

    // Only known valid hours (12.5 + 0 = 12.5) and valid scores (9, 8 -> mean 8.5)
    expect(pages[0].totalHours).toBe(12.5);
    expect(pages[0].meanScore).toBe(8.5);

    // Ensure no private fields leaked
    for (const game of projected) {
      expect("personalNotes" in game).toBe(false);
      expect("backlogNotes" in game).toBe(false);
      expect("posterUrl" in game).toBe(false);
      expect("headerUrl" in game).toBe(false);
      expect("developers" in game).toBe(false);
    }
  });

  it("omits totalHours and meanScore when no included games have valid metrics and rounds meanScore to 1 decimal", () => {
    const inputNoMetrics: PortraitInput = {
      games: [
        makeGame({ appid: 1, name: "No Metrics", personalTier: "C", personalScore: undefined }),
      ],
      year: 2026,
      personalPlaytimeKnown: {},
    };
    const noMetricsPages = buildPortraitPages(inputNoMetrics, makeOptions({ summary: true }));
    expect(noMetricsPages[0].totalHours).toBeUndefined();
    expect(noMetricsPages[0].meanScore).toBeUndefined();

    const inputRounding: PortraitInput = {
      games: [
        makeGame({ appid: 1, name: "G1", personalTier: "S", personalScore: 10 }),
        makeGame({ appid: 2, name: "G2", personalTier: "A", personalScore: 8 }),
        makeGame({ appid: 3, name: "G3", personalTier: "B", personalScore: 7 }),
      ],
      year: 2026,
      personalPlaytimeKnown: {},
    };
    const roundedPages = buildPortraitPages(inputRounding, makeOptions({ summary: true }));
    expect(roundedPages[0].meanScore).toBe(8.3);
  });

  it("includes one blank row per empty tier only when emptyTiers is enabled", () => {
    const input: PortraitInput = {
      games: [
        makeGame({ appid: 1, name: "Only S", personalTier: "S" }),
        makeGame({ appid: 2, name: "Only C", personalTier: "C" }),
      ],
      year: 2026,
      personalPlaytimeKnown: { 1: true, 2: true },
    };

    const hiddenEmpty = buildPortraitPages(input, makeOptions({ emptyTiers: false }));
    expect(hiddenEmpty[0].rows.map((r) => r.tier)).toEqual(["S", "C"]);

    const shownEmpty = buildPortraitPages(input, makeOptions({ emptyTiers: true }));
    expect(shownEmpty[0].rows.map((r) => r.tier)).toEqual(["S", "A", "B", "C", "D"]);
    expect(shownEmpty[0].rows[1].games).toEqual([]);
    expect(shownEmpty[0].rows[2].games).toEqual([]);
    expect(shownEmpty[0].rows[4].games).toEqual([]);
    expect(shownEmpty[0].count).toBe(2);
  });
});
