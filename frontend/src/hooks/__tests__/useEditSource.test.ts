import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { backend } from "../../../wailsjs/go/models";

const inspectEditSourceMock = vi.fn<
  (path: string) => Promise<backend.EditSource>
>();
const getEditWaveformMock = vi.fn<
  (jobId: string, path: string, revision: string) => Promise<backend.EditWaveform>
>();
const cancelEditJobMock = vi.fn<(jobId: string) => Promise<void>>();

vi.mock("../../../wailsjs/go/backend/App", () => ({
  InspectEditSource: (...args: [string]) => inspectEditSourceMock(...args),
  GetEditWaveform: (...args: [string, string, string]) =>
    getEditWaveformMock(...args),
  CancelEditJob: (...args: [string]) => cancelEditJobMock(...args),
}));

import { useEditSource } from "../useEditSource";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSource(
  path: string,
  revision: string,
  overrides: Partial<backend.EditSource> = {},
): backend.EditSource {
  return {
    path,
    revision,
    durationMs: 120_000,
    size: 1_024_000,
    audioTracks: 1,
    hasOriginal: true,
    ...overrides,
  } as backend.EditSource;
}

function makeWaveform(
  overrides: Partial<backend.EditWaveform> = {},
): backend.EditWaveform {
  return {
    bucketMs: 100,
    peaks: [0.1, 0.5, 0.9, 0.2],
    noAudio: false,
    ...overrides,
  } as backend.EditWaveform;
}

describe("useEditSource", () => {
  beforeEach(() => {
    inspectEditSourceMock.mockReset();
    getEditWaveformMock.mockReset();
    cancelEditJobMock.mockReset();
    cancelEditJobMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("inspects source on entry and fetches waveform with a unique job id for that revision", async () => {
    const src = makeSource("C:/videos/a.mp4", "rev-1");
    const wf = makeWaveform();
    inspectEditSourceMock.mockResolvedValue(src);
    getEditWaveformMock.mockResolvedValue(wf);

    const { result } = renderHook(() => useEditSource("C:/videos/a.mp4"));

    expect(result.current.loading).toBe(true);
    expect(result.current.source).toBeNull();
    expect(result.current.waveform).toBeNull();
    expect(result.current.error).toBeNull();

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(inspectEditSourceMock).toHaveBeenCalledWith("C:/videos/a.mp4");
    expect(getEditWaveformMock).toHaveBeenCalledTimes(1);
    const [jobId, calledPath, calledRev] = getEditWaveformMock.mock.calls[0];
    expect(jobId).toBeTruthy();
    expect(calledPath).toBe("C:/videos/a.mp4");
    expect(calledRev).toBe("rev-1");

    expect(result.current.source).toEqual(src);
    expect(result.current.waveform).toEqual(wf);
    expect(result.current.error).toBeNull();
  });

  it("cancels active waveform job on source switch and ignores late results from the old source", async () => {
    const srcA = makeSource("C:/videos/a.mp4", "rev-a");
    const srcB = makeSource("C:/videos/b.mp4", "rev-b", { durationMs: 60_000 });
    const wfADeferred = deferred<backend.EditWaveform>();
    const wfB = makeWaveform({ bucketMs: 250, peaks: [0.3, 0.7] });

    inspectEditSourceMock.mockImplementation(async (path) =>
      path === "C:/videos/a.mp4" ? srcA : srcB,
    );
    getEditWaveformMock.mockImplementation((_jobId, path) =>
      path === "C:/videos/a.mp4"
        ? wfADeferred.promise
        : Promise.resolve(wfB),
    );

    const { result, rerender } = renderHook(
      ({ path }) => useEditSource(path),
      { initialProps: { path: "C:/videos/a.mp4" } },
    );

    await waitFor(() => {
      expect(getEditWaveformMock).toHaveBeenCalledTimes(1);
    });
    const firstJobId = getEditWaveformMock.mock.calls[0][0];

    rerender({ path: "C:/videos/b.mp4" });

    expect(cancelEditJobMock).toHaveBeenCalledWith(firstJobId);

    await waitFor(() => {
      expect(result.current.source).toEqual(srcB);
      expect(result.current.waveform).toEqual(wfB);
      expect(result.current.loading).toBe(false);
    });

    const secondJobId = getEditWaveformMock.mock.calls[1][0];
    expect(secondJobId).not.toBe(firstJobId);

    // Late resolution from source A must be ignored.
    await act(async () => {
      wfADeferred.resolve(makeWaveform({ bucketMs: 50, peaks: [1, 1, 1] }));
      await wfADeferred.promise;
    });

    expect(result.current.source).toEqual(srcB);
    expect(result.current.waveform).toEqual(wfB);
  });

  it("cancels active waveform job on unmount and ignores late results", async () => {
    const src = makeSource("C:/videos/a.mp4", "rev-a");
    const wfDeferred = deferred<backend.EditWaveform>();
    inspectEditSourceMock.mockResolvedValue(src);
    getEditWaveformMock.mockReturnValue(wfDeferred.promise);

    const { unmount } = renderHook(() => useEditSource("C:/videos/a.mp4"));

    await waitFor(() => {
      expect(getEditWaveformMock).toHaveBeenCalledTimes(1);
    });
    const jobId = getEditWaveformMock.mock.calls[0][0];

    unmount();
    expect(cancelEditJobMock).toHaveBeenCalledWith(jobId);

    await act(async () => {
      wfDeferred.resolve(makeWaveform());
      await wfDeferred.promise;
    });
  });

  it("preserves inspected source when only waveform extraction fails, and supports retry", async () => {
    const src = makeSource("C:/videos/a.mp4", "rev-1");
    const wf = makeWaveform();
    inspectEditSourceMock.mockResolvedValue(src);
    getEditWaveformMock
      .mockRejectedValueOnce(new Error("ffmpeg failed"))
      .mockResolvedValueOnce(wf);

    const { result } = renderHook(() => useEditSource("C:/videos/a.mp4"));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.source).toEqual(src);
    expect(result.current.waveform).toBeNull();
    expect(result.current.error).toBe("ffmpeg failed");

    const firstJobId = getEditWaveformMock.mock.calls[0][0];

    act(() => {
      result.current.retry();
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.waveform).toEqual(wf);
    });

    expect(result.current.error).toBeNull();
    expect(result.current.source).toEqual(src);
    expect(getEditWaveformMock).toHaveBeenCalledTimes(2);
    expect(getEditWaveformMock.mock.calls[1][0]).not.toBe(firstJobId);
  });

  it("exposes error when InspectEditSource fails and recovers on retry", async () => {
    const src = makeSource("C:/videos/a.mp4", "rev-1");
    const wf = makeWaveform();
    inspectEditSourceMock
      .mockRejectedValueOnce(new Error("file unavailable"))
      .mockResolvedValueOnce(src);
    getEditWaveformMock.mockResolvedValue(wf);

    const { result } = renderHook(() => useEditSource("C:/videos/a.mp4"));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.source).toBeNull();
    expect(result.current.waveform).toBeNull();
    expect(result.current.error).toBe("file unavailable");

    act(() => {
      result.current.retry();
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.source).toEqual(src);
      expect(result.current.waveform).toEqual(wf);
    });
    expect(result.current.error).toBeNull();
  });

  it("does not invoke backend calls when path is empty", () => {
    const { result } = renderHook(() => useEditSource(""));
    expect(inspectEditSourceMock).not.toHaveBeenCalled();
    expect(getEditWaveformMock).not.toHaveBeenCalled();
    expect(result.current.source).toBeNull();
    expect(result.current.waveform).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });
});
