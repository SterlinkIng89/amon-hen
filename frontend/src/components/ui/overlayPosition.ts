export interface ViewportBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export function clampCoord(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Returns the active visible viewport bounds in CSS pixels.
 * Uses visualViewport when available so browser zoom and Windows DPI scaling
 * are not double-applied, and falls back to the layout client area.
 */
export function getActiveViewportBounds(): ViewportBounds {
  if (typeof window === "undefined") {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }

  const visual = window.visualViewport;
  if (visual && visual.width > 0 && visual.height > 0) {
    return {
      left: visual.offsetLeft,
      top: visual.offsetTop,
      right: visual.offsetLeft + visual.width,
      bottom: visual.offsetTop + visual.height,
      width: visual.width,
      height: visual.height,
    };
  }

  const docEl = typeof document !== "undefined" ? document.documentElement : undefined;
  const width =
    docEl && docEl.clientWidth > 0
      ? Math.min(window.innerWidth, docEl.clientWidth)
      : window.innerWidth;
  const height =
    docEl && docEl.clientHeight > 0
      ? Math.min(window.innerHeight, docEl.clientHeight)
      : window.innerHeight;

  return {
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
  };
}

/**
 * Subscribes to viewport resize, capture-phase scroll (including translated
 * scroll layers), visualViewport zoom/pan, and optional ResizeObserver targets.
 */
export function subscribeOverlayPositionUpdates(
  onUpdate: () => void,
  observeElements: ReadonlyArray<HTMLElement | null | undefined>,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  window.addEventListener("resize", onUpdate);
  window.addEventListener("scroll", onUpdate, true);

  const visual = window.visualViewport;
  if (visual) {
    visual.addEventListener("resize", onUpdate);
    visual.addEventListener("scroll", onUpdate);
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      onUpdate();
    });
    for (const element of observeElements) {
      if (element) {
        resizeObserver.observe(element);
      }
    }
  }

  return () => {
    window.removeEventListener("resize", onUpdate);
    window.removeEventListener("scroll", onUpdate, true);
    if (visual) {
      visual.removeEventListener("resize", onUpdate);
      visual.removeEventListener("scroll", onUpdate);
    }
    resizeObserver?.disconnect();
  };
}
