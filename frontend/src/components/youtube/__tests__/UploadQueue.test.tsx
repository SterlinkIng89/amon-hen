import { render, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import UploadQueue, {
  QueueItem,
  UploadProgressEvent,
} from "../UploadQueue";
import { useAppStore } from "../../../store/useAppStore";
import { dispatchQueueUploads } from "../../../utils/queueScheduler";

type EventCallback = (data: unknown) => void;
const eventHandlers = new Map<string, EventCallback[]>();

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn((event: string, cb: EventCallback) => {
    const existing = eventHandlers.get(event) ?? [];
    existing.push(cb);
    eventHandlers.set(event, existing);
    return () => {
      eventHandlers.set(
        event,
        (eventHandlers.get(event) ?? []).filter((fn) => fn !== cb),
      );
    };
  }),
  EventsOff: vi.fn(),
}));

const mockUploadToYouTube = vi.fn().mockResolvedValue(undefined);
const mockSetTrayUploadProgress = vi.fn().mockResolvedValue(undefined);
vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UploadToYouTube: (...args: unknown[]) => mockUploadToYouTube(...args),
  ShowUploadNotification: vi.fn().mockResolvedValue(undefined),
  SetTrayUploadProgress: (...args: unknown[]) =>
    mockSetTrayUploadProgress(...args),
  CancelUpload: vi.fn().mockResolvedValue(undefined),
  LogFrontendEvent: vi.fn().mockResolvedValue(undefined),
}));

function emit(event: string, payload: unknown) {
  const handlers = eventHandlers.get(event) ?? [];
  for (const fn of handlers) {
    fn(payload);
  }
}

function makeItem(
  id: string,
  status: QueueItem["status"] = "uploading",
  overrides: Partial<QueueItem> = {},
): QueueItem {
  return {
    id,
    videoPath: `/videos/${id}.mp4`,
    videoName: `${id}.mp4`,
    size: 100,
    title: id.toUpperCase(),
    description: "",
    privacy: "unlisted",
    status,
    progress: 0,
    ...overrides,
  };
}

function mountQueue() {
  const { queue, queueRunning, queueStartMode, setQueue, setQueueRunning } =
    useAppStore.getState();
  return render(
    <UploadQueue
      queue={queue}
      running={queueRunning}
      queueMode={queueStartMode}
      onUpdateQueue={setQueue}
      onSetRunning={setQueueRunning}
    />,
  );
}

describe("UploadQueue concurrent event handling", () => {
  beforeEach(() => {
    eventHandlers.clear();
    vi.clearAllMocks();
    useAppStore.setState({
      queue: [],
      queueRunning: true,
      queueStartMode: "sequential",
      batchProgress: { kind: "idle" },
    });
    useAppStore.getState().setQueue([]);
  });

  it("preserves both concurrent progress callbacks fired before React re-renders", () => {
    useAppStore.setState({
      queue: [makeItem("a"), makeItem("b")],
      queueRunning: true,
    });
    mountQueue();

    act(() => {
      const eventA: UploadProgressEvent = {
        path: "/videos/a.mp4",
        percent: 60,
        speed: 1024,
        bytesUploaded: 60,
        totalBytes: 100,
      };
      const eventB: UploadProgressEvent = {
        path: "/videos/b.mp4",
        percent: 90,
        speed: 2048,
        bytesUploaded: 90,
        totalBytes: 100,
      };
      emit("youtube:progress", eventA);
      emit("youtube:progress", eventB);
    });

    const latest = useAppStore.getState().queue;
    expect(latest.find((i) => i.id === "a")).toMatchObject({
      progress: 60,
      bytesUploaded: 60,
      totalBytes: 100,
    });
    expect(latest.find((i) => i.id === "b")).toMatchObject({
      progress: 90,
      bytesUploaded: 90,
      totalBytes: 100,
    });
  });

  it("updates when bytesUploaded changes even if percent and speed match", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "uploading", {
          progress: 50,
          uploadSpeed: 100,
          bytesUploaded: 500,
          totalBytes: 1000,
        }),
      ],
      queueRunning: true,
    });
    mountQueue();

    act(() => {
      emit("youtube:progress", {
        path: "/videos/a.mp4",
        percent: 50,
        speed: 100,
        bytesUploaded: 509,
        totalBytes: 1000,
      } satisfies UploadProgressEvent);
    });

    expect(useAppStore.getState().queue[0]).toMatchObject({
      bytesUploaded: 509,
      totalBytes: 1000,
    });
  });

  it("ignores stale progress events arriving after completion", () => {
    useAppStore.setState({
      queue: [makeItem("a", "uploading", { progress: 80, bytesUploaded: 80, totalBytes: 100 })],
      queueRunning: true,
    });
    mountQueue();

    act(() => {
      emit("youtube:done", { path: "/videos/a.mp4", url: "https://youtu.be/abc" });
      emit("youtube:progress", {
        path: "/videos/a.mp4",
        percent: 95,
        speed: 500,
        bytesUploaded: 95,
        totalBytes: 100,
      } satisfies UploadProgressEvent);
    });

    const item = useAppStore.getState().queue[0];
    expect(item.status).toBe("done");
    expect(item.progress).toBe(100);
    expect(item.bytesUploaded).toBe(100);
  });

  it("ignores late lower byte offsets within the same uploading attempt", () => {
    useAppStore.setState({
      queue: [makeItem("a", "uploading", { progress: 60, bytesUploaded: 60, totalBytes: 100 })],
      queueRunning: true,
    });
    mountQueue();

    act(() => {
      emit("youtube:progress", {
        path: "/videos/a.mp4",
        percent: 45,
        speed: 100,
        bytesUploaded: 45,
        totalBytes: 100,
      } satisfies UploadProgressEvent);
    });

    const item = useAppStore.getState().queue[0];
    expect(item.progress).toBe(60);
    expect(item.bytesUploaded).toBe(60);
  });

  it("accepts the server resume offset when transitioning from interrupted or pending", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "interrupted", {
          progress: 50,
          bytesUploaded: 50,
          totalBytes: 100,
          resumable: true,
          resumedFrom: 50,
        }),
      ],
      queueRunning: true,
    });
    mountQueue();

    act(() => {
      emit("youtube:progress", {
        path: "/videos/a.mp4",
        percent: 40,
        speed: 0,
        bytesUploaded: 40,
        totalBytes: 100,
      } satisfies UploadProgressEvent);
    });

    const item = useAppStore.getState().queue[0];
    expect(item.status).toBe("uploading");
    expect(item.progress).toBe(40);
    expect(item.bytesUploaded).toBe(40);
    expect(item.totalBytes).toBe(100);
  });

  it("accepts offset from zero after an explicit restart", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "pending", {
          progress: 0,
          bytesUploaded: undefined,
          totalBytes: undefined,
        }),
      ],
      queueRunning: true,
    });
    mountQueue();

    act(() => {
      emit("youtube:progress", {
        path: "/videos/a.mp4",
        percent: 5,
        speed: 100,
        bytesUploaded: 5,
        totalBytes: 100,
      } satisfies UploadProgressEvent);
    });

    expect(useAppStore.getState().queue[0]).toMatchObject({
      status: "uploading",
      progress: 5,
      bytesUploaded: 5,
      totalBytes: 100,
    });
  });

  it("reads the latest store queue when scheduling the next pending item on done in all-at-once mode", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "uploading", { progress: 60, bytesUploaded: 60, totalBytes: 100 }),
        makeItem("b", "uploading", { progress: 60, bytesUploaded: 60, totalBytes: 100 }),
        makeItem("c", "uploading", { progress: 90, bytesUploaded: 90, totalBytes: 100 }),
        makeItem("d", "pending", { progress: 0 }),
      ],
      queueRunning: true,
      queueStartMode: "all-at-once",
    });
    mountQueue();

    act(() => {
      emit("youtube:progress", {
        path: "/videos/a.mp4",
        percent: 65,
        speed: 100,
        bytesUploaded: 65,
        totalBytes: 100,
      } satisfies UploadProgressEvent);
      emit("youtube:done", { path: "/videos/c.mp4", url: "https://youtu.be/c" });
    });

    const latest = useAppStore.getState().queue;
    expect(latest.find((i) => i.id === "a")?.bytesUploaded).toBe(65);
    expect(latest.find((i) => i.id === "c")?.status).toBe("done");
    expect(latest.find((i) => i.id === "d")?.status).toBe("uploading");
    expect(mockUploadToYouTube).toHaveBeenCalledTimes(1);
  });

  it("drives taskbar from byte-weighted batchProgress through #430 fixture with failure and one final clear", async () => {
    const MB = 1024 * 1024;
    useAppStore.setState({ queueStartMode: "all-at-once", queueRunning: true });
    useAppStore.getState().setQueue([
      makeItem("a", "uploading", {
        size: 100 * MB,
        progress: 60,
        bytesUploaded: 60 * MB,
        totalBytes: 100 * MB,
      }),
      makeItem("b", "uploading", {
        size: 100 * MB,
        progress: 60,
        bytesUploaded: 60 * MB,
        totalBytes: 100 * MB,
      }),
      makeItem("c", "uploading", {
        size: 100 * MB,
        progress: 90,
        bytesUploaded: 90 * MB,
        totalBytes: 100 * MB,
      }),
      makeItem("d", "pending", {
        size: 100 * MB,
        progress: 0,
      }),
    ]);

    mountQueue();
    await act(async () => {});

    // 210 / 400 MB = 52%
    expect(mockSetTrayUploadProgress.mock.calls.map(([p]) => p)).toEqual([52]);

    // Finish c (100/100) and start d at 0 => 220 / 400 MB = 55% (no clear while peers remain)
    await act(async () => {
      emit("youtube:done", { path: "/videos/c.mp4", url: "https://youtu.be/c" });
    });
    expect(mockSetTrayUploadProgress.mock.calls.map(([p]) => p)).toEqual([52, 55]);

    // Fail b while a and d remain active: c(100) + a(60) + d(0) = 160 / 300 MB = 53%
    await act(async () => {
      emit("youtube:error", { path: "/videos/b.mp4", message: "network drop" });
    });
    expect(mockSetTrayUploadProgress.mock.calls.map(([p]) => p)).toEqual([52, 55, 53]);
    expect(mockSetTrayUploadProgress).not.toHaveBeenCalledWith(-1);

    // Finish remaining active peers => one final clear (-1)
    await act(async () => {
      emit("youtube:done", { path: "/videos/a.mp4", url: "https://youtu.be/a" });
    });
    expect(mockSetTrayUploadProgress).not.toHaveBeenCalledWith(-1);

    await act(async () => {
      emit("youtube:done", { path: "/videos/d.mp4", url: "https://youtu.be/d" });
    });

    const calls = mockSetTrayUploadProgress.mock.calls.map(([p]) => p);
    expect(calls[calls.length - 1]).toBe(-1);
    expect(calls.filter((p) => p === -1)).toHaveLength(1);
    expect(calls).not.toContain(90);
    expect(calls).not.toContain(100);
  });

  it("does not clear taskbar when one upload is interrupted or session-expired while peers are active", async () => {
    const MB = 1024 * 1024;
    useAppStore.getState().setQueue([
      makeItem("a", "uploading", {
        size: 100 * MB,
        progress: 50,
        bytesUploaded: 50 * MB,
        totalBytes: 100 * MB,
      }),
      makeItem("b", "uploading", {
        size: 100 * MB,
        progress: 50,
        bytesUploaded: 50 * MB,
        totalBytes: 100 * MB,
      }),
      makeItem("c", "uploading", {
        size: 100 * MB,
        progress: 50,
        bytesUploaded: 50 * MB,
        totalBytes: 100 * MB,
      }),
    ]);

    mountQueue();
    await act(async () => {});
    expect(mockSetTrayUploadProgress.mock.calls.map(([p]) => p)).toEqual([50]);

    await act(async () => {
      emit("youtube:interrupted", {
        path: "/videos/b.mp4",
        bytesUploaded: 50 * MB,
        totalBytes: 100 * MB,
      });
    });
    await act(async () => {
      emit("youtube:session-expired", {
        path: "/videos/c.mp4",
        message: "expired",
      });
    });

    expect(mockSetTrayUploadProgress).not.toHaveBeenCalledWith(-1);
  });
});

describe("UploadQueue start modes", () => {
  beforeEach(() => {
    eventHandlers.clear();
    vi.clearAllMocks();
    useAppStore.setState({
      queue: [],
      queueRunning: false,
      queueStartMode: "sequential",
      batchProgress: { kind: "idle" },
    });
    useAppStore.getState().setQueue([]);
  });

  function startFromStore() {
    const state = useAppStore.getState();
    state.setQueueRunning(true);
    dispatchQueueUploads({
      queue: useAppStore.getState().queue,
      mode: state.queueStartMode,
      running: true,
      onUpdateQueue: state.setQueue,
      onSetRunning: state.setQueueRunning,
      startUpload: (item) => {
        mockUploadToYouTube(item.videoPath, item.title);
      },
    });
  }

  it("advances A, B, C, D one at a time and continues after a failure", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "pending"),
        makeItem("b", "pending"),
        makeItem("c", "pending"),
        makeItem("d", "pending"),
      ],
      queueStartMode: "sequential",
      queueRunning: false,
    });

    const view = mountQueue();
    act(() => {
      startFromStore();
      const s = useAppStore.getState();
      view.rerender(
        <UploadQueue
          queue={s.queue}
          running={s.queueRunning}
          queueMode={s.queueStartMode}
          onUpdateQueue={s.setQueue}
          onSetRunning={s.setQueueRunning}
        />,
      );
    });

    expect(mockUploadToYouTube.mock.calls.map(([p]) => p)).toEqual([
      "/videos/a.mp4",
    ]);

    act(() => {
      emit("youtube:done", { path: "/videos/a.mp4", url: "https://youtu.be/a" });
    });
    expect(mockUploadToYouTube.mock.calls.map(([p]) => p)).toEqual([
      "/videos/a.mp4",
      "/videos/b.mp4",
    ]);

    act(() => {
      emit("youtube:error", { path: "/videos/b.mp4", message: "Network error" });
    });
    expect(
      useAppStore.getState().queue.find((i) => i.id === "b")?.status,
    ).toBe("error");
    expect(mockUploadToYouTube.mock.calls.map(([p]) => p)).toEqual([
      "/videos/a.mp4",
      "/videos/b.mp4",
      "/videos/c.mp4",
    ]);

    act(() => {
      emit("youtube:done", { path: "/videos/c.mp4", url: "https://youtu.be/c" });
    });
    expect(mockUploadToYouTube.mock.calls.map(([p]) => p)).toEqual([
      "/videos/a.mp4",
      "/videos/b.mp4",
      "/videos/c.mp4",
      "/videos/d.mp4",
    ]);
  });

  it("starts C next when C is moved ahead of B while A uploads", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "uploading"),
        makeItem("b", "pending"),
        makeItem("c", "pending"),
        makeItem("d", "pending"),
      ],
      queueStartMode: "sequential",
      queueRunning: true,
    });

    const view = mountQueue();
    act(() => {
      useAppStore.setState({
        queue: [
          makeItem("a", "uploading"),
          makeItem("c", "pending"),
          makeItem("b", "pending"),
          makeItem("d", "pending"),
        ],
      });
      const s = useAppStore.getState();
      view.rerender(
        <UploadQueue
          queue={s.queue}
          running={s.queueRunning}
          queueMode={s.queueStartMode}
          onUpdateQueue={s.setQueue}
          onSetRunning={s.setQueueRunning}
        />,
      );
      emit("youtube:done", { path: "/videos/a.mp4", url: "https://youtu.be/a" });
    });

    expect(mockUploadToYouTube.mock.calls.map(([p]) => p)).toEqual([
      "/videos/c.mp4",
    ]);
  });

  it("dispatches all four pending videos in all-at-once mode without waiting at three", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "pending"),
        makeItem("b", "pending"),
        makeItem("c", "pending"),
        makeItem("d", "pending"),
      ],
      queueStartMode: "all-at-once",
      queueRunning: false,
    });

    const view = mountQueue();
    act(() => {
      startFromStore();
      const s = useAppStore.getState();
      view.rerender(
        <UploadQueue
          queue={s.queue}
          running={s.queueRunning}
          queueMode={s.queueStartMode}
          onUpdateQueue={s.setQueue}
          onSetRunning={s.setQueueRunning}
        />,
      );
    });

    expect(mockUploadToYouTube.mock.calls.map(([p]) => p)).toEqual([
      "/videos/a.mp4",
      "/videos/b.mp4",
      "/videos/c.mp4",
      "/videos/d.mp4",
    ]);

    act(() => {
      emit("youtube:done", { path: "/videos/d.mp4", url: "https://youtu.be/d" });
      emit("youtube:done", { path: "/videos/b.mp4", url: "https://youtu.be/b" });
    });
    expect(mockUploadToYouTube).toHaveBeenCalledTimes(4);
    expect(useAppStore.getState().queueRunning).toBe(true);
  });

  it("does not start new uploads when paused and waits for active transfer on sequential resume", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "uploading"),
        makeItem("b", "pending"),
        makeItem("c", "pending"),
        makeItem("d", "pending"),
      ],
      queueStartMode: "sequential",
      queueRunning: false,
    });

    const view = mountQueue();
    act(() => {
      emit("youtube:done", { path: "/videos/a.mp4", url: "https://youtu.be/a" });
    });
    expect(mockUploadToYouTube).not.toHaveBeenCalled();

    act(() => {
      useAppStore.setState({
        queue: [
          makeItem("a", "uploading"),
          makeItem("b", "pending"),
          makeItem("c", "pending"),
          makeItem("d", "pending"),
        ],
        queueRunning: true,
      });
      const s = useAppStore.getState();
      view.rerender(
        <UploadQueue
          queue={s.queue}
          running={s.queueRunning}
          queueMode={s.queueStartMode}
          onUpdateQueue={s.setQueue}
          onSetRunning={s.setQueueRunning}
        />,
      );
      startFromStore();
    });
    expect(mockUploadToYouTube).not.toHaveBeenCalled();
  });
});
