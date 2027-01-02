import { useEffect, useRef, useState } from "react";
import {
  resolveStudioLayoutMode,
  type StudioLayoutMode,
} from "../utils/thumbnailStudioLayout";

export interface UseStudioLayoutModeResult<T extends HTMLElement> {
  readonly ref: React.RefObject<T | null>;
  readonly mode: StudioLayoutMode;
}

/**
 * Tracks the Thumbnail Studio container width with ResizeObserver and returns
 * the active layout mode without re-rendering when the mode is unchanged.
 */
export function useStudioLayoutMode<
  T extends HTMLElement = HTMLDivElement,
>(): UseStudioLayoutModeResult<T> {
  const ref = useRef<T | null>(null);
  const modeRef = useRef<StudioLayoutMode>("compact");
  const [mode, setMode] = useState<StudioLayoutMode>("compact");

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }

    const measure = () => {
      const nextWidth = Math.round(el.getBoundingClientRect().width);
      const nextMode = resolveStudioLayoutMode(nextWidth);
      if (nextMode === modeRef.current) {
        return;
      }
      modeRef.current = nextMode;
      setMode(nextMode);
    };

    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, []);

  return { ref, mode };
}
