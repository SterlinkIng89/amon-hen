import {
  Check,
  Folder,
  Gamepad2,
  Pause,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import { VideoFile, SortMode, LibraryGroupMode } from "../../types";
import { folderLabel } from "../../utils/videoUtils";
import StatsBar from "./StatsBar";
import AdvancedFilters, { ActiveFilterChips } from "../ui/AdvancedFilters";
import type { AdvancedFiltersValue } from "../ui/AdvancedFilters";
import { Tooltip } from "../ui/Tooltip";

interface LibrarySubHeaderProps {
  folders: string[];
  activeFolders: string[];
  filteredVideos: VideoFile[];
  searchQuery: string;
  sortMode: SortMode;
  groupMode?: LibraryGroupMode;
  onSearchChange: (q: string) => void;
  onSortChange: (m: SortMode) => void;
  onGroupChange?: (m: LibraryGroupMode) => void;
  onToggleFolder: (path: string) => void;
  onOpenFolderSettings: (path: string) => void;
  filterUploaded: boolean;
  onToggleFilterUploaded: () => void;
  favoritesOnly?: boolean;
  onToggleFavorites?: () => void;
  suggestionsOnly?: boolean;
  onToggleSuggestions?: () => void;
  onOpenCleanup?: () => void;
  // Advanced filters
  advancedFilters: AdvancedFiltersValue;
  onAdvancedFiltersChange: (v: AdvancedFiltersValue) => void;
  // Tag management & filtering
  onOpenTagManagement: () => void;
  availableTags: string[];
  tagFilter: string;
  onTagFilterChange: (tag: string) => void;
}

const ACTIVE_FILTER_BUTTON_CLASS =
  "bg-accent/15 text-accent border-accent/50 hover:enabled:bg-accent/20 aria-pressed:bg-accent/15 aria-pressed:border-accent/50";

const GROUP_OPTIONS: { value: LibraryGroupMode; label: string }[] = [
  { value: "date", label: "Date" },
  { value: "game", label: "Game" },
  { value: "status", label: "Status" },
  { value: "folder", label: "Folder" },
  { value: "none", label: "None" },
];

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: "date", label: "Date" },
  { value: "name", label: "A–Z" },
  { value: "size", label: "Size" },
  { value: "duration", label: "Duration" },
  { value: "episode", label: "Episode" },
];

interface SegmentedControlProps<T extends string> {
  label: string;
  ariaLabel: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

function SegmentedControl<T extends string>({
  label,
  ariaLabel,
  options,
  value,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      <span className="text-xs font-medium text-text-secondary">{label}</span>
      <div
        role="group"
        aria-label={ariaLabel}
        className="flex items-center h-7 bg-elevated border border-border-subtle rounded-[6px] p-0.5 gap-0.5"
      >
        {options.map((opt) => {
          const selected = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(opt.value)}
              className={`px-2.5 h-full rounded-[4px] text-xs font-medium border transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                selected
                  ? "bg-accent/15 text-accent border-accent/40"
                  : "bg-transparent border-transparent text-text-secondary hover:text-text-primary"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function LibrarySubHeader({
  folders,
  activeFolders,
  filteredVideos,
  searchQuery,
  sortMode,
  groupMode = "date",
  onSearchChange,
  onSortChange,
  onGroupChange,
  onToggleFolder,
  onOpenFolderSettings,
  filterUploaded,
  onToggleFilterUploaded,
  favoritesOnly = false,
  onToggleFavorites,
  suggestionsOnly = false,
  onToggleSuggestions,
  onOpenCleanup,
  advancedFilters,
  onAdvancedFiltersChange,
  onOpenTagManagement,
  availableTags = [],
  tagFilter = "",
  onTagFilterChange,
}: LibrarySubHeaderProps) {
  if (folders.length === 0) return null;

  return (
    <div className="flex flex-col border-b border-border-subtle bg-surface/50 backdrop-blur-md sticky top-0 z-20 shrink-0 min-w-0">
      {/* Top Row: Filters & Sort */}
      <div className="desktop-frame flex items-center justify-between min-h-14 py-2 shrink-0 flex-wrap gap-x-4 gap-y-2">
        <div className="flex items-center gap-2.5 flex-wrap flex-1 min-w-0">
          {/* Folders */}
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="text-xs font-medium text-text-secondary shrink-0">
              Folders
            </span>
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              {folders.map((f) => {
                const active = activeFolders.includes(f);
                const label = folderLabel(f);
                return (
                  <div
                    key={f}
                    className={`flex items-center border rounded-[6px] overflow-hidden transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none text-xs font-medium h-7 max-w-[260px] min-w-0 ${
                      active
                        ? "bg-accent/15 text-accent border-accent/50"
                        : "bg-elevated border-border-subtle text-text-secondary hover:text-text-primary hover:border-border-medium"
                    }`}
                  >
                    <Tooltip label={f}>
                      <button
                        type="button"
                        aria-pressed={active}
                        className="flex items-center gap-1.5 px-2.5 h-full min-w-0 bg-transparent border-none text-inherit cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        onClick={() => onToggleFolder(f)}
                      >
                        <Folder
                          size={14}
                          className="shrink-0 opacity-85"
                          aria-hidden="true"
                        />
                        {active && (
                          <Check
                            size={14}
                            className="shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{label}</span>
                      </button>
                    </Tooltip>
                    <Tooltip label="Folder settings">
                      <button
                        type="button"
                        aria-label={`Folder settings for ${label}`}
                        className={`flex items-center justify-center w-7 h-full shrink-0 bg-transparent border-none border-l cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                          active
                            ? "border-accent/30 hover:bg-accent/20"
                            : "border-border-subtle hover:bg-card"
                        }`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenFolderSettings(f);
                        }}
                      >
                        <Settings2 size={14} aria-hidden="true" />
                      </button>
                    </Tooltip>
                    {active && (
                      <Tooltip label="Remove folder filter">
                        <button
                          type="button"
                          aria-label={`Remove ${label} filter`}
                          className="flex items-center justify-center w-7 h-full shrink-0 bg-transparent border-none border-l border-accent/30 cursor-pointer transition-colors duration-150 motion-reduce:transition-none hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFolder(f);
                          }}
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="h-4 w-px bg-border-subtle shrink-0 hidden sm:block" />

          {/* Search Bar */}
          <div className="relative group flex-1 basis-[200px] min-w-[180px] max-w-[360px]">
            <Search
              size={14}
              aria-hidden="true"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted group-focus-within:text-accent transition-colors duration-150 motion-reduce:transition-none pointer-events-none"
            />
            <input
              type="text"
              aria-label="Search videos"
              placeholder="Search videos..."
              className="control-sm pl-8 pr-8 w-full"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {searchQuery && (
              <Tooltip label="Clear search">
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => onSearchChange("")}
                  className="absolute right-1 top-1/2 -translate-y-1/2 p-1 rounded-sm text-text-muted hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </Tooltip>
            )}
          </div>

          <div className="h-4 w-px bg-border-subtle shrink-0 hidden sm:block" />

          {/* Hide Uploaded filter chip */}
          <Tooltip
            label={
              filterUploaded
                ? "Showing only not-uploaded videos"
                : "Show only videos not yet uploaded"
            }
          >
            <button
              type="button"
              aria-pressed={filterUploaded}
              onClick={onToggleFilterUploaded}
              className={`btn btn-sm ${
                filterUploaded ? ACTIVE_FILTER_BUTTON_CLASS : "btn-secondary"
              }`}
            >
              <SlidersHorizontal
                size={14}
                className="shrink-0"
                aria-hidden="true"
              />
              Hide Uploaded
            </button>
          </Tooltip>

          {onToggleFavorites && (
            <Tooltip
              label={
                favoritesOnly
                  ? "Showing only favorited recordings"
                  : "Show only favorited recordings"
              }
            >
              <button
                type="button"
                aria-pressed={favoritesOnly}
                onClick={onToggleFavorites}
                className={`btn btn-sm ${
                  favoritesOnly ? ACTIVE_FILTER_BUTTON_CLASS : "btn-secondary"
                }`}
              >
                <Star
                  size={14}
                  className={
                    favoritesOnly ? "shrink-0 fill-current" : "shrink-0"
                  }
                  aria-hidden="true"
                />
                Favorites only
              </button>
            </Tooltip>
          )}

          {onToggleSuggestions && (
            <Tooltip
              label={
                suggestionsOnly
                  ? "Showing only recordings with cached pause suggestions"
                  : "Show only recordings with cached pause suggestions"
              }
            >
              <button
                type="button"
                aria-pressed={suggestionsOnly}
                onClick={onToggleSuggestions}
                className={`btn btn-sm ${
                  suggestionsOnly ? ACTIVE_FILTER_BUTTON_CLASS : "btn-secondary"
                }`}
              >
                <Pause
                  size={14}
                  className="shrink-0"
                  aria-hidden="true"
                />
                Has pause suggestions
              </button>
            </Tooltip>
          )}

          <div className="h-4 w-px bg-border-subtle shrink-0 hidden sm:block" />

          {/* Tags Configuration & Filter */}
          <div className="flex items-center gap-1.5 shrink-0">
            <Tooltip label="Configure YouTube playlists and thumbnail templates for library tags">
              <button
                type="button"
                onClick={onOpenTagManagement}
                className="btn btn-sm btn-secondary"
              >
                <Gamepad2 size={14} className="shrink-0" aria-hidden="true" />
                Tags
              </button>
            </Tooltip>

            <select
              aria-label="Filter by tag"
              value={tagFilter}
              onChange={(e) => onTagFilterChange(e.target.value)}
              className="control-sm cursor-pointer max-w-[180px] truncate"
            >
              <option value="">All Tags</option>
              <option value="__untagged__">Untagged</option>
              <option value="__placeholders__">Needs Variables</option>
              {availableTags.length > 0 && (
                <>
                  <option disabled>──────────</option>
                  {availableTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>

          <div className="h-4 w-px bg-border-subtle shrink-0 hidden sm:block" />

          {/* Advanced Filters */}
          <AdvancedFilters
            value={advancedFilters}
            onChange={onAdvancedFiltersChange}
            align="left"
            excludeLabel="Exclude Words"
            excludePlaceholder="e.g. short, test…"
          />

          {/* Active chips */}
          <ActiveFilterChips
            value={advancedFilters}
            onClearDateRange={() =>
              onAdvancedFiltersChange({
                ...advancedFilters,
                dateFrom: "",
                dateTo: "",
              })
            }
            onClearExcludeWords={() =>
              onAdvancedFiltersChange({ ...advancedFilters, excludeWords: [] })
            }
          />
        </div>

        <div className="flex items-center gap-3 flex-wrap shrink-0 max-w-full">
          <SegmentedControl
            label="Group"
            ariaLabel="Group videos"
            options={GROUP_OPTIONS}
            value={groupMode}
            onChange={(value) => onGroupChange?.(value)}
          />
          <SegmentedControl
            label="Sort"
            ariaLabel="Sort videos"
            options={SORT_OPTIONS}
            value={sortMode}
            onChange={onSortChange}
          />
        </div>
      </div>

      {/* Bottom Row: StatsBar */}
      <StatsBar
        videos={filteredVideos}
        filterUploaded={filterUploaded}
        onToggleFilterUploaded={onToggleFilterUploaded}
        onOpenCleanup={onOpenCleanup}
      />
    </div>
  );
}
