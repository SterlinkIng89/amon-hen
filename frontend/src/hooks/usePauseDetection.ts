import { useCallback, useEffect, useRef, useState } from "react";
import {
  CancelEditJob,
  DetectEditPauses,
  GetCachedPauses,
} from "../../wailsjs/go/backend/App";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import type { backend } from "../../wailsjs/go/models";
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

function normalizeCandidates(
  candidates: readonly backend.PauseCandidate[] | null | undefined,
): PauseReview[] {
  return (candidates ?? []).map((item) => ({
    id: item.id,
    reason: item.reason,
    startMs: item.startMs,
    endMs: item.endMs,
    decision: "pending",
  }));
}

export interface UsePauseDetectionResult {
  readonly state: PauseScanState;
  readonly cached: readonly PauseReview[] | null;
  readonly cacheError: string | null;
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
  const cacheKey = `${path}\0${targetPath}\0${targetRevision}`;
  const [activeCacheKey, setActiveCacheKey] = useState(cacheKey);
  const [cached, setCached] = useState<readonly PauseReview[] | null>(null);
  const [cacheError, setCacheError] = useState<string | null>(null);
  const scanTokenRef = useRef(0);
  const activeJobRef = useRef<string | null>(null);
  const manualKeyRef = useRef<string | null>(null);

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

  if (activeCacheKey !== cacheKey) {
    setActiveCacheKey(cacheKey);
    setCached(null);
    setCacheError(null);
  }

  useEffect(() => {
    return () => {
      cancelPendingJob();
    };
  }, [path, cancelPendingJob]);

  useEffect(() => {
    if (!targetPath || !targetRevision) {
      return;
    }

    let alive = true;
    let inFlight = false;
    let pending = false;
    let hasHit = false;
    let unsubscribe: (() => void) | null = null;

    const detach = () => {
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    const isStale = () =>
      !alive || hasHit || manualKeyRef.current === cacheKey;

    const readCache = () => {
      if (isStale()) {
        detach();
        return;
      }
      if (inFlight) {
        pending = true;
        return;
      }
      inFlight = true;
      pending = false;
      const startToken = scanTokenRef.current;

      void GetCachedPauses(targetPath, targetRevision)
        .then((res) => {
          inFlight = false;
          if (isStale()) {
            detach();
            return;
          }
          if (scanTokenRef.current !== startToken) {
            return;
          }
          if (res && res.hit) {
            hasHit = true;
            setCacheError(null);
            setCached(normalizeCandidates(res.items));
            detach();
            return;
          }
          setCacheError(null);
          if (pending) {
            readCache();
          }
        })
        .catch((err) => {
          inFlight = false;
          if (isStale()) {
            detach();
            return;
          }
          if (scanTokenRef.current !== startToken) {
            return;
          }
          setCacheError(getScanErrorMessage(err));
          if (pending) {
            readCache();
          }
        });
    };

    unsubscribe = EventsOn("analysis:changed", () => {
      readCache();
    });
    readCache();

    return () => {
      alive = false;
      detach();
    };
  }, [cacheKey, targetPath, targetRevision]);

  const cancel = useCallback(() => {
    cancelPendingJob();
    setState({ status: "idle" });
  }, [cancelPendingJob]);

  const detect = useCallback(async () => {
    manualKeyRef.current = cacheKey;
    cancelPendingJob();
    const token = scanTokenRef.current;
    const jobId = createPauseScanJobId();
    activeJobRef.current = jobId;
    setState({ status: "scanning", jobId });

    try {
      const candidates = await DetectEditPauses(jobId, targetPath, targetRevision);
      if (scanTokenRef.current !== token) return;

      activeJobRef.current = null;
      const normalized = normalizeCandidates(candidates);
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
  }, [cacheKey, cancelPendingJob, onDetected, targetPath, targetRevision]);

  return { state, cached, cacheError, detect, cancel };
}
