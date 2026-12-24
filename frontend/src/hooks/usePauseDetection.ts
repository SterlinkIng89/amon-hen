import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { GetCachedPauses } from "../../wailsjs/go/backend/App";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import {
  cancelPauseScan,
  getPauseScanSnapshot,
  getScanErrorMessage,
  makePauseScanKey,
  normalizePauseCandidates,
  requestPauseScan,
  subscribePauseScan,
  type PauseScanState,
} from "../store/pauseScanStore";
import type { PauseReview } from "../utils/pauseReview";

export type { PauseScanState };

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
  const effectiveTargetPath = targetPath || path;
  const scanKey = makePauseScanKey(effectiveTargetPath, targetRevision);
  const cacheKey = `${path}\0${targetPath}\0${targetRevision}`;

  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribePauseScan(scanKey, onStoreChange),
    [scanKey],
  );
  const getSnapshot = useCallback(
    () => getPauseScanSnapshot(scanKey),
    [scanKey],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const [activeCacheKey, setActiveCacheKey] = useState(cacheKey);
  const [cached, setCached] = useState<readonly PauseReview[] | null>(null);
  const [cacheError, setCacheError] = useState<string | null>(null);

  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const manualStartedRef = useRef(snapshot.manualStarted);
  manualStartedRef.current = snapshot.manualStarted;

  const deliveredRef = useRef<{ key: string; version: number }>({
    key: scanKey,
    version: snapshot.completionVersion,
  });

  if (activeCacheKey !== cacheKey) {
    setActiveCacheKey(cacheKey);
    setCached(null);
    setCacheError(null);
  }

  // Deliver manual scan completions only for the currently active key.
  useEffect(() => {
    if (deliveredRef.current.key !== scanKey) {
      deliveredRef.current = {
        key: scanKey,
        version: snapshot.completionVersion,
      };
      return;
    }

    if (
      snapshot.completionVersion > deliveredRef.current.version &&
      snapshot.lastResult !== null
    ) {
      deliveredRef.current = {
        key: scanKey,
        version: snapshot.completionVersion,
      };
      onDetectedRef.current(snapshot.lastResult);
    }
  }, [scanKey, snapshot.completionVersion, snapshot.lastResult]);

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

    const isStale = () => !alive || hasHit || manualStartedRef.current;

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

      void GetCachedPauses(targetPath, targetRevision)
        .then((res) => {
          inFlight = false;
          if (isStale()) {
            detach();
            return;
          }
          if (res && res.hit) {
            hasHit = true;
            setCacheError(null);
            setCached(normalizePauseCandidates(res.items));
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
    const current = getPauseScanSnapshot(scanKey);
    const jobId =
      current.state.status === "scanning" || current.state.status === "queued"
        ? current.state.jobId
        : undefined;
    cancelPauseScan(scanKey, jobId);
  }, [scanKey]);

  const detect = useCallback(async () => {
    manualStartedRef.current = true;
    requestPauseScan(effectiveTargetPath, targetRevision);
  }, [effectiveTargetPath, targetRevision]);

  return { state: snapshot.state, cached, cacheError, detect, cancel };
}
