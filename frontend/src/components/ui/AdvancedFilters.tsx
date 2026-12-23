import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useId,
  useCallback,
  CSSProperties,
  KeyboardEvent,
} from "react";
import { Ban, Calendar, Check, SlidersHorizontal, X } from "lucide-react";
import { iconSizes } from "./iconSizes";
import { Tooltip } from "./Tooltip";
import {
  clampCoord,
  getActiveViewportBounds,
  subscribeOverlayPositionUpdates,
} from "./overlayPosition";

const PANEL_WIDTH_PX = 340;
const PANEL_EDGE_PADDING_PX = 8;
const PANEL_GAP_PX = 8;

const DATE_PRESETS = [
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "Last year", days: 365 },
] as const;

function getPresetRange(days: number): { from: string; to: string } {
  const to = new Date().toISOString().substring(0, 10);
  const from = new Date(Date.now() - days * 86400000)
    .toISOString()
    .substring(0, 10);
  return { from, to };
}

export interface AdvancedFiltersValue {
  dateFrom: string;
  dateTo: string;
  excludeWords: string[];
}

interface AdvancedFiltersProps {
  value: AdvancedFiltersValue;
  onChange: (v: AdvancedFiltersValue) => void;
  /** Date injected from an external click (e.g. analytics). Shown as a special chip. */
  analyticsDate?: string;
  onClearAnalyticsDate?: () => void;
  /** Alignment of the dropdown panel */
  align?: "left" | "right";
  showDateShortcuts?: boolean;
  showExcludeWords?: boolean;
  /** Label shown on date section, default "Date Range" */
  dateLabel?: string;
  /** Label shown on exclude section, default "Exclude Words" */
  excludeLabel?: string;
  /** Placeholder for exclude input */
  excludePlaceholder?: string;
}

export function useAdvancedFilters(initial?: Partial<AdvancedFiltersValue>) {
  const [dateFrom, setDateFrom] = useState(initial?.dateFrom ?? "");
  const [dateTo, setDateTo] = useState(initial?.dateTo ?? "");
  const [excludeWords, setExcludeWords] = useState<string[]>(
    initial?.excludeWords ?? [],
  );

  const value: AdvancedFiltersValue = { dateFrom, dateTo, excludeWords };

  const onChange = (v: AdvancedFiltersValue) => {
    setDateFrom(v.dateFrom);
    setDateTo(v.dateTo);
    setExcludeWords(v.excludeWords);
  };

  const clearAll = () => {
    setDateFrom("");
    setDateTo("");
    setExcludeWords([]);
  };

  const activeCount =
    (dateFrom ? 1 : 0) + (dateTo ? 1 : 0) + excludeWords.length;

  return {
    value,
    onChange,
    clearAll,
    activeCount,
    dateFrom,
    dateTo,
    excludeWords,
    setDateFrom,
    setDateTo,
    setExcludeWords,
  };
}

export default function AdvancedFilters({
  value,
  onChange,
  analyticsDate,
  onClearAnalyticsDate,
  align = "right",
  showDateShortcuts = true,
  showExcludeWords = true,
  dateLabel = "Date Range",
  excludeLabel = "Exclude Words",
  excludePlaceholder = "Type word + Enter to add…",
}: AdvancedFiltersProps) {
  const [showPanel, setShowPanel] = useState(false);
  const [excludeInput, setExcludeInput] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const excludeInputRef = useRef<HTMLInputElement>(null);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});

  const panelId = useId();
  const dateFromId = useId();
  const dateToId = useId();
  const excludeInputId = useId();

  const { dateFrom, dateTo, excludeWords } = value;

  const activeFilterCount =
    (analyticsDate ? 1 : 0) +
    (dateFrom ? 1 : 0) +
    (dateTo ? 1 : 0) +
    excludeWords.length;

  const closePanel = useCallback((restoreFocus = false) => {
    setShowPanel(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  // Keep popover clamped within the toolbar frame and active viewport while preserving preferred align
  useLayoutEffect(() => {
    if (!showPanel) return;

    const frameCandidate = containerRef.current?.closest(".desktop-frame");
    const frameEl = frameCandidate instanceof HTMLElement ? frameCandidate : null;

    const updatePanelBounds = () => {
      const containerEl = containerRef.current;
      const panelEl = panelRef.current;
      if (!containerEl || !panelEl) return;

      const viewport = getActiveViewportBounds();
      const containerRect = containerEl.getBoundingClientRect();

      let minLeft = viewport.left + PANEL_EDGE_PADDING_PX;
      let maxRight = viewport.right - PANEL_EDGE_PADDING_PX;

      if (frameEl) {
        const frameRect = frameEl.getBoundingClientRect();
        if (frameRect.width > 0) {
          minLeft = Math.max(minLeft, frameRect.left + PANEL_EDGE_PADDING_PX);
          maxRight = Math.min(maxRight, frameRect.right - PANEL_EDGE_PADDING_PX);
        }
      }

      const maxWidth = Math.max(0, maxRight - minLeft);
      const panelWidth = Math.min(
        panelEl.offsetWidth > 0 ? panelEl.offsetWidth : PANEL_WIDTH_PX,
        maxWidth > 0 ? maxWidth : PANEL_WIDTH_PX,
      );

      const naturalLeft =
        align === "left" ? containerRect.left : containerRect.right - panelWidth;
      const clampedLeft = clampCoord(naturalLeft, minLeft, maxRight - panelWidth);
      const shiftX = Math.round(clampedLeft - naturalLeft);
      const maxHeight = Math.max(
        160,
        Math.floor(viewport.bottom - containerRect.bottom - PANEL_GAP_PX - PANEL_EDGE_PADDING_PX),
      );

      const nextStyle: CSSProperties = {
        maxWidth: maxWidth > 0 ? `${Math.floor(maxWidth)}px` : undefined,
        maxHeight: `${maxHeight}px`,
        ...(align === "left"
          ? { left: shiftX !== 0 ? `${shiftX}px` : undefined }
          : { right: shiftX !== 0 ? `${-shiftX}px` : undefined }),
      };

      setPanelStyle((prev) =>
        prev.maxWidth === nextStyle.maxWidth &&
        prev.maxHeight === nextStyle.maxHeight &&
        prev.left === nextStyle.left &&
        prev.right === nextStyle.right
          ? prev
          : nextStyle,
      );
    };

    updatePanelBounds();
    return subscribeOverlayPositionUpdates(updatePanelBounds, [
      containerRef.current,
      panelRef.current,
      frameEl,
    ]);
  }, [showPanel, align]);

  // Close panel on outside click or Escape key
  useEffect(() => {
    if (!showPanel) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        const focusWasInside = containerRef.current.contains(
          document.activeElement,
        );
        closePanel(focusWasInside);
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        closePanel(true);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showPanel, closePanel]);

  // ── Helpers ────────────────────────────────────────────────────────────────
  const set = (patch: Partial<AdvancedFiltersValue>) =>
    onChange({ ...value, ...patch });

  const clearAll = () => {
    onChange({ dateFrom: "", dateTo: "", excludeWords: [] });
    onClearAnalyticsDate?.();
    setExcludeInput("");
  };

  const addExcludeWord = (raw: string) => {
    const words = raw
      .split(/[,，\s]+/)
      .map((w) => w.trim())
      .filter(Boolean);
    const next = [...excludeWords];
    words.forEach((w) => {
      if (!next.includes(w)) next.push(w);
    });
    set({ excludeWords: next });
    setExcludeInput("");
  };

  const removeExcludeWord = (w: string) =>
    set({ excludeWords: excludeWords.filter((x) => x !== w) });

  const handleExcludeKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      if (excludeInput.trim()) addExcludeWord(excludeInput);
    } else if (
      e.key === "Backspace" &&
      !excludeInput &&
      excludeWords.length > 0
    ) {
      set({ excludeWords: excludeWords.slice(0, -1) });
    }
  };

  const clearDate = () => {
    set({ dateFrom: "", dateTo: "" });
    onClearAnalyticsDate?.();
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      {/* ── Trigger button ───────────────────────────────────────────────── */}
      <Tooltip label="Advanced filters">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setShowPanel((v) => !v)}
          aria-expanded={showPanel}
          aria-haspopup="dialog"
          aria-controls={panelId}
          aria-pressed={activeFilterCount > 0}
          className={`btn btn-sm transition-colors duration-150 motion-reduce:transition-none ${
            showPanel || activeFilterCount > 0
              ? "bg-accent/15 border-accent/50 text-accent hover:enabled:bg-accent/20"
              : "btn-secondary"
          }`}
        >
          <SlidersHorizontal
            size={iconSizes.action}
            aria-hidden="true"
            className="shrink-0"
          />
          <span>Filters</span>{" "}
          {activeFilterCount > 0 && (
            <>
              <span
                aria-hidden="true"
                className="ml-0.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-[4px] bg-accent text-accent-foreground text-xs font-semibold leading-none tabular-nums"
              >
                {activeFilterCount}
              </span>
              <span className="sr-only">
                {activeFilterCount} active filter
                {activeFilterCount === 1 ? "" : "s"}
              </span>
            </>
          )}
        </button>
      </Tooltip>

      {/* ── Dropdown panel ───────────────────────────────────────────────── */}
      {showPanel && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Advanced filters"
          style={panelStyle}
          className={`absolute top-full mt-2 z-50 w-[340px] max-w-[calc(100vw-1rem)] bg-surface border border-border-medium rounded-lg shadow-sm overflow-x-hidden overflow-y-auto animate-slideDown motion-reduce:animate-none ${
            align === "left" ? "left-0" : "right-0"
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border-subtle">
            <div className="flex items-center gap-2 min-w-0">
              <SlidersHorizontal
                size={iconSizes.metadata}
                aria-hidden="true"
                className="text-accent shrink-0"
              />
              <span className="text-xs font-semibold text-text-primary truncate">
                Advanced Filters
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={clearAll}
                  className="btn btn-sm btn-ghost text-text-secondary hover:enabled:text-destructive hover:enabled:border-destructive/40 hover:enabled:bg-destructive/10 motion-reduce:transition-none"
                >
                  Clear all
                </button>
              )}
              <Tooltip label="Close filters">
                <button
                  type="button"
                  onClick={() => closePanel(true)}
                  aria-label="Close filters"
                  className="inline-flex items-center justify-center h-7 w-7 rounded-[6px] text-text-secondary hover:text-text-primary hover:bg-elevated transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  <X size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          </div>

          <div className="p-3.5 flex flex-col gap-3.5">
            {/* ── Date filter ────────────────────────────────────────────── */}
            <div>
              <div className="flex items-center gap-2 mb-2 min-w-0">
                <Calendar
                  size={iconSizes.metadata}
                  aria-hidden="true"
                  className="text-accent shrink-0"
                />
                <span className="text-xs font-semibold text-text-primary truncate">
                  {dateLabel}
                </span>
                {(dateFrom || dateTo || analyticsDate) && (
                  <button
                    type="button"
                    onClick={clearDate}
                    aria-label={`Clear ${dateLabel.toLowerCase()}`}
                    className="ml-auto shrink-0 px-1.5 py-0.5 rounded-[5px] text-xs font-medium text-text-secondary hover:text-destructive hover:bg-destructive/10 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                  >
                    Clear
                  </button>
                )}
              </div>

              {analyticsDate ? (
                <div className="flex items-center gap-2 px-2.5 py-2 bg-accent/10 border border-accent/35 rounded-[6px] min-w-0">
                  <Calendar
                    size={iconSizes.metadata}
                    aria-hidden="true"
                    className="text-accent shrink-0"
                  />
                  <span className="text-xs font-medium text-text-primary flex-1 min-w-0 truncate tabular-nums">
                    {analyticsDate}
                  </span>
                  <span className="text-xs text-text-secondary shrink-0">
                    from analytics
                  </span>
                  <Tooltip label="Clear analytics date">
                    <button
                      type="button"
                      onClick={() => onClearAnalyticsDate?.()}
                      aria-label={`Remove analytics date ${analyticsDate}`}
                      className="shrink-0 p-1 rounded-[5px] text-accent hover:bg-accent/20 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                    >
                      <X size={iconSizes.metadata} aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div className="min-w-0">
                    <label
                      htmlFor={dateFromId}
                      className="text-xs font-medium text-text-secondary block mb-1"
                    >
                      From
                    </label>
                    <input
                      id={dateFromId}
                      type="date"
                      value={dateFrom}
                      max={dateTo || undefined}
                      onChange={(e) => set({ dateFrom: e.target.value })}
                      className="control control-sm w-full tabular-nums motion-reduce:transition-none"
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor={dateToId}
                      className="text-xs font-medium text-text-secondary block mb-1"
                    >
                      To
                    </label>
                    <input
                      id={dateToId}
                      type="date"
                      value={dateTo}
                      min={dateFrom || undefined}
                      onChange={(e) => set({ dateTo: e.target.value })}
                      className="control control-sm w-full tabular-nums motion-reduce:transition-none"
                    />
                  </div>
                </div>
              )}

              {/* Quick shortcuts */}
              {showDateShortcuts && !analyticsDate && (
                <div className="flex flex-wrap gap-1.5 mt-2.5">
                  {DATE_PRESETS.map(({ label, days }) => {
                    const range = getPresetRange(days);
                    const isSelected =
                      dateFrom === range.from && dateTo === range.to;
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() =>
                          set({ dateFrom: range.from, dateTo: range.to })
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
                          isSelected
                            ? "bg-accent/15 border-accent/60 text-text-primary font-semibold"
                            : "bg-elevated border-border-subtle text-text-secondary hover:text-text-primary hover:bg-card hover:border-border-medium"
                        }`}
                      >
                        {isSelected && (
                          <Check
                            size={iconSizes.metadata}
                            aria-hidden="true"
                            className="text-accent shrink-0"
                          />
                        )}
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ── Exclude words ───────────────────────────────────────────── */}
            {showExcludeWords && (
              <>
                <div className="h-px bg-border-subtle" />
                <div>
                  <div className="flex items-center gap-2 mb-2 min-w-0">
                    <Ban
                      size={iconSizes.metadata}
                      aria-hidden="true"
                      className="text-destructive shrink-0"
                    />
                    <span className="text-xs font-semibold text-text-primary truncate">
                      {excludeLabel}
                    </span>
                    {excludeWords.length > 0 && (
                      <button
                        type="button"
                        onClick={() => set({ excludeWords: [] })}
                        aria-label={`Clear ${excludeLabel.toLowerCase()}`}
                        className="ml-auto shrink-0 px-1.5 py-0.5 rounded-[5px] text-xs font-medium text-text-secondary hover:text-destructive hover:bg-destructive/10 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {/* Chip input */}
                  <div
                    className="min-h-[38px] flex flex-wrap items-center gap-1.5 p-2 bg-elevated border border-border-subtle rounded-[6px] focus-within:border-destructive/60 focus-within:ring-2 focus-within:ring-ring/40 transition-colors duration-150 motion-reduce:transition-none cursor-text"
                    onClick={() => excludeInputRef.current?.focus()}
                  >
                    {excludeWords.map((w) => (
                      <span
                        key={w}
                        className="inline-flex items-start gap-1 max-w-full min-w-0 px-2 py-0.5 bg-destructive/15 border border-destructive/35 rounded-[5px] text-xs font-medium text-destructive"
                      >
                        <span className="break-all min-w-0">{w}</span>
                        <Tooltip label={`Remove "${w}"`}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeExcludeWord(w);
                            }}
                            aria-label={`Remove excluded word ${w}`}
                            className="shrink-0 p-0.5 rounded-[4px] hover:bg-destructive/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-150 motion-reduce:transition-none"
                          >
                            <X size={iconSizes.metadata} aria-hidden="true" />
                          </button>
                        </Tooltip>
                      </span>
                    ))}
                    <input
                      ref={excludeInputRef}
                      id={excludeInputId}
                      type="text"
                      aria-label={excludeLabel}
                      placeholder={
                        excludeWords.length === 0 ? excludePlaceholder : ""
                      }
                      value={excludeInput}
                      onChange={(e) => setExcludeInput(e.target.value)}
                      onKeyDown={handleExcludeKeyDown}
                      onBlur={() => {
                        if (excludeInput.trim()) addExcludeWord(excludeInput);
                      }}
                      className="flex-1 min-w-[80px] bg-transparent text-xs text-text-primary outline-none placeholder:text-text-muted"
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-text-secondary">
                    Press{" "}
                    <kbd className="px-1.5 py-0.5 bg-elevated border border-border-subtle rounded-[4px] text-xs font-mono text-text-primary">
                      Enter
                    </kbd>{" "}
                    or{" "}
                    <kbd className="px-1.5 py-0.5 bg-elevated border border-border-subtle rounded-[4px] text-xs font-mono text-text-primary">
                      ,
                    </kbd>{" "}
                    to add each word
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Active filter chips ──────────────────────────────────────────────────────

interface ActiveChipsProps {
  value: AdvancedFiltersValue;
  analyticsDate?: string;
  onClearDateRange: () => void;
  onClearAnalyticsDate?: () => void;
  onClearExcludeWords: () => void;
}

interface FilterChipProps {
  readonly tone: "accent" | "destructive";
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly tooltipLabel: string;
  readonly removeAriaLabel: string;
  readonly onRemove?: () => void;
}

const CHIP_TONE_CLASSES: Record<
  FilterChipProps["tone"],
  { readonly container: string; readonly button: string }
> = {
  accent: {
    container: "bg-accent/10 border-accent/35 text-accent",
    button: "hover:bg-accent/20",
  },
  destructive: {
    container: "bg-destructive/15 border-destructive/35 text-destructive",
    button: "hover:bg-destructive/20",
  },
};

function FilterChip({
  tone,
  icon,
  label,
  tooltipLabel,
  removeAriaLabel,
  onRemove,
}: FilterChipProps) {
  const toneClass = CHIP_TONE_CLASSES[tone];
  return (
    <div
      className={`inline-flex items-center gap-1.5 max-w-full min-w-0 px-2.5 py-1 border rounded-[6px] text-xs font-medium animate-fadeIn motion-reduce:animate-none ${toneClass.container}`}
    >
      {icon}
      <span className="truncate min-w-0 tabular-nums">{label}</span>
      <Tooltip label={tooltipLabel}>
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeAriaLabel}
          className={`shrink-0 p-0.5 rounded-[4px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${toneClass.button}`}
        >
          <X size={iconSizes.metadata} aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}

export function ActiveFilterChips({
  value,
  analyticsDate,
  onClearDateRange,
  onClearAnalyticsDate,
  onClearExcludeWords,
}: ActiveChipsProps) {
  const { dateFrom, dateTo, excludeWords } = value;

  const dateRangeLabel =
    dateFrom && dateTo
      ? `${dateFrom} - ${dateTo}`
      : dateFrom
        ? `From ${dateFrom}`
        : `Until ${dateTo}`;

  return (
    <>
      {analyticsDate && (
        <FilterChip
          tone="accent"
          icon={
            <Calendar
              size={iconSizes.metadata}
              aria-hidden="true"
              className="shrink-0"
            />
          }
          label={analyticsDate}
          tooltipLabel="Clear analytics date"
          removeAriaLabel={`Remove analytics date ${analyticsDate}`}
          onRemove={onClearAnalyticsDate}
        />
      )}

      {!analyticsDate && (dateFrom || dateTo) && (
        <FilterChip
          tone="accent"
          icon={
            <Calendar
              size={iconSizes.metadata}
              aria-hidden="true"
              className="shrink-0"
            />
          }
          label={dateRangeLabel}
          tooltipLabel="Clear date range"
          removeAriaLabel="Remove date range filter"
          onRemove={onClearDateRange}
        />
      )}

      {excludeWords.length > 0 && (
        <FilterChip
          tone="destructive"
          icon={
            <Ban
              size={iconSizes.metadata}
              aria-hidden="true"
              className="shrink-0"
            />
          }
          label={
            excludeWords.length === 1
              ? excludeWords[0]
              : `${excludeWords.length} excluded words`
          }
          tooltipLabel="Clear excluded words"
          removeAriaLabel="Remove excluded words filter"
          onRemove={onClearExcludeWords}
        />
      )}
    </>
  );
}
