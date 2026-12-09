import { useCallback, useEffect, useRef, useState } from "react";
import type { backend } from "../../wailsjs/go/models";
import { GetSteamGameRecordings } from "../../wailsjs/go/backend/App";
import { getPlayLogErrorMessage } from "../components/steam/steamPlayLogUtils";

export type RecordingsLoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready" }
  | { readonly status: "error"; readonly message: string };

export interface UseSteamGameRecordingsResult {
  readonly recordings: readonly backend.SteamGameRecording[];
  readonly loadState: RecordingsLoadState;
  reload(): Promise<void>;
}

function parseRecordedAtMs(recordedAt: string): number {
  if (!recordedAt) {
    return 0;
  }
  const ms = Date.parse(recordedAt);
  return Number.isNaN(ms) ? 0 : ms;
}

function sortRecordingsNewestFirst(
  items: readonly backend.SteamGameRecording[],
): backend.SteamGameRecording[] {
  return items.slice().sort((a, b) => {
    const timeDiff = parseRecordedAtMs(b.recordedAt) - parseRecordedAtMs(a.recordedAt);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    if (a.source !== b.source) {
      return a.source.localeCompare(b.source);
    }
    return a.ref.localeCompare(b.ref);
  });
}

/**
 * Loads YouTube and local recordings for a single Steam appID, sorted newest first.
 * Guards against stale async responses when switching between games.
 */
export function useSteamGameRecordings(appId: number): UseSteamGameRecordingsResult {
  const [recordings, setRecordings] = useState<readonly backend.SteamGameRecording[]>([]);
  const [loadState, setLoadState] = useState<RecordingsLoadState>({ status: "loading" });

  const mountedRef = useRef<boolean>(true);
  const activeAppIdRef = useRef<number>(appId);
  activeAppIdRef.current = appId;
  const requestSeqRef = useRef<number>(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchRecordings = useCallback(async (targetAppId: number): Promise<void> => {
    const seq = ++requestSeqRef.current;
    const isCurrent = (): boolean =>
      mountedRef.current &&
      requestSeqRef.current === seq &&
      activeAppIdRef.current === targetAppId;

    if (isCurrent()) {
      setLoadState({ status: "loading" });
    }

    try {
      const result = await GetSteamGameRecordings(targetAppId);
      if (!isCurrent()) {
        return;
      }
      setRecordings(sortRecordingsNewestFirst(result ?? []));
      setLoadState({ status: "ready" });
    } catch (err: unknown) {
      if (!isCurrent()) {
        return;
      }
      setLoadState({ status: "error", message: getPlayLogErrorMessage(err) });
    }
  }, []);

  useEffect(() => {
    setRecordings([]);
    void fetchRecordings(appId);
  }, [appId, fetchRecordings]);

  const reload = useCallback(async (): Promise<void> => {
    await fetchRecordings(activeAppIdRef.current);
  }, [fetchRecordings]);

  return {
    recordings,
    loadState,
    reload,
  };
}
