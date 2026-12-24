import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { PauseReviewPanel } from "../PauseReviewPanel";
import type { PauseReview } from "../../../../utils/pauseReview";
import type { EditPlan } from "../../../../utils/videoEdits";

const baseManual: EditPlan = {
  durationMs: 180_000,
  splits: [],
  removed: [],
};

const sampleReviews: PauseReview[] = [
  {
    id: "pause-loading",
    reason: "Loading screen silence",
    startMs: 10_000,
    endMs: 25_000,
    decision: "pending",
  },
  {
    id: "pause-menu",
    reason: "Long menu idle",
    startMs: 40_000,
    endMs: 70_000,
    decision: "pending",
  },
  {
    id: "pause-cinematic",
    reason: "Quiet cinematic",
    startMs: 100_000,
    endMs: 120_000,
    decision: "pending",
  },
];

afterEach(() => {
  cleanup();
});

describe("PauseReviewPanel", () => {
  it("renders empty state when there are no pause suggestions", () => {
    render(
      <PauseReviewPanel
        reviews={[]}
        manual={baseManual}
        onReview={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText(/No pause suggestions/i)).toBeInTheDocument();
  });

  it("renders reason, start, end, duration, and pending count with distinct status labels", () => {
    const mixed: PauseReview[] = [
      { ...sampleReviews[0], decision: "keep" },
      { ...sampleReviews[1], decision: "remove" },
      { ...sampleReviews[2], decision: "pending" },
    ];

    render(
      <PauseReviewPanel
        reviews={mixed}
        manual={baseManual}
        onReview={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByTestId("pause-pending-count")).toHaveTextContent("1 pending");
    expect(screen.getByText("Loading screen silence")).toBeInTheDocument();
    expect(screen.getByText("Long menu idle")).toBeInTheDocument();
    expect(screen.getByText("Quiet cinematic")).toBeInTheDocument();

    expect(screen.getByTestId("pause-status-pause-loading")).toHaveTextContent("Kept");
    expect(screen.getByTestId("pause-status-pause-menu")).toHaveTextContent("Removed");
    expect(screen.getByTestId("pause-status-pause-cinematic")).toHaveTextContent("Pending");

    const loadingRow = screen.getByTestId("pause-review-item-pause-loading");
    expect(loadingRow).toHaveTextContent("0:10");
    expect(loadingRow).toHaveTextContent("0:25");
    expect(loadingRow).toHaveTextContent("0:15");
  });

  it("supports independent Keep, Remove, and Return to pending actions", () => {
    const onReview = vi.fn();
    const mixed: PauseReview[] = [
      { ...sampleReviews[0], decision: "pending" },
      { ...sampleReviews[1], decision: "remove" },
      { ...sampleReviews[2], decision: "keep" },
    ];

    render(
      <PauseReviewPanel
        reviews={mixed}
        manual={baseManual}
        onReview={onReview}
        onInspect={vi.fn()}
      />,
    );

    const loadingRow = screen.getByTestId("pause-review-item-pause-loading");
    fireEvent.click(within(loadingRow).getByRole("button", { name: /Keep/i }));
    expect(onReview).toHaveBeenLastCalledWith("pause-loading", "keep", {
      startMs: 10_000,
      endMs: 25_000,
    });

    const menuRow = screen.getByTestId("pause-review-item-pause-menu");
    fireEvent.click(within(menuRow).getByRole("button", { name: /Return to pending/i }));
    expect(onReview).toHaveBeenLastCalledWith("pause-menu", "pending", {
      startMs: 40_000,
      endMs: 70_000,
    });

    const cinematicRow = screen.getByTestId("pause-review-item-pause-cinematic");
    fireEvent.click(within(cinematicRow).getByRole("button", { name: /Remove/i }));
    expect(onReview).toHaveBeenLastCalledWith("pause-cinematic", "remove", {
      startMs: 100_000,
      endMs: 120_000,
    });
  });

  it("calls onInspect when clicking Original preview", () => {
    const onInspect = vi.fn();
    render(
      <PauseReviewPanel
        reviews={sampleReviews}
        manual={baseManual}
        onReview={vi.fn()}
        onInspect={onInspect}
      />,
    );

    const menuRow = screen.getByTestId("pause-review-item-pause-menu");
    fireEvent.click(within(menuRow).getByRole("button", { name: /Preview original/i }));
    expect(onInspect).toHaveBeenCalledWith({ startMs: 40_000, endMs: 70_000 });
  });

  it("supports editable bounds and ignores invalid ranges", () => {
    const onReview = vi.fn();
    render(
      <PauseReviewPanel
        reviews={sampleReviews}
        manual={baseManual}
        onReview={onReview}
        onInspect={vi.fn()}
      />,
    );

    const loadingRow = screen.getByTestId("pause-review-item-pause-loading");
    const startInput = within(loadingRow).getByLabelText(/Start \(ms\)/i);
    const endInput = within(loadingRow).getByLabelText(/End \(ms\)/i);

    fireEvent.change(startInput, { target: { value: "12000" } });
    fireEvent.change(endInput, { target: { value: "22000" } });
    fireEvent.click(within(loadingRow).getByRole("button", { name: /Apply bounds/i }));

    expect(onReview).toHaveBeenCalledWith("pause-loading", "pending", {
      startMs: 12_000,
      endMs: 22_000,
    });

    onReview.mockClear();
    fireEvent.change(startInput, { target: { value: "25000" } });
    fireEvent.change(endInput, { target: { value: "20000" } });
    fireEvent.click(within(loadingRow).getByRole("button", { name: /Apply bounds/i }));
    expect(onReview).not.toHaveBeenCalled();
    expect(within(loadingRow).getByText(/Invalid range/i)).toBeInTheDocument();
  });

  it("flags manual cut overlaps clearly", () => {
    const manualWithOverlap: EditPlan = {
      durationMs: 180_000,
      splits: [35_000, 50_000],
      removed: [{ startMs: 35_000, endMs: 50_000 }],
    };

    render(
      <PauseReviewPanel
        reviews={sampleReviews}
        manual={manualWithOverlap}
        onReview={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    const menuRow = screen.getByTestId("pause-review-item-pause-menu");
    expect(within(menuRow).getByText(/Overlaps manual cut/i)).toBeInTheDocument();

    const loadingRow = screen.getByTestId("pause-review-item-pause-loading");
    expect(within(loadingRow).queryByText(/Overlaps manual cut/i)).not.toBeInTheDocument();
  });

  it("supports Previous/Next suggestion navigation and expanding/collapsing", () => {
    const onInspect = vi.fn();
    render(
      <PauseReviewPanel
        reviews={sampleReviews}
        manual={baseManual}
        onReview={vi.fn()}
        onInspect={onInspect}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Next suggestion/i }));
    expect(onInspect).toHaveBeenLastCalledWith({ startMs: 40_000, endMs: 70_000 });

    fireEvent.click(screen.getByRole("button", { name: /Previous suggestion/i }));
    expect(onInspect).toHaveBeenLastCalledWith({ startMs: 10_000, endMs: 25_000 });

    const toggle = screen.getByRole("button", { name: /Collapse pause review/i });
    fireEvent.click(toggle);
    expect(screen.queryByTestId("pause-review-list")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Expand pause review/i }));
    expect(screen.getByTestId("pause-review-list")).toBeInTheDocument();
  });

  it("supports sidebar layout with independent scrollable list and reveals active interval on selection", () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    const { rerender } = render(
      <PauseReviewPanel
        reviews={sampleReviews}
        manual={baseManual}
        layout="sidebar"
        activeId="pause-loading"
        onSelectId={vi.fn()}
        onReview={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    const panel = screen.getByTestId("pause-review-panel");
    expect(panel).toHaveAttribute("data-layout", "sidebar");
    expect(panel.className).toContain("h-full");
    expect(panel.className).toContain("min-h-0");

    const list = screen.getByTestId("pause-review-list");
    expect(list.className).toContain("flex-1");
    expect(list.className).toContain("overflow-y-auto");
    expect(list.className).not.toContain("max-h-");

    scrollIntoViewMock.mockClear();
    rerender(
      <PauseReviewPanel
        reviews={sampleReviews}
        manual={baseManual}
        layout="sidebar"
        activeId="pause-cinematic"
        onSelectId={vi.fn()}
        onReview={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: "nearest" });
    const activeRow = screen.getByTestId("pause-review-item-pause-cinematic");
    expect(activeRow).toHaveAttribute("data-active", "true");
    expect(within(activeRow).getByRole("button", { name: /Keep/i })).toBeInTheDocument();
    expect(within(activeRow).getByRole("button", { name: /Remove/i })).toBeInTheDocument();
  });

  it("uses stacked collapsible layout with bounded list height by default", () => {
    render(
      <PauseReviewPanel
        reviews={sampleReviews}
        manual={baseManual}
        onReview={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    const panel = screen.getByTestId("pause-review-panel");
    expect(panel).toHaveAttribute("data-layout", "stacked");
    const list = screen.getByTestId("pause-review-list");
    expect(list.className).toContain("overflow-y-auto");
    expect(list.className).toContain("max-h-");
  });

  it("shows evidence badges, unique proposed summary, and filters to Both suggestions", () => {
    const combinedReviews: PauseReview[] = [
      {
        id: "combined:r1:motion:0-10000",
        reason: "Low motion",
        evidence: "motion",
        startMs: 0,
        endMs: 10_000,
        decision: "pending",
      },
      {
        id: "combined:r1:both:13000-27000",
        reason: "Both",
        evidence: "both",
        startMs: 13_000,
        endMs: 27_000,
        decision: "pending",
      },
      {
        id: "combined:r1:quiet:40000-50000",
        reason: "Quiet audio",
        evidence: "quiet",
        startMs: 40_000,
        endMs: 50_000,
        decision: "pending",
      },
    ];

    render(
      <PauseReviewPanel
        reviews={combinedReviews}
        manual={baseManual}
        onReview={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByTestId("pause-proposed-duration")).toHaveTextContent("0:34");
    expect(screen.getByTestId("pause-evidence-combined:r1:motion:0-10000")).toHaveTextContent("Low motion");
    expect(screen.getByTestId("pause-evidence-combined:r1:both:13000-27000")).toHaveTextContent("Both");
    expect(screen.getByTestId("pause-evidence-combined:r1:quiet:40000-50000")).toHaveTextContent("Quiet audio");

    const filterBoth = screen.getByRole("button", { name: /Both \(1\)/i });
    fireEvent.click(filterBoth);

    expect(screen.getByTestId("pause-review-item-combined:r1:both:13000-27000")).toBeInTheDocument();
    expect(screen.queryByTestId("pause-review-item-combined:r1:motion:0-10000")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pause-review-item-combined:r1:quiet:40000-50000")).not.toBeInTheDocument();

    const filterAll = screen.getByRole("button", { name: /All \(3\)/i });
    fireEvent.click(filterAll);

    expect(screen.getByTestId("pause-review-item-combined:r1:motion:0-10000")).toBeInTheDocument();
    expect(screen.getByTestId("pause-review-item-combined:r1:both:13000-27000")).toBeInTheDocument();
    expect(screen.getByTestId("pause-review-item-combined:r1:quiet:40000-50000")).toBeInTheDocument();
  });
});
