import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { RefObject } from "react";
import {
  useWailsFullscreen,
  type WailsWindowRuntime,
} from "../useWailsFullscreen";

function createMockRuntime(
  overrides?: Partial<WailsWindowRuntime>,
): WailsWindowRuntime {
  return {
    WindowGetPosition: vi.fn().mockResolvedValue({ x: 100, y: 200 }),
    WindowGetSize: vi.fn().mockResolvedValue({ w: 1280, h: 720 }),
    WindowFullscreen: vi.fn(),
    WindowUnfullscreen: vi.fn(),
    WindowSetSize: vi.fn(),
    WindowSetPosition: vi.fn(),
    ...overrides,
  };
}

function setFullscreenElement(el: Element | null): void {
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    value: el,
  });
}

describe("useWailsFullscreen", () => {
  let container: HTMLDivElement;
  let descendant: HTMLVideoElement;
  let outsideElement: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    descendant = document.createElement("video");
    container.appendChild(descendant);
    outsideElement = document.createElement("div");
    document.body.appendChild(container);
    document.body.appendChild(outsideElement);
    setFullscreenElement(null);
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as Window & { runtime?: WailsWindowRuntime }).runtime;
    setFullscreenElement(null);
    container.remove();
    outsideElement.remove();
    vi.restoreAllMocks();
  });

  it("snapshots window geometry and calls WindowFullscreen when container enters fullscreen", async () => {
    const runtime = createMockRuntime();
    (window as Window & { runtime?: WailsWindowRuntime }).runtime = runtime;
    const onLog = vi.fn();
    const containerRef: RefObject<HTMLElement | null> = { current: container };

    renderHook(() => useWailsFullscreen(containerRef, onLog));

    setFullscreenElement(container);
    await act(async () => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    expect(runtime.WindowGetPosition).toHaveBeenCalledTimes(1);
    expect(runtime.WindowGetSize).toHaveBeenCalledTimes(1);
    expect(runtime.WindowFullscreen).toHaveBeenCalledTimes(1);
    expect(onLog).toHaveBeenCalledWith(
      expect.stringContaining("1280x720 at 100,200"),
    );
  });

  it("snapshots window geometry and calls WindowFullscreen when a descendant enters fullscreen", async () => {
    const runtime = createMockRuntime();
    (window as Window & { runtime?: WailsWindowRuntime }).runtime = runtime;
    const containerRef: RefObject<HTMLElement | null> = { current: container };

    renderHook(() => useWailsFullscreen(containerRef));

    setFullscreenElement(descendant);
    await act(async () => {
      document.dispatchEvent(new Event("webkitfullscreenchange"));
    });

    expect(runtime.WindowGetPosition).toHaveBeenCalledTimes(1);
    expect(runtime.WindowGetSize).toHaveBeenCalledTimes(1);
    expect(runtime.WindowFullscreen).toHaveBeenCalledTimes(1);
  });

  it("calls WindowUnfullscreen and restores size and position after 80ms on exit", async () => {
    const runtime = createMockRuntime();
    (window as Window & { runtime?: WailsWindowRuntime }).runtime = runtime;
    const onLog = vi.fn();
    const containerRef: RefObject<HTMLElement | null> = { current: container };

    renderHook(() => useWailsFullscreen(containerRef, onLog));

    setFullscreenElement(container);
    await act(async () => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    setFullscreenElement(null);
    await act(async () => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    expect(runtime.WindowUnfullscreen).toHaveBeenCalledTimes(1);
    expect(onLog).toHaveBeenCalledWith(
      expect.stringContaining("exiting fullscreen"),
    );
    expect(runtime.WindowSetSize).not.toHaveBeenCalled();
    expect(runtime.WindowSetPosition).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(80);
    });

    expect(runtime.WindowSetSize).toHaveBeenCalledWith(1280, 720);
    expect(runtime.WindowSetPosition).toHaveBeenCalledWith(100, 200);
  });

  it("ignores fullscreen transitions for elements outside containerRef.current", async () => {
    const runtime = createMockRuntime();
    (window as Window & { runtime?: WailsWindowRuntime }).runtime = runtime;
    const onLog = vi.fn();
    const containerRef: RefObject<HTMLElement | null> = { current: container };

    renderHook(() => useWailsFullscreen(containerRef, onLog));

    setFullscreenElement(outsideElement);
    await act(async () => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    setFullscreenElement(null);
    await act(async () => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    expect(runtime.WindowGetPosition).not.toHaveBeenCalled();
    expect(runtime.WindowGetSize).not.toHaveBeenCalled();
    expect(runtime.WindowFullscreen).not.toHaveBeenCalled();
    expect(runtime.WindowUnfullscreen).not.toHaveBeenCalled();
    expect(onLog).not.toHaveBeenCalled();
  });

  it("is a safe no-op when window.runtime is missing", async () => {
    const containerRef: RefObject<HTMLElement | null> = { current: container };

    renderHook(() => useWailsFullscreen(containerRef));

    setFullscreenElement(container);
    await expect(
      act(async () => {
        document.dispatchEvent(new Event("fullscreenchange"));
      }),
    ).resolves.not.toThrow();

    setFullscreenElement(null);
    await expect(
      act(async () => {
        document.dispatchEvent(new Event("fullscreenchange"));
      }),
    ).resolves.not.toThrow();
  });

  it("still calls WindowFullscreen if WindowGetPosition or WindowGetSize rejects", async () => {
    const runtime = createMockRuntime({
      WindowGetPosition: vi.fn().mockRejectedValue(new Error("pos failed")),
      WindowGetSize: vi.fn().mockRejectedValue(new Error("size failed")),
    });
    (window as Window & { runtime?: WailsWindowRuntime }).runtime = runtime;
    const containerRef: RefObject<HTMLElement | null> = { current: container };

    renderHook(() => useWailsFullscreen(containerRef));

    setFullscreenElement(container);
    await act(async () => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    expect(runtime.WindowFullscreen).toHaveBeenCalledTimes(1);

    setFullscreenElement(null);
    await act(async () => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    await act(async () => {
      vi.advanceTimersByTime(80);
    });

    expect(runtime.WindowUnfullscreen).toHaveBeenCalledTimes(1);
    expect(runtime.WindowSetSize).not.toHaveBeenCalled();
    expect(runtime.WindowSetPosition).not.toHaveBeenCalled();
  });
});
