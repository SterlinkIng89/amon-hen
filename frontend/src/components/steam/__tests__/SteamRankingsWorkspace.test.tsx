import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import * as AppBackend from "../../../../wailsjs/go/backend/App";
import { SteamRankingsWorkspace, JOURNAL_TIMEZONE } from "../SteamRankingsWorkspace";
import { backend } from "../../../../wailsjs/go/models";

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
  UpsertSteamBacklogItem: vi.fn().mockResolvedValue(undefined),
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
  const ownAndFourMembers = [
    { steamId: "self", alias: "Me", isSelf: true },
    { steamId: "fam1", alias: "Alice", isSelf: false },
    { steamId: "fam2", alias: "Bob", isSelf: false },
    { steamId: "fam3", alias: "Carol", isSelf: false },
    { steamId: "fam4", alias: "Dave", isSelf: false },
  ];

  const baseCatalog = [
    makeCatalogItem(100, "Elden Ring", {
      playtimeHours: 80,
      personalTier: "S",
      personalScore: 10,
      personalNotes: "Global masterpiece",
      owners: ownAndFourMembers.slice(0, 3),
    }),
    makeCatalogItem(200, "Family Zero Hour", {
      personalPlaytimeKnown: false,
      playtimeHours: 0,
      owners: [ownAndFourMembers[1]],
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

  it("opens on current year, separates 2026, 2025, and Global scopes, overrides global ratings in annual views, and shows unknown hours", async () => {
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    // Opens directly on current year (2026): overrides global S/10 with 2026 B/7, shows annual list/board toggle
    await waitFor(() => {
      expect(screen.getByTestId("tier-card-100")).toBeInTheDocument();
      expect(screen.getByTestId("rankings-view-list")).toBeInTheDocument();
      expect(screen.getByTestId("tier-card-100")).toHaveTextContent("7/10");
    });
    expect(screen.getByTestId("rankings-year-2026")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("rankings-year-0")).toHaveAttribute("aria-pressed", "false");

    // Unrated family game 200 in 2026 shows Unknown hours
    expect(screen.getByTestId("unrated-row-200")).toHaveTextContent("Unknown hours");

    // Switch to 2025: shows A/9
    fireEvent.click(screen.getByTestId("rankings-year-2025"));
    await waitFor(() => {
      expect(screen.getByTestId("tier-card-100")).toHaveTextContent("9/10");
    });

    // Switch to Global: list/board toggle is hidden, timezone help is shown, global 10/10 is shown
    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(screen.queryByTestId("rankings-view-list")).not.toBeInTheDocument();
      expect(screen.getByTestId("tier-card-100")).toHaveTextContent("10/10");
    });
    expect(screen.getByTestId("rankings-timezone-help")).toHaveTextContent(JOURNAL_TIMEZONE);
  });

  it("lists every year returned by GetSteamJournalYears in descending order with Global last and no manual input", async () => {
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
    expect(screen.queryByTestId("rankings-add-another-year-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("rankings-year-prompt-input")).not.toBeInTheDocument();
  });

  it("opens rating controls on Global catalog selection without creating annual membership", async () => {
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("rankings-year-0")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(screen.queryByTestId("rankings-view-list")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("rankings-add-game-btn"));
    expect(screen.getByTestId("rankings-picker-modal")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("picker-item-200"));
    await waitFor(() => {
      expect(screen.getByTestId("rankings-global-editor-wrapper")).toBeInTheDocument();
      expect(screen.getByTestId("tier-editor-panel")).toHaveTextContent("Family Zero Hour");
    });
    expect(AppBackend.UpsertSteamYearGame).not.toHaveBeenCalled();
  });

  it("prompts with available years when adding from Family Catalog in Global without manual year input", async () => {
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("rankings-year-0")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("rankings-year-0"));

    // Open Family & Catalog and click Add to year from Global
    fireEvent.click(screen.getByTestId("rankings-family-toggle-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("add-year-200")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("add-year-200"));
    expect(screen.getByTestId("rankings-year-prompt")).toBeInTheDocument();
    expect(screen.queryByTestId("rankings-year-prompt-input")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("rankings-year-prompt-select"), {
      target: { value: "2025" },
    });
    fireEvent.click(screen.getByTestId("rankings-year-prompt-confirm"));

    await waitFor(() => {
      expect(AppBackend.UpsertSteamYearGame).toHaveBeenCalledWith(2025, 200, "played", "");
    });
  });

  it("does not leak suggestions or review counts when switching scopes", async () => {
    vi.mocked(AppBackend.GetSteamYearSuggestions).mockImplementation(async (year: number) => {
      if (year === 2026) {
        return [
          backend.SteamYearSuggestion.createFrom({
            sourceKey: "youtube:vid-leak",
            videoId: "vid-leak",
            tag: "Mystery Game",
            tagOrigin: "video_tag",
            appid: null,
            gameName: "",
            title: "Mystery Game 2026-03-05",
            publishedAt: "2026-03-05T12:00:00Z",
            suggestedYear: 2026,
            evidenceDate: "2026-03-05",
            dateBasis: "title",
            reviewReasons: ["unresolved_appid"],
            fingerprint: "fp-leak",
          }),
        ];
      }
      return [];
    });

    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("rankings-youtube-suggestions-btn")).toHaveTextContent(
        "Find played games from YouTube (1 to review)",
      );
    });

    fireEvent.click(screen.getByTestId("rankings-youtube-suggestions-btn"));
    expect(screen.getByTestId("rankings-suggestions-section")).toBeInTheDocument();

    // Switch to 2025: review count from 2026 does not leak
    fireEvent.click(screen.getByTestId("rankings-year-2025"));
    await waitFor(() => {
      expect(screen.getByTestId("rankings-youtube-suggestions-btn")).toHaveTextContent(
        "Find played games from YouTube",
      );
      expect(screen.getByTestId("rankings-youtube-suggestions-btn")).not.toHaveTextContent("1 to review");
    });

    // Switch to Global: annual suggestions section closes
    fireEvent.click(screen.getByTestId("rankings-year-0"));
    await waitFor(() => {
      expect(screen.queryByTestId("rankings-suggestions-section")).not.toBeInTheDocument();
    });
  });

  it("retains annual entries even after family source removal from catalog", async () => {
    vi.mocked(AppBackend.GetSteamTierCatalog).mockResolvedValue([baseCatalog[0]]);
    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    fireEvent.click(screen.getByTestId("rankings-year-2026"));
    await waitFor(() => {
      expect(screen.getByTestId("unrated-row-200")).toBeInTheDocument();
    });
  });

  it("auto-confirms exact YouTube matches for selected year and counts remaining items to review", async () => {
    vi.mocked(AppBackend.GetSteamYearSuggestions).mockResolvedValue([
      backend.SteamYearSuggestion.createFrom({
        sourceKey: "youtube:vid1",
        videoId: "vid1",
        tag: "Elden Ring",
        tagOrigin: "video_tag",
        appid: 100,
        gameName: "Elden Ring",
        title: "Elden Ring 2026-03-01",
        publishedAt: "2026-03-02T12:00:00Z",
        suggestedYear: 2026,
        evidenceDate: "2026-03-01",
        dateBasis: "title",
        reviewReasons: [],
        fingerprint: "fp-exact",
      }),
      backend.SteamYearSuggestion.createFrom({
        sourceKey: "youtube:vid2",
        videoId: "vid2",
        tag: "Mystery Game",
        tagOrigin: "video_tag",
        appid: null,
        gameName: "",
        title: "Mystery Game 2026-03-05",
        publishedAt: "2026-03-05T12:00:00Z",
        suggestedYear: 2026,
        evidenceDate: "2026-03-05",
        dateBasis: "title",
        reviewReasons: ["unresolved_appid"],
        fingerprint: "fp-review",
      }),
    ]);

    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    fireEvent.click(screen.getByTestId("rankings-year-2026"));

    await waitFor(() => {
      expect(AppBackend.ConfirmSteamYearSuggestion).toHaveBeenCalledWith(
        "youtube:vid1",
        "fp-exact",
        "Elden Ring",
        100,
        2026,
      );
    });

    expect(AppBackend.ConfirmSteamYearSuggestion).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByTestId("rankings-youtube-suggestions-btn")).toHaveTextContent(
        "Find played games from YouTube (1 to review)",
      );
    });
  });

  it("renders Collage view mode with unlinked YouTube cards and links via picker", async () => {
    vi.mocked(AppBackend.GetSteamYearSuggestions).mockResolvedValue([
      backend.SteamYearSuggestion.createFrom({
        sourceKey: "youtube:vid-yt",
        videoId: "vid-yt",
        tag: "Silksong",
        tagOrigin: "video_tag",
        appid: null,
        gameName: "",
        title: "Silksong Stream 2026-04-01",
        publishedAt: "2026-04-01T12:00:00Z",
        suggestedYear: 2026,
        evidenceDate: "2026-04-01",
        dateBasis: "title",
        reviewReasons: ["unresolved_appid"],
        fingerprint: "fp-yt",
      }),
    ]);

    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    fireEvent.click(screen.getByTestId("rankings-year-2026"));

    await waitFor(() => {
      expect(screen.getByTestId("rankings-view-collage")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("rankings-view-collage"));

    await waitFor(() => {
      expect(screen.getByTestId("steam-year-collage")).toBeInTheDocument();
      expect(screen.getByTestId("collage-yt-card-tag:silksong")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("collage-link-yt-tag:silksong"));
    expect(screen.getByTestId("rankings-picker-modal")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("picker-item-100"));

    await waitFor(() => {
      expect(AppBackend.ConfirmSteamYearSuggestion).toHaveBeenCalledWith(
        "youtube:vid-yt",
        "fp-yt",
        "Silksong",
        100,
        2026,
      );
    });
  });

  it("auto-validates untagged YouTube games against Steam catalog by normalized name", async () => {
    vi.mocked(AppBackend.GetSteamYearSuggestions).mockResolvedValue([
      backend.SteamYearSuggestion.createFrom({
        sourceKey: "youtube:vid-er",
        videoId: "vid-er",
        tag: "",
        tagOrigin: "unresolved",
        appid: null,
        gameName: "",
        title: "Elden Ring — 30/05/26 — 14",
        publishedAt: "2026-05-30T12:00:00Z",
        suggestedYear: 2026,
        evidenceDate: "2026-05-30",
        dateBasis: "title",
        reviewReasons: ["missing_tag"],
        fingerprint: "fp-er",
      }),
    ]);

    const onGlobalRatingChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamRankingsWorkspace onGlobalRatingChanged={onGlobalRatingChanged} />);

    fireEvent.click(screen.getByTestId("rankings-year-2026"));

    await waitFor(() => {
      expect(AppBackend.ConfirmSteamYearSuggestion).toHaveBeenCalledWith(
        "youtube:vid-er",
        "fp-er",
        "Elden Ring",
        100,
        2026,
      );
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
      expect(screen.getByTestId("unrated-row-300")).toBeInTheDocument();
    });
    expect(screen.getByTestId("unrated-row-300")).toHaveTextContent("Balatro");
  });
});
