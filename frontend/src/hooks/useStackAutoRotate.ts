import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

export interface UseStackAutoRotateOptions {
  readonly enabled: boolean;
  readonly paused: boolean;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly onAdvance: () => void;
  readonly intervalMs?: number;
}

const DEFAULT_ROTATE_INTERVAL_MS = 4500;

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
 * Runs an independent auto-rotation interval for a single multi-game card stack.
 * Automatically pauses when disabled, explicitly paused, scrolled out of view,
 * when the tab/window is hidden, or when reduced motion is preferred.
 */
export function useStackAutoRotate({
  enabled,
  paused,
  containerRef,
  onAdvance,
  intervalMs = DEFAULT_ROTATE_INTERVAL_MS,
}: UseStackAutoRotateOptions): void {
  const [isInViewport, setIsInViewport] = useState(true);
  const [isDocumentVisible, setIsDocumentVisible] = useState(
    isDocumentInitiallyVisible,
  );

  const onAdvanceRef = useRef(onAdvance);
  onAdvanceRef.current = onAdvance;

  useEffect(() => {
    if (!enabled) {
      return;
    }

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
  }, [enabled, containerRef]);

  useEffect(() => {
    if (!enabled || typeof document === "undefined") {
      return;
    }

    const handleVisibilityChange = () => {
      setIsDocumentVisible(document.visibilityState !== "hidden");
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [enabled]);

  useEffect(() => {
    if (
      !enabled ||
      paused ||
      !isInViewport ||
      !isDocumentVisible ||
      prefersReducedMotion()
    ) {
      return;
    }

    const timerId = window.setInterval(() => {
      onAdvanceRef.current();
    }, intervalMs);

    return () => {
      window.clearInterval(timerId);
    };
  }, [enabled, paused, isInViewport, isDocumentVisible, intervalMs]);
}
