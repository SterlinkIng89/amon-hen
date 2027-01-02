import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { SteamGameInsight } from "../../../utils/steamInsightsUtils";
import type { PortraitArt } from "../steamPortraitArtwork";
import type { PortraitInput, PortraitPage } from "../steamPortraitLayout";

const {
  mockLoadPortraitArt,
  mockDrawPortrait,
  mockEncodePortrait,
  mockSaveSteamPortrait,
} = vi.hoisted(() => ({
  mockLoadPortraitArt: vi.fn<
    (page: PortraitPage, signal: AbortSignal) => Promise<PortraitArt>
  >(),
  mockDrawPortrait: vi.fn(),
  mockEncodePortrait: vi.fn(),
  mockSaveSteamPortrait: vi.fn(),
}));

vi.mock("../steamPortraitArtwork", () => ({
  loadPortraitArt: mockLoadPortraitArt,
}));

vi.mock("../steamPortraitCanvas", () => ({
  drawPortrait: mockDrawPortrait,
  encodePortrait: mockEncodePortrait,
}));

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  SaveSteamPortrait: mockSaveSteamPortrait,
}));

import { useSteamPortrait } from "../useSteamPortrait";

function makeGame(
  appid: number,
  name: string,
  tier: "S" | "A" | "B" | "C" | "D",
  hours = 10,
  score = 8
): SteamGameInsight {
  return {
    appid,
    name,
    playtimeHours: hours,
    playtimeForever: Math.round(hours * 60),
    playtime2Weeks: 0,
    headerUrl: "",
    posterUrl: "",
    achievementsPct: 0,
    developers: "",
    publishers: "",
    genres: "",
    isUtility: false,
    ytVideosCount: 0,
    ytRecordedHours: 0,
    personalTier: tier,
    personalScore: score,
    personalNotes: "",
  };
}

function make47Games(): SteamGameInsight[] {
  const counts: Array<["S" | "A" | "B" | "C" | "D", number]> = [
    ["S", 6],
    ["A", 13],
    ["B", 14],
    ["C", 9],
    ["D", 5],
  ];
  const games: SteamGameInsight[] = [];
  let id = 1000;
  for (const [tier, count] of counts) {
    for (let i = 0; i < count; i += 1) {
      games.push(makeGame(id, `Game ${tier}-${i + 1}`, tier, 10 + i, 8));
      id += 1;
    }
  }
  return games;
}

function makeInput(games: SteamGameInsight[], year = 2026): PortraitInput {
  const known: Record<number, boolean> = {};
  for (const g of games) {
    known[g.appid] = true;
  }
  return {
    games,
    positions: {},
    year,
    personalPlaytimeKnown: known,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeCanvas(
  blobImpl?: (cb: BlobCallback, type?: string) => void
): HTMLCanvasElement {
  const clearRect = vi.fn();
  const ctx = { clearRect };
  return {
    width: 1080,
    height: 1920,
    getContext: vi.fn(() => ctx),
    toBlob: vi.fn(
      blobImpl ??
        ((cb: BlobCallback) => {
          cb(new Blob(["png-bytes"], { type: "image/png" }));
        })
    ),
  } as unknown as HTMLCanvasElement;
}

function attachCanvas(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  canvas: HTMLCanvasElement
): void {
  Object.defineProperty(canvasRef, "current", {
    value: canvas,
    writable: true,
    configurable: true,
  });
}

describe("useSteamPortrait", () => {
  const originalClipboard = navigator.clipboard;
  const originalClipboardItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;

  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadPortraitArt.mockResolvedValue(new Map());
    mockDrawPortrait.mockImplementation(() => undefined);
    mockEncodePortrait.mockReturnValue("ZmFrZS1wbmc=");
    mockSaveSteamPortrait.mockResolvedValue("C:\\Exports\\steam-2026-story-01.png");
  });

  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
    });
    Object.defineProperty(globalThis, "ClipboardItem", {
      value: originalClipboardItem,
      configurable: true,
    });
  });

  it("initializes with product defaults and snapshots input on mount", async () => {
    const games = [makeGame(1, "Hades", "S")];
    const input = makeInput(games, 2026);
    const { result, rerender } = renderHook(
      (props: { input: PortraitInput }) => useSteamPortrait(props.input),
      { initialProps: { input } }
    );
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    expect(result.current.format).toBe("story");
    expect(result.current.options.mode).toBe("single");
    expect(result.current.options.style).toBe("classic");
    expect(result.current.options.hours).toBe(false);
    expect(result.current.options.scores).toBe(false);
    expect(result.current.options.summary).toBe(false);
    expect(result.current.options.emptyTiers).toBe(false);
    expect(result.current.options.hidden.size).toBe(0);

    games.push(makeGame(2, "Extra", "D"));
    rerender({ input: makeInput([makeGame(99, "Other", "A")], 2025) });

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });
    expect(result.current.page?.count).toBe(1);
    expect(result.current.page?.scope).toBe("2026");
  });

  it("reports empty when no ranked games exist or all are hidden", async () => {
    const { result } = renderHook(() => useSteamPortrait(makeInput([makeGame(1, "Hades", "S")])));
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });

    act(() => {
      result.current.update({ hidden: new Set([1]) });
    });

    expect(result.current.state.status).toBe("empty");
    expect(result.current.page).toBeUndefined();
  });

  it("maps PortraitOverflowError to overflow state", async () => {
    const oversized = Array.from({ length: 400 }, (_, i) =>
      makeGame(i + 1, `Game ${i + 1}`, "A")
    );
    const { result } = renderHook(() => useSteamPortrait(makeInput(oversized)));
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    expect(result.current.state.status).toBe("overflow");
    expect(result.current.page).toBeUndefined();

    act(() => {
      result.current.update({ mode: "carousel" });
    });

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });
    expect(result.current.page?.number).toBe(1);
    expect((result.current.page?.total ?? 0) > 1).toBe(true);
  });

  it("aborts stale artwork requests and ignores late resolutions after format switch", async () => {
    const first = deferred<PortraitArt>();
    const second = deferred<PortraitArt>();
    const signals: AbortSignal[] = [];

    mockLoadPortraitArt.mockImplementation((_page, signal) => {
      signals.push(signal);
      return signals.length === 1 ? first.promise : second.promise;
    });

    const { result } = renderHook(() => useSteamPortrait(makeInput([makeGame(1, "Hades", "S")])));
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    expect(result.current.state.status).toBe("loading");
    expect(signals).toHaveLength(1);

    act(() => {
      result.current.update({ format: "post" });
    });

    expect(signals[0].aborted).toBe(true);
    expect(signals).toHaveLength(2);

    await act(async () => {
      first.resolve(new Map([[1, null]]));
      await Promise.resolve();
    });
    expect(result.current.state.status).toBe("loading");
    expect(mockDrawPortrait).not.toHaveBeenCalled();

    await act(async () => {
      second.resolve(new Map([[1, {} as HTMLImageElement]]));
    });

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });
    expect(result.current.format).toBe("post");
    expect(result.current.page?.format).toBe("post");
    expect(mockDrawPortrait).toHaveBeenCalledTimes(1);
    expect(mockDrawPortrait.mock.calls[0][1].format).toBe("post");
  });

  it("counts missing covers and retries cleanly", async () => {
    mockLoadPortraitArt
      .mockResolvedValueOnce(new Map([[1, null]]))
      .mockResolvedValueOnce(new Map([[1, {} as HTMLImageElement]]));

    const { result } = renderHook(() => useSteamPortrait(makeInput([makeGame(1, "Hades", "S")])));
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });
    if (result.current.state.status === "ready") {
      expect(result.current.state.missing).toBe(1);
    }

    act(() => {
      result.current.retry();
    });

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
      if (result.current.state.status === "ready") {
        expect(result.current.state.missing).toBe(0);
      }
    });
  });

  it("handles draw errors and recovers on retry", async () => {
    mockDrawPortrait
      .mockImplementationOnce(() => {
        throw new Error("canvas failed");
      })
      .mockImplementationOnce(() => undefined);

    const { result } = renderHook(() => useSteamPortrait(makeInput([makeGame(1, "Hades", "S")])));
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    await waitFor(() => {
      expect(result.current.state.status).toBe("error");
    });
    if (result.current.state.status === "error") {
      expect(result.current.state.message).toContain("canvas failed");
    }

    act(() => {
      result.current.retry();
    });

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });
  });

  it("clamps carousel page navigation and resets to page 1 on option changes", async () => {
    const games = make47Games();
    const { result } = renderHook(() => useSteamPortrait(makeInput(games)));
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });

    act(() => {
      result.current.update({ mode: "carousel" });
    });

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });
    const total = result.current.page?.total ?? 1;
    expect(total).toBeGreaterThan(1);

    act(() => {
      result.current.goTo(999);
    });
    expect(result.current.page?.number).toBe(total);

    act(() => {
      result.current.goTo(-5);
    });
    expect(result.current.page?.number).toBe(1);

    act(() => {
      result.current.goTo(2);
    });
    expect(result.current.page?.number).toBe(2);

    act(() => {
      result.current.update({ hours: true });
    });
    expect(result.current.page?.number).toBe(1);
  });

  it("saves the displayed page, handles cancel/error, and locks duplicate clicks", async () => {
    const pendingSave = deferred<string>();
    mockSaveSteamPortrait.mockReturnValueOnce(pendingSave.promise);

    const { result } = renderHook(() => useSteamPortrait(makeInput([makeGame(1, "Hades", "S")], 2026)));
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = result.current.save();
      p2 = result.current.save();
    });

    expect(result.current.state.status).toBe("saving");
    expect(mockSaveSteamPortrait).toHaveBeenCalledTimes(1);
    expect(mockSaveSteamPortrait).toHaveBeenCalledWith("ZmFrZS1wbmc=", 2026, 1920, 1);

    await act(async () => {
      pendingSave.resolve("C:\\Exports\\steam-2026-story-01.png");
      await Promise.all([p1, p2]);
    });
    expect(result.current.state.status).toBe("saved");
    if (result.current.state.status === "saved") {
      expect(result.current.state.message).toContain("steam-2026-story-01.png");
    }

    // Cancel returns ready
    mockSaveSteamPortrait.mockResolvedValueOnce("");
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.state.status).toBe("ready");

    // Failure returns ready with actionable message
    mockSaveSteamPortrait.mockRejectedValueOnce(new Error("permission denied"));
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.state.status).toBe("ready");
    if (result.current.state.status === "ready") {
      expect(result.current.state.message).toContain("permission denied");
    }
  });

  it("copies PNG via ClipboardItem, handles denial/null blob, and shares lock with save", async () => {
    const writeDeferred = deferred<void>();
    const writeMock = vi.fn().mockReturnValue(writeDeferred.promise);
    const itemsReceived: Array<Record<string, unknown>> = [];

    class FakeClipboardItem {
      readonly data: Record<string, unknown>;
      constructor(data: Record<string, unknown>) {
        this.data = data;
        itemsReceived.push(data);
      }
    }

    Object.defineProperty(navigator, "clipboard", {
      value: { write: writeMock },
      configurable: true,
    });
    Object.defineProperty(globalThis, "ClipboardItem", {
      value: FakeClipboardItem,
      configurable: true,
    });

    const { result } = renderHook(() => useSteamPortrait(makeInput([makeGame(1, "Hades", "S")])));
    attachCanvas(result.current.canvasRef, createFakeCanvas());

    await waitFor(() => {
      expect(result.current.state.status).toBe("ready");
    });

    let copyPromise!: Promise<void>;
    let savePromise!: Promise<void>;
    act(() => {
      copyPromise = result.current.copy();
      savePromise = result.current.save();
    });

    expect(result.current.state.status).toBe("copying");
    expect(writeMock).toHaveBeenCalledTimes(1);
    expect(mockSaveSteamPortrait).not.toHaveBeenCalled();
    expect(itemsReceived[0]["image/png"]).toBeInstanceOf(Promise);

    await act(async () => {
      writeDeferred.resolve();
      await Promise.all([copyPromise, savePromise]);
    });
    expect(result.current.state.status).toBe("copied");

    // Permission denial returns ready with Save PNG fallback message
    writeMock.mockRejectedValueOnce(new Error("NotAllowedError"));
    await act(async () => {
      await result.current.copy();
    });
    expect(result.current.state.status).toBe("ready");
    if (result.current.state.status === "ready") {
      expect(result.current.state.message).toMatch(/save png/i);
    }

    // Null blob handling
    attachCanvas(
      result.current.canvasRef,
      createFakeCanvas((cb) => cb(null))
    );
    writeMock.mockImplementationOnce(async (items: FakeClipboardItem[]) => {
      await (items[0].data["image/png"] as Promise<Blob>);
    });
    await act(async () => {
      await result.current.copy();
    });
    expect(result.current.state.status).toBe("ready");
    if (result.current.state.status === "ready") {
      expect(result.current.state.message).toMatch(/save png/i);
    }
  });

  it("cleans up on unmount without state errors", async () => {
    const pending = deferred<PortraitArt>();
    let capturedSignal: AbortSignal | undefined;
    mockLoadPortraitArt.mockImplementationOnce((_page, signal) => {
      capturedSignal = signal;
      return pending.promise;
    });

    const { unmount } = renderHook(() => useSteamPortrait(makeInput([makeGame(1, "Hades", "S")])));
    unmount();

    expect(capturedSignal?.aborted).toBe(true);
    pending.resolve(new Map());
    await Promise.resolve();
  });
});
