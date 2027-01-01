import { useSyncExternalStore } from "react";
import {
  CancelPauseAnalysis,
  CancelQueuedEdit,
  ClearCompletedEdits,
  EnqueuePauseAnalysis,
  EnqueueVideoEdit,
  GetAnalysisQueueItems,
  GetEditQueue,
  RetryQueuedEdit,
} from "../../wailsjs/go/backend/App";
import type { backend } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import {
  isEditProgressPayload,
  type EditProgressPayload,
} from "../utils/editJobUtils";

export interface EditQueueItem {
  readonly jobId: string;
  readonly path: string;
  readonly fileName: string;
  readonly revision: string;
  readonly mode: string;
  readonly status: string;
  readonly stage: string;
  readonly percent: number;
  readonly etaSeconds?: number;
  readonly cancellable: boolean;
  readonly error?: string;
  readonly preciseRequired?: boolean;
  readonly result?: backend.EditResult;
  readonly enqueuedAt: number;
  readonly finishedAt?: number;
}

export interface AnalysisQueueItem {
  readonly path: string;
  readonly revision: string;
  readonly state: string;
  readonly stage?: string;
  readonly percent: number;
  readonly etaSeconds?: number;
  readonly manual: boolean;
  readonly error?: string;
}

export interface ProcessingQueueState {
  readonly editItems: readonly EditQueueItem[];
  readonly analysisItems: readonly AnalysisQueueItem[];
  readonly initialized: boolean;
  refresh: () => Promise<void>;
  setEditItems: (items: readonly EditQueueItem[]) => void;
  setAnalysisItems: (items: readonly AnalysisQueueItem[]) => void;
  applyEditProgress: (payload: EditProgressPayload) => void;
  enqueueEdit: (req: backend.EditRequest) => Promise<EditQueueItem>;
  cancelEdit: (jobId: string) => Promise<void>;
  retryEdit: (jobId: string, mode?: string) => Promise<void>;
  clearCompletedEdits: () => Promise<void>;
  enqueuePauseAnalysis: (path: string) => Promise<void>;
  cancelPauseAnalysis: (path: string) => Promise<void>;
}

interface DataSnapshot {
  readonly editItems: readonly EditQueueItem[];
  readonly analysisItems: readonly AnalysisQueueItem[];
  readonly initialized: boolean;
}

function isActiveEditStatus(status: string): boolean {
  return status === "queued" || status === "running";
}

function isActiveAnalysisState(state: string): boolean {
  return state === "queued" || state === "running";
}

export function selectActiveEditCount(
  state: Pick<ProcessingQueueState, "editItems">,
): number {
  let count = 0;
  for (const item of state.editItems) {
    if (isActiveEditStatus(item.status)) {
      count += 1;
    }
  }
  return count;
}

export function selectActiveAnalysisCount(
  state: Pick<ProcessingQueueState, "analysisItems">,
): number {
  let count = 0;
  for (const item of state.analysisItems) {
    if (isActiveAnalysisState(item.state)) {
      count += 1;
    }
  }
  return count;
}

export function selectActiveProcessingCount(
  state: Pick<ProcessingQueueState, "editItems" | "analysisItems">,
): number {
  return selectActiveEditCount(state) + selectActiveAnalysisCount(state);
}

const INITIAL_DATA: DataSnapshot = {
  editItems: [],
  analysisItems: [],
  initialized: false,
};

let data: DataSnapshot = INITIAL_DATA;
const listeners = new Set<() => void>();
let activeUnsubscribers: (() => void)[] | null = null;
let analysisRefreshInFlight = false;
let analysisRefreshQueued = false;

function emitChange(): void {
  cachedState = null;
  for (const listener of listeners) {
    listener();
  }
}

function patchData(partial: Partial<DataSnapshot>): void {
  data = { ...data, ...partial };
  emitChange();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const setEditItems = (items: readonly EditQueueItem[]): void => {
  patchData({ editItems: items });
};

const setAnalysisItems = (items: readonly AnalysisQueueItem[]): void => {
  patchData({ analysisItems: items });
};

const applyEditProgress = (payload: EditProgressPayload): void => {
  const index = data.editItems.findIndex((item) => item.jobId === payload.jobId);
  if (index === -1) return;

  const existing = data.editItems[index];
  if (!isActiveEditStatus(existing.status)) return;

  const nextEta =
    payload.etaSeconds !== undefined ? payload.etaSeconds : existing.etaSeconds;

  if (
    existing.stage === payload.stage &&
    existing.percent === payload.percent &&
    existing.cancellable === payload.cancellable &&
    existing.etaSeconds === nextEta
  ) {
    return;
  }

  const nextItems = data.editItems.slice();
  nextItems[index] = {
    ...existing,
    stage: payload.stage,
    percent: payload.percent,
    cancellable: payload.cancellable,
    etaSeconds: nextEta,
  };
  patchData({ editItems: nextItems });
};

const refresh = async (): Promise<void> => {
  const [editResult, analysisResult] = await Promise.allSettled([
    GetEditQueue(),
    GetAnalysisQueueItems(),
  ]);

  const next: {
    editItems?: readonly EditQueueItem[];
    analysisItems?: readonly AnalysisQueueItem[];
    initialized: boolean;
  } = { initialized: true };

  if (editResult.status === "fulfilled" && Array.isArray(editResult.value)) {
    next.editItems = editResult.value;
  }
  if (
    analysisResult.status === "fulfilled" &&
    Array.isArray(analysisResult.value)
  ) {
    next.analysisItems = analysisResult.value;
  }
  patchData(next);
};

async function refreshAnalysisItems(): Promise<void> {
  if (analysisRefreshInFlight) {
    analysisRefreshQueued = true;
    return;
  }
  analysisRefreshInFlight = true;
  try {
    const items = await GetAnalysisQueueItems();
    if (Array.isArray(items)) {
      setAnalysisItems(items);
    }
  } catch {
    // Ignore transient runtime errors; next event will refresh.
  } finally {
    analysisRefreshInFlight = false;
    if (analysisRefreshQueued) {
      analysisRefreshQueued = false;
      void refreshAnalysisItems();
    }
  }
}

const enqueueEdit = async (
  req: backend.EditRequest,
): Promise<EditQueueItem> => {
  const created = await EnqueueVideoEdit(req);
  await refresh();
  return created;
};

const cancelEdit = async (jobId: string): Promise<void> => {
  await CancelQueuedEdit(jobId);
};

const retryEdit = async (jobId: string, mode?: string): Promise<void> => {
  await RetryQueuedEdit(jobId, mode ?? "");
};

const clearCompletedEdits = async (): Promise<void> => {
  await ClearCompletedEdits();
};

const enqueuePauseAnalysis = async (path: string): Promise<void> => {
  await EnqueuePauseAnalysis(path);
};

const cancelPauseAnalysis = async (path: string): Promise<void> => {
  await CancelPauseAnalysis(path);
};

const actions = {
  refresh,
  setEditItems,
  setAnalysisItems,
  applyEditProgress,
  enqueueEdit,
  cancelEdit,
  retryEdit,
  clearCompletedEdits,
  enqueuePauseAnalysis,
  cancelPauseAnalysis,
};

let cachedState: ProcessingQueueState | null = null;

function getState(): ProcessingQueueState {
  if (cachedState === null) {
    cachedState = {
      ...data,
      ...actions,
    };
  }
  return cachedState;
}

function setState(partial: Partial<DataSnapshot>): void {
  patchData(partial);
}

function isEditQueueItem(value: unknown): value is EditQueueItem {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.jobId === "string" &&
    typeof candidate.path === "string" &&
    typeof candidate.status === "string"
  );
}

export function initProcessingQueueSubscriptions(): () => void {
  if (activeUnsubscribers !== null) {
    return () => {
      teardownSubscriptions();
    };
  }

  const unsubs: (() => void)[] = [];
  const register = (eventName: string, handler: (payload?: unknown) => void) => {
    try {
      const unsub = EventsOn(eventName, handler);
      if (typeof unsub === "function") {
        unsubs.push(unsub);
      }
    } catch {
      // Ignore when running outside Wails runtime.
    }
  };

  register("editor:queue:changed", (payload?: unknown) => {
    if (Array.isArray(payload) && payload.every(isEditQueueItem)) {
      setEditItems(payload);
    }
  });

  register("editor:progress", (payload?: unknown) => {
    if (isEditProgressPayload(payload)) {
      applyEditProgress(payload);
    }
  });

  register("analysis:changed", () => {
    void refreshAnalysisItems();
  });

  activeUnsubscribers = unsubs;
  void refresh();

  return () => {
    teardownSubscriptions();
  };
}

function teardownSubscriptions(): void {
  if (activeUnsubscribers === null) return;
  const unsubs = activeUnsubscribers;
  activeUnsubscribers = null;
  for (const unsub of unsubs) {
    unsub();
  }
}

export function resetProcessingQueueStore(): void {
  teardownSubscriptions();
  analysisRefreshInFlight = false;
  analysisRefreshQueued = false;
  data = INITIAL_DATA;
  cachedState = null;
  emitChange();
}

export function useProcessingQueueStore(): ProcessingQueueState;
export function useProcessingQueueStore<T>(
  selector: (state: ProcessingQueueState) => T,
): T;
export function useProcessingQueueStore<T>(
  selector?: (state: ProcessingQueueState) => T,
): ProcessingQueueState | T {
  const snapshot = useSyncExternalStore(subscribe, getState);
  return selector ? selector(snapshot) : snapshot;
}

useProcessingQueueStore.getState = getState;
useProcessingQueueStore.setState = setState;
useProcessingQueueStore.subscribe = subscribe;
