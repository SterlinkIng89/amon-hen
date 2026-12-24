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

  it("aligns two-hour peaks at 45:00 and 1:15:00 within one bucket at full length and zoomed in", () => {
    const { fillRectCalls } = setupCanvasMock();
    const twoHoursPeaks = new Float32Array(72_000);
    // 45:00 = 2,700,000ms (bucket 27,000), 1:15:00 = 4,500,000ms (bucket 45,000)
    twoHoursPeaks[27_000] = 1.0;
    twoHoursPeaks[45_000] = 1.0;
    const peaks = Array.from(twoHoursPeaks);

    const { rerender } = render(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={100}
        viewport={{ startMs: 0, endMs: 7_200_000 }}
        drawableWidth={2000}
        drawableHeight={56}
      />,
    );

    const fullBars = fillRectCalls.filter((c) => c.h >= 40).map((c) => c.x);
    expect(fullBars).toContain(750); // 2,700,000 / 7,200,000 * 2000 = 750
    expect(fullBars).toContain(1250); // 4,500,000 / 7,200,000 * 2000 = 1250

    // Zoom into [40:00, 1:20:00] (2,400,000..4,800,000ms, span 2,400,000ms)
    fillRectCalls.length = 0;
    rerender(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={100}
        viewport={{ startMs: 2_400_000, endMs: 4_800_000 }}
        drawableWidth={2000}
        drawableHeight={56}
      />,
    );

    const zoomedBars = fillRectCalls.filter((c) => c.h >= 40).map((c) => c.x);
    // 45:00 is at (300,000 / 2,400,000) * 2000 = 250px
    // 1:15:00 is at (2,100,000 / 2,400,000) * 2000 = 1750px
    expect(zoomedBars.some((x) => Math.abs(x - 250) <= 1)).toBe(true);
    expect(zoomedBars.some((x) => Math.abs(x - 1750) <= 1)).toBe(true);
  });

  it("resizes backing buffer and redraws on devicePixelRatio changes even when width and duration stay unchanged", () => {
    const { clearRectMock } = setupCanvasMock();
    const originalMatchMedia = window.matchMedia;
    let changeListener: (() => void) | null = null;

    Object.defineProperty(window, "matchMedia", {
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: (_type: string, cb: () => void) => {
          changeListener = cb;
        },
        removeEventListener: () => {
          changeListener = null;
        },
      })),
      configurable: true,
    });

    try {
      Object.defineProperty(window, "devicePixelRatio", {
        value: 1,
        configurable: true,
      });

      const { getByTestId } = render(
        <EditWaveformTrack
          peaks={[0.2, 0.9, 0.3, 0.7]}
          bucketMs={250}
          viewport={{ startMs: 0, endMs: 1_000 }}
          drawableWidth={1000}
          drawableHeight={50}
        />,
      );

      const canvas = getByTestId("edit-waveform-canvas") as HTMLCanvasElement;
      expect(canvas.width).toBe(1000);
      expect(canvas.height).toBe(50);
      const callsAt1x = clearRectMock.mock.calls.length;

      // Change scale to 1.25 without changing CSS width or duration
      act(() => {
        Object.defineProperty(window, "devicePixelRatio", {
          value: 1.25,
          configurable: true,
        });
        changeListener?.();
      });

      expect(canvas.width).toBe(1250);
      expect(canvas.height).toBe(63);
      expect(clearRectMock.mock.calls.length).toBeGreaterThan(callsAt1x);

      // Change scale to 1.5
      const callsAt125x = clearRectMock.mock.calls.length;
      act(() => {
        Object.defineProperty(window, "devicePixelRatio", {
          value: 1.5,
          configurable: true,
        });
        changeListener?.();
      });

      expect(canvas.width).toBe(1500);
      expect(canvas.height).toBe(75);
      expect(clearRectMock.mock.calls.length).toBeGreaterThan(callsAt125x);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        value: originalMatchMedia,
        configurable: true,
      });
    }
  });

  it("paints viewport-clipped quiet audio strips behind waveform peaks without extra DOM nodes", () => {
    const { fillRectCalls, clearRectMock } = setupCanvasMock();
    clearRectMock.mockImplementation(() => {
      fillRectCalls.length = 0;
    });
    const peaks = Array.from({ length: 20 }, (_, i) => (i === 15 ? 0.9 : 0.0));
    const quietRanges = [
      { startMs: 0, endMs: 5_000 }, // completely outside zoomed viewport
      { startMs: 8_000, endMs: 14_000 }, // clips left edge at 10,000
      { startMs: 18_000, endMs: 25_000 }, // clips right edge at 20,000
    ];

    const { container, rerender } = render(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={1000}
        viewport={{ startMs: 10_000, endMs: 20_000 }}
        drawableWidth={1000}
        drawableHeight={50}
        quietRanges={quietRanges}
      />,
    );

    // No extra DOM nodes and pointer passthrough preserved
    expect(container.querySelectorAll("*").length).toBeLessThanOrEqual(3);
    const canvas = container.querySelector("canvas") as HTMLCanvasElement;
    expect(canvas.className).toContain("pointer-events-none");

    // Full-height strips correspond to clipped intersections:
    // [10000, 14000) -> x=0, w=400
    // [18000, 20000) -> x=800, w=200
    const strips = fillRectCalls.filter((c) => c.y === 0 && c.h === 50);
    expect(strips).toHaveLength(2);
    expect(strips[0].x).toBeCloseTo(0);
    expect(strips[0].w).toBeCloseTo(400);
    expect(strips[1].x).toBeCloseTo(800);
    expect(strips[1].w).toBeCloseTo(200);

    // Waveform peak bar at 15,000ms (x=500) is still rendered
    const peakBar = fillRectCalls.find((c) => c.x === 500 && c.h > 20 && c.h < 50);
    expect(peakBar).toBeDefined();

    // Empty quietRanges paints no full-height strips
    fillRectCalls.length = 0;
    rerender(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={1000}
        viewport={{ startMs: 10_000, endMs: 20_000 }}
        drawableWidth={1000}
        drawableHeight={50}
        quietRanges={[]}
      />,
    );
    expect(fillRectCalls.filter((c) => c.y === 0 && c.h === 50)).toHaveLength(0);
  });

  it("keeps quiet strips aligned with DPR-capped backing buffer after resize and zoom", () => {
    const { fillRectCalls, clearRectMock, setTransformMock } = setupCanvasMock();
    clearRectMock.mockImplementation(() => {
      fillRectCalls.length = 0;
    });
    const { rerender, getByTestId } = render(
      <EditWaveformTrack
        peaks={[0, 0, 0, 0, 0, 0]}
        bucketMs={1000}
        viewport={{ startMs: 0, endMs: 10_000 }}
        drawableWidth={3000}
        drawableHeight={60}
        quietRanges={[{ startMs: 2_000, endMs: 7_000 }]}
      />,
    );

    const canvas = getByTestId("edit-waveform-canvas") as HTMLCanvasElement;
    // 3000 * dpr 2 = 6000, capped at MAX_CANVAS_WIDTH (4096)
    expect(canvas.width).toBe(4096);
    expect(setTransformMock).toHaveBeenCalledWith(4096 / 3000, 0, 0, 2, 0, 0);

    const initialStrips = fillRectCalls.filter((c) => c.y === 0 && c.h === 60);
    expect(initialStrips).toHaveLength(1);
    expect(initialStrips[0].x).toBeCloseTo(600);
    expect(initialStrips[0].w).toBeCloseTo(1500);

    // Zoom to [4000, 9000) at width 1000
    fillRectCalls.length = 0;
    rerender(
      <EditWaveformTrack
        peaks={[0, 0, 0, 0, 0, 0]}
        bucketMs={1000}
        viewport={{ startMs: 4_000, endMs: 9_000 }}
        drawableWidth={1000}
        drawableHeight={60}
        quietRanges={[{ startMs: 2_000, endMs: 7_000 }]}
      />,
    );

    const zoomedStrips = fillRectCalls.filter((c) => c.y === 0 && c.h === 60);
    expect(zoomedStrips).toHaveLength(1);
    expect(zoomedStrips[0].x).toBeCloseTo(0);
    expect(zoomedStrips[0].w).toBeCloseTo(600);
  });

  it("applies square-root height scaling to clamped peaks while keeping centering, minimum pixel, zero suppression, quiet strips, and unchanged input", () => {
    const { fillRectCalls, clearRectMock } = setupCanvasMock();
    clearRectMock.mockImplementation(() => {
      fillRectCalls.length = 0;
    });

    // cssHeight = 56 -> available maxPeakHeight = 56 - 6 = 50, midY = 28
    const peaks = [0, 0.04, 0.25, 1, 0.0001];
    const peaksSnapshot = [...peaks];

    render(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={1000}
        viewport={{ startMs: 0, endMs: 5_000 }}
        drawableWidth={5}
        drawableHeight={56}
        quietRanges={[{ startMs: 0, endMs: 1_000 }]}
      />,
    );

    // Input peaks must not be mutated
    expect(peaks).toEqual(peaksSnapshot);

    // Quiet overlay rectangle unchanged: [0, 1000) of 5000ms on width 5 -> x=0, w=1, h=56
    const quietStrips = fillRectCalls.filter((c) => c.y === 0 && c.h === 56);
    expect(quietStrips).toHaveLength(1);
    expect(quietStrips[0]).toEqual({ x: 0, y: 0, w: 1, h: 56 });

    // Baseline unchanged at midY - 0.5 with height 1
    const baseline = fillRectCalls.find((c) => c.x === 0 && c.w === 5 && c.h === 1);
    expect(baseline).toEqual({ x: 0, y: 27.5, w: 5, h: 1 });

    // Waveform bars exclude baseline (w=5), quiet strip (y=0, h=56), and quiet edge (h=2, y=54)
    const bars = fillRectCalls.filter(
      (c) => c.w === 1 && !(c.y === 0 && c.h === 56) && !(c.y === 54 && c.h === 2),
    );

    // Peak 0 at x=0 draws no bar
    expect(bars.find((c) => c.x === 0)).toBeUndefined();

    // Peak 0.04 at x=1 -> sqrt(0.04) = 0.2 -> 20% of 50 = 10px, centered at y=28
    const bar004 = bars.find((c) => c.x === 1);
    expect(bar004).toBeDefined();
    expect(bar004!.h).toBeCloseTo(10);
    expect(bar004!.y + bar004!.h / 2).toBeCloseTo(28);

    // Peak 0.25 at x=2 -> sqrt(0.25) = 0.5 -> 50% of 50 = 25px, centered at y=28
    const bar025 = bars.find((c) => c.x === 2);
    expect(bar025).toBeDefined();
    expect(bar025!.h).toBeCloseTo(25);
    expect(bar025!.y + bar025!.h / 2).toBeCloseTo(28);

    // Peak 1 at x=3 -> sqrt(1) = 1.0 -> 100% of 50 = 50px, centered at y=28
    const bar1 = bars.find((c) => c.x === 3);
    expect(bar1).toBeDefined();
    expect(bar1!.h).toBeCloseTo(50);
    expect(bar1!.y + bar1!.h / 2).toBeCloseTo(28);

    // Tiny positive peak 0.0001 at x=4 -> sqrt(0.0001)*50 = 0.5 -> clamped to 1px minimum, centered at y=28
    const barTiny = bars.find((c) => c.x === 4);
    expect(barTiny).toBeDefined();
    expect(barTiny!.h).toBe(1);
    expect(barTiny!.y + barTiny!.h / 2).toBeCloseTo(28);
  });

  it("keeps square-root bar heights centered across DPR changes and zoom clipping", () => {
    const { fillRectCalls, clearRectMock, setTransformMock } = setupCanvasMock();
    clearRectMock.mockImplementation(() => {
      fillRectCalls.length = 0;
    });

    const peaks = [0, 0.04, 0.25, 0];
    const quietRanges = [{ startMs: 1_000, endMs: 3_000 }];

    Object.defineProperty(window, "devicePixelRatio", {
      value: 1.5,
      configurable: true,
    });

    const { rerender, getByTestId } = render(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={1000}
        viewport={{ startMs: 1_000, endMs: 3_000 }}
        drawableWidth={200}
        drawableHeight={56}
        quietRanges={quietRanges}
      />,
    );

    const canvas = getByTestId("edit-waveform-canvas") as HTMLCanvasElement;
    expect(canvas.width).toBe(300);
    expect(canvas.height).toBe(84);
    expect(setTransformMock).toHaveBeenCalledWith(1.5, 0, 0, 1.5, 0, 0);

    // Zoomed viewport [1000, 3000) shows peak 0.04 in [0, 100) and peak 0.25 in [100, 200)
    const barAt004 = fillRectCalls.find((c) => c.w === 1 && c.x === 0);
    const barAt025 = fillRectCalls.find((c) => c.w === 1 && c.x === 100);
    expect(barAt004).toBeDefined();
    expect(barAt004!.h).toBeCloseTo(10);
    expect(barAt004!.y + barAt004!.h / 2).toBeCloseTo(28);
    expect(barAt025).toBeDefined();
    expect(barAt025!.h).toBeCloseTo(25);
    expect(barAt025!.y + barAt025!.h / 2).toBeCloseTo(28);

    // Quiet overlay fills full zoomed viewport
    expect(fillRectCalls.filter((c) => c.y === 0 && c.h === 56)).toEqual([
      { x: 0, y: 0, w: 200, h: 56 },
    ]);

    // Rerender with zoom clipping off peak 0.04 (viewport [2000, 3000))
    fillRectCalls.length = 0;
    rerender(
      <EditWaveformTrack
        peaks={peaks}
        bucketMs={1000}
        viewport={{ startMs: 2_000, endMs: 3_000 }}
        drawableWidth={200}
        drawableHeight={56}
        quietRanges={quietRanges}
      />,
    );

    const clippedBars = fillRectCalls.filter(
      (c) => c.w === 1 && !(c.y === 0 && c.h === 56) && !(c.y === 54 && c.h === 2),
    );
    expect(clippedBars.length).toBe(200);
    expect(clippedBars.every((c) => Math.abs(c.h - 25) < 1e-6)).toBe(true);
    expect(clippedBars.every((c) => Math.abs(c.y + c.h / 2 - 28) < 1e-6)).toBe(true);
    expect(peaks).toEqual([0, 0.04, 0.25, 0]);
  });
});
