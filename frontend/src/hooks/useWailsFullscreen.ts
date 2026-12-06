import { useEffect, useRef, type RefObject } from "react";

export interface WailsWindowRuntime {
  readonly WindowGetPosition: () => Promise<{ x: number; y: number }>;
  readonly WindowGetSize: () => Promise<{ w: number; h: number }>;
  readonly WindowFullscreen: () => void;
  readonly WindowUnfullscreen: () => void;
  readonly WindowSetSize: (width: number, height: number) => void;
  readonly WindowSetPosition: (x: number, y: number) => void;
}

const RESTORE_GEOMETRY_DELAY_MS = 80;

function getWailsRuntime(): WailsWindowRuntime | undefined {
  return (window as Window & { runtime?: WailsWindowRuntime }).runtime;
}

function isContainerFullscreen(container: HTMLElement): boolean {
  const fsEl = document.fullscreenElement;
  return fsEl === container || (fsEl !== null && container.contains(fsEl));
}

/**
 * Synchronizes DOM fullscreen transitions on a player container with Wails v2
 * window fullscreen state, snapshotting and restoring window geometry on exit.
 */
export function useWailsFullscreen(
  containerRef: RefObject<HTMLElement | null>,
  onLog?: (message: string) => void,
): void {
  const onLogRef = useRef(onLog);
  onLogRef.current = onLog;

  useEffect(() => {
    let savedX = 0;
    let savedY = 0;
    let savedW = 0;
    let savedH = 0;
    let enteredFullscreen = false;
    let restoreTimerId: ReturnType<typeof setTimeout> | undefined;

    const onFSChange = async (): Promise<void> => {
      const container = containerRef.current;
      const rt = getWailsRuntime();
      if (!container || !rt) return;

      if (isContainerFullscreen(container)) {
        if (enteredFullscreen) return;
        enteredFullscreen = true;

        if (restoreTimerId !== undefined) {
          clearTimeout(restoreTimerId);
          restoreTimerId = undefined;
        }

        savedX = 0;
        savedY = 0;
        savedW = 0;
        savedH = 0;

        try {
          const [pos, size] = await Promise.all([
            rt.WindowGetPosition(),
            rt.WindowGetSize(),
          ]);
          savedX = pos?.x ?? 0;
          savedY = pos?.y ?? 0;
          savedW = size?.w ?? 0;
          savedH = size?.h ?? 0;
        } catch {
          // If geometry capture fails, proceed with fullscreen and skip restoration on exit.
        }

        if (!enteredFullscreen) return;

        onLogRef.current?.(
          `Video player entering fullscreen. Original window: ${savedW}x${savedH} at ${savedX},${savedY}`,
        );
        rt.WindowFullscreen();
        return;
      }

      if (!enteredFullscreen) return;
      enteredFullscreen = false;

      onLogRef.current?.(
        "Video player exiting fullscreen, restoring window size",
      );
      rt.WindowUnfullscreen();

      if (savedW > 0 && savedH > 0) {
        restoreTimerId = setTimeout(() => {
          restoreTimerId = undefined;
          rt.WindowSetSize(savedW, savedH);
          rt.WindowSetPosition(savedX, savedY);
        }, RESTORE_GEOMETRY_DELAY_MS);
      }
    };

    document.addEventListener("fullscreenchange", onFSChange);
    document.addEventListener("webkitfullscreenchange", onFSChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFSChange);
      document.removeEventListener("webkitfullscreenchange", onFSChange);
      if (restoreTimerId !== undefined) {
        clearTimeout(restoreTimerId);
      }
    };
  }, [containerRef]);
}
