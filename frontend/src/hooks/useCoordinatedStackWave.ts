import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

export interface UseCoordinatedStackWaveOptions {
  readonly rotatableIds: readonly string[];
  readonly pausedIds: ReadonlySet<string>;
  readonly paused: boolean;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly onAdvanceId: (stintId: string) => void;
  readonly intervalMs?: number;
}

const DEFAULT_WAVE_INTERVAL_MS = 4500;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function isDocumentInitiallyVisible(): boolean {
  if (typeof document === "undefined") {
    return true;
  }
  return document.visibilityState !== "hidden";
}

/**
 * Schedules a single coordinated wave across multi-game card stacks, advancing
 * one non-paused stack per tick. Automatically pauses when scrolled out of
 * view, when the tab/window is hidden, or when reduced motion is preferred.
 */
export function useCoordinatedStackWave({
  rotatableIds,
  pausedIds,
  paused,
  containerRef,
  onAdvanceId,
  intervalMs = DEFAULT_WAVE_INTERVAL_MS,
}: UseCoordinatedStackWaveOptions): void {
  const [isInViewport, setIsInViewport] = useState(true);
  const [isDocumentVisible, setIsDocumentVisible] = useState(
    isDocumentInitiallyVisible,
  );

  const onAdvanceIdRef = useRef(onAdvanceId);
  onAdvanceIdRef.current = onAdvanceId;

  const rotatableIdsRef = useRef(rotatableIds);
  rotatableIdsRef.current = rotatableIds;

  const pausedIdsRef = useRef(pausedIds);
  pausedIdsRef.current = pausedIds;

  const cursorRef = useRef(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setIsInViewport(entry.isIntersecting);
      }
    });

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [containerRef]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const handleVisibilityChange = () => {
      setIsDocumentVisible(document.visibilityState !== "hidden");
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const hasEligibleStack = rotatableIds.some((id) => !pausedIds.has(id));

  useEffect(() => {
    if (
      paused ||
      !isInViewport ||
      !isDocumentVisible ||
      !hasEligibleStack ||
      prefersReducedMotion()
    ) {
      return;
    }

    const timerId = window.setInterval(() => {
      const ids = rotatableIdsRef.current;
      if (ids.length === 0) {
        return;
      }

      const currentPaused = pausedIdsRef.current;
      const startCursor = cursorRef.current % ids.length;

      for (let offset = 0; offset < ids.length; offset++) {
        const idx = (startCursor + offset) % ids.length;
        const candidateId = ids[idx];
        if (candidateId !== undefined && !currentPaused.has(candidateId)) {
          cursorRef.current = (idx + 1) % ids.length;
          onAdvanceIdRef.current(candidateId);
          return;
        }
      }
    }, intervalMs);

    return () => {
      window.clearInterval(timerId);
    };
  }, [paused, isInViewport, isDocumentVisible, hasEligibleStack, intervalMs]);
}
