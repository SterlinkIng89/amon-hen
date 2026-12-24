import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { EditTimeline } from "../EditTimeline";
import { PauseTimelineOverlays } from "../PauseTimelineOverlays";
import type { PauseReview } from "../../../../utils/pauseReview";
import type { EditPlan } from "../../../../utils/videoEdits";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PauseTimelineOverlays", () => {
  it("allows click on an overlay to bubble and seek to the clicked position while calling onSelect", () => {
    const onSeek = vi.fn();
    const onSelectOverlay = vi.fn();
    const plan: EditPlan = {
      durationMs: 100_000,
      splits: [],
      removed: [],
    };
    const reviews: PauseReview[] = [
      {
        id: "pause-1",
        startMs: 20_000,
        endMs: 60_000,
        reason: "Menu idle",
        decision: "pending",
      },
    ];

    render(
      <EditTimeline
        plan={plan}
        currentMs={0}
        viewport={{ startMs: 0, endMs: 100_000 }}
        selection={null}
        onViewport={vi.fn()}
        onSeek={onSeek}
        onSelect={vi.fn()}
      >
        <PauseTimelineOverlays
          reviews={reviews}
          viewport={{ startMs: 0, endMs: 100_000 }}
          activeId={null}
          onSelect={onSelectOverlay}
        />
      </EditTimeline>,
    );

    const track = screen.getByTestId("edit-timeline-track");
    vi.spyOn(track, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      right: 1000,
      top: 0,
      bottom: 60,
      width: 1000,
      height: 60,
      toJSON: () => ({}),
    } as DOMRect);

    const overlay = screen.getByTestId("pause-overlay-pause-1");
    // Click at 45% of track (45,000ms), inside [20,000, 60,000]
    fireEvent.click(overlay, { clientX: 450 });

    expect(onSelectOverlay).toHaveBeenCalledWith(reviews[0]);
    expect(onSeek).toHaveBeenCalledWith(45_000);
  });

  it("positions quiet audio review overlay accurately across timeline zoom and labels it for quiet audio", () => {
    const plan: EditPlan = {
      durationMs: 60_000,
      splits: [],
      removed: [],
    };
    const quietReview: PauseReview = {
      id: "quiet:rev-1:13000-27000",
      startMs: 13_000,
      endMs: 27_000,
      reason: "Quiet audio (low peaks)",
      decision: "pending",
    };

    const { rerender } = render(
      <EditTimeline
        plan={plan}
        currentMs={0}
        viewport={{ startMs: 0, endMs: 60_000 }}
        selection={null}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      >
        <PauseTimelineOverlays
          reviews={[quietReview]}
          viewport={{ startMs: 0, endMs: 60_000 }}
          activeId={null}
          onSelect={vi.fn()}
        />
      </EditTimeline>,
    );

    const overlay = screen.getByTestId("pause-overlay-quiet:rev-1:13000-27000");
    expect(overlay).toHaveAttribute(
      "aria-label",
      "Pending quiet audio suggestion Quiet audio (low peaks)",
    );
    expect(parseFloat(overlay.style.left)).toBeCloseTo((13_000 / 60_000) * 100, 2);
    expect(parseFloat(overlay.style.width)).toBeCloseTo((14_000 / 60_000) * 100, 2);

    // Zoomed viewport [10_000, 30_000]: overlay covers [13_000, 27_000] = 15% left, 70% width
    rerender(
      <EditTimeline
        plan={plan}
        currentMs={0}
        viewport={{ startMs: 10_000, endMs: 30_000 }}
        selection={null}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      >
        <PauseTimelineOverlays
          reviews={[quietReview]}
          viewport={{ startMs: 10_000, endMs: 30_000 }}
          activeId={null}
          onSelect={vi.fn()}
        />
      </EditTimeline>,
    );

    const zoomedOverlay = screen.getByTestId("pause-overlay-quiet:rev-1:13000-27000");
    expect(parseFloat(zoomedOverlay.style.left)).toBeCloseTo(15, 2);
    expect(parseFloat(zoomedOverlay.style.width)).toBeCloseTo(70, 2);
  });

  it("labels combined evidence overlays chronologically with evidence names", () => {
    const plan: EditPlan = {
      durationMs: 180_000,
      splits: [],
      removed: [],
    };
    const combined: PauseReview[] = [
      {
        id: "combined:rev-1:motion:0-10000",
        startMs: 0,
        endMs: 10_000,
        reason: "Low motion",
        evidence: "motion",
        decision: "pending",
      },
      {
        id: "combined:rev-1:both:13000-27000",
        startMs: 13_000,
        endMs: 27_000,
        reason: "Both",
        evidence: "both",
        decision: "pending",
      },
    ];

    render(
      <EditTimeline
        plan={plan}
        currentMs={0}
        viewport={{ startMs: 0, endMs: 180_000 }}
        selection={null}
        onViewport={vi.fn()}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
      >
        <PauseTimelineOverlays
          reviews={combined}
          viewport={{ startMs: 0, endMs: 180_000 }}
          activeId={null}
          onSelect={vi.fn()}
        />
      </EditTimeline>,
    );

    const motionOverlay = screen.getByTestId("pause-overlay-combined:rev-1:motion:0-10000");
    const bothOverlay = screen.getByTestId("pause-overlay-combined:rev-1:both:13000-27000");

    expect(motionOverlay).toHaveAttribute(
      "aria-label",
      "Pending combined evidence suggestion Low motion",
    );
    expect(bothOverlay).toHaveAttribute(
      "aria-label",
      "Pending combined evidence suggestion Both",
    );
    expect(bothOverlay).toHaveAttribute("data-evidence", "both");
  });
});
