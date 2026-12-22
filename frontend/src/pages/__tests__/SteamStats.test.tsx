import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import SteamStats from "../SteamStats";
import * as AppBackend from "../../../wailsjs/go/backend/App";
import { backend } from "../../../wailsjs/go/models";
import { useLayoutMode } from "../../hooks/useLayoutMode";

vi.mock("../../hooks/useLayoutMode", () => ({
  useLayoutMode: vi.fn(() => "standard"),
}));

// Mock Wails backend App calls
vi.mock("../../../wailsjs/go/backend/App", () => ({
  GetSteamAPIKey: vi.fn().mockResolvedValue("mock-steam-api-key"),
  GetSteamID: vi.fn().mockResolvedValue("76561198000000000"),
  IsSteamSyncing: vi.fn().mockResolvedValue(false),
  GetSteamLibraryPulse: vi.fn().mockResolvedValue({
    totalGames: 120,
    totalHours: 1450,
    unplayedGames: 30,
    triedGames: 20,
    playedGames: 50,
    obsessionGames: 20,
    top10SharePct: 45.2,
    totalAchievements: 1000,
    unlockedAchievements: 650,
    perfectGamesCount: 4,
    almostThereCount: 8,
    recordedGamesCount: 15,
  }),
  GetEnrichedSteamGames: vi.fn().mockResolvedValue([
    {
      appid: 10,
      name: "Counter-Strike",
      playtimeHours: 250,
      playtimeForever: 15000,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.steam.com/10.jpg",
      posterUrl: "https://cdn.steam.com/10_poster.jpg",
      achievementsPct: 100,
      developers: "Valve",
      publishers: "Valve",
      genres: "Action, Multiplayer",
      isUtility: false,
      ytVideosCount: 2,
      ytRecordedHours: 5.5,
      backlogStatus: "playing",
      backlogRank: 1,
      personalTier: "S",
      personalScore: 10,
    },
    {
      appid: 20,
      name: "Team Fortress Classic",
      playtimeHours: 40,
      playtimeForever: 2400,
      playtime2Weeks: 120,
      headerUrl: "https://cdn.steam.com/20.jpg",
      posterUrl: "https://cdn.steam.com/20_poster.jpg",
      achievementsPct: 80,
      developers: "Valve",
      publishers: "Valve",
      genres: "Action, Shooter",
      isUtility: false,
      ytVideosCount: 0,
      ytRecordedHours: 0,
    },
    {
      appid: 431960,
      name: "Wallpaper Engine",
      playtimeHours: 500,
      playtimeForever: 30000,
      playtime2Weeks: 600,
      headerUrl: "https://cdn.steam.com/431960.jpg",
      posterUrl: "",
      achievementsPct: 10,
      developers: "Wallpaper Engine Team",
      publishers: "Wallpaper Engine Team",
      genres: "Utilities, Animation",
      isUtility: true,
      ytVideosCount: 0,
      ytRecordedHours: 0,
    },
  ]),
  GetSteamDeveloperStats: vi.fn().mockResolvedValue([
    { name: "Valve", totalHours: 290, gamesCount: 2 },
    { name: "Wallpaper Engine Team", totalHours: 500, gamesCount: 1 },
  ]),
  GetSteamPublisherStats: vi.fn().mockResolvedValue([
    { name: "Valve", totalHours: 290, gamesCount: 2 },
    { name: "Wallpaper Engine Team", totalHours: 500, gamesCount: 1 },
  ]),
  GetSteamTagStats: vi.fn().mockResolvedValue([
    { tag: "Action", category: "genre", totalHours: 290, gamesCount: 2, avgHours: 145 },
    { tag: "Shooter", category: "genre", totalHours: 40, gamesCount: 1, avgHours: 40 },
  ]),
  GetSteamOverallStats: vi.fn().mockResolvedValue({
    totalGames: 120,
    totalHours: 1450,
    totalAchievements: 1000,
    unlockedAchievements: 650,
  }),
  UpsertSteamBacklogItem: vi.fn().mockResolvedValue(undefined),
  GetSteamRecentlyPlayedSignals: vi.fn().mockResolvedValue([]),
  ReorderSteamBacklog: vi.fn().mockResolvedValue(undefined),
  RemoveSteamBacklogItem: vi.fn().mockResolvedValue(undefined),
  RecordSteamBacklogPlay: vi.fn().mockResolvedValue(undefined),
  UpsertSteamGameRating: vi.fn().mockResolvedValue(undefined),
  RemoveSteamGameRating: vi.fn().mockResolvedValue(undefined),
  SyncSteamData: vi.fn().mockResolvedValue(undefined),
  GetSteamTierCatalog: vi.fn().mockResolvedValue([
    {
      game: {
        appid: 10,
        name: "Counter-Strike",
        playtimeHours: 250,
        playtimeForever: 15000,
        playtime2Weeks: 0,
        headerUrl: "https://cdn.steam.com/10.jpg",
        posterUrl: "https://cdn.steam.com/10_poster.jpg",
        achievementsPct: 100,
        developers: "Valve",
        publishers: "Valve",
        genres: "Action, Multiplayer",
        isUtility: false,
        ytVideosCount: 2,
        ytRecordedHours: 5.5,
        backlogStatus: "playing",
        backlogRank: 1,
        personalTier: "S",
        personalScore: 10,
      },
      owners: [{ steamId: "76561198000000000", alias: "Me", isSelf: true, stale: false }],
      personalPlaytimeKnown: true,
      manuallyAdded: false,
      archived: false,
      ownedByMe: true,
      detectedCopyCount: 1,
      ownershipCoverage: "complete",
    },
    {
      game: {
        appid: 999,
        name: "Family Shared Game",
        playtimeHours: 0,
        playtimeForever: 0,
        playtime2Weeks: 0,
        headerUrl: "",
        posterUrl: "",
        achievementsPct: 0,
        developers: "Indie",
        publishers: "Indie",
        genres: "RPG",
        isUtility: false,
        ytVideosCount: 0,
        ytRecordedHours: 0,
        personalTier: "A",
        personalScore: 8,
      },
      owners: [{ steamId: "fam1", alias: "Alice", isSelf: false, stale: false }],
      personalPlaytimeKnown: false,
      manuallyAdded: false,
      archived: false,
      ownedByMe: false,
      detectedCopyCount: 1,
      ownershipCoverage: "complete",
    },
  ]),
  GetSteamJournalYears: vi.fn().mockResolvedValue([2026, 2025]),
  GetSteamYearGames: vi.fn().mockResolvedValue([]),
  GetSteamYearPlayedGames: vi.fn().mockResolvedValue([]),
  GetSteamTierPositions: vi.fn().mockResolvedValue([]),
  UpsertSteamYearGame: vi.fn().mockResolvedValue(undefined),
  RemoveSteamYearGame: vi.fn().mockResolvedValue(undefined),
  UpsertSteamYearRating: vi.fn().mockResolvedValue(undefined),
  RemoveSteamYearRating: vi.fn().mockResolvedValue(undefined),
  MoveSteamTierGame: vi.fn().mockResolvedValue(undefined),
  GetSteamFamilyMembers: vi.fn().mockResolvedValue([]),
  UpsertSteamFamilyMember: vi.fn().mockResolvedValue(undefined),
  RemoveSteamFamilyMember: vi.fn().mockResolvedValue(undefined),
  SyncSteamFamilyMember: vi.fn().mockResolvedValue(undefined),
  GetSteamOwnCatalogState: vi.fn().mockResolvedValue({
    steamId: "76561198000000000",
    syncStatus: "ok",
    lastSyncAt: 1700000000,
    gamesCount: 2,
    errorMessage: "",
  }),
  SyncSteamOwnCatalog: vi.fn().mockResolvedValue(undefined),
  GetSteamYearSuggestions: vi.fn().mockResolvedValue([]),
  GetSteamSuggestionTags: vi.fn().mockResolvedValue([]),
  ConfirmSteamYearSuggestion: vi.fn().mockResolvedValue(undefined),
  DismissSteamYearSuggestion: vi.fn().mockResolvedValue(undefined),
  SearchSteamGames: vi.fn().mockResolvedValue([]),
  AddSteamTierGame: vi.fn().mockResolvedValue(undefined),
  GetTagGameArtwork: vi.fn().mockResolvedValue(null),
  GetSteamAppDetails: vi.fn().mockResolvedValue(null),
  GetSteamGameAssets: vi.fn().mockResolvedValue(null),
  GetSteamGameAchievementPct: vi.fn().mockResolvedValue(0),
}));

// Mock runtime events
const eventListeners: Record<string, Function[]> = {};

vi.mock("../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn((event: string, callback: Function) => {
    if (!eventListeners[event]) {
      eventListeners[event] = [];
    }
    eventListeners[event].push(callback);
    return () => {
      eventListeners[event] = eventListeners[event].filter((cb) => cb !== callback);
    };
  }),
  EventsOff: vi.fn(),
}));

describe("SteamStats Page Redesign", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(useLayoutMode).mockReturnValue("standard");
    for (const key in eventListeners) {
      delete eventListeners[key];
    }
  });

  it("renders sticky sub-header with title, segmented tabs, and count badges", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /steam/i })).toBeInTheDocument();
    });

    const insightsTab = screen.getByTestId("steam-tab-insights");
    const backlogTab = screen.getByTestId("steam-tab-backlog");
    const rankingsTab = screen.getByTestId("steam-tab-rankings");

    expect(insightsTab).toBeInTheDocument();
    expect(backlogTab).toBeInTheDocument();
    expect(rankingsTab).toBeInTheDocument();

    // Backlog has 1 queued item in mock games
    expect(backlogTab).toHaveTextContent("1");
    // Rankings badge counts all globally rated catalog entries with Global label
    expect(rankingsTab).toHaveTextContent("Global 2");
  });

  it("renders Insights layout by default with pulse bar, studio panel, and inspector grid", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      // Pulse bar pareto badge
      expect(screen.getByTestId("pulse-pareto-badge")).toBeInTheDocument();
      // Studio / Genre panel tab
      expect(screen.getByTestId("tab-developers")).toBeInTheDocument();
      // Inspector grid search input
      expect(screen.getByTestId("inspector-game-search")).toBeInTheDocument();
    });
  });

  it("toggles hide utilities button and re-fetches data", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("steam-hide-utilities-toggle")).toBeInTheDocument();
    });

    // Default was true
    expect(AppBackend.GetEnrichedSteamGames).toHaveBeenCalledWith(true);
    expect(AppBackend.GetSteamLibraryPulse).toHaveBeenCalledWith(true);

    const toggleBtn = screen.getByTestId("steam-hide-utilities-toggle");
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(AppBackend.GetEnrichedSteamGames).toHaveBeenCalledWith(false);
      expect(AppBackend.GetSteamLibraryPulse).toHaveBeenCalledWith(false);
      expect(localStorage.getItem("steam:hideUtilities")).toBe("false");
    });
  });

  it("switches to Play journal tab and renders SteamPlayJournalView", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("steam-tab-backlog")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("steam-tab-backlog"));

    await waitFor(() => {
      expect(screen.getByTestId("steam-playlog-workspace")).toBeInTheDocument();
      expect(screen.getByTestId("backlog-add-search")).toBeInTheDocument();
    });
  });

  it("switches to Personal rankings tab and renders TierListBoard", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("steam-tab-rankings")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("steam-tab-rankings"));

    await waitFor(() => {
      expect(screen.getByTestId("tier-list-board")).toBeInTheDocument();
      expect(screen.getByTestId("tier-row-S")).toBeInTheDocument();
      expect(screen.getByTestId("rankings-add-game-btn")).toBeInTheDocument();
    });
  });

  it("renders clean Steam Not Connected empty state when credentials are missing", async () => {
    vi.mocked(AppBackend.GetSteamAPIKey).mockResolvedValueOnce("");
    vi.mocked(AppBackend.GetSteamID).mockResolvedValueOnce("");

    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByText("Steam Not Connected")).toBeInTheDocument();
      expect(screen.queryByTestId("steam-tab-insights")).not.toBeInTheDocument();
    });
  });

  it("triggers sync when clicking Sync Library button", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("steam-sync-btn")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("steam-sync-btn"));

    await waitFor(() => {
      expect(AppBackend.SyncSteamData).toHaveBeenCalledTimes(1);
    });
  });

  it("handles quick queue and quick rate actions from game cards", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("quick-queue-20")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("quick-queue-20"));

    await waitFor(() => {
      expect(AppBackend.UpsertSteamBacklogItem).toHaveBeenCalledWith(20, "up_next", "");
    });

    // Quick rate appid 20 to tier S
    const quickRateContainer = screen.getByTestId("quick-rate-20");
    const sBtn = quickRateContainer.querySelector('button[data-tier="S"]') as HTMLButtonElement;
    expect(sBtn).toBeInTheDocument();
    fireEvent.click(sBtn);

    await waitFor(() => {
      expect(AppBackend.UpsertSteamGameRating).toHaveBeenCalledWith(20, "S", 10, "");
    });
  });

  it("responds to steam:sync-progress and steam:sync-done runtime events", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("steam-sync-btn")).toBeInTheDocument();
    });

    // Fire progress event
    const progressCb = eventListeners["steam:sync-progress"]?.[0];
    expect(progressCb).toBeDefined();
    act(() => {
      progressCb("Fetching playtime...");
    });

    await waitFor(() => {
      expect(screen.getByText("Fetching playtime...")).toBeInTheDocument();
    });

    // Fire sync done event
    const doneCb = eventListeners["steam:sync-done"]?.[0];
    expect(doneCb).toBeDefined();
    act(() => {
      doneCb();
    });

    await waitFor(() => {
      expect(screen.queryByText("Fetching playtime...")).not.toBeInTheDocument();
    });
  });

  it("handles 1-click unrate and dequeue actions from game cards in insights", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("game-card-10")).toBeInTheDocument();
    });

    // Counter-Strike (10) is rated and queued in mock data
    const unrateBtn = screen.getByTestId("quick-rate-clear-10");
    fireEvent.click(unrateBtn);

    await waitFor(() => {
      expect(AppBackend.RemoveSteamGameRating).toHaveBeenCalledWith(10);
    });

    const dequeueBtn = screen.getByTestId("quick-queue-clear-10");
    fireEvent.click(dequeueBtn);

    await waitFor(() => {
      expect(AppBackend.RemoveSteamBacklogItem).toHaveBeenCalledWith(10);
    });
  });

  it("filters games when clicking unrecorded gems hint in the pulse bar", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("game-card-10")).toBeInTheDocument();
      expect(screen.getByTestId("game-card-20")).toBeInTheDocument();
      expect(screen.getByTestId("pulse-unrecorded-gems-hint")).toBeInTheDocument();
    });

    // Click unrecorded gems hint (Team Fortress Classic has 40h and 0 YT videos; Counter-Strike has 2 YT videos)
    fireEvent.click(screen.getByTestId("pulse-unrecorded-gems-hint"));

    await waitFor(() => {
      expect(screen.queryByTestId("game-card-10")).not.toBeInTheDocument();
      expect(screen.getByTestId("game-card-20")).toBeInTheDocument();
    });

    // Clear filters
    const clearBtn = screen.getByTestId("inspector-clear-filter");
    fireEvent.click(clearBtn);

    await waitFor(() => {
      expect(screen.getByTestId("game-card-10")).toBeInTheDocument();
      expect(screen.getByTestId("game-card-20")).toBeInTheDocument();
    });
  });

  it("passes hours fallback to backend stats when rating sort mode is selected", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("sort-rating")).toBeInTheDocument();
    });

    vi.mocked(AppBackend.GetSteamDeveloperStats).mockClear();
    vi.mocked(AppBackend.GetSteamPublisherStats).mockClear();
    vi.mocked(AppBackend.GetSteamTagStats).mockClear();

    // Click rating sort in studio panel
    fireEvent.click(screen.getByTestId("sort-rating"));

    await waitFor(() => {
      expect(AppBackend.GetSteamDeveloperStats).toHaveBeenCalledWith("hours");
      expect(AppBackend.GetSteamPublisherStats).toHaveBeenCalledWith("hours");
      expect(AppBackend.GetSteamTagStats).toHaveBeenCalledWith("hours");
    });
  });

  it("preserves existing personalNotes and backlogNotes on quick-rate and quick-queue", async () => {
    const gamesWithNotes = [
      {
        appid: 20,
        name: "Team Fortress Classic",
        playtimeHours: 40,
        playtimeForever: 2400,
        playtime2Weeks: 120,
        rtime_last_played: 0,
        headerUrl: "https://cdn.steam.com/20.jpg",
        posterUrl: "https://cdn.steam.com/20_poster.jpg",
        achievementsPct: 80,
        developers: "Valve",
        publishers: "Valve",
        genres: "Action, Shooter",
        isUtility: false,
        ytVideosCount: 0,
        ytRecordedHours: 0,
        personalNotes: "Classic arena shooter",
        backlogNotes: "Play on weekend",
      },
    ];
    vi.mocked(AppBackend.GetEnrichedSteamGames)
      .mockResolvedValueOnce(gamesWithNotes)
      .mockResolvedValueOnce(gamesWithNotes);

    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("game-card-20")).toBeInTheDocument();
    });

    const quickRateContainer = screen.getByTestId("quick-rate-20");
    const sBtn = quickRateContainer.querySelector('button[data-tier="S"]') as HTMLButtonElement;
    fireEvent.click(sBtn);

    await waitFor(() => {
      expect(AppBackend.UpsertSteamGameRating).toHaveBeenCalledWith(20, "S", 10, "Classic arena shooter");
    });

    const quickQueueBtn = screen.getByTestId("quick-queue-20");
    fireEvent.click(quickQueueBtn);

    await waitFor(() => {
      expect(AppBackend.UpsertSteamBacklogItem).toHaveBeenCalledWith(20, "up_next", "Play on weekend");
    });
  });

  it("shows refresh retry without repeating write when post-write refresh fails", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("game-card-20")).toBeInTheDocument();
    });

    vi.mocked(AppBackend.UpsertSteamGameRating).mockClear();
    vi.mocked(AppBackend.GetEnrichedSteamGames).mockRejectedValueOnce(new Error("Refresh timeout"));

    const quickRateContainer = screen.getByTestId("quick-rate-20");
    const aBtn = quickRateContainer.querySelector('button[data-tier="A"]') as HTMLButtonElement;
    fireEvent.click(aBtn);

    await waitFor(() => {
      expect(AppBackend.UpsertSteamGameRating).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Refresh timeout/i)).toBeInTheDocument();
      expect(screen.getByTestId("steam-refresh-retry-btn")).toBeInTheDocument();
    });

    const callsBeforeRetry = vi.mocked(AppBackend.GetEnrichedSteamGames).mock.calls.length;
    fireEvent.click(screen.getByTestId("steam-refresh-retry-btn"));

    await waitFor(() => {
      expect(vi.mocked(AppBackend.GetEnrichedSteamGames).mock.calls.length).toBeGreaterThan(callsBeforeRetry);
      expect(screen.queryByText(/Refresh timeout/i)).not.toBeInTheDocument();
    });

    expect(AppBackend.UpsertSteamGameRating).toHaveBeenCalledTimes(1);
  });

  it("displays write error without unhandled rejection when quick-queue fails", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("game-card-20")).toBeInTheDocument();
    });

    vi.mocked(AppBackend.UpsertSteamBacklogItem).mockRejectedValueOnce(new Error("Write failed"));

    const quickQueueBtn = screen.getByTestId("quick-queue-20");
    fireEvent.click(quickQueueBtn);

    await waitFor(() => {
      expect(screen.getByText(/Write failed/i)).toBeInTheDocument();
    });
  });

  it("shows Global badge count from complete catalog while keeping own-library Insights counters unchanged", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("steam-rankings-global-badge")).toBeInTheDocument();
    });

    // Complete catalog has 2 globally rated games (appid 10 own + appid 999 family)
    expect(screen.getByTestId("steam-rankings-global-badge")).toHaveTextContent("Global 2");
    expect(screen.getByTestId("steam-tab-backlog")).toHaveTextContent("Play journal");
  });

  it("integrates family-only game into 2026/2025 annual scopes, handles failed saves, and ignores delayed old-year responses", async () => {
    let resolve2025: ((value: backend.SteamYearGame[]) => void) | null = null;
    vi.mocked(AppBackend.GetSteamYearGames).mockImplementation((year: number) => {
      if (year === 2026) {
        return Promise.resolve([
          backend.SteamYearGame.createFrom({
            year: 2026,
            appid: 999,
            status: "played",
            notes: "2026 family playthrough",
            tier: "S",
            score: 10,
            rankOrder: 1,
          }),
        ]);
      }
      if (year === 2025) {
        return new Promise<backend.SteamYearGame[]>((resolve) => {
          resolve2025 = resolve;
        });
      }
      return Promise.resolve([]);
    });

    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("steam-tab-rankings")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("steam-tab-rankings"));

    await waitFor(() => {
      expect(screen.getByTestId("steam-rankings-workspace")).toBeInTheDocument();
      expect(screen.getByTestId("rankings-year-2026")).toBeInTheDocument();
      expect(screen.getByTestId("rankings-year-2025")).toBeInTheDocument();
    });

    // Trigger delayed 2025 request, then switch immediately to 2026
    fireEvent.click(screen.getByTestId("rankings-year-2025"));
    fireEvent.click(screen.getByTestId("rankings-year-2026"));

    await waitFor(() => {
      expect(within(screen.getByTestId("tier-row-S")).getByTestId("board-tile-999")).toBeInTheDocument();
    });

    // Now resolve delayed 2025 with stale data; 2026 view must NOT be overwritten
    await act(async () => {
      resolve2025?.([
        backend.SteamYearGame.createFrom({
          year: 2025,
          appid: 999,
          status: "played",
          notes: "Stale 2025",
          tier: "D",
          score: 3,
          rankOrder: 1,
        }),
      ]);
    });

    expect(within(screen.getByTestId("tier-row-S")).getByTestId("board-tile-999")).toBeInTheDocument();

    // Simulate failed save in 2026
    vi.mocked(AppBackend.UpsertSteamYearGame).mockRejectedValueOnce(new Error("Save failed"));
    fireEvent.click(screen.getByTestId("board-tile-999"));
    fireEvent.change(screen.getByTestId("game-notes-textarea"), {
      target: { value: "Updated note" },
    });
    fireEvent.click(screen.getByTestId("game-notes-save"));

    await waitFor(() => {
      expect(screen.getByText(/Save failed/i)).toBeInTheDocument();
    });
  });

  it("supports collapsible side rail with localStorage persistence on standard layout", async () => {
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("insights-layout-grid")).toBeInTheDocument();
    });

    const layoutGrid = screen.getByTestId("insights-layout-grid");
    expect(layoutGrid).toHaveAttribute("data-layout-mode", "standard");
    expect(layoutGrid.style.gridTemplateColumns).toBe("minmax(260px, 280px) minmax(0, 1fr)");
    expect(screen.queryByTestId("persistent-game-inspector")).not.toBeInTheDocument();

    // Collapse rail
    fireEvent.click(screen.getByTestId("rail-toggle-btn"));
    expect(screen.getByTestId("studio-genre-rail-collapsed")).toBeInTheDocument();
    expect(layoutGrid.style.gridTemplateColumns).toBe("48px minmax(0, 1fr)");
    expect(localStorage.getItem("steam:insightsRailCollapsed")).toBe("true");

    // Expand rail
    fireEvent.click(screen.getByTestId("rail-toggle-btn"));
    expect(screen.getByTestId("studio-genre-rail-expanded")).toBeInTheDocument();
    expect(layoutGrid.style.gridTemplateColumns).toBe("minmax(260px, 280px) minmax(0, 1fr)");
    expect(localStorage.getItem("steam:insightsRailCollapsed")).toBe("false");
  });

  it("renders three-column layout with persistent inspector on ultrawide and updates on card selection", async () => {
    vi.mocked(useLayoutMode).mockReturnValue("ultrawide");
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("persistent-game-inspector")).toBeInTheDocument();
    });

    const layoutGrid = screen.getByTestId("insights-layout-grid");
    expect(layoutGrid).toHaveAttribute("data-layout-mode", "ultrawide");
    expect(layoutGrid.style.gridTemplateColumns).toBe(
      "minmax(300px, 320px) minmax(0, 1fr) minmax(380px, 400px)",
    );

    // Defaults to top game by hours (Wallpaper Engine: 500h)
    expect(screen.getByTestId("inspector-detail-title")).toHaveTextContent("Wallpaper Engine");
    expect(screen.queryByTestId("inspector-spotlight-card")).not.toBeInTheDocument();

    // Clicking another card updates the persistent inspector
    fireEvent.click(screen.getByTestId("game-card-20"));
    expect(screen.getByTestId("inspector-detail-title")).toHaveTextContent("Team Fortress Classic");

    // Rating via persistent inspector calls UpsertSteamGameRating
    fireEvent.click(screen.getByTestId("detail-tier-A"));
    fireEvent.click(screen.getByTestId("detail-save-rating"));
    await waitFor(() => {
      expect(AppBackend.UpsertSteamGameRating).toHaveBeenCalledWith(20, "A", 8, "");
    });
  });

  it("loads 14-day recently played signals and renders currently playing strip in Play journal", async () => {
    vi.mocked(AppBackend.GetSteamRecentlyPlayedSignals).mockResolvedValueOnce([
      new backend.SteamPlaySignal({
        appid: 20,
        name: "Team Fortress Classic",
        playtime2WeeksMinutes: 120,
        lastYoutubeVideoAt: "",
        lastLocalRecordingAt: "2026-12-08T12:00:00Z",
        lastActivityAt: "2026-12-08T12:00:00Z",
      }),
    ]);

    render(<SteamStats />);

    await waitFor(() => {
      expect(AppBackend.GetSteamRecentlyPlayedSignals).toHaveBeenCalledWith(14);
    });

    fireEvent.click(screen.getByTestId("steam-tab-backlog"));

    await waitFor(() => {
      expect(screen.getByTestId("currently-playing-strip")).toBeInTheDocument();
    });
    expect(screen.getByTestId("currently-playing-card-20")).toBeInTheDocument();
  });

  it("aligns header and all three tab shells on the fluid desktop-frame without ultrawide max-width caps", async () => {
    const { container } = render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("insights-layout-grid")).toBeInTheDocument();
    });

    const assertAlignedFrame = () => {
      const header = container.querySelector("header");
      expect(header?.querySelector(".desktop-frame")).toBeInTheDocument();

      const shellFrame = container.querySelector("[data-layout-mode] > .desktop-frame");
      expect(shellFrame).toBeInTheDocument();
      expect(shellFrame).not.toHaveClass("max-w-[1920px]");
      expect(shellFrame).not.toHaveClass("ultra:max-w-[2600px]");
      expect(shellFrame).not.toHaveClass("p-5");
      expect(shellFrame).toHaveClass("py-5");
      expect(shellFrame?.querySelector(".desktop-frame")).toBeNull();
    };

    assertAlignedFrame();

    fireEvent.click(screen.getByTestId("steam-tab-backlog"));
    await waitFor(() => {
      expect(screen.getByTestId("steam-playlog-workspace")).toBeInTheDocument();
    });
    assertAlignedFrame();

    fireEvent.click(screen.getByTestId("steam-tab-rankings"));
    await waitFor(() => {
      expect(screen.getByTestId("steam-rankings-workspace")).toBeInTheDocument();
    });
    assertAlignedFrame();
  });

  it("preserves selected game and unsaved inspector notes across ultrawide to standard resize", async () => {
    vi.mocked(useLayoutMode).mockReturnValue("ultrawide");
    const { rerender } = render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("persistent-game-inspector")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("game-card-20"));
    expect(screen.getByTestId("inspector-detail-title")).toHaveTextContent("Team Fortress Classic");

    fireEvent.change(screen.getByTestId("detail-rating-notes"), {
      target: { value: "Draft note kept across resize" },
    });
    fireEvent.change(screen.getByTestId("detail-backlog-notes"), {
      target: { value: "Draft goal kept across resize" },
    });

    // Cross below 2200px breakpoint (standard mode unmounts persistent inspector)
    vi.mocked(useLayoutMode).mockReturnValue("standard");
    rerender(<SteamStats />);

    expect(screen.queryByTestId("persistent-game-inspector")).not.toBeInTheDocument();
    expect(screen.getByTestId("inspector-spotlight-card")).toHaveTextContent("Team Fortress Classic");
    expect(screen.getByTestId("game-card-20")).toHaveAttribute("aria-pressed", "true");

    // Cross back above 2200px breakpoint
    vi.mocked(useLayoutMode).mockReturnValue("ultrawide");
    rerender(<SteamStats />);

    expect(screen.getByTestId("persistent-game-inspector")).toBeInTheDocument();
    expect(screen.getByTestId("inspector-detail-title")).toHaveTextContent("Team Fortress Classic");
    expect(screen.getByTestId("detail-rating-notes")).toHaveValue("Draft note kept across resize");
    expect(screen.getByTestId("detail-backlog-notes")).toHaveValue("Draft goal kept across resize");
  });

  it("preserves list ordering and click targets when collapsing the filter rail on ultrawide", async () => {
    vi.mocked(useLayoutMode).mockReturnValue("ultrawide");
    render(<SteamStats />);

    await waitFor(() => {
      expect(screen.getByTestId("persistent-game-inspector")).toBeInTheDocument();
    });

    const getCardIds = () =>
      Array.from(document.querySelectorAll('[data-testid^="game-card-"]')).map((el) =>
        el.getAttribute("data-testid"),
      );

    const beforeOrder = getCardIds();
    expect(beforeOrder.length).toBeGreaterThan(1);

    fireEvent.click(screen.getByTestId("rail-toggle-btn"));
    expect(screen.getByTestId("insights-layout-grid").style.gridTemplateColumns).toBe(
      "48px minmax(0, 1fr) minmax(380px, 400px)",
    );
    expect(getCardIds()).toEqual(beforeOrder);

    fireEvent.click(screen.getByTestId("game-card-20"));
    expect(screen.getByTestId("inspector-detail-title")).toHaveTextContent("Team Fortress Classic");
  });
});

