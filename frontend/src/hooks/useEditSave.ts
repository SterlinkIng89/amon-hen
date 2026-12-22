import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CancelEditJob, SaveVideoEdit } from "../../wailsjs/go/backend/App";
import { backend } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import { useAppStore } from "../store/useAppStore";
import type { EditSaveMode } from "../components/video/editor/EditSaveDialog";
import type { EditPlan } from "../utils/videoEdits";

let saveJobCounter = 0;

function createSaveJobId(): string {
  saveJobCounter += 1;
  return `edit-save-${Date.now()}-${saveJobCounter}`;
}

interface EditProgressPayload {
  readonly jobId: string;
  readonly path: string;
  readonly revision: string;
  readonly stage: string;
  readonly percent: number;
  readonly cancellable: boolean;
}

export interface FrozenSaveRequest {
  readonly path: string;
  readonly revision: string;
  readonly plan: EditPlan;
  readonly pendingCount: number;
  readonly hasOriginal: boolean;
}

export type SaveState =
  | { readonly status: "idle" }
  | {
      readonly status: "saving";
      readonly jobId: string;
      readonly path: string;
      readonly revision: string;
      readonly mode: EditSaveMode;
      readonly stage: string;
      readonly percent: number;
      readonly cancellable: boolean;
    }
  | {
      readonly status: "error";
      readonly message: string;
      readonly preciseRequired: boolean;
      readonly lastRequest: FrozenSaveRequest;
      readonly lastMode: EditSaveMode;
    }
  | { readonly status: "saved" };

function isEditProgressPayload(value: unknown): value is EditProgressPayload {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.jobId === "string" &&
    typeof record.path === "string" &&
    typeof record.revision === "string" &&
    typeof record.stage === "string" &&
    typeof record.percent === "number" &&
    Number.isFinite(record.percent) &&
    typeof record.cancellable === "boolean"
  );
}

function isQueueBlockingPath(
  queue: readonly {
    readonly videoPath: string;
    readonly status: string;
    readonly resumable?: boolean;
  }[],
  targetPath: string,
): boolean {
  return queue.some(
    (item) =>
      item.videoPath === targetPath &&
      (item.status === "pending" ||
        item.status === "uploading" ||
        item.status === "processing" ||
        item.status === "interrupted" ||
        Boolean(item.resumable)),
  );
}

function getSaveErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim().length > 0) return err;
  return "Failed to save edited video.";
}

function isPreciseRequiredMessage(message: string): boolean {
  return /require\s+precise/i.test(message);
}

export interface UseEditSaveOptions {
  readonly path: string;
  readonly editSource: backend.EditSource | null;
  readonly inspectionError: string | null;
  readonly plan: EditPlan;
  readonly finalMs: number;
  readonly pendingCount: number;
  readonly stopPreview: () => void;
  readonly cancelScan: () => void;
  readonly onReleaseMedia?: () => void;
  readonly onReloadMedia?: (revision: string, changed: boolean) => void;
  readonly onSuccessReset: () => void;
  readonly onRefreshSource: () => void;
}

export function useEditSave({
  path,
  editSource,
  inspectionError,
  plan,
  finalMs,
  pendingCount,
  stopPreview,
  cancelScan,
  onReleaseMedia,
  onReloadMedia,
  onSuccessReset,
  onRefreshSource,
}: UseEditSaveOptions) {
  const { queue } = useAppStore();
  const [sourceKey, setSourceKey] = useState(path);
  const [frozenSave, setFrozenSave] = useState<FrozenSaveRequest | null>(null);
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" });
  const saveInFlightRef = useRef(false);
  const progressUnsubRef = useRef<(() => void) | null>(null);

  if (sourceKey !== path) {
    setSourceKey(path);
    setFrozenSave(null);
    setSaveState({ status: "idle" });
  }

  useEffect(() => {
    return () => {
      const unsub = progressUnsubRef.current;
      if (unsub) {
        progressUnsubRef.current = null;
        unsub();
      }
    };
  }, []);

  const blockedByQueue = useMemo(
    () => isQueueBlockingPath(queue, path),
    [queue, path],
  );

  const sourceReady =
    editSource !== null &&
    editSource.path === path &&
    editSource.revision.length > 0;

  const inspectionFailed = editSource === null && inspectionError !== null;
  const planStale =
    sourceReady && Math.round(editSource.durationMs) !== plan.durationMs;

  const saveBlockedReason = useMemo<string | null>(() => {
    if (blockedByQueue) {
      return "Cannot save while an active, pending, or resumable upload queue entry targets this video.";
    }
    if (plan.removed.length === 0) {
      return "Add at least one cut before saving.";
    }
    if (finalMs <= 0) {
      return "At least some footage must remain.";
    }
    if (inspectionFailed) {
      return "Source inspection failed. Retry loading metadata before saving.";
    }
    if (!sourceReady) {
      return "Waiting for source metadata before saving.";
    }
    if (planStale) {
      return "The edit plan is stale because source duration changed.";
    }
    return null;
  }, [
    blockedByQueue,
    finalMs,
    inspectionFailed,
    plan.removed.length,
    planStale,
    sourceReady,
  ]);

  const openDialog = useCallback(() => {
    if (
      saveBlockedReason ||
      !sourceReady ||
      !editSource ||
      saveInFlightRef.current
    ) {
      return;
    }
    stopPreview();
    setFrozenSave({
      path: editSource.path,
      revision: editSource.revision,
      plan: {
        durationMs: plan.durationMs,
        splits: [...plan.splits],
        removed: plan.removed.map((r) => ({ startMs: r.startMs, endMs: r.endMs })),
      },
      pendingCount,
      hasOriginal: editSource.hasOriginal,
    });
  }, [
    editSource,
    pendingCount,
    plan.durationMs,
    plan.removed,
    plan.splits,
    saveBlockedReason,
    sourceReady,
    stopPreview,
  ]);

  const closeDialog = useCallback(() => {
    setFrozenSave(null);
  }, []);

  const dismissStatus = useCallback(() => {
    setSaveState({ status: "idle" });
  }, []);

  const runSave = useCallback(
    async (request: FrozenSaveRequest, mode: EditSaveMode) => {
      if (saveInFlightRef.current) return;
      if (isQueueBlockingPath(useAppStore.getState().queue, request.path)) {
        setFrozenSave(null);
        setSaveState({
          status: "error",
          message:
            "Cannot save while an active, pending, or resumable upload queue entry targets this video.",
          preciseRequired: false,
          lastRequest: request,
          lastMode: mode,
        });
        return;
      }

      saveInFlightRef.current = true;
      setFrozenSave(null);
      stopPreview();
      cancelScan();
      onReleaseMedia?.();

      const jobId = createSaveJobId();
      setSaveState({
        status: "saving",
        jobId,
        path: request.path,
        revision: request.revision,
        mode,
        stage: "render",
        percent: 0,
        cancellable: true,
      });

      const unsub = EventsOn("editor:progress", (payload: unknown) => {
        if (!isEditProgressPayload(payload)) return;
        if (
          payload.jobId !== jobId ||
          payload.path !== request.path ||
          payload.revision !== request.revision
        ) {
          return;
        }
        setSaveState((prev) =>
          prev.status === "saving" && prev.jobId === jobId
            ? {
                ...prev,
                stage: payload.stage,
                percent: Math.max(0, Math.min(100, Math.round(payload.percent))),
                cancellable:
                  payload.stage === "commit" ? false : payload.cancellable,
              }
            : prev,
        );
      });
      progressUnsubRef.current = unsub;

      const req = backend.EditRequest.createFrom({
        path: request.path,
        revision: request.revision,
        mode,
        removed: request.plan.removed.map((r) => ({
          startMs: r.startMs,
          endMs: r.endMs,
        })),
      });

      try {
        const result = await SaveVideoEdit(jobId, req);
        onReloadMedia?.(result.revision, true);
        onSuccessReset();
        onRefreshSource();
        setSaveState({ status: "saved" });
      } catch (err) {
        onReloadMedia?.(request.revision, false);
        const message = getSaveErrorMessage(err);
        setSaveState({
          status: "error",
          message,
          preciseRequired: mode === "fast" && isPreciseRequiredMessage(message),
          lastRequest: request,
          lastMode: mode,
        });
      } finally {
        unsub();
        if (progressUnsubRef.current === unsub) {
          progressUnsubRef.current = null;
        }
        saveInFlightRef.current = false;
      }
    },
    [
      cancelScan,
      onRefreshSource,
      onReleaseMedia,
      onReloadMedia,
      onSuccessReset,
      stopPreview,
    ],
  );

  const cancelSave = useCallback(() => {
    if (
      saveState.status !== "saving" ||
      !saveState.cancellable ||
      saveState.stage === "commit"
    ) {
      return;
    }
    void CancelEditJob(saveState.jobId).catch(() => {});
  }, [saveState]);

  return {
    blockedByQueue,
    saveBlockedReason,
    frozenSave,
    saveState,
    openDialog,
    closeDialog,
    runSave,
    cancelSave,
    dismissStatus,
  };
}
