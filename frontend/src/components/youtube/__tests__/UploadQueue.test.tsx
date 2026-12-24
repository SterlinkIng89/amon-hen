import { render, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import UploadQueue, {
  QueueItem,
  UploadProgressEvent,
} from "../UploadQueue";
import { useAppStore } from "../../../store/useAppStore";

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
    title: `Video ${id}`,
    description: "",
    privacy: "unlisted",
    status,
    progress: 0,
    ...overrides,
  };
}

describe("UploadQueue concurrent event handling", () => {
  beforeEach(() => {
    eventHandlers.clear();
    vi.clearAllMocks();
    useAppStore.setState({
      queue: [],
      queueRunning: true,
      batchProgress: { kind: "idle" },
    });
    useAppStore.getState().setQueue([]);
  });

  function mountQueue() {
    const { queue, queueRunning, setQueue, setQueueRunning } =
      useAppStore.getState();
    return render(
      <UploadQueue
        queue={queue}
        running={queueRunning}
        onUpdateQueue={setQueue}
        onSetRunning={setQueueRunning}
      />,
    );
  }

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

  it("reads the latest store queue when scheduling the next pending item on done", () => {
    useAppStore.setState({
      queue: [
        makeItem("a", "uploading", { progress: 60, bytesUploaded: 60, totalBytes: 100 }),
        makeItem("b", "uploading", { progress: 60, bytesUploaded: 60, totalBytes: 100 }),
        makeItem("c", "uploading", { progress: 90, bytesUploaded: 90, totalBytes: 100 }),
        makeItem("d", "pending", { progress: 0 }),
      ],
      queueRunning: true,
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
