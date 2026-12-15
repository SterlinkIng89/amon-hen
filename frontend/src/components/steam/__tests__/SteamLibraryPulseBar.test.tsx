import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { SteamLibraryPulseBar } from "../SteamLibraryPulseBar";
import type { SteamLibraryPulse } from "../../../utils/steamInsightsUtils";

describe("SteamLibraryPulseBar", () => {
  const samplePulse: SteamLibraryPulse = {
    totalGames: 120,
    totalHours: 1450,
    unplayedGames: 30,
    triedGames: 20,
    playedGames: 50,
    obsessionGames: 20,
    top10SharePct: 62.4,
    totalAchievements: 1000,
    unlockedAchievements: 450,
    perfectGamesCount: 8,
    almostThereCount: 14,
    recordedGamesCount: 15,
  };

  it("renders all compact summary stats in a single-row layout at xl+", () => {
    render(
      <SteamLibraryPulseBar
        pulse={samplePulse}
        unrecordedGemsCount={6}
      />,
    );

    const bar = screen.getByTestId("steam-library-pulse-bar");
    expect(bar.className).toContain("xl:flex-nowrap");
    expect(bar.className).toContain("flex-wrap");

    expect(screen.getByText("Library pulse")).toBeDefined();
    expect(screen.getByTestId("pulse-stat-total-games").textContent).toContain("120 games");
    expect(screen.getByTestId("pulse-stat-total-hours").textContent).toContain("1450h total");
    expect(screen.getByTestId("pulse-stat-played").textContent).toContain("90 played");
    expect(screen.getByTestId("pulse-stat-unplayed").textContent).toContain("30 unplayed");
    expect(screen.getByTestId("pulse-stat-achievements").textContent).toContain("45% achievements (450/1000)");
    expect(screen.getByTestId("pulse-pareto-badge").textContent).toContain("Top 10 share 62%");
  });

  it("handles zero values without NaN or division by zero", () => {
    const zeroPulse: SteamLibraryPulse = {
      totalGames: 0,
      totalHours: 0,
      unplayedGames: 0,
      triedGames: 0,
      playedGames: 0,
      obsessionGames: 0,
      top10SharePct: 0,
      totalAchievements: 0,
      unlockedAchievements: 0,
      perfectGamesCount: 0,
      almostThereCount: 0,
      recordedGamesCount: 0,
    };

    render(
      <SteamLibraryPulseBar
        pulse={zeroPulse}
        unrecordedGemsCount={0}
      />,
    );

    expect(screen.getByTestId("pulse-stat-total-games").textContent).toContain("0 games");
    expect(screen.getByTestId("pulse-stat-played").textContent).toContain("0 played");
    expect(screen.getByTestId("pulse-stat-unplayed").textContent).toContain("0 unplayed");
    expect(screen.getByTestId("pulse-stat-achievements").textContent).toContain("0% achievements (0/0)");
    expect(screen.getByTestId("pulse-pareto-badge").textContent).toContain("Top 10 share 0%");
    expect(screen.queryByTestId("pulse-unrecorded-gems-hint")).toBeNull();
  });

  it("renders unrecordedGemsCount as a link-style hint and triggers callback", () => {
    const onUnrecordedGemsClick = vi.fn();

    const { rerender } = render(
      <SteamLibraryPulseBar
        pulse={samplePulse}
        unrecordedGemsCount={1}
        onUnrecordedGemsClick={onUnrecordedGemsClick}
      />,
    );

    const singleHint = screen.getByTestId("pulse-unrecorded-gems-hint");
    expect(singleHint.textContent).toBe("1 unrecorded gem (20h+)");
    fireEvent.click(singleHint);
    expect(onUnrecordedGemsClick).toHaveBeenCalledTimes(1);

    rerender(
      <SteamLibraryPulseBar
        pulse={samplePulse}
        unrecordedGemsCount={6}
        onUnrecordedGemsClick={onUnrecordedGemsClick}
      />,
    );

    expect(screen.getByTestId("pulse-unrecorded-gems-hint").textContent).toBe("6 unrecorded gems (20h+)");
  });

  it("renders no bucket, achievement, or rating filter controls inside the pulse bar", () => {
    render(
      <SteamLibraryPulseBar
        pulse={samplePulse}
        unrecordedGemsCount={6}
      />,
    );

    expect(screen.queryByTestId("bucket-chip-unplayed")).toBeNull();
    expect(screen.queryByTestId("bar-segment-unplayed")).toBeNull();
    expect(screen.queryByTestId("filter-chip-perfect")).toBeNull();
    expect(screen.queryByTestId("filter-chip-rated")).toBeNull();
    expect(screen.queryByTestId("filter-chip-unrated_10h")).toBeNull();
    expect(screen.queryByTestId("filter-chip-queued")).toBeNull();
  });
});
