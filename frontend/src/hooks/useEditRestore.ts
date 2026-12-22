import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CancelEditJob,
  RestoreVideoOriginal,
} from "../../wailsjs/go/backend/App";
import type { backend } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import { useAppStore } from "../store/useAppStore";
import {
  isEditProgressPayload,
  isQueueBlockingPath,
} from "../utils/editJobUtils";

let restoreJobCounter = 0;

function createRestoreJobId(): string {
  restoreJobCounter += 1;
  return `edit-restore-${Date.now()}-${restoreJobCounter}`;
}

export interface FrozenRestoreRequest {
  readonly path: string;
  readonly revision: string;
}

export type RestoreState =
  | { readonly status: "idle" }
  | {
      readonly status: "restoring";
      readonly jobId: string;
      readonly path: string;
      readonly revision: string;
      readonly stage: string;
      readonly percent: number;
      readonly cancellable: boolean;
    }
  | {
      readonly status: "error";
      readonly message: string;
      readonly lastRequest: FrozenRestoreRequest;
    }
  | { readonly status: "restored" };

function getRestoreErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim().length > 0) return err;
  return "Failed to restore original recording.";
}

export interface UseEditRestoreOptions {
  readonly path: string;
  readonly editSource: backend.EditSource | null;
  readonly inspectionError: string | null;
  readonly isSaving: boolean;
  readonly stopPreview: () => void;
  readonly cancelScan: () => void;
  readonly onReleaseMedia?: () => void;
  readonly onReloadMedia?: (revision: string, changed: boolean) => void;
  readonly onSuccessReset: (durationMs: number) => void;
  readonly onRefreshSource: () => void;
  readonly onReturnFocus?: () => void;
}

export function useEditRestore({
  path,
  editSource,
  inspectionError,
  isSaving,
  stopPreview,
  cancelScan,
  onReleaseMedia,
  onReloadMedia,
  onSuccessReset,
  onRefreshSource,
  onReturnFocus,
}: UseEditRestoreOptions) {
  const { queue } = useAppStore();
  const [sourceKey, setSourceKey] = useState(path);
  const [frozenRestore, setFrozenRestore] =
    useState<FrozenRestoreRequest | null>(null);
  const [restoreState, setRestoreState] = useState<RestoreState>({
    status: "idle",
  });
  const restoreInFlightRef = useRef(false);
  const progressUnsubRef = useRef<(() => void) | null>(null);

  if (sourceKey !== path) {
    setSourceKey(path);
    setFrozenRestore(null);
    setRestoreState({ status: "idle" });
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

  const hasVerifiedOriginal = sourceReady && editSource.hasOriginal;
  const inspectionFailed = editSource === null && inspectionError !== null;

  const restoreBlockedReason = useMemo<string | null>(() => {
    if (blockedByQueue) {
      return "Cannot restore while an active, pending, or resumable upload queue entry targets this video.";
    }
    if (isSaving) {
      return "Cannot restore while saving an edited video.";
    }
    if (inspectionFailed) {
      return "Source inspection failed. Retry loading metadata before restoring.";
    }
    if (!hasVerifiedOriginal) {
      return "No verified original backup is available for this video.";
    }
    return null;
  }, [blockedByQueue, hasVerifiedOriginal, inspectionFailed, isSaving]);

  const openDialog = useCallback(() => {
    if (
      restoreBlockedReason ||
      !hasVerifiedOriginal ||
      !editSource ||
      restoreInFlightRef.current
    ) {
      return;
    }
    stopPreview();
    setFrozenRestore({
      path: editSource.path,
      revision: editSource.revision,
    });
  }, [editSource, hasVerifiedOriginal, restoreBlockedReason, stopPreview]);

  const closeDialog = useCallback(() => {
    setFrozenRestore(null);
    onReturnFocus?.();
  }, [onReturnFocus]);

  const dismissStatus = useCallback(() => {
    setRestoreState({ status: "idle" });
  }, []);

  const runRestore = useCallback(
    async (request: FrozenRestoreRequest) => {
      if (restoreInFlightRef.current) return;
      if (isQueueBlockingPath(useAppStore.getState().queue, request.path)) {
        setFrozenRestore(null);
        setRestoreState({
          status: "error",
          message:
            "Cannot restore while an active, pending, or resumable upload queue entry targets this video.",
          lastRequest: request,
        });
        return;
      }

      restoreInFlightRef.current = true;
      setFrozenRestore(null);
      stopPreview();
      cancelScan();
      onReleaseMedia?.();

      const jobId = createRestoreJobId();
      setRestoreState({
        status: "restoring",
        jobId,
        path: request.path,
        revision: request.revision,
        stage: "restore",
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
        setRestoreState((prev) =>
          prev.status === "restoring" && prev.jobId === jobId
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

      try {
        const result = await RestoreVideoOriginal(
          jobId,
          request.path,
          request.revision,
        );
        onReloadMedia?.(result.revision, true);
        onSuccessReset(result.durationMs);
        onRefreshSource();
        setRestoreState({ status: "restored" });
      } catch (err) {
        onReloadMedia?.(request.revision, false);
        const message = getRestoreErrorMessage(err);
        setRestoreState({
          status: "error",
          message,
          lastRequest: request,
        });
      } finally {
        unsub();
        if (progressUnsubRef.current === unsub) {
          progressUnsubRef.current = null;
        }
        restoreInFlightRef.current = false;
        onReturnFocus?.();
      }
    },
    [
      cancelScan,
      onRefreshSource,
      onReleaseMedia,
      onReloadMedia,
      onReturnFocus,
      onSuccessReset,
      stopPreview,
    ],
  );

  const cancelRestore = useCallback(() => {
    if (
      restoreState.status !== "restoring" ||
      !restoreState.cancellable ||
      restoreState.stage === "commit"
    ) {
      return;
    }
    void CancelEditJob(restoreState.jobId).catch(() => {});
  }, [restoreState]);

  return {
    blockedByQueue,
    hasVerifiedOriginal,
    restoreBlockedReason,
    frozenRestore,
    restoreState,
    openDialog,
    closeDialog,
    runRestore,
    cancelRestore,
    dismissStatus,
  };
}
