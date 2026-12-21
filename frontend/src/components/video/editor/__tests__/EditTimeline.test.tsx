import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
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

    // Excluded segment stays clickable/reachable for restoration
    fireEvent.click(excludedSegment);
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
});
