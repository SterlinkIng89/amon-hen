import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../../wailsjs/go/models";
import {
  useProcessingQueueStore,
  type EditQueueItem,
} from "../store/processingQueueStore";
import { useAppStore } from "../store/useAppStore";
import { isQueueBlockingPath } from "../utils/editJobUtils";
import type { EditSaveMode } from "../components/video/editor/EditSaveDialog";
import type { EditPlan } from "../utils/videoEdits";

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
      readonly etaSeconds?: number | null;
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

function getSaveErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim().length > 0) return err;
  return "Failed to save edited video.";
}

function isPreciseRequiredMessage(message: string): boolean {
  return /require\s+precise/i.test(message);
}

function isActiveEditStatus(status: string): boolean {
  return status === "queued" || status === "running";
}

function normalizeMode(mode: string): EditSaveMode {
  return mode === "fast" ? "fast" : "precise";
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function findActiveItemForPath(
  items: readonly EditQueueItem[],
  targetPath: string,
): EditQueueItem | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.path === targetPath && isActiveEditStatus(item.status)) {
      return item;
    }
  }
  return null;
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
  const editItems = useProcessingQueueStore((s) => s.editItems);
  const [sourceKey, setSourceKey] = useState(path);
  const [frozenSave, setFrozenSave] = useState<FrozenSaveRequest | null>(null);
  const [terminalState, setTerminalState] = useState<
    Exclude<SaveState, { readonly status: "saving" }>
  >({ status: "idle" });
  const [backgrounded, setBackgrounded] = useState(false);

  const enqueueInFlightRef = useRef(false);
  const savedRequestsRef = useRef(new Map<string, FrozenSaveRequest>());
  const trackedJobRef = useRef<{
    jobId: string;
    path: string;
    revision: string;
    mode: EditSaveMode;
  } | null>(null);
  const handledTerminalJobsRef = useRef(new Set<string>());
  const mediaReleasedForJobRef = useRef<string | null>(null);

  if (sourceKey !== path) {
    setSourceKey(path);
    setFrozenSave(null);
    setTerminalState({ status: "idle" });
    setBackgrounded(false);
    trackedJobRef.current = null;
    mediaReleasedForJobRef.current = null;
  }

  const activeItem = useMemo(
    () => findActiveItemForPath(editItems, path),
    [editItems, path],
  );

  // Release media only when the active job enters commit, and handle transitions to terminal states.
  useEffect(() => {
    if (activeItem) {
      trackedJobRef.current = {
        jobId: activeItem.jobId,
        path: activeItem.path,
        revision: activeItem.revision,
        mode: normalizeMode(activeItem.mode),
      };
      if (
        activeItem.stage === "commit" &&
        mediaReleasedForJobRef.current !== activeItem.jobId
      ) {
        mediaReleasedForJobRef.current = activeItem.jobId;
        onReleaseMedia?.();
      }
      return;
    }

    const tracked = trackedJobRef.current;
    if (!tracked || tracked.path !== path) return;
    if (handledTerminalJobsRef.current.has(tracked.jobId)) return;

    const settled = editItems.find((item) => item.jobId === tracked.jobId);
    if (!settled || isActiveEditStatus(settled.status)) return;

    handledTerminalJobsRef.current.add(settled.jobId);
    const hadReleasedMedia = mediaReleasedForJobRef.current === settled.jobId;
    if (hadReleasedMedia) {
      mediaReleasedForJobRef.current = null;
    }

    setBackgrounded(false);

    if (settled.status === "done") {
      onReloadMedia?.(settled.result?.revision ?? settled.revision, true);
      onSuccessReset();
      onRefreshSource();
      setTerminalState({ status: "saved" });
      return;
    }

    if (settled.status === "error") {
      if (hadReleasedMedia) {
        onReloadMedia?.(settled.revision, false);
      }
      const message = settled.error?.trim() || "Failed to save edited video.";
      const mode = normalizeMode(settled.mode);
      const lastRequest = savedRequestsRef.current.get(settled.jobId) ?? {
        path: settled.path,
        revision: settled.revision,
        plan: { durationMs: 0, splits: [], removed: [] },
        pendingCount: 0,
        hasOriginal: false,
      };
      setTerminalState({
        status: "error",
        message,
        preciseRequired:
          Boolean(settled.preciseRequired) ||
          (mode === "fast" && isPreciseRequiredMessage(message)),
        lastRequest,
        lastMode: mode,
      });
      return;
    }

    if (hadReleasedMedia) {
      onReloadMedia?.(settled.revision, false);
    }
    setTerminalState({ status: "idle" });
  }, [
    activeItem,
    editItems,
    onRefreshSource,
    onReleaseMedia,
    onReloadMedia,
    onSuccessReset,
    path,
  ]);

  const saveState = useMemo<SaveState>(() => {
    if (activeItem) {
      const stage =
        activeItem.status === "queued"
          ? "queued"
          : activeItem.stage || "render";
      return {
        status: "saving",
        jobId: activeItem.jobId,
        path: activeItem.path,
        revision: activeItem.revision,
        mode: normalizeMode(activeItem.mode),
        stage,
        percent: clampPercent(activeItem.percent),
        etaSeconds:
          activeItem.etaSeconds !== undefined ? activeItem.etaSeconds : null,
        cancellable: stage === "commit" ? false : activeItem.cancellable,
      };
    }
    return terminalState;
  }, [activeItem, terminalState]);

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
      enqueueInFlightRef.current ||
      activeItem !== null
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
    activeItem,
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
    setTerminalState({ status: "idle" });
  }, []);

  const sendToBackground = useCallback(() => {
    setBackgrounded(true);
  }, []);

  const runSave = useCallback(
    async (request: FrozenSaveRequest, mode: EditSaveMode) => {
      if (enqueueInFlightRef.current) return;
      if (isQueueBlockingPath(useAppStore.getState().queue, request.path)) {
        setFrozenSave(null);
        setTerminalState({
          status: "error",
          message:
            "Cannot save while an active, pending, or resumable upload queue entry targets this video.",
          preciseRequired: false,
          lastRequest: request,
          lastMode: mode,
        });
        return;
      }

      enqueueInFlightRef.current = true;
      setFrozenSave(null);
      setTerminalState({ status: "idle" });
      setBackgrounded(false);
      stopPreview();
      cancelScan();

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
        const created = await useProcessingQueueStore.getState().enqueueEdit(req);
        savedRequestsRef.current.set(created.jobId, request);
        trackedJobRef.current = {
          jobId: created.jobId,
          path: created.path,
          revision: created.revision,
          mode,
        };
      } catch (err) {
        const message = getSaveErrorMessage(err);
        setTerminalState({
          status: "error",
          message,
          preciseRequired: mode === "fast" && isPreciseRequiredMessage(message),
          lastRequest: request,
          lastMode: mode,
        });
      } finally {
        enqueueInFlightRef.current = false;
      }
    },
    [cancelScan, stopPreview],
  );

  const cancelSave = useCallback(() => {
    if (
      saveState.status !== "saving" ||
      !saveState.cancellable ||
      saveState.stage === "commit"
    ) {
      return;
    }
    void useProcessingQueueStore
      .getState()
      .cancelEdit(saveState.jobId)
      .catch(() => {});
  }, [saveState]);

  return {
    blockedByQueue,
    saveBlockedReason,
    frozenSave,
    saveState,
    backgrounded,
    sendToBackground,
    openDialog,
    closeDialog,
    runSave,
    cancelSave,
    dismissStatus,
  };
}
