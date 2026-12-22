import { useState, useEffect, useMemo } from "react";
import { GetChannelAnalytics } from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import {
  HistoricalVideo,
  filterHistoricalVideos,
  extractGameName,
  normalizeGameKey,
  parseDurationToHours,
  buildDailyGameBreakdown,
  buildMonthlyGameBreakdown,
  AdvancedFiltersInput,
} from "../../utils/gameStats";
import {
  buildMonthStints,
  buildYearStints,
  GameStint,
} from "../../utils/gameTimeline";
import {
  formatPlaytimeHoursMinutes,
  extractTitleDate,
} from "../../utils/videoUtils";
import { PlaytimeToolbar } from "./PlaytimeToolbar";
import { PlaytimeStackedChart } from "./PlaytimeStackedChart";
import { TopGamesList } from "./TopGamesList";
import { TopGameHighlight } from "./TopGameHighlight";
import { GamingTimelineStrip } from "./GamingTimelineStrip";

type ViewMode = "month" | "year";

interface GameStat {
  game: string;
  hours: number;
}

export interface MostPlayedGamesProps {
  readonly filters?: AdvancedFiltersInput;
  readonly globalYear?: string;
  readonly selectedDate?: string | null;
}

export default function MostPlayedGames({
  filters,
  globalYear,
  selectedDate,
}: MostPlayedGamesProps) {
  const [videos, setVideos] = useState<HistoricalVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [viewMode, setViewMode] = useState<ViewMode>("month");
  const [selectedYear, setSelectedYear] = useState<string>("");
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>("");
  const [selectedGameName, setSelectedGameName] = useState<string | null>(null);
  const [selectedStintId, setSelectedStintId] = useState<string | null>(null);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);

  // 1. Fetch historical videos from backend
  useEffect(() => {
    let mounted = true;
    const loadAnalytics = () => {
      setLoading(true);
      GetChannelAnalytics()
        .then((res: unknown) => {
          const typedRes = res as { allHistoricalVideos?: HistoricalVideo[] };
          if (mounted && typedRes && typedRes.allHistoricalVideos) {
            setVideos(typedRes.allHistoricalVideos);
          }
        })
        .catch((err: Error) => {
          if (mounted) setError(err?.message || "Failed to load historical data");
        })
        .finally(() => {
          if (mounted) setLoading(false);
        });
    };

    loadAnalytics();

    const unsub1 = EventsOn("youtube:sync-done", loadAnalytics);
    const unsub2 = EventsOn("youtube:done", loadAnalytics);

    return () => {
      mounted = false;
      unsub1();
      unsub2();
    };
  }, []);

  // 2. Filter historical videos based on AdvancedFilters
  const filteredVideos = useMemo(() => {
    return filterHistoricalVideos(videos, filters);
  }, [videos, filters]);

  // 3. Compute available years, totals, and monthly activity
  const stats = useMemo(() => {
    if (!filteredVideos || filteredVideos.length === 0) return null;

    const yearlyStats: Record<string, Record<string, number>> = {};
    const monthlyStats: Record<string, Record<string, number>> = {};
    const displayNames: Record<string, string> = {};
    const monthsWithDataSet = new Set<string>();

    filteredVideos.forEach((v) => {
      const titleDate = extractTitleDate(v.title);
      const pubDate =
        titleDate ||
        (v.published && v.published.length >= 10
          ? v.published.substring(0, 10)
          : "");
      if (!pubDate) return;

      const g = extractGameName(v.title, v.gameTag);
      if (!g) return;

      const norm = normalizeGameKey(g);
      if (!norm) return;

      if (!displayNames[norm]) displayNames[norm] = g;
      const year = pubDate.substring(0, 4);
      const monthKey = pubDate.substring(0, 7);

      const hours = parseDurationToHours(v.duration);
      if (hours <= 0) return;

      monthsWithDataSet.add(monthKey);

      if (!yearlyStats[year]) yearlyStats[year] = {};
      yearlyStats[year][norm] = (yearlyStats[year][norm] || 0) + hours;

      if (!monthlyStats[monthKey]) monthlyStats[monthKey] = {};
      monthlyStats[monthKey][norm] =
        (monthlyStats[monthKey][norm] || 0) + hours;
    });

    const sortGames = (map: Record<string, number>): GameStat[] => {
      return Object.entries(map)
        .sort(([, a], [, b]) => b - a)
        .map(([g, h]) => ({ game: displayNames[g] || g, hours: h }));
    };

    const years = Object.keys(yearlyStats).sort((a, b) => b.localeCompare(a));
    const yearlyGames: Record<string, GameStat[]> = {};
    years.forEach((y) => {
      yearlyGames[y] = sortGames(yearlyStats[y]);
    });

    const monthlyGames: Record<string, GameStat[]> = {};
    Object.keys(monthlyStats).forEach((mKey) => {
      monthlyGames[mKey] = sortGames(monthlyStats[mKey]);
    });

    return {
      years,
      yearlyGames,
      monthlyGames,
      monthsWithDataSet,
    };
  }, [filteredVideos]);

  // 4. Default selections on initial load
  useEffect(() => {
    if (stats && stats.years.length > 0 && !selectedYear) {
      const latestYear = stats.years[0];
      setSelectedYear(latestYear);

      if (!selectedMonthKey) {
        // Find most recent month with data in this year
        const availableInYear = Array.from(stats.monthsWithDataSet)
          .filter((k) => k.startsWith(latestYear))
          .sort();
        const latestMonth =
          availableInYear[availableInYear.length - 1] || `${latestYear}-01`;
        setSelectedMonthKey(latestMonth);
      }
    }
  }, [stats, selectedYear, selectedMonthKey]);

  // 5. Synchronize with globalYear if passed from StatsPage
  useEffect(() => {
    if (
      globalYear &&
      globalYear !== "All" &&
      stats?.years.includes(globalYear)
    ) {
      setSelectedYear(globalYear);
      setViewMode("month");
      const availableInYear = Array.from(stats.monthsWithDataSet)
        .filter((k) => k.startsWith(globalYear))
        .sort();
      const latestMonth =
        availableInYear[availableInYear.length - 1] || `${globalYear}-01`;
      setSelectedMonthKey(latestMonth);
    }
  }, [globalYear, stats]);

  // 5b. Synchronize with selectedDate from calendar heatmap
  useEffect(() => {
    if (!selectedDate || selectedDate.length < 10) {
      setSelectedDayKey(null);
      return;
    }

    const targetYear = selectedDate.substring(0, 4);
    const targetMonthKey = selectedDate.substring(0, 7);

    setViewMode("month");
    setSelectedYear(targetYear);
    setSelectedMonthKey(targetMonthKey);
    setSelectedDayKey(selectedDate);
    setSelectedStintId(null);
    setSelectedGameName(null);
  }, [selectedDate]);

  // 6. Handle Year change from toolbar
  const handleYearChange = (year: string) => {
    setSelectedYear(year);
    setSelectedDayKey(null);
    setSelectedStintId(null);
    if (stats) {
      const availableInYear = Array.from(stats.monthsWithDataSet)
        .filter((k) => k.startsWith(year))
        .sort();
      const latestMonth =
        availableInYear[availableInYear.length - 1] || `${year}-01`;
      setSelectedMonthKey(latestMonth);
    }
  };

  // 7. Compute chart breakdowns for currently selected year/month
  const dailyBreakdown = useMemo(() => {
    if (!selectedMonthKey) return [];
    return buildDailyGameBreakdown(filteredVideos, selectedYear, selectedMonthKey);
  }, [filteredVideos, selectedYear, selectedMonthKey]);

  const monthlyBreakdown = useMemo(() => {
    if (!selectedYear) return [];
    return buildMonthlyGameBreakdown(filteredVideos, selectedYear);
  }, [filteredVideos, selectedYear]);

  // 8. Stints for the timeline (monthly or yearly)
  const timelineStints = useMemo(() => {
    if (viewMode === "year") {
      if (!selectedYear) return [];
      return buildYearStints(filteredVideos, selectedYear);
    }
    if (!selectedMonthKey) return [];
    return buildMonthStints(filteredVideos, selectedMonthKey);
  }, [filteredVideos, selectedMonthKey, selectedYear, viewMode]);

  // 9. Games to display in the leaderboard/list
  const gamesToDisplay: GameStat[] = useMemo(() => {
    if (!stats) return [];
    if (viewMode === "year") {
      return stats.yearlyGames[selectedYear] || [];
    }
    return stats.monthlyGames[selectedMonthKey] || [];
  }, [stats, viewMode, selectedYear, selectedMonthKey]);

  const topGameNames = useMemo(() => {
    return gamesToDisplay.map((g) => g.game);
  }, [gamesToDisplay]);

  const maxGameHours =
    gamesToDisplay.length > 0 ? gamesToDisplay[0].hours : 1;

  const selectedIndex = gamesToDisplay.findIndex(
    (g) => g.game === selectedGameName,
  );
  const activeIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const activeGame = gamesToDisplay[activeIndex];

  // List title
  const listTitle = useMemo(() => {
    if (viewMode === "year") {
      return `Top games of ${selectedYear}`;
    }
    if (!selectedMonthKey || !selectedMonthKey.includes("-")) {
      return "Top games of the month";
    }
    const parts = selectedMonthKey.split("-");
    const y = parts[0] || selectedYear;
    const m = parseInt(parts[1] || "1", 10) - 1;
    const date = new Date(parseInt(y, 10), m, 1);
    const monthName = isNaN(date.getTime())
      ? ""
      : date.toLocaleString("en-US", { month: "long" });
    return monthName ? `Top games in ${monthName} ${y}` : "Top games of the month";
  }, [viewMode, selectedYear, selectedMonthKey]);

  // Period summary metrics for header KPI pills
  const periodSummary = useMemo(() => {
    const totalHours = gamesToDisplay.reduce((acc, g) => acc + g.hours, 0);
    const activeCount =
      viewMode === "month"
        ? dailyBreakdown.filter((d) => d.totalHours > 0).length
        : monthlyBreakdown.filter((m) => m.totalHours > 0).length;
    const totalUnits = viewMode === "month" ? dailyBreakdown.length : 12;
    const unitLabel = viewMode === "month" ? "active days" : "active months";
    const gamesCount = gamesToDisplay.length;

    return {
      totalHours,
      activeCount,
      totalUnits,
      unitLabel,
      gamesCount,
    };
  }, [gamesToDisplay, dailyBreakdown, monthlyBreakdown, viewMode]);

  // Active days count for the currently highlighted game
  const activeGameDays = useMemo(() => {
    if (!activeGame) return 0;
    if (viewMode === "month") {
      return dailyBreakdown.filter(
        (d) => (d.byGame[activeGame.game] ?? 0) > 0,
      ).length;
    }
    const targetNorm = normalizeGameKey(activeGame.game);
    const uniqueDays = new Set<string>();
    filteredVideos.forEach((v) => {
      const titleDate = extractTitleDate(v.title);
      const pubDate =
        titleDate ||
        (v.published && v.published.length >= 10
          ? v.published.substring(0, 10)
          : "");
      if (!pubDate || !pubDate.startsWith(selectedYear)) return;
      const g = extractGameName(v.title, v.gameTag);
      if (g && normalizeGameKey(g) === targetNorm) {
        uniqueDays.add(pubDate);
      }
    });
    return uniqueDays.size;
  }, [activeGame, viewMode, dailyBreakdown, filteredVideos, selectedYear]);

  const handleBarSelect = (key: string) => {
    if (viewMode === "year") {
      setSelectedMonthKey(key);
      setSelectedDayKey(null);
      setViewMode("month");
      return;
    }

    const dayEntry = dailyBreakdown.find((d) => d.date === key);
    if (!dayEntry || dayEntry.totalHours <= 0) return;

    if (selectedDayKey === key) {
      setSelectedDayKey(null);
      setSelectedStintId(null);
      setSelectedGameName(null);
      return;
    }

    setSelectedDayKey(key);

    const matchingStint = timelineStints.find(
      (s) => s.startDate <= key && key <= s.endDate,
    );
    setSelectedStintId(matchingStint?.id ?? null);

    const dominantGame = Object.entries(dayEntry.byGame).sort(
      ([, a], [, b]) => b - a,
    )[0]?.[0];
    if (dominantGame) {
      setSelectedGameName(dominantGame);
    }
  };

  const handleStintSelect = (stint: GameStint, activeGameName?: string) => {
    if (selectedStintId === stint.id) {
      setSelectedStintId(null);
      setSelectedGameName(null);
      return;
    }
    setSelectedStintId(stint.id);
    if (
      selectedDayKey &&
      (selectedDayKey < stint.startDate || selectedDayKey > stint.endDate)
    ) {
      setSelectedDayKey(null);
    }
    const targetGame = activeGameName || stint.games[0]?.game;
    if (targetGame) {
      setSelectedGameName(targetGame);
    }
  };

  const handleGameSelect = (game: string | null) => {
    setSelectedGameName((prev) => (prev === game ? null : game));
    setSelectedStintId(null);
    setSelectedDayKey(null);
  };

  if (loading) {
    return (
      <div className="w-full min-w-0">
        <div
          role="status"
          aria-live="polite"
          aria-label="Loading playtime data"
          className="bg-elevated/30 border border-border-subtle rounded-xl p-4 sm:p-6 flex flex-col gap-6 animate-pulse motion-reduce:animate-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="h-6 w-48 bg-surface rounded-md" />
            <div className="h-8 w-64 bg-surface rounded-lg" />
          </div>
          <div className="h-44 bg-surface/60 rounded-lg border border-border-subtle" />
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] min-[2200px]:grid-cols-[minmax(460px,640px)_minmax(0,1fr)] gap-6">
            <div className="h-56 bg-surface/50 rounded-xl border border-border-subtle" />
            <div className="h-56 bg-surface/40 rounded-xl border border-border-subtle" />
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full min-w-0">
        <div
          role="alert"
          className="bg-elevated/30 border border-destructive/40 rounded-xl p-4 sm:p-6 flex flex-col gap-2"
        >
          <h3 className="text-sm font-semibold text-destructive">
            Error loading playtime data
          </h3>
          <p className="text-xs text-text-secondary max-w-2xl">{error}</p>
        </div>
      </div>
    );
  }

  if (!stats || stats.years.length === 0) {
    return (
      <div className="w-full min-w-0">
        <div className="bg-elevated/30 border border-border-subtle rounded-xl p-4 sm:p-6 flex flex-col items-center justify-center py-12 gap-2 text-center">
          <p className="text-sm font-medium text-text-secondary">
            No recorded gameplay activity found
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 flex flex-col gap-4">
      <div className="bg-elevated/30 border border-border-subtle rounded-xl p-4 sm:p-6 flex flex-col gap-6 relative min-w-0 shadow-sm">
        {/* Header, Playtime Toolbar & Summary Pills */}
        <div className="flex flex-wrap items-center justify-between gap-4 min-w-0">
          <div className="flex flex-wrap items-center gap-4 min-w-0">
            <h2 className="text-base font-bold text-text-primary tracking-tight shrink-0">
              Playtime by game
            </h2>

            <PlaytimeToolbar
              viewMode={viewMode}
              onViewModeChange={(mode) => {
                setViewMode(mode);
                setSelectedDayKey(null);
                setSelectedStintId(null);
              }}
              years={stats.years}
              selectedYear={selectedYear}
              onYearSelect={handleYearChange}
              selectedMonthKey={selectedMonthKey}
              onMonthSelect={(monthKey) => {
                setSelectedMonthKey(monthKey);
                setSelectedDayKey(null);
                setSelectedStintId(null);
              }}
              monthsWithData={stats.monthsWithDataSet}
            />
          </div>

          {/* Period Summary KPI Pills */}
          <div className="ml-auto flex flex-wrap items-center gap-2 shrink-0">
            <div className="px-2.5 py-1 rounded-md bg-surface border border-border-subtle text-xs text-text-secondary tabular-nums whitespace-nowrap">
              <strong className="text-text-primary font-semibold">
                {formatPlaytimeHoursMinutes(periodSummary.totalHours)}
              </strong>{" "}
              total
            </div>
            <div className="px-2.5 py-1 rounded-md bg-surface border border-border-subtle text-xs text-text-secondary tabular-nums whitespace-nowrap">
              <strong className="text-text-primary font-semibold">
                {periodSummary.activeCount}
              </strong>
              /{periodSummary.totalUnits} {periodSummary.unitLabel}
            </div>
            <div className="px-2.5 py-1 rounded-md bg-surface border border-border-subtle text-xs text-text-secondary tabular-nums whitespace-nowrap">
              <strong className="text-text-primary font-semibold">
                {periodSummary.gamesCount}
              </strong>{" "}
              {periodSummary.gamesCount === 1 ? "game" : "games"}
            </div>
          </div>
        </div>

        {/* Stacked Chart (Daily in month view, Monthly in year view) */}
        <PlaytimeStackedChart
          viewMode={viewMode}
          dailyData={dailyBreakdown}
          monthlyData={monthlyBreakdown}
          topGames={topGameNames}
          selectedKey={viewMode === "month" ? (selectedDayKey ?? "") : selectedYear}
          selectedGame={selectedGameName}
          onSelectGame={handleGameSelect}
          onSelectKey={handleBarSelect}
        />

        <div className="h-px w-full bg-border-subtle my-1" />

        {/* Grouped Top Games (bounded on ultrawide) and fluid Timeline with vertical hairline divider */}
        <div
          data-testid="playtime-breakdown-grid"
          className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] min-[2200px]:grid-cols-[minmax(460px,640px)_minmax(0,1fr)] gap-6 items-start min-w-0"
        >
          {/* Top Games Section: Highlight + List */}
          <div className="flex flex-col sm:flex-row gap-5 items-start w-full min-w-0 lg:pr-6 lg:border-r lg:border-border-subtle">
            <div className="w-full sm:w-[160px] xl:w-[175px] shrink-0 flex flex-col gap-2.5 sm:sticky sm:top-4">
              <h3 className="text-xs font-semibold text-text-secondary tabular-nums truncate">
                {activeIndex === 0
                  ? `#1 Game of the ${viewMode === "year" ? "year" : "month"}`
                  : `Selected (#${activeIndex + 1})`}
              </h3>
              {gamesToDisplay.length > 0 && activeGame ? (
                <TopGameHighlight
                  key={activeGame.game}
                  game={activeGame}
                  rank={activeIndex + 1}
                  totalPeriodHours={periodSummary.totalHours}
                  activeDays={activeGameDays}
                  periodLabel={viewMode}
                />
              ) : (
                <div className="bg-surface/50 rounded-xl aspect-[2/3] border border-border-subtle flex items-center justify-center p-3 text-center text-text-secondary text-xs">
                  No game to highlight
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 w-full flex flex-col gap-2.5">
              <TopGamesList
                games={gamesToDisplay}
                selectedGameName={selectedGameName}
                onSelectGame={handleGameSelect}
                maxHours={maxGameHours}
                listTitle={listTitle}
              />
            </div>
          </div>

          {/* Timeline Section (60% width) */}
          <div className="min-w-0 flex flex-col gap-2.5 w-full">
            <GamingTimelineStrip
              title={viewMode === "year" ? "Yearly timeline" : "Monthly timeline"}
              stints={timelineStints}
              selectedStintId={selectedStintId}
              selectedGameName={selectedGameName}
              onSelectStint={handleStintSelect}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
