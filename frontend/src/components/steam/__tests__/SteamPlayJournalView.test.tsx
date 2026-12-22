import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { SteamPlayJournalView } from "../SteamPlayJournalView";
import type { SteamGameInsight } from "../../../utils/steamInsightsUtils";
import { backend } from "../../../../wailsjs/go/models";
import {
  AddSteamPlayNote,
  DeleteSteamPlayNote,
  GetSteamGameRecordings,
  ListSteamPlayNotes,
  UpdateSteamPlayNote,
} from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetSteamGameRecordings: vi.fn(),
  ListSteamPlayNotes: vi.fn(),
  AddSteamPlayNote: vi.fn(),
  UpdateSteamPlayNote: vi.fn(),
  DeleteSteamPlayNote: vi.fn(),
}));

const mockedGetRecordings = vi.mocked(GetSteamGameRecordings);
const mockedList = vi.mocked(ListSteamPlayNotes);
const mockedAdd = vi.mocked(AddSteamPlayNote);
const mockedUpdate = vi.mocked(UpdateSteamPlayNote);
const mockedDelete = vi.mocked(DeleteSteamPlayNote);

function makeNote(
  id: number,
  appid: number,
  createdAt: number,
  body: string,
  videoRef = "",
): backend.SteamPlayNote {
  return new backend.SteamPlayNote({ id, appid, createdAt, body, videoRef });
}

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

  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetRecordings.mockResolvedValue([]);
    mockedList.mockImplementation(async (appId: number) => {
      if (appId === 105600) {
        return [
          makeNote(101, 105600, 1733600000, "Hardmode boss prep\nNeed arena setup"),
          makeNote(100, 105600, 1733500000, "Wall of Flesh defeated"),
        ];
      }
      if (appId === 292030) {
        return [makeNote(201, 292030, 1733600000, "Blood and Wine DLC")];
      }
      return [];
    });
  });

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

    expect(screen.getByTestId("playlog-row-notes-105600")).toHaveTextContent(
      "Hardmode boss prep",
    );
    expect(screen.getByTestId("playlog-row-notes-292030")).toHaveTextContent(
      "Blood and Wine DLC",
    );
    expect(screen.getByTestId("playlog-video-badge-105600")).toHaveTextContent(
      "5 videos · 12.5h",
    );

    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
  });

  it("opens detail drawer, shows dated timeline, and closes via button or Escape", async () => {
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

    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-201")).toHaveTextContent(
        "Blood and Wine DLC",
      );
    });

    fireEvent.click(screen.getByTestId("playlog-detail-close"));
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("backlog-row-105600"));
    expect(screen.getByTestId("playlog-detail-105600")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
  });

  it("renders empty state explaining how to add the first entry", async () => {
    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-550"));
    await waitFor(() => {
      expect(screen.getByTestId("playnote-empty-550")).toBeInTheDocument();
    });
    expect(screen.getByTestId("playnote-empty-550")).toHaveTextContent(
      "No session entries yet",
    );
    expect(screen.getByTestId("playnote-empty-550")).toHaveTextContent(
      "Add entry",
    );
  });

  it("adds, edits, and deletes dated entries and updates list item preview", async () => {
    mockedAdd.mockResolvedValue(
      makeNote(102, 105600, 1733700000, "Plantera arena finished"),
    );
    mockedUpdate.mockResolvedValue(undefined);
    mockedDelete.mockResolvedValue(undefined);

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-105600"));
    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-101")).toBeInTheDocument();
    });

    // Add a new entry
    const addInput = screen.getByTestId("playnote-add-input-105600") as HTMLTextAreaElement;
    fireEvent.change(addInput, { target: { value: "Plantera arena finished" } });
    fireEvent.click(screen.getByTestId("playnote-add-btn-105600"));

    await waitFor(() => {
      expect(mockedAdd).toHaveBeenCalledWith(105600, "Plantera arena finished", "");
      expect(screen.getByTestId("playnote-entry-102")).toHaveTextContent(
        "Plantera arena finished",
      );
    });
    expect(addInput.value).toBe("");
    expect(screen.getByTestId("playlog-row-notes-105600")).toHaveTextContent(
      "Plantera arena finished",
    );

    // Edit the newest entry inline
    fireEvent.click(screen.getByTestId("playnote-edit-102"));
    const editInput = screen.getByTestId("playnote-edit-input-102") as HTMLTextAreaElement;
    fireEvent.change(editInput, { target: { value: "Plantera defeated on master" } });
    fireEvent.click(screen.getByTestId("playnote-edit-save-102"));

    await waitFor(() => {
      expect(mockedUpdate).toHaveBeenCalledWith(102, "Plantera defeated on master");
      expect(screen.getByTestId("playnote-entry-102")).toHaveTextContent(
        "Plantera defeated on master",
      );
    });
    expect(screen.getByTestId("playlog-row-notes-105600")).toHaveTextContent(
      "Plantera defeated on master",
    );

    // Delete the newest entry and verify preview falls back to next newest entry
    fireEvent.click(screen.getByTestId("playnote-delete-102"));

    await waitFor(() => {
      expect(mockedDelete).toHaveBeenCalledWith(102);
      expect(screen.queryByTestId("playnote-entry-102")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("playlog-row-notes-105600")).toHaveTextContent(
      "Hardmode boss prep",
    );
  });

  it("keeps draft text when add or edit fails", async () => {
    mockedAdd.mockRejectedValue(new Error("Network write failed"));
    mockedUpdate.mockRejectedValue(new Error("Update failed"));

    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-292030"));
    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-201")).toBeInTheDocument();
    });

    const addInput = screen.getByTestId("playnote-add-input-292030") as HTMLTextAreaElement;
    fireEvent.change(addInput, { target: { value: "Unsaved entry draft" } });
    fireEvent.click(screen.getByTestId("playnote-add-btn-292030"));

    await waitFor(() => {
      expect(screen.getByTestId("playnote-error-292030")).toHaveTextContent(
        "Network write failed",
      );
    });
    expect(addInput.value).toBe("Unsaved entry draft");

    fireEvent.click(screen.getByTestId("playnote-edit-201"));
    const editInput = screen.getByTestId("playnote-edit-input-201") as HTMLTextAreaElement;
    fireEvent.change(editInput, { target: { value: "Unsaved edit draft" } });
    fireEvent.click(screen.getByTestId("playnote-edit-save-201"));

    await waitFor(() => {
      expect(screen.getByTestId("playnote-error-292030")).toHaveTextContent(
        "Update failed",
      );
    });
    expect(editInput.value).toBe("Unsaved edit draft");
  });

  it("filters logged games by YouTube recording status", () => {
    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    const recordingSelect = screen.getByTestId("playlog-recording-filter");
    fireEvent.change(recordingSelect, { target: { value: "recorded" } });
    expect(screen.getByTestId("backlog-row-105600")).toBeInTheDocument();
    expect(screen.getByTestId("backlog-row-550")).toBeInTheDocument();
    expect(screen.queryByTestId("backlog-row-292030")).not.toBeInTheDocument();

    fireEvent.change(recordingSelect, { target: { value: "unrecorded" } });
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
    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-201")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId("backlog-status-292030"), {
      target: { value: "playing" },
    });

    await waitFor(() => {
      expect(handleUpsert).toHaveBeenCalledWith(292030, "playing", "Blood and Wine DLC");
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
    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-101")).toBeInTheDocument();
    });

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
    await waitFor(() => {
      expect(screen.getByTestId("playnote-empty-550")).toBeInTheDocument();
    });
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

  it("renders three-pane ultrawide layout with no drawer overlay and switches selection inline", async () => {
    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        isUltrawide={true}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("steam-playlog-workspace")).toHaveAttribute(
      "data-layout-mode",
      "ultrawide",
    );
    expect(screen.getByTestId("playlog-ultrawide-grid")).toBeInTheDocument();
    expect(screen.getByTestId("playlog-list-pane")).toBeInTheDocument();
    expect(screen.getByTestId("playlog-notes-pane-105600")).toBeInTheDocument();
    expect(screen.getByTestId("playlog-recordings-pane-105600")).toBeInTheDocument();
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-101")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("backlog-row-292030"));
    expect(screen.getByTestId("playlog-notes-pane-292030")).toBeInTheDocument();
    expect(screen.getByTestId("playlog-recordings-pane-292030")).toBeInTheDocument();
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-201")).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("playlog-notes-pane-292030")).toBeInTheDocument();
  });

  it("renders empty placeholder panes in ultrawide when no logged games match", () => {
    render(
      <SteamPlayJournalView
        allGames={[]}
        isUltrawide={true}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("playlog-ultrawide-grid")).toBeInTheDocument();
    expect(screen.getByTestId("playlog-notes-pane-empty")).toBeInTheDocument();
    expect(screen.getByTestId("playlog-recordings-pane-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
  });

  it("distinguishes empty journal from filtered empty state and resets filters", () => {
    const { rerender } = render(
      <SteamPlayJournalView
        allGames={[]}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    expect(screen.getByTestId("playlog-empty-journal")).toHaveTextContent(
      "Your play log is empty",
    );
    expect(screen.queryByTestId("playlog-clear-filters")).not.toBeInTheDocument();

    rerender(
      <SteamPlayJournalView
        allGames={sampleGames}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId("playlog-filter-search"), {
      target: { value: "Nonexistent game query" },
    });

    expect(screen.getByTestId("playlog-empty-filtered")).toHaveTextContent(
      "No matching games",
    );
    fireEvent.click(screen.getByTestId("playlog-clear-filters"));
    expect(screen.getByTestId("backlog-row-105600")).toBeInTheDocument();
    expect(screen.getByTestId("backlog-row-292030")).toBeInTheDocument();
  });

  it("preserves the selected game when sorting and filtering", async () => {
    render(
      <SteamPlayJournalView
        allGames={sampleGames}
        isUltrawide={true}
        onUpsertBacklog={vi.fn()}
        onRemoveBacklog={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-292030"));
    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-201")).toBeInTheDocument();
    });
    expect(screen.getByTestId("playlog-notes-pane-292030")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("playlog-sort-select"), {
      target: { value: "name" },
    });
    expect(screen.getByTestId("playlog-notes-pane-292030")).toBeInTheDocument();
    expect(screen.getByTestId("backlog-row-292030")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.change(screen.getByTestId("playlog-recording-filter"), {
      target: { value: "recorded" },
    });
    expect(screen.queryByTestId("backlog-row-292030")).not.toBeInTheDocument();
    expect(screen.getByTestId("playlog-notes-pane-292030")).toBeInTheDocument();
  });

  it("preserves game, year, draft, and focus across drawer <-> split resizes without saving or remounting", async () => {
    const handleUpsert = vi.fn();
    const { rerender } = render(
      <SteamPlayJournalView
        allGames={sampleGames}
        isUltrawide={false}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
        onRecordPlay={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("backlog-row-292030"));
    await waitFor(() => {
      expect(screen.getByTestId("playnote-entry-201")).toBeInTheDocument();
    });

    const initialInput = screen.getByTestId("playnote-add-input-292030") as HTMLTextAreaElement;
    const yearInput = screen.getByTestId("backlog-record-year-292030") as HTMLInputElement;
    fireEvent.change(yearInput, { target: { value: "2023" } });
    initialInput.focus();
    fireEvent.change(initialInput, { target: { value: "Draft surviving live resize" } });

    expect(mockedList).toHaveBeenCalledTimes(1);
    expect(mockedGetRecordings).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(initialInput);

    // Resize 1920 (drawer) -> 3440 (split)
    rerender(
      <SteamPlayJournalView
        allGames={sampleGames}
        isUltrawide={true}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
        onRecordPlay={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
    expect(screen.getByTestId("playlog-notes-pane-292030")).toBeInTheDocument();
    expect(screen.getByTestId("playlog-recordings-pane-292030")).toBeInTheDocument();
    const splitInput = screen.getByTestId("playnote-add-input-292030") as HTMLTextAreaElement;
    const splitYear = screen.getByTestId("backlog-record-year-292030") as HTMLInputElement;
    expect(splitInput).toBe(initialInput);
    expect(splitInput.value).toBe("Draft surviving live resize");
    expect(splitYear.value).toBe("2023");
    expect(document.activeElement).toBe(splitInput);
    expect(mockedList).toHaveBeenCalledTimes(1);
    expect(mockedGetRecordings).toHaveBeenCalledTimes(1);
    expect(mockedAdd).not.toHaveBeenCalled();
    expect(handleUpsert).not.toHaveBeenCalled();

    const noteBody = screen.getByTestId("playnote-entry-201").querySelector("p");
    expect(noteBody).toHaveClass("max-w-[85ch]");

    // Resize 3440 (split) -> 1920 (drawer)
    rerender(
      <SteamPlayJournalView
        allGames={sampleGames}
        isUltrawide={false}
        onUpsertBacklog={handleUpsert}
        onRemoveBacklog={vi.fn()}
        onRecordPlay={vi.fn()}
      />,
    );

    expect(screen.getByTestId("playlog-detail-drawer")).toBeInTheDocument();
    const returnedInput = screen.getByTestId("playnote-add-input-292030") as HTMLTextAreaElement;
    const returnedYear = screen.getByTestId("backlog-record-year-292030") as HTMLInputElement;
    expect(returnedInput).toBe(initialInput);
    expect(returnedInput.value).toBe("Draft surviving live resize");
    expect(returnedYear.value).toBe("2023");
    expect(document.activeElement).toBe(returnedInput);
    expect(mockedList).toHaveBeenCalledTimes(1);
    expect(mockedGetRecordings).toHaveBeenCalledTimes(1);
    expect(mockedAdd).not.toHaveBeenCalled();
    expect(handleUpsert).not.toHaveBeenCalled();
  });

  it("returns focus to the triggering game row when closing the drawer with Escape", async () => {
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });

    try {
      render(
        <SteamPlayJournalView
          allGames={sampleGames}
          isUltrawide={false}
          onUpsertBacklog={vi.fn()}
          onRemoveBacklog={vi.fn()}
        />,
      );

      const trigger = screen.getByTestId("backlog-row-292030");
      trigger.focus();
      fireEvent.click(trigger);
      expect(screen.getByTestId("playlog-detail-drawer")).toBeInTheDocument();

      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => {
        expect(screen.queryByTestId("playlog-detail-drawer")).not.toBeInTheDocument();
      });
      expect(document.activeElement).toBe(trigger);
    } finally {
      rafSpy.mockRestore();
    }
  });
});
