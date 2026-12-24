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

interface AppState {
  queue: QueueItem[];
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

let state: AppState = {
  queue: [],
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
  state = { ...state, ...incoming };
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

