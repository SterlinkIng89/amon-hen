import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BatchProgress } from "../../store/useAppStore";
import { useUploadTaskbar } from "../useUploadTaskbar";

const mockSetTrayUploadProgress = vi.fn<(percent: number) => Promise<void>>();

vi.mock("../../../wailsjs/go/backend/App", () => ({
  SetTrayUploadProgress: (percent: number) => mockSetTrayUploadProgress(percent),
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useUploadTaskbar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSetTrayUploadProgress.mockResolvedValue(undefined);
  });

  it("maps active 0, 52, 55, deduplicates repeated 55, and clears on idle", async () => {
    const { rerender } = renderHook<void, { progress: BatchProgress }>(
      ({ progress }) => useUploadTaskbar(progress),
      { initialProps: { progress: { kind: "active", percent: 0 } } },
    );

    await act(async () => {});
    expect(mockSetTrayUploadProgress).toHaveBeenLastCalledWith(0);
    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(1);

    rerender({ progress: { kind: "active", percent: 52 } });
    await act(async () => {});
    expect(mockSetTrayUploadProgress).toHaveBeenLastCalledWith(52);
    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(2);

    rerender({ progress: { kind: "active", percent: 55 } });
    await act(async () => {});
    expect(mockSetTrayUploadProgress).toHaveBeenLastCalledWith(55);
    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(3);

    rerender({ progress: { kind: "active", percent: 55 } });
    await act(async () => {});
    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(3);

    rerender({ progress: { kind: "idle" } });
    await act(async () => {});
    expect(mockSetTrayUploadProgress).toHaveBeenLastCalledWith(-1);
    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(4);
    expect(mockSetTrayUploadProgress.mock.calls.map(([p]) => p)).toEqual([
      0, 52, 55, -1,
    ]);
  });

  it("does not write on initial idle or emit duplicate clear on complete after idle", async () => {
    const { rerender } = renderHook<void, { progress: BatchProgress }>(
      ({ progress }) => useUploadTaskbar(progress),
      { initialProps: { progress: { kind: "idle" } } },
    );

    await act(async () => {});
    expect(mockSetTrayUploadProgress).not.toHaveBeenCalled();

    rerender({ progress: { kind: "active", percent: 25 } });
    await act(async () => {});
    rerender({ progress: { kind: "complete", percent: 100 } });
    await act(async () => {});
    rerender({ progress: { kind: "idle" } });
    await act(async () => {});

    expect(mockSetTrayUploadProgress.mock.calls.map(([p]) => p)).toEqual([
      25, -1,
    ]);
  });

  it("serializes delayed calls, retains only the latest pending value, and never lets a stale write survive clear", async () => {
    const first = createDeferred<void>();
    const second = createDeferred<void>();
    mockSetTrayUploadProgress
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);

    const { rerender } = renderHook<void, { progress: BatchProgress }>(
      ({ progress }) => useUploadTaskbar(progress),
      { initialProps: { progress: { kind: "active", percent: 10 } } },
    );

    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(1);
    expect(mockSetTrayUploadProgress).toHaveBeenLastCalledWith(10);

    // Intermediate values arrive while 10 is still in flight; only -1 should be sent next.
    rerender({ progress: { kind: "active", percent: 40 } });
    rerender({ progress: { kind: "active", percent: 75 } });
    rerender({ progress: { kind: "idle" } });

    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve(undefined);
      await first.promise;
    });

    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(2);
    expect(mockSetTrayUploadProgress.mock.calls.map(([p]) => p)).toEqual([
      10, -1,
    ]);

    await act(async () => {
      second.resolve(undefined);
      await second.promise;
    });

    expect(mockSetTrayUploadProgress).toHaveBeenCalledTimes(2);
  });

  it("continues processing subsequent updates after a rejected bridge call", async () => {
    mockSetTrayUploadProgress
      .mockRejectedValueOnce(new Error("tray unavailable"))
      .mockResolvedValueOnce(undefined);

    const { rerender } = renderHook<void, { progress: BatchProgress }>(
      ({ progress }) => useUploadTaskbar(progress),
      { initialProps: { progress: { kind: "active", percent: 15 } } },
    );

    await act(async () => {});
    expect(mockSetTrayUploadProgress).toHaveBeenCalledWith(15);

    rerender({ progress: { kind: "active", percent: 60 } });
    await act(async () => {});
    expect(mockSetTrayUploadProgress.mock.calls.map(([p]) => p)).toEqual([
      15, 60,
    ]);
  });
});
