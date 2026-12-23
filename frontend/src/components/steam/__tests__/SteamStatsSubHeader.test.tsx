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
  it("labels the backlog tab as Play journal with queued count", () => {
    renderSubHeader({ queuedCount: 4 });
    const backlogTab = screen.getByTestId("steam-tab-backlog");
    expect(backlogTab).toHaveTextContent("Play journal");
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

  it("marks active tab with aria-current and utilities toggle with aria-pressed", () => {
    renderSubHeader({ tab: "rankings", hideUtilities: false });

    expect(screen.getByTestId("steam-tab-rankings")).toHaveAttribute("aria-current", "page");
    expect(screen.getByTestId("steam-tab-insights")).not.toHaveAttribute("aria-current");
    expect(screen.getByTestId("steam-tab-backlog")).not.toHaveAttribute("aria-current");
    expect(screen.getByTestId("steam-hide-utilities-toggle")).toHaveAttribute("aria-pressed", "false");
  });

  it("renders long syncing progress cleanly without hiding utilities or tabs", () => {
    const longMessage =
      "Syncing achievements and playtime metadata for 1,248 games across Steam Web API endpoints...";
    renderSubHeader({
      syncing: true,
      syncProgress: longMessage,
      queuedCount: 128,
      ratedCount: 1024,
    });

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(longMessage);
    expect(screen.getByTestId("steam-sync-btn")).toBeDisabled();
    expect(screen.getByTestId("steam-sync-btn")).toHaveTextContent("Syncing...");
    expect(screen.getByTestId("steam-hide-utilities-toggle")).toBeEnabled();
    expect(screen.getByTestId("steam-tab-insights")).toBeVisible();
    expect(screen.getByTestId("steam-tab-backlog")).toHaveTextContent("128");
    expect(screen.getByTestId("steam-rankings-global-badge")).toHaveTextContent("Global 1024");
  });

  it("keeps header full-bleed while aligning navigation and utility groups on desktop-frame", () => {
    const { container } = renderSubHeader();
    const header = container.querySelector("header");
    expect(header).not.toBeNull();
    expect(header).not.toHaveClass("px-5");
    expect(header).not.toHaveClass("desktop-frame");

    const frame = header?.querySelector(".desktop-frame");
    expect(frame).toBeInTheDocument();
    expect(frame).toContainElement(screen.getByTestId("steam-tab-insights"));
    expect(frame).toContainElement(screen.getByTestId("steam-sync-btn"));
  });
});
