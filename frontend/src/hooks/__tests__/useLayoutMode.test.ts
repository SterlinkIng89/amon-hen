import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import tailwindConfigSource from "../../../tailwind.config.js?raw";
import { ULTRAWIDE_MEDIA_QUERY, useLayoutMode } from "../useLayoutMode";

type ChangeListener = (event: MediaQueryListEvent) => void;

interface MockMediaQueryController {
  readonly setMatches: (nextMatches: boolean) => void;
  readonly setViewportWidth: (widthPx: number) => void;
  readonly addEventListener: ReturnType<typeof vi.fn>;
  readonly removeEventListener: ReturnType<typeof vi.fn>;
}

const ULTRAWIDE_BREAKPOINT_PX = 2200;

function extractMinWidthPx(source: string, pattern: RegExp): number | null {
  const match = source.match(pattern);
  if (!match?.[1]) {
    return null;
  }
  return Number.parseInt(match[1], 10);
}

function installMockMatchMedia(
  initialMatches: boolean,
): MockMediaQueryController {
  let currentMatches = initialMatches;
  const listeners = new Set<ChangeListener>();

  const emit = (nextMatches: boolean) => {
    currentMatches = nextMatches;
    const event = {
      matches: nextMatches,
      media: ULTRAWIDE_MEDIA_QUERY,
    } as MediaQueryListEvent;
    for (const listener of listeners) {
      listener(event);
    }
  };

  const addEventListener = vi.fn((event: string, listener: ChangeListener) => {
    if (event === "change") {
      listeners.add(listener);
    }
  });

  const removeEventListener = vi.fn(
    (event: string, listener: ChangeListener) => {
      if (event === "change") {
        listeners.delete(listener);
      }
    },
  );

  const mql = {
    get matches() {
      return currentMatches;
    },
    media: ULTRAWIDE_MEDIA_QUERY,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener,
    removeEventListener,
    dispatchEvent: vi.fn(),
  };

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockReturnValue(mql),
  });

  return {
    setMatches: emit,
    setViewportWidth: (widthPx: number) => {
      emit(widthPx >= ULTRAWIDE_BREAKPOINT_PX);
    },
    addEventListener,
    removeEventListener,
  };
}

describe("useLayoutMode", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
    vi.restoreAllMocks();
  });

  it("returns standard when viewport is below 2200px", () => {
    installMockMatchMedia(false);

    const { result } = renderHook(() => useLayoutMode());

    expect(result.current).toBe("standard");
    expect(window.matchMedia).toHaveBeenCalledWith(ULTRAWIDE_MEDIA_QUERY);
  });

  it("returns ultrawide when viewport matches 2200px or wider", () => {
    installMockMatchMedia(true);

    const { result } = renderHook(() => useLayoutMode());

    expect(result.current).toBe("ultrawide");
  });

  it("updates live when media query match state changes", () => {
    const controller = installMockMatchMedia(false);

    const { result } = renderHook(() => useLayoutMode());
    expect(result.current).toBe("standard");

    act(() => {
      controller.setMatches(true);
    });
    expect(result.current).toBe("ultrawide");

    act(() => {
      controller.setMatches(false);
    });
    expect(result.current).toBe("standard");
  });

  it("removes the media query listener on unmount", () => {
    const controller = installMockMatchMedia(false);

    const { unmount } = renderHook(() => useLayoutMode());
    expect(controller.addEventListener).toHaveBeenCalledTimes(1);

    const addedHandler = controller.addEventListener.mock.calls[0][1];
    unmount();

    expect(controller.removeEventListener).toHaveBeenCalledTimes(1);
    expect(controller.removeEventListener).toHaveBeenCalledWith(
      "change",
      addedHandler,
    );
  });

  it("falls back safely to standard when matchMedia is unavailable", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: undefined,
    });

    const { result } = renderHook(() => useLayoutMode());
    expect(result.current).toBe("standard");
  });

  it("transitions accurately at 1920, 2199, 2200, and 3440 CSS pixel widths", () => {
    const controller = installMockMatchMedia(false);
    const { result } = renderHook(() => useLayoutMode());

    expect(result.current).toBe("standard");

    act(() => {
      controller.setViewportWidth(1920);
    });
    expect(result.current).toBe("standard");

    act(() => {
      controller.setViewportWidth(2199);
    });
    expect(result.current).toBe("standard");

    act(() => {
      controller.setViewportWidth(2200);
    });
    expect(result.current).toBe("ultrawide");

    act(() => {
      controller.setViewportWidth(3440);
    });
    expect(result.current).toBe("ultrawide");

    act(() => {
      controller.setViewportWidth(2199);
    });
    expect(result.current).toBe("standard");

    act(() => {
      controller.setViewportWidth(1920);
    });
    expect(result.current).toBe("standard");
  });

  it("keeps ULTRAWIDE_MEDIA_QUERY aligned with tailwind ultra screen", () => {
    const hookBreakpoint = extractMinWidthPx(
      ULTRAWIDE_MEDIA_QUERY,
      /\(min-width:\s*(\d+)px\)/,
    );
    const tailwindUltraBreakpoint = extractMinWidthPx(
      tailwindConfigSource,
      /ultra:\s*["'](\d+)px["']/,
    );

    expect(hookBreakpoint).toBe(ULTRAWIDE_BREAKPOINT_PX);
    expect(tailwindUltraBreakpoint).toBe(hookBreakpoint);
  });
});
