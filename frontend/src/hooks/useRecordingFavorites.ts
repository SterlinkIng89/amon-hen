import { useSyncExternalStore } from "react";

export const RECORDING_FAVORITES_STORAGE_KEY = "amon-hen-recording-favorites:v1";

const STORAGE_VERSION = 1;

interface PersistedRecordingFavorites {
  readonly version: number;
  readonly paths: readonly string[];
}

function readFavoritesFromStorage(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(RECORDING_FAVORITES_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return new Set<string>();
    }
    if (
      !("version" in parsed) ||
      parsed.version !== STORAGE_VERSION ||
      !("paths" in parsed) ||
      !Array.isArray(parsed.paths)
    ) {
      return new Set<string>();
    }
    const next = new Set<string>();
    for (const entry of parsed.paths) {
      if (typeof entry === "string" && entry.length > 0) {
        next.add(entry);
      }
    }
    return next;
  } catch {
    return new Set<string>();
  }
}

function writeFavoritesToStorage(paths: ReadonlySet<string>): void {
  try {
    const payload: PersistedRecordingFavorites = {
      version: STORAGE_VERSION,
      paths: Array.from(paths),
    };
    localStorage.setItem(RECORDING_FAVORITES_STORAGE_KEY, JSON.stringify(payload));
  } catch {}
}

let favoritesSnapshot: ReadonlySet<string> = readFavoritesFromStorage();

type Listener = () => void;
const listeners = new Set<Listener>();

function emitChange(): void {
  listeners.forEach((listener) => listener());
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key === RECORDING_FAVORITES_STORAGE_KEY || event.key === null) {
    favoritesSnapshot = readFavoritesFromStorage();
    emitChange();
  }
}

function subscribe(listener: Listener): () => void {
  if (listeners.size === 0 && typeof window !== "undefined") {
    window.addEventListener("storage", handleStorageEvent);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", handleStorageEvent);
    }
  };
}

function getSnapshot(): ReadonlySet<string> {
  return favoritesSnapshot;
}

function toggleFavorite(path: string): void {
  if (!path) return;
  const next = new Set(favoritesSnapshot);
  if (next.has(path)) {
    next.delete(path);
  } else {
    next.add(path);
  }
  favoritesSnapshot = next;
  writeFavoritesToStorage(next);
  emitChange();
}

export function useRecordingFavorites(): {
  readonly favorites: ReadonlySet<string>;
  readonly toggleFavorite: (path: string) => void;
} {
  const favorites = useSyncExternalStore(subscribe, getSnapshot);
  return { favorites, toggleFavorite };
}
