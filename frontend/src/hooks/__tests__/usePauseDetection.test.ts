import { StrictMode, createElement, type ReactNode } from "react";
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
import {
  cancelPauseScan,
  makePauseScanKey,
  resetPauseScanStore,
  shutdownPauseScanStore,
} from "../../store/pauseScanStore";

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
  resetPauseScanStore();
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

describe("usePauseDetection session store lifecycle", () => {
  it("keeps manual scan running across A -> B -> A navigation and never leaks A results to B", async () => {
    const scanA = deferred<backend.PauseCandidate[]>();
    detectEditPausesMock.mockReturnValueOnce(scanA.promise);

    const onDetectedA = vi.fn();
    const onDetectedB = vi.fn();

    const { result, rerender } = renderHook(
      ({ path, rev, cb }) => usePauseDetection(path, path, rev, cb),
      {
        initialProps: {
          path: "C:/videos/a.mp4",
          rev: "rev-a",
          cb: onDetectedA,
        },
      },
    );

    act(() => {
      void result.current.detect();
    });

    expect(detectEditPausesMock).toHaveBeenCalledTimes(1);
    const jobIdA =
      result.current.state.status === "scanning" ? result.current.state.jobId : "";
    expect(jobIdA).not.toBe("");

    // Navigate to B: must NOT cancel A, and B must stay idle
    rerender({ path: "C:/videos/b.mp4", rev: "rev-b", cb: onDetectedB });
    expect(cancelEditJobMock).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ status: "idle" });

    // Return to A mid-scan: reattaches to the exact same jobId without restarting
    rerender({ path: "C:/videos/a.mp4", rev: "rev-a", cb: onDetectedA });
    expect(detectEditPausesMock).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ status: "scanning", jobId: jobIdA, percent: null });

    // Resolve A
    await act(async () => {
      scanA.resolve([
        { id: "p-a", reason: "low-motion", startMs: 1000, endMs: 5000 },
      ] as backend.PauseCandidate[]);
    });

    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "done", count: 1 });
    });
    expect(onDetectedA).toHaveBeenCalledWith([
      { id: "p-a", reason: "low-motion", startMs: 1000, endMs: 5000, decision: "pending" },
    ]);
    expect(onDetectedB).not.toHaveBeenCalled();
  });

  it("loads cached empty list when returning to A after scan finished while detached", async () => {
    const scanA = deferred<backend.PauseCandidate[]>();
    detectEditPausesMock.mockReturnValueOnce(scanA.promise);

    const onDetectedA = vi.fn();
    const { result, rerender } = renderHook(
      ({ path, rev }) => usePauseDetection(path, path, rev, onDetectedA),
      { initialProps: { path: "C:/videos/a.mp4", rev: "rev-a" } },
    );

    act(() => {
      void result.current.detect();
    });

    // Navigate away to B
    rerender({ path: "C:/videos/b.mp4", rev: "rev-b" });
    expect(cancelEditJobMock).not.toHaveBeenCalled();

    // Scan A completes with empty list while detached
    await act(async () => {
      scanA.resolve([]);
    });
    expect(onDetectedA).not.toHaveBeenCalled();

    // Backend now serves the cached empty hit on return
    getCachedPausesMock.mockResolvedValueOnce({
      hit: true,
      items: [],
    } as unknown as backend.CachedPauses);

    rerender({ path: "C:/videos/a.mp4", rev: "rev-a" });
    await waitFor(() => {
      expect(result.current.cached).toEqual([]);
    });
    expect(result.current.state).toEqual({ status: "idle" });
    expect(detectEditPausesMock).toHaveBeenCalledTimes(1);
  });

  it("deduplicates repeated clicks, rapid switching, and survives StrictMode remount", async () => {
    const scanA = deferred<backend.PauseCandidate[]>();
    detectEditPausesMock.mockReturnValueOnce(scanA.promise);

    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(StrictMode, null, children);

    const { result, rerender } = renderHook(
      ({ path, rev }) => usePauseDetection(path, path, rev, vi.fn()),
      { initialProps: { path: "C:/videos/a.mp4", rev: "rev-a" }, wrapper },
    );

    act(() => {
      void result.current.detect();
      void result.current.detect();
      void result.current.detect();
    });

    expect(detectEditPausesMock).toHaveBeenCalledTimes(1);
    const jobIdA =
      result.current.state.status === "scanning" ? result.current.state.jobId : "";
    expect(jobIdA).not.toBe("");

    // Rapid switching A -> B -> A -> B -> A
    rerender({ path: "C:/videos/b.mp4", rev: "rev-b" });
    rerender({ path: "C:/videos/a.mp4", rev: "rev-a" });
    rerender({ path: "C:/videos/b.mp4", rev: "rev-b" });
    rerender({ path: "C:/videos/a.mp4", rev: "rev-a" });

    expect(cancelEditJobMock).not.toHaveBeenCalled();
    expect(detectEditPausesMock).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ status: "scanning", jobId: jobIdA, percent: null });

    await act(async () => {
      scanA.resolve([]);
    });
  });

  it("bounds manual concurrency to 1 active scan with deduplicated queue and explicit cancel", async () => {
    const scanA = deferred<backend.PauseCandidate[]>();
    const scanC = deferred<backend.PauseCandidate[]>();
    detectEditPausesMock
      .mockReturnValueOnce(scanA.promise)
      .mockReturnValueOnce(scanC.promise);

    const hookA = renderHook(() =>
      usePauseDetection("C:/videos/a.mp4", "C:/videos/a.mp4", "rev-a", vi.fn()),
    );
    const hookB = renderHook(() =>
      usePauseDetection("C:/videos/b.mp4", "C:/videos/b.mp4", "rev-b", vi.fn()),
    );
    const hookC = renderHook(() =>
      usePauseDetection("C:/videos/c.mp4", "C:/videos/c.mp4", "rev-c", vi.fn()),
    );

    act(() => {
      void hookA.result.current.detect();
      void hookB.result.current.detect();
      void hookB.result.current.detect(); // duplicate queued click
      void hookC.result.current.detect();
    });

    expect(detectEditPausesMock).toHaveBeenCalledTimes(1);
    expect(hookA.result.current.state.status).toBe("scanning");
    expect(hookB.result.current.state).toMatchObject({ status: "queued", position: 1 });
    expect(hookC.result.current.state).toMatchObject({ status: "queued", position: 2 });

    const jobIdA =
      hookA.result.current.state.status === "scanning"
        ? hookA.result.current.state.jobId
        : "";

    // Explicitly cancel queued B: does NOT call CancelEditJob, promotes C to position 1
    act(() => {
      hookB.result.current.cancel();
    });
    expect(cancelEditJobMock).not.toHaveBeenCalled();
    expect(hookB.result.current.state).toEqual({ status: "idle" });
    expect(hookA.result.current.state).toEqual({ status: "scanning", jobId: jobIdA, percent: null });
    expect(hookC.result.current.state).toMatchObject({ status: "queued", position: 1 });

    // Explicitly cancel active A: calls CancelEditJob(jobIdA) and immediately starts C
    act(() => {
      hookA.result.current.cancel();
    });
    expect(cancelEditJobMock).toHaveBeenCalledTimes(1);
    expect(cancelEditJobMock).toHaveBeenCalledWith(jobIdA);
    expect(hookA.result.current.state).toEqual({ status: "idle" });
    expect(detectEditPausesMock).toHaveBeenCalledTimes(2);
    expect(hookC.result.current.state.status).toBe("scanning");

    // Late resolution of canceled A must be ignored
    await act(async () => {
      scanA.resolve([
        { id: "late-a", reason: "low-motion", startMs: 100, endMs: 500 },
      ] as backend.PauseCandidate[]);
    });
    expect(hookA.result.current.state).toEqual({ status: "idle" });

    await act(async () => {
      scanC.resolve([]);
    });
    await waitFor(() => {
      expect(hookC.result.current.state).toEqual({ status: "empty" });
    });
  });

  it("canonicalizes Windows paths so slash and case variants share one active scan", async () => {
    const scanA = deferred<backend.PauseCandidate[]>();
    detectEditPausesMock.mockReturnValueOnce(scanA.promise);

    const hook1 = renderHook(() =>
      usePauseDetection("C:\\Videos\\A.mp4", "C:\\Videos\\A.mp4", "rev-win", vi.fn()),
    );
    const hook2 = renderHook(() =>
      usePauseDetection("c:/videos/a.mp4", "c:/videos/a.mp4", "rev-win", vi.fn()),
    );

    act(() => {
      void hook1.result.current.detect();
    });

    expect(detectEditPausesMock).toHaveBeenCalledTimes(1);
    const jobId =
      hook1.result.current.state.status === "scanning"
        ? hook1.result.current.state.jobId
        : "";
    expect(hook2.result.current.state).toEqual({ status: "scanning", jobId, percent: null });

    // Unmounting hook1 must not cancel the job for hook2
    hook1.unmount();
    expect(cancelEditJobMock).not.toHaveBeenCalled();
    expect(hook2.result.current.state).toEqual({ status: "scanning", jobId, percent: null });

    await act(async () => {
      scanA.resolve([]);
    });
    await waitFor(() => {
      expect(hook2.result.current.state).toEqual({ status: "empty" });
    });
  });

  it("drops stale completions on revision replacement and supports retry after failure", async () => {
    const rev1Scan = deferred<backend.PauseCandidate[]>();
    const rev2Scan = deferred<backend.PauseCandidate[]>();
    detectEditPausesMock
      .mockReturnValueOnce(rev1Scan.promise)
      .mockReturnValueOnce(rev2Scan.promise);

    const onDetected = vi.fn();
    const { result, rerender } = renderHook(
      ({ rev }) => usePauseDetection("C:/videos/a.mp4", "C:/videos/a.mp4", rev, onDetected),
      { initialProps: { rev: "rev-1" } },
    );

    act(() => {
      void result.current.detect();
    });

    // Source replaced with rev-2
    rerender({ rev: "rev-2" });
    expect(result.current.state).toEqual({ status: "idle" });

    // Old rev-1 fails -> must NOT affect rev-2
    await act(async () => {
      rev1Scan.reject(new Error("old rev failure"));
    });
    expect(result.current.state).toEqual({ status: "idle" });
    expect(onDetected).not.toHaveBeenCalled();

    // Start rev-2, fail it, then retry
    const retryScan = deferred<backend.PauseCandidate[]>();
    detectEditPausesMock.mockReturnValueOnce(retryScan.promise);

    act(() => {
      void result.current.detect();
    });
    await act(async () => {
      rev2Scan.reject(new Error("transient failure"));
    });
    await waitFor(() => {
      expect(result.current.state).toEqual({
        status: "error",
        message: "transient failure",
      });
    });

    act(() => {
      void result.current.detect();
    });
    expect(result.current.state.status).toBe("scanning");

    await act(async () => {
      retryScan.resolve([
        { id: "ok", reason: "low-motion", startMs: 1000, endMs: 4000 },
      ] as backend.PauseCandidate[]);
    });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "done", count: 1 });
    });
    expect(onDetected).toHaveBeenCalledTimes(1);
  });

  it("ignores job-specific cancel for a different jobId and cancels active + queued on shutdown", async () => {
    const scanA = deferred<backend.PauseCandidate[]>();
    detectEditPausesMock.mockReturnValueOnce(scanA.promise);

    const hookA = renderHook(() =>
      usePauseDetection("C:/videos/a.mp4", "C:/videos/a.mp4", "rev-a", vi.fn()),
    );
    const hookB = renderHook(() =>
      usePauseDetection("C:/videos/b.mp4", "C:/videos/b.mp4", "rev-b", vi.fn()),
    );

    act(() => {
      void hookA.result.current.detect();
      void hookB.result.current.detect();
    });

    const jobIdA =
      hookA.result.current.state.status === "scanning"
        ? hookA.result.current.state.jobId
        : "";
    expect(jobIdA).not.toBe("");
    expect(hookB.result.current.state.status).toBe("queued");

    // Cancel with wrong jobId must not cancel active scan A
    act(() => {
      cancelPauseScan(makePauseScanKey("C:/videos/a.mp4", "rev-a"), "wrong-job-id");
    });
    expect(cancelEditJobMock).not.toHaveBeenCalled();
    expect(hookA.result.current.state).toEqual({ status: "scanning", jobId: jobIdA, percent: null });

    // Shutdown cancels active scan A via CancelEditJob and clears queued scan B
    act(() => {
      shutdownPauseScanStore();
    });
    expect(cancelEditJobMock).toHaveBeenCalledTimes(1);
    expect(cancelEditJobMock).toHaveBeenCalledWith(jobIdA);
    expect(hookA.result.current.state).toEqual({ status: "idle" });
    expect(hookB.result.current.state).toEqual({ status: "idle" });

    // Late resolution after shutdown is dropped
    await act(async () => {
      scanA.resolve([]);
    });
    expect(hookA.result.current.state).toEqual({ status: "idle" });
  });
});
