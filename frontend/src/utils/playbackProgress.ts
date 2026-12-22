export interface PlaybackProgress {
  readonly seconds: number;
  readonly duration: number;
  readonly completed: boolean;
}

export const PLAYBACK_PROGRESS_STORAGE_KEY = "player_playback_progress";
export const PLAYBACK_PROGRESS_UPDATED_EVENT = "playback-progress-updated";
const PLAYBACK_PROGRESS_VERSION = 1;

export interface PlaybackProgressUpdatedDetail {
  readonly key: string;
}

interface StoredProgressRecord {
  version: number;
  entries: Record<string, PlaybackProgress>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidDuration(duration: unknown): duration is number {
  return typeof duration === "number" && Number.isFinite(duration) && duration > 0;
}

function clampSeconds(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  if (seconds > duration) return duration;
  return seconds;
}

function normalizeProgress(value: unknown): PlaybackProgress | null {
  if (!isRecord(value)) return null;
  const { seconds, duration, completed } = value;

  if (!isValidDuration(duration)) return null;
  if (typeof completed !== "boolean") return null;
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;

  if (completed) {
    return { seconds: 0, duration, completed: true };
  }

  return {
    seconds: clampSeconds(seconds, duration),
    duration,
    completed: false,
  };
}

function readStore(): Record<string, PlaybackProgress> {
  try {
    const raw = localStorage.getItem(PLAYBACK_PROGRESS_STORAGE_KEY);
    if (raw === null) return {};

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    if (parsed.version !== PLAYBACK_PROGRESS_VERSION) return {};
    if (!isRecord(parsed.entries)) return {};

    const entries: Record<string, PlaybackProgress> = {};
    for (const key of Object.keys(parsed.entries)) {
      const normalized = normalizeProgress(parsed.entries[key]);
      if (normalized !== null) {
        entries[key] = normalized;
      }
    }
    return entries;
  } catch {
    return {};
  }
}

function writeStore(entries: Record<string, PlaybackProgress>): void {
  const record: StoredProgressRecord = {
    version: PLAYBACK_PROGRESS_VERSION,
    entries,
  };
  try {
    localStorage.setItem(PLAYBACK_PROGRESS_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota or unavailability errors.
  }
}

export function readProgress(key: string): PlaybackProgress | null {
  if (!key) return null;
  const entries = readStore();
  if (!Object.prototype.hasOwnProperty.call(entries, key)) {
    return null;
  }
  return entries[key] ?? null;
}

export function saveProgress(key: string, value: PlaybackProgress): void {
  if (!key) return;
  const normalized = normalizeProgress(value);
  if (normalized === null) return;

  const entries = readStore();
  entries[key] = normalized;
  writeStore(entries);

  window.dispatchEvent(
    new CustomEvent<PlaybackProgressUpdatedDetail>(
      PLAYBACK_PROGRESS_UPDATED_EVENT,
      { detail: { key } },
    ),
  );
}

export function clearProgress(key: string): void {
  if (!key) return;
  const entries = readStore();
  if (!Object.prototype.hasOwnProperty.call(entries, key)) return;

  delete entries[key];
  writeStore(entries);

  window.dispatchEvent(
    new CustomEvent<PlaybackProgressUpdatedDetail>(
      PLAYBACK_PROGRESS_UPDATED_EVENT,
      { detail: { key } },
    ),
  );
}
