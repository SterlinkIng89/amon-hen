import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useAnalysisRows } from "../useAnalysisRows";
import * as appBackend from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { backend } from "../../../wailsjs/go/models";
import type { VideoFile } from "../../types";

vi.mock("../../../wailsjs/go/backend/App", () => ({
  GetAnalysisRows: vi.fn(),
}));

vi.mock("../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn(),
}));

function makeVideo(
  path: string,
  overrides: Partial<VideoFile> = {},
): VideoFile {
  return {
    name: path.split(/[/\\]/).pop() ?? "clip.mp4",
    path,
    folder: "C:\\Videos",
    size: 1024,
    modTime: 1700000000,
    durationSecs: 120,
    game: "Test",
    event: "",
    gameMode: "",
    customVars: {},
    youtubeId: "",
    youtubeTitle: "",
    remoteYouTubeTitle: "",
    contentType: "recording",
    ...overrides,
  };
}

function makeRow(
  path: string,
  overrides: Partial<backend.AnalysisRow> = {},
): backend.AnalysisRow {
  return backend.AnalysisRow.createFrom({
    path,
    revision: "rev-1",
    state: "ready",
    pauseCount: 2,
    pauseMs: 8500,
    hasWaveform: true,
    hasPauses: true,
    ...overrides,
  });
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("useAnalysisRows", () => {
  let eventHandler: ((payload?: unknown) => void) | null;
  let unsubscribeSpy: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    eventHandler = null;
    unsubscribeSpy = vi.fn<() => void>();

    vi.mocked(EventsOn).mockImplementation((eventName, cb) => {
      if (eventName === "analysis:changed") {
        eventHandler = cb as (payload?: unknown) => void;
      }
      return unsubscribeSpy;
    });

    vi.mocked(appBackend.GetAnalysisRows).mockImplementation(async (paths) =>
      paths.map((p) => makeRow(p)),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns an empty map and makes no requests for empty input", async () => {
    const { result } = renderHook(() => useAnalysisRows([]));
    await act(async () => {
      await flushPromises();
    });

    expect(result.current.size).toBe(0);
    expect(appBackend.GetAnalysisRows).not.toHaveBeenCalled();
  });

  it("deduplicates paths and chunks 401 unique paths into at most 3 requests", async () => {
    const videos = Array.from({ length: 401 }, (_, i) =>
      makeVideo(`C:\\Videos\\clip-${String(i).padStart(3, "0")}.mp4`),
    );
    // Add duplicate path entries
    videos.push(makeVideo("C:\\Videos\\clip-000.mp4"));
    videos.push(makeVideo("C:\\Videos\\clip-001.mp4"));

    const { result } = renderHook(() => useAnalysisRows(videos));

    await act(async () => {
      await flushPromises();
    });

    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(3);
    const calls = vi.mocked(appBackend.GetAnalysisRows).mock.calls;
    expect(calls[0][0]).toHaveLength(200);
    expect(calls[1][0]).toHaveLength(200);
    expect(calls[2][0]).toHaveLength(1);
    expect(result.current.size).toBe(401);
  });

  it("coalesces analysis:changed event bursts into a single throttled trailing refresh", async () => {
    const videos = [makeVideo("C:\\Videos\\a.mp4")];
    const { result } = renderHook(() => useAnalysisRows(videos));

    await act(async () => {
      await flushPromises();
    });
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(1);

    vi.mocked(appBackend.GetAnalysisRows).mockResolvedValue([
      makeRow("C:\\Videos\\a.mp4", { pauseCount: 5, pauseMs: 12000 }),
    ]);

    act(() => {
      eventHandler?.();
      eventHandler?.();
      eventHandler?.();
    });

    // Throttled: no immediate second call
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1999);
      await flushPromises();
    });
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
      await flushPromises();
    });
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(2);
    expect(result.current.get("C:\\Videos\\a.mp4")?.pauseCount).toBe(5);
  });

  it("allows only one in-flight refresh and queues one trailing refresh", async () => {
    let resolveFirst!: (rows: backend.AnalysisRow[]) => void;
    vi.mocked(appBackend.GetAnalysisRows)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce([
        makeRow("C:\\Videos\\a.mp4", { pauseCount: 3 }),
      ]);

    const videos = [makeVideo("C:\\Videos\\a.mp4")];
    const { result } = renderHook(() => useAnalysisRows(videos));

    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(1);

    // Burst during in-flight request
    act(() => {
      eventHandler?.();
      eventHandler?.();
    });
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(1);

    // Finish first request
    await act(async () => {
      resolveFirst([makeRow("C:\\Videos\\a.mp4", { pauseCount: 1 })]);
      await flushPromises();
    });

    // Throttle still applies before trailing request fires
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(1);
    expect(result.current.get("C:\\Videos\\a.mp4")?.pauseCount).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await flushPromises();
    });

    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(2);
    expect(result.current.get("C:\\Videos\\a.mp4")?.pauseCount).toBe(3);
  });

  it("removes deleted files and same-path replacements immediately and ignores stale responses", async () => {
    let resolveStale!: (rows: backend.AnalysisRow[]) => void;
    vi.mocked(appBackend.GetAnalysisRows)
      .mockResolvedValueOnce([
        makeRow("C:\\Videos\\a.mp4", { pauseCount: 4 }),
        makeRow("C:\\Videos\\deleted.mp4", { pauseCount: 2 }),
      ])
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStale = resolve;
          }),
      )
      .mockResolvedValueOnce([
        makeRow("C:\\Videos\\a.mp4", { pauseCount: 0, pauseMs: 0, hasPauses: false, state: "ready" }),
      ]);

    const initialVideos = [
      makeVideo("C:\\Videos\\a.mp4", { modTime: 100, size: 1000 }),
      makeVideo("C:\\Videos\\deleted.mp4", { modTime: 100, size: 1000 }),
    ];

    const { result, rerender } = renderHook(
      ({ videos }) => useAnalysisRows(videos),
      { initialProps: { videos: initialVideos } },
    );

    await act(async () => {
      await flushPromises();
    });
    expect(result.current.get("C:\\Videos\\a.mp4")?.pauseCount).toBe(4);
    expect(result.current.get("C:\\Videos\\deleted.mp4")?.pauseCount).toBe(2);

    // Start a refresh that will become stale
    act(() => {
      vi.advanceTimersByTime(2000);
      eventHandler?.();
    });
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(2);

    // Replace same-path file and delete the other file
    rerender({
      videos: [makeVideo("C:\\Videos\\a.mp4", { modTime: 200, size: 2048 })],
    });

    // Both old rows must be removed immediately
    expect(result.current.has("C:\\Videos\\a.mp4")).toBe(false);
    expect(result.current.has("C:\\Videos\\deleted.mp4")).toBe(false);

    // Stale response arrives with old positive badge
    await act(async () => {
      resolveStale([
        makeRow("C:\\Videos\\a.mp4", { pauseCount: 99, hasPauses: true }),
        makeRow("C:\\Videos\\deleted.mp4", { pauseCount: 99, hasPauses: true }),
      ]);
      await flushPromises();
    });

    // Must ignore stale response
    expect(result.current.has("C:\\Videos\\a.mp4")).toBe(false);
    expect(result.current.has("C:\\Videos\\deleted.mp4")).toBe(false);

    // Trailing refresh runs after throttle window
    await act(async () => {
      vi.advanceTimersByTime(2000);
      await flushPromises();
    });

    expect(result.current.get("C:\\Videos\\a.mp4")?.hasPauses).toBe(false);
    expect(result.current.has("C:\\Videos\\deleted.mp4")).toBe(false);
  });

  it("keeps successful chunks when another chunk rejects", async () => {
    const videos = Array.from({ length: 201 }, (_, i) =>
      makeVideo(`C:\\Videos\\clip-${String(i).padStart(3, "0")}.mp4`),
    );

    vi.mocked(appBackend.GetAnalysisRows)
      .mockResolvedValueOnce(
        videos.slice(0, 200).map((v) => makeRow(v.path, { pauseCount: 1 })),
      )
      .mockRejectedValueOnce(new Error("chunk failed"));

    const { result } = renderHook(() => useAnalysisRows(videos));

    await act(async () => {
      await flushPromises();
    });

    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(2);
    expect(result.current.size).toBe(200);
    expect(result.current.get("C:\\Videos\\clip-000.mp4")?.pauseCount).toBe(1);
    expect(result.current.has("C:\\Videos\\clip-200.mp4")).toBe(false);
  });

  it("cleans up event subscriptions and pending timers on unmount", async () => {
    const videos = [makeVideo("C:\\Videos\\a.mp4")];
    const { unmount } = renderHook(() => useAnalysisRows(videos));

    await act(async () => {
      await flushPromises();
    });
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(1);

    act(() => {
      eventHandler?.();
    });

    unmount();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await flushPromises();
    });
    expect(appBackend.GetAnalysisRows).toHaveBeenCalledTimes(1);
  });
});
