import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SteamStatsSubHeader, type SteamStatsSubHeaderProps } from "../SteamStatsSubHeader";

function renderSubHeader(overrides: Partial<SteamStatsSubHeaderProps> = {}) {
  const props: SteamStatsSubHeaderProps = {
    tab: "insights",
    queuedCount: 3,
    ratedCount: 7,
    syncing: false,
    syncProgress: "",
    hideUtilities: true,
    onSelectTab: vi.fn(),
    onToggleUtilities: vi.fn(),
    onSync: vi.fn(),
    ...overrides,
  };
  return { ...render(<SteamStatsSubHeader {...props} />), props };
}

describe("SteamStatsSubHeader", () => {
  it("labels the backlog tab as Backlog & played with queued count", () => {
    renderSubHeader({ queuedCount: 4 });
    const backlogTab = screen.getByTestId("steam-tab-backlog");
    expect(backlogTab).toHaveTextContent("Backlog & played");
    expect(backlogTab).toHaveTextContent("4");
  });

  it("labels the rankings badge with Global scope and rated count", () => {
    renderSubHeader({ ratedCount: 12 });
    const badge = screen.getByTestId("steam-rankings-global-badge");
    expect(badge).toHaveTextContent("Global 12");
    expect(badge).toHaveAttribute("aria-label", "Global: 12");
  });

  it("hides counts when zero and preserves tab switching and sync actions", () => {
    const { props } = renderSubHeader({ queuedCount: 0, ratedCount: 0 });
    expect(screen.queryByTestId("steam-rankings-global-badge")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("steam-tab-backlog"));
    expect(props.onSelectTab).toHaveBeenCalledWith("backlog");

    fireEvent.click(screen.getByTestId("steam-tab-rankings"));
    expect(props.onSelectTab).toHaveBeenCalledWith("rankings");

    fireEvent.click(screen.getByTestId("steam-hide-utilities-toggle"));
    expect(props.onToggleUtilities).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("steam-sync-btn"));
    expect(props.onSync).toHaveBeenCalledTimes(1);
  });
});
