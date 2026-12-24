import {
  CancelEditJob,
  DetectEditPauses,
} from "../../wailsjs/go/backend/App";
import type { backend } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import type { PauseReview } from "../utils/pauseReview";
import { normalizeAnalysisPercent } from "../utils/analysisProgressLabel";

export type PauseScanState =
  | { readonly status: "idle" }
  | { readonly status: "queued"; readonly jobId: string; readonly position: number }
  | {
      readonly status: "scanning";
      readonly jobId: string;
      readonly percent: number | null;
    }
  | { readonly status: "empty" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "done"; readonly count: number };

export interface PauseScanSnapshot {
  readonly state: PauseScanState;
  readonly completionVersion: number;
  readonly lastResult: readonly PauseReview[] | null;
  readonly manualStarted: boolean;
}

export interface ActivePauseScanItem {
  readonly key: string;
  readonly targetPath: string;
  readonly targetRevision: string;
  readonly jobId: string;
  readonly status: "queued" | "scanning";
  readonly position: number;
  readonly percent: number | null;
}

interface PauseScanEntry {
  readonly key: string;
  targetPath: string;
  targetRevision: string;
  state: PauseScanState;
  activeJobId: string | null;
  runToken: number;
  completionVersion: number;
  lastResult: readonly PauseReview[] | null;
  manualStarted: boolean;
  readonly listeners: Set<() => void>;
  snapshot: PauseScanSnapshot;
}

let pauseScanJobCounter = 0;

function createPauseScanJobId(): string {
  pauseScanJobCounter += 1;
  return `edit-pauses-${Date.now()}-${pauseScanJobCounter}`;
}

export function getScanErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return "Failed to detect pauses.";
}

export function normalizePauseCandidates(
  candidates: readonly backend.PauseCandidate[] | null | undefined,
): PauseReview[] {
  return (candidates ?? []).map((item) => ({
    id: item.id,
    reason: item.reason,
    startMs: item.startMs,
    endMs: item.endMs,
    decision: "pending",
  }));
}

export function canonicalizeScanPath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (!trimmed) return "";
  const collapsed = trimmed.replace(/(^\/\/)|\/+/g, (m) =>
    m === "//" ? "//" : "/",
  );
  const stripped =
    collapsed.length > 1 &&
    !/^[a-zA-Z]:\/$/.test(collapsed) &&
    collapsed.endsWith("/")
      ? collapsed.slice(0, -1)
      : collapsed;
  return /^[a-zA-Z]:\//.test(stripped) ? stripped.toLowerCase() : stripped;
}

export function makePauseScanKey(
  targetPath: string,
  targetRevision: string,
): string {
  const canon = canonicalizeScanPath(targetPath);
  if (!canon) return "";
  return `${canon}\0${targetRevision.trim()}`;
}

function isTerminalState(state: PauseScanState): boolean {
  return state.status !== "scanning" && state.status !== "queued";
}

function buildSnapshot(entry: PauseScanEntry): PauseScanSnapshot {
  return {
    state: entry.state,
    completionVersion: entry.completionVersion,
    lastResult: entry.lastResult,
    manualStarted: entry.manualStarted,
  };
}

function isEditProgressPayload(
  value: unknown,
): value is {
  jobId: string;
  path: string;
  revision: string;
  stage: string;
  percent: unknown;
} {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.jobId === "string" &&
    typeof candidate.path === "string" &&
    typeof candidate.revision === "string" &&
    typeof candidate.stage === "string"
  );
}

const IDLE_SNAPSHOT: PauseScanSnapshot = {
  state: { status: "idle" },
  completionVersion: 0,
  lastResult: null,
  manualStarted: false,
};

const EMPTY_ACTIVE_SCANS: readonly ActivePauseScanItem[] = [];

const entries = new Map<string, PauseScanEntry>();
const queue: string[] = [];
const allListeners = new Set<() => void>();
const pathListeners = new Map<string, Set<() => void>>();

let activeKey: string | null = null;
let globalRunToken = 0;
let activeScansSnapshot: readonly ActivePauseScanItem[] = EMPTY_ACTIVE_SCANS;
let progressUnsubscribe: (() => void) | null = null;

function ensureProgressListener(): void {
  if (progressUnsubscribe !== null) return;
  try {
    const unsub = EventsOn("editor:progress", (payload?: unknown) => {
      handleEditorProgress(payload);
    });
    if (typeof unsub === "function") {
      progressUnsubscribe = unsub;
    }
  } catch {
    progressUnsubscribe = null;
  }
}

function teardownProgressListener(): void {
  if (progressUnsubscribe !== null) {
    progressUnsubscribe();
    progressUnsubscribe = null;
  }
}

function rebuildActiveScansSnapshot(): void {
  const next: ActivePauseScanItem[] = [];
  for (const entry of entries.values()) {
    if (entry.state.status === "scanning") {
      next.push({
        key: entry.key,
        targetPath: entry.targetPath,
        targetRevision: entry.targetRevision,
        jobId: entry.state.jobId,
        status: "scanning",
        position: 0,
        percent: entry.state.percent,
      });
    } else if (entry.state.status === "queued") {
      next.push({
        key: entry.key,
        targetPath: entry.targetPath,
        targetRevision: entry.targetRevision,
        jobId: entry.state.jobId,
        status: "queued",
        position: entry.state.position,
        percent: null,
      });
    }
  }
  next.sort((a, b) => {
    if (a.status !== b.status) return a.status === "scanning" ? -1 : 1;
    return a.position - b.position;
  });
  activeScansSnapshot = next.length === 0 ? EMPTY_ACTIVE_SCANS : next;
}

function notifyAllAndPath(canonPath: string): void {
  rebuildActiveScansSnapshot();
  if (canonPath) {
    const listeners = pathListeners.get(canonPath);
    if (listeners) {
      for (const listener of listeners) {
        listener();
      }
    }
  }
  for (const listener of allListeners) {
    listener();
  }
}

function handleEditorProgress(payload: unknown): void {
  if (!isEditProgressPayload(payload)) return;
  if (payload.stage !== "detect") return;
  if (activeKey === null) return;

  const entry = entries.get(activeKey);
  if (!entry || entry.state.status !== "scanning") return;
  if (entry.activeJobId !== payload.jobId) return;

  const payloadKey = makePauseScanKey(payload.path, payload.revision);
  if (!payloadKey || payloadKey !== entry.key) return;

  const nextPercent = normalizeAnalysisPercent(payload.percent);
  if (nextPercent === null) return;

  // Enforce monotone progress during a single run.
  const currentPercent = entry.state.percent;
  if (currentPercent !== null && nextPercent <= currentPercent) return;

  entry.state = {
    status: "scanning",
    jobId: entry.state.jobId,
    percent: nextPercent,
  };
  refreshAndNotify(entry);
}

function ensureEntry(
  key: string,
  targetPath: string,
  targetRevision: string,
): PauseScanEntry {
  const existing = entries.get(key);
  if (existing) return existing;
  const entry: PauseScanEntry = {
    key,
    targetPath,
    targetRevision,
    state: { status: "idle" },
    activeJobId: null,
    runToken: 0,
    completionVersion: 0,
    lastResult: null,
    manualStarted: false,
    listeners: new Set(),
    snapshot: IDLE_SNAPSHOT,
  };
  entries.set(key, entry);
  return entry;
}

function refreshAndNotify(entry: PauseScanEntry): void {
  entry.snapshot = buildSnapshot(entry);
  for (const listener of entry.listeners) {
    listener();
  }
  const canon = canonicalizeScanPath(entry.targetPath || entry.key.split("\0")[0] || "");
  notifyAllAndPath(canon);
}

function releaseIfDetachedTerminal(entry: PauseScanEntry): void {
  if (entry.listeners.size === 0 && isTerminalState(entry.state)) {
    entries.delete(entry.key);
  }
}

function updateQueuePositions(): void {
  for (let i = 0; i < queue.length; i += 1) {
    const queuedEntry = entries.get(queue[i]);
    if (!queuedEntry || queuedEntry.state.status !== "queued") continue;
    const nextPosition = i + 1;
    if (queuedEntry.state.position !== nextPosition) {
      queuedEntry.state = {
        status: "queued",
        jobId: queuedEntry.state.jobId,
        position: nextPosition,
      };
      refreshAndNotify(queuedEntry);
    }
  }
}

function startEntry(entry: PauseScanEntry): void {
  ensureProgressListener();
  const jobId = entry.activeJobId ?? createPauseScanJobId();
  globalRunToken += 1;
  const runToken = globalRunToken;

  activeKey = entry.key;
  entry.activeJobId = jobId;
  entry.runToken = runToken;
  entry.manualStarted = true;
  entry.state = { status: "scanning", jobId, percent: null };
  refreshAndNotify(entry);

  void DetectEditPauses(jobId, entry.targetPath, entry.targetRevision)
    .then((candidates) => {
      if (entry.runToken !== runToken || activeKey !== entry.key) {
        return;
      }
      activeKey = null;
      entry.activeJobId = null;

      const normalized = normalizePauseCandidates(candidates);
      entry.lastResult = normalized;
      entry.completionVersion += 1;
      entry.state =
        normalized.length === 0
          ? { status: "empty" }
          : { status: "done", count: normalized.length };

      refreshAndNotify(entry);
      releaseIfDetachedTerminal(entry);
      pumpQueue();
    })
    .catch((err) => {
      if (entry.runToken !== runToken || activeKey !== entry.key) {
        return;
      }
      activeKey = null;
      entry.activeJobId = null;
      entry.state = { status: "error", message: getScanErrorMessage(err) };

      refreshAndNotify(entry);
      releaseIfDetachedTerminal(entry);
      pumpQueue();
    });
}

function pumpQueue(): void {
  if (activeKey !== null) return;
  while (queue.length > 0) {
    const nextKey = queue.shift();
    if (!nextKey) return;
    const nextEntry = entries.get(nextKey);
    if (!nextEntry || nextEntry.state.status !== "queued") {
      continue;
    }
    updateQueuePositions();
    startEntry(nextEntry);
    return;
  }
}

export function getPauseScanSnapshot(key: string): PauseScanSnapshot {
  if (!key) return IDLE_SNAPSHOT;
  const entry = entries.get(key);
  return entry ? entry.snapshot : IDLE_SNAPSHOT;
}

export function subscribePauseScan(
  key: string,
  listener: () => void,
): () => void {
  if (!key) {
    return () => {};
  }
  const entry = entries.get(key) ?? ensureEntry(key, "", "");
  entry.listeners.add(listener);

  return () => {
    entry.listeners.delete(listener);
    releaseIfDetachedTerminal(entry);
  };
}

export function getPauseScanSnapshotByPath(
  path: string,
  revision?: string,
): PauseScanSnapshot {
  const canon = canonicalizeScanPath(path);
  if (!canon) return IDLE_SNAPSHOT;

  const trimmedRev = revision?.trim() || "";
  if (trimmedRev) {
    const exact = entries.get(`${canon}\0${trimmedRev}`);
    if (exact) return exact.snapshot;
    return IDLE_SNAPSHOT;
  }

  let best: PauseScanEntry | null = null;
  for (const entry of entries.values()) {
    const entryCanon = canonicalizeScanPath(
      entry.targetPath || entry.key.split("\0")[0] || "",
    );
    if (entryCanon !== canon) continue;
    if (entry.state.status === "scanning") {
      return entry.snapshot;
    }
    if (entry.state.status === "queued" || best === null) {
      best = entry;
    }
  }
  return best ? best.snapshot : IDLE_SNAPSHOT;
}

export function subscribePauseScanByPath(
  path: string,
  listener: () => void,
): () => void {
  const canon = canonicalizeScanPath(path);
  if (!canon) {
    return () => {};
  }
  let set = pathListeners.get(canon);
  if (!set) {
    set = new Set();
    pathListeners.set(canon, set);
  }
  set.add(listener);

  return () => {
    const current = pathListeners.get(canon);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      pathListeners.delete(canon);
    }
  };
}

export function getActivePauseScansSnapshot(): readonly ActivePauseScanItem[] {
  return activeScansSnapshot;
}

export function subscribeAllPauseScans(listener: () => void): () => void {
  allListeners.add(listener);
  return () => {
    allListeners.delete(listener);
  };
}

export function requestPauseScan(
  targetPath: string,
  targetRevision: string,
): string {
  const key = makePauseScanKey(targetPath, targetRevision);
  if (!key) return "";

  const entry = ensureEntry(key, targetPath, targetRevision);
  entry.targetPath = targetPath;
  entry.targetRevision = targetRevision;

  if (
    entry.state.status === "scanning" ||
    entry.state.status === "queued"
  ) {
    return entry.state.jobId;
  }

  const jobId = createPauseScanJobId();
  entry.activeJobId = jobId;
  entry.manualStarted = true;

  if (activeKey === null) {
    startEntry(entry);
    return jobId;
  }

  if (!queue.includes(key)) {
    queue.push(key);
  }
  const position = queue.indexOf(key) + 1;
  entry.state = { status: "queued", jobId, position };
  refreshAndNotify(entry);
  return jobId;
}

export function cancelPauseScan(key: string, jobId?: string): void {
  if (!key) return;
  const entry = entries.get(key);
  if (!entry) return;
  if (entry.state.status !== "queued" && entry.state.status !== "scanning") {
    return;
  }
  if (jobId !== undefined && entry.state.jobId !== jobId) {
    return;
  }

  if (entry.state.status === "queued") {
    const idx = queue.indexOf(key);
    if (idx !== -1) {
      queue.splice(idx, 1);
    }
    entry.activeJobId = null;
    entry.state = { status: "idle" };
    updateQueuePositions();
    refreshAndNotify(entry);
    releaseIfDetachedTerminal(entry);
    return;
  }

  const canceledJobId = entry.state.jobId;
  entry.runToken = 0;
  entry.activeJobId = null;
  if (activeKey === key) {
    activeKey = null;
  }
  entry.state = { status: "idle" };
  refreshAndNotify(entry);
  releaseIfDetachedTerminal(entry);
  void CancelEditJob(canceledJobId).catch(() => {});
  pumpQueue();
}

export function shutdownPauseScanStore(): void {
  let jobIdToCancel: string | null = null;
  if (activeKey !== null) {
    const activeEntry = entries.get(activeKey);
    activeKey = null;
    if (activeEntry && activeEntry.state.status === "scanning") {
      jobIdToCancel = activeEntry.state.jobId;
      activeEntry.runToken = 0;
      activeEntry.activeJobId = null;
      activeEntry.state = { status: "idle" };
      refreshAndNotify(activeEntry);
      releaseIfDetachedTerminal(activeEntry);
    }
  }

  const queuedKeys = queue.splice(0, queue.length);
  for (const queuedKey of queuedKeys) {
    const queuedEntry = entries.get(queuedKey);
    if (!queuedEntry || queuedEntry.state.status !== "queued") continue;
    queuedEntry.activeJobId = null;
    queuedEntry.state = { status: "idle" };
    refreshAndNotify(queuedEntry);
    releaseIfDetachedTerminal(queuedEntry);
  }

  teardownProgressListener();

  if (jobIdToCancel !== null) {
    void CancelEditJob(jobIdToCancel).catch(() => {});
  }
}

export function resetPauseScanStore(): void {
  if (activeKey !== null) {
    const activeEntry = entries.get(activeKey);
    if (activeEntry) {
      activeEntry.runToken = 0;
      activeEntry.activeJobId = null;
      activeEntry.state = { status: "idle" };
    }
  }
  activeKey = null;
  queue.length = 0;
  for (const entry of entries.values()) {
    entry.runToken = 0;
    entry.activeJobId = null;
    entry.state = { status: "idle" };
    entry.manualStarted = false;
    entry.lastResult = null;
    entry.completionVersion = 0;
    entry.snapshot = IDLE_SNAPSHOT;
  }
  entries.clear();
  activeScansSnapshot = EMPTY_ACTIVE_SCANS;
  allListeners.clear();
  pathListeners.clear();
  teardownProgressListener();
}
