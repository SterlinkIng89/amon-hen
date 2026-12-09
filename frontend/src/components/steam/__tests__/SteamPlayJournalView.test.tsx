import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { SteamPlayJournalView } from "../SteamPlayJournalView";
import type { SteamGameInsight } from "../../../utils/steamInsightsUtils";

describe("SteamPlayJournalView", () => {
  const sampleGames: readonly SteamGameInsight[] = [
    {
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
      backlogRank: 1,
      backlogNotes: "Hardmode boss prep\nNeed arena setup",
    },
    {
      appid: 292030,
      name: "The Witcher 3: Wild Hunt",
      playtimeHours: 85.0,
      playtimeForever: 5100,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/292030/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/292030/library_600x900_2x.jpg",
      achievementsPct: 65,
      developers: "CD PROJEKT RED",
      publishers: "CD PROJEKT RED",
      genres: "RPG, Open World",
      ytVideosCount: 0,
      ytRecordedHours: 0,
      backlogStatus: "up_next",
      backlogRank: 2,
      backlogNotes: "Blood and Wine DLC",
    },
    {
      appid: 550,
      name: "Left 4 Dead 2",
      playtimeHours: 25.0,
      playtimeForever: 1500,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/550/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/550/library_600x900_2x.jpg",
      achievementsPct: 40,
      developers: "Valve",
      publishers: "Valve",
      genres: "Action, Zombies",
      ytVideosCount: 2,
      ytRecordedHours: 3.0,
      backlogStatus: "up_next",
      backlogRank: 3,
      backlogNotes: "",
    },
    {
      appid: 730,
      name: "Counter-Strike 2",
      playtimeHours: 0.5,
      playtimeForever: 30,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/730/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/730/library_600x900_2x.jpg",
      achievementsPct: 10,
      developers: "Valve",
      publishers: "Valve",
      genres: "Action, FPS",
      ytVideosCount: 0,
      ytRecordedHours: 0,
    },
    {
      appid: 1245620,
      name: "Elden Ring",
      playtimeHours: 0,
      playtimeForever: 0,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/1245620/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/1245620/library_600x900_2x.jpg",
      achievementsPct: 0,
      developers: "FromSoftware, Inc.",
      publishers: "Bandai Namco Entertainment",
      genres: "RPG, Souls-like",
      ytVideosCount: 0,
      ytRecordedHours: 0,
    },
  ];

  it("renders initial list with game on left and notes on right without opening drawer", () => {
    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    expect(screen.getByText("Play log & notes")).toBeInTheDocument();
    expect(screen.getByTestId("backlog-row-105600")).toBeInTheDocument();
    expect(screen.getByTestId("backlog-row-292030")).toBeInTheDocument();
    expect(screen.getByTestId("backlog-row-550")).toBeInTheDocument();

    // Notes are visible directly alongside each game in the initial list
    expect(screen.getByTestId("playlog-row-notes-105600")).toHaveTextContent(
      "Hardmode boss prep",
    );
    expect(screen.getByTestId("playlog-row-notes-292030")).toHaveTextContent(
      "Blood and Wine DLC",
    );
    expect(screen.getByTestId("playlog-video-badge-105600")).toHaveTextContent(
      "5 videos · 12.5h",
    );

    // Detail drawer is closed initially
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("roulette-spin-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("suggestion-row-1245620")).not.toBeInTheDocument();
    expect(screen.queryByTestId("backlog-move-down-105600")).not.toBeInTheDocument();
  });

  it("opens detail drawer when clicking a game row and closes via button or Escape", () => {
    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-292030"));
    expect(screen.getByTestId("playlog-detail-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("playlog-detail-292030")).toBeInTheDocument();
    expect(screen.getByTestId("backlog-note-292030")).toHaveValue("Blood and Wine DLC");

    fireEvent.click(screen.getByTestId("playlog-detail-close"));
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("backlog-row-105600"));
    expect(screen.getByTestId("playlog-detail-105600")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
  });

  it("filters logged games by YouTube recording status", () => {
    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("playlog-recording-recorded"));
    expect(screen.getByTestId("backlog-row-105600")).toBeInTheDocument();
    expect(screen.getByTestId("backlog-row-550")).toBeInTheDocument();
    expect(screen.queryByTestId("backlog-row-292030")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("playlog-recording-unrecorded"));
    expect(screen.getByTestId("backlog-row-292030")).toBeInTheDocument();
    expect(screen.queryByTestId("backlog-row-105600")).not.toBeInTheDocument();
  });

  it("filters logged games by status tab and searches inside notes", () => {
    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("playlog-status-tab-playing"));
    expect(screen.getByTestId("backlog-row-105600")).toBeInTheDocument();
    expect(screen.queryByTestId("backlog-row-292030")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("playlog-status-tab-all"));
    fireEvent.change(screen.getByTestId("playlog-filter-search"), {
      target: { value: "Blood and Wine" },
    });
    expect(screen.getByTestId("backlog-row-292030")).toBeInTheDocument();
    expect(screen.queryByTestId("backlog-row-105600")).not.toBeInTheDocument();
  });

  it("calls onUpsertBacklog when status selector changes in detail drawer", async () => {
    const handleUpsert = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-292030"));
    fireEvent.change(screen.getByTestId("backlog-status-292030"), {
      target: { value: "playing" },
    });

    await waitFor(() => {
      expect(handleUpsert).toHaveBeenCalledWith(292030, "playing", "Blood and Wine DLC");
    });
  });

  it("saves multiline notes on Save click and supports Ctrl+S shortcut", async () => {
    const handleUpsert = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-105600"));
    const noteInput = screen.getByTestId("backlog-note-105600");
    fireEvent.change(noteInput, { target: { value: "Episode 1\nBoss fight clip" } });
    fireEvent.blur(noteInput);

    expect(handleUpsert).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("backlog-save-105600"));
    await waitFor(() => {
      expect(handleUpsert).toHaveBeenCalledWith(
        105600,
        "playing",
        "Episode 1\nBoss fight clip",
      );
    });

    fireEvent.change(noteInput, { target: { value: "Episode 2 timestamp 14:20" } });
    fireEvent.keyDown(noteInput, { key: "s", ctrlKey: true });

    await waitFor(() => {
      expect(handleUpsert).toHaveBeenCalledWith(
        105600,
        "playing",
        "Episode 2 timestamp 14:20",
      );
    });
  });

  it("preserves local draft and shows error when Save rejects", async () => {
    const handleUpsert = vi.fn().mockRejectedValue(new Error("Network write failed"));

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-105600"));
    const noteInput = screen.getByTestId("backlog-note-105600") as HTMLTextAreaElement;
    fireEvent.change(noteInput, { target: { value: "Unsaved draft that must stay" } });
    fireEvent.click(screen.getByTestId("backlog-save-105600"));

    await waitFor(() => {
      expect(screen.getByTestId("backlog-error-105600")).toHaveTextContent(
        "Network write failed",
      );
    });
    expect(noteInput.value).toBe("Unsaved draft that must stay");
  });

  it("preserves unsaved note draft across rapid status edits and parent prop refreshes", async () => {
    let resolveStatus!: () => void;
    const handleUpsert = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStatus = resolve;
        }),
    );

    const { rerender } = render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-292030"));
    const noteInput = screen.getByTestId("backlog-note-292030") as HTMLTextAreaElement;
    fireEvent.change(noteInput, { target: { value: "Draft note before status change" } });

    fireEvent.change(screen.getByTestId("backlog-status-292030"), {
      target: { value: "finished" },
    });

    expect(handleUpsert).toHaveBeenCalledWith(
      292030,
      "finished",
      "Draft note before status change",
    );

    fireEvent.change(noteInput, { target: { value: "Even newer local note" } });
    rerender(
      <SteamPlayJournalView
        allGames={sampleGames.map((g) =>
          g.appid === 292030 ? { ...g, backlogStatus: "finished" } : g,
        )}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
      />,
    );

    resolveStatus();
    await waitFor(() => {
      expect(noteInput.value).toBe("Even newer local note");
    });
  });

  it("calls onRemoveBacklog and closes drawer", () => {
    const handleRemove = vi.fn();

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={handleRemove}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-550"));
    fireEvent.click(screen.getByTestId("backlog-remove-550"));

    expect(handleRemove).toHaveBeenCalledWith(550);
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
  });

  it("allows searching unlogged games and adding them as Finished or Playing", () => {
    const handleUpsert = vi.fn();

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId("backlog-add-search"), {
      target: { value: "Counter" },
    });

    fireEvent.click(screen.getByTestId("backlog-add-game-730"));
    expect(handleUpsert).toHaveBeenCalledWith(730, "finished", "");

    fireEvent.change(screen.getByTestId("backlog-add-search"), {
      target: { value: "Elden" },
    });

    fireEvent.click(screen.getByTestId("backlog-add-playing-1245620"));
    expect(handleUpsert).toHaveBeenCalledWith(1245620, "playing", "");
  });

  it("supports annual year recording and up_next guard when onRecordPlay is provided", async () => {
    const currentYear = new Date().getFullYear();
    const handleRecordPlay = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
        onRecordPlay={handleRecordPlay}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-105600"));
    const yearInput = screen.getByTestId("backlog-record-year-105600") as HTMLInputElement;
    expect(yearInput.value).toBe(String(currentYear));

    fireEvent.change(yearInput, { target: { value: String(currentYear - 1) } });
    fireEvent.click(screen.getByTestId("backlog-record-btn-105600"));

    await waitFor(() => {
      expect(handleRecordPlay).toHaveBeenCalledWith(
        105600,
        currentYear - 1,
        "playing",
        "Hardmode boss prep\nNeed arena setup",
      );
    });

    fireEvent.click(screen.getByTestId("playlog-detail-close"));
    fireEvent.click(screen.getByTestId("backlog-row-550"));
    expect(screen.getByTestId("backlog-record-btn-550")).toBeDisabled();
  });

  it("renders currently playing strip for unlogged signals and adds with playing status without opening drawer", () => {
    localStorage.clear();
    const handleUpsert = vi.fn();

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        recentSignals={[
          {
            appid: 1245620,
            name: "Elden Ring",
            playtime2WeeksMinutes: 180,
            lastYoutubeVideoAt: "",
            lastLocalRecordingAt: "2026-12-07T10:00:00Z",
            lastActivityAt: "2026-12-07T10:00:00Z",
          },
        ]}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("currently-playing-strip")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("currently-playing-add-1245620"));

    expect(handleUpsert).toHaveBeenCalledWith(1245620, "playing", "");
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("currently-playing-strip")).not.toBeInTheDocument();
  });
});
