import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SteamTierGamePicker } from "../SteamTierGamePicker";
import type { backend } from "../../../../wailsjs/go/models";
import { SearchSteamGames, AddSteamTierGame } from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  SearchSteamGames: vi.fn(),
  AddSteamTierGame: vi.fn(),
}));

const mockSearchStore = vi.mocked(SearchSteamGames);
const mockAddGame = vi.mocked(AddSteamTierGame);

function makeCatalogItem(
  appid: number,
  name: string,
  overrides: Partial<Omit<backend.SteamTierCatalogItem, "game">> & {
    playtimeHours?: number;
  } = {},
): backend.SteamTierCatalogItem {
  const { playtimeHours = 0, ...rest } = overrides;
  return {
    game: {
      appid,
      name,
      playtimeHours,
      playtimeForever: playtimeHours * 60,
      playtime2Weeks: 0,
      headerUrl: "",
      posterUrl: "",
      achievementsPct: 0,
      developers: "",
      publishers: "",
      genres: "",
      isUtility: false,
      ytVideosCount: 0,
      ytRecordedHours: 0,
    } as backend.EnrichedSteamGameItem,
    owners: [],
    personalPlaytimeKnown: true,
    manuallyAdded: false,
    archived: false,
    ownedByMe: true,
    detectedCopyCount: 1,
    ownershipCoverage: "complete",
    ...rest,
  } as backend.SteamTierCatalogItem;
}

describe("SteamTierGamePicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("selects zero-hour own, family-only (unknown hours), duplicate-owner, manual, and archived games", async () => {
    const catalog: backend.SteamTierCatalogItem[] = [
      makeCatalogItem(101, "Zero Hour Own", {
        playtimeHours: 0,
        personalPlaytimeKnown: true,
        ownedByMe: true,
        owners: [{ steamId: "self", alias: "Me", stale: false, isSelf: true } as backend.SteamFamilyOwner],
      }),
      makeCatalogItem(102, "Family Only Game", {
        playtimeHours: 0,
        personalPlaytimeKnown: false,
        ownedByMe: false,
        owners: [{ steamId: "fam1", alias: "Brother", stale: false, isSelf: false } as backend.SteamFamilyOwner],
      }),
      makeCatalogItem(103, "Shared Co-op Game", {
        playtimeHours: 4.5,
        personalPlaytimeKnown: true,
        ownedByMe: true,
        detectedCopyCount: 2,
        owners: [
          { steamId: "self", alias: "Me", stale: false, isSelf: true } as backend.SteamFamilyOwner,
          { steamId: "fam1", alias: "Brother", stale: false, isSelf: false } as backend.SteamFamilyOwner,
        ],
      }),
      makeCatalogItem(104, "Manual Entry", {
        personalPlaytimeKnown: false,
        manuallyAdded: true,
        ownedByMe: undefined,
      }),
      makeCatalogItem(105, "Archived Journal Game", {
        personalPlaytimeKnown: false,
        archived: true,
        ownershipCoverage: "unknown",
      }),
    ];

    const onSelect = vi.fn().mockResolvedValue(undefined);
    const onCatalogChanged = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <SteamTierGamePicker
        catalog={catalog}
        onSelect={onSelect}
        onCatalogChanged={onCatalogChanged}
        onClose={onClose}
      />,
    );

    // Family-only shows Unknown hours, not 0h
    expect(screen.getByTestId("picker-item-102")).toHaveTextContent("Unknown hours");
    expect(screen.getByTestId("picker-item-101")).toHaveTextContent("0h");

    // Duplicate-owner game appears once with both owners
    expect(screen.getAllByTestId("picker-item-103")).toHaveLength(1);
    expect(screen.getByTestId("picker-owners-103")).toHaveTextContent("Me (You), Brother");

    // Archived & Manual badges
    expect(screen.getByTestId("picker-item-104")).toHaveTextContent("Manual");
    expect(screen.getByTestId("picker-item-105")).toHaveTextContent("Archived");

    // Filter by Family source
    fireEvent.click(screen.getByTestId("picker-source-family"));
    expect(screen.queryByTestId("picker-item-101")).not.toBeInTheDocument();
    expect(screen.getByTestId("picker-item-102")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("picker-item-102"));
    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith(102);
    });
  });

  it("paginates 50 items initially, loads +50 more, and resets limit when filters change", () => {
    const catalog = Array.from({ length: 120 }, (_, i) =>
      makeCatalogItem(1000 + i, `Game ${String(i + 1).padStart(3, "0")}`),
    );

    render(
      <SteamTierGamePicker
        catalog={catalog}
        onSelect={vi.fn().mockResolvedValue(undefined)}
        onCatalogChanged={vi.fn().mockResolvedValue(undefined)}
        onClose={vi.fn()}
      />,
    );

    const listbox = screen.getByRole("listbox", { name: "Catalog games" });
    expect(within(listbox).getAllByRole("option")).toHaveLength(50);
    fireEvent.click(screen.getByTestId("picker-load-more-btn"));
    expect(within(listbox).getAllByRole("option")).toHaveLength(100);

    // Filter resets visible limit back to 50
    fireEvent.change(screen.getByTestId("picker-search-input"), { target: { value: "Game" } });
    expect(within(listbox).getAllByRole("option")).toHaveLength(50);
  });

  it("supports keyboard ArrowDown/Enter selection and Escape cancellation", async () => {
    const catalog = [
      makeCatalogItem(201, "Alpha"),
      makeCatalogItem(202, "Beta"),
    ];
    const onSelect = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <SteamTierGamePicker
        catalog={catalog}
        onSelect={onSelect}
        onCatalogChanged={vi.fn().mockResolvedValue(undefined)}
        onClose={onClose}
      />,
    );

    const input = screen.getByTestId("picker-search-input");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith(202);
    });

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores stale Steam store responses, supports retry, and adds manual game without mutating tags", async () => {
    let resolveFirst!: (val: backend.SteamSearchResult[]) => void;
    let resolveSecond!: (val: backend.SteamSearchResult[]) => void;

    mockSearchStore
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolveFirst = res;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolveSecond = res;
          }),
      )
      .mockRejectedValueOnce(new Error("Store timeout"))
      .mockResolvedValueOnce([
        { appId: "730", name: "Counter-Strike 2" } as backend.SteamSearchResult,
      ]);

    mockAddGame.mockResolvedValue(undefined);

    const onSelect = vi.fn().mockResolvedValue(undefined);
    const onCatalogChanged = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamTierGamePicker
        catalog={[]}
        onSelect={onSelect}
        onCatalogChanged={onCatalogChanged}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("picker-toggle-store-btn"));
    const storeInput = screen.getByTestId("picker-store-input");

    // First query
    fireEvent.change(storeInput, { target: { value: "Hades" } });
    await waitFor(() => expect(mockSearchStore).toHaveBeenCalledTimes(1), { timeout: 1000 });

    // Second query supersedes first
    fireEvent.change(storeInput, { target: { value: "Hollow Knight" } });
    await waitFor(() => expect(mockSearchStore).toHaveBeenCalledTimes(2), { timeout: 1000 });

    // Resolve second first, then stale first
    resolveSecond([{ appId: "367520", name: "Hollow Knight" } as backend.SteamSearchResult]);
    await waitFor(() => {
      expect(screen.getByTestId("picker-store-result-367520")).toBeInTheDocument();
    });

    resolveFirst([{ appId: "1145360", name: "Hades" } as backend.SteamSearchResult]);
    await waitFor(() => {
      expect(screen.queryByTestId("picker-store-result-1145360")).not.toBeInTheDocument();
    });

    // Error & Retry
    fireEvent.change(storeInput, { target: { value: "Counter" } });
    await waitFor(() => {
      expect(screen.getByTestId("picker-store-error")).toHaveTextContent("Store timeout");
    }, { timeout: 1000 });

    fireEvent.click(screen.getByTestId("picker-store-retry-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("picker-store-result-730")).toBeInTheDocument();
    }, { timeout: 1000 });

    // Explicit click adds & selects
    fireEvent.click(screen.getByTestId("picker-store-result-730"));
    await waitFor(() => {
      expect(mockAddGame).toHaveBeenCalledWith(730, "Counter-Strike 2");
      expect(onCatalogChanged).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith(730);
    });
  });

  it("validates manual AppID fallback and retains draft when AddSteamTierGame fails", async () => {
    mockAddGame
      .mockRejectedValueOnce(new Error("Write failed"))
      .mockResolvedValueOnce(undefined);

    const onSelect = vi.fn().mockResolvedValue(undefined);
    const onCatalogChanged = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamTierGamePicker
        catalog={[]}
        onSelect={onSelect}
        onCatalogChanged={onCatalogChanged}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("picker-toggle-manual-btn"));
    const appIdInput = screen.getByTestId("picker-manual-appid") as HTMLInputElement;
    const titleInput = screen.getByTestId("picker-manual-title") as HTMLInputElement;

    fireEvent.change(appIdInput, { target: { value: "0" } });
    fireEvent.change(titleInput, { target: { value: "Bad Game" } });
    fireEvent.click(screen.getByTestId("picker-manual-submit"));
    expect(screen.getByTestId("picker-mutation-error")).toHaveTextContent("positive integer");
    expect(mockAddGame).not.toHaveBeenCalled();

    fireEvent.change(appIdInput, { target: { value: "413150" } });
    fireEvent.change(titleInput, { target: { value: "Stardew Valley" } });
    fireEvent.click(screen.getByTestId("picker-manual-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("picker-mutation-error")).toHaveTextContent("Write failed");
    });
    expect(appIdInput.value).toBe("413150");
    expect(titleInput.value).toBe("Stardew Valley");

    fireEvent.click(screen.getByTestId("picker-manual-submit"));
    await waitFor(() => {
      expect(mockAddGame).toHaveBeenLastCalledWith(413150, "Stardew Valley");
      expect(onCatalogChanged).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith(413150);
    });
  });
});
