import React, { useState, useMemo, useEffect } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { iconSizes } from "../ui/iconSizes";
import { Tooltip } from "../ui/Tooltip";
import { getGameColor } from "../../utils/tagColors";
import type { GroupRatingStatsMap, GroupRatingStat } from "../../utils/steamInsightsUtils";

export type StudioGenreTab = "developers" | "publishers" | "genres" | "features";
export type StudioSortMode = "hours" | "games" | "avg" | "rating";

export interface SteamStudioStatItem {
  readonly name: string;
  readonly totalHours: number;
  readonly gamesCount: number;
  readonly playedCount?: number;
  readonly avgHours?: number;
}

export interface SteamTagStatItem {
  readonly tag: string;
  readonly category?: string;
  readonly totalHours: number;
  readonly gamesCount: number;
  readonly avgHours?: number;
}

export interface SelectedGroupFilter {
  readonly type: StudioGenreTab;
  readonly name: string;
}

export interface SteamStudioGenrePanelProps {
  readonly developers: readonly SteamStudioStatItem[];
  readonly publishers: readonly SteamStudioStatItem[];
  readonly tags: readonly SteamTagStatItem[];
  readonly sortBy: StudioSortMode;
  readonly onSortChange: (sort: StudioSortMode) => void;
  readonly selectedGroup: SelectedGroupFilter | null;
  readonly onSelectGroup: (group: SelectedGroupFilter | null) => void;
  readonly ratingStatsMap?: GroupRatingStatsMap;
  readonly collapsed?: boolean;
  readonly onToggleCollapse?: () => void;
}

interface NormalizedStatItem {
  readonly name: string;
  readonly totalHours: number;
  readonly gamesCount: number;
  readonly avgHours: number;
  readonly avgScore: number;
  readonly ratedCount: number;
}

interface TabOption {
  readonly key: StudioGenreTab;
  readonly label: string;
  readonly testId: string;
}

const TAB_OPTIONS: readonly TabOption[] = [
  { key: "developers", label: "Developers", testId: "tab-developers" },
  { key: "publishers", label: "Publishers", testId: "tab-publishers" },
  { key: "genres", label: "Genres", testId: "tab-genres" },
  { key: "features", label: "Features", testId: "tab-features" },
];

const SORT_OPTIONS: readonly { key: StudioSortMode; label: string; testId: string }[] = [
  { key: "hours", label: "Hours", testId: "sort-hours" },
  { key: "games", label: "Games", testId: "sort-games" },
  { key: "avg", label: "Avg h/g", testId: "sort-avg" },
  { key: "rating", label: "★ Score", testId: "sort-rating" },
];

const PAGE_SIZE = 25;

function toNormalizedItem(
  name: string,
  totalHours: number,
  gamesCount: number,
  avgHours?: number,
  ratingStat?: GroupRatingStat
): NormalizedStatItem {
  return {
    name,
    totalHours,
    gamesCount,
    avgHours: avgHours ?? (gamesCount > 0 ? totalHours / gamesCount : 0),
    avgScore: ratingStat?.avgScore ?? 0,
    ratedCount: ratingStat?.ratedCount ?? 0,
  };
}

function formatHours(hours: number): string {
  if (hours >= 1000) {
    return `${hours.toLocaleString()}h`;
  }
  return `${hours}h`;
}

function getMetricLabels(
  item: NormalizedStatItem,
  sortBy: StudioSortMode
): { primary: string; secondary: string } {
  if (sortBy === "games") {
    return {
      primary: `${item.gamesCount} ${item.gamesCount === 1 ? "game" : "games"}`,
      secondary: formatHours(item.totalHours),
    };
  }
  if (sortBy === "avg") {
    return {
      primary: `${item.avgHours.toFixed(1)}h/g`,
      secondary: formatHours(item.totalHours),
    };
  }
  if (sortBy === "rating") {
    return {
      primary: item.ratedCount > 0 ? `★ ${item.avgScore.toFixed(1)}` : "Unrated",
      secondary: formatHours(item.totalHours),
    };
  }
  return {
    primary: formatHours(item.totalHours),
    secondary: `${item.gamesCount}g`,
  };
}

export function SteamStudioGenrePanel({
  developers,
  publishers,
  tags,
  sortBy,
  onSortChange,
  selectedGroup,
  onSelectGroup,
  ratingStatsMap,
  collapsed = false,
  onToggleCollapse,
}: SteamStudioGenrePanelProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<StudioGenreTab>(
    selectedGroup ? selectedGroup.type : "developers"
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    if (selectedGroup) {
      setActiveTab(selectedGroup.type);
    }
  }, [selectedGroup]);

  const handleTabChange = (tab: StudioGenreTab): void => {
    setActiveTab(tab);
    setVisibleCount(PAGE_SIZE);
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    setSearchQuery(e.target.value);
    setVisibleCount(PAGE_SIZE);
  };

  const rawTabItems: readonly NormalizedStatItem[] = useMemo(() => {
    if (activeTab === "developers") {
      const devMap = ratingStatsMap?.developers;
      return developers.map((d) =>
        toNormalizedItem(d.name, d.totalHours, d.gamesCount, d.avgHours, devMap?.[d.name.toLowerCase()])
      );
    }
    if (activeTab === "publishers") {
      const pubMap = ratingStatsMap?.publishers;
      return publishers.map((p) =>
        toNormalizedItem(p.name, p.totalHours, p.gamesCount, p.avgHours, pubMap?.[p.name.toLowerCase()])
      );
    }

    const isFeature = activeTab === "features";
    const tagMap = ratingStatsMap?.tags;
    return tags
      .filter((t) => (t.category === "feature") === isFeature)
      .map((t) =>
        toNormalizedItem(t.tag, t.totalHours, t.gamesCount, t.avgHours, tagMap?.[t.tag.toLowerCase()])
      );
  }, [activeTab, developers, publishers, tags, ratingStatsMap]);

  const filteredAndSortedItems: readonly NormalizedStatItem[] = useMemo(() => {
    const trimmed = searchQuery.trim().toLowerCase();
    const filtered = trimmed
      ? rawTabItems.filter((item) => item.name.toLowerCase().includes(trimmed))
      : rawTabItems;

    return [...filtered].sort((a, b) => {
      if (sortBy === "hours") {
        return b.totalHours - a.totalHours || b.gamesCount - a.gamesCount || a.name.localeCompare(b.name);
      }
      if (sortBy === "games") {
        return b.gamesCount - a.gamesCount || b.totalHours - a.totalHours || a.name.localeCompare(b.name);
      }
      if (sortBy === "avg") {
        return b.avgHours - a.avgHours || b.totalHours - a.totalHours || a.name.localeCompare(b.name);
      }
      const aScore = a.ratedCount > 0 ? a.avgScore : -1;
      const bScore = b.ratedCount > 0 ? b.avgScore : -1;
      return bScore - aScore || b.totalHours - a.totalHours || a.name.localeCompare(b.name);
    });
  }, [rawTabItems, searchQuery, sortBy]);

  const maxMetricValue = useMemo(() => {
    if (filteredAndSortedItems.length === 0) return 1;
    if (sortBy === "hours") {
      return Math.max(...filteredAndSortedItems.map((i) => i.totalHours), 1);
    }
    if (sortBy === "games") {
      return Math.max(...filteredAndSortedItems.map((i) => i.gamesCount), 1);
    }
    if (sortBy === "avg") {
      return Math.max(...filteredAndSortedItems.map((i) => i.avgHours), 1);
    }
    return 10;
  }, [filteredAndSortedItems, sortBy]);

  const visibleItems = filteredAndSortedItems.slice(0, visibleCount);
  const hasMore = filteredAndSortedItems.length > visibleCount;

  const handleRowClick = (name: string): void => {
    const isCurrentlySelected =
      selectedGroup !== null &&
      selectedGroup.type === activeTab &&
      selectedGroup.name.toLowerCase() === name.toLowerCase();

    if (isCurrentlySelected) {
      onSelectGroup(null);
    } else {
      onSelectGroup({ type: activeTab, name });
    }
  };

  if (collapsed) {
    return (
      <div
        data-testid="studio-genre-rail-collapsed"
        className="bg-elevated/30 border border-border-subtle rounded-xl px-1.5 py-2 flex flex-col items-center gap-3 h-full"
      >
        {onToggleCollapse && (
          <Tooltip label="Expand studio and genre panel">
            <button
              type="button"
              data-testid="rail-toggle-btn"
              aria-label="Expand studio and genre panel"
              aria-expanded={false}
              onClick={onToggleCollapse}
              className="btn btn-sm btn-secondary w-8 h-8 p-0"
            >
              <ChevronRight size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
        {selectedGroup && (
          <Tooltip label={`Clear filter: ${selectedGroup.name}`}>
            <button
              type="button"
              data-testid="rail-collapsed-clear-group"
              aria-label={`Clear filter: ${selectedGroup.name}`}
              onClick={() => onSelectGroup(null)}
              className="w-8 h-8 rounded-lg flex items-center justify-center bg-accent/15 border border-accent/50 text-accent hover:bg-accent/25 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base"
            >
              <X size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="studio-genre-rail-expanded"
      className="bg-elevated/30 border border-border-subtle rounded-xl p-4 flex flex-col gap-3.5 h-full min-w-0"
    >
      {onToggleCollapse && (
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="text-xs font-semibold text-text-secondary truncate">
            Studios &amp; genres
          </span>
          <Tooltip label="Collapse studio and genre panel">
            <button
              type="button"
              data-testid="rail-toggle-btn"
              aria-label="Collapse studio and genre panel"
              aria-expanded={true}
              onClick={onToggleCollapse}
              className="btn btn-sm btn-secondary w-7 h-7 p-0 shrink-0"
            >
              <ChevronLeft size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      )}

      <nav aria-label="Category tabs" className="bg-base p-1 rounded-lg border border-border-subtle grid grid-cols-4 gap-1">
        {TAB_OPTIONS.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              data-testid={tab.testId}
              aria-current={isActive ? "true" : undefined}
              onClick={() => handleTabChange(tab.key)}
              className={`h-7 px-1 rounded-md text-xs transition-colors duration-150 motion-reduce:transition-none font-medium text-center truncate min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                isActive
                  ? "bg-accent text-accent-foreground font-semibold"
                  : "text-text-secondary hover:text-text-primary hover:bg-elevated"
              }`}
              title={tab.label}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      <div className="flex flex-col gap-2">
        <div className="relative">
          <input
            type="text"
            data-testid="studio-genre-search"
            aria-label="Filter studios and genres"
            value={searchQuery}
            onChange={handleSearchChange}
            placeholder="Filter list..."
            className="control-sm w-full"
          />
        </div>

        <div className="bg-base p-0.5 rounded-md border border-border-subtle grid grid-cols-4 gap-0.5">
          {SORT_OPTIONS.map((sort) => {
            const isSortActive = sortBy === sort.key;
            return (
              <button
                key={sort.key}
                type="button"
                data-testid={sort.testId}
                aria-pressed={isSortActive}
                onClick={() => onSortChange(sort.key)}
                className={`h-7 px-1 rounded text-xs transition-colors duration-150 motion-reduce:transition-none tabular-nums text-center truncate min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                  isSortActive
                    ? "bg-accent/15 text-text-primary border border-accent/40 font-medium"
                    : "text-text-secondary border border-transparent hover:text-text-primary"
                }`}
                title={sort.label}
              >
                {sort.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden space-y-1 pr-1 min-w-0">
        {filteredAndSortedItems.length === 0 ? (
          <div className="py-10 text-center text-xs text-text-secondary">
            No matching items found
          </div>
        ) : (
          visibleItems.map((item, index) => {
            const isSelected =
              selectedGroup !== null &&
              selectedGroup.type === activeTab &&
              selectedGroup.name.toLowerCase() === item.name.toLowerCase();

            const currentMetric =
              sortBy === "hours"
                ? item.totalHours
                : sortBy === "games"
                ? item.gamesCount
                : sortBy === "avg"
                ? item.avgHours
                : item.avgScore;

            const progressPct =
              maxMetricValue > 0 && currentMetric > 0
                ? Math.min(100, Math.max(3, (currentMetric / maxMetricValue) * 100))
                : 0;

            const { primary, secondary } = getMetricLabels(item, sortBy);

            return (
              <div
                key={item.name}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                onClick={() => handleRowClick(item.name)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleRowClick(item.name);
                  }
                }}
                className={`group flex flex-col gap-1 w-full min-w-0 py-1.5 px-2.5 rounded-lg cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                  isSelected
                    ? "bg-accent/15 border border-accent/50"
                    : "hover:bg-card/60 border border-transparent"
                }`}
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-text-secondary tabular-nums min-w-[1.75rem] text-right text-xs shrink-0">
                      #{index + 1}
                    </span>
                    <span
                      className={`text-xs font-semibold truncate ${
                        isSelected ? "text-text-primary" : "text-text-primary group-hover:text-accent"
                      }`}
                      title={item.name}
                    >
                      {item.name}
                    </span>
                    {item.ratedCount > 0 && (
                      <span
                        data-testid={`group-rating-badge-${item.name}`}
                        className="px-1.5 py-0.5 shrink-0 rounded bg-warning/15 text-warning text-xs font-semibold tabular-nums border border-warning/30 leading-none"
                      >
                        ★ {item.avgScore.toFixed(1)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-1 text-xs tabular-nums shrink-0">
                    <span className="font-semibold text-text-primary min-w-[3.25rem] text-right">{primary}</span>
                    <span className="text-text-secondary" aria-hidden="true">-</span>
                    <span className="text-text-secondary min-w-[2.25rem] text-right">{secondary}</span>
                  </div>
                </div>

                <div className="h-[3px] w-full bg-elevated rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-[width] duration-200 ease-out motion-reduce:transition-none"
                    style={{
                      width: `${progressPct}%`,
                      backgroundColor: getGameColor(item.name),
                    }}
                  />
                </div>
              </div>
            );
          })
        )}

        {hasMore && (
          <button
            type="button"
            data-testid="load-more-btn"
            onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
            className="btn btn-sm btn-secondary w-full mt-2"
          >
            Load more ({filteredAndSortedItems.length - visibleCount} remaining)
          </button>
        )}
      </div>
    </div>
  );
}
