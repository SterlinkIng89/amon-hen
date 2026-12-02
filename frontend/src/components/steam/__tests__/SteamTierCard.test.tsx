import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { SteamTierCard, TierMoveTarget } from "../SteamTierCard";
import { SteamGameInsight } from "../../../utils/steamInsightsUtils";

const baseGame: SteamGameInsight = {
  appid: 105600,
  name: "Terraria",
  playtimeHours: 250,
  playtimeForever: 15000,
  playtime2Weeks: 120,
  headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/105600/header.jpg",
  posterUrl:
    "https://cdn.akamai.steamstatic.com/steam/apps/105600/library_600x900_2x.jpg",
  achievementsPct: 85,
  developers: "Re-Logic",
  publishers: "Re-Logic",
  genres: "Sandbox",
  ytVideosCount: 5,
  ytRecordedHours: 12.5,
  personalTier: "S",
  personalScore: 10,
  personalNotes: "Great game",
};

const sampleTargets: readonly TierMoveTarget[] = [
  { tier: "S", beforeAppid: 292030, label: "Move left" },
  { tier: "S", beforeAppid: 0, label: "Move right" },
  { tier: "A", beforeAppid: 0, label: "Move to Tier A" },
];

describe("SteamTierCard", () => {
  it("renders game info, known playtime, and falls back to header then text on image error", () => {
    render(
      <SteamTierCard
        game={baseGame}
        isSelected={false}
        onSelect={vi.fn()}
        onQuickScoreChange={vi.fn()}
        onQuickRemove={vi.fn()}
        onMove={vi.fn().mockResolvedValue(undefined)}
        pending={false}
        personalPlaytimeKnown={true}
        moveTargets={sampleTargets}
      />
    );

    expect(screen.getByTestId("tier-card-hours-105600")).toHaveTextContent(
      "250h"
    );
    const img = screen.getByRole("img", { name: "Terraria" }) as HTMLImageElement;
    expect(img.src).toContain("library_600x900_2x.jpg");

    // Poster fails -> falls back to headerUrl
    fireEvent.error(img);
    expect(
      (screen.getByRole("img", { name: "Terraria" }) as HTMLImageElement).src
    ).toContain("header.jpg");

    // Header fails -> falls back to text placeholder
    fireEvent.error(screen.getByRole("img", { name: "Terraria" }));
    expect(screen.getByTestId("tier-card-fallback-105600")).toHaveTextContent(
      "Terraria"
    );
  });

  it("displays unknown hours label when personalPlaytimeKnown is false", () => {
    render(
      <SteamTierCard
        game={{ ...baseGame, playtimeHours: 0, playtimeForever: 0 }}
        isSelected={false}
        onSelect={vi.fn()}
        onQuickScoreChange={vi.fn()}
        onQuickRemove={vi.fn()}
        onMove={vi.fn().mockResolvedValue(undefined)}
        pending={false}
        personalPlaytimeKnown={false}
        moveTargets={sampleTargets}
      />
    );

    expect(screen.getByTestId("tier-card-hours-105600")).toHaveTextContent(
      "Unknown hours"
    );
  });

  it("supports separate edit, score change, remove, and keyboard move actions", async () => {
    const onSelect = vi.fn();
    const onQuickScoreChange = vi.fn();
    const onQuickRemove = vi.fn();
    const onMove = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamTierCard
        game={baseGame}
        isSelected={false}
        onSelect={onSelect}
        onQuickScoreChange={onQuickScoreChange}
        onQuickRemove={onQuickRemove}
        onMove={onMove}
        pending={false}
        personalPlaytimeKnown={true}
        moveTargets={sampleTargets}
      />
    );

    // Edit button triggers onSelect
    fireEvent.click(screen.getByTestId("tier-card-edit-105600"));
    expect(onSelect).toHaveBeenCalledWith(baseGame);

    // Score select does not trigger onSelect
    onSelect.mockClear();
    fireEvent.change(screen.getByTestId("tier-card-score-105600"), {
      target: { value: "9" },
    });
    expect(onQuickScoreChange).toHaveBeenCalledWith(baseGame, 9);
    expect(onSelect).not.toHaveBeenCalled();

    // Remove button does not trigger onSelect
    fireEvent.click(screen.getByTestId("tier-card-remove-105600"));
    expect(onQuickRemove).toHaveBeenCalledWith(105600);
    expect(onSelect).not.toHaveBeenCalled();

    // Left / Right move buttons
    fireEvent.click(screen.getByTestId("tier-card-move-left-105600"));
    await waitFor(() => expect(onMove).toHaveBeenCalledWith("S", 292030));

    fireEvent.click(screen.getByTestId("tier-card-move-right-105600"));
    await waitFor(() => expect(onMove).toHaveBeenCalledWith("S", 0));

    // Move dropdown to another tier
    fireEvent.change(screen.getByTestId("tier-card-move-105600"), {
      target: { value: "A:0" },
    });
    await waitFor(() => expect(onMove).toHaveBeenCalledWith("A", 0));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("sets drag payload to AppID only and disables dragging when pending or moveDisabled", () => {
    const setData = vi.fn();
    const { rerender } = render(
      <SteamTierCard
        game={baseGame}
        isSelected={false}
        onSelect={vi.fn()}
        onQuickScoreChange={vi.fn()}
        onQuickRemove={vi.fn()}
        onMove={vi.fn().mockResolvedValue(undefined)}
        pending={false}
        personalPlaytimeKnown={true}
        moveTargets={sampleTargets}
      />
    );

    const card = screen.getByTestId("tier-card-105600");
    expect(card).toHaveAttribute("draggable", "true");

    fireEvent.dragStart(card, {
      dataTransfer: { setData, effectAllowed: "none" },
    });
    expect(setData).toHaveBeenCalledTimes(1);
    expect(setData).toHaveBeenCalledWith("text/plain", "105600");

    rerender(
      <SteamTierCard
        game={baseGame}
        isSelected={false}
        onSelect={vi.fn()}
        onQuickScoreChange={vi.fn()}
        onQuickRemove={vi.fn()}
        onMove={vi.fn().mockResolvedValue(undefined)}
        pending={true}
        personalPlaytimeKnown={true}
        moveTargets={sampleTargets}
        error="Move failed"
      />
    );

    expect(screen.getByTestId("tier-card-105600")).toHaveAttribute(
      "draggable",
      "false"
    );
    expect(screen.getByTestId("tier-card-score-105600")).toBeDisabled();
    expect(screen.getByTestId("tier-card-remove-105600")).toBeDisabled();
    expect(screen.getByTestId("tier-card-move-105600")).toBeDisabled();
    expect(screen.getByTestId("tier-card-error-105600")).toHaveTextContent(
      "Move failed"
    );
  });
});
