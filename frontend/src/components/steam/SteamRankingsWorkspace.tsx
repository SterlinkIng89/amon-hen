import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { backend } from "../../../wailsjs/go/models";
import {
  ConfirmSteamYearSuggestion,
  GetSteamYearSuggestions,
  UnlinkSteamYearEvidence,
  UpsertSteamBacklogItem,
  UpsertSteamYearGame,
} from "../../../wailsjs/go/backend/App";
import { useSteamJournal } from "../../hooks/useSteamJournal";
import {
  normalizeGameInsight,
  type BacklogStatus,
  type SteamGameInsight,
  type TierLevel,
} from "../../utils/steamInsightsUtils";
import { SteamFamilyPanel } from "./SteamFamilyPanel";
import { SteamFamilyCatalog } from "./SteamFamilyCatalog";
import { SteamTierGamePicker } from "./SteamTierGamePicker";
import { SteamYearSuggestions } from "./SteamYearSuggestions";
import { SteamYearPlayedList } from "./SteamYearPlayedList";
import { SteamPersonalTierView } from "./SteamPersonalTierView";
import { SteamTierInlineEditor } from "./SteamTierInlineEditor";
import { SteamYearCollageGrid } from "./SteamYearCollageGrid";
import {
  buildCatalogNameLookup,
  findUniqueCatalogAppIdByName,
  groupUnlinkedYouTubeSuggestions,
  type UnlinkedYouTubeGame,
} from "./steamYearCollageUtils";

export const JOURNAL_TIMEZONE = "America/Mexico_City";

export interface SteamRankingsWorkspaceProps {
  readonly onGlobalRatingChanged: () => Promise<void>;
}

type AnnualViewMode = "board" | "collage" | "list";

interface YearPromptState {
  readonly appid: number;
  readonly gameName: string;
  readonly targetYear: number;
  readonly mode: "family_catalog" | "another_year";
}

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

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return fallback;
}

export function SteamRankingsWorkspace({
  onGlobalRatingChanged,
}: SteamRankingsWorkspaceProps): React.JSX.Element {
  const initialCurrentYear = useMemo(
    () => getCurrentYearInTimezone(JOURNAL_TIMEZONE),
    [],
  );

  const [selectedYear, setSelectedYear] = useState<number>(0);
  const [viewMode, setViewMode] = useState<AnnualViewMode>("board");
  const [customYears, setCustomYears] = useState<readonly number[]>([]);
  const [familyOpen, setFamilyOpen] = useState<boolean>(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState<boolean>(false);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [globalEditorAppId, setGlobalEditorAppId] = useState<number | null>(null);
  const [yearPrompt, setYearPrompt] = useState<YearPromptState | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string>("");
  const [workspaceNotice, setWorkspaceNotice] = useState<string>("");
  const [promptBusy, setPromptBusy] = useState<boolean>(false);
  const [ytReviewCount, setYtReviewCount] = useState<number>(0);
  const [unlinkedYouTubeGames, setUnlinkedYouTubeGames] = useState<
    readonly UnlinkedYouTubeGame[]
  >([]);
  const [linkingYouTubeGame, setLinkingYouTubeGame] =
    useState<UnlinkedYouTubeGame | null>(null);
  const attemptedAutoConfirmRef = useRef<Set<string>>(new Set());
  const ytSyncSeqRef = useRef<number>(0);

  const journal = useSteamJournal(selectedYear, JOURNAL_TIMEZONE);
  const reloadJournal = journal.reload;
  const catalogNameLookup = useMemo(
    () => buildCatalogNameLookup(journal.catalog),
    [journal.catalog],
  );
  const catalogLookupRef = useRef(catalogNameLookup);
  catalogLookupRef.current = catalogNameLookup;

  const syncYearFromYouTube = useCallback(
    async (targetYear: number, reloadIfConfirmed: boolean): Promise<void> => {
      if (targetYear <= 0) {
        setYtReviewCount(0);
        setUnlinkedYouTubeGames([]);
        return;
      }
      const seq = ++ytSyncSeqRef.current;
      try {
        const suggestions = await GetSteamYearSuggestions(targetYear, JOURNAL_TIMEZONE);
        if (ytSyncSeqRef.current !== seq) {
          return;
        }
        const list = suggestions ?? [];
        const confirmedKeys = new Set<string>();
        const confirmQueue: Array<{
          source: backend.SteamYearSuggestion;
          appid: number;
          tag: string;
        }> = [];

        for (const s of list) {
          const reasons = s.reviewReasons ?? [];
          const isExactMatch =
            s.appid != null &&
            s.appid > 0 &&
            s.suggestedYear === targetYear &&
            reasons.length === 0;
          if (isExactMatch) {
            const attemptKey = `${targetYear}:${s.sourceKey}`;
            if (!attemptedAutoConfirmRef.current.has(attemptKey)) {
              confirmQueue.push({
                source: s,
                appid: s.appid as number,
                tag: s.tag,
              });
            }
            confirmedKeys.add(s.sourceKey);
          }
        }

        const groupedCandidates = groupUnlinkedYouTubeSuggestions(list, targetYear);
        const remainingUnlinked: UnlinkedYouTubeGame[] = [];

        for (const group of groupedCandidates) {
          const matchedAppId = findUniqueCatalogAppIdByName(
            group.displayName,
            catalogLookupRef.current,
          );
          const hasYearMatch = group.sources.some(
            (src) =>
              src.suggestedYear === targetYear ||
              (src.evidenceDate ?? "").startsWith(String(targetYear)),
          );
          if (matchedAppId && hasYearMatch) {
            let queuedOrConfirmed = false;
            for (const src of group.sources) {
              const attemptKey = `${targetYear}:${src.sourceKey}`;
              if (!attemptedAutoConfirmRef.current.has(attemptKey)) {
                confirmQueue.push({
                  source: src,
                  appid: matchedAppId,
                  tag: (src.tag || group.displayName).trim(),
                });
                queuedOrConfirmed = true;
              }
              confirmedKeys.add(src.sourceKey);
            }
            if (queuedOrConfirmed) {
              continue;
            }
          }
          remainingUnlinked.push(group);
        }

        let confirmedAny = false;
        for (const item of confirmQueue) {
          const attemptKey = `${targetYear}:${item.source.sourceKey}`;
          attemptedAutoConfirmRef.current.add(attemptKey);
          if (!item.tag) {
            continue;
          }
          try {
            await ConfirmSteamYearSuggestion(
              item.source.sourceKey,
              item.source.fingerprint,
              item.tag,
              item.appid,
              targetYear,
            );
            confirmedAny = true;
          } catch {
            // Skip entries that were previously removed by the user or had a conflict
          }
        }

        if (ytSyncSeqRef.current !== seq) {
          return;
        }
        const reviewNeeded = remainingUnlinked.reduce(
          (acc, g) => acc + g.sources.length,
          0,
        );
        setYtReviewCount(reviewNeeded);
        setUnlinkedYouTubeGames(remainingUnlinked);
        if (confirmedAny && reloadIfConfirmed) {
          await reloadJournal();
        }
      } catch {
        // Non-fatal: user can still open YouTube suggestions manually
      }
    },
    [reloadJournal],
  );

  useEffect(() => {
    if (selectedYear <= 0) {
      setYtReviewCount(0);
      setUnlinkedYouTubeGames([]);
      return;
    }
    if (journal.catalog.length === 0) {
      return;
    }
    void syncYearFromYouTube(selectedYear, true);
  }, [selectedYear, journal.catalog.length, syncYearFromYouTube]);

  const availableYears = useMemo(() => {
    const yearSet = new Set<number>([initialCurrentYear, ...journal.years, ...customYears]);
    if (selectedYear > 0) {
      yearSet.add(selectedYear);
    }
    return Array.from(yearSet)
      .filter((y) => y > 0)
      .sort((a, b) => b - a);
  }, [initialCurrentYear, journal.years, customYears, selectedYear]);

  const catalogByAppId = useMemo(() => {
    const map = new Map<number, backend.SteamTierCatalogItem>();
    for (const item of journal.catalog) {
      map.set(item.game.appid, item);
    }
    return map;
  }, [journal.catalog]);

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

  const annualCollageGames = useMemo<SteamGameInsight[]>(() => {
    if (!eligibleAnnualAppIds) {
      return [];
    }
    return boardGames.filter((g) => eligibleAnnualAppIds.has(g.appid));
  }, [boardGames, eligibleAnnualAppIds]);

  const globalEditorGame = useMemo(() => {
    if (selectedYear !== 0 || globalEditorAppId === null) {
      return null;
    }
    return boardGames.find((g) => g.appid === globalEditorAppId) ?? null;
  }, [selectedYear, globalEditorAppId, boardGames]);

  const handleSelectYear = useCallback((year: number) => {
    setSelectedYear(year);
    setGlobalEditorAppId(null);
    setYearPrompt(null);
    setWorkspaceError("");
    setWorkspaceNotice("");
    if (year === 0) {
      setViewMode("board");
      setSuggestionsOpen(false);
    }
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

  const handleUnlinkFromYear = useCallback(
    async (appid: number): Promise<void> => {
      if (selectedYear <= 0) {
        return;
      }
      await UnlinkSteamYearEvidence(selectedYear, appid);
      await journal.reload();
      await syncYearFromYouTube(selectedYear, false);
    },
    [selectedYear, journal, syncYearFromYouTube],
  );

  const handlePickerSelect = useCallback(
    async (appid: number): Promise<void> => {
      setWorkspaceError("");
      if (selectedYear === 0) {
        setGlobalEditorAppId(appid);
        setPickerOpen(false);
        return;
      }
      if (linkingYouTubeGame) {
        const targetLink = linkingYouTubeGame;
        for (const src of targetLink.sources) {
          const resolvedTag = (src.tag || targetLink.displayName).trim();
          if (!resolvedTag) {
            setWorkspaceError("Cannot link YouTube entry without a game tag.");
            return;
          }
          await ConfirmSteamYearSuggestion(
            src.sourceKey,
            src.fingerprint,
            resolvedTag,
            appid,
            selectedYear,
          );
        }
        setLinkingYouTubeGame(null);
        setPickerOpen(false);
        await journal.reload();
        await syncYearFromYouTube(selectedYear, false);
        setWorkspaceNotice(`Linked "${targetLink.displayName}" to ${selectedYear}.`);
        return;
      }
      await journal.addGame(appid);
      setPickerOpen(false);
    },
    [selectedYear, journal, linkingYouTubeGame, syncYearFromYouTube],
  );

  const handleAddToBacklogFromCatalog = useCallback(
    async (appid: number): Promise<void> => {
      setWorkspaceError("");
      setWorkspaceNotice("");
      const existing = catalogByAppId.get(appid);
      const status: BacklogStatus = existing
        ? (normalizeGameInsight(existing.game).backlogStatus ?? "up_next")
        : "up_next";
      const notes = existing?.game.backlogNotes || "";
      await UpsertSteamBacklogItem(appid, status, notes);
      await journal.reload();
      await onGlobalRatingChanged();
      setWorkspaceNotice(`Updated backlog entry for ${existing?.game.name ?? `App ${appid}`}.`);
    },
    [catalogByAppId, journal, onGlobalRatingChanged],
  );

  const addGameToExplicitYear = useCallback(
    async (targetYear: number, appid: number, gameName: string): Promise<void> => {
      if (!Number.isInteger(targetYear) || targetYear <= 0) {
        setWorkspaceError("Please select a valid calendar year.");
        return;
      }
      setPromptBusy(true);
      setWorkspaceError("");
      setWorkspaceNotice("");
      try {
        await UpsertSteamYearGame(targetYear, appid, "played", "");
        setCustomYears((prev) => (prev.includes(targetYear) ? prev : [...prev, targetYear]));
        setYearPrompt(null);
        if (selectedYear === targetYear) {
          await journal.reload();
        } else {
          setSelectedYear(targetYear);
        }
        setWorkspaceNotice(`Added ${gameName} to ${targetYear} as unrated.`);
      } catch (err: unknown) {
        setWorkspaceError(getErrorMessage(err, "Failed to add game to year"));
      } finally {
        setPromptBusy(false);
      }
    },
    [journal, selectedYear],
  );

  const handleAddToYearFromCatalog = useCallback(
    async (appid: number): Promise<void> => {
      const existing = catalogByAppId.get(appid);
      const gameName = existing?.game.name ?? `App ${appid}`;
      if (selectedYear === 0) {
        setYearPrompt({
          appid,
          gameName,
          targetYear: initialCurrentYear,
          mode: "family_catalog",
        });
        return;
      }
      await addGameToExplicitYear(selectedYear, appid, gameName);
    },
    [catalogByAppId, selectedYear, initialCurrentYear, addGameToExplicitYear],
  );

  const handleOpenAddToAnotherYear = useCallback(() => {
    const firstCatalogItem = journal.catalog[0];
    if (!firstCatalogItem) {
      setWorkspaceError("No games in catalog yet. Sync or add a game first.");
      return;
    }
    const defaultTargetYear =
      selectedYear > 0 ? selectedYear - 1 : initialCurrentYear;
    setYearPrompt({
      appid: firstCatalogItem.game.appid,
      gameName: firstCatalogItem.game.name,
      targetYear: defaultTargetYear > 2000 ? defaultTargetYear : initialCurrentYear,
      mode: "another_year",
    });
  }, [journal.catalog, selectedYear, initialCurrentYear]);

  const errorBanner = workspaceError || journal.error;

  return (
    <div data-testid="steam-rankings-workspace" className="flex flex-col gap-5">
      <div className="bg-surface border border-border-subtle rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Rankings Scope">
            <button
              type="button"
              data-testid="rankings-year-0"
              onClick={() => handleSelectYear(0)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                selectedYear === 0
                  ? "bg-elevated border-accent/40 text-text-primary shadow-xs"
                  : "bg-base border-border-subtle text-text-muted hover:text-text-primary"
              }`}
            >
              Global
            </button>
            {availableYears.map((yr) => (
              <button
                key={yr}
                type="button"
                data-testid={`rankings-year-${yr}`}
                onClick={() => handleSelectYear(yr)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border tabular-nums transition-colors ${
                  selectedYear === yr
                    ? "bg-elevated border-accent/40 text-text-primary shadow-xs"
                    : "bg-base border-border-subtle text-text-muted hover:text-text-primary"
                }`}
              >
                {yr}
              </button>
            ))}
            <button
              type="button"
              data-testid="rankings-add-another-year-btn"
              onClick={handleOpenAddToAnotherYear}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-dashed border-border-subtle text-text-muted hover:text-text-primary hover:border-accent/40 transition-colors"
            >
              Add to another year
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedYear > 0 && (
              <div
                className="flex items-center gap-1 p-0.5 rounded-lg bg-base border border-border-subtle"
                role="group"
                aria-label="Annual View Mode"
              >
                <button
                  type="button"
                  data-testid="rankings-view-board"
                  onClick={() => setViewMode("board")}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    viewMode === "board"
                      ? "bg-elevated text-text-primary shadow-xs"
                      : "text-text-muted hover:text-text-primary"
                  }`}
                >
                  Tier board
                </button>
                <button
                  type="button"
                  data-testid="rankings-view-collage"
                  onClick={() => setViewMode("collage")}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    viewMode === "collage"
                      ? "bg-elevated text-text-primary shadow-xs"
                      : "text-text-muted hover:text-text-primary"
                  }`}
                >
                  Collage
                </button>
                <button
                  type="button"
                  data-testid="rankings-view-list"
                  onClick={() => setViewMode("list")}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    viewMode === "list"
                      ? "bg-elevated text-text-primary shadow-xs"
                      : "text-text-muted hover:text-text-primary"
                  }`}
                >
                  Played list
                </button>
              </div>
            )}

            <button
              type="button"
              data-testid="rankings-add-game-btn"
              onClick={() => setPickerOpen(true)}
              className="btn btn-primary h-8 min-h-8 px-3 text-xs font-medium"
            >
              Add a game
            </button>

            {selectedYear > 0 && (
              <button
                type="button"
                data-testid="rankings-youtube-suggestions-btn"
                onClick={() => setSuggestionsOpen((prev) => !prev)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  suggestionsOpen
                    ? "bg-accent/15 border-accent/40 text-accent"
                    : "bg-base border-border-subtle text-text-muted hover:text-text-primary"
                }`}
              >
                {ytReviewCount > 0
                  ? `Find played games from YouTube (${ytReviewCount} to review)`
                  : "Find played games from YouTube"}
              </button>
            )}

            <button
              type="button"
              data-testid="rankings-family-toggle-btn"
              onClick={() => setFamilyOpen((prev) => !prev)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                familyOpen
                  ? "bg-accent/15 border-accent/40 text-accent"
                  : "bg-base border-border-subtle text-text-muted hover:text-text-primary"
              }`}
            >
              Family &amp; catalog
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
          <span>
            {selectedYear === 0
              ? "Global scope: lifetime personal ratings across your complete catalog."
              : `${selectedYear} annual scope: ${journal.yearGames.length} played entries in ${selectedYear}.`}
          </span>
          <span data-testid="rankings-timezone-help">
            Journal timezone: {JOURNAL_TIMEZONE} (date-only entries use local calendar year)
          </span>
        </div>
      </div>

      {errorBanner && (
        <div
          role="alert"
          data-testid="rankings-workspace-error"
          className="px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-2"
        >
          <span>{errorBanner}</span>
          {workspaceError && (
            <button
              type="button"
              onClick={() => setWorkspaceError("")}
              className="text-text-muted hover:text-text-primary"
              aria-label="Dismiss error"
            >
              ✕
            </button>
          )}
        </div>
      )}

      {workspaceNotice && (
        <div
          data-testid="rankings-workspace-notice"
          className="px-4 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between gap-2"
        >
          <span>{workspaceNotice}</span>
          <button
            type="button"
            onClick={() => setWorkspaceNotice("")}
            className="text-text-muted hover:text-text-primary"
            aria-label="Dismiss notice"
          >
            ✕
          </button>
        </div>
      )}

      {yearPrompt && (
        <div
          data-testid="rankings-year-prompt"
          className="bg-surface border border-accent/40 rounded-xl p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-text-primary">
              {yearPrompt.mode === "family_catalog"
                ? `Add "${yearPrompt.gameName}" to a specific year`
                : "Add game to another year (starts unrated)"}
            </h3>
            <button
              type="button"
              onClick={() => setYearPrompt(null)}
              className="text-xs text-text-muted hover:text-text-primary"
            >
              Cancel
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {yearPrompt.mode === "another_year" && (
              <label className="flex flex-col gap-1 text-xs text-text-muted min-w-[220px]">
                <span>Game</span>
                <select
                  data-testid="rankings-another-year-game-select"
                  value={yearPrompt.appid}
                  onChange={(e) => {
                    const nextAppId = Number.parseInt(e.target.value, 10);
                    const found = catalogByAppId.get(nextAppId);
                    setYearPrompt((prev) =>
                      prev
                        ? {
                            ...prev,
                            appid: nextAppId,
                            gameName: found?.game.name ?? `App ${nextAppId}`,
                          }
                        : null,
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-base border border-border-subtle text-text-primary text-xs"
                >
                  {journal.catalog.map((item) => (
                    <option key={item.game.appid} value={item.game.appid}>
                      {item.game.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1 text-xs text-text-muted">
              <span>Target year</span>
              <input
                type="number"
                min={2000}
                max={2100}
                data-testid="rankings-year-prompt-input"
                value={yearPrompt.targetYear}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  setYearPrompt((prev) =>
                    prev
                      ? { ...prev, targetYear: Number.isNaN(parsed) ? 0 : parsed }
                      : null,
                  );
                }}
                className="w-28 px-2.5 py-1.5 rounded-lg bg-base border border-border-subtle text-text-primary text-xs tabular-nums"
              />
            </label>
            <button
              type="button"
              disabled={promptBusy}
              data-testid="rankings-year-prompt-confirm"
              onClick={() =>
                void addGameToExplicitYear(
                  yearPrompt.targetYear,
                  yearPrompt.appid,
                  yearPrompt.gameName,
                )
              }
              className="btn btn-primary h-8 min-h-8 px-3 text-xs font-medium disabled:opacity-50"
            >
              {promptBusy ? "Adding..." : `Add to ${yearPrompt.targetYear || "year"}`}
            </button>
          </div>
        </div>
      )}

      {globalEditorGame && (
        <div data-testid="rankings-global-editor-wrapper">
          <SteamTierInlineEditor
            key={`${selectedYear}-${globalEditorGame.appid}`}
            game={globalEditorGame}
            pending={journal.mutating}
            onSave={(appid, tier, score, notes) => {
              void handleSaveRating(appid, tier, score, notes).then(() => {
                setGlobalEditorAppId(null);
              });
            }}
            onRemove={(appid) => {
              void handleRemoveRating(appid).then(() => {
                setGlobalEditorAppId(null);
              });
            }}
            onCancel={() => setGlobalEditorAppId(null)}
          />
        </div>
      )}

      {familyOpen && (
        <div data-testid="rankings-family-section" className="flex flex-col gap-4">
          <SteamFamilyPanel onCatalogChanged={journal.reload} />
          <SteamFamilyCatalog
            catalog={journal.catalog}
            onAddToBacklog={handleAddToBacklogFromCatalog}
            onAddToYear={handleAddToYearFromCatalog}
          />
        </div>
      )}

      {selectedYear > 0 && suggestionsOpen && (
        <div data-testid="rankings-suggestions-section">
          <SteamYearSuggestions
            year={selectedYear}
            timezone={JOURNAL_TIMEZONE}
            onChanged={async () => {
              await journal.reload();
              await syncYearFromYouTube(selectedYear, false);
            }}
          />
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
      ) : selectedYear > 0 && viewMode === "collage" ? (
        <SteamYearCollageGrid
          key={`collage-${selectedYear}`}
          year={selectedYear}
          games={annualCollageGames}
          positions={journal.positions}
          unlinkedYouTubeGames={unlinkedYouTubeGames}
          onSaveRating={handleSaveRating}
          onRemoveRating={handleRemoveRating}
          onMoveGame={journal.moveGame}
          onLinkYouTubeGame={(ytGame) => {
            setLinkingYouTubeGame(ytGame);
            setPickerOpen(true);
          }}
          onUnlinkFromYear={handleUnlinkFromYear}
          onOpenAddGame={() => {
            setLinkingYouTubeGame(null);
            setPickerOpen(true);
          }}
          pending={journal.mutating}
        />
      ) : selectedYear > 0 && viewMode === "list" ? (
        <SteamYearPlayedList
          key={`list-${selectedYear}`}
          year={selectedYear}
          games={journal.yearGames}
          catalog={journal.catalog}
          onChanged={async () => {
            await journal.reload();
            await syncYearFromYouTube(selectedYear, false);
          }}
        />
      ) : (
        <SteamPersonalTierView
          key={`board-${selectedYear}`}
          allGames={boardGames}
          positions={journal.positions}
          personalPlaytimeKnown={personalPlaytimeKnown}
          eligibleAppIds={eligibleAnnualAppIds}
          unlinkedYouTubeGames={selectedYear > 0 ? unlinkedYouTubeGames : undefined}
          onLinkYouTubeGame={(ytGame) => {
            setLinkingYouTubeGame(ytGame);
            setPickerOpen(true);
          }}
          onUnlinkFromYear={selectedYear > 0 ? handleUnlinkFromYear : undefined}
          onSaveRating={handleSaveRating}
          onRemoveRating={handleRemoveRating}
          onMoveGame={journal.moveGame}
        />
      )}

      {pickerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add a game"
          data-testid="rankings-picker-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl bg-surface border border-border-subtle p-4">
            <SteamTierGamePicker
              catalog={journal.catalog}
              onSelect={handlePickerSelect}
              onCatalogChanged={journal.reload}
              onClose={() => {
                setLinkingYouTubeGame(null);
                setPickerOpen(false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
