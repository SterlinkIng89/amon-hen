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
  readonly variantId?: string | null;
  readonly config: TagThumbnailConfig;
  readonly enabled?: boolean;
  readonly debounceMs?: number;
  readonly onSave: (
    tag: string,
    config: TagThumbnailConfig,
    variantId?: string | null
  ) => Promise<void>;
}

export interface UseThumbnailAutosaveResult {
  readonly status: ThumbnailAutosaveStatus;
  readonly flush: () => Promise<void>;
  readonly retry: () => void;
}

interface PendingSave {
  readonly scopeKey: string;
  readonly tag: string;
  readonly variantId?: string | null;
  readonly hasVariantId: boolean;
  readonly config: TagThumbnailConfig;
  readonly snapshot: string;
}

interface BaselineEntry {
  readonly scopeKey: string;
  snapshot: string;
}

function makeScopeKey(tag: string, variantId?: string | null): string {
  return `${tag}::${variantId ?? ""}`;
}

export function useThumbnailAutosave({
  tag,
  variantId,
  config,
  enabled = true,
  debounceMs = DEFAULT_AUTOSAVE_DEBOUNCE_MS,
  onSave,
}: UseThumbnailAutosaveOptions): UseThumbnailAutosaveResult {
  const [status, setStatus] = useState<ThumbnailAutosaveStatus>({ state: "idle" });

  const hasVariantId = variantId !== undefined;
  const scopeKey = makeScopeKey(tag, variantId);

  const activeScopeRef = useRef<string>(scopeKey);
  const activeTagRef = useRef<string>(tag);
  const activeVariantIdRef = useRef<string | null | undefined>(variantId);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<PendingSave | null>(null);
  const lastFailedRef = useRef<PendingSave | null>(null);
  const baselineRef = useRef<BaselineEntry | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const latestRevisionRef = useRef<Map<string, string>>(new Map());

  const invokeOnSave = useCallback((entry: PendingSave): Promise<void> => {
    if (entry.hasVariantId) {
      return onSaveRef.current(entry.tag, entry.config, entry.variantId);
    }
    return onSaveRef.current(entry.tag, entry.config);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const executeSave = useCallback(
    async (entry: PendingSave): Promise<void> => {
      const isActiveScope = () =>
        isMountedRef.current && activeScopeRef.current === entry.scopeKey;

      if (isActiveScope()) {
        setStatus({ state: "saving" });
      }

      try {
        await invokeOnSave(entry);

        if (lastFailedRef.current?.scopeKey === entry.scopeKey) {
          lastFailedRef.current = null;
        }

        if (
          baselineRef.current?.scopeKey === entry.scopeKey &&
          latestRevisionRef.current.get(entry.scopeKey) === entry.snapshot
        ) {
          baselineRef.current.snapshot = entry.snapshot;
        }

        if (
          isActiveScope() &&
          pendingRef.current?.scopeKey !== entry.scopeKey &&
          latestRevisionRef.current.get(entry.scopeKey) === entry.snapshot
        ) {
          setStatus({ state: "saved" });
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (isActiveScope()) {
          lastFailedRef.current = entry;
          setStatus({ state: "error", message });
        }
      }
    },
    [invokeOnSave]
  );

  const flush = useCallback(async (): Promise<void> => {
    clearTimer();
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    await executeSave(pending);
  }, [clearTimer, executeSave]);

  const retry = useCallback(() => {
    const target = pendingRef.current ?? lastFailedRef.current;
    if (!target || target.scopeKey !== activeScopeRef.current) return;
    clearTimer();
    pendingRef.current = null;
    void executeSave(target);
  }, [clearTimer, executeSave]);

  // Handle tag or variant switches: flush any pending save for the previous scope and reset UI state.
  useEffect(() => {
    const prevScope = activeScopeRef.current;
    const prevTag = activeTagRef.current;
    const prevVariantId = activeVariantIdRef.current;
    if (prevScope !== scopeKey) {
      activeScopeRef.current = scopeKey;
      activeTagRef.current = tag;
      activeVariantIdRef.current = variantId;
      clearTimer();
      const pending = pendingRef.current;
      const hadPendingForPrev = Boolean(pending && pending.scopeKey === prevScope);
      if (pending && pending.scopeKey === prevScope) {
        pendingRef.current = null;
        void executeSave(pending);
      }
      baselineRef.current = null;
      lastFailedRef.current = null;
      // Preserve "saved" feedback when the first save assigns a variant ID on the same tag.
      const assignedFirstVariantId =
        prevTag === tag && !prevVariantId && Boolean(variantId) && !hadPendingForPrev;
      if (!assignedFirstVariantId) {
        setStatus({ state: "idle" });
      }
    }
  }, [scopeKey, tag, variantId, clearTimer, executeSave]);

  // Track baseline and debounce user edits for the active scope.
  useEffect(() => {
    if (!tag || !enabled) {
      return;
    }

    const snapshot = JSON.stringify(config);
    latestRevisionRef.current.set(scopeKey, snapshot);

    if (!baselineRef.current || baselineRef.current.scopeKey !== scopeKey) {
      baselineRef.current = { scopeKey, snapshot };
      return;
    }

    if (baselineRef.current.snapshot === snapshot) {
      if (pendingRef.current?.scopeKey === scopeKey) {
        clearTimer();
        pendingRef.current = null;
      }
      return;
    }

    const entry: PendingSave = {
      scopeKey,
      tag,
      variantId,
      hasVariantId,
      config,
      snapshot,
    };
    pendingRef.current = entry;
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (pendingRef.current === entry) {
        pendingRef.current = null;
        void executeSave(entry);
      }
    }, debounceMs);
  }, [scopeKey, tag, variantId, hasVariantId, config, enabled, debounceMs, clearTimer, executeSave]);

  // Flush any pending save on unmount.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearTimer();
      const pending = pendingRef.current;
      if (pending) {
        pendingRef.current = null;
        void invokeOnSave(pending).catch(() => {});
      }
    };
  }, [clearTimer, invokeOnSave]);

  return {
    status,
    flush,
    retry,
  };
}
