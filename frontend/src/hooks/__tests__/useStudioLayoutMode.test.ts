import { render, act } from "@testing-library/react";
import { createElement } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useStudioLayoutMode } from "../useStudioLayoutMode";
import type { StudioLayoutMode } from "../../utils/thumbnailStudioLayout";

interface MockResizeObserverController {
  readonly trigger: () => void;
  readonly observe: ReturnType<typeof vi.fn>;
  readonly disconnect: ReturnType<typeof vi.fn>;
}

function installMockResizeObserver(): MockResizeObserverController {
  let callback: ResizeObserverCallback | null = null;
  const observe = vi.fn();
  const disconnect = vi.fn();
  const unobserve = vi.fn();

  class MockResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callback = cb;
    }
    observe = observe;
    disconnect = disconnect;
    unobserve = unobserve;
  }

  Object.defineProperty(globalThis, "ResizeObserver", {
    writable: true,
    configurable: true,
    value: MockResizeObserver,
  });

  return {
    trigger: () => {
      callback?.([], {} as ResizeObserver);
    },
    observe,
    disconnect,
  };
}

function renderHarness(getWidth: () => number) {
  let renderCount = 0;
  let latestMode: StudioLayoutMode = "compact";

  function Harness() {
    renderCount += 1;
    const { ref, mode } = useStudioLayoutMode();
    latestMode = mode;
    return createElement("div", { ref, "data-testid": "studio-root" }, mode);
  }

  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        width: getWidth(),
        height: 400,
        top: 0,
        left: 0,
        right: getWidth(),
        bottom: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  );

  const utils = render(createElement(Harness));

  return {
    ...utils,
    getMode: () => latestMode,
    getRenderCount: () => renderCount,
  };
}

describe("useStudioLayoutMode", () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  afterEach(() => {
    Object.defineProperty(globalThis, "ResizeObserver", {
      writable: true,
      configurable: true,
      value: originalResizeObserver,
    });
    vi.restoreAllMocks();
  });

  it("measures initial width and updates mode on resize", () => {
    let width = 759;
    const observer = installMockResizeObserver();
    const harness = renderHarness(() => width);

    expect(harness.getMode()).toBe("compact");
    expect(observer.observe).toHaveBeenCalledTimes(1);

    width = 760;
    act(() => {
      observer.trigger();
    });
    expect(harness.getMode()).toBe("medium");

    width = 1080;
    act(() => {
      observer.trigger();
    });
    expect(harness.getMode()).toBe("wide");

    width = 1560;
    act(() => {
      observer.trigger();
    });
    expect(harness.getMode()).toBe("ultra");

    harness.unmount();
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
  });

  it("does not re-render when container resizes within the same mode", () => {
    let width = 800;
    const observer = installMockResizeObserver();
    const harness = renderHarness(() => width);

    expect(harness.getMode()).toBe("medium");
    const rendersAfterInitialMeasure = harness.getRenderCount();

    width = 950;
    act(() => {
      observer.trigger();
    });
    expect(harness.getMode()).toBe("medium");
    expect(harness.getRenderCount()).toBe(rendersAfterInitialMeasure);

    width = 1079.4;
    act(() => {
      observer.trigger();
    });
    expect(harness.getMode()).toBe("medium");
    expect(harness.getRenderCount()).toBe(rendersAfterInitialMeasure);

    width = 1080;
    act(() => {
      observer.trigger();
    });
    expect(harness.getMode()).toBe("wide");
    expect(harness.getRenderCount()).toBe(rendersAfterInitialMeasure + 1);
  });

  it("falls back to compact when ResizeObserver is undefined", () => {
    Object.defineProperty(globalThis, "ResizeObserver", {
      writable: true,
      configurable: true,
      value: undefined,
    });

    const harness = renderHarness(() => 1800);
    expect(harness.getMode()).toBe("compact");
  });
});
