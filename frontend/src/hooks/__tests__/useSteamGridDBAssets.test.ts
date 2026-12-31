import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useSteamGridDBAssets } from "../useSteamGridDBAssets";
import * as appBackend from "../../../wailsjs/go/backend/App";
import { backend } from "../../../wailsjs/go/models";
import type { SgdbAsset } from "../../types";

let eventHandlers: Record<string, () => void> = {};

vi.mock("../../../wailsjs/go/backend/App", () => ({
  ListSteamGridDBAssets: vi.fn(),
}));

vi.mock("../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn((event: string, cb: () => void) => {
    eventHandlers[event] = cb;
    return () => {
      delete eventHandlers[event];
    };
  }),
}));

function makeAsset(id: number, overrides: Partial<SgdbAsset> = {}): SgdbAsset {
  return {
    id,
    url: `https://cdn2.steamgriddb.com/hero/${id}.png`,
    thumbUrl: `https://cdn2.steamgriddb.com/thumb/${id}.png`,
    width: 1920,
    height: 620,
    style: "alternate",
    mime: "image/png",
    author: "artist",
    score: 10,
    nsfw: false,
    humor: false,
    epilepsy: false,
    ...overrides,
  };
}

function makePage(
  assets: SgdbAsset[],
  page: number,
  hasMore: boolean,
): backend.SGDBAssetPage {
  return backend.SGDBAssetPage.createFrom({
    assets,
    page,
    hasMore,
  });
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useSteamGridDBAssets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eventHandlers = {};
  });

  it("does not fetch when appId is null, empty, '0', or 'NOT_FOUND'", () => {
    for (const appId of [null, "", "   ", "0", "NOT_FOUND"]) {
      const { result } = renderHook(() =>
        useSteamGridDBAssets(appId, "heroes", { nsfw: false, humor: false }),
      );
      expect(result.current.assets).toEqual([]);
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toBeNull();
      expect(result.current.hasMore).toBe(false);
    }
    expect(appBackend.ListSteamGridDBAssets).not.toHaveBeenCalled();
  });

  it("fetches page 0 on mount and exposes returned assets and hasMore", async () => {
    const first = makeAsset(1);
    vi.mocked(appBackend.ListSteamGridDBAssets).mockResolvedValue(
      makePage([first], 0, true),
    );

    const { result } = renderHook(() =>
      useSteamGridDBAssets("1245620", "heroes", { nsfw: false, humor: false }),
    );

    expect(result.current.loading).toBe(true);

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(appBackend.ListSteamGridDBAssets).toHaveBeenCalledTimes(1);
    expect(appBackend.ListSteamGridDBAssets).toHaveBeenCalledWith(
      "1245620",
      "heroes",
      expect.objectContaining({ nsfw: false, humor: false, page: 0 }),
    );
    expect(result.current.assets).toEqual([first]);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("appends next page on loadMore and stops when hasMore is false", async () => {
    const a1 = makeAsset(1);
    const a2 = makeAsset(2);
    vi.mocked(appBackend.ListSteamGridDBAssets)
      .mockResolvedValueOnce(makePage([a1], 0, true))
      .mockResolvedValueOnce(makePage([a2], 1, false));

    const { result } = renderHook(() =>
      useSteamGridDBAssets("1245620", "heroes", { nsfw: false, humor: false }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.hasMore).toBe(true);
    });

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.assets).toEqual([a1, a2]);
    });

    expect(appBackend.ListSteamGridDBAssets).toHaveBeenNthCalledWith(
      2,
      "1245620",
      "heroes",
      expect.objectContaining({ nsfw: false, humor: false, page: 1 }),
    );
    expect(result.current.hasMore).toBe(false);

    // Calling loadMore again after hasMore is false must be a no-op
    act(() => {
      result.current.loadMore();
    });
    expect(appBackend.ListSteamGridDBAssets).toHaveBeenCalledTimes(2);
  });

  it("resets to page 0 and clears assets when filter changes", async () => {
    const a1 = makeAsset(1);
    const a2 = makeAsset(2);
    const a3 = makeAsset(3, { nsfw: true });
    vi.mocked(appBackend.ListSteamGridDBAssets)
      .mockResolvedValueOnce(makePage([a1], 0, true))
      .mockResolvedValueOnce(makePage([a2], 1, true))
      .mockResolvedValueOnce(makePage([a3], 0, false));

    const { result, rerender } = renderHook(
      ({ filter }) => useSteamGridDBAssets("1245620", "heroes", filter),
      { initialProps: { filter: { nsfw: false, humor: false } } },
    );

    await waitFor(() => {
      expect(result.current.assets).toEqual([a1]);
    });

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => {
      expect(result.current.assets).toEqual([a1, a2]);
    });

    act(() => {
      rerender({ filter: { nsfw: true, humor: false } });
    });

    expect(result.current.assets).toEqual([]);
    expect(result.current.loading).toBe(true);

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.assets).toEqual([a3]);
    });

    expect(appBackend.ListSteamGridDBAssets).toHaveBeenNthCalledWith(
      3,
      "1245620",
      "heroes",
      expect.objectContaining({ nsfw: true, humor: false, page: 0 }),
    );
  });

  it("resets to page 0 when appId or kind changes", async () => {
    const hero = makeAsset(1);
    const logo = makeAsset(2);
    const otherGame = makeAsset(3);
    vi.mocked(appBackend.ListSteamGridDBAssets)
      .mockResolvedValueOnce(makePage([hero], 0, false))
      .mockResolvedValueOnce(makePage([logo], 0, false))
      .mockResolvedValueOnce(makePage([otherGame], 0, false));

    const { result, rerender } = renderHook(
      ({ appId, kind }) =>
        useSteamGridDBAssets(appId, kind, { nsfw: false, humor: false }),
      { initialProps: { appId: "1245620", kind: "heroes" as "heroes" | "logos" } },
    );

    await waitFor(() => {
      expect(result.current.assets).toEqual([hero]);
    });

    act(() => {
      rerender({ appId: "1245620", kind: "logos" });
    });

    await waitFor(() => {
      expect(result.current.assets).toEqual([logo]);
    });

    act(() => {
      rerender({ appId: "570", kind: "logos" });
    });

    await waitFor(() => {
      expect(result.current.assets).toEqual([otherGame]);
    });
  });

  it("ignores stale responses when parameters change before an earlier request settles", async () => {
    const firstReq = createDeferred<backend.SGDBAssetPage>();
    const secondReq = createDeferred<backend.SGDBAssetPage>();
    vi.mocked(appBackend.ListSteamGridDBAssets)
      .mockReturnValueOnce(firstReq.promise)
      .mockReturnValueOnce(secondReq.promise);

    const { result, rerender } = renderHook(
      ({ kind }) =>
        useSteamGridDBAssets("1245620", kind, { nsfw: false, humor: false }),
      { initialProps: { kind: "heroes" as "heroes" | "logos" } },
    );

    act(() => {
      rerender({ kind: "logos" });
    });

    const logoAsset = makeAsset(20);
    await act(async () => {
      secondReq.resolve(makePage([logoAsset], 0, false));
      await secondReq.promise;
    });

    await waitFor(() => {
      expect(result.current.assets).toEqual([logoAsset]);
      expect(result.current.loading).toBe(false);
    });

    const staleHeroAsset = makeAsset(10);
    await act(async () => {
      firstReq.resolve(makePage([staleHeroAsset], 0, true));
      await firstReq.promise;
    });

    expect(result.current.assets).toEqual([logoAsset]);
    expect(result.current.hasMore).toBe(false);
  });

  it("ignores a stale loadMore response after filter changes", async () => {
    const page1Req = createDeferred<backend.SGDBAssetPage>();
    const newFilterReq = createDeferred<backend.SGDBAssetPage>();
    const initialAsset = makeAsset(1);
    const filteredAsset = makeAsset(3, { humor: true });

    vi.mocked(appBackend.ListSteamGridDBAssets)
      .mockResolvedValueOnce(makePage([initialAsset], 0, true))
      .mockReturnValueOnce(page1Req.promise)
      .mockReturnValueOnce(newFilterReq.promise);

    const { result, rerender } = renderHook(
      ({ filter }) => useSteamGridDBAssets("1245620", "heroes", filter),
      { initialProps: { filter: { nsfw: false, humor: false } } },
    );

    await waitFor(() => {
      expect(result.current.assets).toEqual([initialAsset]);
    });

    act(() => {
      result.current.loadMore();
    });

    act(() => {
      rerender({ filter: { nsfw: false, humor: true } });
    });

    await act(async () => {
      newFilterReq.resolve(makePage([filteredAsset], 0, false));
      await newFilterReq.promise;
    });

    await waitFor(() => {
      expect(result.current.assets).toEqual([filteredAsset]);
    });

    await act(async () => {
      page1Req.resolve(makePage([makeAsset(2)], 1, true));
      await page1Req.promise;
    });

    expect(result.current.assets).toEqual([filteredAsset]);
    expect(result.current.hasMore).toBe(false);
  });

  it("maps the missing API key error to 'no-key' for Error and string rejections", async () => {
    vi.mocked(appBackend.ListSteamGridDBAssets).mockRejectedValueOnce(
      new Error("SteamGridDB API key is not configured"),
    );

    const { result, rerender } = renderHook(
      ({ appId }) =>
        useSteamGridDBAssets(appId, "heroes", { nsfw: false, humor: false }),
      { initialProps: { appId: "1245620" } },
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toEqual({ kind: "no-key" });
      expect(result.current.assets).toEqual([]);
      expect(result.current.hasMore).toBe(false);
    });

    vi.mocked(appBackend.ListSteamGridDBAssets).mockRejectedValueOnce(
      "SteamGridDB API key is not configured",
    );

    act(() => {
      rerender({ appId: "570" });
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toEqual({ kind: "no-key" });
    });
  });

  it("maps other errors to 'failed' with backend message", async () => {
    vi.mocked(appBackend.ListSteamGridDBAssets).mockRejectedValueOnce(
      new Error("SteamGridDB rate limit exceeded (HTTP 429)"),
    );

    const { result } = renderHook(() =>
      useSteamGridDBAssets("1245620", "heroes", { nsfw: false, humor: false }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toEqual({
        kind: "failed",
        message: "SteamGridDB rate limit exceeded (HTTP 429)",
      });
      expect(result.current.assets).toEqual([]);
    });
  });

  it("refetches when steamgriddb:key-updated event fires", async () => {
    const asset = makeAsset(42);
    vi.mocked(appBackend.ListSteamGridDBAssets)
      .mockRejectedValueOnce(new Error("SteamGridDB API key is not configured"))
      .mockResolvedValueOnce(makePage([asset], 0, false));

    const { result } = renderHook(() =>
      useSteamGridDBAssets("1245620", "heroes", { nsfw: false, humor: false }),
    );

    await waitFor(() => {
      expect(result.current.error).toEqual({ kind: "no-key" });
    });

    act(() => {
      eventHandlers["steamgriddb:key-updated"]?.();
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toBeNull();
      expect(result.current.assets).toEqual([asset]);
    });
  });

  it("refetches page 0 when retry is called", async () => {
    const asset = makeAsset(7);
    vi.mocked(appBackend.ListSteamGridDBAssets)
      .mockRejectedValueOnce(new Error("SteamGridDB server error (HTTP 500)"))
      .mockResolvedValueOnce(makePage([asset], 0, false));

    const { result } = renderHook(() =>
      useSteamGridDBAssets("1245620", "heroes", { nsfw: false, humor: false }),
    );

    await waitFor(() => {
      expect(result.current.error).toEqual({
        kind: "failed",
        message: "SteamGridDB server error (HTTP 500)",
      });
    });

    act(() => {
      result.current.retry();
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toBeNull();
      expect(result.current.assets).toEqual([asset]);
    });
  });
});
