import { GetAnalysisStatus } from "../../wailsjs/go/backend/App";
import { backend } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import { canonicalizeScanPath } from "./pauseScanStore";
import {
  normalizeAnalysisPercent,
  normalizeAnalysisStage,
} from "../utils/analysisProgressLabel";

export type AnalysisStage = "waveform" | "pauses" | "both" | "";

export interface ActiveAutoAnalysis {
  readonly path: string;
  readonly canonPath: string;
  readonly revision: string;
  readonly stage: AnalysisStage;
  readonly percent: number | null;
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

function areActiveAutoEqual(
  a: ActiveAutoAnalysis | null,
  b: ActiveAutoAnalysis | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.canonPath === b.canonPath &&
    a.revision === b.revision &&
    a.stage === b.stage &&
    a.percent === b.percent
  );
}

let currentStatus: backend.AnalysisStatus | null = null;
let currentActive: ActiveAutoAnalysis | null = null;
let latestSequence = -1;
let initialized = false;
let unsubscribeEvent: (() => void) | null = null;
let refreshInFlight = false;

const statusListeners = new Set<() => void>();
const pathListeners = new Map<string, Set<() => void>>();

function notifyPath(canonPath: string): void {
  if (!canonPath) return;
  const listeners = pathListeners.get(canonPath);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

function notifyAllStatus(): void {
  for (const listener of statusListeners) {
    listener();
  }
}

function applySnapshot(raw: backend.AnalysisStatus): void {
  const next = backend.AnalysisStatus.createFrom(raw);
  const seq = typeof next.sequence === "number" ? next.sequence : 0;
  if (seq < latestSequence) {
    return;
  }
  latestSequence = seq;

  const prevActive = currentActive;
  const canon =
    next.state === "running" && next.currentPath
      ? canonicalizeScanPath(next.currentPath)
      : "";

  let nextActive: ActiveAutoAnalysis | null = null;
  if (next.state === "running" && canon) {
    const nextRevision = typeof next.currentRevision === "string" ? next.currentRevision.trim() : "";
    const rawPercent = normalizeAnalysisPercent(next.percent);
    const sameFile =
      prevActive !== null &&
      prevActive.canonPath === canon &&
      prevActive.revision === nextRevision;
    // Enforce monotone percent within the same running file/revision.
    const nextPercent =
      rawPercent !== null && sameFile && prevActive.percent !== null
        ? Math.max(prevActive.percent, rawPercent)
        : rawPercent;

    nextActive = {
      path: next.currentPath,
      canonPath: canon,
      revision: nextRevision,
      stage: normalizeAnalysisStage(next.currentStage),
      percent: nextPercent,
    };
  }

  currentStatus = next;
  currentActive = nextActive;

  if (!areActiveAutoEqual(prevActive, nextActive)) {
    if (prevActive && prevActive.canonPath !== nextActive?.canonPath) {
      notifyPath(prevActive.canonPath);
    }
    if (nextActive) {
      notifyPath(nextActive.canonPath);
    }
  }
  notifyAllStatus();
}

function fetchStatus(): void {
  if (refreshInFlight) return;
  refreshInFlight = true;
  let promise: Promise<backend.AnalysisStatus>;
  try {
    promise = GetAnalysisStatus();
  } catch {
    refreshInFlight = false;
    return;
  }
  void promise
    .then((snapshot) => {
      if (snapshot) {
        applySnapshot(snapshot);
      }
    })
    .catch(() => {
      // Ignore initial fetch errors; next event will refresh.
    })
    .finally(() => {
      refreshInFlight = false;
    });
}

function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;
  try {
    const unsub = EventsOn("analysis:changed", (payload?: unknown) => {
      if (isAnalysisStatusPayload(payload)) {
        applySnapshot(backend.AnalysisStatus.createFrom(payload));
        return;
      }
      fetchStatus();
    });
    if (typeof unsub === "function") {
      unsubscribeEvent = unsub;
    }
  } catch {
    unsubscribeEvent = null;
  }
  fetchStatus();
}

export function getAnalysisStatusSnapshot(): backend.AnalysisStatus | null {
  return currentStatus;
}

export function subscribeAnalysisStatus(listener: () => void): () => void {
  ensureInitialized();
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function getAutoAnalysisByPath(
  path: string,
  revision?: string,
): ActiveAutoAnalysis | null {
  if (!currentActive) return null;
  const canon = canonicalizeScanPath(path);
  if (!canon || currentActive.canonPath !== canon) return null;
  const trimmedRev = revision?.trim() || "";
  if (trimmedRev && currentActive.revision && currentActive.revision !== trimmedRev) {
    return null;
  }
  return currentActive;
}

export function subscribeAutoAnalysisByPath(
  path: string,
  listener: () => void,
): () => void {
  const canon = canonicalizeScanPath(path);
  if (!canon) return () => {};
  ensureInitialized();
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

export function resetAnalysisStatusStore(): void {
  if (unsubscribeEvent !== null) {
    unsubscribeEvent();
    unsubscribeEvent = null;
  }
  initialized = false;
  refreshInFlight = false;
  currentStatus = null;
  currentActive = null;
  latestSequence = -1;
  statusListeners.clear();
  pathListeners.clear();
}
