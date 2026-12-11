import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { RefObject } from "react";
import { useCoordinatedStackWave } from "../useCoordinatedStackWave";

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

describe("useCoordinatedStackWave", () => {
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

  it("advances only one ID per 4500ms tick in round-robin order", () => {
    const onAdvanceId = vi.fn();
    const containerRef = createContainerRef();

    renderHook(() =>
      useCoordinatedStackWave({
        rotatableIds: ["a", "b"],
        pausedIds: new Set<string>(),
        paused: false,
        containerRef,
        onAdvanceId,
      }),
    );

    act(() => {
      vi.advanceTimersByTime(4499);
    });
    expect(onAdvanceId).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onAdvanceId).toHaveBeenCalledTimes(1);
    expect(onAdvanceId).toHaveBeenNthCalledWith(1, "a");

    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(onAdvanceId).toHaveBeenCalledTimes(2);
    expect(onAdvanceId).toHaveBeenNthCalledWith(2, "b");

    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(onAdvanceId).toHaveBeenCalledTimes(3);
    expect(onAdvanceId).toHaveBeenNthCalledWith(3, "a");
  });

  it("skips pausedIds and pauses completely when all IDs are paused, resuming with a fresh interval", () => {
    const onAdvanceId = vi.fn();
    const containerRef = createContainerRef();

    const { rerender } = renderHook(
      ({ pausedIds }: { pausedIds: ReadonlySet<string> }) =>
        useCoordinatedStackWave({
          rotatableIds: ["a", "b"],
          pausedIds,
          paused: false,
          containerRef,
          onAdvanceId,
        }),
      { initialProps: { pausedIds: new Set<string>(["a"]) } },
    );

    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(onAdvanceId).toHaveBeenCalledTimes(1);
    expect(onAdvanceId).toHaveBeenNthCalledWith(1, "b");

    // Pause all IDs
    rerender({ pausedIds: new Set<string>(["a", "b"]) });

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvanceId).toHaveBeenCalledTimes(1);

    // Unpause all IDs -> resumes after a fresh 4500ms interval
    rerender({ pausedIds: new Set<string>() });

    act(() => {
      vi.advanceTimersByTime(4499);
    });
    expect(onAdvanceId).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onAdvanceId).toHaveBeenCalledTimes(2);
  });

  it("does not advance when rotatableIds is empty, paused is true, or prefers-reduced-motion is reduce", () => {
    const onAdvanceId = vi.fn();
    const containerRef = createContainerRef();

    const { rerender } = renderHook(
      ({
        rotatableIds,
        paused,
      }: {
        rotatableIds: readonly string[];
        paused: boolean;
      }) =>
        useCoordinatedStackWave({
          rotatableIds,
          pausedIds: new Set<string>(),
          paused,
          containerRef,
          onAdvanceId,
        }),
      { initialProps: { rotatableIds: [] as readonly string[], paused: false } },
    );

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvanceId).not.toHaveBeenCalled();

    rerender({ rotatableIds: ["a", "b"], paused: true });
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvanceId).not.toHaveBeenCalled();

    mockMatchMedia(true);
    rerender({ rotatableIds: ["a", "b"], paused: false });
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvanceId).not.toHaveBeenCalled();
  });

  it("pauses when scrolled out of viewport and resumes when intersecting again", () => {
    const onAdvanceId = vi.fn();
    const containerRef = createContainerRef();

    renderHook(() =>
      useCoordinatedStackWave({
        rotatableIds: ["a", "b"],
        pausedIds: new Set<string>(),
        paused: false,
        containerRef,
        onAdvanceId,
      }),
    );

    expect(observeMock).toHaveBeenCalledWith(containerRef.current);

    act(() => {
      observerCallback?.([{ isIntersecting: false }]);
    });

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onAdvanceId).not.toHaveBeenCalled();

    act(() => {
      observerCallback?.([{ isIntersecting: true }]);
    });

    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(onAdvanceId).toHaveBeenCalledTimes(1);
  });

  it("pauses when document visibilityState is hidden and resumes when visible", () => {
    const onAdvanceId = vi.fn();
    const containerRef = createContainerRef();

    renderHook(() =>
      useCoordinatedStackWave({
        rotatableIds: ["a", "b"],
        pausedIds: new Set<string>(),
        paused: false,
        containerRef,
        onAdvanceId,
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
    expect(onAdvanceId).not.toHaveBeenCalled();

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
    expect(onAdvanceId).toHaveBeenCalledTimes(1);
  });
});
