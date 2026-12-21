import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import { EditWaveformTrack } from "../EditWaveformTrack";

interface RectCall {
  x: number;
  y: number;
  w: number;
  h: number;
}

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  private callback: ResizeObserverCallback;
  target: Element | null = null;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }

  observe(target: Element) {
    this.target = target;
  }

  unobserve() {}
  disconnect() {}

  trigger(width: number, height: number) {
    this.callback(
      [
        {
          target: this.target as Element,
          contentRect: {
            width,
            height,
            top: 0,
            left: 0,
            bottom: height,
            right: width,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          },
        } as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver,
    );
  }
}

function setupCanvasMock() {
  const fillRectCalls: RectCall[] = [];
  const clearRectMock = vi.fn();
  const setTransformMock = vi.fn();

  const ctx = {
    clearRect: clearRectMock,
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fillRectCalls.push({ x, y, w, h });
    }),
    setTransform: setTransformMock,
    fillStyle: "",
  } as unknown as CanvasRenderingContext2D;

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);

  return { fillRectCalls, clearRectMock, setTransformMock, ctx };
}

describe("EditWaveformTrack", () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalDpr = window.devicePixelRatio;

  beforeEach(() => {
    MockResizeObserver.instances = [];
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    Object.defineProperty(window, "devicePixelRatio", {
      value: 2,
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    globalThis.ResizeObserver = originalResizeObserver;
    Object.defineProperty(window, "devicePixelRatio", {
      value: originalDpr,
      configurable: true,
    });
  });

  it("renders a single non-interactive canvas with zero per-peak DOM nodes even for two hours of peaks", () => {
    const { fillRectCalls } = setupCanvasMock();
    // 2 hours at 100ms buckets = 72,000 peaks
    const twoHoursPeaks = new Float32Array(72_000);
    // Inject a loud transient tone at 45 minutes (bucket 27,000)
    twoHoursPeaks[27_000] = 1.0;

    const { container } = render(
      <EditWaveformTrack
        peaks={Array.from(twoHoursPeaks)}
        bucketMs={100}
        viewport={{ startMs: 0, endMs: 7_200_000 }}
      />,
    );

    const canvases = container.querySelectorAll("canvas");
    expect(canvases).toHaveLength(1);
    const canvas = canvases[0];
    expect(canvas.className).toContain("pointer-events-none");
    expect(canvas.getAttribute("aria-hidden")).toBe("true");

    // Simulate layout width 1000px x 56px
    act(() => {
      MockResizeObserver.instances[0]?.trigger(1000, 56);
    });

    // Device-pixel aware bounded canvas (1000 * dpr 2 = 2000)
    expect(canvas.width).toBe(2000);
    expect(canvas.height).toBe(112);

    // No per-peak DOM nodes
    expect(container.querySelectorAll("*").length).toBeLessThanOrEqual(3);

    // Peak-preserving aggregation: bucket 27,000 is at 2,700,000ms / 7,200,000ms = 0.375 -> pixel 375
    const peakBar = fillRectCalls.find((c) => c.h >= 40);
    expect(peakBar).toBeDefined();
    expect(peakBar!.x).toBe(375);
  });

  it("aligns a known tone at a cut boundary within one bucket after zoom and resize", () => {
    const { fillRectCalls } = setupCanvasMock();
    // 10 seconds at 100ms buckets = 100 peaks, loud tone at exactly 5000ms (bucket 50)
    const peaks = Array.from({ length: 100 }, (_, i) => (i === 50 ? 1.0 : 0.0));

    const { rerender } = render(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={100}
        viewport={{ startMs: 4_000, endMs: 8_000 }}
      />,
    );

    act(() => {
      MockResizeObserver.instances[0]?.trigger(400, 50);
    });

    // At viewport 4000..8000ms (span 4000ms) and width 400px: 10ms/px.
    // Tone at 5000..5100ms -> pixel 100..110.
    const zoomedBars = fillRectCalls.filter((c) => c.h >= 40);
    expect(zoomedBars.length).toBeGreaterThan(0);
    const firstZoomX = zoomedBars[0].x;
    const expectedMs = 4_000 + (firstZoomX / 400) * 4_000;
    expect(Math.abs(expectedMs - 5_000)).toBeLessThanOrEqual(100);

    // Resize to 800px width
    fillRectCalls.length = 0;
    act(() => {
      MockResizeObserver.instances[0]?.trigger(800, 50);
    });

    const resizedBars = fillRectCalls.filter((c) => c.h >= 40);
    expect(resizedBars.length).toBeGreaterThan(0);
    const resizedFirstX = resizedBars[0].x;
    const resizedMs = 4_000 + (resizedFirstX / 800) * 4_000;
    expect(Math.abs(resizedMs - 5_000)).toBeLessThanOrEqual(100);

    // Pan viewport to 4500..6500ms (tone starts at 25% of span -> pixel 200)
    fillRectCalls.length = 0;
    rerender(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={100}
        viewport={{ startMs: 4_500, endMs: 6_500 }}
      />,
    );

    const pannedBars = fillRectCalls.filter((c) => c.h >= 40);
    expect(pannedBars.length).toBeGreaterThan(0);
    const pannedMs = 4_500 + (pannedBars[0].x / 800) * 2_000;
    expect(Math.abs(pannedMs - 5_000)).toBeLessThanOrEqual(100);
  });

  it("does not redraw when rerendered with identical data and viewport values", () => {
    const { clearRectMock } = setupCanvasMock();
    const peaks = [0.2, 0.8, 0.4, 0.6];

    const { rerender } = render(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={250}
        viewport={{ startMs: 0, endMs: 1_000 }}
      />,
    );

    act(() => {
      MockResizeObserver.instances[0]?.trigger(200, 40);
    });

    const callsAfterResize = clearRectMock.mock.calls.length;
    expect(callsAfterResize).toBeGreaterThan(0);

    // New viewport object with identical startMs/endMs (e.g. parent re-render on playback tick)
    rerender(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={250}
        viewport={{ startMs: 0, endMs: 1_000 }}
      />,
    );

    expect(clearRectMock.mock.calls.length).toBe(callsAfterResize);
  });
});
