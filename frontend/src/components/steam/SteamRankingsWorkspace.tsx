import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { AlertCircle, Calendar, CheckCircle2, Copy, Globe, Plus, Smartphone, X } from "lucide-react";
import { backend } from "../../../wailsjs/go/models";
import { CopySteamYearRanksToGlobal } from "../../../wailsjs/go/backend/App";
import { getErrorMessage, useSteamJournal } from "../../hooks/useSteamJournal";
import {
  normalizeGameInsight,
  type SteamGameInsight,
  type TierLevel,
} from "../../utils/steamInsightsUtils";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import { SteamPortraitDialog } from "./SteamPortraitDialog";
import { SteamTierGamePicker } from "./SteamTierGamePicker";
import { TierListBoard } from "./TierListBoard";
import {
  formatHours,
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

type CopyToGlobalState =
  | { status: "idle" }
  | { status: "confirming" }
  | { status: "copying" }
  | { status: "success"; copied: number; skipped: number }
  | { status: "error"; message: string };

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
    headerUrl: appid > 0 ? `https://steamcdn-a.akamaihd.net/steam/apps/${appid}/header.jpg` : "",
    posterUrl: appid > 0 ? `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/library_600x900_2x.jpg` : "",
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
  const [portraitOpen, setPortraitOpen] = useState(false);
  const [copyState, setCopyState] = useState<CopyToGlobalState>({ status: "idle" });

  const mountedRef = useRef<boolean>(true);
  const activeYearRef = useRef<number>(selectedYear);
  activeYearRef.current = selectedYear;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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

  const hasAnnualRankedGames = useMemo(
    () => selectedYear > 0 && boardGames.some((game) => Boolean(game.personalTier)),
    [selectedYear, boardGames],
  );

  const scopeStats = useMemo(() => {
    let ranked = 0;
    let totalPlayed = 0;
    let totalHours = 0;

    for (const game of boardGames) {
      const isRanked = Boolean(game.personalTier && isTierLevel(game.personalTier));
      const isEligibleUnranked =
        !isRanked &&
        !game.isUtility &&
        (!eligibleAnnualAppIds || eligibleAnnualAppIds.has(game.appid));

      if (!isRanked && !isEligibleUnranked) {
        continue;
      }

      if (isRanked) {
        ranked += 1;
      }
      totalPlayed += 1;

      if (personalPlaytimeKnown[game.appid] === false) {
        continue;
      }

      if (selectedYear === 0) {
        if (game.playtimeHours > 0) {
          totalHours += game.playtimeHours;
        }
      } else if (game.playedSeconds && game.playedSeconds > 0) {
        totalHours += game.playedSeconds / 3600;
      }
    }

    return {
      ranked,
      totalPlayed,
      totalHours,
    };
  }, [boardGames, eligibleAnnualAppIds, personalPlaytimeKnown, selectedYear]);

  const scopeTitle = selectedYear === 0 ? "All-time ranking" : `${selectedYear} ranking`;
  const portraitDisabled =
    journal.loading ||
    journal.mutating ||
    copyState.status === "copying" ||
    scopeStats.ranked === 0;

  const handleSelectYear = useCallback((year: number) => {
    setSelectedYear(year);
    setPickerOpen(false);
    setPortraitOpen(false);
    setCopyState({ status: "idle" });
  }, []);

  const handleCopyToGlobal = useCallback(
    async (overwrite: boolean): Promise<void> => {
      const targetYear = selectedYear;
      if (targetYear <= 0) {
        return;
      }
      setCopyState({ status: "copying" });
      try {
        const result = await CopySteamYearRanksToGlobal(targetYear, overwrite);
        if (!mountedRef.current || activeYearRef.current !== targetYear) {
          return;
        }
        setCopyState({
          status: "success",
          copied: result?.copied ?? 0,
          skipped: result?.skipped ?? 0,
        });
        await onGlobalRatingChanged();
      } catch (err: unknown) {
        if (!mountedRef.current || activeYearRef.current !== targetYear) {
          return;
        }
        setCopyState({
          status: "error",
          message: getErrorMessage(err),
        });
      }
    },
    [selectedYear, onGlobalRatingChanged],
  );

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
    <div data-testid="steam-rankings-workspace" className="w-full min-w-0 flex flex-col gap-4">
      <div className="w-full min-w-0 bg-surface border border-border-subtle rounded-xl px-4 py-3 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <h2
              data-testid="rankings-scope-title"
              className="text-sm font-semibold text-text-primary tracking-tight tabular-nums"
            >
              {scopeTitle}
            </h2>
            <span
              data-testid="rankings-scope-badge"
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${
                selectedYear === 0
                  ? "border-info/30 bg-info/10 text-info"
                  : "border-accent/40 bg-accent/15 text-text-primary"
              }`}
            >
              {selectedYear === 0 ? (
                <Globe size={iconSizes.metadata} aria-hidden="true" />
              ) : (
                <Calendar size={iconSizes.metadata} aria-hidden="true" />
              )}
              <span>{selectedYear === 0 ? "Global scope" : "Annual scope"}</span>
            </span>
            <div className="flex items-center gap-2 text-xs text-text-muted tabular-nums">
              <span data-testid="rankings-scope-counts">
                {scopeStats.ranked} / {scopeStats.totalPlayed} ranked
              </span>
              <span aria-hidden="true">-</span>
              <span data-testid="rankings-scope-hours">
                {formatHours(scopeStats.totalHours)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <div
              className="flex items-center gap-1.5 overflow-x-auto flex-nowrap min-w-0 max-w-full py-1 px-0.5 scroll-px-1 custom-scrollbar"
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
                  className={`shrink-0 px-3 py-1 text-xs font-medium rounded-full border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                    option.numeric ? "tabular-nums " : ""
                  }${
                    selectedYear === option.year
                      ? "bg-accent/15 border-accent/40 text-text-primary"
                      : "bg-base border-border-subtle text-text-muted hover:text-text-primary hover:border-border-medium"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <Tooltip
              label={
                scopeStats.ranked === 0
                  ? "Rank at least one game to open portrait preview"
                  : "Open portrait preview"
              }
            >
              <button
                type="button"
                data-testid="rankings-portrait"
                aria-haspopup="dialog"
                aria-describedby={scopeStats.ranked === 0 ? "rankings-portrait-empty-hint" : undefined}
                disabled={portraitDisabled}
                onClick={() => setPortraitOpen(true)}
                className="inline-flex items-center gap-1.5 shrink-0 rounded-lg border border-border-medium bg-base px-2.5 py-1.5 text-xs font-medium text-text-primary transition-colors duration-150 motion-reduce:transition-none hover:bg-elevated active:bg-elevated/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
              >
                <Smartphone size={iconSizes.action} aria-hidden="true" />
                <span>Portrait preview</span>
              </button>
            </Tooltip>
            {scopeStats.ranked === 0 && (
              <span id="rankings-portrait-empty-hint" className="sr-only">
                Rank at least one game in this scope to enable portrait preview.
              </span>
            )}

            <Tooltip label={selectedYear === 0 ? "Add a game to Global rankings" : `Add a game to ${selectedYear} rankings`}>
              <button
                type="button"
                data-testid="rankings-add-game-btn"
                onClick={() => setPickerOpen(true)}
                className="btn btn-primary btn-sm shrink-0"
              >
                <Plus size={iconSizes.action} aria-hidden="true" />
                <span>Add game</span>
              </button>
            </Tooltip>
          </div>
        </div>

        <div
          data-testid="rankings-secondary-toolbar"
          className="pt-2.5 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2"
        >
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
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  unrankedSort === option.mode
                    ? "bg-accent/15 border-accent/40 text-text-primary"
                    : "border-transparent text-text-muted hover:text-text-primary"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          {hasAnnualRankedGames && (
            <Tooltip label={`Copy ${selectedYear} rankings to your Global tier list`}>
              <button
                type="button"
                data-testid="rankings-copy-to-global-btn"
                aria-expanded={copyState.status === "confirming"}
                disabled={journal.loading || journal.mutating || copyState.status === "copying"}
                onClick={() =>
                  setCopyState((prev) =>
                    prev.status === "confirming" ? { status: "idle" } : { status: "confirming" },
                  )
                }
                className="btn btn-ghost btn-sm"
              >
                <Copy size={iconSizes.action} aria-hidden="true" />
                <span>Copy ranks to Global</span>
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {selectedYear > 0 && (copyState.status === "confirming" || copyState.status === "copying") && (
        <div
          data-testid="rankings-copy-confirm"
          className="bg-surface border border-border-subtle rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="text-xs text-text-secondary tabular-nums">
            Copy {selectedYear} ranks to Global?
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="rankings-copy-keep-btn"
              disabled={copyState.status === "copying"}
              onClick={() => void handleCopyToGlobal(false)}
              className="btn btn-secondary btn-sm"
            >
              Keep existing Global ranks
            </button>
            <button
              type="button"
              data-testid="rankings-copy-replace-btn"
              disabled={copyState.status === "copying"}
              onClick={() => void handleCopyToGlobal(true)}
              className="btn btn-primary btn-sm"
            >
              Replace Global ranks
            </button>
            <button
              type="button"
              data-testid="rankings-copy-cancel-btn"
              disabled={copyState.status === "copying"}
              onClick={() => setCopyState({ status: "idle" })}
              className="btn btn-ghost btn-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {selectedYear > 0 && copyState.status === "success" && (
        <div
          role="status"
          data-testid="rankings-copy-success"
          className="px-4 py-2 rounded-lg bg-success/10 border border-success/30 text-xs text-success flex items-center justify-between gap-3 tabular-nums"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 size={iconSizes.metadata} aria-hidden="true" />
            <span>
              Copied {copyState.copied} {copyState.copied === 1 ? "rank" : "ranks"} to Global (
              {copyState.skipped} skipped).
            </span>
          </span>
          <Tooltip label="Dismiss notice">
            <button
              type="button"
              aria-label="Dismiss notice"
              onClick={() => setCopyState({ status: "idle" })}
              className="btn btn-ghost btn-sm px-1.5 text-success hover:text-success border-transparent bg-transparent"
            >
              <X size={iconSizes.metadata} aria-hidden="true" />
              <span>Dismiss</span>
            </button>
          </Tooltip>
        </div>
      )}

      {selectedYear > 0 && copyState.status === "error" && (
        <div
          role="alert"
          data-testid="rankings-copy-error"
          className="px-4 py-2.5 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle size={iconSizes.metadata} aria-hidden="true" />
            <span>Failed to copy ranks to Global: {copyState.message}</span>
          </span>
          <Tooltip label="Dismiss error">
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setCopyState({ status: "idle" })}
              className="btn btn-ghost btn-sm px-1.5 text-destructive hover:text-destructive border-transparent bg-transparent"
            >
              <X size={iconSizes.metadata} aria-hidden="true" />
              <span>Dismiss</span>
            </button>
          </Tooltip>
        </div>
      )}

      {journal.error && (
        <div
          role="alert"
          data-testid="rankings-workspace-error"
          className="px-4 py-2.5 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center gap-2"
        >
          <AlertCircle size={iconSizes.metadata} aria-hidden="true" />
          <span>{journal.error}</span>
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

      {portraitOpen && (
        <SteamPortraitDialog
          games={boardGames}
          positions={journal.positions}
          personalPlaytimeKnown={personalPlaytimeKnown}
          year={selectedYear}
          onClose={() => setPortraitOpen(false)}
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
