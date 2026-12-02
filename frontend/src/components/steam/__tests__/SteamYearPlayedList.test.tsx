import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SteamYearPlayedList } from "../SteamYearPlayedList";
import type { backend } from "../../../../wailsjs/go/models";
import {
  UpsertSteamYearGame,
  RemoveSteamYearGame,
  RemoveSteamYearRating,
  RemoveSteamGameRating,
} from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UpsertSteamYearGame: vi.fn(),
  RemoveSteamYearGame: vi.fn(),
  RemoveSteamYearRating: vi.fn(),
  RemoveSteamGameRating: vi.fn(),
}));

const mockUpsertYearGame = vi.mocked(UpsertSteamYearGame);
const mockRemoveYearGame = vi.mocked(RemoveSteamYearGame);
const mockRemoveYearRating = vi.mocked(RemoveSteamYearRating);
const mockRemoveGlobalRating = vi.mocked(RemoveSteamGameRating);

function makeCatalogItem(
  appid: number,
  name: string,
  overrides: Partial<backend.SteamTierCatalogItem> & {
    playtimeHours?: number;
    personalTier?: string;
    personalScore?: number;
    personalNotes?: string;
  } = {},
): backend.SteamTierCatalogItem {
  const {
    playtimeHours = 12,
    personalTier = "S",
    personalScore = 10,
    personalNotes = "Global note",
    ...rest
  } = overrides;
  return {
    game: {
      appid,
      name,
      headerUrl: `https://example.com/${appid}.jpg`,
      playtimeForever: playtimeHours * 60,
      playtimeHours,
      personalTier,
      personalScore,
      personalNotes,
      isUtility: false,
    },
    owners: [],
    personalPlaytimeKnown: true,
    manuallyAdded: false,
    archived: false,
    ownedByMe: true,
    detectedCopyCount: 1,
    ownershipCoverage: "complete",
    ...rest,
  } as unknown as backend.SteamTierCatalogItem;
}

function makeYearGame(
  year: number,
  appid: number,
  overrides: Partial<backend.SteamYearGame> = {},
): backend.SteamYearGame {
  return {
    year,
    appid,
    status: "played",
    notes: "",
    tier: undefined,
    score: undefined,
    rankOrder: 1,
    ...overrides,
  } as unknown as backend.SteamYearGame;
}

describe("SteamYearPlayedList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpsertYearGame.mockResolvedValue(undefined);
    mockRemoveYearGame.mockResolvedValue(undefined);
    mockRemoveYearRating.mockResolvedValue(undefined);
    mockRemoveGlobalRating.mockResolvedValue(undefined);
  });

  it("never leaks Global ratings or notes into unrated annual rows and labels lifetime hours", () => {
    const catalog = [
      makeCatalogItem(100, "Hades", {
        playtimeHours: 12,
        personalTier: "S",
        personalScore: 10,
        personalNotes: "Global S note",
      }),
      makeCatalogItem(200, "Celeste", {
        personalPlaytimeKnown: false,
        playtimeHours: 0,
      }),
    ];
    const games = [
      makeYearGame(2026, 100, { status: "played", notes: "" }),
      makeYearGame(2026, 200, { status: "completed", notes: "Summit!", tier: "A", score: 9 }),
    ];

    render(
      <SteamYearPlayedList
        year={2026}
        games={games}
        catalog={catalog}
        onChanged={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByTestId("year-played-rating-badge-100")).toHaveTextContent("Unrated");
    expect(screen.getByTestId("year-played-notes-100")).toHaveValue("");
    expect(screen.getByTestId("year-played-lifetime-100")).toHaveTextContent("Lifetime: 12h");

    expect(screen.getByTestId("year-played-rating-badge-200")).toHaveTextContent("Tier A · 9/10");
    expect(screen.getByTestId("year-played-lifetime-200")).toHaveTextContent("Lifetime: —");
  });

  it("saves status/notes edits and reloads, and preserves draft on rejected save", async () => {
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const catalog = [makeCatalogItem(100, "Hades")];
    const games = [makeYearGame(2026, 100, { status: "played", notes: "Initial" })];

    render(
      <SteamYearPlayedList
        year={2026}
        games={games}
        catalog={catalog}
        onChanged={onChanged}
      />,
    );

    // Status change saves immediately
    fireEvent.change(screen.getByTestId("year-played-status-100"), {
      target: { value: "completed" },
    });

    await waitFor(() => {
      expect(mockUpsertYearGame).toHaveBeenCalledWith(2026, 100, "completed", "Initial");
      expect(onChanged).toHaveBeenCalledTimes(1);
    });

    // Reject notes save and verify draft is preserved
    mockUpsertYearGame.mockRejectedValueOnce(new Error("Write failed"));
    const notesInput = screen.getByTestId("year-played-notes-100");
    fireEvent.change(notesInput, { target: { value: "Unsaved draft" } });
    fireEvent.click(screen.getByTestId("year-played-save-100"));

    await waitFor(() => {
      expect(screen.getByTestId("year-played-error-100")).toHaveTextContent("Write failed");
    });

    expect(screen.getByTestId("year-played-notes-100")).toHaveValue("Unsaved draft");
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("unrates and removes annual entries without calling Global remove-rating", async () => {
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const catalog = [makeCatalogItem(100, "Hades")];
    const games = [makeYearGame(2026, 100, { status: "completed", tier: "S", score: 10 })];

    render(
      <SteamYearPlayedList
        year={2026}
        games={games}
        catalog={catalog}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(screen.getByTestId("year-played-unrate-100"));
    await waitFor(() => {
      expect(mockRemoveYearRating).toHaveBeenCalledWith(2026, 100);
      expect(onChanged).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByTestId("year-played-remove-100"));
    await waitFor(() => {
      expect(mockRemoveYearGame).toHaveBeenCalledWith(2026, 100);
      expect(onChanged).toHaveBeenCalledTimes(2);
    });

    expect(mockRemoveGlobalRating).not.toHaveBeenCalled();
  });

  it("filters rows by status tab and search query", () => {
    const catalog = [
      makeCatalogItem(100, "Hades"),
      makeCatalogItem(200, "Hollow Knight"),
    ];
    const games = [
      makeYearGame(2026, 100, { status: "playing", notes: "Run 10" }),
      makeYearGame(2026, 200, { status: "completed", notes: "112%" }),
    ];

    render(
      <SteamYearPlayedList
        year={2026}
        games={games}
        catalog={catalog}
        onChanged={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByTestId("year-played-filter-completed"));
    expect(screen.queryByTestId("year-played-row-100")).not.toBeInTheDocument();
    expect(screen.getByTestId("year-played-row-200")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("year-played-filter-all"));
    fireEvent.change(screen.getByTestId("year-played-search"), {
      target: { value: "hades" },
    });
    expect(screen.getByTestId("year-played-row-100")).toBeInTheDocument();
    expect(screen.queryByTestId("year-played-row-200")).not.toBeInTheDocument();
  });
});
