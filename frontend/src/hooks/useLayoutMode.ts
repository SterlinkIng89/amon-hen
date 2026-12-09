import { useEffect, useState } from "react";

export type LayoutMode = "standard" | "ultrawide";

export const ULTRAWIDE_MEDIA_QUERY = "(min-width: 2200px)";

function readLayoutMode(): LayoutMode {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "standard";
  }
  return window.matchMedia(ULTRAWIDE_MEDIA_QUERY).matches
    ? "ultrawide"
    : "standard";
}

/**
 * Returns the active viewport layout mode ("standard" or "ultrawide") based on
 * the 2200px ultrawide breakpoint, updating live on media query changes.
 */
export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(readLayoutMode);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const mediaQuery = window.matchMedia(ULTRAWIDE_MEDIA_QUERY);
    setMode(mediaQuery.matches ? "ultrawide" : "standard");

    const handleChange = (event: MediaQueryListEvent) => {
      setMode(event.matches ? "ultrawide" : "standard");
    };

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleChange);
      return () => {
        mediaQuery.removeEventListener("change", handleChange);
      };
    }

    mediaQuery.addListener(handleChange);
    return () => {
      mediaQuery.removeListener(handleChange);
    };
  }, []);

  return mode;
}
