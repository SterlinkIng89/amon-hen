/**
 * UploadQueue — Logic-only component (no UI rendered).
 *
 * Listens to backend WebSocket events (youtube:progress, youtube:done, youtube:error)
 * and drives the queue state. The actual queue UI lives in pages/QueuePage.tsx.
 */
import { useEffect, useRef } from "react";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import {
  UploadToYouTube,
  ShowUploadNotification,
  LogFrontendEvent,
} from "../../../wailsjs/go/backend/App";
import {
  dispatchQueueUploads,
  isActiveUploadStatus,
  type QueueStartMode,
} from "../../utils/queueScheduler";
import { useAppStore } from "../../store/useAppStore";
import { useUploadTaskbar } from "../../hooks/useUploadTaskbar";

export interface UploadProgressEvent {
  path: string;
  percent: number;
  speed?: number;
  bytesUploaded: number;
  totalBytes: number;
}

export interface QueueItem {
  id: string;
  videoPath: string;
  videoName: string;
  size: number;
  title: string;
  description: string;
  privacy: "public" | "unlisted" | "private";
  status: "pending" | "uploading" | "processing" | "done" | "error" | "interrupted";
  progress: number;
  bytesUploaded?: number;
  totalBytes?: number;
  playlistId?: string;
  gameTag?: string;
  episode?: number;
  thumbnailPath?: string;
  error?: string;
  url?: string;
  uploadSpeed?: number;
  startedAt?: number; // ms timestamp when upload began
  completedAt?: number; // ms timestamp when upload finished
  resumable?: boolean;
  resumedFrom?: number;
}

interface Props {
  queue: QueueItem[];
  running: boolean;
  queueMode?: QueueStartMode;
  onUpdateQueue: (queue: QueueItem[]) => void;
  onSetRunning: (r: boolean) => void;
  onUploadDone?: () => void;
  /** Called when processQueue needs to start new uploads */
  onStartUpload?: (item: QueueItem) => void;
}

export function startYouTubeUpload(item: QueueItem) {
  UploadToYouTube(
    item.videoPath,
    item.title,
    item.description,
    item.privacy,
    item.playlistId || "",
    item.gameTag || "",
    item.episode || 0,
    item.thumbnailPath || "",
  ).catch(() => {});
}

export default function UploadQueue({
  queue,
  running,
  queueMode,
  onUpdateQueue,
  onSetRunning,
  onUploadDone,
}: Props) {
  const { batchProgress } = useAppStore();
  useUploadTaskbar(batchProgress);

  const queueRef = useRef(queue);
  const runningRef = useRef(running);
  const prevRunningRef = useRef(running);
  const modePropRef = useRef<QueueStartMode | undefined>(queueMode);
  const onUploadDoneRef = useRef(onUploadDone);
  onUploadDoneRef.current = onUploadDone;
  const onUpdateQueueRef = useRef(onUpdateQueue);
  onUpdateQueueRef.current = onUpdateQueue;
  const onSetRunningRef = useRef(onSetRunning);
  onSetRunningRef.current = onSetRunning;

  queueRef.current = queue;
  runningRef.current = running;
  modePropRef.current = queueMode;

  const getLatestQueue = (): QueueItem[] => {
    const storeQueue = useAppStore.getState().queue;
    return storeQueue.length > 0 || queueRef.current.length === 0
      ? storeQueue
      : queueRef.current;
  };

  const getLatestMode = (): QueueStartMode =>
    modePropRef.current ?? useAppStore.getState().queueStartMode;

  const getLatestRunning = (): boolean => useAppStore.getState().queueRunning;

  const processQueue = (currentQueue: QueueItem[]) => {
    const updated = dispatchQueueUploads({
      queue: currentQueue,
      mode: getLatestMode(),
      running: getLatestRunning(),
      onUpdateQueue: (next) => {
        queueRef.current = next;
        onUpdateQueueRef.current(next);
      },
      onSetRunning: (nextRunning) => {
        runningRef.current = nextRunning;
        onSetRunningRef.current(nextRunning);
      },
      startUpload: startYouTubeUpload,
      logEvent: LogFrontendEvent,
    });
    queueRef.current = updated;
  };

  useEffect(() => {
    const advanceAfterEvent = (
      updated: QueueItem[],
      idleMessage?: string,
      logRemaining = false,
    ) => {
      const stillActive = updated.filter(
        (i) => isActiveUploadStatus(i.status) || i.status === "pending",
      ).length;
      if (stillActive === 0) {
        if (idleMessage) {
          LogFrontendEvent(idleMessage);
        }
        runningRef.current = false;
        onSetRunningRef.current(false);
      } else {
        if (logRemaining) {
          LogFrontendEvent(`[Queue] Videos remaining in queue: ${stillActive}`);
        }
        processQueue(updated);
      }
    };

    const unsub1 = EventsOn(
      "youtube:progress",
      (data: UploadProgressEvent) => {
        const latestQueue = getLatestQueue();
        const currentItem = latestQueue.find(
          (item) => item.videoPath === data.path,
        );
        if (!currentItem || currentItem.status === "done") {
          return;
        }

        const hasTotal = typeof data.totalBytes === "number" && data.totalBytes > 0;
        const nextTotal = hasTotal
          ? data.totalBytes
          : currentItem.totalBytes ?? currentItem.size;
        const hasUploaded = typeof data.bytesUploaded === "number" && data.bytesUploaded >= 0;
        const rawUploaded = hasUploaded ? data.bytesUploaded : currentItem.bytesUploaded;
        const nextUploaded =
          rawUploaded !== undefined
            ? nextTotal > 0
              ? Math.min(Math.max(rawUploaded, 0), nextTotal)
              : Math.max(rawUploaded, 0)
            : undefined;

        if (currentItem.status === "uploading") {
          if (
            nextUploaded !== undefined &&
            currentItem.bytesUploaded !== undefined &&
            nextUploaded < currentItem.bytesUploaded
          ) {
            return;
          }
          if (
            currentItem.progress === data.percent &&
            currentItem.uploadSpeed === data.speed &&
            currentItem.bytesUploaded === nextUploaded &&
            currentItem.totalBytes === nextTotal
          ) {
            return;
          }
        }

        const updated = latestQueue.map((item) =>
          item.videoPath === data.path
            ? {
                ...item,
                status: "uploading" as const,
                progress: data.percent,
                uploadSpeed: data.speed,
                ...(nextUploaded !== undefined ? { bytesUploaded: nextUploaded } : {}),
                ...(nextTotal > 0 ? { totalBytes: nextTotal } : {}),
              }
            : item,
        );
        queueRef.current = updated;
        onUpdateQueueRef.current(updated);
      },
    );

    const unsub2 = EventsOn(
      "youtube:done",
      (data: { path: string; url: string }) => {
        const latestQueue = getLatestQueue();
        const doneItem = latestQueue.find(
          (i) => i.videoPath === data.path,
        );
        const updated = latestQueue.map((item) => {
          if (item.videoPath !== data.path) return item;
          const resolvedTotal = item.totalBytes ?? item.size;
          return {
            ...item,
            status: "done" as const,
            progress: 100,
            ...(resolvedTotal > 0
              ? { bytesUploaded: resolvedTotal, totalBytes: resolvedTotal }
              : {}),
            url: data.url,
            completedAt: Date.now(),
          };
        });
        queueRef.current = updated;
        onUpdateQueueRef.current(updated);
        const videoTitle = doneItem?.title || doneItem?.videoName || "Video";
        ShowUploadNotification("Upload complete!", videoTitle).catch(() => {});

        onUploadDoneRef.current?.();
        advanceAfterEvent(
          updated,
          `[Queue] Queue completely finished after '${videoTitle}'.`,
          true,
        );
      },
    );

    const unsub3 = EventsOn(
      "youtube:error",
      (data: { path: string; message: string }) => {
        const latestQueue = getLatestQueue();
        const updated = latestQueue.map((item) =>
          item.videoPath === data.path
            ? {
                ...item,
                status:
                  item.status === "interrupted"
                    ? ("interrupted" as const)
                    : ("error" as const),
                error: data.message,
              }
            : item,
        );
        queueRef.current = updated;
        onUpdateQueueRef.current(updated);

        advanceAfterEvent(
          updated,
          "[Queue] Queue completely finished with errors on last item.",
          true,
        );
      },
    );

    const unsub4 = EventsOn(
      "youtube:interrupted",
      (data: { path: string; bytesUploaded: number; totalBytes: number }) => {
        const latestQueue = getLatestQueue();
        const pct =
          data.totalBytes > 0
            ? Math.round((data.bytesUploaded / data.totalBytes) * 100)
            : 0;
        const updated = latestQueue.map((item) =>
          item.videoPath === data.path
            ? {
                ...item,
                status: "interrupted" as const,
                progress: pct,
                bytesUploaded: data.bytesUploaded,
                totalBytes: data.totalBytes,
                resumable: true,
                resumedFrom: data.bytesUploaded,
                uploadSpeed: undefined,
              }
            : item,
        );
        queueRef.current = updated;
        onUpdateQueueRef.current(updated);

        advanceAfterEvent(
          updated,
          "[Queue] Active uploads interrupted or paused.",
        );
      },
    );

    const unsub5 = EventsOn(
      "youtube:session-expired",
      (data: { path: string; message: string }) => {
        const latestQueue = getLatestQueue();
        const updated = latestQueue.map((item) =>
          item.videoPath === data.path
            ? {
                ...item,
                status: "error" as const,
                error: data.message || "Upload session expired",
                resumable: false,
                uploadSpeed: undefined,
              }
            : item,
        );
        queueRef.current = updated;
        onUpdateQueueRef.current(updated);

        advanceAfterEvent(updated);
      },
    );

    return () => {
      unsub1();
      unsub2();
      unsub3();
      unsub4();
      unsub5();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track manual start/stop of the queue via the running prop
  useEffect(() => {
    if (running && !prevRunningRef.current) {
      LogFrontendEvent(
        `[Queue] Queue started manually (Total items: ${queueRef.current.length})`,
      );
    } else if (!running && prevRunningRef.current) {
      LogFrontendEvent("[Queue] Queue paused or stopped manually");
    }
    prevRunningRef.current = running;
  }, [running]);

  // This component renders nothing — it's purely a logic/event driver
  return null;
}
