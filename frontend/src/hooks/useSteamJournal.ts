import { useState, useEffect, useCallback, useRef } from "react";
import { backend } from "../../wailsjs/go/models";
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
} from "../../wailsjs/go/backend/App";
import type { TierLevel } from "../utils/steamInsightsUtils";

export interface SteamJournalState {
  readonly catalog: readonly backend.SteamTierCatalogItem[];
  readonly yearGames: readonly backend.SteamYearGame[];
  readonly yearPlayedGames: readonly backend.SteamYearPlayedGame[];
  readonly positions: Readonly<Record<number, number>>;
  readonly years: readonly number[];
  readonly loading: boolean;
  readonly mutating: boolean;
  readonly error: string;
  reload(): Promise<void>;
  addGame(appid: number): Promise<void>;
  saveRating(appid: number, tier: TierLevel, score: number, notes: string): Promise<void>;
  saveNotes(appid: number, notes: string): Promise<void>;
  removeRating(appid: number): Promise<void>;
  moveGame(appid: number, tier: TierLevel, beforeAppid: number): Promise<void>;
}

const DEFAULT_TIER_SCORE: Record<TierLevel, number> = {
  S: 10,
  A: 8,
  B: 6,
  C: 4,
  D: 2,
};

function toTierLevel(value: string | undefined): TierLevel | undefined {
  switch (value) {
    case "S":
    case "A":
    case "B":
    case "C":
    case "D":
      return value;
    default:
      return undefined;
  }
}

export function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return String(err);
}

function mapPositionsToRecord(
  items: readonly backend.SteamTierPosition[] | null | undefined,
): Record<number, number> {
  const record: Record<number, number> = {};
  if (!items) {
    return record;
  }
  for (const item of items) {
    record[item.appid] = item.rankOrder;
  }
  return record;
}

/**
 * Manages year-scoped Steam journal state (Global when year === 0, annual when year > 0)
 * with stale-response cancellation, scoped mutations, and serialized tier moves.
 */
export function useSteamJournal(
  year: number,
  timezone = "America/Mexico_City",
): SteamJournalState {
  const [catalog, setCatalog] = useState<readonly backend.SteamTierCatalogItem[]>([]);
  const [yearGames, setYearGames] = useState<readonly backend.SteamYearGame[]>([]);
  const [yearPlayedGames, setYearPlayedGames] = useState<readonly backend.SteamYearPlayedGame[]>([]);
  const [positions, setPositions] = useState<Readonly<Record<number, number>>>({});
  const [years, setYears] = useState<readonly number[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [mutating, setMutating] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  const activeYearRef = useRef<number>(year);
  activeYearRef.current = year;

  const mountedRef = useRef<boolean>(true);
  const requestSeqRef = useRef<number>(0);
  const mutatingCountRef = useRef<number>(0);
  const moveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchAndApplyScope = useCallback(
    async (targetYear: number, showLoading: boolean, rethrowOnError: boolean): Promise<void> => {
      const seq = ++requestSeqRef.current;
      const isCurrent = (): boolean =>
        mountedRef.current &&
        requestSeqRef.current === seq &&
        activeYearRef.current === targetYear;

      if (isCurrent()) {
        if (showLoading) setLoading(true);
        setError("");
      }

      try {
        const [catalogData, yearsData, positionsData, yearGamesData, yearPlayedData] = await Promise.all([
          GetSteamTierCatalog(false),
          GetSteamJournalYears(),
          GetSteamTierPositions(targetYear),
          targetYear > 0 ? GetSteamYearGames(targetYear) : Promise.resolve<backend.SteamYearGame[]>([]),
          targetYear > 0
            ? GetSteamYearPlayedGames(targetYear, timezone)
            : Promise.resolve<backend.SteamYearPlayedGame[]>([]),
        ]);

        if (!isCurrent()) {
          return;
        }

        setCatalog(catalogData ?? []);
        setYears(yearsData ?? []);
        setPositions(mapPositionsToRecord(positionsData));
        setYearGames(targetYear > 0 ? (yearGamesData ?? []) : []);
        setYearPlayedGames(targetYear > 0 ? (yearPlayedData ?? []) : []);
      } catch (err: unknown) {
        if (rethrowOnError) {
          throw err;
        }
        if (isCurrent()) {
          setError(`Failed to load journal: ${getErrorMessage(err)}`);
        }
      } finally {
        if (showLoading && isCurrent()) {
          setLoading(false);
        }
      }
    },
    [timezone],
  );

  useEffect(() => {
    void fetchAndApplyScope(year, true, false);
  }, [year, fetchAndApplyScope]);

  const reload = useCallback(async (): Promise<void> => {
    const targetYear = year;
    await fetchAndApplyScope(targetYear, false, false);
  }, [year, fetchAndApplyScope]);

  const runScopedMutation = useCallback(
    async (
      targetYear: number,
      actionLabel: string,
      writeFn: () => Promise<void>,
    ): Promise<void> => {
      mutatingCountRef.current += 1;
      if (mountedRef.current) {
        setMutating(true);
        if (activeYearRef.current === targetYear) {
          setError("");
        }
      }

      try {
        try {
          await writeFn();
        } catch (err: unknown) {
          if (mountedRef.current && activeYearRef.current === targetYear) {
            setError(`Failed to ${actionLabel}: ${getErrorMessage(err)}`);
          }
          throw err;
        }

        try {
          await fetchAndApplyScope(targetYear, false, true);
        } catch (err: unknown) {
          if (mountedRef.current && activeYearRef.current === targetYear) {
            setError(`Changes were saved, but failed to refresh journal: ${getErrorMessage(err)}`);
          }
          throw err;
        }
      } finally {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
        if (mountedRef.current && mutatingCountRef.current === 0) {
          setMutating(false);
        }
      }
    },
    [fetchAndApplyScope],
  );

  const addGame = useCallback(
    async (appid: number): Promise<void> => {
      const targetYear = year;
      if (targetYear <= 0) {
        return;
      }
      await runScopedMutation(targetYear, "add game to year", () =>
        UpsertSteamYearGame(targetYear, appid, "played", ""),
      );
    },
    [year, runScopedMutation],
  );

  const saveRating = useCallback(
    async (appid: number, tier: TierLevel, score: number, notes: string): Promise<void> => {
      const targetYear = year;
      await runScopedMutation(targetYear, "save rating", async () => {
        if (targetYear === 0) {
          await UpsertSteamGameRating(appid, tier, score, notes);
          return;
        }
        const inYear = yearGames.some((g) => g.appid === appid);
        if (!inYear) {
          await UpsertSteamYearGame(targetYear, appid, "played", "");
        }
        await UpsertSteamYearRating(targetYear, appid, tier, score, notes);
      });
    },
    [year, yearGames, runScopedMutation],
  );

  const saveNotes = useCallback(
    async (appid: number, notes: string): Promise<void> => {
      const targetYear = year;
      await runScopedMutation(targetYear, "save notes", async () => {
        if (targetYear === 0) {
          const existing = catalog.find((item) => item.game.appid === appid);
          const existingTier = toTierLevel(existing?.game.personalTier);
          if (!existingTier) {
            throw new Error("Rank this game in a tier before saving notes in Global scope.");
          }
          const rawScore = existing?.game.personalScore;
          const existingScore =
            typeof rawScore === "number" && rawScore >= 1 && rawScore <= 10
              ? rawScore
              : DEFAULT_TIER_SCORE[existingTier];
          await UpsertSteamGameRating(appid, existingTier, existingScore, notes);
          return;
        }

        const existingYearGame = yearGames.find((g) => g.appid === appid);
        const status = existingYearGame?.status || "played";
        await UpsertSteamYearGame(targetYear, appid, status, notes);
      });
    },
    [year, catalog, yearGames, runScopedMutation],
  );

  const removeRating = useCallback(
    async (appid: number): Promise<void> => {
      const targetYear = year;
      await runScopedMutation(targetYear, "remove rating", () =>
        targetYear === 0
          ? RemoveSteamGameRating(appid)
          : RemoveSteamYearRating(targetYear, appid),
      );
    },
    [year, runScopedMutation],
  );

  const moveGame = useCallback(
    async (appid: number, tier: TierLevel, beforeAppid: number): Promise<void> => {
      const targetYear = year;
      const nextMove = moveQueueRef.current
        .catch(() => {})
        .then(() =>
          runScopedMutation(targetYear, "move game", () =>
            MoveSteamTierGame(targetYear, appid, tier, beforeAppid),
          ),
        );
      moveQueueRef.current = nextMove.catch(() => {});
      await nextMove;
    },
    [year, runScopedMutation],
  );

  return {
    catalog,
    yearGames,
    yearPlayedGames,
    positions,
    years,
    loading,
    mutating,
    error,
    reload,
    addGame,
    saveRating,
    saveNotes,
    removeRating,
    moveGame,
  };
}
