import React, { useState, useMemo, useCallback } from "react";
import { backend } from "../../../wailsjs/go/models";
import { useSteamJournal } from "../../hooks/useSteamJournal";
import {
  normalizeGameInsight,
  type SteamGameInsight,
  type TierLevel,
} from "../../utils/steamInsightsUtils";
import { SteamTierGamePicker } from "./SteamTierGamePicker";
import { TierListBoard } from "./TierListBoard";
import {
  isTierLevel,
  type UnrankedTraySortMode,
} from "./steamTierBoardUtils";

export const JOURNAL_TIMEZONE = "America/Mexico_City";

const SORT_OPTIONS: readonly {
  readonly mode: UnrankedTraySortMode;
  readonly label: string;
}[] = [
  { mode: "most_played", label: "Most played" },
  { mode: "recently_played", label: "Recently played" },
];

export interface SteamRankingsWorkspaceProps {
  readonly onGlobalRatingChanged: () => Promise<void>;
}

function toTierLevel(value: string | undefined): TierLevel | undefined {
  return value && isTierLevel(value) ? value : undefined;
}

function buildAnnualFallbackGame(
  appid: number,
  yg: backend.SteamYearGame | undefined,
  yp: backend.SteamYearPlayedGame | undefined,
): SteamGameInsight {
  const tier = yg ? toTierLevel(yg.tier) : yp ? toTierLevel(yp.tier) : undefined;
  const playedSeconds = yp?.playedSeconds ?? 0;
  return {
    appid,
    name: yp?.name || `App ${appid}`,
    playtimeHours: playedSeconds > 0 ? playedSeconds / 3600 : 0,
    playtimeForever: Math.round(playedSeconds / 60),
    playtime2Weeks: 0,
    playedSeconds: yp?.playedSeconds,
    lastPlayedAt: yp?.lastPlayedAt,
    headerUrl: "",
    posterUrl: "",
    achievementsPct: 0,
    developers: "",
    publishers: "",
    genres: "",
    ytVideosCount: 0,
    ytRecordedHours: 0,
    personalTier: tier,
    personalScore: tier && typeof yg?.score === "number" ? yg.score : undefined,
    personalNotes: yg ? yg.notes : yp?.notes,
  };
}

export function getCurrentYearInTimezone(timezone: string): number {
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
    }).format(new Date());
    const parsed = Number.parseInt(formatted, 10);
    if (Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100) {
      return parsed;
    }
  } catch {
    // Fallback to local year if Intl timezone lookup is unavailable
  }
  return new Date().getFullYear();
}

export function SteamRankingsWorkspace({
  onGlobalRatingChanged,
}: SteamRankingsWorkspaceProps): React.JSX.Element {
  const initialCurrentYear = useMemo(
    () => getCurrentYearInTimezone(JOURNAL_TIMEZONE),
    [],
  );

  const [selectedYear, setSelectedYear] = useState<number>(initialCurrentYear);
  const [unrankedSort, setUnrankedSort] =
    useState<UnrankedTraySortMode>("most_played");
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);

  const journal = useSteamJournal(selectedYear, JOURNAL_TIMEZONE);

  const availableYears = useMemo(() => {
    const yearSet = new Set<number>([initialCurrentYear, ...journal.years]);
    if (selectedYear > 0) {
      yearSet.add(selectedYear);
    }
    return Array.from(yearSet)
      .filter((y) => y > 0)
      .sort((a, b) => b - a);
  }, [initialCurrentYear, journal.years, selectedYear]);

  const personalPlaytimeKnown = useMemo(() => {
    const map: Record<number, boolean> = {};
    for (const item of journal.catalog) {
      map[item.game.appid] = item.personalPlaytimeKnown;
    }
    return map;
  }, [journal.catalog]);

  const yearGameByAppId = useMemo(() => {
    const map = new Map<number, backend.SteamYearGame>();
    for (const entry of journal.yearGames) {
      map.set(entry.appid, entry);
    }
    return map;
  }, [journal.yearGames]);

  const yearPlayedByAppId = useMemo(() => {
    const map = new Map<number, backend.SteamYearPlayedGame>();
    for (const entry of journal.yearPlayedGames) {
      if (entry.appid > 0) {
        map.set(entry.appid, entry);
      }
    }
    return map;
  }, [journal.yearPlayedGames]);

  const eligibleAnnualAppIds = useMemo(() => {
    if (selectedYear === 0) {
      return undefined;
    }
    const ids = new Set<number>();
    for (const entry of journal.yearPlayedGames) {
      if (entry.appid > 0) {
        ids.add(entry.appid);
      }
    }
    for (const entry of journal.yearGames) {
      if (entry.appid > 0) {
        ids.add(entry.appid);
      }
    }
    return ids;
  }, [selectedYear, journal.yearPlayedGames, journal.yearGames]);

  const boardGames = useMemo<SteamGameInsight[]>(() => {
    const normalizedCatalog = journal.catalog.map((item) =>
      normalizeGameInsight(item.game),
    );
    if (selectedYear === 0) {
      return normalizedCatalog;
    }

    const seenAppIds = new Set<number>();
    const annualGames: SteamGameInsight[] = normalizedCatalog.map((game) => {
      seenAppIds.add(game.appid);
      const yg = yearGameByAppId.get(game.appid);
      const yp = yearPlayedByAppId.get(game.appid);
      const tier = yg
        ? toTierLevel(yg.tier)
        : yp
          ? toTierLevel(yp.tier)
          : undefined;
      return {
        ...game,
        playedSeconds: yp?.playedSeconds,
        lastPlayedAt: yp?.lastPlayedAt,
        personalTier: tier,
        personalScore: tier && typeof yg?.score === "number" ? yg.score : undefined,
        personalNotes: yg ? yg.notes : yp?.notes,
      };
    });

    for (const yg of journal.yearGames) {
      if (seenAppIds.has(yg.appid)) {
        continue;
      }
      seenAppIds.add(yg.appid);
      annualGames.push(
        buildAnnualFallbackGame(yg.appid, yg, yearPlayedByAppId.get(yg.appid)),
      );
    }

    for (const yp of journal.yearPlayedGames) {
      if (yp.appid <= 0 || seenAppIds.has(yp.appid)) {
        continue;
      }
      seenAppIds.add(yp.appid);
      annualGames.push(buildAnnualFallbackGame(yp.appid, undefined, yp));
    }

    return annualGames;
  }, [
    journal.catalog,
    journal.yearGames,
    journal.yearPlayedGames,
    selectedYear,
    yearGameByAppId,
    yearPlayedByAppId,
  ]);

  const handleSelectYear = useCallback((year: number) => {
    setSelectedYear(year);
    setPickerOpen(false);
  }, []);

  const handleSaveRating = useCallback(
    async (appid: number, tier: TierLevel, score: number, notes: string): Promise<void> => {
      await journal.saveRating(appid, tier, score, notes);
      if (selectedYear === 0) {
        await onGlobalRatingChanged();
      }
    },
    [journal, selectedYear, onGlobalRatingChanged],
  );

  const handleRemoveRating = useCallback(
    async (appid: number): Promise<void> => {
      await journal.removeRating(appid);
      if (selectedYear === 0) {
        await onGlobalRatingChanged();
      }
    },
    [journal, selectedYear, onGlobalRatingChanged],
  );

  const handleSaveNotes = useCallback(
    async (appid: number, notes: string): Promise<void> => {
      await journal.saveNotes(appid, notes);
      if (selectedYear === 0) {
        await onGlobalRatingChanged();
      }
    },
    [journal, selectedYear, onGlobalRatingChanged],
  );

  const handlePickerSelect = useCallback(
    async (appid: number): Promise<void> => {
      if (selectedYear > 0) {
        await journal.addGame(appid);
      }
      setPickerOpen(false);
    },
    [selectedYear, journal],
  );

  return (
    <div data-testid="steam-rankings-workspace" className="flex flex-col gap-4">
      <div className="bg-surface border border-border-subtle rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex items-center gap-1.5 overflow-x-auto flex-nowrap min-w-0 max-w-full"
          role="group"
          aria-label="Rankings Scope"
        >
          {[
            ...availableYears.map((yr) => ({ year: yr, label: String(yr), numeric: true })),
            { year: 0, label: "Global", numeric: false },
          ].map((option) => (
            <button
              key={option.year}
              type="button"
              aria-pressed={selectedYear === option.year}
              data-testid={`rankings-year-${option.year}`}
              onClick={() => handleSelectYear(option.year)}
              className={`shrink-0 px-3 py-1 text-xs font-medium rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                option.numeric ? "tabular-nums " : ""
              }${
                selectedYear === option.year
                  ? "bg-elevated border-accent/40 text-text-primary shadow-xs"
                  : "bg-base border-border-subtle text-text-muted hover:text-text-primary"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center gap-1 p-0.5 rounded-lg bg-base border border-border-subtle"
            role="group"
            aria-label="Sort unranked games"
          >
            {SORT_OPTIONS.map((option) => (
              <button
                key={option.mode}
                type="button"
                data-testid={`unranked-sort-${option.mode}`}
                aria-pressed={unrankedSort === option.mode}
                onClick={() => setUnrankedSort(option.mode)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  unrankedSort === option.mode
                    ? "bg-elevated text-text-primary shadow-xs"
                    : "text-text-muted hover:text-text-primary"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="rankings-add-game-btn"
            onClick={() => setPickerOpen(true)}
            className="btn btn-primary h-7 min-h-7 px-2.5 text-xs font-medium"
          >
            Add game
          </button>
        </div>
      </div>

      {journal.error && (
        <div
          role="alert"
          data-testid="rankings-workspace-error"
          className="px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
        >
          {journal.error}
        </div>
      )}

      {journal.loading ? (
        <div
          data-testid="rankings-workspace-loading"
          className="bg-surface border border-border-subtle rounded-xl p-6 flex flex-col gap-3 animate-pulse"
        >
          <div className="h-5 w-48 rounded bg-elevated" />
          <div className="h-24 w-full rounded bg-elevated" />
        </div>
      ) : (
        <TierListBoard
          key={`board-${selectedYear}`}
          games={boardGames}
          positions={journal.positions}
          personalPlaytimeKnown={personalPlaytimeKnown}
          eligibleAppIds={eligibleAnnualAppIds}
          onSaveRating={handleSaveRating}
          onRemoveRating={handleRemoveRating}
          onMoveGame={journal.moveGame}
          onSaveNotes={handleSaveNotes}
          scopeLabel={selectedYear === 0 ? "Global" : String(selectedYear)}
          isGlobalScope={selectedYear === 0}
          unrankedSort={unrankedSort}
          onUnrankedSortChange={setUnrankedSort}
          mutating={journal.mutating}
        />
      )}

      {pickerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add game"
          data-testid="rankings-picker-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl bg-surface border border-border-subtle p-4">
            <SteamTierGamePicker
              catalog={journal.catalog}
              onSelect={handlePickerSelect}
              onCatalogChanged={journal.reload}
              onClose={() => setPickerOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
