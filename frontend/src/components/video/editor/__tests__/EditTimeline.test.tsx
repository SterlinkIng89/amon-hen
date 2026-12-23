import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { EditTimeline, type EditViewport } from "../EditTimeline";
import type { EditPlan, EditRange } from "../../../../utils/videoEdits";

const TWO_HOURS_MS = 7_200_000;

function mockTrackRect(el: HTMLElement, left = 0, width = 1000) {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: left,
    y: 0,
    left,
    right: left + width,
    top: 0,
    bottom: 60,
    width,
    height: 60,
    toJSON: () => ({}),
  } as DOMRect);
}

function makePlan(overrides: Partial<EditPlan> = {}): EditPlan {
  return {
    durationMs: TWO_HOURS_MS,
    splits: [],
    removed: [],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EditTimeline", () => {
  it("renders source ruler, playhead, kept segments, and labeled hatched excluded segments without renumbering", () => {
    const plan = makePlan({
      splits: [1_800_000, 3_600_000],
      removed: [{ startMs: 1_800_000, endMs: 3_600_000 }],
    });
    const onSelect = vi.fn();

    render(
      <EditTimeline
        plan={plan}
        currentMs={900_000}
        viewport={{ startMs: 0, endMs: TWO_HOURS_MS }}
        selection={null}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={onSelect}
      />,
    );

    const segments = screen.getAllByTestId("timeline-segment");
    expect(segments).toHaveLength(3);

    const excludedSegment = segments[1];
    expect(excludedSegment).toHaveAttribute("data-segment-state", "excluded");
    expect(excludedSegment).toHaveAttribute("data-segment-start", "1800000");
    expect(excludedSegment).toHaveAttribute("data-segment-end", "3600000");
    expect(excludedSegment).toHaveTextContent("Excluded");
    expect(excludedSegment.style.backgroundImage).toContain("repeating-linear-gradient");

    // Single-click inside a segment seeks; double-click selects the segment
    fireEvent.click(excludedSegment);
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.doubleClick(excludedSegment);
    expect(onSelect).toHaveBeenCalledWith({
      startMs: 1_800_000,
      endMs: 3_600_000,
    });

    const playhead = screen.getByTestId("edit-playhead");
    expect(playhead.style.left).toBe("12.5%");
  });

  it("seeks using viewport-relative pointer coordinates on track click", () => {
    const onSeek = vi.fn();
    const viewport: EditViewport = { startMs: 1_000_000, endMs: 2_000_000 };

    render(
      <EditTimeline
        plan={makePlan()}
        currentMs={1_200_000}
        viewport={viewport}
        selection={null}
        onViewport={vi.fn()}
        onSeek={onSeek}
        onSelect={vi.fn()}
      />,
    );

    const track = screen.getByTestId("edit-timeline-track");
    mockTrackRect(track, 100, 1000);

    fireEvent.click(track, { clientX: 350 }); // 25% of [1M, 2M] = 1,250,000
    expect(onSeek).toHaveBeenCalledWith(1_250_000);
  });

  it("seeks on single click inside a kept segment without selecting it, and scrubs on pointer drag", () => {
    const onSeek = vi.fn();
    const onSelect = vi.fn();
    const plan = makePlan({
      splits: [3_600_000],
    });

    render(
      <EditTimeline
        plan={plan}
        currentMs={0}
        viewport={{ startMs: 0, endMs: TWO_HOURS_MS }}
        selection={{ startMs: 1_000_000, endMs: 2_000_000 }}
        onViewport={vi.fn()}
        onSeek={onSeek}
        onSelect={onSelect}
      />,
    );

    const track = screen.getByTestId("edit-timeline-track");
    mockTrackRect(track, 0, 1000);

    const segments = screen.getAllByTestId("timeline-segment");
    fireEvent.click(segments[0], { clientX: 250 }); // 25% of 7.2M = 1,800,000
    expect(onSeek).toHaveBeenCalledWith(1_800_000);
    expect(onSelect).not.toHaveBeenCalled();

    // Drag across track scrubs playhead
    onSeek.mockClear();
    fireEvent.pointerDown(track, { button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 300 });
    fireEvent.pointerMove(window, { clientX: 500 });
    fireEvent.pointerUp(window);

    expect(onSeek).toHaveBeenNthCalledWith(1, 720_000);
    expect(onSeek).toHaveBeenNthCalledWith(2, 2_160_000);
    expect(onSeek).toHaveBeenNthCalledWith(3, 3_600_000);

    // Dragging a selection handle does NOT seek
    onSeek.mockClear();
    const startHandle = screen.getByRole("slider", { name: "Selection start" });
    fireEvent.pointerDown(startHandle, { button: 0, clientX: 150 });
    fireEvent.pointerMove(window, { clientX: 200 });
    fireEvent.pointerUp(window);
    expect(onSeek).not.toHaveBeenCalled();
  });

  it("zooms around playhead, pans horizontally, and fits full duration with clamped bounds", () => {
    const onViewport = vi.fn<(v: EditViewport) => void>();
    const { rerender } = render(
      <EditTimeline
        plan={makePlan()}
        currentMs={1_800_000}
        viewport={{ startMs: 0, endMs: TWO_HOURS_MS }}
        selection={null}
        onViewport={onViewport}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    // At full duration, zoom out and pan buttons are disabled
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pan left" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pan right" })).toBeDisabled();

    // Zoom in keeps playhead (at 25% of full duration) at 25% of zoomed viewport
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(onViewport).toHaveBeenCalledTimes(1);
    const zoomed = onViewport.mock.calls[0][0];
    expect(zoomed.endMs - zoomed.startMs).toBeLessThan(TWO_HOURS_MS);
    expect(zoomed.startMs).toBeGreaterThanOrEqual(0);
    expect(zoomed.endMs).toBeLessThanOrEqual(TWO_HOURS_MS);
    const prevRatio = 1_800_000 / TWO_HOURS_MS;
    const nextRatio = (1_800_000 - zoomed.startMs) / (zoomed.endMs - zoomed.startMs);
    expect(nextRatio).toBeCloseTo(prevRatio, 2);

    // Rerender with zoomed viewport to verify pan and fit
    onViewport.mockClear();
    rerender(
      <EditTimeline
        plan={makePlan()}
        currentMs={1_800_000}
        viewport={zoomed}
        selection={null}
        onViewport={onViewport}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Pan right" }));
    const panned = onViewport.mock.calls[0][0];
    expect(panned.startMs).toBeGreaterThan(zoomed.startMs);
    expect(panned.endMs).toBeLessThanOrEqual(TWO_HOURS_MS);

    onViewport.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Fit timeline" }));
    expect(onViewport).toHaveBeenCalledWith({ startMs: 0, endMs: TWO_HOURS_MS });
  });

  it("clamps dragged selection handles at full duration and zoomed near the last second so intervals never reverse or collapse", () => {
    const onSelect = vi.fn();
    const nearEndViewport: EditViewport = {
      startMs: TWO_HOURS_MS - 10_000,
      endMs: TWO_HOURS_MS,
    };
    const selection: EditRange = {
      startMs: TWO_HOURS_MS - 5_000,
      endMs: TWO_HOURS_MS - 2_000,
    };

    const { rerender } = render(
      <EditTimeline
        plan={makePlan()}
        currentMs={TWO_HOURS_MS - 3_000}
        viewport={nearEndViewport}
        selection={selection}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={onSelect}
      />,
    );

    const track = screen.getByTestId("edit-timeline-track");
    mockTrackRect(track, 0, 1000);

    // Drag start handle past end handle -> must clamp to endMs - 1
    const startHandle = screen.getByRole("slider", { name: "Selection start" });
    fireEvent.pointerDown(startHandle, { clientX: 500 });
    fireEvent.pointerMove(window, { clientX: 999 });
    fireEvent.pointerUp(window);

    expect(onSelect).toHaveBeenLastCalledWith({
      startMs: selection.endMs - 1,
      endMs: selection.endMs,
    });

    // Drag end handle past left of start handle -> must clamp to startMs + 1
    onSelect.mockClear();
    const endHandle = screen.getByRole("slider", { name: "Selection end" });
    fireEvent.pointerDown(endHandle, { clientX: 800 });
    fireEvent.pointerMove(window, { clientX: -50 });
    fireEvent.pointerUp(window);

    expect(onSelect).toHaveBeenLastCalledWith({
      startMs: selection.startMs,
      endMs: selection.startMs + 1,
    });

    // Full duration clamp check: dragging end past right edge clamps to durationMs
    onSelect.mockClear();
    rerender(
      <EditTimeline
        plan={makePlan()}
        currentMs={1_000_000}
        viewport={{ startMs: 0, endMs: TWO_HOURS_MS }}
        selection={{ startMs: 1_000_000, endMs: 3_000_000 }}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={onSelect}
      />,
    );
    mockTrackRect(screen.getByTestId("edit-timeline-track"), 0, 1000);

    fireEvent.pointerDown(screen.getByRole("slider", { name: "Selection end" }), {
      clientX: 400,
    });
    fireEvent.pointerMove(window, { clientX: 1500 });
    fireEvent.pointerUp(window);

    expect(onSelect).toHaveBeenLastCalledWith({
      startMs: 1_000_000,
      endMs: TWO_HOURS_MS,
    });
  });

  it("supports accessible numeric start/end inputs and keyboard handle adjustments", () => {
    const onSelect = vi.fn();
    render(
      <EditTimeline
        plan={makePlan()}
        currentMs={5_000}
        viewport={{ startMs: 0, endMs: 20_000 }}
        selection={{ startMs: 4_000, endMs: 8_000 }}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={onSelect}
      />,
    );

    const startInput = screen.getByLabelText("Selection start (ms)");
    const endInput = screen.getByLabelText("Selection end (ms)");

    fireEvent.change(startInput, { target: { value: "9000" } });
    expect(onSelect).toHaveBeenLastCalledWith({ startMs: 7_999, endMs: 8_000 });

    fireEvent.change(endInput, { target: { value: "2000" } });
    expect(onSelect).toHaveBeenLastCalledWith({ startMs: 4_000, endMs: 4_001 });

    // Keyboard arrow nudge on start handle
    const startHandle = screen.getByRole("slider", { name: "Selection start" });
    fireEvent.keyDown(startHandle, { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith({ startMs: 4_100, endMs: 8_000 });

    fireEvent.keyDown(startHandle, { key: "ArrowLeft", shiftKey: true });
    expect(onSelect).toHaveBeenLastCalledWith({ startMs: 3_000, endMs: 8_000 });

    // Clear selection button
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("keeps selection, playhead, and children overlays aligned across viewport resizes", () => {
    const selection: EditRange = { startMs: 1_800_000, endMs: 3_600_000 };
    const { rerender } = render(
      <EditTimeline
        plan={makePlan()}
        currentMs={2_700_000}
        viewport={{ startMs: 0, endMs: TWO_HOURS_MS }}
        selection={selection}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      >
        <div data-testid="custom-overlay">Overlay</div>
      </EditTimeline>,
    );

    const track = screen.getByTestId("edit-timeline-track");
    expect(track).toContainElement(screen.getByTestId("custom-overlay"));

    expect(screen.getByTestId("edit-selection").style.left).toBe("25%");
    expect(screen.getByTestId("edit-selection").style.width).toBe("25%");
    expect(screen.getByTestId("edit-playhead").style.left).toBe("37.5%");

    // Resize/zoom viewport to [1.8M, 3.6M]
    rerender(
      <EditTimeline
        plan={makePlan()}
        currentMs={2_700_000}
        viewport={{ startMs: 1_800_000, endMs: 3_600_000 }}
        selection={selection}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      >
        <div data-testid="custom-overlay">Overlay</div>
      </EditTimeline>,
    );

    expect(screen.getByTestId("edit-selection").style.left).toBe("0%");
    expect(screen.getByTestId("edit-selection").style.width).toBe("100%");
    expect(screen.getByTestId("edit-playhead").style.left).toBe("50%");
  });

  it("renders many cuts using segment boundaries rather than a DOM element per frame", () => {
    const splits = Array.from({ length: 49 }, (_, i) => (i + 1) * 100_000);
    const plan = makePlan({
      splits,
      removed: [{ startMs: 200_000, endMs: 300_000 }],
    });

    render(
      <EditTimeline
        plan={plan}
        currentMs={0}
        viewport={{ startMs: 0, endMs: TWO_HOURS_MS }}
        selection={null}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    const segments = screen.getAllByTestId("timeline-segment");
    expect(segments).toHaveLength(50);
  });

  it("renders an empty state when plan duration is invalid", () => {
    render(
      <EditTimeline
        plan={makePlan({ durationMs: 0 })}
        currentMs={0}
        viewport={{ startMs: 0, endMs: 0 }}
        selection={null}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByText("No timeline duration available.")).toBeInTheDocument();
  });

  it("maps pointer seeks and dragged handles using the inner drawable box excluding borders and scrollbars", () => {
    const onSeek = vi.fn();
    const onSelect = vi.fn();

    render(
      <EditTimeline
        plan={makePlan()}
        currentMs={0}
        viewport={{ startMs: 0, endMs: TWO_HOURS_MS }}
        selection={{ startMs: 1_800_000, endMs: 5_400_000 }}
        onViewport={vi.fn()}
        onSeek={onSeek}
        onSelect={onSelect}
      />,
    );

    const track = screen.getByTestId("edit-timeline-track");
    // Simulate border-left: 10px, border-right + scrollbar: 20px, total box: 1030px, drawable: 1000px
    mockTrackRect(track, 50, 1030);
    Object.defineProperty(track, "clientLeft", { value: 10, configurable: true });
    Object.defineProperty(track, "clientWidth", { value: 1000, configurable: true });
    Object.defineProperty(track, "clientHeight", { value: 54, configurable: true });

    // Start (left=50 + clientLeft=10 = 60), center (560), end (1060)
    fireEvent.click(track, { clientX: 60 });
    expect(onSeek).toHaveBeenLastCalledWith(0);

    fireEvent.click(track, { clientX: 560 });
    expect(onSeek).toHaveBeenLastCalledWith(3_600_000);

    fireEvent.click(track, { clientX: 1060 });
    expect(onSeek).toHaveBeenLastCalledWith(TWO_HOURS_MS);

    // Drag start handle to 25% of drawable width (60 + 250 = 310) -> 1,800,000ms
    const startHandle = screen.getByRole("slider", { name: "Selection start" });
    fireEvent.pointerDown(startHandle, { clientX: 310 });
    fireEvent.pointerMove(window, { clientX: 435 }); // 37.5% = 2,700,000ms (45:00)
    fireEvent.pointerUp(window);
    expect(onSelect).toHaveBeenLastCalledWith({
      startMs: 2_700_000,
      endMs: 5_400_000,
    });
  });

  it("reports drawable bounds via ResizeObserver and adapts tick density without resetting viewport", () => {
    const originalRO = globalThis.ResizeObserver;
    const instances: Array<{
      callback: ResizeObserverCallback;
      target: Element | null;
    }> = [];

    globalThis.ResizeObserver = class {
      callback: ResizeObserverCallback;
      target: Element | null = null;
      constructor(cb: ResizeObserverCallback) {
        this.callback = cb;
        instances.push(this);
      }
      observe(target: Element) {
        this.target = target;
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      const onBoundsChange = vi.fn();
      const onViewport = vi.fn();

      render(
        <EditTimeline
          plan={makePlan()}
          currentMs={2_700_000}
          viewport={{ startMs: 1_800_000, endMs: 5_400_000 }}
          selection={null}
          onViewport={onViewport}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onBoundsChange={onBoundsChange}
        />,
      );

      const ruler = screen.getByLabelText("Source time ruler");
      expect(ruler.className).toContain("border-x");

      act(() => {
        instances[0]?.callback(
          [
            {
              target: instances[0].target as Element,
              contentRect: {
                width: 2800,
                height: 54,
                top: 0,
                left: 0,
                bottom: 54,
                right: 2800,
                x: 0,
                y: 0,
                toJSON: () => ({}),
              },
            } as ResizeObserverEntry,
          ],
          instances[0] as unknown as ResizeObserver,
        );
      });

      expect(onBoundsChange).toHaveBeenLastCalledWith({ width: 2800, height: 54 });
      expect(onViewport).not.toHaveBeenCalled();

      const wideTickCount = ruler.children.length;

      act(() => {
        instances[0]?.callback(
          [
            {
              target: instances[0].target as Element,
              contentRect: {
                width: 560,
                height: 54,
                top: 0,
                left: 0,
                bottom: 54,
                right: 560,
                x: 0,
                y: 0,
                toJSON: () => ({}),
              },
            } as ResizeObserverEntry,
          ],
          instances[0] as unknown as ResizeObserver,
        );
      });

      expect(onBoundsChange).toHaveBeenLastCalledWith({ width: 560, height: 54 });
      expect(onViewport).not.toHaveBeenCalled();
    expect(ruler.children.length).toBeLessThanOrEqual(wideTickCount);
    } finally {
      globalThis.ResizeObserver = originalRO;
    }
  });

  it("renders visual subdivision boundaries for guideRanges without marking them excluded", () => {
    const plan = makePlan({ durationMs: 10_000 });
    const guideRanges: EditRange[] = [{ startMs: 1_000, endMs: 2_000 }];

    render(
      <EditTimeline
        plan={plan}
        currentMs={0}
        viewport={{ startMs: 0, endMs: 10_000 }}
        selection={null}
        guideRanges={guideRanges}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    const segments = screen.getAllByTestId("timeline-segment");
    expect(segments).toHaveLength(3);
    expect(segments[0]).toHaveAttribute("data-segment-start", "0");
    expect(segments[0]).toHaveAttribute("data-segment-end", "1000");
    expect(segments[0]).toHaveAttribute("data-segment-state", "kept");
    expect(segments[1]).toHaveAttribute("data-segment-start", "1000");
    expect(segments[1]).toHaveAttribute("data-segment-end", "2000");
    expect(segments[1]).toHaveAttribute("data-segment-state", "kept");
    expect(segments[2]).toHaveAttribute("data-segment-start", "2000");
    expect(segments[2]).toHaveAttribute("data-segment-end", "10000");
    expect(segments[2]).toHaveAttribute("data-segment-state", "kept");
  });
});
