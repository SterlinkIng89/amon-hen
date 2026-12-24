import { render, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import UploadQueue, { QueueItem } from "../UploadQueue";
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
vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UploadToYouTube: (...args: unknown[]) => mockUploadToYouTube(...args),
  ShowUploadNotification: vi.fn().mockResolvedValue(undefined),
  SetTrayUploadProgress: vi.fn().mockResolvedValue(undefined),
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
  status: QueueItem["status"] = "pending",
  overrides: Partial<QueueItem> = {},
): QueueItem {
  return {
    id,
    videoPath: `/videos/${id}.mp4`,
    videoName: `${id}.mp4`,
    size: 1024,
    title: id.toUpperCase(),
    description: "",
    privacy: "unlisted",
    status,
    progress: 0,
    ...overrides,
  };
}

describe("UploadQueue start modes", () => {
  beforeEach(() => {
    eventHandlers.clear();
    vi.clearAllMocks();
    useAppStore.setState({
      queue: [],
      queueRunning: false,
      queueStartMode: "sequential",
    });
  });

  function mountQueue() {
    const state = useAppStore.getState();
    return render(
      <UploadQueue
        queue={state.queue}
        running={state.queueRunning}
        queueMode={state.queueStartMode}
        onUpdateQueue={state.setQueue}
        onSetRunning={state.setQueueRunning}
      />,
    );
  }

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
      queue: [makeItem("a"), makeItem("b"), makeItem("c"), makeItem("d")],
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

    // Failure on B keeps it visible as error and advances to C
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
        makeItem("b"),
        makeItem("c"),
        makeItem("d"),
      ],
      queueStartMode: "sequential",
      queueRunning: true,
    });

    const view = mountQueue();
    act(() => {
      useAppStore.setState({
        queue: [
          makeItem("a", "uploading"),
          makeItem("c"),
          makeItem("b"),
          makeItem("d"),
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
      queue: [makeItem("a"), makeItem("b"), makeItem("c"), makeItem("d")],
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

    // Unrestricted completion order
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
        makeItem("b"),
        makeItem("c"),
        makeItem("d"),
      ],
      queueStartMode: "sequential",
      queueRunning: false,
    });

    const view = mountQueue();
    act(() => {
      emit("youtube:done", { path: "/videos/a.mp4", url: "https://youtu.be/a" });
    });
    expect(mockUploadToYouTube).not.toHaveBeenCalled();

    // Resume while another item is active: must wait
    act(() => {
      useAppStore.setState({
        queue: [
          makeItem("a", "uploading"),
          makeItem("b"),
          makeItem("c"),
          makeItem("d"),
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
