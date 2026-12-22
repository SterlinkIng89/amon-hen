import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import StatsPage from "../StatsPage";

vi.mock("../../components/youtube/YouTubeSyncButton", () => ({
  default: () => <div data-testid="youtube-sync-button">Mock YouTubeSyncButton</div>,
}));

vi.mock("../../components/stats/LocalRecordingActivity", () => ({
  default: ({
    selectedYear,
    onYearChange,
    selectedDate,
    onDateSelect,
  }: {
    selectedYear?: string;
    onYearChange?: (y: string) => void;
    selectedDate?: string | null;
    onDateSelect?: (d: string | null) => void;
  }) => (
    <div data-testid="local-recording-activity">
      <span data-testid="activity-year">{selectedYear}</span>
      <span data-testid="activity-date">{selectedDate ?? "none"}</span>
      <button type="button" onClick={() => onYearChange?.("2026")}>
        Select 2026
      </button>
      <button type="button" onClick={() => onDateSelect?.("2026-10-15")}>
        Select date
      </button>
    </div>
  ),
}));

vi.mock("../../components/stats/MostPlayedGames", () => ({
  default: ({
    globalYear,
    selectedDate,
  }: {
    globalYear?: string;
    selectedDate?: string | null;
  }) => (
    <div data-testid="most-played-games">
      <span data-testid="games-year">{globalYear}</span>
      <span data-testid="games-date">{selectedDate ?? "none"}</span>
    </div>
  ),
}));

vi.mock("../../components/ui/AdvancedFilters", () => ({
  useAdvancedFilters: () => ({
    value: { dateFrom: "", dateTo: "", excludeWords: [] },
    setValue: vi.fn(),
    reset: vi.fn(),
    activeCount: 0,
  }),
}));

describe("StatsPage", () => {
  it("renders the sticky sub-header with title and YouTubeSyncButton", () => {
    render(<StatsPage />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Stats" })).toBeInTheDocument();
    expect(screen.getByTestId("youtube-sync-button")).toBeInTheDocument();
    expect(screen.getByTestId("local-recording-activity")).toBeInTheDocument();
    expect(screen.getByTestId("most-played-games")).toBeInTheDocument();
  });

  it("links selected year and date from LocalRecordingActivity to MostPlayedGames", () => {
    render(<StatsPage />);

    expect(screen.getByTestId("games-year")).toHaveTextContent("All");
    expect(screen.getByTestId("games-date")).toHaveTextContent("none");

    fireEvent.click(screen.getByRole("button", { name: "Select 2026" }));
    fireEvent.click(screen.getByRole("button", { name: "Select date" }));

    expect(screen.getByTestId("games-year")).toHaveTextContent("2026");
    expect(screen.getByTestId("games-date")).toHaveTextContent("2026-10-15");
  });

  it("aligns header and section content to the shared desktop-frame inside the stable scroll owner", () => {
    const { container } = render(<StatsPage />);

    const scrollOwner = container.querySelector(".overflow-y-auto");
    expect(scrollOwner).not.toBeNull();
    expect(scrollOwner?.className).toContain("[scrollbar-gutter:stable]");
    expect(scrollOwner?.className).toContain("overflow-x-hidden");

    const header = screen.getByRole("banner");
    expect(scrollOwner?.contains(header)).toBe(true);
    expect(header.querySelector(".desktop-frame")).not.toBeNull();

    const frames = scrollOwner?.querySelectorAll(".desktop-frame");
    expect(frames?.length).toBe(2);
    expect(frames?.[1].contains(screen.getByTestId("local-recording-activity"))).toBe(true);
    expect(frames?.[1].contains(screen.getByTestId("most-played-games"))).toBe(true);
  });
});
