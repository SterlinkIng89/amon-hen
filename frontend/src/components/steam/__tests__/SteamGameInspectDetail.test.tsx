import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { describe, it, expect, vi } from "vitest";
import { SteamGameInspectDetail } from "../SteamGameInspectDetail";
import type { SteamGameInsight } from "../../../utils/steamInsightsUtils";

const SAMPLE_GAME: SteamGameInsight = {
  appid: 105600,
  name: "Terraria",
  playtimeHours: 150.5,
  playtimeForever: 9030,
  playtime2Weeks: 120,
  headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/105600/header.jpg",
  posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/105600/library_600x900_2x.jpg",
  achievementsPct: 80,
  developers: "Re-Logic",
  publishers: "Re-Logic",
  genres: "Action, Adventure, Sandbox",
  ytVideosCount: 5,
  ytRecordedHours: 12.5,
  backlogStatus: "playing",
  backlogNotes: "Finish Moon Lord",
  personalTier: "A",
  personalScore: 8,
  personalNotes: "Great co-op",
};

const UNRATED_GAME: SteamGameInsight = {
  appid: 550,
  name: "Left 4 Dead 2",
  playtimeHours: 25,
  playtimeForever: 1500,
  playtime2Weeks: 0,
  headerUrl: "",
  posterUrl: "",
  achievementsPct: 100,
  developers: "Valve",
  publishers: "Valve",
  genres: "Action",
  ytVideosCount: 0,
  ytRecordedHours: 0,
};

describe("SteamGameInspectDetail", () => {
  it("renders empty state when no game is selected", () => {
    render(
      <SteamGameInspectDetail
        game={null}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("persistent-game-inspector")).toBeInTheDocument();
    expect(screen.getByText("No game selected")).toBeInTheDocument();
  });

  it("renders selected game details, metrics, and genre pills", () => {
    render(
      <SteamGameInspectDetail
        game={SAMPLE_GAME}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("inspector-detail-title")).toHaveTextContent("Terraria");
    expect(screen.getByText("Re-Logic")).toBeInTheDocument();
    expect(screen.getByText("150.5h")).toBeInTheDocument();
    expect(screen.getByText("80%")).toBeInTheDocument();
    expect(screen.getByText("5 vids")).toBeInTheDocument();
    expect(screen.getByText("Action")).toBeInTheDocument();
    expect(screen.getByText("Adventure")).toBeInTheDocument();
    expect(screen.getByTestId("inspector-detail-rating-pill")).toHaveTextContent("Tier A · 8/10");
  });

  it("allows selecting tier, score, and saving personal rating with notes", async () => {
    const onRate = vi.fn().mockResolvedValue(undefined);
    render(
      <SteamGameInspectDetail
        game={UNRATED_GAME}
        onRate={onRate}
        onUpsertBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("detail-tier-S"));
    fireEvent.click(screen.getByTestId("detail-score-9"));
    fireEvent.change(screen.getByTestId("detail-rating-notes"), {
      target: { value: "Classic co-op" },
    });
    fireEvent.click(screen.getByTestId("detail-save-rating"));

    await waitFor(() => {
      expect(onRate).toHaveBeenCalledWith(550, "S", 9, "Classic co-op");
    });
  });

  it("allows removing rating and shows error if rating save fails", async () => {
    const onRate = vi.fn().mockRejectedValueOnce(new Error("Network error"));
    const onRemoveRating = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamGameInspectDetail
        game={SAMPLE_GAME}
        onRate={onRate}
        onRemoveRating={onRemoveRating}
        onUpsertBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("detail-save-rating"));
    await waitFor(() => {
      expect(screen.getByTestId("detail-rating-error")).toHaveTextContent("Network error");
    });

    fireEvent.click(screen.getByTestId("detail-remove-rating"));
    await waitFor(() => {
      expect(onRemoveRating).toHaveBeenCalledWith(105600);
    });
  });

  it("allows updating and removing backlog status", async () => {
    const onUpsertBacklog = vi.fn().mockResolvedValue(undefined);
    const onRemoveBacklog = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamGameInspectDetail
        game={SAMPLE_GAME}
        onRate={vi.fn()}
        onUpsertBacklog={onUpsertBacklog}
        onRemoveBacklog={onRemoveBacklog}
      />,
    );

    fireEvent.change(screen.getByTestId("detail-backlog-status"), {
      target: { value: "finished" },
    });
    fireEvent.change(screen.getByTestId("detail-backlog-notes"), {
      target: { value: "All bosses defeated" },
    });
    fireEvent.click(screen.getByTestId("detail-save-backlog"));

    await waitFor(() => {
      expect(onUpsertBacklog).toHaveBeenCalledWith(
        105600,
        "finished",
        "All bosses defeated",
      );
    });

    fireEvent.click(screen.getByTestId("detail-remove-backlog"));
    await waitFor(() => {
      expect(onRemoveBacklog).toHaveBeenCalledWith(105600);
    });
  });

  it("syncs draft state when selected game changes", () => {
    const { rerender } = render(
      <SteamGameInspectDetail
        game={SAMPLE_GAME}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("detail-rating-notes")).toHaveValue("Great co-op");
    expect(screen.getByTestId("detail-backlog-notes")).toHaveValue("Finish Moon Lord");

    rerender(
      <SteamGameInspectDetail
        game={UNRATED_GAME}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("inspector-detail-title")).toHaveTextContent("Left 4 Dead 2");
    expect(screen.getByTestId("detail-rating-notes")).toHaveValue("");
    expect(screen.getByTestId("detail-backlog-notes")).toHaveValue("");
  });

  it("rounds floating-point achievement percentages to whole numbers", () => {
    render(
      <SteamGameInspectDetail
        game={{ ...SAMPLE_GAME, achievementsPct: 36.95652173913043 }}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
      />,
    );

    expect(screen.getByText("37%")).toBeInTheDocument();
    expect(screen.queryByText(/36\.956/)).toBeNull();
  });

  it("falls back to game title when artwork is missing or fails to load", () => {
    render(
      <SteamGameInspectDetail
        game={{
          ...SAMPLE_GAME,
          headerUrl: "https://example.invalid/broken-detail.jpg",
          posterUrl: "",
        }}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
      />,
    );

    const img = screen.getByRole("img", { name: "Terraria" });
    fireEvent.error(img);
    expect(screen.queryByRole("img", { name: "Terraria" })).toBeNull();
    expect(screen.getAllByText("Terraria").length).toBeGreaterThanOrEqual(2);
  });

  it("keeps notes and saved ratings attached to the right game when switching selection", async () => {
    const onRate = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <SteamGameInspectDetail
        game={SAMPLE_GAME}
        onRate={onRate}
        onUpsertBacklog={vi.fn()}
      />,
    );

    // Switch to unrated game
    rerender(
      <SteamGameInspectDetail
        game={UNRATED_GAME}
        onRate={onRate}
        onUpsertBacklog={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("inspector-detail-rating-pill")).toBeNull();
    expect(screen.getByTestId("detail-rating-notes")).toHaveValue("");
    fireEvent.change(screen.getByTestId("detail-rating-notes"), {
      target: { value: "Temporary note for L4D2" },
    });

    // Return to previously saved game
    rerender(
      <SteamGameInspectDetail
        game={SAMPLE_GAME}
        onRate={onRate}
        onUpsertBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("inspector-detail-rating-pill")).toHaveTextContent("Tier A · 8/10");
    expect(screen.getByTestId("detail-rating-notes")).toHaveValue("Great co-op");
    expect(screen.getByTestId("detail-tier-A")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByTestId("detail-save-rating"));
    await waitFor(() => {
      expect(onRate).toHaveBeenCalledWith(105600, "A", 8, "Great co-op");
    });
  });

  it("wraps long unbroken titles and notes inside a bounded scrollable inspector", () => {
    const longTitle = "SuperLongUnbrokenGameTitleWithNoSpacesAtAllForOverflowVerification1234567890";
    render(
      <SteamGameInspectDetail
        game={{ ...SAMPLE_GAME, name: longTitle }}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
      />,
    );

    const aside = screen.getByTestId("persistent-game-inspector");
    expect(aside.className).toContain("overflow-y-auto");
    expect(aside.className).toContain("overflow-x-hidden");
    expect(aside.className).toContain("max-h-[calc(100vh-10rem)]");

    const title = screen.getByTestId("inspector-detail-title");
    expect(title).toHaveTextContent(longTitle);
    expect(title.className).toContain("[overflow-wrap:anywhere]");
    expect(screen.getByTestId("detail-rating-notes").className).toContain("[overflow-wrap:anywhere]");
    expect(screen.getByTestId("detail-backlog-notes").className).toContain("[overflow-wrap:anywhere]");
  });

  it("restores unsaved drafts from draftCacheRef across remounts", () => {
    const cacheRef = { current: {} };
    const { unmount } = render(
      <SteamGameInspectDetail
        game={UNRATED_GAME}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
        draftCacheRef={cacheRef}
      />,
    );

    fireEvent.click(screen.getByTestId("detail-tier-B"));
    fireEvent.change(screen.getByTestId("detail-rating-notes"), {
      target: { value: "Unsaved rating draft" },
    });
    fireEvent.change(screen.getByTestId("detail-backlog-status"), {
      target: { value: "playing" },
    });
    fireEvent.change(screen.getByTestId("detail-backlog-notes"), {
      target: { value: "Unsaved backlog draft" },
    });
    unmount();

    render(
      <SteamGameInspectDetail
        game={UNRATED_GAME}
        onRate={vi.fn()}
        onUpsertBacklog={vi.fn()}
        draftCacheRef={cacheRef}
      />,
    );

    expect(screen.getByTestId("detail-tier-B")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("detail-rating-notes")).toHaveValue("Unsaved rating draft");
    expect(screen.getByTestId("detail-backlog-status")).toHaveValue("playing");
    expect(screen.getByTestId("detail-backlog-notes")).toHaveValue("Unsaved backlog draft");
  });
});
