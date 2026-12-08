import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useSteamJournal } from "../useSteamJournal";
import type { backend } from "../../../wailsjs/go/models";
import {
  GetSteamTierCatalog,
  GetSteamJournalYears,
  GetSteamYearGames,
  GetSteamYearPlayedGames,
  GetSteamTierPositions,
  UpsertSteamYearGame,
  UpsertSteamYearRating,
  RemoveSteamYearRating,
  UpsertSteamGameRating,
  RemoveSteamGameRating,
  MoveSteamTierGame,
} from "../../../wailsjs/go/backend/App";

vi.mock("../../../wailsjs/go/backend/App", () => ({
  GetSteamTierCatalog: vi.fn(),
  GetSteamJournalYears: vi.fn(),
  GetSteamYearGames: vi.fn(),
  GetSteamYearPlayedGames: vi.fn(),
  GetSteamTierPositions: vi.fn(),
  UpsertSteamYearGame: vi.fn(),
  UpsertSteamYearRating: vi.fn(),
  RemoveSteamYearRating: vi.fn(),
  UpsertSteamGameRating: vi.fn(),
  RemoveSteamGameRating: vi.fn(),
  MoveSteamTierGame: vi.fn(),
}));

const mockGetCatalog = vi.mocked(GetSteamTierCatalog);
const mockGetYears = vi.mocked(GetSteamJournalYears);
const mockGetYearGames = vi.mocked(GetSteamYearGames);
const mockGetYearPlayedGames = vi.mocked(GetSteamYearPlayedGames);
const mockGetPositions = vi.mocked(GetSteamTierPositions);
const mockUpsertYearGame = vi.mocked(UpsertSteamYearGame);
const mockUpsertYearRating = vi.mocked(UpsertSteamYearRating);
const mockRemoveYearRating = vi.mocked(RemoveSteamYearRating);
const mockUpsertGlobalRating = vi.mocked(UpsertSteamGameRating);
const mockRemoveGlobalRating = vi.mocked(RemoveSteamGameRating);
const mockMoveGame = vi.mocked(MoveSteamTierGame);

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeCatalogItem(appid: number, name: string): backend.SteamTierCatalogItem {
  return {
    game: {
      appid,
      name,
      playtimeForever: 120,
      playtimeHours: 2,
      personalTier: "S",
      personalScore: 10,
      personalNotes: "Global note",
      isUtility: false,
    },
    owners: [],
    personalPlaytimeKnown: true,
    manuallyAdded: false,
    archived: false,
    ownedByMe: true,
    detectedCopyCount: 1,
    ownershipCoverage: "complete",
  } as unknown as backend.SteamTierCatalogItem;
}

function makeYearGame(year: number, appid: number): backend.SteamYearGame {
  return {
    year,
    appid,
    status: "played",
    notes: "",
    rankOrder: 1,
  } as unknown as backend.SteamYearGame;
}

describe("useSteamJournal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCatalog.mockResolvedValue([makeCatalogItem(100, "Hades")]);
    mockGetYears.mockResolvedValue([2026, 2025]);
    mockGetPositions.mockResolvedValue([]);
    mockGetYearGames.mockResolvedValue([]);
    mockGetYearPlayedGames.mockResolvedValue([]);
    mockUpsertYearGame.mockResolvedValue(undefined);
    mockUpsertYearRating.mockResolvedValue(undefined);
    mockRemoveYearRating.mockResolvedValue(undefined);
    mockUpsertGlobalRating.mockResolvedValue(undefined);
    mockRemoveGlobalRating.mockResolvedValue(undefined);
    mockMoveGame.mockResolvedValue(undefined);
  });

  it("routes year 0 to Global APIs and keeps addGame as a no-op", async () => {
    mockGetPositions.mockResolvedValue([{ appid: 100, rankOrder: 1 } as backend.SteamTierPosition]);

    const { result } = renderHook(() => useSteamJournal(0));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(mockGetCatalog).toHaveBeenCalledWith(false);
    expect(mockGetPositions).toHaveBeenCalledWith(0);
    expect(mockGetYearGames).not.toHaveBeenCalled();
    expect(result.current.yearGames).toEqual([]);
    expect(result.current.positions).toEqual({ 100: 1 });

    await act(async () => {
      await result.current.addGame(100);
    });
    expect(mockUpsertYearGame).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.saveRating(100, "S", 10, "Masterpiece");
    });
    expect(mockUpsertGlobalRating).toHaveBeenCalledWith(100, "S", 10, "Masterpiece");
    expect(mockUpsertYearRating).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.removeRating(100);
    });
    expect(mockRemoveGlobalRating).toHaveBeenCalledWith(100);
    expect(mockRemoveYearRating).not.toHaveBeenCalled();
  });

  it("ignores delayed 2025 read when user has switched to 2026", async () => {
    const deferred2025 = createDeferred<backend.SteamYearGame[]>();
    const game2025 = makeYearGame(2025, 100);
    const game2026 = makeYearGame(2026, 200);

    mockGetYearGames.mockImplementation((yr: number) => {
      if (yr === 2025) return deferred2025.promise;
      return Promise.resolve([game2026]);
    });
    mockGetPositions.mockImplementation((yr: number) => {
      if (yr === 2025) {
        return Promise.resolve([{ appid: 100, rankOrder: 1 } as backend.SteamTierPosition]);
      }
      return Promise.resolve([{ appid: 200, rankOrder: 1 } as backend.SteamTierPosition]);
    });

    const { result, rerender } = renderHook(({ year }) => useSteamJournal(year), {
      initialProps: { year: 2025 },
    });

    rerender({ year: 2026 });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.yearGames).toEqual([game2026]);
    });

    await act(async () => {
      deferred2025.resolve([game2025]);
      await deferred2025.promise;
    });

    expect(result.current.yearGames).toEqual([game2026]);
    expect(result.current.positions).toEqual({ 200: 1 });
  });

  it("keeps a mutation started in 2025 scoped to 2025 even after switching to 2026", async () => {
    const deferredSave = createDeferred<void>();
    mockGetYearGames.mockImplementation((yr: number) =>
      Promise.resolve([makeYearGame(yr, yr === 2025 ? 100 : 200)]),
    );
    mockUpsertYearRating.mockReturnValueOnce(deferredSave.promise);

    const { result, rerender } = renderHook(({ year }) => useSteamJournal(year), {
      initialProps: { year: 2025 },
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    const save2025 = result.current.saveRating;

    rerender({ year: 2026 });

    await waitFor(() => {
      expect(result.current.yearGames[0]?.appid).toBe(200);
    });

    let pendingSave!: Promise<void>;
    act(() => {
      pendingSave = save2025(100, "A", 8, "2025 note");
    });

    expect(mockUpsertYearRating).toHaveBeenCalledWith(2025, 100, "A", 8, "2025 note");

    await act(async () => {
      deferredSave.resolve(undefined);
      await pendingSave;
    });

    // Displayed 2026 state must remain intact
    expect(result.current.yearGames[0]?.appid).toBe(200);
    expect(mockUpsertGlobalRating).not.toHaveBeenCalled();
  });

  it("creates annual membership with played/unrated defaults and empty notes", async () => {
    mockGetYearGames.mockResolvedValue([]);

    const { result } = renderHook(() => useSteamJournal(2026));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.addGame(100);
    });

    expect(mockUpsertYearGame).toHaveBeenCalledWith(2026, 100, "played", "");
  });

  it("serializes board moves in invocation order", async () => {
    const firstMove = createDeferred<void>();
    const secondMove = createDeferred<void>();
    const callOrder: string[] = [];

    mockMoveGame
      .mockImplementationOnce(() => {
        callOrder.push("move1-start");
        return firstMove.promise;
      })
      .mockImplementationOnce(() => {
        callOrder.push("move2-start");
        return secondMove.promise;
      });

    const { result } = renderHook(() => useSteamJournal(2026));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = result.current.moveGame(100, "S", 0);
      p2 = result.current.moveGame(200, "S", 100);
    });

    await waitFor(() => {
      expect(callOrder).toEqual(["move1-start"]);
    });
    expect(mockMoveGame).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstMove.resolve(undefined);
      await p1;
    });

    await waitFor(() => {
      expect(callOrder).toEqual(["move1-start", "move2-start"]);
    });
    expect(mockMoveGame).toHaveBeenCalledTimes(2);

    await act(async () => {
      secondMove.resolve(undefined);
      await p2;
    });
  });

  it("reports write failures and refresh failures distinctly", async () => {
    const { result } = renderHook(() => useSteamJournal(2026));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    // Write failure
    mockUpsertYearRating.mockRejectedValueOnce(new Error("DB locked"));
    await act(async () => {
      await expect(result.current.saveRating(100, "A", 8, "Good")).rejects.toThrow("DB locked");
    });
    expect(result.current.error).toContain("Failed to save rating: DB locked");

    // Refresh failure after successful write
    mockUpsertYearRating.mockResolvedValueOnce(undefined);
    mockGetYearGames.mockRejectedValueOnce(new Error("Read timeout"));
    await act(async () => {
      await expect(result.current.saveRating(100, "A", 8, "Good")).rejects.toThrow("Read timeout");
    });
    expect(result.current.error).toContain("Changes were saved, but failed to refresh journal: Read timeout");
  });

  it("adds game to annual journal before rating when not yet in yearGames", async () => {
    mockGetYearGames.mockResolvedValue([]);

    const { result } = renderHook(() => useSteamJournal(2026));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.saveRating(777, "S", 10, "Masterpiece");
    });

    expect(mockUpsertYearGame).toHaveBeenCalledWith(2026, 777, "played", "");
    expect(mockUpsertYearRating).toHaveBeenCalledWith(2026, 777, "S", 10, "Masterpiece");
  });

  it("saveNotes preserves existing tier and score in Global scope without altering position", async () => {
    const { result } = renderHook(() => useSteamJournal(0));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.saveNotes(100, "Updated global note");
    });

    expect(mockUpsertGlobalRating).toHaveBeenCalledWith(100, "S", 10, "Updated global note");
    expect(mockMoveGame).not.toHaveBeenCalled();
    expect(mockUpsertYearGame).not.toHaveBeenCalled();
  });

  it("saveNotes rejects unranked games in Global scope so no tier is implicitly assigned", async () => {
    const unrankedItem = makeCatalogItem(555, "Balatro");
    (unrankedItem.game as { personalTier?: string }).personalTier = undefined;
    mockGetCatalog.mockResolvedValue([unrankedItem]);

    const { result } = renderHook(() => useSteamJournal(0));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await expect(result.current.saveNotes(555, "Some note")).rejects.toThrow(
        "Rank this game in a tier before saving notes in Global scope.",
      );
    });

    expect(mockUpsertGlobalRating).not.toHaveBeenCalled();
  });

  it("saveNotes persists annual notes via UpsertSteamYearGame without modifying tier or Global rating", async () => {
    mockGetYearGames.mockResolvedValue([
      {
        year: 2026,
        appid: 100,
        status: "completed",
        notes: "Old 2026 note",
        tier: "A",
        score: 8,
        rankOrder: 2,
      } as unknown as backend.SteamYearGame,
    ]);

    const { result } = renderHook(() => useSteamJournal(2026));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.saveNotes(100, "New 2026 note");
    });

    expect(mockUpsertYearGame).toHaveBeenCalledWith(2026, 100, "completed", "New 2026 note");
    expect(mockUpsertYearRating).not.toHaveBeenCalled();
    expect(mockUpsertGlobalRating).not.toHaveBeenCalled();
    expect(mockMoveGame).not.toHaveBeenCalled();
  });
});
