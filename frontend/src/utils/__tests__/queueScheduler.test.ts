import { describe, it, expect, vi } from "vitest";
import type { QueueItem } from "../../components/youtube/UploadQueue";
import {
  dispatchQueueUploads,
  getPendingItemsToStart,
  getQueueModePreview,
  getQueueStartActionLabel,
} from "../queueScheduler";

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

describe("queueScheduler", () => {
  it("starts only the first pending video in sequential mode when idle", () => {
    const queue = [
      makeItem("a"),
      makeItem("b"),
      makeItem("c"),
      makeItem("d"),
    ];

    expect(
      getPendingItemsToStart(queue, "sequential", true).map((i) => i.id),
    ).toEqual(["a"]);
  });

  it("waits for active uploads to finish in sequential mode", () => {
    const queue = [
      makeItem("a", "uploading"),
      makeItem("b"),
      makeItem("c"),
      makeItem("d"),
    ];

    expect(getPendingItemsToStart(queue, "sequential", true)).toEqual([]);
  });

  it("dispatches all four eligible pending videos in all-at-once mode", () => {
    const queue = [
      makeItem("a"),
      makeItem("b"),
      makeItem("c"),
      makeItem("d"),
      makeItem("done-1", "done"),
      makeItem("err-1", "error"),
      makeItem("int-1", "interrupted"),
    ];

    expect(
      getPendingItemsToStart(queue, "all-at-once", true).map((i) => i.id),
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("never dispatches when paused", () => {
    const queue = [makeItem("a"), makeItem("b"), makeItem("c"), makeItem("d")];
    expect(getPendingItemsToStart(queue, "sequential", false)).toEqual([]);
    expect(getPendingItemsToStart(queue, "all-at-once", false)).toEqual([]);
  });

  it("marks items uploading before calling startUpload to prevent duplicate dispatches", () => {
    const queue = [makeItem("a"), makeItem("b"), makeItem("c"), makeItem("d")];
    const order: string[] = [];
    const onUpdateQueue = vi.fn(() => {
      order.push("update");
    });
    const startUpload = vi.fn((item: QueueItem) => {
      order.push(`start:${item.id}`);
    });

    const next = dispatchQueueUploads({
      queue,
      mode: "all-at-once",
      running: true,
      onUpdateQueue,
      onSetRunning: vi.fn(),
      startUpload,
    });

    expect(order).toEqual(["update", "start:a", "start:b", "start:c", "start:d"]);
    expect(next.every((i) => i.status === "uploading")).toBe(true);
  });

  it("stops running when no pending or active items remain", () => {
    const onSetRunning = vi.fn();
    dispatchQueueUploads({
      queue: [makeItem("a", "done"), makeItem("b", "error")],
      mode: "sequential",
      running: true,
      onUpdateQueue: vi.fn(),
      onSetRunning,
      startUpload: vi.fn(),
    });

    expect(onSetRunning).toHaveBeenCalledWith(false);
  });

  it("produces clear previews and action labels for both modes", () => {
    const fourPending = [
      makeItem("a"),
      makeItem("b"),
      makeItem("c"),
      makeItem("d"),
    ];

    expect(getQueueStartActionLabel(4, 0, "sequential")).toBe("Start queue");
    expect(getQueueStartActionLabel(4, 0, "all-at-once")).toBe("Start all 4");
    expect(getQueueStartActionLabel(3, 1, "sequential")).toBe("Resume queue");
    expect(getQueueStartActionLabel(3, 1, "all-at-once")).toBe("Resume all 3");

    expect(getQueueModePreview(fourPending, "sequential", false)).toBe(
      "A starts first. B is next. The queue advances automatically.",
    );
    expect(getQueueModePreview(fourPending, "all-at-once", false)).toBe(
      "4 uploads will start together and share bandwidth. They may finish in any order.",
    );

    const pausedWithActive = [
      makeItem("a", "uploading"),
      makeItem("b"),
      makeItem("c"),
      makeItem("d"),
    ];
    expect(getQueueModePreview(pausedWithActive, "sequential", false)).toMatch(
      /On resume, waits for 1 active transfer to finish, then starts B\./,
    );
    expect(getQueueModePreview(pausedWithActive, "all-at-once", false)).toMatch(
      /On resume, 3 waiting uploads will start together/,
    );
  });
});
