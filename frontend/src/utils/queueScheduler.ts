import type { QueueItem } from "../components/youtube/UploadQueue";

export type QueueStartMode = "sequential" | "all-at-once";

export const DEFAULT_QUEUE_START_MODE: QueueStartMode = "sequential";

export function isQueueStartMode(value: unknown): value is QueueStartMode {
  return value === "sequential" || value === "all-at-once";
}

export function isActiveUploadStatus(status: QueueItem["status"]): boolean {
  return status === "uploading" || status === "processing";
}

export function getPendingItemsToStart(
  queue: readonly QueueItem[],
  mode: QueueStartMode,
  running: boolean,
): QueueItem[] {
  if (!running) return [];

  const pendingItems = queue.filter((item) => item.status === "pending");
  if (pendingItems.length === 0) return [];

  if (mode === "all-at-once") {
    return pendingItems;
  }

  const hasActiveUpload = queue.some((item) =>
    isActiveUploadStatus(item.status),
  );
  if (hasActiveUpload) return [];

  return pendingItems.slice(0, 1);
}

function getItemDisplayName(item: QueueItem): string {
  return item.title.trim() || item.videoName;
}

export function getQueueStartActionLabel(
  pendingCount: number,
  activeCount: number,
  mode: QueueStartMode,
): string {
  const verb = activeCount > 0 ? "Resume" : "Start";
  if (mode === "all-at-once") {
    return pendingCount > 0 ? `${verb} all ${pendingCount}` : `${verb} all`;
  }
  return `${verb} queue`;
}

export function getQueueModeLabel(mode: QueueStartMode): string {
  return mode === "all-at-once" ? "All at once" : "One at a time";
}

export function getQueueModePreview(
  queue: readonly QueueItem[],
  mode: QueueStartMode,
  running: boolean,
): string {
  const pendingItems = queue.filter((item) => item.status === "pending");
  const activeCount = queue.filter((item) =>
    isActiveUploadStatus(item.status),
  ).length;
  const pendingCount = pendingItems.length;

  if (running) {
    if (mode === "sequential") {
      if (pendingCount === 0) {
        return "No videos waiting. The queue stops when active transfers finish.";
      }
      const nextName = getItemDisplayName(pendingItems[0]);
      if (activeCount > 0) {
        return `${nextName} is next after the active transfer finishes.`;
      }
      return `${nextName} starts next. The queue advances automatically.`;
    }

    if (pendingCount === 0) {
      return "All pending uploads have started. They may finish in any order.";
    }
    return `${pendingCount} waiting ${pendingCount === 1 ? "upload" : "uploads"} will start together.`;
  }

  if (pendingCount === 0) {
    return activeCount > 0
      ? "Current transfers continue. Add videos to queue more uploads."
      : "No pending videos waiting to start.";
  }

  if (mode === "sequential") {
    const firstName = getItemDisplayName(pendingItems[0]);
    if (activeCount > 0) {
      return `On resume, waits for ${activeCount} active ${activeCount === 1 ? "transfer" : "transfers"} to finish, then starts ${firstName}.`;
    }
    if (pendingCount === 1) {
      return `${firstName} starts first. The queue stops when it finishes.`;
    }
    const secondName = getItemDisplayName(pendingItems[1]);
    return `${firstName} starts first. ${secondName} is next. The queue advances automatically.`;
  }

  if (activeCount > 0) {
    return `On resume, ${pendingCount} waiting ${pendingCount === 1 ? "upload" : "uploads"} will start together while current transfers continue.`;
  }
  if (pendingCount === 1) {
    return "1 upload will start immediately.";
  }
  return `${pendingCount} uploads will start together and share bandwidth. They may finish in any order.`;
}

export interface DispatchQueueUploadsOptions {
  queue: readonly QueueItem[];
  mode: QueueStartMode;
  running: boolean;
  onUpdateQueue: (queue: QueueItem[]) => void;
  onSetRunning: (running: boolean) => void;
  startUpload: (item: QueueItem) => void;
  logEvent?: (message: string) => void;
}

export function dispatchQueueUploads({
  queue,
  mode,
  running,
  onUpdateQueue,
  onSetRunning,
  startUpload,
  logEvent,
}: DispatchQueueUploadsOptions): QueueItem[] {
  if (!running) {
    return [...queue];
  }

  const pendingItems = queue.filter((item) => item.status === "pending");
  const activeCount = queue.filter((item) =>
    isActiveUploadStatus(item.status),
  ).length;

  if (pendingItems.length === 0 && activeCount === 0) {
    logEvent?.("[Queue] Queue completely finished. All uploads done.");
    onSetRunning(false);
    return [...queue];
  }

  const itemsToStart = getPendingItemsToStart(queue, mode, running);
  if (itemsToStart.length === 0) {
    return [...queue];
  }

  const startIds = new Set(itemsToStart.map((item) => item.id));
  const startedAt = Date.now();
  const updatedQueue = queue.map((item) =>
    startIds.has(item.id)
      ? {
          ...item,
          status: "uploading" as const,
          startedAt,
        }
      : item,
  );

  // Mark items as uploading before invoking async transport calls to prevent duplicate dispatches.
  onUpdateQueue(updatedQueue);

  for (const item of itemsToStart) {
    logEvent?.(`[Queue] Initiating upload for: '${item.title}'`);
    startUpload(item);
  }

  return updatedQueue;
}
