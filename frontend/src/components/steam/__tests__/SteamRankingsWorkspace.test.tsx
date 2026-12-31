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
  CopySteamYearRanksToGlobal: vi.fn(),
  SaveSteamPortrait: vi.fn().mockResolvedValue(""),
  GetSteamGameAssets: vi.fn().mockResolvedValue(null),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
}));

vi.mock("../SteamPortraitDialog", () => ({
  SteamPortraitDialog: ({
    year,
    games,
    onClose,
  }: {
    year: number;
    games: Array<{ appid: number; name: string; personalTier?: string }>;
    onClose: () => void;
  }) => (
    <div data-testid="mock-portrait-dialog">
      <span data-testid="mock-portrait-year">{year}</span>
      <span data-testid="mock-portrait-ranked-count">
        {games.filter((g) => Boolean(g.personalTier)).length}
      </span>
      <button type="button" data-testid="mock-portrait-close" onClick={onClose}>
        Close
      </button>
    </div>
  ),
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
    vi.mocked(AppBackend.CopySteamYearRanksToGlobal).mockResolvedValue(
      backend.SteamRankCopyResult.createFrom({ copied: 1, skipped: 0 }),
    );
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
    expect(scopeGroup.className).toContain("overflow-x-auto");
    expect(scopeGroup.className).toContain("py-1");
    expect(scopeGroup.className).toContain("scroll-px-1");
    expect(screen.getByTestId("steam-rankings-workspace").className).toContain("w-full");
    expect(screen.getByTestId("steam-rankings-workspace").className).toContain("min-w-0");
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

  it("hides Copy ranks to Global in Global scope and when the year has no ranked games", async () => {
    vi.mocked(AppBackend.GetSteamJournalYears).mockResolvedValue([2026, 2024]);
    vi.mocked(AppBackend.GetSteamYearGames).mockImplementation(async (year: number) => {
      if (year === 2026) {
        return [
          backend.SteamYearGame.createFrom({
            year: 2026,
            appid: 100,
            status: "completed",
            notes: "",
            tier: "B",
            score: 7,
            rankOrder: 1,
          }),
        ];
      }
      if (year === 2024) {
        return [
          backend.SteamYearGame.createFrom({
            year: 2024,
            appid: 200,
            status: "playing",
            notes: "",
            tier: "",
            score: 0,
            rankOrder: 0,
          }),
        ];
      }
      return [];
    });

    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    // Visible in 2026 (has ranked game 100 in tier B)
    await waitFor(() => {
      expect(screen.getByTestId("rankings-copy-to-global-btn")).toBeInTheDocument();
    });

    // Hidden in 2024 (only unranked game 200)
    fireEvent.click(screen.getByTestId("rankings-year-2024"));
    await waitFor(() => {
      expect(within(screen.getByTestId("unranked-grid")).getByTestId("board-tile-200")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("rankings-copy-to-global-btn")).not.toBeInTheDocument();

    // Hidden in Global scope
    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(screen.getByTestId("rankings-year-0")).toHaveAttribute("aria-pressed", "true");
    });
    expect(screen.queryByTestId("rankings-copy-to-global-btn")).not.toBeInTheDocument();
  });

  it("copies year ranks to Global with keep/replace flags, shows counts, and reflects in Global", async () => {
    let copiedToGlobal = false;
    vi.mocked(AppBackend.GetSteamTierCatalog).mockImplementation(async () => {
      if (!copiedToGlobal) {
        return baseCatalog;
      }
      return [
        makeCatalogItem(100, "Elden Ring", {
          playtimeHours: 80,
          personalTier: "B",
          personalScore: 7,
          personalNotes: "2026 replay note",
          owners: ownAndTwoMembers,
        }),
        baseCatalog[1],
      ];
    });
    vi.mocked(AppBackend.CopySteamYearRanksToGlobal).mockImplementation(
      async (_year: number, overwrite: boolean) => {
        if (overwrite) {
          copiedToGlobal = true;
          return backend.SteamRankCopyResult.createFrom({ copied: 1, skipped: 0 });
        }
        return backend.SteamRankCopyResult.createFrom({ copied: 0, skipped: 1 });
      },
    );

    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("rankings-copy-to-global-btn")).toBeInTheDocument();
    });

    // Keep existing Global ranks -> overwrite=false
    fireEvent.click(screen.getByTestId("rankings-copy-to-global-btn"));
    expect(screen.getByTestId("rankings-copy-confirm")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("rankings-copy-keep-btn"));

    await waitFor(() => {
      expect(AppBackend.CopySteamYearRanksToGlobal).toHaveBeenCalledWith(2026, false);
    });
    expect(screen.getByTestId("rankings-copy-success")).toHaveTextContent(
      "Copied 0 ranks to Global (1 skipped).",
    );
    expect(screen.getByTestId("rankings-year-2026")).toHaveAttribute("aria-pressed", "true");
    expect(onGlobalRatingChanged).toHaveBeenCalledTimes(1);

    // Replace Global ranks -> overwrite=true
    fireEvent.click(screen.getByTestId("rankings-copy-to-global-btn"));
    fireEvent.click(screen.getByTestId("rankings-copy-replace-btn"));

    await waitFor(() => {
      expect(AppBackend.CopySteamYearRanksToGlobal).toHaveBeenCalledWith(2026, true);
    });
    expect(screen.getByTestId("rankings-copy-success")).toHaveTextContent(
      "Copied 1 rank to Global (0 skipped).",
    );
    expect(screen.getByTestId("rankings-year-2026")).toHaveAttribute("aria-pressed", "true");
    expect(onGlobalRatingChanged).toHaveBeenCalledTimes(2);

    // Switching to Global afterwards shows the copied rank (tier B)
    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(within(screen.getByTestId("tier-row-B")).getByTestId("board-tile-100")).toBeInTheDocument();
    });
  });

  it("shows error notice and stays on current year when CopySteamYearRanksToGlobal fails", async () => {
    vi.mocked(AppBackend.CopySteamYearRanksToGlobal).mockRejectedValueOnce(
      new Error("database locked"),
    );

    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("rankings-copy-to-global-btn")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("rankings-copy-to-global-btn"));
    fireEvent.click(screen.getByTestId("rankings-copy-replace-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("rankings-copy-error")).toHaveTextContent(
        "Failed to copy ranks to Global: database locked",
      );
    });
    expect(screen.getByTestId("rankings-year-2026")).toHaveAttribute("aria-pressed", "true");
    expect(onGlobalRatingChanged).not.toHaveBeenCalled();
  });

  it("shows scope header label, ranked counts, and scope hours respecting personalPlaytimeKnown", async () => {
    vi.mocked(AppBackend.GetSteamTierCatalog).mockResolvedValue([
      makeCatalogItem(100, "Elden Ring", {
        playtimeHours: 80,
        personalTier: "S",
        personalScore: 10,
        owners: ownAndTwoMembers,
      }),
      makeCatalogItem(200, "Family Zero Hour", {
        personalPlaytimeKnown: false,
        playtimeHours: 45,
        owners: [ownAndTwoMembers[1]],
      }),
    ]);
    vi.mocked(AppBackend.GetSteamYearPlayedGames).mockImplementation(async (year: number) => {
      if (year === 2026) {
        return [
          backend.SteamYearPlayedGame.createFrom({
            appid: 100,
            name: "Elden Ring",
            playedSeconds: 9000,
            lastPlayedAt: "2026-08-15T12:00:00Z",
            tier: "",
            notes: "",
            source: "steam",
          }),
          backend.SteamYearPlayedGame.createFrom({
            appid: 200,
            name: "Family Zero Hour",
            playedSeconds: 3600,
            lastPlayedAt: "2026-08-16T12:00:00Z",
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

    // 2026 annual scope: 1 ranked (appid 100) / 2 total, 2.5h from appid 100 (appid 200 excluded by personalPlaytimeKnown: false)
    await waitFor(() => {
      expect(screen.getByTestId("rankings-scope-title")).toHaveTextContent("2026 ranking");
      expect(screen.getByTestId("rankings-scope-counts")).toHaveTextContent("1 / 2 ranked");
      expect(screen.getByTestId("rankings-scope-hours")).toHaveTextContent("2.5h");
    });

    // Secondary row contains Sort and Copy ranks to Global
    const secondaryRow = screen.getByTestId("rankings-secondary-toolbar");
    expect(within(secondaryRow).getByRole("group", { name: "Sort unranked games" })).toBeInTheDocument();
    expect(within(secondaryRow).getByTestId("rankings-copy-to-global-btn")).toBeInTheDocument();

    // Global scope: All-time ranking, 1 / 2 ranked, 80h (appid 200's 45h excluded by personalPlaytimeKnown: false)
    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(screen.getByTestId("rankings-scope-title")).toHaveTextContent("All-time ranking");
      expect(screen.getByTestId("rankings-scope-counts")).toHaveTextContent("1 / 2 ranked");
      expect(screen.getByTestId("rankings-scope-hours")).toHaveTextContent("80h");
    });
  });

  it("opens and closes Portrait preview without mutating journal and disables when empty", async () => {
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("rankings-portrait")).toBeInTheDocument();
    });

    const portraitBtn = screen.getByTestId("rankings-portrait");
    const addBtn = screen.getByTestId("rankings-add-game-btn");
    expect(portraitBtn).toHaveAttribute("aria-haspopup", "dialog");
    expect(portraitBtn).toBeEnabled();
    expect(
      Boolean(portraitBtn.compareDocumentPosition(addBtn) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    fireEvent.click(portraitBtn);
    expect(screen.getByTestId("mock-portrait-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("mock-portrait-year")).toHaveTextContent("2026");
    expect(screen.getByTestId("mock-portrait-ranked-count")).toHaveTextContent("1");

    // Closing dialog returns to board without journal writes
    fireEvent.click(screen.getByTestId("mock-portrait-close"));
    expect(screen.queryByTestId("mock-portrait-dialog")).not.toBeInTheDocument();
    expect(AppBackend.UpsertSteamYearRating).not.toHaveBeenCalled();
    expect(AppBackend.UpsertSteamGameRating).not.toHaveBeenCalled();
    expect(AppBackend.MoveSteamTierGame).not.toHaveBeenCalled();

    // Switching scope closes open dialog
    fireEvent.click(portraitBtn);
    expect(screen.getByTestId("mock-portrait-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(screen.queryByTestId("mock-portrait-dialog")).not.toBeInTheDocument();
      expect(screen.getByTestId("rankings-scope-title")).toHaveTextContent("All-time ranking");
    });

    // Empty annual scope disables Portrait preview with accessible description
    vi.mocked(AppBackend.GetSteamYearGames).mockResolvedValueOnce([]);
    fireEvent.click(screen.getByTestId("rankings-year-2025"));
    await waitFor(() => {
      expect(screen.getByTestId("rankings-scope-counts")).toHaveTextContent("0 /");
      expect(screen.getByTestId("rankings-portrait")).toBeDisabled();
    });
    expect(screen.getByTestId("rankings-portrait")).toHaveAttribute(
      "aria-describedby",
      "rankings-portrait-empty-hint",
    );
  });
});
