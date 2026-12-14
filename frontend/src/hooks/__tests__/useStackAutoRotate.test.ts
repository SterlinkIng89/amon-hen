import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { RefObject } from "react";
import { useStackAutoRotate } from "../useStackAutoRotate";

type ObserverCallback = (
  entries: ReadonlyArray<{ isIntersecting: boolean }>,
) => void;

let observerCallback: ObserverCallback | null = null;
const observeMock = vi.fn();
const disconnectMock = vi.fn();

function setupMockIntersectionObserver(): void {
  observerCallback = null;
  observeMock.mockClear();
  disconnectMock.mockClear();

  class TestIntersectionObserver {
    constructor(cb: ObserverCallback) {
      observerCallback = cb;
    }
    observe = observeMock;
    unobserve = vi.fn();
    disconnect = disconnectMock;
    takeRecords = () => [];
  }

  Object.defineProperty(globalThis, "IntersectionObserver", {
    writable: true,
    configurable: true,
    value: TestIntersectionObserver,
  });
}

function mockMatchMedia(matches: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function createContainerRef(): RefObject<HTMLDivElement | null> {
  return { current: document.createElement("div") };
}

describe("useStackAutoRotate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockMatchMedia(false);
    setupMockIntersectionObserver();
    Object.defineProperty(document, "visibilityState", {
      writable: true,
      configurable: true,
      value: "visible",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("advances on every 4500ms tick independently", () => {
    const onAdvance = vi.fn();
    const containerRef = createContainerRef();

    renderHook(() =>
      useStackAutoRotate({
        enabled: true,
        paused: false,
        containerRef,
        onAdvance,
      }),
    );

    act(() => {
      vi.advanceTimersByTime(4499);
    });
    expect(onAdvance).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onAdvance).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(onAdvance).toHaveBeenCalledTimes(2);
  });

  it("pauses when paused is true and resumes with a fresh interval", () => {
    const onAdvance = vi.fn();
    const containerRef = createContainerRef();

    const { rerender } = renderHook(
      ({ paused }: { paused: boolean }) =>
        useStackAutoRotate({
          enabled: true,
          paused,
          containerRef,
          onAdvance,
        }),
      { initialProps: { paused: true } },
    );

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvance).not.toHaveBeenCalled();

    rerender({ paused: false });

    act(() => {
      vi.advanceTimersByTime(4499);
    });
    expect(onAdvance).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it("does not advance when enabled is false or prefers-reduced-motion is reduce", () => {
    const onAdvance = vi.fn();
    const containerRef = createContainerRef();

    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useStackAutoRotate({
          enabled,
          paused: false,
          containerRef,
          onAdvance,
        }),
      { initialProps: { enabled: false } },
    );

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvance).not.toHaveBeenCalled();
    expect(observeMock).not.toHaveBeenCalled();

    mockMatchMedia(true);
    rerender({ enabled: true });

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it("pauses when scrolled out of viewport and resumes when intersecting again", () => {
    const onAdvance = vi.fn();
    const containerRef = createContainerRef();

    renderHook(() =>
      useStackAutoRotate({
        enabled: true,
        paused: false,
        containerRef,
        onAdvance,
      }),
    );

    expect(observeMock).toHaveBeenCalledWith(containerRef.current);

    act(() => {
      observerCallback?.([{ isIntersecting: false }]);
    });

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvance).not.toHaveBeenCalled();

    act(() => {
      observerCallback?.([{ isIntersecting: true }]);
    });

    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it("pauses when document visibilityState is hidden and resumes when visible", () => {
    const onAdvance = vi.fn();
    const containerRef = createContainerRef();

    renderHook(() =>
      useStackAutoRotate({
        enabled: true,
        paused: false,
        containerRef,
        onAdvance,
      }),
    );

    act(() => {
      Object.defineProperty(document, "visibilityState", {
        writable: true,
        configurable: true,
        value: "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvance).not.toHaveBeenCalled();

    act(() => {
      Object.defineProperty(document, "visibilityState", {
        writable: true,
        configurable: true,
        value: "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });
});
