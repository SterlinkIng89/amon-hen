import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortraitArt } from "../steamPortraitArtwork";
import type { PortraitOptions, PortraitPage } from "../steamPortraitLayout";
import { drawPortrait, encodePortrait } from "../steamPortraitCanvas";

interface RecordedCall {
  readonly method: string;
  readonly args: readonly unknown[];
  readonly state: {
    fillStyle: string;
    strokeStyle: string;
    font: string;
    textAlign: string;
    textBaseline: string;
    filter: string;
    lineWidth: number;
  };
}

function createRecordingContext() {
  const calls: RecordedCall[] = [];
  const state = {
    fillStyle: "",
    strokeStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    filter: "none",
    lineWidth: 1,
  };
  const stack: Array<typeof state> = [];

  const record = (method: string, args: unknown[]) => {
    calls.push({ method, args, state: { ...state } });
  };

  const ctx = {
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v: string) {
      state.fillStyle = v;
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v: string) {
      state.strokeStyle = v;
    },
    get font() {
      return state.font;
    },
    set font(v: string) {
      state.font = v;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(v: string) {
      state.textAlign = v;
    },
    get textBaseline() {
      return state.textBaseline;
    },
    set textBaseline(v: string) {
      state.textBaseline = v;
    },
    get filter() {
      return state.filter;
    },
    set filter(v: string) {
      state.filter = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(v: number) {
      state.lineWidth = v;
    },
    save: vi.fn(() => {
      stack.push({ ...state });
      record("save", []);
    }),
    restore: vi.fn(() => {
      const prev = stack.pop();
      if (prev) {
        Object.assign(state, prev);
      }
      record("restore", []);
    }),
    beginPath: vi.fn(() => record("beginPath", [])),
    closePath: vi.fn(() => record("closePath", [])),
    moveTo: vi.fn((...args: unknown[]) => record("moveTo", args)),
    lineTo: vi.fn((...args: unknown[]) => record("lineTo", args)),
    arcTo: vi.fn((...args: unknown[]) => record("arcTo", args)),
    roundRect: vi.fn((...args: unknown[]) => record("roundRect", args)),
    rect: vi.fn((...args: unknown[]) => record("rect", args)),
    clip: vi.fn(() => record("clip", [])),
    fill: vi.fn(() => record("fill", [])),
    stroke: vi.fn(() => record("stroke", [])),
    fillRect: vi.fn((...args: unknown[]) => record("fillRect", args)),
    strokeRect: vi.fn((...args: unknown[]) => record("strokeRect", args)),
    drawImage: vi.fn((...args: unknown[]) => record("drawImage", args)),
    fillText: vi.fn((...args: unknown[]) => record("fillText", args)),
    measureText: vi.fn((text: string) => ({
      width: Array.from(text).length * 8,
    })),
  };

  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

function createMockCanvas(ctx: CanvasRenderingContext2D | null, toDataURLImpl?: () => string) {
  return {
    width: 0,
    height: 0,
    getContext: vi.fn((type: string) => (type === "2d" ? ctx : null)),
    toDataURL: vi.fn(toDataURLImpl ?? (() => "data:image/png;base64,iVBORw0KGgo=")),
  } as unknown as HTMLCanvasElement;
}

function makeFakeImage(naturalWidth: number, naturalHeight: number): HTMLImageElement {
  return { naturalWidth, naturalHeight } as unknown as HTMLImageElement;
}

function makeOptions(overrides: Partial<PortraitOptions> = {}): PortraitOptions {
  return {
    format: "story",
    mode: "carousel",
    style: "classic",
    hidden: new Set(),
    hours: false,
    scores: false,
    summary: false,
    emptyTiers: false,
    ...overrides,
  };
}

function makePage(overrides: Partial<PortraitPage> = {}): PortraitPage {
  return {
    columns: 5,
    width: 172,
    options: makeOptions(),
    scope: "2026",
    format: "story",
    total: 1,
    number: 1,
    count: 2,
    rows: [
      {
        tier: "S",
        games: [
          { appid: 1, name: "Hades", hours: 42.5, score: 10 },
          { appid: 2, name: "Celeste", hours: 15, score: 9 },
        ],
      },
    ],
    ...overrides,
  };
}

describe("drawPortrait", () => {
  const originalDpr = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");

  afterEach(() => {
    if (originalDpr) {
      Object.defineProperty(window, "devicePixelRatio", originalDpr);
    }
  });

  it("sets Story (1080x1920) and Post (1080x1350) dimensions independent of devicePixelRatio", () => {
    Object.defineProperty(window, "devicePixelRatio", { value: 3, configurable: true });
    const art: PortraitArt = new Map();

    const storyRec = createRecordingContext();
    const storyCanvas = createMockCanvas(storyRec.ctx);
    drawPortrait(storyCanvas, makePage({ format: "story", options: makeOptions({ format: "story" }) }), art);
    expect(storyCanvas.width).toBe(1080);
    expect(storyCanvas.height).toBe(1920);

    const postRec = createRecordingContext();
    const postCanvas = createMockCanvas(postRec.ctx);
    drawPortrait(postCanvas, makePage({ format: "post", options: makeOptions({ format: "post" }) }), art);
    expect(postCanvas.width).toBe(1080);
    expect(postCanvas.height).toBe(1350);
  });

  it("throws when 2d context is unavailable", () => {
    const canvas = createMockCanvas(null);
    expect(() => drawPortrait(canvas, makePage(), new Map())).toThrow(/context/i);
  });

  it("draws default classic headerless image with only tier letters and covers", () => {
    const { ctx, calls } = createRecordingContext();
    const canvas = createMockCanvas(ctx);
    const art: PortraitArt = new Map([
      [1, makeFakeImage(600, 900)],
      [2, makeFakeImage(600, 900)],
    ]);

    drawPortrait(canvas, makePage(), art);

    // Classic background fill
    expect(calls[0].method).toBe("fillRect");
    expect(calls[0].state.fillStyle.toLowerCase()).toBe("#09090b");
    expect(calls[0].args).toEqual([0, 0, 1080, 1920]);

    // No header, year, branding, hours, scores, or summary text
    const texts = calls
      .filter((c) => c.method === "fillText")
      .map((c) => String(c.args[0]));
    expect(texts).toEqual(["S"]);

    // Row container at x=48, width=984, height=258 (1.5 * 172)
    const rowBg = calls.find(
      (c) =>
        (c.method === "roundRect" || c.method === "fillRect") &&
        c.args[0] === 48 &&
        c.args[2] === 984 &&
        c.args[3] === 258
    );
    expect(rowBg).toBeDefined();

    // First cover at x=144, second at x=144 + 172 + 6 = 322
    const coverDraws = calls.filter(
      (c) => c.method === "drawImage" && c.args.length === 9
    );
    expect(coverDraws.length).toBe(2);
    expect(coverDraws[0].args[5]).toBe(144);
    expect(coverDraws[0].args[7]).toBe(172);
    expect(coverDraws[0].args[8]).toBe(258);
    expect(coverDraws[1].args[5]).toBe(322);
  });

  it("groups adjacent rows of the same tier under one 84px letter panel and repeats across pages", () => {
    const page1 = makePage({
      rows: [
        { tier: "A", games: [{ appid: 1, name: "G1" }] },
        { tier: "A", games: [{ appid: 2, name: "G2" }] },
        { tier: "B", games: [{ appid: 3, name: "G3" }] },
      ],
    });
    const page2 = makePage({
      number: 2,
      total: 2,
      rows: [{ tier: "B", games: [{ appid: 4, name: "G4" }] }],
    });

    const rec1 = createRecordingContext();
    drawPortrait(createMockCanvas(rec1.ctx), page1, new Map());
    const texts1 = rec1.calls.filter((c) => c.method === "fillText").map((c) => c.args[0]);
    expect(texts1.filter((t) => t === "A").length).toBe(1);
    expect(texts1.filter((t) => t === "B").length).toBe(1);

    // Combined A panel spans 2 rows + 10px gap = 2 * 258 + 10 = 526
    const panelA = rec1.calls.find(
      (c) =>
        (c.method === "roundRect" || c.method === "fillRect") &&
        c.args[0] === 48 &&
        c.args[2] === 84 &&
        c.args[3] === 526
    );
    expect(panelA).toBeDefined();

    // Letter panel on page 2 repeats B
    const rec2 = createRecordingContext();
    drawPortrait(createMockCanvas(rec2.ctx), page2, new Map());
    const texts2 = rec2.calls.filter((c) => c.method === "fillText").map((c) => c.args[0]);
    expect(texts2.filter((t) => t === "B").length).toBe(1);
  });

  it("applies center crop for landscape and tall portrait images inside save/clip/restore", () => {
    const { ctx, calls } = createRecordingContext();
    const art: PortraitArt = new Map([
      [1, makeFakeImage(1600, 900)], // landscape -> crop width
      [2, makeFakeImage(600, 1200)], // tall -> crop height
    ]);

    drawPortrait(createMockCanvas(ctx), makePage(), art);

    const drawCalls = calls.filter((c) => c.method === "drawImage" && c.args.length === 9);
    expect(drawCalls.length).toBe(2);

    // Landscape 1600x900 into 2:3 -> sw = 900 * (2/3) = 600, sx = (1600 - 600) / 2 = 500
    expect(drawCalls[0].args[1]).toBeCloseTo(500, 1);
    expect(drawCalls[0].args[2]).toBe(0);
    expect(drawCalls[0].args[3]).toBeCloseTo(600, 1);
    expect(drawCalls[0].args[4]).toBe(900);

    // Tall 600x1200 into 2:3 -> sh = 600 / (2/3) = 900, sy = (1200 - 900) / 2 = 150
    expect(drawCalls[1].args[1]).toBe(0);
    expect(drawCalls[1].args[2]).toBeCloseTo(150, 1);
    expect(drawCalls[1].args[3]).toBe(600);
    expect(drawCalls[1].args[4]).toBeCloseTo(900, 1);

    const clipCalls = calls.filter((c) => c.method === "clip");
    expect(clipCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("renders fallback initials and two-line truncated title preserving Unicode when artwork is null", () => {
    const { ctx, calls } = createRecordingContext();
    const page = makePage({
      count: 1,
      rows: [
        {
          tier: "C",
          games: [{ appid: 99, name: "SuperLong🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮🎮 Title" }],
        },
      ],
    });

    drawPortrait(createMockCanvas(ctx), page, new Map([[99, null]]));

    const hasFallbackBg = calls.some(
      (c) => c.state.fillStyle.toLowerCase() === "#27272a" && c.method === "fillRect"
    );
    expect(hasFallbackBg).toBe(true);

    const texts = calls
      .filter((c) => c.method === "fillText")
      .map((c) => String(c.args[0]));
    // No broken lone surrogate characters
    for (const t of texts) {
      expect(t).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
    // Tier letter + initials + at most 2 title lines
    expect(texts.length).toBeLessThanOrEqual(4);
    expect(texts.length).toBeGreaterThanOrEqual(3);
  });

  it("renders blurred background with first visible poster, blur(48px) and 75% scrim, falling back to classic", () => {
    const page = makePage({
      options: makeOptions({ style: "blurred" }),
    });

    const withArt = createRecordingContext();
    const poster = makeFakeImage(600, 900);
    drawPortrait(
      createMockCanvas(withArt.ctx),
      page,
      new Map([
        [1, null],
        [2, poster],
      ])
    );

    const blurredDraw = withArt.calls.find(
      (c) => c.method === "drawImage" && c.args[0] === poster && c.state.filter === "blur(48px)"
    );
    expect(blurredDraw).toBeDefined();

    const scrim = withArt.calls.find(
      (c) => c.method === "fillRect" && c.state.fillStyle.replace(/\s+/g, "") === "rgba(0,0,0,0.75)"
    );
    expect(scrim).toBeDefined();

    // Classic fallback when no poster is available
    const withoutArt = createRecordingContext();
    drawPortrait(createMockCanvas(withoutArt.ctx), page, new Map());
    expect(withoutArt.calls[0].state.fillStyle.toLowerCase()).toBe("#09090b");
    expect(withoutArt.calls.some((c) => c.state.filter.includes("blur"))).toBe(false);
  });

  it("renders editorial background with #111113 and orange horizontal rules above and below stack", () => {
    const { ctx, calls } = createRecordingContext();
    drawPortrait(
      createMockCanvas(ctx),
      makePage({ options: makeOptions({ style: "editorial" }) }),
      new Map()
    );

    expect(calls[0].state.fillStyle.toLowerCase()).toBe("#111113");
    const orangeRules = calls.filter(
      (c) =>
        c.method === "fillRect" &&
        c.state.fillStyle.toLowerCase() === "#f97316" &&
        c.args[2] === 984 &&
        Number(c.args[3]) <= 4
    );
    expect(orangeRules.length).toBe(2);
    expect(Number(orangeRules[0].args[1])).toBeLessThan(Number(orangeRules[1].args[1]));
  });

  it("renders independent hours, scores, and summary overlays and omits unknowns", () => {
    const page = makePage({
      options: makeOptions({ hours: true, scores: true, summary: true }),
      totalHours: 57.5,
      meanScore: 9.5,
      rows: [
        {
          tier: "S",
          games: [
            { appid: 1, name: "Hades", hours: 42.5, score: 10 },
            { appid: 2, name: "Unknowns" },
          ],
        },
      ],
      count: 2,
    });

    const { ctx, calls } = createRecordingContext();
    drawPortrait(createMockCanvas(ctx), page, new Map([[1, makeFakeImage(600, 900)], [2, makeFakeImage(600, 900)]]));

    const texts = calls
      .filter((c) => c.method === "fillText")
      .map((c) => String(c.args[0]));

    expect(texts).toContain("42.5h");
    expect(texts).toContain("10/10");
    // Summary includes count, lifetime hours, and mean score
    const summaryText = texts.find((t) => t.toLowerCase().includes("lifetime"));
    expect(summaryText).toBeDefined();
    expect(summaryText).toContain("2");
    expect(summaryText).toContain("57.5h");
    expect(summaryText).toContain("9.5/10");

    // Unknown game gets zero overlay strips (only Hades has 2)
    expect(texts.filter((t) => t.endsWith("h") && !t.includes("lifetime"))).toEqual(["42.5h"]);
    expect(texts.filter((t) => t.endsWith("/10"))).toEqual(["10/10"]);
  });

  it("omits unavailable metrics from summary", () => {
    const page = makePage({
      options: makeOptions({ summary: true }),
      count: 1,
      rows: [{ tier: "S", games: [{ appid: 1, name: "Solo" }] }],
    });
    const { ctx, calls } = createRecordingContext();
    drawPortrait(createMockCanvas(ctx), page, new Map());

    const texts = calls.filter((c) => c.method === "fillText").map((c) => String(c.args[0]));
    const summary = texts.find((t) => t.includes("1 game"));
    expect(summary).toBeDefined();
    expect(summary?.toLowerCase()).not.toContain("lifetime");
    expect(summary).not.toContain("/10");
  });
});

describe("encodePortrait", () => {
  it("strips data:image/png;base64, prefix and returns raw base64", () => {
    const canvas = createMockCanvas(createRecordingContext().ctx, () => "data:image/png;base64,QUJDRA==");
    expect(encodePortrait(canvas)).toBe("QUJDRA==");
  });

  it("throws on invalid prefix or empty payload", () => {
    const badPrefix = createMockCanvas(createRecordingContext().ctx, () => "data:image/jpeg;base64,QUJD");
    expect(() => encodePortrait(badPrefix)).toThrow();

    const empty = createMockCanvas(createRecordingContext().ctx, () => "data:image/png;base64,");
    expect(() => encodePortrait(empty)).toThrow();
  });

  it("throws on SecurityError from toDataURL", () => {
    const tainted = createMockCanvas(createRecordingContext().ctx, () => {
      throw new DOMException("Tainted canvas", "SecurityError");
    });
    expect(() => encodePortrait(tainted)).toThrow(/security|tainted/i);
  });
});
