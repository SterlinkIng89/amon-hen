import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { backend } from "../../../wailsjs/go/models";

const getCachedPausesMock = vi.fn<
  (path: string, revision: string) => Promise<backend.CachedPauses>
>();
const detectEditPausesMock = vi.fn<
  (jobId: string, path: string, revision: string) => Promise<backend.PauseCandidate[]>
>();
const cancelEditJobMock = vi.fn<(jobId: string) => Promise<void>>();

type EventHandler = (payload: unknown) => void;
const listeners = new Set<EventHandler>();
const unsubscribeMock = vi.fn();

const eventsOnMock = vi.fn((event: string, cb: EventHandler) => {
  if (event === "analysis:changed") {
    listeners.add(cb);
  }
  return () => {
    unsubscribeMock();
    listeners.delete(cb);
  };
});

function emitAnalysisChanged(payload: unknown = { state: "idle" }) {
  for (const listener of listeners) {
    listener(payload);
  }
}

vi.mock("../../../wailsjs/go/backend/App", () => ({
  GetCachedPauses: (...args: [string, string]) => getCachedPausesMock(...args),
  DetectEditPauses: (...args: [string, string, string]) =>
    detectEditPausesMock(...args),
  CancelEditJob: (...args: [string]) => cancelEditJobMock(...args),
}));

vi.mock("../../../wailsjs/runtime/runtime", () => ({
  EventsOn: (...args: [string, EventHandler]) => eventsOnMock(...args),
}));

import { usePauseDetection } from "../usePauseDetection";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  getCachedPausesMock.mockReset();
  detectEditPausesMock.mockReset();
  cancelEditJobMock.mockReset();
  eventsOnMock.mockClear();
  unsubscribeMock.mockClear();
  listeners.clear();
  cancelEditJobMock.mockResolvedValue(undefined);
  getCachedPausesMock.mockResolvedValue({ hit: false, items: [] } as unknown as backend.CachedPauses);
  detectEditPausesMock.mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("usePauseDetection cache reading", () => {
  it("does not read cache or launch detection until targetRevision is known", () => {
    const onDetected = vi.fn();
    const { result } = renderHook(() =>
      usePauseDetection("C:/videos/a.mp4", "C:/videos/a.mp4", "", onDetected),
    );

    expect(result.current.cached).toBeNull();
    expect(result.current.cacheError).toBeNull();
    expect(getCachedPausesMock).not.toHaveBeenCalled();
    expect(detectEditPausesMock).not.toHaveBeenCalled();
    expect(eventsOnMock).not.toHaveBeenCalled();
  });

  it("distinguishes cache miss (null) from completed empty hit ([]) and populated hit", async () => {
    const onDetected = vi.fn();

    // Miss stays null
    getCachedPausesMock.mockResolvedValueOnce({ hit: false, items: [] } as unknown as backend.CachedPauses);
    const { result: missResult } = renderHook(() =>
      usePauseDetection("C:/videos/miss.mp4", "C:/videos/miss.mp4", "rev-miss", onDetected),
    );
    await waitFor(() => {
      expect(getCachedPausesMock).toHaveBeenCalledWith("C:/videos/miss.mp4", "rev-miss");
    });
    expect(missResult.current.cached).toBeNull();
    expect(missResult.current.cacheError).toBeNull();
    expect(detectEditPausesMock).not.toHaveBeenCalled();

    // Completed empty hit becomes []
    getCachedPausesMock.mockResolvedValueOnce({ hit: true, items: [] } as unknown as backend.CachedPauses);
    const { result: emptyResult } = renderHook(() =>
      usePauseDetection("C:/videos/empty.mp4", "C:/videos/empty.mp4", "rev-empty", onDetected),
    );
    await waitFor(() => {
      expect(emptyResult.current.cached).toEqual([]);
    });
    expect(emptyResult.current.cacheError).toBeNull();

    // Populated hit normalizes to pending PauseReview items
    getCachedPausesMock.mockResolvedValueOnce({
      hit: true,
      items: [
        { id: "p1", reason: "low-motion", startMs: 1000, endMs: 4000 },
      ],
    } as backend.CachedPauses);
    const { result: hitResult } = renderHook(() =>
      usePauseDetection("C:/videos/hit.mp4", "C:/videos/hit.mp4", "rev-hit", onDetected),
    );
    await waitFor(() => {
      expect(hitResult.current.cached).toEqual([
        { id: "p1", reason: "low-motion", startMs: 1000, endMs: 4000, decision: "pending" },
      ]);
    });
    expect(detectEditPausesMock).not.toHaveBeenCalled();
  });

  it("refreshes on coalesced analysis:changed events until a hit and detaches listener on unmount", async () => {
    const first = deferred<backend.CachedPauses>();
    const second = deferred<backend.CachedPauses>();
    getCachedPausesMock
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { result, unmount } = renderHook(() =>
      usePauseDetection("C:/videos/a.mp4", "C:/videos/a.mp4", "rev-1", vi.fn()),
    );

    expect(getCachedPausesMock).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(1);

    // Burst of events while first read is in flight should coalesce into one follow-up read
    act(() => {
      emitAnalysisChanged();
      emitAnalysisChanged();
      emitAnalysisChanged();
    });
    expect(getCachedPausesMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve({ hit: false, items: [] } as unknown as backend.CachedPauses);
    });
    await waitFor(() => {
      expect(getCachedPausesMock).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      second.resolve({
        hit: true,
        items: [{ id: "p2", reason: "low-motion", startMs: 5000, endMs: 9000 }],
      } as backend.CachedPauses);
    });
    await waitFor(() => {
      expect(result.current.cached).toEqual([
        { id: "p2", reason: "low-motion", startMs: 5000, endMs: 9000, decision: "pending" },
      ]);
    });

    // Further events after a hit do not re-fetch
    act(() => {
      emitAnalysisChanged();
    });
    expect(getCachedPausesMock).toHaveBeenCalledTimes(2);

    unmount();
    expect(unsubscribeMock).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it("lets a manual detect win over late cache reads and ignores obsolete responses on revision change", async () => {
    const staleRead = deferred<backend.CachedPauses>();
    const manualScan = deferred<backend.PauseCandidate[]>();
    getCachedPausesMock.mockReturnValueOnce(staleRead.promise);
    detectEditPausesMock.mockReturnValueOnce(manualScan.promise);
    const onDetected = vi.fn();

    const { result, rerender } = renderHook(
      ({ path, targetPath, rev }) => usePauseDetection(path, targetPath, rev, onDetected),
      {
        initialProps: {
          path: "C:/videos/a.mp4",
          targetPath: "C:/videos/a.mp4",
          rev: "rev-1",
        },
      },
    );

    act(() => {
      void result.current.detect();
    });

    await act(async () => {
      staleRead.resolve({
        hit: true,
        items: [{ id: "stale", reason: "low-motion", startMs: 100, endMs: 500 }],
      } as backend.CachedPauses);
    });

    expect(result.current.cached).toBeNull();

    await act(async () => {
      manualScan.resolve([
        { id: "manual", reason: "low-motion", startMs: 2000, endMs: 4000 },
      ] as backend.PauseCandidate[]);
    });

    expect(onDetected).toHaveBeenCalledWith([
      { id: "manual", reason: "low-motion", startMs: 2000, endMs: 4000, decision: "pending" },
    ]);

    // Switching revision resets cached and ignores old response
    const nextRead = deferred<backend.CachedPauses>();
    getCachedPausesMock.mockReturnValueOnce(nextRead.promise);
    rerender({
      path: "C:/videos/a.mp4",
      targetPath: "C:/videos/a.mp4",
      rev: "rev-2",
    });

    expect(result.current.cached).toBeNull();
    expect(result.current.cacheError).toBeNull();

    await act(async () => {
      nextRead.resolve({
        hit: true,
        items: [{ id: "rev2", reason: "low-motion", startMs: 3000, endMs: 6000 }],
      } as backend.CachedPauses);
    });

    await waitFor(() => {
      expect(result.current.cached).toEqual([
        { id: "rev2", reason: "low-motion", startMs: 3000, endMs: 6000, decision: "pending" },
      ]);
    });
  });

  it("surfaces cache read errors without throwing or triggering manual scan", async () => {
    getCachedPausesMock.mockRejectedValueOnce(new Error("cache corrupted"));
    const { result } = renderHook(() =>
      usePauseDetection("C:/videos/a.mp4", "C:/videos/a.mp4", "rev-err", vi.fn()),
    );

    await waitFor(() => {
      expect(result.current.cacheError).toBe("cache corrupted");
    });
    expect(result.current.cached).toBeNull();
    expect(detectEditPausesMock).not.toHaveBeenCalled();
  });
});
