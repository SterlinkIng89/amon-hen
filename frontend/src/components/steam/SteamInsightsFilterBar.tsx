import React, { useState, useRef, useEffect } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { iconSizes } from "../ui/iconSizes";
import { Tooltip } from "../ui/Tooltip";
import type {
  PlaytimeBucket,
  AchievementFilter,
  RatingStatusFilter,
  InspectorSortMode,
} from "../../utils/steamInsightsUtils";
import type { SelectedGroupFilter } from "./SteamStudioGenrePanel";

export interface SteamInsightsFilterBarProps {
  readonly gamesCount: number;
  readonly activeFilterTitle?: string;
  readonly hasActiveFilter: boolean;
  readonly searchQuery: string;
  readonly onSearchChange: (query: string) => void;
  readonly sortBy: InspectorSortMode;
  readonly onSortChange: (sort: InspectorSortMode) => void;
  readonly activeBucket?: PlaytimeBucket;
  readonly onBucketChange?: (bucket: PlaytimeBucket) => void;
  readonly activeAchievementFilter?: AchievementFilter;
  readonly onAchievementFilterChange?: (filter: AchievementFilter) => void;
  readonly activeRatingFilter?: RatingStatusFilter;
  readonly onRatingFilterChange?: (filter: RatingStatusFilter) => void;
  readonly selectedGroup?: SelectedGroupFilter | null;
  readonly onClearGroup?: () => void;
  readonly onClearFilters: () => void;
}

interface FilterChip {
  readonly key: string;
  readonly testId: string;
  readonly label: string;
  readonly onRemove: () => void;
}

const BUCKET_OPTIONS: readonly { value: PlaytimeBucket; label: string }[] = [
  { value: "all", label: "All" },
  { value: "unplayed", label: "Unplayed (0h)" },
  { value: "tried", label: "Tried (<2h)" },
  { value: "played", label: "Played (2-50h)" },
  { value: "obsession", label: "Obsession (50h+)" },
];

const ACHIEVEMENT_OPTIONS: readonly { value: AchievementFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "perfect", label: "Perfect (100%)" },
  { value: "almost_there", label: "Almost there (75-99%)" },
  { value: "unrecorded_gems", label: "Unrecorded gems" },
];

const RATING_OPTIONS: readonly { value: RatingStatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "rated", label: "Rated" },
  { value: "unrated_10h", label: "Unrated (10h+)" },
  { value: "queued", label: "Queued" },
];

const GROUP_TYPE_LABELS: Record<SelectedGroupFilter["type"], string> = {
  developers: "Developer",
  publishers: "Publisher",
  genres: "Genre",
  features: "Feature",
};

function getOptionLabel<T extends string>(
  options: readonly { value: T; label: string }[],
  value: T,
): string {
  return options.find((opt) => opt.value === value)?.label ?? value;
}

/**
 * Unified single-row filter bar for Steam Insights with search, sort,
 * a More filters popover (bucket, achievements, rating status), and removable active chips.
 */
export function SteamInsightsFilterBar({
  gamesCount,
  activeFilterTitle,
  hasActiveFilter,
  searchQuery,
  onSearchChange,
  sortBy,
  onSortChange,
  activeBucket = "all",
  onBucketChange,
  activeAchievementFilter = "all",
  onAchievementFilterChange,
  activeRatingFilter = "all",
  onRatingFilterChange,
  selectedGroup = null,
  onClearGroup,
  onClearFilters,
}: SteamInsightsFilterBarProps): React.JSX.Element {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popoverOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      if (
        popoverContainerRef.current &&
        event.target instanceof Node &&
        !popoverContainerRef.current.contains(event.target)
      ) {
        setPopoverOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPopoverOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [popoverOpen]);

  const popoverActiveCount =
    (activeBucket !== "all" ? 1 : 0) +
    (activeAchievementFilter !== "all" ? 1 : 0) +
    (activeRatingFilter !== "all" ? 1 : 0);

  const chips: FilterChip[] = [];

  if (searchQuery.trim() !== "") {
    chips.push({
      key: "search",
      testId: "filter-chip-remove-search",
      label: `Search: "${searchQuery.trim()}"`,
      onRemove: () => onSearchChange(""),
    });
  }

  if (activeBucket !== "all") {
    chips.push({
      key: "bucket",
      testId: "filter-chip-remove-bucket",
      label: `Playtime: ${getOptionLabel(BUCKET_OPTIONS, activeBucket)}`,
      onRemove: () => onBucketChange?.("all"),
    });
  }

  if (activeAchievementFilter !== "all") {
    chips.push({
      key: "achievement",
      testId: "filter-chip-remove-achievement",
      label: `Achievements: ${getOptionLabel(ACHIEVEMENT_OPTIONS, activeAchievementFilter)}`,
      onRemove: () => onAchievementFilterChange?.("all"),
    });
  }

  if (activeRatingFilter !== "all") {
    chips.push({
      key: "rating",
      testId: "filter-chip-remove-rating",
      label: `Status: ${getOptionLabel(RATING_OPTIONS, activeRatingFilter)}`,
      onRemove: () => onRatingFilterChange?.("all"),
    });
  }

  if (selectedGroup !== null) {
    chips.push({
      key: "group",
      testId: "filter-chip-remove-group",
      label: `${GROUP_TYPE_LABELS[selectedGroup.type]}: ${selectedGroup.name}`,
      onRemove: () => onClearGroup?.(),
    });
  }

  const showClearFallback = hasActiveFilter && chips.length === 0;

  return (
    <div className="flex flex-col gap-2 min-w-0" data-testid="insights-filter-bar">
      <div className="flex items-center justify-between gap-3 flex-wrap min-w-0">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          {activeFilterTitle ? (
            <h3 className="text-sm font-bold text-text-primary truncate max-w-full" title={activeFilterTitle}>
              {activeFilterTitle}
            </h3>
          ) : null}
          <span className="text-xs px-2 py-0.5 rounded-full bg-elevated border border-border-subtle text-text-secondary tabular-nums font-medium shrink-0">
            {gamesCount} {gamesCount === 1 ? "game" : "games"}
          </span>
          {showClearFallback && (
            <button
              type="button"
              data-testid="inspector-clear-filter"
              onClick={onClearFilters}
              className="btn btn-sm btn-ghost"
            >
              Clear all
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0 max-w-full">
          <div className="relative w-40 sm:w-56 max-w-full">
            <input
              type="text"
              data-testid="inspector-game-search"
              aria-label="Search games"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search games..."
              className="control-sm w-full"
            />
          </div>

          <select
            data-testid="inspector-sort-select"
            aria-label="Sort games"
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as InspectorSortMode)}
            style={{ colorScheme: "dark" }}
            className="control-sm pr-6"
          >
            <option value="hours" className="bg-[#18181b] text-text-primary">Most played</option>
            <option value="score" className="bg-[#18181b] text-text-primary">Highest rated</option>
            <option value="achievements" className="bg-[#18181b] text-text-primary">Achievements %</option>
            <option value="recent" className="bg-[#18181b] text-text-primary">Recent 2w</option>
            <option value="name" className="bg-[#18181b] text-text-primary">Name A-Z</option>
          </select>

          <div className="relative" ref={popoverContainerRef}>
            <button
              type="button"
              data-testid="insights-more-filters-btn"
              aria-expanded={popoverOpen}
              aria-haspopup="dialog"
              onClick={() => setPopoverOpen((prev) => !prev)}
              className={`btn btn-sm ${
                popoverOpen || popoverActiveCount > 0
                  ? "bg-accent/15 border-accent/50 text-text-primary hover:enabled:bg-accent/20"
                  : "btn-secondary"
              }`}
            >
              <SlidersHorizontal size={iconSizes.action} aria-hidden="true" />
              <span>More filters</span>
              {popoverActiveCount > 0 && (
                <span
                  data-testid="insights-more-filters-count"
                  className="px-1.5 py-0.5 rounded-full bg-accent text-accent-foreground text-xs font-semibold tabular-nums leading-none"
                >
                  {popoverActiveCount}
                </span>
              )}
            </button>

            {popoverOpen && (
              <div
                role="dialog"
                aria-label="More filters"
                data-testid="insights-more-filters-popover"
                className="absolute right-0 top-full mt-1.5 z-30 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border-subtle bg-surface p-3 shadow-sm flex flex-col gap-3"
              >
                <FilterOptionGroup
                  title="Playtime bucket"
                  testIdPrefix="filter-bucket"
                  options={BUCKET_OPTIONS}
                  activeValue={activeBucket}
                  onSelect={(value) => onBucketChange?.(value)}
                />
                <FilterOptionGroup
                  title="Achievements & channel"
                  testIdPrefix="filter-achievement"
                  options={ACHIEVEMENT_OPTIONS}
                  activeValue={activeAchievementFilter}
                  onSelect={(value) => onAchievementFilterChange?.(value)}
                />
                <FilterOptionGroup
                  title="Rating & backlog"
                  testIdPrefix="filter-rating"
                  options={RATING_OPTIONS}
                  activeValue={activeRatingFilter}
                  onSelect={(value) => onRatingFilterChange?.(value)}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {chips.length > 0 && (
        <div
          data-testid="insights-active-filter-chips"
          className="flex items-center gap-1.5 flex-wrap min-w-0"
        >
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1.5 max-w-full min-w-0 px-2.5 py-1 rounded-full bg-accent/15 border border-accent/40 text-xs text-text-primary font-medium"
            >
              <span className="truncate min-w-0" title={chip.label}>
                {chip.label}
              </span>
              <Tooltip label={`Remove ${chip.label} filter`}>
                <button
                  type="button"
                  data-testid={chip.testId}
                  aria-label={`Remove ${chip.label} filter`}
                  onClick={chip.onRemove}
                  className="inline-flex items-center justify-center shrink-0 text-text-secondary hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base rounded-sm"
                >
                  <X size={iconSizes.metadata} aria-hidden="true" />
                </button>
              </Tooltip>
            </span>
          ))}
          <button
            type="button"
            data-testid="inspector-clear-filter"
            onClick={onClearFilters}
            className="btn btn-sm btn-ghost"
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  );
}

interface FilterOptionGroupProps<T extends string> {
  readonly title: string;
  readonly testIdPrefix: string;
  readonly options: readonly { value: T; label: string }[];
  readonly activeValue: T;
  readonly onSelect: (value: T) => void;
}

function FilterOptionGroup<T extends string>({
  title,
  testIdPrefix,
  options,
  activeValue,
  onSelect,
}: FilterOptionGroupProps<T>): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-text-secondary">{title}</span>
      <div className="flex flex-wrap gap-1">
        {options.map((option) => {
          const active = activeValue === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              data-testid={`${testIdPrefix}-${option.value}`}
              onClick={() => onSelect(option.value)}
              className={`px-2 py-1 rounded-md text-xs font-medium border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                active
                  ? "bg-accent/15 text-text-primary border-accent/50"
                  : "bg-elevated/60 text-text-secondary border-border-subtle hover:text-text-primary hover:border-border-medium"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
