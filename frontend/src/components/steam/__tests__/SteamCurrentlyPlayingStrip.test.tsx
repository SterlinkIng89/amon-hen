import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  SteamCurrentlyPlayingStrip,
  DISMISSED_PLAY_SIGNALS_STORAGE_KEY,
  type SteamPlaySignalItem,
} from "../SteamCurrentlyPlayingStrip";
import type { SteamGameInsight } from "../../../utils/steamInsightsUtils";

const SAMPLE_GAMES: readonly SteamGameInsight[] = [
  {
    appid: 105600,
    name: "Terraria",
    playtimeHours: 150,
    playtimeForever: 9000,
    playtime2Weeks: 120,
    headerUrl: "https://cdn.example.com/105600/header.jpg",
    posterUrl: "https://cdn.example.com/105600/poster.jpg",
    achievementsPct: 80,
    developers: "Re-Logic",
    publishers: "Re-Logic",
    genres: "Sandbox",
    ytVideosCount: 2,
    ytRecordedHours: 4,
    backlogStatus: "playing",
    backlogRank: 1,
    backlogNotes: "",
  },
  {
    appid: 1245620,
    name: "Elden Ring",
    playtimeHours: 32,
    playtimeForever: 1920,
    playtime2Weeks: 240,
    headerUrl: "https://cdn.example.com/1245620/header.jpg",
    posterUrl: "https://cdn.example.com/1245620/poster.jpg",
    achievementsPct: 25,
    developers: "FromSoftware",
    publishers: "Bandai Namco",
    genres: "RPG",
    ytVideosCount: 1,
    ytRecordedHours: 2,
  },
  {
    appid: 730,
    name: "Counter-Strike 2",
    playtimeHours: 10,
    playtimeForever: 600,
    playtime2Weeks: 0,
    headerUrl: "https://cdn.example.com/730/header.jpg",
    posterUrl: "",
    achievementsPct: 10,
    developers: "Valve",
    publishers: "Valve",
    genres: "FPS",
    ytVideosCount: 0,
    ytRecordedHours: 0,
  },
];

const SAMPLE_SIGNALS: readonly SteamPlaySignalItem[] = [
  {
    appid: 105600,
    name: "Terraria",
    playtime2WeeksMinutes: 120,
    lastYoutubeVideoAt: "2026-12-07T18:00:00Z",
    lastLocalRecordingAt: "",
    lastActivityAt: "2026-12-07T18:00:00Z",
  },
  {
    appid: 1245620,
    name: "Elden Ring",
    playtime2WeeksMinutes: 240,
    lastYoutubeVideoAt: "2026-12-06T12:00:00Z",
    lastLocalRecordingAt: "2026-12-08T10:00:00Z",
    lastActivityAt: "2026-12-08T10:00:00Z",
  },
  {
    appid: 730,
    name: "Counter-Strike 2",
    playtime2WeeksMinutes: 0,
    lastYoutubeVideoAt: "",
    lastLocalRecordingAt: "2026-12-05T15:00:00Z",
    lastActivityAt: "2026-12-05T15:00:00Z",
  },
];

describe("SteamCurrentlyPlayingStrip", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders unlogged signals with poster, badges, and activity date while hiding already logged games", () => {
    render(
      <SteamCurrentlyPlayingStrip
        signals={SAMPLE_SIGNALS}
        allGames={SAMPLE_GAMES}
        onAddToJournal={vi.fn()}
      />,
    );

    expect(screen.getByTestId("currently-playing-strip")).toBeInTheDocument();
    // Already in journal -> hidden
    expect(screen.queryByTestId("currently-playing-card-105600")).not.toBeInTheDocument();

    const eldenCard = screen.getByTestId("currently-playing-card-1245620");
    expect(eldenCard).toBeInTheDocument();
    expect(within(eldenCard).getByText("Elden Ring")).toBeInTheDocument();
    expect(within(eldenCard).getByRole("img", { name: "Elden Ring" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/1245620/poster.jpg",
    );
    expect(within(eldenCard).getByText("Steam")).toBeInTheDocument();
    expect(within(eldenCard).getByText("YouTube")).toBeInTheDocument();
    expect(within(eldenCard).getByText("Local")).toBeInTheDocument();
    expect(screen.getByTestId("currently-playing-date-1245620")).toHaveTextContent(
      /Last activity Dec \d+/,
    );

    const csCard = screen.getByTestId("currently-playing-card-730");
    expect(within(csCard).queryByText("Steam")).not.toBeInTheDocument();
    expect(within(csCard).queryByText("YouTube")).not.toBeInTheDocument();
    expect(within(csCard).getByText("Local")).toBeInTheDocument();
  });

  it("adds a game to the journal and removes its card immediately", () => {
    const onAddToJournal = vi.fn();
    render(
      <SteamCurrentlyPlayingStrip
        signals={SAMPLE_SIGNALS}
        allGames={SAMPLE_GAMES}
        onAddToJournal={onAddToJournal}
      />,
    );

    fireEvent.click(screen.getByTestId("currently-playing-add-1245620"));

    expect(onAddToJournal).toHaveBeenCalledWith(1245620);
    expect(screen.queryByTestId("currently-playing-card-1245620")).not.toBeInTheDocument();
    expect(screen.getByTestId("currently-playing-card-730")).toBeInTheDocument();
  });

  it("dismisses a suggestion and persists the dismissal across reloads", () => {
    const { unmount } = render(
      <SteamCurrentlyPlayingStrip
        signals={SAMPLE_SIGNALS}
        allGames={SAMPLE_GAMES}
        onAddToJournal={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("currently-playing-dismiss-1245620"));
    expect(screen.queryByTestId("currently-playing-card-1245620")).not.toBeInTheDocument();
    expect(localStorage.getItem(DISMISSED_PLAY_SIGNALS_STORAGE_KEY)).toBe("[1245620]");

    unmount();

    render(
      <SteamCurrentlyPlayingStrip
        signals={SAMPLE_SIGNALS}
        allGames={SAMPLE_GAMES}
        onAddToJournal={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("currently-playing-card-1245620")).not.toBeInTheDocument();
    expect(screen.getByTestId("currently-playing-card-730")).toBeInTheDocument();
  });

  it("hides the strip when there are no visible signals", () => {
    const { container, rerender } = render(
      <SteamCurrentlyPlayingStrip
        signals={[]}
        allGames={SAMPLE_GAMES}
        onAddToJournal={vi.fn()}
      />,
    );

    expect(container.firstChild).toBeNull();

    // Only logged game signal -> still hidden
    rerender(
      <SteamCurrentlyPlayingStrip
        signals={[SAMPLE_SIGNALS[0]]}
        allGames={SAMPLE_GAMES}
        onAddToJournal={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("currently-playing-strip")).not.toBeInTheDocument();
  });

  it("shows accessible tooltip hint on dismiss focus and keeps actions intact for long titles", () => {
    const longTitle = "A Very Long Game Title That Should Truncate Cleanly Without Hiding Actions";
    render(
      <SteamCurrentlyPlayingStrip
        signals={[
          {
            appid: 999999,
            name: longTitle,
            playtime2WeeksMinutes: 60,
            lastYoutubeVideoAt: "",
            lastLocalRecordingAt: "",
            lastActivityAt: "2026-12-08T10:00:00Z",
          },
        ]}
        allGames={SAMPLE_GAMES}
        onAddToJournal={vi.fn()}
      />,
    );

    const dismissButton = screen.getByTestId("currently-playing-dismiss-999999");
    expect(dismissButton).toHaveAttribute("aria-label", `Dismiss ${longTitle}`);
    fireEvent.focus(dismissButton);
    expect(screen.getByRole("tooltip")).toHaveTextContent(`Dismiss ${longTitle}`);

    expect(screen.getByTestId("currently-playing-add-999999")).toHaveTextContent(
      "Add to journal",
    );
  });
});
