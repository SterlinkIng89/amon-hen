import { useCallback, useEffect, useRef, useState } from "react";
import { TagThumbnailConfig } from "../types";

export const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 800;

export type ThumbnailAutosaveStatus =
  | { readonly state: "idle" }
  | { readonly state: "saving" }
  | { readonly state: "saved" }
  | { readonly state: "error"; readonly message: string };

export interface UseThumbnailAutosaveOptions {
  readonly tag: string;
  readonly config: TagThumbnailConfig;
  readonly enabled?: boolean;
  readonly debounceMs?: number;
  readonly onSave: (tag: string, config: TagThumbnailConfig) => Promise<void>;
}

export interface UseThumbnailAutosaveResult {
  readonly status: ThumbnailAutosaveStatus;
  readonly flush: () => Promise<void>;
  readonly retry: () => void;
}

interface PendingSave {
  readonly tag: string;
  readonly config: TagThumbnailConfig;
  readonly snapshot: string;
}

interface BaselineEntry {
  readonly tag: string;
  snapshot: string;
}

export function useThumbnailAutosave({
  tag,
  config,
  enabled = true,
  debounceMs = DEFAULT_AUTOSAVE_DEBOUNCE_MS,
  onSave,
}: UseThumbnailAutosaveOptions): UseThumbnailAutosaveResult {
  const [status, setStatus] = useState<ThumbnailAutosaveStatus>({ state: "idle" });

  const activeTagRef = useRef<string>(tag);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<PendingSave | null>(null);
  const lastFailedRef = useRef<PendingSave | null>(null);
  const baselineRef = useRef<BaselineEntry | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const latestRevisionRef = useRef<Map<string, string>>(new Map());

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const executeSave = useCallback(async (entry: PendingSave): Promise<void> => {
    const isActiveTag = () =>
      isMountedRef.current && activeTagRef.current === entry.tag;

    if (isActiveTag()) {
      setStatus({ state: "saving" });
    }

    try {
      await onSaveRef.current(entry.tag, entry.config);

      if (lastFailedRef.current?.tag === entry.tag) {
        lastFailedRef.current = null;
      }

      if (
        baselineRef.current?.tag === entry.tag &&
        latestRevisionRef.current.get(entry.tag) === entry.snapshot
      ) {
        baselineRef.current.snapshot = entry.snapshot;
      }

      if (
        isActiveTag() &&
        pendingRef.current?.tag !== entry.tag &&
        latestRevisionRef.current.get(entry.tag) === entry.snapshot
      ) {
        setStatus({ state: "saved" });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (isActiveTag()) {
        lastFailedRef.current = entry;
        setStatus({ state: "error", message });
      }
    }
  }, []);

  const flush = useCallback(async (): Promise<void> => {
    clearTimer();
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    await executeSave(pending);
  }, [clearTimer, executeSave]);

  const retry = useCallback(() => {
    const target = pendingRef.current ?? lastFailedRef.current;
    if (!target || target.tag !== activeTagRef.current) return;
    clearTimer();
    pendingRef.current = null;
    void executeSave(target);
  }, [clearTimer, executeSave]);

  // Handle tag switches: flush any pending save for the previous tag and reset UI state.
  useEffect(() => {
    const prevTag = activeTagRef.current;
    if (prevTag !== tag) {
      activeTagRef.current = tag;
      clearTimer();
      const pending = pendingRef.current;
      if (pending && pending.tag === prevTag) {
        pendingRef.current = null;
        void executeSave(pending);
      }
      baselineRef.current = null;
      lastFailedRef.current = null;
      setStatus({ state: "idle" });
    }
  }, [tag, clearTimer, executeSave]);

  // Track baseline and debounce user edits for the active tag.
  useEffect(() => {
    if (!tag || !enabled) {
      return;
    }

    const snapshot = JSON.stringify(config);
    latestRevisionRef.current.set(tag, snapshot);

    if (!baselineRef.current || baselineRef.current.tag !== tag) {
      baselineRef.current = { tag, snapshot };
      return;
    }

    if (baselineRef.current.snapshot === snapshot) {
      if (pendingRef.current?.tag === tag) {
        clearTimer();
        pendingRef.current = null;
      }
      return;
    }

    const entry: PendingSave = { tag, config, snapshot };
    pendingRef.current = entry;
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (pendingRef.current === entry) {
        pendingRef.current = null;
        void executeSave(entry);
      }
    }, debounceMs);
  }, [tag, config, enabled, debounceMs, clearTimer, executeSave]);

  // Flush any pending save on unmount.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearTimer();
      const pending = pendingRef.current;
      if (pending) {
        pendingRef.current = null;
        void onSaveRef.current(pending.tag, pending.config).catch(() => {});
      }
    };
  }, [clearTimer]);

  return {
    status,
    flush,
    retry,
  };
}
