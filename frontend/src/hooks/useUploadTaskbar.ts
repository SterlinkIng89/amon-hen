import { useEffect, useRef } from "react";
import { SetTrayUploadProgress } from "../../wailsjs/go/backend/App";
import type { BatchProgress } from "../store/useAppStore";

function mapBatchProgressToTrayPercent(progress: BatchProgress): number {
  return progress.kind === "active" ? progress.percent : -1;
}

export function useUploadTaskbar(progress: BatchProgress): void {
  const inFlightRef = useRef(false);
  const pendingValueRef = useRef<number | null>(null);
  const lastSentValueRef = useRef<number>(-1);
  const nextValue = mapBatchProgressToTrayPercent(progress);

  useEffect(() => {
    const effectiveTarget = inFlightRef.current
      ? (pendingValueRef.current ?? lastSentValueRef.current)
      : lastSentValueRef.current;

    if (nextValue === effectiveTarget) {
      return;
    }

    pendingValueRef.current = nextValue;

    const flush = () => {
      if (inFlightRef.current) return;
      const next = pendingValueRef.current;
      if (next === null) return;
      if (next === lastSentValueRef.current) {
        pendingValueRef.current = null;
        return;
      }

      pendingValueRef.current = null;
      lastSentValueRef.current = next;
      inFlightRef.current = true;

      let callPromise: Promise<unknown>;
      try {
        callPromise = Promise.resolve(SetTrayUploadProgress(next));
      } catch {
        inFlightRef.current = false;
        flush();
        return;
      }

      callPromise
        .catch(() => {
          // Keep accepting subsequent progress updates after a failed bridge call.
        })
        .finally(() => {
          inFlightRef.current = false;
          flush();
        });
    };

    flush();
  }, [nextValue]);
}
