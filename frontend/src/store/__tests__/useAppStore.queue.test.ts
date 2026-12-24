import { describe, it, expect, beforeEach } from "vitest";
import {
  useAppStore,
  mergeQueueItems,
  hasActiveOrCompletedQueueEntry,
} from "../useAppStore";
import type { QueueItem } from "../../components/youtube/UploadQueue";

function makeQueueItem(
  overrides: Partial<QueueItem> & Pick<QueueItem, "id" | "videoPath">,
): QueueItem {
  return {
    videoName: overrides.videoPath.split("/").pop() || "video.mp4",
    size: 1024,
    title: "Test Video",
    description: "",
    privacy: "unlisted",
    status: "pending",
    progress: 0,
    ...overrides,
  };
}

describe("useAppStore queue deduplication", () => {
  beforeEach(() => {
    useAppStore.setState({
      queue: [],
      queueRunning: false,
      queueAddedAt: 0,
      queueDoneAt: 0,
    });
  });

  it.each(["pending", "uploading", "processing", "done"] as const)(
    "skips adding a videoPath that already exists with status %s",
    (status) => {
      const existing = makeQueueItem({
        id: "existing-1",
        videoPath: "/videos/clip1.mp4",
        status,
        progress: status === "done" ? 100 : 42,
      });
      useAppStore.getState().setQueue([existing]);

      const duplicate = makeQueueItem({
        id: "new-2",
        videoPath: "/videos/clip1.mp4",
        status: "pending",
      });

      const added = useAppStore.getState().addToQueue([duplicate]);
      const state = useAppStore.getState();

      expect(added).toEqual([]);
      expect(state.queue).toHaveLength(1);
      expect(state.queue[0].id).toBe("existing-1");
      expect(state.queue[0].status).toBe(status);
      expect(state.queueAddedAt).toBe(0);
      expect(
        hasActiveOrCompletedQueueEntry(state.queue, "/videos/clip1.mp4"),
      ).toBe(true);
    },
  );

  it.each(["error", "interrupted"] as const)(
    "replaces an existing %s entry without creating a duplicate",
    (status) => {
      const failed = makeQueueItem({
        id: "failed-1",
        videoPath: "/videos/clip1.mp4",
        status,
        error: "network timeout",
      });
      useAppStore.getState().setQueue([failed]);

      const retryItem = makeQueueItem({
        id: "retry-2",
        videoPath: "/videos/clip1.mp4",
        status: "uploading",
      });

      const added = useAppStore.getState().addToQueue([retryItem]);
      const state = useAppStore.getState();

      expect(added).toEqual(["/videos/clip1.mp4"]);
      expect(state.queue).toHaveLength(1);
      expect(state.queue[0].id).toBe("retry-2");
      expect(state.queue[0].status).toBe("uploading");
      expect(state.queueAddedAt).toBeGreaterThan(0);
    },
  );

  it("deduplicates incoming batch items by videoPath", () => {
    const first = makeQueueItem({
      id: "batch-1",
      videoPath: "/videos/a.mp4",
      status: "pending",
    });
    const dupInBatch = makeQueueItem({
      id: "batch-1-dup",
      videoPath: "/videos/a.mp4",
      status: "pending",
    });
    const second = makeQueueItem({
      id: "batch-2",
      videoPath: "/videos/b.mp4",
      status: "pending",
    });

    const added = useAppStore
      .getState()
      .addToQueue([first, dupInBatch, second]);
    const state = useAppStore.getState();

    expect(added).toEqual(["/videos/a.mp4", "/videos/b.mp4"]);
    expect(state.queue).toHaveLength(2);
    expect(state.queue.map((i) => i.id)).toEqual(["batch-1", "batch-2"]);
  });

  it("supports prepending uploading items while preserving deduplication", () => {
    const pending = makeQueueItem({
      id: "p1",
      videoPath: "/videos/p1.mp4",
      status: "pending",
    });
    const uploading = makeQueueItem({
      id: "u1",
      videoPath: "/videos/u1.mp4",
      status: "uploading",
    });

    const { nextQueue, addedPaths } = mergeQueueItems(
      [pending],
      [uploading],
      "prepend",
    );

    expect(addedPaths).toEqual(["/videos/u1.mp4"]);
    expect(nextQueue.map((i) => i.id)).toEqual(["u1", "p1"]);
  });
});

describe("useAppStore batchProgress ledger", () => {
  const MB = 1024 * 1024;

  beforeEach(() => {
    useAppStore.setState({
      queue: [],
      queueRunning: false,
      queueAddedAt: 0,
      queueDoneAt: 0,
      batchProgress: { kind: "idle" },
    });
    useAppStore.getState().setQueue([]);
  });

  it("tracks the 4x100 MB fixture through slot replacement and clearing done rows", () => {
    const { setQueue } = useAppStore.getState();

    // Idle while only pending
    setQueue([
      makeQueueItem({ id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "pending" }),
      makeQueueItem({ id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "pending" }),
      makeQueueItem({ id: "c", videoPath: "/v/c.mp4", size: 100 * MB, status: "pending" }),
      makeQueueItem({ id: "d", videoPath: "/v/d.mp4", size: 100 * MB, status: "pending" }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "idle" });

    // Start 3 slots: 60, 60, 90 MB uploaded + 4th pending = 210/400 = 52%
    setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "uploading",
        progress: 60, bytesUploaded: 60 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "uploading",
        progress: 60, bytesUploaded: 60 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "c", videoPath: "/v/c.mp4", size: 100 * MB, status: "uploading",
        progress: 90, bytesUploaded: 90 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "d", videoPath: "/v/d.mp4", size: 100 * MB, status: "pending", progress: 0,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 52 });

    // Finish c (100/100) and start d at 0 = 220/400 = 55%
    setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "uploading",
        progress: 60, bytesUploaded: 60 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "uploading",
        progress: 60, bytesUploaded: 60 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "c", videoPath: "/v/c.mp4", size: 100 * MB, status: "done",
        progress: 100, bytesUploaded: 100 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "d", videoPath: "/v/d.mp4", size: 100 * MB, status: "uploading",
        progress: 0, bytesUploaded: 0, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 55 });

    // Clear done (c removed) -> retains done bytes: still 220/400 = 55%
    setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "uploading",
        progress: 60, bytesUploaded: 60 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "uploading",
        progress: 60, bytesUploaded: 60 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "d", videoPath: "/v/d.mp4", size: 100 * MB, status: "uploading",
        progress: 0, bytesUploaded: 0, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 55 });
  });

  it("weights unequal file sizes accurately (100 MB @ 90% + 900 MB @ 10% = 18%)", () => {
    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "small", videoPath: "/v/small.mp4", size: 100 * MB, status: "uploading",
        progress: 90, bytesUploaded: 90 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "large", videoPath: "/v/large.mp4", size: 900 * MB, status: "uploading",
        progress: 10, bytesUploaded: 90 * MB, totalBytes: 900 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 18 });
  });

  it("ignores old done/error history when a new batch starts", () => {
    useAppStore.getState().setQueue([
      makeQueueItem({ id: "old-done", videoPath: "/v/old1.mp4", size: 500 * MB, status: "done", progress: 100 }),
      makeQueueItem({ id: "old-err", videoPath: "/v/old2.mp4", size: 500 * MB, status: "error", progress: 50 }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "idle" });

    useAppStore.getState().setQueue([
      makeQueueItem({ id: "old-done", videoPath: "/v/old1.mp4", size: 500 * MB, status: "done", progress: 100 }),
      makeQueueItem({ id: "old-err", videoPath: "/v/old2.mp4", size: 500 * MB, status: "error", progress: 50 }),
      makeQueueItem({
        id: "new-1", videoPath: "/v/new1.mp4", size: 100 * MB, status: "uploading",
        progress: 20, bytesUploaded: 20 * MB, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 20 });
  });

  it("retains credit when paused/interrupted and caps at 99 until all succeed", () => {
    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "uploading",
        progress: 100, bytesUploaded: 100 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "uploading",
        progress: 50, bytesUploaded: 50 * MB, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 75 });

    // Pause b
    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "uploading",
        progress: 100, bytesUploaded: 100 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "interrupted",
        progress: 50, resumedFrom: 50 * MB, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 75 });

    // Both at 100% bytes but b still uploading -> capped at 99
    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "done",
        progress: 100, bytesUploaded: 100 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "uploading",
        progress: 100, bytesUploaded: 100 * MB, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 99 });

    // Both done -> complete 100
    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "done",
        progress: 100, bytesUploaded: 100 * MB, totalBytes: 100 * MB,
      }),
      makeQueueItem({
        id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "done",
        progress: 100, bytesUploaded: 100 * MB, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "complete", percent: 100 });
  });

  it("excludes failed entries and never announces success on error", () => {
    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "uploading",
        progress: 50, bytesUploaded: 50 * MB, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 50 });

    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "error",
        progress: 50, error: "Network failure",
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "idle" });
    expect(useAppStore.getState().queue[0].status).toBe("error");
  });

  it("includes new work added via addToQueue and supports direct uploads and fresh batches", () => {
    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "uploading",
        progress: 50, bytesUploaded: 50 * MB, totalBytes: 100 * MB,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 50 });

    useAppStore.getState().addToQueue([
      makeQueueItem({
        id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "pending", progress: 0,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 25 });

    // Complete first batch
    useAppStore.getState().setQueue([
      makeQueueItem({ id: "a", videoPath: "/v/a.mp4", size: 100 * MB, status: "done", progress: 100 }),
      makeQueueItem({ id: "b", videoPath: "/v/b.mp4", size: 100 * MB, status: "done", progress: 100 }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "complete", percent: 100 });

    // Start a fresh batch while old done items remain
    useAppStore.getState().addToQueue(
      [makeQueueItem({ id: "c", videoPath: "/v/c.mp4", size: 100 * MB, status: "uploading", progress: 10, bytesUploaded: 10 * MB, totalBytes: 100 * MB })],
      "prepend",
    );
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 10 });
  });

  it("holds previous verified percentage when total bytes are unknown", () => {
    useAppStore.getState().setQueue([
      makeQueueItem({
        id: "u", videoPath: "/v/u.mp4", size: 0, status: "uploading", progress: 0,
      }),
    ]);
    expect(useAppStore.getState().batchProgress).toEqual({ kind: "active", percent: 0 });
  });
});
