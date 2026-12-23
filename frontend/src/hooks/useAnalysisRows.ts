import { useCallback, useEffect, useRef, useState } from "react";
import { GetAnalysisRows } from "../../wailsjs/go/backend/App";
import { backend } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import type { VideoFile } from "../types";

const CHUNK_SIZE = 200;
const THROTTLE_MS = 2000;
const EMPTY_ROWS: ReadonlyMap<string, backend.AnalysisRow> = new Map();

function buildInventory(videos: readonly VideoFile[]): {
  readonly paths: readonly string[];
  readonly signatures: Map<string, string>;
  readonly key: string;
} {
  const signatures = new Map<string, string>();
  for (const video of videos) {
    if (!video.path) continue;
    signatures.set(video.path, `${video.modTime}:${video.size}`);
  }
  const paths = Array.from(signatures.keys()).sort();
  const key = paths.map((p) => `${p}\0${signatures.get(p) ?? ""}`).join("\n");
  return { paths, signatures, key };
}

function chunkPaths(paths: readonly string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < paths.length; i += size) {
    chunks.push(paths.slice(i, i + size));
  }
  return chunks;
}

export function useAnalysisRows(
  videos: readonly VideoFile[],
): ReadonlyMap<string, backend.AnalysisRow> {
  const [rows, setRows] =
    useState<ReadonlyMap<string, backend.AnalysisRow>>(EMPTY_ROWS);

  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const inFlightRef = useRef(false);
  const trailingPendingRef = useRef(false);
  const lastRunAtRef = useRef<number>(0);
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathsRef = useRef<readonly string[]>([]);
  const signaturesRef = useRef<Map<string, string>>(new Map());
  const inventoryKeyRef = useRef<string | null>(null);

  const clearThrottleTimer = useCallback(() => {
    if (throttleTimerRef.current !== null) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }
  }, []);

  const runRefreshRef = useRef<() => void>(() => {});

  const scheduleRefresh = useCallback(() => {
    if (!mountedRef.current) return;
    if (inFlightRef.current) {
      trailingPendingRef.current = true;
      return;
    }
    const elapsed = lastRunAtRef.current === 0 ? THROTTLE_MS : Date.now() - lastRunAtRef.current;
    if (elapsed >= THROTTLE_MS) {
      clearThrottleTimer();
      runRefreshRef.current();
      return;
    }
    trailingPendingRef.current = true;
    if (throttleTimerRef.current === null) {
      const delay = THROTTLE_MS - elapsed;
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = null;
        if (mountedRef.current && trailingPendingRef.current && !inFlightRef.current) {
          runRefreshRef.current();
        }
      }, delay);
    }
  }, [clearThrottleTimer]);

  const runRefresh = useCallback(() => {
    if (!mountedRef.current || inFlightRef.current) {
      trailingPendingRef.current = true;
      return;
    }

    const snapshotPaths = pathsRef.current;
    const gen = ++generationRef.current;
    trailingPendingRef.current = false;
    lastRunAtRef.current = Date.now();

    if (snapshotPaths.length === 0) {
      setRows((prev) => (prev.size === 0 ? prev : EMPTY_ROWS));
      return;
    }

    inFlightRef.current = true;
    const chunks = chunkPaths(snapshotPaths, CHUNK_SIZE);

    void Promise.allSettled(chunks.map((chunk) => GetAnalysisRows(chunk)))
      .then((results) => {
        if (!mountedRef.current || gen !== generationRef.current) {
          return;
        }

        const currentPaths = new Set(pathsRef.current);
        let hasFulfilled = false;
        const incoming: backend.AnalysisRow[] = [];

        for (const result of results) {
          if (result.status === "fulfilled" && Array.isArray(result.value)) {
            hasFulfilled = true;
            for (const item of result.value) {
              if (item && currentPaths.has(item.path)) {
                incoming.push(backend.AnalysisRow.createFrom(item));
              }
            }
          }
        }

        if (!hasFulfilled) {
          return;
        }

        setRows((prev) => {
          const next = new Map<string, backend.AnalysisRow>();
          for (const [path, row] of prev) {
            if (currentPaths.has(path)) {
              next.set(path, row);
            }
          }
          for (const row of incoming) {
            next.set(row.path, row);
          }
          return next;
        });
      })
      .finally(() => {
        inFlightRef.current = false;
        if (mountedRef.current && trailingPendingRef.current) {
          scheduleRefresh();
        }
      });
  }, [scheduleRefresh]);

  runRefreshRef.current = runRefresh;

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = EventsOn("analysis:changed", () => {
      scheduleRefresh();
    });

    return () => {
      mountedRef.current = false;
      trailingPendingRef.current = false;
      generationRef.current += 1;
      clearThrottleTimer();
      unsubscribe();
    };
  }, [clearThrottleTimer, scheduleRefresh]);

  useEffect(() => {
    const { paths, signatures, key } = buildInventory(videos);
    const prevKey = inventoryKeyRef.current;
    if (prevKey === key) {
      return;
    }

    const prevSignatures = signaturesRef.current;
    const invalidatedPaths: string[] = [];
    for (const [path, prevSig] of prevSignatures) {
      const nextSig = signatures.get(path);
      if (nextSig === undefined || nextSig !== prevSig) {
        invalidatedPaths.push(path);
      }
    }

    pathsRef.current = paths;
    signaturesRef.current = signatures;
    inventoryKeyRef.current = key;

    if (prevKey !== null && invalidatedPaths.length > 0) {
      generationRef.current += 1;
      setRows((prev) => {
        let changed = false;
        for (const path of invalidatedPaths) {
          if (prev.has(path)) {
            changed = true;
            break;
          }
        }
        if (!changed) return prev;
        const next = new Map(prev);
        for (const path of invalidatedPaths) {
          next.delete(path);
        }
        return next;
      });
    }

    if (paths.length === 0) {
      generationRef.current += 1;
      trailingPendingRef.current = false;
      clearThrottleTimer();
      setRows((prev) => (prev.size === 0 ? prev : EMPTY_ROWS));
      return;
    }

    scheduleRefresh();
  }, [videos, clearThrottleTimer, scheduleRefresh]);

  return rows;
}
