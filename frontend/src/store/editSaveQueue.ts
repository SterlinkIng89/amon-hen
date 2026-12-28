import { useSyncExternalStore } from "react";
import { CancelEditJob, SaveVideoEdit } from "../../wailsjs/go/backend/App";
import { backend } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import { invalidateEditedVideo } from "../hooks/useThumbnailQueue";
import { clearProgress } from "../utils/playbackProgress";
import { isEditProgressPayload, isQueueBlockingPath } from "../utils/editJobUtils";
import { canonicalizeScanPath } from "./pauseScanStore";
import { useAppStore } from "./useAppStore";

type EditStatus =
  | { readonly status: "waiting" }
  | { readonly status: "running"; readonly stage: string; readonly percent: number; readonly cancellable: boolean }
  | { readonly status: "failed"; readonly message: string; readonly preciseRequired: boolean };

export type QueuedEdit = EditStatus & {
  readonly id: string;
  readonly request: backend.EditRequest;
};

// Keep ownership outside the player so navigation never cancels a confirmed edit.
let jobs: readonly QueuedEdit[] = [];
let sequence = 0;
const listeners = new Set<() => void>();
const savedListeners = new Set<(result: backend.EditResult) => void>();

export function onBackgroundEditSaved(listener: (result: backend.EditResult) => void) {
  savedListeners.add(listener);
  return () => { savedListeners.delete(listener); };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useEditQueue() {
  return useSyncExternalStore(subscribe, () => jobs);
}

export function hasBackgroundEdit(path: string) {
  const key = canonicalizeScanPath(path);
  return jobs.some(job => canonicalizeScanPath(job.request.path) === key);
}

export function useHasBackgroundEdit(path: string) {
  return useSyncExternalStore(subscribe, () => hasBackgroundEdit(path));
}

function publish(next: readonly QueuedEdit[]) {
  jobs = next;
  for (const listener of listeners) listener();
}

function update(id: string, state: EditStatus) {
  publish(jobs.map(job => job.id === id ? { id, request: job.request, ...state } : job));
}

export function removeEdit(id: string) {
  publish(jobs.filter(job => job.id !== id || job.status === "running"));
}

export function enqueueEdit(request: backend.EditRequest) {
  if (hasBackgroundEdit(request.path)) return false;
  const id = "background-edit-" + Date.now() + "-" + ++sequence;
  publish([...jobs, { id, request, status: "waiting" }]);
  void startNext();
  return true;
}

export function retryEdit(id: string) {
  const job = jobs.find(item => item.id === id);
  if (job?.status !== "failed") return;
  removeEdit(id);
  enqueueEdit(backend.EditRequest.createFrom({
    ...job.request,
    mode: job.preciseRequired ? "precise" : job.request.mode,
  }));
}

export async function cancelEdit(id: string) {
  const job = jobs.find(item => item.id === id);
  if (job?.status === "waiting") return removeEdit(id);
  if (job?.status !== "running" || !job.cancellable) return;
  await CancelEditJob(id);
}

async function startNext() {
  if (jobs.some(job => job.status === "running")) return;
  const next = jobs.find(job => job.status === "waiting");
  if (!next) return;
  const { id, request } = next;
  update(id, { status: "running", stage: "Preparing", percent: 0, cancellable: false });
  let unsubscribe: (() => void) | undefined;
  let result: backend.EditResult | undefined;
  try {
    if (isQueueBlockingPath(useAppStore.getState().queue, request.path)) {
      throw new Error("Finish or remove the upload for this recording before retrying.");
    }
    unsubscribe = EventsOn("editor:progress", (event: unknown) => {
      if (!isEditProgressPayload(event) || event.jobId !== id ||
          event.path !== request.path || event.revision !== request.revision) return;
      update(id, {
        status: "running",
        stage: event.stage,
        percent: Math.max(0, Math.min(100, Math.round(event.percent))),
        cancellable: event.cancellable && event.stage !== "commit",
      });
    });
    result = await SaveVideoEdit(id, request);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/^context canceled$/i.test(message)) {
      update(id, {
        status: "failed", message,
        preciseRequired: request.mode === "fast" && /require\s+precise/i.test(message),
      });
    }
  } finally {
    unsubscribe?.();
  }

  // A UI refresh failure must never cause a committed cut to be retried.
  try {
    if (!result) return;
    invalidateEditedVideo(request.path);
    clearProgress(request.path);
    for (const listener of savedListeners) listener(result);
  } finally {
    publish(jobs.filter(job => job.id !== id || job.status === "failed"));
    void startNext();
  }
}
