import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { backend } from "../../../../wailsjs/go/models";
import {
  AddSteamPlayNote,
  GetSteamGameRecordings,
  ListSteamPlayNotes,
} from "../../../../wailsjs/go/backend/App";
import { SteamGameRecordingsPanel } from "../SteamGameRecordingsPanel";
import { SteamPlayLogDetailPanel } from "../SteamPlayLogDetailPanel";
import type { LoggedSteamGame } from "../steamPlayLogUtils";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetSteamGameRecordings: vi.fn(),
  ListSteamPlayNotes: vi.fn(),
  AddSteamPlayNote: vi.fn(),
  UpdateSteamPlayNote: vi.fn(),
  DeleteSteamPlayNote: vi.fn(),
}));

const mockedGetRecordings = vi.mocked(GetSteamGameRecordings);
const mockedListNotes = vi.mocked(ListSteamPlayNotes);
const mockedAddNote = vi.mocked(AddSteamPlayNote);

function makeRecording(
  source: "youtube" | "local",
  title: string,
  ref: string,
  recordedAt: string,
  durationSeconds: number,
): backend.SteamGameRecording {
  return new backend.SteamGameRecording({
    source,
    title,
    ref,
    recordedAt,
    durationSeconds,
  });
}

function makeNote(
  id: number,
  appid: number,
  createdAt: number,
  body: string,
  videoRef = "",
): backend.SteamPlayNote {
  return new backend.SteamPlayNote({ id, appid, createdAt, body, videoRef });
}

const sampleGame: LoggedSteamGame = {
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
  ytVideosCount: 2,
  ytRecordedHours: 1.5,
  backlogStatus: "playing",
  backlogRank: 1,
  backlogNotes: "",
};

describe("SteamGameRecordingsPanel", () => {
  it("renders YouTube and local recordings with source badge, title, date, and duration", () => {
    const recordings = [
      makeRecording(
        "youtube",
        "Moon Lord Boss Fight",
        "yt-moon-lord",
        "2026-11-15T20:00:00Z",
        3720,
      ),
      makeRecording(
        "local",
        "Wall of Flesh Practice",
        "C:\\Videos\\Terraria\\wof.mp4",
        "2026-10-02T14:30:00Z",
        754,
      ),
    ];

    render(
      <SteamGameRecordingsPanel
        appId={105600}
        recordings={recordings}
        loadState={{ status: "ready" }}
        onRetryLoad={vi.fn()}
        onAddNoteForRecording={vi.fn()}
      />,
    );

    expect(screen.getByText("2 recordings")).toBeInTheDocument();
    expect(screen.getByText("YouTube")).toBeInTheDocument();
    expect(screen.getByText("Local")).toBeInTheDocument();
    expect(screen.getByText("Moon Lord Boss Fight")).toBeInTheDocument();
    expect(screen.getByText("Wall of Flesh Practice")).toBeInTheDocument();
    expect(screen.getByText("1h 2m")).toBeInTheDocument();
    expect(screen.getByText("12m 34s")).toBeInTheDocument();
  });

  it("renders empty state when no recordings exist", () => {
    render(
      <SteamGameRecordingsPanel
        appId={105600}
        recordings={[]}
        loadState={{ status: "ready" }}
        onRetryLoad={vi.fn()}
        onAddNoteForRecording={vi.fn()}
      />,
    );

    expect(
      screen.getByText("No recordings found for this game"),
    ).toBeInTheDocument();
  });

  it("renders error state and triggers retry", () => {
    const onRetry = vi.fn();
    render(
      <SteamGameRecordingsPanel
        appId={105600}
        recordings={[]}
        loadState={{ status: "error", message: "Failed to load recordings" }}
        onRetryLoad={onRetry}
        onAddNoteForRecording={vi.fn()}
      />,
    );

    expect(screen.getByText("Failed to load recordings")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("recordings-retry-105600"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("expands to fill height and keeps actions attached without wrapping when fillHeight is true", () => {
    const recordings = [
      makeRecording(
        "youtube",
        "An Extremely Long YouTube Recording Title That Must Truncate Cleanly Inside The 360px Pane",
        "yt-long-title",
        "2026-11-15T20:00:00Z",
        3720,
      ),
    ];

    render(
      <SteamGameRecordingsPanel
        appId={105600}
        recordings={recordings}
        loadState={{ status: "ready" }}
        fillHeight={true}
        onRetryLoad={vi.fn()}
        onAddNoteForRecording={vi.fn()}
      />,
    );

    const list = screen.getByTestId("recordings-list-105600");
    expect(list).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
    expect(list).not.toHaveClass("max-h-44");

    const addButton = screen.getByTestId("recording-add-note-youtube-yt-long-title");
    expect(addButton).toHaveClass("shrink-0", "whitespace-nowrap");
  });
});

describe("SteamPlayLogDetailPanel recordings integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedListNotes.mockResolvedValue([]);
  });

  it("sorts mixed YouTube and local recordings newest first and links a recording to a new note", async () => {
    const olderLocal = makeRecording(
      "local",
      "Early Cave Run",
      "C:\\Videos\\cave.mp4",
      "2026-09-01T10:00:00Z",
      300,
    );
    const newerYoutube = makeRecording(
      "youtube",
      "Empress of Light Daytime",
      "yt-eol-day",
      "2026-11-20T18:00:00Z",
      1800,
    );

    // Return unsorted to verify newest-first sorting in the hook.
    mockedGetRecordings.mockResolvedValue([olderLocal, newerYoutube]);
    mockedAddNote.mockResolvedValue(
      makeNote(501, 105600, 1763662000, "Beat her without getting hit!", "yt-eol-day"),
    );

    render(
      <SteamPlayLogDetailPanel
        game={sampleGame}
        onUpsert={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    const list = await screen.findByTestId("recordings-list-105600");
    const items = list.querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Empress of Light Daytime");
    expect(items[1]).toHaveTextContent("Early Cave Run");

    fireEvent.click(screen.getByTestId("recording-add-note-youtube-yt-eol-day"));

    expect(screen.getByTestId("playnote-linked-recording-105600")).toHaveTextContent(
      "Empress of Light Daytime",
    );

    fireEvent.change(screen.getByTestId("playnote-add-input-105600"), {
      target: { value: "Beat her without getting hit!" },
    });
    fireEvent.click(screen.getByTestId("playnote-add-btn-105600"));

    await waitFor(() => {
      expect(mockedAddNote).toHaveBeenCalledWith(
        105600,
        "Beat her without getting hit!",
        "yt-eol-day",
      );
    });

    const videoBadge = await screen.findByTestId("playnote-video-ref-501");
    expect(videoBadge).toHaveTextContent("Empress of Light Daytime");
    expect(
      screen.queryByTestId("playnote-linked-recording-105600"),
    ).not.toBeInTheDocument();
  });

  it("allows unlinking a selected recording before submitting a note", async () => {
    const rec = makeRecording(
      "local",
      "Arena Build",
      "C:\\Videos\\arena.mp4",
      "2026-10-10T12:00:00Z",
      600,
    );
    mockedGetRecordings.mockResolvedValue([rec]);
    mockedAddNote.mockResolvedValue(
      makeNote(502, 105600, 1763662000, "Plain note without video", ""),
    );

    render(
      <SteamPlayLogDetailPanel
        game={sampleGame}
        onUpsert={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    await screen.findByTestId("recordings-list-105600");
    fireEvent.click(
      screen.getByTestId("recording-add-note-local-C:\\Videos\\arena.mp4"),
    );
    expect(screen.getByTestId("playnote-linked-recording-105600")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("playnote-clear-recording-105600"));
    expect(
      screen.queryByTestId("playnote-linked-recording-105600"),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("playnote-add-input-105600"), {
      target: { value: "Plain note without video" },
    });
    fireEvent.click(screen.getByTestId("playnote-add-btn-105600"));

    await waitFor(() => {
      expect(mockedAddNote).toHaveBeenCalledWith(
        105600,
        "Plain note without video",
        "",
      );
    });
  });

  it("keeps local and YouTube notes associated with the right recording and does not save on blur", async () => {
    const localRec = makeRecording(
      "local",
      "Very Long Local Recording Filename For Boss Attempts Practice",
      "C:\\Videos\\local-run.mp4",
      "2026-10-10T12:00:00Z",
      600,
    );
    const ytRec = makeRecording(
      "youtube",
      "Published YouTube Highlight",
      "yt-highlight-1",
      "2026-10-12T12:00:00Z",
      420,
    );
    mockedGetRecordings.mockResolvedValue([localRec, ytRec]);
    mockedAddNote
      .mockResolvedValueOnce(
        makeNote(601, 105600, 1763662001, "Local clip note", "C:\\Videos\\local-run.mp4"),
      )
      .mockResolvedValueOnce(
        makeNote(602, 105600, 1763662002, "YouTube clip note", "yt-highlight-1"),
      );
    const onUpsert = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamPlayLogDetailPanel
        game={sampleGame}
        onUpsert={onUpsert}
        onRemove={vi.fn()}
      />,
    );

    await screen.findByTestId("recordings-list-105600");
    fireEvent.click(
      screen.getByTestId("recording-add-note-local-C:\\Videos\\local-run.mp4"),
    );
    const input = screen.getByTestId("playnote-add-input-105600");
    fireEvent.change(input, { target: { value: "Local clip note" } });
    fireEvent.blur(input);
    expect(mockedAddNote).not.toHaveBeenCalled();
    expect(onUpsert).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("playnote-add-btn-105600"));
    await waitFor(() => {
      expect(mockedAddNote).toHaveBeenCalledWith(
        105600,
        "Local clip note",
        "C:\\Videos\\local-run.mp4",
      );
    });
    expect(await screen.findByTestId("playnote-video-ref-601")).toHaveTextContent(
      "Very Long Local Recording Filename For Boss Attempts Practice",
    );

    fireEvent.click(screen.getByTestId("recording-add-note-youtube-yt-highlight-1"));
    fireEvent.change(input, { target: { value: "YouTube clip note" } });
    fireEvent.click(screen.getByTestId("playnote-add-btn-105600"));
    await waitFor(() => {
      expect(mockedAddNote).toHaveBeenCalledWith(
        105600,
        "YouTube clip note",
        "yt-highlight-1",
      );
    });
    expect(await screen.findByTestId("playnote-video-ref-602")).toHaveTextContent(
      "Published YouTube Highlight",
    );
  });

  it("shows Saved feedback after status update and clears stale state when switching games", async () => {
    mockedGetRecordings.mockResolvedValue([]);
    const onUpsert = vi.fn().mockResolvedValue(undefined);
    const otherGame: LoggedSteamGame = {
      ...sampleGame,
      appid: 292030,
      name: "The Witcher 3",
      backlogStatus: "up_next",
    };

    const { rerender } = render(
      <SteamPlayLogDetailPanel
        game={sampleGame}
        onUpsert={onUpsert}
        onRemove={vi.fn()}
      />,
    );

    await screen.findByTestId("recordings-empty-105600");
    await screen.findByTestId("playnote-empty-105600");

    fireEvent.change(screen.getByTestId("backlog-status-105600"), {
      target: { value: "finished" },
    });

    expect(await screen.findByRole("status")).toHaveTextContent("Saved");

    rerender(
      <SteamPlayLogDetailPanel
        game={otherGame}
        onUpsert={onUpsert}
        onRemove={vi.fn()}
      />,
    );

    await screen.findByTestId("recordings-empty-292030");
    await screen.findByTestId("playnote-empty-292030");
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });
});
