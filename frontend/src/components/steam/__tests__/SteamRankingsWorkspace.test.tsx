import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import * as AppBackend from "../../../../wailsjs/go/backend/App";
import { SteamRankingsWorkspace } from "../SteamRankingsWorkspace";
import { backend } from "../../../../wailsjs/go/models";

vi.mock("../../../hooks/useSteamGameData", () => ({
  useSteamGameData: () => ({
    artwork: null,
    details: null,
    loading: false,
  }),
}));

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetSteamTierCatalog: vi.fn(),
  GetSteamJournalYears: vi.fn(),
  GetSteamYearGames: vi.fn(),
  GetSteamYearPlayedGames: vi.fn().mockResolvedValue([]),
  GetSteamTierPositions: vi.fn(),
  UpsertSteamYearGame: vi.fn().mockResolvedValue(undefined),
  RemoveSteamYearGame: vi.fn().mockResolvedValue(undefined),
  UpsertSteamYearRating: vi.fn().mockResolvedValue(undefined),
  RemoveSteamYearRating: vi.fn().mockResolvedValue(undefined),
  UpsertSteamGameRating: vi.fn().mockResolvedValue(undefined),
  RemoveSteamGameRating: vi.fn().mockResolvedValue(undefined),
  MoveSteamTierGame: vi.fn().mockResolvedValue(undefined),
  SearchSteamGames: vi.fn().mockResolvedValue([]),
  AddSteamTierGame: vi.fn().mockResolvedValue(undefined),
}));

function makeCatalogItem(
  appid: number,
  name: string,
  opts: {
    personalPlaytimeKnown?: boolean;
    playtimeHours?: number;
    personalTier?: string;
    personalScore?: number;
    personalNotes?: string;
    owners?: Array<{ steamId: string; alias: string; isSelf: boolean; stale?: boolean }>;
  } = {},
): backend.SteamTierCatalogItem {
  const owners = (opts.owners ?? [
    { steamId: "self", alias: "Me", isSelf: true, stale: false },
  ]).map((o) =>
    backend.SteamFamilyOwner.createFrom({
      steamId: o.steamId,
      alias: o.alias,
      isSelf: o.isSelf,
      stale: Boolean(o.stale),
    }),
  );

  return backend.SteamTierCatalogItem.createFrom({
    game: {
      appid,
      name,
      playtimeHours: opts.playtimeHours ?? 0,
      playtimeForever: (opts.playtimeHours ?? 0) * 60,
      playtime2Weeks: 0,
      headerUrl: "",
      posterUrl: "",
      achievementsPct: 0,
      developers: "Studio",
      publishers: "Pub",
      genres: "Action",
      isUtility: false,
      ytVideosCount: 0,
      ytRecordedHours: 0,
      personalTier: opts.personalTier ?? "",
      personalScore: opts.personalScore ?? 0,
      personalNotes: opts.personalNotes ?? "",
    },
    owners,
    personalPlaytimeKnown: opts.personalPlaytimeKnown ?? true,
    manuallyAdded: false,
    archived: false,
    ownedByMe: owners.some((o) => o.isSelf),
    detectedCopyCount: owners.length,
    ownershipCoverage: "complete",
  });
}

describe("SteamRankingsWorkspace", () => {
  const ownAndTwoMembers = [
    { steamId: "self", alias: "Me", isSelf: true },
    { steamId: "fam1", alias: "Alice", isSelf: false },
    { steamId: "fam2", alias: "Bob", isSelf: false },
  ];

  const baseCatalog = [
    makeCatalogItem(100, "Elden Ring", {
      playtimeHours: 80,
      personalTier: "S",
      personalScore: 10,
      personalNotes: "Global masterpiece",
      owners: ownAndTwoMembers,
    }),
    makeCatalogItem(200, "Family Zero Hour", {
      personalPlaytimeKnown: false,
      playtimeHours: 0,
      owners: [ownAndTwoMembers[1]],
    }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(AppBackend.GetSteamTierCatalog).mockResolvedValue(baseCatalog);
    vi.mocked(AppBackend.GetSteamJournalYears).mockResolvedValue([2026, 2025]);
    vi.mocked(AppBackend.GetSteamTierPositions).mockResolvedValue([]);
    vi.mocked(AppBackend.GetSteamYearPlayedGames).mockResolvedValue([]);
    vi.mocked(AppBackend.GetSteamYearGames).mockImplementation(async (year: number) => {
      if (year === 2026) {
        return [
          backend.SteamYearGame.createFrom({
            year: 2026,
            appid: 100,
            status: "completed",
            notes: "2026 replay note",
            tier: "B",
            score: 7,
            rankOrder: 1,
          }),
          backend.SteamYearGame.createFrom({
            year: 2026,
            appid: 200,
            status: "playing",
            notes: "Trying from family",
            tier: "",
            score: 0,
            rankOrder: 0,
          }),
        ];
      }
      if (year === 2025) {
        return [
          backend.SteamYearGame.createFrom({
            year: 2025,
            appid: 100,
            status: "played",
            notes: "2025 first run",
            tier: "A",
            score: 9,
            rankOrder: 1,
          }),
        ];
      }
      return [];
    });
  });

  it("opens on current year, separates 2026, 2025, and Global scopes, and omits removed UI controls", async () => {
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    // Opens directly on current year (2026): overrides global S with 2026 B
    await waitFor(() => {
      expect(screen.getByTestId("tier-list-board")).toBeInTheDocument();
      expect(within(screen.getByTestId("tier-row-B")).getByTestId("board-tile-100")).toBeInTheDocument();
    });
    expect(screen.getByTestId("rankings-year-2026")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("rankings-year-0")).toHaveAttribute("aria-pressed", "false");

    // Removed toolbar controls and card clutter are absent
    expect(screen.queryByTestId("rankings-view-board")).not.toBeInTheDocument();
    expect(screen.queryByTestId("rankings-view-collage")).not.toBeInTheDocument();
    expect(screen.queryByTestId("rankings-view-list")).not.toBeInTheDocument();
    expect(screen.queryByTestId("rankings-family-toggle-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("rankings-youtube-suggestions-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("rankings-timezone-help")).not.toBeInTheDocument();
    expect(screen.queryByText("7/10")).not.toBeInTheDocument();

    // Unranked game 200 appears in unranked tray
    expect(within(screen.getByTestId("unranked-grid")).getByTestId("board-tile-200")).toBeInTheDocument();

    // Switch to 2025: game 100 moves to tier A
    fireEvent.click(screen.getByTestId("rankings-year-2025"));
    await waitFor(() => {
      expect(within(screen.getByTestId("tier-row-A")).getByTestId("board-tile-100")).toBeInTheDocument();
    });

    // Switch to Global: game 100 appears in tier S
    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(within(screen.getByTestId("tier-row-S")).getByTestId("board-tile-100")).toBeInTheDocument();
    });
  });

  it("renders toolbar with only year selector, sort toggle, and Add game button", async () => {
    vi.mocked(AppBackend.GetSteamJournalYears).mockResolvedValue([2026, 2025, 2024, 2021, 2019]);
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("rankings-year-2019")).toBeInTheDocument();
    });

    const scopeGroup = screen.getByRole("group", { name: "Rankings Scope" });
    const labels = Array.from(scopeGroup.querySelectorAll("button")).map((btn) =>
      btn.textContent?.trim(),
    );
    expect(labels).toEqual(["2026", "2025", "2024", "2021", "2019", "Global"]);

    const sortGroup = screen.getByRole("group", { name: "Sort unranked games" });
    const sortButtons = Array.from(sortGroup.querySelectorAll("button")).map((btn) =>
      btn.textContent?.trim(),
    );
    expect(sortButtons).toEqual(["Most played", "Recently played"]);
    expect(screen.getByTestId("unranked-sort-most_played")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByTestId("unranked-sort-recently_played"));
    expect(screen.getByTestId("unranked-sort-recently_played")).toHaveAttribute("aria-pressed", "true");

    expect(screen.getByTestId("rankings-add-game-btn")).toHaveTextContent("Add game");
  });

  it("adds a game to the active year via SteamTierGamePicker and closes cleanly in Global", async () => {
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("rankings-add-game-btn")).toBeInTheDocument();
    });

    // Annual scope: selecting from picker calls UpsertSteamYearGame
    fireEvent.click(screen.getByTestId("rankings-add-game-btn"));
    expect(screen.getByTestId("rankings-picker-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("picker-item-200"));

    await waitFor(() => {
      expect(AppBackend.UpsertSteamYearGame).toHaveBeenCalledWith(2026, 200, "played", "");
    });
    expect(screen.queryByTestId("rankings-picker-modal")).not.toBeInTheDocument();

    // Global scope: selecting from picker closes modal without creating annual membership
    vi.mocked(AppBackend.UpsertSteamYearGame).mockClear();
    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(screen.getByTestId("rankings-year-0")).toHaveAttribute("aria-pressed", "true");
    });

    fireEvent.click(screen.getByTestId("rankings-add-game-btn"));
    fireEvent.click(screen.getByTestId("picker-item-200"));
    await waitFor(() => {
      expect(screen.queryByTestId("rankings-picker-modal")).not.toBeInTheDocument();
    });
    expect(AppBackend.UpsertSteamYearGame).not.toHaveBeenCalled();
  });

  it("opens GameNotesDrawer when clicking a tile and saves notes", async () => {
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("board-tile-100")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("board-tile-100"));
    expect(screen.getByTestId("game-notes-drawer")).toBeInTheDocument();

    const textarea = screen.getByTestId("game-notes-textarea");
    fireEvent.change(textarea, { target: { value: "Updated 2026 note" } });
    fireEvent.click(screen.getByTestId("game-notes-save"));

    await waitFor(() => {
      expect(AppBackend.UpsertSteamYearGame).toHaveBeenCalledWith(
        2026,
        100,
        "completed",
        "Updated 2026 note",
      );
    });
  });

  it("retains annual entries even after family source removal from catalog", async () => {
    vi.mocked(AppBackend.GetSteamTierCatalog).mockResolvedValue([baseCatalog[0]]);
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    fireEvent.click(screen.getByTestId("rankings-year-2026"));
    await waitFor(() => {
      expect(within(screen.getByTestId("unranked-grid")).getByTestId("board-tile-200")).toBeInTheDocument();
    });
  });

  it("includes unconfirmed played games from GetSteamYearPlayedGames in annual scope", async () => {
    vi.mocked(AppBackend.GetSteamYearPlayedGames).mockImplementation(async (year: number) => {
      if (year === 2026) {
        return [
          backend.SteamYearPlayedGame.createFrom({
            appid: 300,
            name: "Balatro",
            playedSeconds: 7200,
            lastPlayedAt: "2026-08-15T12:00:00Z",
            tier: "",
            notes: "",
            source: "steam",
          }),
        ];
      }
      return [];
    });

    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    fireEvent.click(screen.getByTestId("rankings-year-2026"));

    await waitFor(() => {
      expect(within(screen.getByTestId("unranked-grid")).getByTestId("board-tile-300")).toBeInTheDocument();
    });
  });
});
