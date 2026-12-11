import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { ULTRAWIDE_MEDIA_QUERY, useLayoutMode } from "../useLayoutMode";

type ChangeListener = (event: MediaQueryListEvent) => void;

interface MockMediaQueryController {
  readonly setMatches: (nextMatches: boolean) => void;
  readonly addEventListener: ReturnType<typeof vi.fn>;
  readonly removeEventListener: ReturnType<typeof vi.fn>;
}

function installMockMatchMedia(initialMatches: boolean): MockMediaQueryController {
  let currentMatches = initialMatches;
  const listeners = new Set<ChangeListener>();

  const addEventListener = vi.fn((event: string, listener: ChangeListener) => {
    if (event === "change") {
      listeners.add(listener);
    }
  });

  const removeEventListener = vi.fn((event: string, listener: ChangeListener) => {
    if (event === "change") {
      listeners.delete(listener);
    }
  });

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
    setMatches: (nextMatches: boolean) => {
      currentMatches = nextMatches;
      const event = {
        matches: nextMatches,
        media: ULTRAWIDE_MEDIA_QUERY,
      } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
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
});
