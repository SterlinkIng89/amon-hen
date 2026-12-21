import { useCallback, useEffect, useRef, useState } from "react";
import { CancelEditJob, DetectEditPauses } from "../../wailsjs/go/backend/App";
import type { PauseReview } from "../utils/pauseReview";

export type PauseScanState =
  | { status: "idle" }
  | { status: "scanning"; jobId: string }
  | { status: "empty" }
  | { status: "error"; message: string }
  | { status: "done"; count: number };

let pauseScanJobCounter = 0;

function createPauseScanJobId(): string {
  pauseScanJobCounter += 1;
  return `edit-pauses-${Date.now()}-${pauseScanJobCounter}`;
}

function getScanErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return "Failed to detect pauses.";
}

export interface UsePauseDetectionResult {
  readonly state: PauseScanState;
  readonly detect: () => Promise<void>;
  readonly cancel: () => void;
}

export function usePauseDetection(
  path: string,
  targetPath: string,
  targetRevision: string,
  onDetected: (items: readonly PauseReview[]) => void,
): UsePauseDetectionResult {
  const [state, setState] = useState<PauseScanState>({ status: "idle" });
  const [sourceKey, setSourceKey] = useState(path);
  const scanTokenRef = useRef(0);
  const activeJobRef = useRef<string | null>(null);

  const cancelPendingJob = useCallback(() => {
    scanTokenRef.current += 1;
    const jobId = activeJobRef.current;
    if (jobId) {
      activeJobRef.current = null;
      void CancelEditJob(jobId).catch(() => {});
    }
  }, []);

  if (sourceKey !== path) {
    setSourceKey(path);
    setState({ status: "idle" });
  }

  useEffect(() => {
    return () => {
      cancelPendingJob();
    };
  }, [path, cancelPendingJob]);

  const cancel = useCallback(() => {
    cancelPendingJob();
    setState({ status: "idle" });
  }, [cancelPendingJob]);

  const detect = useCallback(async () => {
    cancelPendingJob();
    const token = scanTokenRef.current;
    const jobId = createPauseScanJobId();
    activeJobRef.current = jobId;
    setState({ status: "scanning", jobId });

    try {
      const candidates = await DetectEditPauses(jobId, targetPath, targetRevision);
      if (scanTokenRef.current !== token) return;

      activeJobRef.current = null;
      const normalized: PauseReview[] = (candidates ?? []).map((item) => ({
        id: item.id,
        reason: item.reason,
        startMs: item.startMs,
        endMs: item.endMs,
        decision: "pending",
      }));
      onDetected(normalized);
      setState(
        normalized.length === 0
          ? { status: "empty" }
          : { status: "done", count: normalized.length },
      );
    } catch (err) {
      if (scanTokenRef.current !== token) return;

      activeJobRef.current = null;
      setState({ status: "error", message: getScanErrorMessage(err) });
    }
  }, [cancelPendingJob, onDetected, targetPath, targetRevision]);

  return { state, detect, cancel };
}
