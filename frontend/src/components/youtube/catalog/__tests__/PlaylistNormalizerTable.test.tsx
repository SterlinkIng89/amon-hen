import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  usePlaylistNormalizer,
  type BatchSyncProgress,
  type NormalizerRow,
  type UsePlaylistNormalizerReturn,
} from "../../../../hooks/usePlaylistNormalizer";
import type { GameProfile, YTVideo } from "../../../../types";
import { PlaylistNormalizerTable } from "../PlaylistNormalizerTable";

vi.mock("../../../../hooks/usePlaylistNormalizer", () => ({
  usePlaylistNormalizer: vi.fn(),
}));

vi.mock("../../../../hooks/useRecentFieldValues", () => ({
  useRecentFieldValues: () => ({
    getRecentValues: () => [],
    addRecentValue: vi.fn(),
    removeRecentValue: vi.fn(),
  }),
}));

const gameProfiles: Record<string, GameProfile> = {
  "Helldivers 2": {
    type: "multiplayer",
    titleTemplate: "{squad} - {event} - {gamemode} - {date}",
    modes: ["Automaton", "Terminid"],
  },
  "Elden Ring": {
    type: "singleplayer",
    titleTemplate: "{game} - {date} - {episode}",
  },
};

function makeVideo(id: string, title: string): YTVideo {
  return {
    id,
    title,
    description: "",
    publishedAt: "2025-05-10T12:00:00Z",
    thumbnailUrl: `https://example.com/${id}.jpg`,
    viewCount: 0,
    likeCount: 0,
    duration: "10:00",
    privacy: "public",
  };
}

const sampleRows: NormalizerRow[] = [
  {
    video: makeVideo("v1", "Raw clip 1"),
    fields: {
      event: "Malevelon Creek",
      gameMode: "Automaton",
      date: "10/05/25",
      dateSource: "manual",
      episode: "",
      customVars: { squad: "Alpha" },
    },
    proposedTitle: "Alpha - Malevelon Creek - Automaton - 10/05/25",
    missingFields: [],
    status: "ready",
    isDirty: true,
    isSyncing: false,
  },
  {
    video: makeVideo("v2", "Unparsed clip"),
    fields: {
      event: "",
      gameMode: "",
      date: "11/05/25",
      dateSource: "published",
      episode: "",
      customVars: {},
    },
    proposedTitle: "11/05/25",
    missingFields: ["squad", "event", "gamemode"],
    status: "needs_review",
    isDirty: false,
    isSyncing: false,
  },
  {
    video: makeVideo("v3", "Bravo - Super Earth - Terminid - 12/05/25"),
    fields: {
      event: "Super Earth",
      gameMode: "Terminid",
      date: "12/05/25",
      dateSource: "title",
      episode: "",
      customVars: { squad: "Bravo" },
    },
    proposedTitle: "Bravo - Super Earth - Terminid - 12/05/25",
    missingFields: [],
    status: "already_normalized",
    isDirty: false,
    isSyncing: false,
  },
  {
    video: makeVideo("v4", "Charlie - Creek Defense - Automaton - 13/05/25"),
    fields: {
      event: "Creek Defense",
      gameMode: "Automaton",
      date: "13/05/25",
      dateSource: "manual",
      episode: "",
      customVars: { squad: "Charlie" },
    },
    proposedTitle: "Charlie - Creek Defense - Automaton - 13/05/25",
    missingFields: [],
    status: "synced",
    isDirty: false,
    isSyncing: false,
  },
];

const idleProgress: BatchSyncProgress = {
  running: false,
  current: 0,
  total: 0,
  successCount: 0,
  failCount: 0,
};

function makeHookReturn(
  overrides: Partial<UsePlaylistNormalizerReturn> = {},
): UsePlaylistNormalizerReturn {
  return {
    rows: sampleRows,
    isLoading: false,
    error: "",
    selectedGameTag: "Helldivers 2",
    setSelectedGameTag: vi.fn(),
    updateRowField: vi.fn(),
    saveDraft: vi.fn().mockResolvedValue(undefined),
    saveAllDirtyDrafts: vi.fn().mockResolvedValue(1),
    syncSingleVideo: vi.fn().mockResolvedValue(true),
    syncBatch: vi.fn().mockResolvedValue(undefined),
    cancelBatchSync: vi.fn(),
    batchProgress: idleProgress,
    estimateQuotaCost: (count: number) => Math.max(0, count) * 50,
    reload: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("PlaylistNormalizerTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePlaylistNormalizer).mockReturnValue(makeHookReturn());
  });

  it("renders loading skeleton when isLoading is true", () => {
    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ isLoading: true, rows: [] }),
    );

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Loading playlist normalizer")).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("renders error banner and retries on click", () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ error: "Network failure", rows: [], reload }),
    );

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Network failure");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("renders rows with inline editable fields and live proposed title preview", () => {
    const updateRowField = vi.fn();
    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ updateRowField }),
    );

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    expect(screen.getByText("Raw clip 1")).toBeInTheDocument();
    expect(
      screen.getByText("Alpha - Malevelon Creek - Automaton - 10/05/25"),
    ).toBeInTheDocument();

    const squadInputs = screen.getAllByPlaceholderText("squad");
    fireEvent.change(squadInputs[0], { target: { value: "Delta" } });
    expect(updateRowField).toHaveBeenCalledWith("v1", {
      customVar: { key: "squad", value: "Delta" },
    });

    const eventInputs = screen.getAllByPlaceholderText("Event");
    fireEvent.change(eventInputs[0], { target: { value: "New Operation" } });
    expect(updateRowField).toHaveBeenCalledWith("v1", {
      event: "New Operation",
    });
  });

  it("filters rows via status pills and displays accurate counts", () => {
    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    expect(screen.getAllByTestId(/normalizer-row-/)).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: /Needs review/i }));
    expect(screen.getAllByTestId(/normalizer-row-/)).toHaveLength(1);
    expect(screen.getByText("Unparsed clip")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Ready/i }));
    expect(screen.getAllByTestId(/normalizer-row-/)).toHaveLength(1);
    expect(screen.getByText("Raw clip 1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Already normalized/i }));
    expect(screen.getAllByTestId(/normalizer-row-/)).toHaveLength(1);
    expect(
      screen.getAllByText("Bravo - Super Earth - Terminid - 12/05/25").length,
    ).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /^Synced/i }));
    expect(screen.getAllByTestId(/normalizer-row-/)).toHaveLength(1);
    expect(
      screen.getAllByText("Charlie - Creek Defense - Automaton - 13/05/25")
        .length,
    ).toBeGreaterThan(0);
  });

  it("displays quota indicator as count * 50 units for syncable videos", () => {
    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    expect(screen.getByTestId("quota-indicator")).toHaveTextContent(
      "1 video · 50 quota units",
    );
  });

  it("calls onWatchVideo with video and selectedGameTag when Watch is clicked", () => {
    const onWatchVideo = vi.fn();

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={onWatchVideo}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Watch Raw clip 1" }));
    expect(onWatchVideo).toHaveBeenCalledWith(sampleRows[0].video, "Helldivers 2");
  });

  it("invokes saveAllDirtyDrafts, saveDraft, and syncSingleVideo with proper disabled states", async () => {
    const saveAllDirtyDrafts = vi.fn().mockResolvedValue(1);
    const saveDraft = vi.fn().mockResolvedValue(undefined);
    const syncSingleVideo = vi.fn().mockResolvedValue(true);

    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ saveAllDirtyDrafts, saveDraft, syncSingleVideo }),
    );

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    const saveAllBtn = screen.getByRole("button", { name: /Save All Drafts/i });
    expect(saveAllBtn).toHaveTextContent("1");
    await act(async () => {
      fireEvent.click(saveAllBtn);
    });
    await waitFor(() => {
      expect(saveAllDirtyDrafts).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Save draft for Raw clip 1" }));
    expect(saveDraft).toHaveBeenCalledWith("v1");

    expect(
      screen.getByRole("button", { name: "Save draft for Unparsed clip" }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Sync Raw clip 1" }));
    expect(syncSingleVideo).toHaveBeenCalledWith("v1");

    expect(
      screen.getByRole("button", {
        name: "Sync Bravo - Super Earth - Terminid - 12/05/25",
      }),
    ).toBeDisabled();
  });

  it("invokes syncBatch for visible ready rows and supports Cancel while running", () => {
    const syncBatch = vi.fn().mockResolvedValue(undefined);
    const cancelBatchSync = vi.fn();

    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ syncBatch, cancelBatchSync }),
    );

    const { rerender } = render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Sync Ready/i }));
    expect(syncBatch).toHaveBeenCalledWith(["v1"]);

    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({
        syncBatch,
        cancelBatchSync,
        batchProgress: {
          running: true,
          current: 1,
          total: 2,
          successCount: 1,
          failCount: 0,
        },
      }),
    );

    rerender(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    expect(screen.getByText(/Syncing titles \(1\/2\)/i)).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancelBatchSync).toHaveBeenCalledTimes(1);
  });

  it("displays inline syncError on a row when present", () => {
    const rowsWithError: NormalizerRow[] = [
      { ...sampleRows[0], syncError: "Quota exceeded" },
    ];
    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ rows: rowsWithError }),
    );

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Quota exceeded");
  });

  it("changes selected profile via profile selector", () => {
    const setSelectedGameTag = vi.fn();
    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ setSelectedGameTag }),
    );

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Profile"), {
      target: { value: "Elden Ring" },
    });
    expect(setSelectedGameTag).toHaveBeenCalledWith("Elden Ring");
  });

  it("uses DD/MM/YY placeholder and normalizes manual date on blur", () => {
    const updateRowField = vi.fn();
    const unpaddedRows: NormalizerRow[] = [
      {
        ...sampleRows[0],
        fields: {
          ...sampleRows[0].fields,
          date: "7/4/24",
          dateSource: "manual",
        },
      },
    ];
    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ rows: unpaddedRows, updateRowField }),
    );

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    const dateInput = screen.getByPlaceholderText("DD/MM/YY");
    expect(dateInput).toHaveValue("7/4/24");

    fireEvent.blur(dateInput);
    expect(updateRowField).toHaveBeenCalledWith("v1", {
      date: "07/04/24",
      dateSource: "manual",
    });
  });

  it("keeps long original and proposed titles keyboard-focusable without obscuring actions", () => {
    const longOriginal = "A very long original gameplay clip title ".repeat(4).trim();
    const longProposed = "Helldivers 2 - Alpha - Very long proposed operation title ".repeat(3).trim();
    const longRow: NormalizerRow = {
      ...sampleRows[0],
      video: makeVideo("v-long", longOriginal),
      proposedTitle: longProposed,
    };
    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({ rows: [longRow] }),
    );

    render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    const originalEl = screen.getByText(longOriginal);
    const proposedEl = screen.getByText(longProposed);
    expect(originalEl).toHaveAttribute("tabindex", "0");
    expect(proposedEl).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: `Watch ${longOriginal}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Save draft for ${longOriginal}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Sync ${longOriginal}` })).toBeInTheDocument();
  });

  it("uses viewport-responsive height budget, local horizontal scroll, and sticky header for 50+ entries", () => {
    const fiftyRows: NormalizerRow[] = Array.from({ length: 55 }, (_, i) => ({
      ...sampleRows[0],
      video: makeVideo(`v-${i + 1}`, `Raw gameplay clip ${i + 1}`),
      proposedTitle: `Alpha - Operation ${i + 1} - Automaton - 10/05/25`,
      isDirty: i === 0,
    }));

    vi.mocked(usePlaylistNormalizer).mockReturnValue(
      makeHookReturn({
        rows: fiftyRows,
        batchProgress: {
          running: true,
          current: 10,
          total: 55,
          successCount: 9,
          failCount: 1,
        },
      }),
    );

    const { container } = render(
      <PlaylistNormalizerTable
        playlistId="pl-1"
        defaultGameTag="Helldivers 2"
        gameProfiles={gameProfiles}
        onWatchVideo={vi.fn()}
      />,
    );

    const scrollContainer = screen.getByTestId("normalizer-table-scroll");
    expect(scrollContainer.className).toContain("overflow-x-auto");
    expect(scrollContainer.className).toContain("overflow-y-auto");
    expect(scrollContainer.className).toContain("max-h-[clamp(320px,calc(100dvh-21rem),1200px)]");
    expect(scrollContainer.className).not.toContain("max-h-[540px]");

    const thead = container.querySelector("thead");
    expect(thead?.className).toContain("sticky");
    expect(thead?.className).toContain("top-0");

    // Before/after column headers stay aligned
    expect(screen.getByRole("columnheader", { name: "Original title" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Proposed title" })).toBeInTheDocument();
    expect(screen.getAllByTestId(/normalizer-row-/)).toHaveLength(55);
    expect(screen.getByText(/Syncing titles \(10\/55\)/i)).toBeInTheDocument();
  });
});
