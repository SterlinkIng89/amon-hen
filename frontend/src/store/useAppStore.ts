/**
 * Lightweight store built with useSyncExternalStore (React 18 built-in).
 * Same API surface as Zustand's create() but zero external dependencies.
 */
import { useSyncExternalStore } from "react";
import { QueueItem } from "../components/youtube/UploadQueue";
import {
  DEFAULT_QUEUE_START_MODE,
  isQueueStartMode,
  type QueueStartMode,
} from "../utils/queueScheduler";
import {
  ViewMode,
  PlaylistPrivacy,
  SortMode,
  LibraryGroupMode,
  CardDensity,
  ThumbnailBatchJob,
  DescriptionBatchJob,
} from "../types";


export const STARTUP_PAGE_OPTIONS = [
  { value: "last", label: "Last opened page" },
  { value: "grid", label: "Library" },
  { value: "channel", label: "Channel" },
  { value: "stats", label: "YT Stats" },
  { value: "steam", label: "Steam" },
  { value: "queue", label: "Queue" },
] as const satisfies readonly {
  value: "last" | Exclude<ViewMode, "player">;
  label: string;
}[];

export type StartupPage = (typeof STARTUP_PAGE_OPTIONS)[number]["value"];

export type BatchProgress =
  | { kind: "idle" }
  | { kind: "active" | "complete"; percent: number };

interface BatchLedgerEntry {
  uploaded: number;
  total: number;
  status: QueueItem["status"];
}

interface BatchLedger {
  active: boolean;
  entries: Map<string, BatchLedgerEntry>;
  lastPercent: number;
}

function createEmptyBatchLedger(): BatchLedger {
  return {
    active: false,
    entries: new Map(),
    lastPercent: 0,
  };
}

function isBatchStartStatus(status: QueueItem["status"]): boolean {
  return status === "uploading" || status === "processing";
}

function isBatchMemberStatus(status: QueueItem["status"]): boolean {
  return (
    status === "pending" ||
    status === "uploading" ||
    status === "processing" ||
    status === "interrupted"
  );
}

function percentToBytes(percent: number, total: number): number {
  const clampedPct = Math.min(Math.max(percent, 0), 100);
  return Math.round((clampedPct / 100) * total);
}

function resolveUploadedBytes(
  item: QueueItem,
  total: number,
  prev?: BatchLedgerEntry,
): number {
  switch (item.status) {
    case "done":
      return total;
    case "pending":
      if (item.resumedFrom !== undefined && item.resumedFrom > 0) {
        return item.resumedFrom;
      }
      return prev && prev.status === "interrupted" && prev.uploaded > 0
        ? prev.uploaded
        : 0;
    case "uploading":
    case "processing":
    case "interrupted": {
      if (item.bytesUploaded !== undefined) {
        return item.bytesUploaded;
      }
      const preferResumed =
        item.resumedFrom !== undefined &&
        (item.status === "interrupted" ||
          (item.status === "uploading" && item.progress === 0));
      if (preferResumed) {
        return item.resumedFrom ?? 0;
      }
      if (total > 0 && (item.status !== "interrupted" || item.progress > 0)) {
        return percentToBytes(item.progress, total);
      }
      return prev?.uploaded ?? 0;
    }
    default:
      return 0;
  }
}

function computeBatchEntry(
  item: QueueItem,
  prev?: BatchLedgerEntry,
): BatchLedgerEntry {
  const total =
    item.totalBytes !== undefined && item.totalBytes > 0
      ? item.totalBytes
      : item.size > 0
        ? item.size
        : prev?.total ?? 0;
  const rawUploaded = resolveUploadedBytes(item, total, prev);
  const uploaded =
    total > 0 ? Math.min(Math.max(rawUploaded, 0), total) : 0;

  return {
    uploaded,
    total,
    status: item.status,
  };
}

function deriveBatchProgress(
  entries: Map<string, BatchLedgerEntry>,
  lastPercent: number,
): { nextLedger: BatchLedger; batchProgress: BatchProgress } {
  if (entries.size === 0) {
    return {
      nextLedger: createEmptyBatchLedger(),
      batchProgress: { kind: "idle" },
    };
  }

  let totalBytes = 0;
  let uploadedBytes = 0;
  let allDone = true;

  for (const entry of entries.values()) {
    totalBytes += entry.total;
    uploadedBytes += entry.uploaded;
    if (entry.status !== "done") {
      allDone = false;
    }
  }

  if (allDone) {
    return {
      nextLedger: createEmptyBatchLedger(),
      batchProgress: { kind: "complete", percent: 100 },
    };
  }

  const percent =
    totalBytes <= 0
      ? lastPercent
      : Math.min(99, Math.max(0, Math.floor((100 * uploadedBytes) / totalBytes)));

  return {
    nextLedger: {
      active: true,
      entries,
      lastPercent: percent,
    },
    batchProgress: { kind: "active", percent },
  };
}

function reconcileBatchLedger(
  ledger: BatchLedger,
  nextQueue: readonly QueueItem[],
): { nextLedger: BatchLedger; batchProgress: BatchProgress } {
  if (!ledger.active) {
    const hasActiveUpload = nextQueue.some((item) =>
      isBatchStartStatus(item.status),
    );
    if (!hasActiveUpload) {
      return {
        nextLedger: createEmptyBatchLedger(),
        batchProgress: { kind: "idle" },
      };
    }

    const entries = new Map<string, BatchLedgerEntry>();
    for (const item of nextQueue) {
      if (isBatchMemberStatus(item.status)) {
        entries.set(item.id, computeBatchEntry(item));
      }
    }
    return deriveBatchProgress(entries, 0);
  }

  const nextEntries = new Map<string, BatchLedgerEntry>();
  const seenIds = new Set<string>();

  for (const item of nextQueue) {
    seenIds.add(item.id);
    const prev = ledger.entries.get(item.id);
    if (prev) {
      if (item.status === "error") {
        continue;
      }
      nextEntries.set(item.id, computeBatchEntry(item, prev));
    } else if (isBatchMemberStatus(item.status)) {
      nextEntries.set(item.id, computeBatchEntry(item));
    }
  }

  for (const [id, prev] of ledger.entries.entries()) {
    if (!seenIds.has(id) && prev.status === "done") {
      nextEntries.set(id, prev);
    }
  }

  return deriveBatchProgress(nextEntries, ledger.lastPercent);
}

interface AppState {
  queue: QueueItem[];
  batchProgress: BatchProgress;
  queueRunning: boolean;
  queueStartMode: QueueStartMode;
  queueAddedAt: number; // timestamp bump — changes every time an item is added
  queueDoneAt: number; // timestamp bump — changes every time an item finishes
  ytAuthed: boolean;
  view: ViewMode;
  startupPage: StartupPage;
  sortMode: SortMode;
  groupMode: LibraryGroupMode;
  cardDensity: CardDensity;
  filterUploaded: boolean;
  selectedIndex: number;
  defaultPlaylistPrivacy: PlaylistPrivacy;
  defaultVideoPrivacy: PlaylistPrivacy;
  defaultVideoDescription: string;
  thumbnailBatches: Record<string, ThumbnailBatchJob>;
  descriptionBatches: Record<string, DescriptionBatchJob>;
}

// ─── Persistence helpers ──────────────────────────────────────────────────────

const PREFS_KEY = "amon-hen-prefs";

const VALID_STARTUP_PAGES = new Set<string>(
  STARTUP_PAGE_OPTIONS.map((opt) => opt.value),
);
const VALID_VIEWS = new Set<string>([
  "grid",
  "player",
  "channel",
  "stats",
  "steam",
  "queue",
]);

function isStartupPage(value: unknown): value is StartupPage {
  return typeof value === "string" && VALID_STARTUP_PAGES.has(value);
}

function isViewMode(value: unknown): value is ViewMode {
  return typeof value === "string" && VALID_VIEWS.has(value);
}

function loadPersistedPrefs(): Partial<AppState> {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Partial<AppState>;
  } catch {
    return {};
  }
}

function savePersistedPrefs(state: AppState) {
  try {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        view: state.view,
        startupPage: state.startupPage,
        sortMode: state.sortMode,
        groupMode: state.groupMode,
        cardDensity: state.cardDensity,
        filterUploaded: state.filterUploaded,
        selectedIndex: state.selectedIndex,
        defaultPlaylistPrivacy: state.defaultPlaylistPrivacy,
        defaultVideoPrivacy: state.defaultVideoPrivacy,
        defaultVideoDescription: state.defaultVideoDescription,
        queueStartMode: state.queueStartMode,
      }),
    );
  } catch {}
}

// ─── Store implementation ─────────────────────────────────────────────────────

const saved = loadPersistedPrefs();
const initialStartupPage: StartupPage = isStartupPage(saved.startupPage)
  ? saved.startupPage
  : "last";
const initialSavedView: ViewMode = isViewMode(saved.view) ? saved.view : "grid";
const initialView: ViewMode =
  initialStartupPage === "last" ? initialSavedView : initialStartupPage;

let batchLedger: BatchLedger = createEmptyBatchLedger();

let state: AppState = {
  queue: [],
  batchProgress: { kind: "idle" },
  queueRunning: false,
  queueStartMode: isQueueStartMode(saved.queueStartMode)
    ? saved.queueStartMode
    : DEFAULT_QUEUE_START_MODE,
  queueAddedAt: 0,
  queueDoneAt: 0,
  ytAuthed: false,
  view: initialView,
  startupPage: initialStartupPage,
  sortMode: (saved.sortMode as SortMode) ?? "date",
  groupMode: (saved.groupMode as LibraryGroupMode) ?? "date",
  cardDensity: (saved.cardDensity as CardDensity) ?? "default",
  filterUploaded: saved.filterUploaded ?? false,
  selectedIndex: saved.selectedIndex ?? -1,
  defaultPlaylistPrivacy:
    (saved.defaultPlaylistPrivacy as PlaylistPrivacy) ?? "public",
  defaultVideoPrivacy:
    (saved.defaultVideoPrivacy as PlaylistPrivacy) ?? "unlisted",
  defaultVideoDescription: saved.defaultVideoDescription ?? "",
  thumbnailBatches: {},
  descriptionBatches: {},
};

type Listener = () => void;
const listeners = new Set<Listener>();

function getSnapshot() {
  return state;
}

function setState(
  patch: Partial<AppState> | ((prev: AppState) => Partial<AppState>),
) {
  const incoming = typeof patch === "function" ? patch(state) : patch;
  const prevState = state;
  let nextState: AppState = { ...state, ...incoming };
  if (incoming.queue !== undefined) {
    const { nextLedger, batchProgress } = reconcileBatchLedger(
      batchLedger,
      incoming.queue,
    );
    batchLedger = nextLedger;
    nextState = { ...nextState, batchProgress };
  } else if (incoming.batchProgress?.kind === "idle") {
    batchLedger = createEmptyBatchLedger();
  }
  state = nextState;
  if (
    prevState.view !== state.view ||
    prevState.startupPage !== state.startupPage ||
    prevState.sortMode !== state.sortMode ||
    prevState.groupMode !== state.groupMode ||
    prevState.cardDensity !== state.cardDensity ||
    prevState.filterUploaded !== state.filterUploaded ||
    prevState.selectedIndex !== state.selectedIndex ||
    prevState.defaultPlaylistPrivacy !== state.defaultPlaylistPrivacy ||
    prevState.defaultVideoPrivacy !== state.defaultVideoPrivacy ||
    prevState.defaultVideoDescription !== state.defaultVideoDescription ||
    prevState.queueStartMode !== state.queueStartMode
  ) {
    savePersistedPrefs(state);
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ─── Stable Module-level Action Setters ─────────────────────────────────────────

const BLOCKED_QUEUE_STATUSES: ReadonlySet<QueueItem["status"]> = new Set([
  "pending",
  "uploading",
  "processing",
  "done",
]);

export function isQueueBlockedStatus(status: QueueItem["status"]): boolean {
  return BLOCKED_QUEUE_STATUSES.has(status);
}

export function hasActiveOrCompletedQueueEntry(
  queue: readonly QueueItem[],
  videoPath: string,
): boolean {
  const existing = queue.find((item) => item.videoPath === videoPath);
  return existing ? isQueueBlockedStatus(existing.status) : false;
}

export function mergeQueueItems(
  existing: readonly QueueItem[],
  incoming: readonly QueueItem[],
  position: "append" | "prepend" = "append",
): { nextQueue: QueueItem[]; addedPaths: string[] } {
  const seenIncoming = new Set<string>();
  const nextQueue = [...existing];
  const addedPaths: string[] = [];

  for (const item of incoming) {
    if (seenIncoming.has(item.videoPath)) continue;
    seenIncoming.add(item.videoPath);

    const existingIdx = nextQueue.findIndex(
      (q) => q.videoPath === item.videoPath,
    );
    if (existingIdx !== -1) {
      if (isQueueBlockedStatus(nextQueue[existingIdx].status)) {
        continue;
      }
      nextQueue[existingIdx] = item;
      addedPaths.push(item.videoPath);
      continue;
    }

    if (position === "prepend") {
      nextQueue.unshift(item);
    } else {
      nextQueue.push(item);
    }
    addedPaths.push(item.videoPath);
  }

  return { nextQueue, addedPaths };
}

const setQueue = (
  queueOrUpdater: QueueItem[] | ((prev: QueueItem[]) => QueueItem[]),
) => {
  setState((prev) => ({
    queue:
      typeof queueOrUpdater === "function"
        ? queueOrUpdater(prev.queue)
        : queueOrUpdater,
  }));
};

const addToQueue = (
  items: QueueItem[],
  position: "append" | "prepend" = "append",
): string[] => {
  const { nextQueue, addedPaths } = mergeQueueItems(
    state.queue,
    items,
    position,
  );
  if (addedPaths.length === 0) return [];
  setState({
    queue: nextQueue,
    queueAddedAt: Date.now(),
  });
  return addedPaths;
};

const bumpQueueAdded = () => setState({ queueAddedAt: Date.now() });
const bumpQueueDone = () => setState({ queueDoneAt: Date.now() });
const setQueueRunning = (queueRunning: boolean) => setState({ queueRunning });
const setQueueStartMode = (queueStartMode: QueueStartMode) =>
  setState({ queueStartMode });
const setYtAuthed = (ytAuthed: boolean) => setState({ ytAuthed });
const setView = (view: ViewMode) => setState({ view });
const setStartupPage = (startupPage: StartupPage) => setState({ startupPage });
const setSortMode = (sortMode: SortMode) => setState({ sortMode });
const setGroupMode = (groupMode: LibraryGroupMode) => setState({ groupMode });
const setCardDensity = (cardDensity: CardDensity) => setState({ cardDensity });
const setFilterUploaded = (filterUploaded: boolean) =>
  setState({ filterUploaded });
const setSelectedIndex = (selectedIndex: number) => setState({ selectedIndex });
const setDefaultPlaylistPrivacy = (defaultPlaylistPrivacy: PlaylistPrivacy) =>
  setState({ defaultPlaylistPrivacy });
const setDefaultVideoPrivacy = (defaultVideoPrivacy: PlaylistPrivacy) =>
  setState({ defaultVideoPrivacy });
const setDefaultVideoDescription = (defaultVideoDescription: string) =>
  setState({ defaultVideoDescription });

const setThumbnailBatch = (
  batchKey: string,
  jobOrUpdater:
    | ThumbnailBatchJob
    | ((prev: ThumbnailBatchJob | undefined) => ThumbnailBatchJob),
) => {
  setState((prev) => ({
    thumbnailBatches: {
      ...prev.thumbnailBatches,
      [batchKey]:
        typeof jobOrUpdater === "function"
          ? jobOrUpdater(prev.thumbnailBatches[batchKey])
          : jobOrUpdater,
    },
  }));
};

const setDescriptionBatch = (
  batchKey: string,
  jobOrUpdater:
    | DescriptionBatchJob
    | ((prev: DescriptionBatchJob | undefined) => DescriptionBatchJob),
) => {
  setState((prev) => ({
    descriptionBatches: {
      ...prev.descriptionBatches,
      [batchKey]:
        typeof jobOrUpdater === "function"
          ? jobOrUpdater(prev.descriptionBatches[batchKey])
          : jobOrUpdater,
    },
  }));
};

const clearBatchJobs = () =>
  setState({
    thumbnailBatches: {},
    descriptionBatches: {},
  });

const storeActions = {
  setQueue,
  addToQueue,
  bumpQueueAdded,
  bumpQueueDone,
  setQueueRunning,
  setQueueStartMode,
  setYtAuthed,
  setView,
  setStartupPage,
  setSortMode,
  setGroupMode,
  setCardDensity,
  setFilterUploaded,
  setSelectedIndex,
  setDefaultPlaylistPrivacy,
  setDefaultVideoPrivacy,
  setDefaultVideoDescription,
  setThumbnailBatch,
  setDescriptionBatch,
  clearBatchJobs,
};

// ─── React hook ───────────────────────────────────────────────────────────────

export function useAppStore() {
  const s = useSyncExternalStore(subscribe, getSnapshot);

  return {
    ...s,
    ...storeActions,
  };
}

useAppStore.getState = () => ({ ...getSnapshot(), ...storeActions });
useAppStore.setState = setState;

