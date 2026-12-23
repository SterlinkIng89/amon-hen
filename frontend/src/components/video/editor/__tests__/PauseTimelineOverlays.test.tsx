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
});
