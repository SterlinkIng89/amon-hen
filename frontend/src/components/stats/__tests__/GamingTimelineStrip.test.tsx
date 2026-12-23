import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GamingTimelineStrip } from "../GamingTimelineStrip";
import { GameStint } from "../../../utils/gameTimeline";
import { getGameColor } from "../../../utils/tagColors";

vi.mock("../../../hooks/useSteamGameData", () => ({
  useSteamGameData: vi.fn((gameName: string) => ({
    appId: 100,
    posterUrl: gameName ? `https://example.com/${encodeURIComponent(gameName)}.jpg` : null,
    heroUrl: null,
    achievementsPct: 75,
    isLoading: false,
  })),
}));

describe("GamingTimelineStrip Component", () => {
  const mockStints: readonly GameStint[] = [
    {
      id: "stint-1",
      startDate: "2026-10-01",
      endDate: "2026-10-03",
      dayCount: 3,
      totalHours: 5,
      games: [{ game: "Hades II", hours: 5 }],
    },
    {
      id: "stint-2",
      startDate: "2026-10-04",
      endDate: "2026-10-04",
      dayCount: 1,
      totalHours: 2.5,
      games: [
        { game: "Silksong", hours: 1.5 },
        { game: "Celeste", hours: 1.0 },
      ],
    },
  ];

  it("renders empty state when there are no stints", () => {
    render(<GamingTimelineStrip stints={[]} />);
    expect(screen.getByText("Monthly timeline")).toBeDefined();
    expect(screen.getByText("No activity recorded for this period")).toBeDefined();
  });

  it("renders wrapping multi-row layout without forced horizontal scrolling", () => {
    const { container } = render(
      <GamingTimelineStrip
        stints={mockStints}
        selectedStintId="stint-1"
        onSelectStint={vi.fn()}
      />
    );

    // Should not contain single-line forced horizontal scroll track or min-w-max
    const scrollContainer = container.querySelector(".overflow-x-auto");
    expect(scrollContainer).toBeNull();

    const minWMax = container.querySelector(".min-w-max");
    expect(minWMax).toBeNull();

    // Container should use flex-wrap or grid for wrapping items
    const wrappingContainer = container.querySelector(".flex-wrap, .grid");
    expect(wrappingContainer).not.toBeNull();
  });

  it("renders stint cards with date pills and horizontal game segments", () => {
    render(
      <GamingTimelineStrip
        stints={mockStints}
        selectedStintId="stint-1"
        onSelectStint={vi.fn()}
      />
    );

    // Stints have date pills and playtime
    expect(screen.getByText("Oct 1 – 3")).toBeDefined();
    expect(screen.getByText("Oct 4")).toBeDefined();

    // Stint 2 should render subtitle indicating 2 games
    expect(screen.getByText(/2 games/)).toBeDefined();

    // Stint 1 should render subtitle with days count
    expect(screen.getByText(/3 days/)).toBeDefined();
  });

  it("allows bringing rear game to front in stacked card stint without invoking onSelectStint", () => {
    const handleSelect = vi.fn();
    render(
      <GamingTimelineStrip
        stints={mockStints}
        selectedStintId="stint-2"
        onSelectStint={handleSelect}
      />
    );

    // Stint 2 has 2 games, Celeste is behind Silksong
    const bringCelesteBtn = screen.getByRole("button", { name: "Bring Celeste to front" });
    expect(bringCelesteBtn).toBeDefined();

    fireEvent.click(bringCelesteBtn);
    // Clicking rear layer brings it to front locally without triggering onSelectStint
    expect(handleSelect).not.toHaveBeenCalled();
    expect(screen.getByText(/1h 00m/)).toBeDefined();

    // Clicking the stint card container itself does invoke onSelectStint with the active game
    const stint2Card = screen.getByTestId("stint-card-stint-2");
    fireEvent.click(stint2Card);
    expect(handleSelect).toHaveBeenCalledWith(mockStints[1], "Celeste");
  });

  it("renders an inactive break indicator when there is a calendar gap between stints", () => {
    const stintsWithGap: readonly GameStint[] = [
      {
        id: "stint-1",
        startDate: "2026-10-06",
        endDate: "2026-10-06",
        dayCount: 1,
        totalHours: 1,
        games: [{ game: "SOS OPS!", hours: 1 }],
      },
      {
        id: "stint-2",
        startDate: "2026-10-08",
        endDate: "2026-10-08",
        dayCount: 1,
        totalHours: 2,
        games: [{ game: "Control Resonant", hours: 2 }],
      },
    ];

    render(
      <GamingTimelineStrip
        stints={stintsWithGap}
        selectedStintId="stint-1"
      />
    );

    // The gap between Oct 6 and Oct 8 is 1 day (Oct 7)
    expect(screen.getByText("1d break")).toBeDefined();
    expect(screen.getByText("Oct 7")).toBeDefined();
  });

  it("renders seamless connector lines and centered intermediate dot between consecutive stints", () => {
    const { container } = render(
      <GamingTimelineStrip
        stints={mockStints}
        selectedStintId="stint-1"
      />
    );

    // Connecting dot between consecutive stints
    const dotNode = container.querySelector('[class*="translate-x-1/2"]');
    expect(dotNode).not.toBeNull();

    // StintCards have matching fixed track row height and gap alignment classes
    const trackRows = container.querySelectorAll(".h-7");
    expect(trackRows.length).toBe(mockStints.length);
  });

  it("applies semantic tokens for connector lines, dots, date pills, and break gap indicators", () => {
    const stintsWithGap: readonly GameStint[] = [
      {
        id: "stint-1",
        startDate: "2026-10-06",
        endDate: "2026-10-06",
        dayCount: 1,
        totalHours: 1,
        games: [{ game: "SOS OPS!", hours: 1 }],
      },
      {
        id: "stint-2",
        startDate: "2026-10-08",
        endDate: "2026-10-08",
        dayCount: 1,
        totalHours: 2,
        games: [{ game: "Control Resonant", hours: 2 }],
      },
    ];

    const { container } = render(
      <GamingTimelineStrip
        stints={stintsWithGap}
        selectedStintId="stint-1"
      />
    );

    // Verify date pill uses bg-card border-border-subtle
    const datePills = container.querySelectorAll(".bg-card");
    expect(datePills.length).toBeGreaterThan(0);

    // Verify break pill uses bg-surface
    const breakPill = container.querySelector(".bg-surface");
    expect(breakPill).not.toBeNull();

    // Verify no hardcoded blue-tinted hex codes remain
    const html = container.innerHTML;
    expect(html).not.toContain("#444458");
    expect(html).not.toContain("#2d2d3b");
    expect(html).not.toContain("#525266");
    expect(html).not.toContain("#1e1e26");
    expect(html).not.toContain("#32323e");
    expect(html).not.toContain("#48485a");
    expect(html).not.toContain("#12141a");
    expect(html).not.toContain("#48485c");
  });

  it("cross-highlights matching stint and dims non-matching stint when selectedGameName is provided", () => {
    const { container } = render(
      <GamingTimelineStrip
        stints={mockStints}
        selectedGameName="Hades II"
      />
    );

    const stint1Card = screen.getByTestId("stint-card-stint-1");
    const stint2Card = screen.getByTestId("stint-card-stint-2");

    // stint-1 contains Hades II -> opacity-100, styled with Hades II hash color
    expect(stint1Card.className).toContain("opacity-100");
    expect(stint1Card.className).not.toContain("opacity-35");

    const hadesColor = getGameColor("Hades II");
    const stint1FrontCard = stint1Card.querySelector<HTMLElement>('[data-testid="timeline-front-card"]');
    expect(stint1FrontCard).not.toBeNull();
    expect(stint1FrontCard?.style.borderColor).toBeTruthy();

    const datePill = stint1Card.querySelector<HTMLElement>('[data-testid="stint-date-pill"]');
    expect(datePill?.style.borderColor).toBeTruthy();
    expect(datePill?.style.borderColor).toBe(stint1FrontCard?.style.borderColor);

    const datePillDot = stint1Card.querySelector<HTMLElement>('[data-testid="stint-date-pill-dot"]');
    expect(datePillDot?.style.backgroundColor).toBeTruthy();
    expect(datePillDot?.style.backgroundColor).toBe(stint1FrontCard?.style.borderColor);

    // stint-2 does NOT contain Hades II -> dimmed with opacity-35
    expect(stint2Card.className).toContain("opacity-35");
  });

  it("auto-syncs rear game to front in multi-game stint when matching selectedGameName", () => {
    render(
      <GamingTimelineStrip
        stints={mockStints}
        selectedGameName="Celeste"
      />
    );

    const stint2Card = screen.getByTestId("stint-card-stint-2");
    expect(stint2Card.className).toContain("opacity-100");

    // Stint 2 front card should be styled with Celeste's hash color
    const stint2FrontCard = stint2Card.querySelector<HTMLElement>('[data-testid="timeline-front-card"]');
    expect(stint2FrontCard).not.toBeNull();
    expect(stint2FrontCard?.style.borderColor).toBeTruthy();

    const datePillDot = stint2Card.querySelector<HTMLElement>('[data-testid="stint-date-pill-dot"]');
    expect(datePillDot?.style.backgroundColor).toBe(stint2FrontCard?.style.borderColor);

    // Stint 2 subtitle should show Celeste's playtime (1h 00m) instead of Silksong (1h 30m)
    expect(screen.getByText(/1h 00m/)).toBeDefined();

    // Bring Celeste to front button should no longer exist since Celeste is now at the front
    const bringCelesteBtn = screen.queryByRole("button", { name: "Bring Celeste to front" });
    expect(bringCelesteBtn).toBeNull();

    // Bring Silksong to front button should now exist
    const bringSilksongBtn = screen.queryByRole("button", { name: "Bring Silksong to front" });
    expect(bringSilksongBtn).not.toBeNull();
  });

  it("does not apply colored border when clicking or switching cards without an active game filter", () => {
    render(
      <GamingTimelineStrip
        stints={mockStints}
        selectedStintId="stint-2"
      />
    );

    const stint2Card = screen.getByTestId("stint-card-stint-2");
    const frontCard = stint2Card.querySelector<HTMLElement>('[data-testid="timeline-front-card"]');
    // Front card should NOT have colored border style
    expect(frontCard?.style.borderColor).toBe("");

    const datePill = stint2Card.querySelector<HTMLElement>('[data-testid="stint-date-pill"]');
    expect(datePill?.style.borderColor).toBe("");

    const datePillDot = stint2Card.querySelector('[data-testid="stint-date-pill-dot"]');
    expect(datePillDot).toBeNull();
  });

  it("keeps front card clean without floating badge overlays on multi-game stints", () => {
    render(
      <GamingTimelineStrip
        stints={mockStints}
      />
    );

    const stint1Card = screen.getByTestId("stint-card-stint-1");
    expect(stint1Card.querySelector('[data-testid="multi-game-stack-badge"]')).toBeNull();

    const stint2Card = screen.getByTestId("stint-card-stint-2");
    expect(stint2Card.querySelector('[data-testid="multi-game-stack-badge"]')).toBeNull();
  });

  it("applies bounded fanned offset and rotation classes to rear cards in TimelineCardStack", () => {
    const threeGameStints: readonly GameStint[] = [
      {
        id: "stint-3games",
        startDate: "2026-10-04",
        endDate: "2026-10-04",
        dayCount: 1,
        totalHours: 3.5,
        games: [
          { game: "Silksong", hours: 1.5 },
          { game: "Celeste", hours: 1.0 },
          { game: "Balatro", hours: 1.0 },
        ],
      },
    ];

    render(
      <GamingTimelineStrip
        stints={threeGameStints}
      />
    );

    const bringCelesteBtn = screen.getByRole("button", { name: "Bring Celeste to front" });
    expect(bringCelesteBtn.className).toContain("translate-x-2");
    expect(bringCelesteBtn.className).toContain("-translate-y-2");
    expect(bringCelesteBtn.className).toContain("rotate-[2.5deg]");
    expect(bringCelesteBtn.className).toContain("scale-[0.96]");

    const bringBalatroBtn = screen.getByRole("button", { name: "Bring Balatro to front" });
    expect(bringBalatroBtn.className).toContain("translate-x-3.5");
    expect(bringBalatroBtn.className).toContain("-translate-y-3.5");
    expect(bringBalatroBtn.className).toContain("rotate-[5deg]");
    expect(bringBalatroBtn.className).toContain("scale-[0.92]");
  });

  it("renders proportional width segments for multi-game stints based on playtime ratio", () => {
    render(
      <GamingTimelineStrip
        stints={mockStints}
      />
    );

    const stint2Card = screen.getByTestId("stint-card-stint-2");
    const silksongSegment = stint2Card.querySelector<HTMLElement>('[data-testid="stint-segment-Silksong"]');
    const celesteSegment = stint2Card.querySelector<HTMLElement>('[data-testid="stint-segment-Celeste"]');

    expect(silksongSegment).not.toBeNull();
    expect(celesteSegment).not.toBeNull();

    // Stint 2 total is 2.5h (Silksong: 1.5h = 60%, Celeste: 1.0h = 40%)
    expect(silksongSegment?.style.width).toBe("60%");
    expect(celesteSegment?.style.width).toBe("40%");
    expect(silksongSegment?.className).toContain("h-1.5");
    expect(celesteSegment?.className).toContain("h-1.5");
  });

  it("renders compact TimelineGapSpacer without ghost marker when stints have an inactive gap", () => {
    const stintsWithGap: readonly GameStint[] = [
      {
        id: "stint-1",
        startDate: "2026-10-01",
        endDate: "2026-10-03",
        dayCount: 3,
        totalHours: 5,
        games: [{ game: "Hades II", hours: 5 }],
      },
      {
        id: "stint-2",
        startDate: "2026-10-06",
        endDate: "2026-10-07",
        dayCount: 2,
        totalHours: 4,
        games: [{ game: "Celeste", hours: 4 }],
      },
    ];

    render(<GamingTimelineStrip stints={stintsWithGap} />);

    const spacer = screen.getByTestId("timeline-gap-spacer-2026-10-03_2026-10-06");
    expect(spacer).toBeDefined();
    expect(spacer.className).toContain("w-16");
    expect(spacer.className).toContain("sm:w-[72px]");
    expect(spacer.className).toContain("shrink-0");
    expect(spacer.className).not.toContain("min-w-[90px]");
    expect(spacer.className).not.toContain("sm:min-w-[110px]");

    // Should not render vertical dashed ghost marker between cards
    const ghostMarker = spacer.querySelector('[data-testid="timeline-gap-ghost"]');
    expect(ghostMarker).toBeNull();

    // Break pill and date text
    expect(screen.getByText("2d break")).toBeDefined();
    expect(screen.getByText("Oct 4 – 5")).toBeDefined();
  });

  it("renders custom title when title prop is provided", () => {
    // Empty state
    const { rerender } = render(<GamingTimelineStrip stints={[]} title="Yearly timeline" />);
    expect(screen.getByText("Yearly timeline")).toBeDefined();
    expect(screen.queryByText("Monthly timeline")).toBeNull();

    // With stints
    rerender(<GamingTimelineStrip stints={mockStints} title="Yearly timeline" />);
    expect(screen.getByText("Yearly timeline")).toBeDefined();
    expect(screen.queryByText("Monthly timeline")).toBeNull();
  });

  it("renders natural wrapping layout without inner vertical scrollbar when stints exceed 6", () => {
    const manyStints: GameStint[] = Array.from({ length: 8 }, (_, i) => ({
      id: `stint-${i + 1}`,
      startDate: `2026-0${i + 1}-01`,
      endDate: `2026-0${i + 1}-02`,
      dayCount: 2,
      totalHours: 3,
      games: [{ game: `Game ${i + 1}`, hours: 3 }],
    }));

    const { container } = render(<GamingTimelineStrip stints={manyStints} title="Yearly timeline" />);
    const scrollContainer = container.querySelector(".overflow-y-auto");
    expect(scrollContainer).toBeNull();
  });

  describe("auto-rotation and segment controls", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("auto-rotates multi-game stint and syncs active segment and playtime subtitle", () => {
      render(<GamingTimelineStrip stints={mockStints} />);

      const stint2Card = screen.getByTestId("stint-card-stint-2");
      const silksongSegment = stint2Card.querySelector<HTMLElement>('[data-testid="stint-segment-Silksong"]');
      const celesteSegment = stint2Card.querySelector<HTMLElement>('[data-testid="stint-segment-Celeste"]');

      expect(screen.getByText(/1h 30m/)).toBeDefined();
      expect(silksongSegment?.className).toContain("opacity-100");
      expect(celesteSegment?.className).toContain("opacity-40");

      // Coordinated wave advances every 4500ms
      act(() => {
        vi.advanceTimersByTime(4500);
      });

      expect(screen.getByText(/1h 00m/)).toBeDefined();
      expect(celesteSegment?.className).toContain("opacity-100");
      expect(silksongSegment?.className).toContain("opacity-40");
    });

    it("rotates each multi-game stint independently on its own 4500ms timer and pauses only the hovered stint", () => {
      const twoMultiGameStints: readonly GameStint[] = [
        {
          id: "multi-1",
          startDate: "2026-10-01",
          endDate: "2026-10-01",
          dayCount: 1,
          totalHours: 3,
          games: [
            { game: "Hades II", hours: 2 },
            { game: "Balatro", hours: 1 },
          ],
        },
        {
          id: "multi-2",
          startDate: "2026-10-02",
          endDate: "2026-10-02",
          dayCount: 1,
          totalHours: 2.5,
          games: [
            { game: "Silksong", hours: 1.5 },
            { game: "Celeste", hours: 1.0 },
          ],
        },
      ];

      render(<GamingTimelineStrip stints={twoMultiGameStints} />);

      const stint1Card = screen.getByTestId("stint-card-multi-1");
      const stint2Card = screen.getByTestId("stint-card-multi-2");

      // Tick 1 (4500ms): both multi-1 and multi-2 rotate independently
      act(() => {
        vi.advanceTimersByTime(4500);
      });

      expect(
        stint1Card.querySelector('[data-testid="stint-segment-Balatro"]')?.className,
      ).toContain("opacity-100");
      expect(
        stint2Card.querySelector('[data-testid="stint-segment-Celeste"]')?.className,
      ).toContain("opacity-100");

      // Hovering multi-1 pauses only multi-1; multi-2 continues rotating
      fireEvent.mouseEnter(stint1Card);

      act(() => {
        vi.advanceTimersByTime(4500);
      });

      expect(
        stint1Card.querySelector('[data-testid="stint-segment-Balatro"]')?.className,
      ).toContain("opacity-100");
      expect(
        stint2Card.querySelector('[data-testid="stint-segment-Silksong"]')?.className,
      ).toContain("opacity-100");
    });

    it("pauses auto-rotation on hover and resumes on mouse leave", () => {
      render(<GamingTimelineStrip stints={mockStints} />);

      const stint2Card = screen.getByTestId("stint-card-stint-2");
      fireEvent.mouseEnter(stint2Card);

      act(() => {
        vi.advanceTimersByTime(10000);
      });
      // Still showing Silksong (1h 30m)
      expect(screen.getByText(/1h 30m/)).toBeDefined();

      fireEvent.mouseLeave(stint2Card);

      act(() => {
        vi.advanceTimersByTime(4500);
      });
      // Rotated to Celeste (1h 00m)
      expect(screen.getByText(/1h 00m/)).toBeDefined();
    });

    it("pauses auto-rotation when selectedGameName filter is active", () => {
      render(<GamingTimelineStrip stints={mockStints} selectedGameName="Celeste" />);

      expect(screen.getByText(/1h 00m/)).toBeDefined();

      act(() => {
        vi.advanceTimersByTime(10000);
      });

      expect(screen.getByText(/1h 00m/)).toBeDefined();
    });

    it("switches front game when clicking a segment without invoking onSelectStint", () => {
      const handleSelect = vi.fn();
      render(<GamingTimelineStrip stints={mockStints} onSelectStint={handleSelect} />);

      const stint2Card = screen.getByTestId("stint-card-stint-2");
      const celesteSegment = stint2Card.querySelector<HTMLElement>('[data-testid="stint-segment-Celeste"]');
      expect(celesteSegment).not.toBeNull();
      expect(celesteSegment?.tagName).toBe("BUTTON");

      fireEvent.click(celesteSegment!);

      expect(handleSelect).not.toHaveBeenCalled();
      expect(screen.getByText(/1h 00m/)).toBeDefined();
      expect(celesteSegment?.className).toContain("opacity-100");
    });

    it("preserves rotated card index when stints array reference updates without a game filter", () => {
      const { rerender } = render(<GamingTimelineStrip stints={mockStints} />);

      act(() => {
        vi.advanceTimersByTime(4500);
      });
      expect(screen.getByText(/1h 00m/)).toBeDefined();

      // Re-render with a fresh stints array reference (simulating parent re-render)
      rerender(<GamingTimelineStrip stints={[...mockStints]} />);
      expect(screen.getByText(/1h 00m/)).toBeDefined();
    });

    it("skips tuck exit transition when prefers-reduced-motion is enabled and keeps active cover visible", () => {
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));

      try {
        render(<GamingTimelineStrip stints={mockStints} />);
        const bringCelesteBtn = screen.getByRole("button", {
          name: "Bring Celeste to front",
        });
        expect(bringCelesteBtn.className).toContain("focus-visible:opacity-100");
        fireEvent.click(bringCelesteBtn);

        expect(screen.queryByTestId("timeline-exiting-card")).toBeNull();
        expect(screen.getByText(/1h 00m/)).toBeDefined();
        expect(
          screen
            .getByTestId("stint-card-stint-2")
            .querySelector('[data-testid="timeline-front-card"]'),
        ).not.toBeNull();
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });
  });
});
