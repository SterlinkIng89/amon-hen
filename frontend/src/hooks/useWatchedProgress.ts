import { useEffect, useState } from "react";
import {
  PLAYBACK_PROGRESS_STORAGE_KEY,
  PLAYBACK_PROGRESS_UPDATED_EVENT,
  readProgress,
} from "../utils/playbackProgress";

function getWatchedProgressPercent(key: string): number | null {
  const saved = readProgress(key);
  if (!saved) return null;
  if (saved.completed) return 100;
  if (saved.seconds <= 0) return null;
  return Math.max(0, Math.min(100, (saved.seconds / saved.duration) * 100));
}

export function useWatchedProgress(
  key: string,
  enabled: boolean,
): number | null {
  const [watchedProgress, setWatchedProgress] = useState<number | null>(() =>
    enabled && key ? getWatchedProgressPercent(key) : null,
  );

  useEffect(() => {
    if (!enabled || !key) {
      setWatchedProgress(null);
      return;
    }

    const syncProgress = () => {
      setWatchedProgress(getWatchedProgressPercent(key));
    };

    const handleProgressUpdate = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (
        typeof detail !== "object" ||
        detail === null ||
        !("key" in detail) ||
        detail.key === key
      ) {
        syncProgress();
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === PLAYBACK_PROGRESS_STORAGE_KEY || event.key === null) {
        syncProgress();
      }
    };

    syncProgress();
    window.addEventListener(PLAYBACK_PROGRESS_UPDATED_EVENT, handleProgressUpdate);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(PLAYBACK_PROGRESS_UPDATED_EVENT, handleProgressUpdate);
      window.removeEventListener("storage", handleStorage);
    };
  }, [enabled, key]);

  return watchedProgress;
}
