import { useCallback, useEffect, useState } from "react";
import {
  CancelEditJob,
  GetEditWaveform,
  InspectEditSource,
} from "../../wailsjs/go/backend/App";
import type { backend } from "../../wailsjs/go/models";

export interface UseEditSourceResult {
  readonly source: backend.EditSource | null;
  readonly waveform: backend.EditWaveform | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly retry: () => void;
}

interface EditSourceState {
  readonly path: string;
  readonly source: backend.EditSource | null;
  readonly waveform: backend.EditWaveform | null;
  readonly loading: boolean;
  readonly error: string | null;
}

let jobCounter = 0;

function createJobId(): string {
  jobCounter += 1;
  return `edit-waveform-${Date.now()}-${jobCounter}`;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return "Failed to load edit source metadata.";
}

function createInitialState(path: string): EditSourceState {
  return {
    path,
    source: null,
    waveform: null,
    loading: path.length > 0,
    error: null,
  };
}

export function useEditSource(path: string): UseEditSourceResult {
  const [state, setState] = useState<EditSourceState>(() =>
    createInitialState(path),
  );
  const [retryCount, setRetryCount] = useState(0);

  const retry = useCallback(() => {
    setRetryCount((count) => count + 1);
  }, []);

  useEffect(() => {
    if (!path) {
      setState(createInitialState(""));
      return;
    }

    let cancelled = false;
    let activeJobId: string | null = null;
    let jobSettled = false;

    setState((prev) => ({
      path,
      source: prev.path === path ? prev.source : null,
      waveform: prev.path === path ? prev.waveform : null,
      loading: true,
      error: null,
    }));

    const run = async () => {
      let inspected: backend.EditSource;
      try {
        inspected = await InspectEditSource(path);
      } catch (err) {
        if (cancelled) return;
        setState({
          path,
          source: null,
          waveform: null,
          loading: false,
          error: getErrorMessage(err),
        });
        return;
      }

      if (cancelled) return;

      setState({
        path,
        source: inspected,
        waveform: null,
        loading: true,
        error: null,
      });

      const jobId = createJobId();
      activeJobId = jobId;

      try {
        const waveform = await GetEditWaveform(
          jobId,
          inspected.path,
          inspected.revision,
        );
        jobSettled = true;
        if (cancelled) return;
        setState({
          path,
          source: inspected,
          waveform,
          loading: false,
          error: null,
        });
      } catch (err) {
        jobSettled = true;
        if (cancelled) return;
        setState({
          path,
          source: inspected,
          waveform: null,
          loading: false,
          error: getErrorMessage(err),
        });
      }
    };

    void run();

    return () => {
      cancelled = true;
      if (activeJobId && !jobSettled) {
        void CancelEditJob(activeJobId).catch(() => {});
      }
    };
  }, [path, retryCount]);

  if (state.path !== path) {
    return {
      source: null,
      waveform: null,
      loading: path.length > 0,
      error: null,
      retry,
    };
  }

  return {
    source: state.source,
    waveform: state.waveform,
    loading: state.loading,
    error: state.error,
    retry,
  };
}
