import { useCallback, useEffect, useRef, useState } from "react";
import {
  ControlAnalysis,
  GetAnalysisStatus,
  SetAnalysisSettings,
} from "../../wailsjs/go/backend/App";
import { backend } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";

export type AnalysisCommand =
  | "pause"
  | "resume"
  | "cancel"
  | "retry-failed"
  | "clear-cache"
  | "analyze-missing";

export interface UseAnalysisStatusResult {
  readonly status: backend.AnalysisStatus | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly refresh: () => Promise<void>;
  readonly save: (settings: backend.AnalysisSettings) => Promise<void>;
  readonly command: (action: AnalysisCommand) => Promise<void>;
}

function isAnalysisStatusPayload(
  value: unknown,
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.sequence === "number" &&
    typeof candidate.state === "string" &&
    typeof candidate.settings === "object" &&
    candidate.settings !== null
  );
}

function toErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return fallback;
}

export function useAnalysisStatus(): UseAnalysisStatusResult {
  const [status, setStatus] = useState<backend.AnalysisStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const latestSeqRef = useRef(-1);
  const mutatingRef = useRef(false);
  const inFlightRefreshRef = useRef<Promise<void> | null>(null);
  const pendingInvalidationRef = useRef(false);

  const applySnapshot = useCallback((raw: backend.AnalysisStatus): void => {
    const next = backend.AnalysisStatus.createFrom(raw);
    const seq = typeof next.sequence === "number" ? next.sequence : 0;
    if (seq < latestSeqRef.current) {
      return;
    }
    latestSeqRef.current = seq;
    if (mountedRef.current) {
      setStatus(next);
    }
  }, []);

  const fetchSnapshot = useCallback(
    async (throwOnError: boolean): Promise<void> => {
      try {
        const snapshot = await GetAnalysisStatus();
        applySnapshot(snapshot);
        if (mountedRef.current) {
          setError(null);
        }
      } catch (err) {
        if (throwOnError) {
          throw err;
        }
        if (mountedRef.current) {
          setError(toErrorMessage(err, "Failed to load analysis status"));
        }
      }
    },
    [applySnapshot],
  );

  const refresh = useCallback((): Promise<void> => {
    if (inFlightRefreshRef.current) {
      pendingInvalidationRef.current = true;
      return inFlightRefreshRef.current;
    }

    const promise = (async () => {
      try {
        await fetchSnapshot(false);
      } finally {
        inFlightRefreshRef.current = null;
        if (pendingInvalidationRef.current && mountedRef.current) {
          pendingInvalidationRef.current = false;
          void refresh();
        } else {
          pendingInvalidationRef.current = false;
        }
      }
    })();

    inFlightRefreshRef.current = promise;
    return promise;
  }, [fetchSnapshot]);

  useEffect(() => {
    mountedRef.current = true;

    const unsubscribe = EventsOn("analysis:changed", (payload?: unknown) => {
      if (!mountedRef.current) {
        return;
      }
      if (isAnalysisStatusPayload(payload)) {
        applySnapshot(backend.AnalysisStatus.createFrom(payload));
        return;
      }
      void refresh();
    });

    void refresh();

    return () => {
      mountedRef.current = false;
      pendingInvalidationRef.current = false;
      unsubscribe();
    };
  }, [applySnapshot, refresh]);

  const runMutation = useCallback(
    async (
      write: () => Promise<void>,
      writeFallback: string,
      refreshFailurePrefix: string,
    ): Promise<void> => {
      if (mutatingRef.current) {
        return;
      }
      mutatingRef.current = true;
      if (mountedRef.current) {
        setBusy(true);
        setError(null);
      }

      try {
        await write();
      } catch (err) {
        if (mountedRef.current) {
          setError(toErrorMessage(err, writeFallback));
          setBusy(false);
        }
        mutatingRef.current = false;
        return;
      }

      try {
        await fetchSnapshot(true);
      } catch (err) {
        if (mountedRef.current) {
          setError(
            `${refreshFailurePrefix}: ${toErrorMessage(err, "read failed")}`,
          );
        }
      } finally {
        mutatingRef.current = false;
        if (mountedRef.current) {
          setBusy(false);
        }
      }
    },
    [fetchSnapshot],
  );

  const save = useCallback(
    (settings: backend.AnalysisSettings): Promise<void> =>
      runMutation(
        () => SetAnalysisSettings(backend.AnalysisSettings.createFrom(settings)),
        "Failed to save analysis settings",
        "Settings saved, but failed to refresh status",
      ),
    [runMutation],
  );

  const command = useCallback(
    (action: AnalysisCommand): Promise<void> =>
      runMutation(
        () => ControlAnalysis(action),
        `Failed to execute analysis action: ${action}`,
        "Action completed, but failed to refresh status",
      ),
    [runMutation],
  );

  return {
    status,
    busy,
    error,
    refresh,
    save,
    command,
  };
}
