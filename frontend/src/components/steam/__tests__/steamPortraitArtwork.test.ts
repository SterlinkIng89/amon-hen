import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PortraitPage } from "../steamPortraitLayout";

const mockGetTagGameArtwork = vi.fn();
const mockGetSteamGameAssets = vi.fn();

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetTagGameArtwork: (...args: unknown[]) => mockGetTagGameArtwork(...args),
  GetSteamGameAssets: (...args: unknown[]) => mockGetSteamGameAssets(...args),
}));

import { loadPortraitArt } from "../steamPortraitArtwork";

function makePage(games: Array<{ appid: number; name: string }>): PortraitPage {
  return {
    columns: 5,
    width: 172,
    options: {
      format: "story",
      mode: "carousel",
      style: "classic",
      hidden: new Set(),
      hours: false,
      scores: false,
      summary: false,
      emptyTiers: false,
    },
    scope: "2026",
    format: "story",
    total: 1,
    number: 1,
    count: games.length,
    rows: [{ tier: "S", games }],
  };
}

class FakeImage {
  static instances: FakeImage[] = [];
  static handler: (img: FakeImage, src: string) => void = (img) => {
    queueMicrotask(() => img.triggerLoad());
  };

  crossOrigin: string | null = null;
  naturalWidth = 600;
  naturalHeight = 900;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = "";
  srcSetOrder: Array<{ crossOrigin: string | null; src: string }> = [];

  constructor() {
    FakeImage.instances.push(this);
  }

  get src(): string {
    return this._src;
  }

  set src(value: string) {
    this._src = value;
    if (value !== "") {
      this.srcSetOrder.push({ crossOrigin: this.crossOrigin, src: value });
      FakeImage.handler(this, value);
    }
  }

  triggerLoad(): void {
    this.onload?.();
  }

  triggerError(): void {
    this.onerror?.();
  }
}

describe("loadPortraitArt", () => {
  const originalImage = globalThis.Image;
  const originalCreateElement = document.createElement.bind(document);
  let drawImageMock: ReturnType<typeof vi.fn>;
  let getImageDataMock: ReturnType<typeof vi.fn>;
  let createdCanvases: HTMLCanvasElement[];

  beforeEach(() => {
    vi.clearAllMocks();
    FakeImage.instances = [];
    FakeImage.handler = (img) => {
      queueMicrotask(() => img.triggerLoad());
    };
    createdCanvases = [];
    drawImageMock = vi.fn();
    getImageDataMock = vi.fn(() => ({ data: new Uint8ClampedArray(4) }));

    globalThis.Image = FakeImage as unknown as typeof Image;

    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag.toLowerCase() === "canvas") {
        const canvas = {
          width: 0,
          height: 0,
          getContext: vi.fn(() => ({
            drawImage: drawImageMock,
            getImageData: getImageDataMock,
          })),
        } as unknown as HTMLCanvasElement;
        createdCanvases.push(canvas);
        return canvas;
      }
      return originalCreateElement(tag);
    }) as typeof document.createElement);
  });

  afterEach(() => {
    globalThis.Image = originalImage;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("tries candidates in order: custom poster, Steam poster, header, custom hero, Steam hero", async () => {
    mockGetTagGameArtwork.mockResolvedValue({
      poster_url: "  https://custom.example/poster.jpg  ",
      hero_url: "https://custom.example/hero.jpg",
    });
    mockGetSteamGameAssets.mockResolvedValue({
      posterUrl: "https://steam.example/poster.jpg",
      headerUrl: "https://steam.example/header.jpg",
      heroUrl: "https://steam.example/hero.jpg",
    });

    const attempted: string[] = [];
    FakeImage.handler = (img, src) => {
      attempted.push(src);
      queueMicrotask(() => {
        if (src === "https://steam.example/hero.jpg") {
          img.triggerLoad();
        } else {
          img.triggerError();
        }
      });
    };

    const controller = new AbortController();
    const art = await loadPortraitArt(makePage([{ appid: 10, name: "Hades" }]), controller.signal);

    expect(attempted).toEqual([
      "https://custom.example/poster.jpg",
      "https://steam.example/poster.jpg",
      "https://steam.example/header.jpg",
      "https://custom.example/hero.jpg",
      "https://steam.example/hero.jpg",
    ]);
    expect(art.get(10)).not.toBeNull();
    // crossOrigin must be set to anonymous before src
    for (const img of FakeImage.instances) {
      for (const entry of img.srcSetOrder) {
        expect(entry.crossOrigin).toBe("anonymous");
      }
    }
  });

  it("deduplicates trimmed URLs and accepts same-origin /cache/ paths while rejecting unsafe URLs", async () => {
    mockGetTagGameArtwork.mockResolvedValue({
      poster_url: "http://insecure.example/poster.jpg",
      hero_url: "data:image/png;base64,abc",
    });
    mockGetSteamGameAssets.mockResolvedValue({
      posterUrl: "  /cache/posters/10.jpg  ",
      headerUrl: "/cache/posters/10.jpg",
      heroUrl: "//evil.example/hero.jpg",
    });

    const attempted: string[] = [];
    FakeImage.handler = (img, src) => {
      attempted.push(src);
      queueMicrotask(() => img.triggerLoad());
    };

    const art = await loadPortraitArt(
      makePage([{ appid: 10, name: "Portal" }]),
      new AbortController().signal
    );

    expect(attempted).toEqual(["/cache/posters/10.jpg"]);
    expect(art.get(10)).not.toBeNull();
  });

  it("uses disposable 1px canvas for readback validation and skips tainted images", async () => {
    mockGetTagGameArtwork.mockResolvedValue({
      poster_url: "https://tainted.example/poster.jpg",
    });
    mockGetSteamGameAssets.mockResolvedValue({
      posterUrl: "https://clean.example/poster.jpg",
    });

    getImageDataMock
      .mockImplementationOnce(() => {
        throw new DOMException("Tainted canvas", "SecurityError");
      })
      .mockImplementationOnce(() => ({ data: new Uint8ClampedArray(4) }));

    const attempted: string[] = [];
    FakeImage.handler = (img, src) => {
      attempted.push(src);
      queueMicrotask(() => img.triggerLoad());
    };

    const art = await loadPortraitArt(
      makePage([{ appid: 20, name: "Celeste" }]),
      new AbortController().signal
    );

    expect(attempted).toEqual([
      "https://tainted.example/poster.jpg",
      "https://clean.example/poster.jpg",
    ]);
    expect(createdCanvases.length).toBe(2);
    expect(createdCanvases[0]).not.toBe(createdCanvases[1]);
    expect(createdCanvases[0].width).toBe(1);
    expect(createdCanvases[0].height).toBe(1);
    expect(art.get(20)).not.toBeNull();
  });

  it("records null when all candidates fail", async () => {
    mockGetTagGameArtwork.mockResolvedValue({});
    mockGetSteamGameAssets.mockResolvedValue({
      posterUrl: "https://steam.example/poster.jpg",
      headerUrl: "https://steam.example/header.jpg",
      heroUrl: "https://steam.example/hero.jpg",
    });

    FakeImage.handler = (img) => {
      queueMicrotask(() => img.triggerError());
    };

    const art = await loadPortraitArt(
      makePage([{ appid: 30, name: "Hollow Knight" }]),
      new AbortController().signal
    );

    expect(art.get(30)).toBeNull();
  });

  it("handles missing or failing bridge responses using Steam default URLs", async () => {
    mockGetTagGameArtwork.mockRejectedValue(new Error("bridge down"));
    mockGetSteamGameAssets.mockResolvedValue(null);

    const attempted: string[] = [];
    FakeImage.handler = (img, src) => {
      attempted.push(src);
      queueMicrotask(() => img.triggerLoad());
    };

    const art = await loadPortraitArt(
      makePage([{ appid: 40, name: "Balatro" }]),
      new AbortController().signal
    );

    expect(attempted).toEqual([
      "https://cdn.akamai.steamstatic.com/steam/apps/40/library_600x900_2x.jpg",
    ]);
    expect(art.get(40)).not.toBeNull();
  });

  it("times out stalled bridge calls at 5s and stalled images at 5s", async () => {
    vi.useFakeTimers();
    mockGetTagGameArtwork.mockReturnValue(new Promise(() => {}));
    mockGetSteamGameAssets.mockReturnValue(new Promise(() => {}));

    FakeImage.handler = () => {
      // Never resolves
    };

    const promise = loadPortraitArt(
      makePage([{ appid: 50, name: "Stalled" }]),
      new AbortController().signal
    );

    // 5s bridge deadline + 3 fallback Steam images x 5s each = 20s
    await vi.advanceTimersByTimeAsync(25_000);
    const art = await promise;
    expect(art.get(50)).toBeNull();
  });

  it("aborts pending work immediately and ignores late bridge replies", async () => {
    let resolveArtwork!: (value: { poster_url?: string }) => void;
    mockGetTagGameArtwork.mockReturnValue(
      new Promise((resolve) => {
        resolveArtwork = resolve;
      })
    );
    mockGetSteamGameAssets.mockReturnValue(new Promise(() => {}));

    const controller = new AbortController();
    const promise = loadPortraitArt(
      makePage([{ appid: 60, name: "Aborted" }]),
      controller.signal
    );

    controller.abort();
    const art = await promise;
    expect(art.size).toBe(0);

    resolveArtwork({ poster_url: "https://late.example/poster.jpg" });
    await Promise.resolve();
    expect(FakeImage.instances.length).toBe(0);
  });

  it("limits concurrency to at most 4 workers", async () => {
    mockGetTagGameArtwork.mockResolvedValue({});
    mockGetSteamGameAssets.mockResolvedValue({
      posterUrl: "https://steam.example/poster.jpg",
    });

    let active = 0;
    let maxActive = 0;
    const pending: FakeImage[] = [];

    FakeImage.handler = (img) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      pending.push(img);
      const flush = () => {
        const index = pending.indexOf(img);
        if (index === -1) {
          return;
        }
        pending.splice(index, 1);
        active -= 1;
        img.triggerLoad();
      };
      if (pending.length === 4) {
        queueMicrotask(() => {
          while (pending.length > 0) {
            const next = pending.shift()!;
            active -= 1;
            next.triggerLoad();
          }
        });
      } else {
        setTimeout(flush, 0);
      }
    };

    const games = Array.from({ length: 8 }, (_, idx) => ({
      appid: 100 + idx,
      name: `Game ${idx}`,
    }));

    const art = await loadPortraitArt(makePage(games), new AbortController().signal);
    expect(art.size).toBe(8);
    expect(maxActive).toBeLessThanOrEqual(4);
  });
});
