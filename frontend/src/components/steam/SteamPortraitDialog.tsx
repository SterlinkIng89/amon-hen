import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { SaveSteamPortrait } from "../../../wailsjs/go/backend/App";
import { iconSizes } from "../ui/iconSizes";
import {
  PortraitFormat,
  PortraitInput,
  PortraitOptions,
  PortraitPage,
} from "./steamPortraitLayout";
import { TIERS, compareGamesInTier, isTierLevel } from "./steamTierBoardUtils";
import { PortraitState, useSteamPortrait } from "./useSteamPortrait";

export interface SteamPortraitDialogProps extends PortraitInput {
  readonly onClose: () => void;
}

const FORMAT_OPTIONS: readonly {
  readonly value: PortraitFormat;
  readonly label: string;
  readonly dimensions: string;
}[] = [
  { value: "story", label: "Story", dimensions: "1080 × 1920" },
  { value: "post", label: "Post", dimensions: "1080 × 1350" },
];

const MODE_OPTIONS: readonly {
  readonly value: PortraitOptions["mode"];
  readonly label: string;
}[] = [
  { value: "single", label: "Single image" },
  { value: "carousel", label: "Carousel" },
];

const STYLE_OPTIONS: readonly {
  readonly value: PortraitOptions["style"];
  readonly label: string;
}[] = [
  { value: "classic", label: "Classic dark" },
  { value: "blurred", label: "Blurred cover" },
  { value: "editorial", label: "Editorial" },
];

const OVERLAY_SWITCHES: readonly {
  readonly key: "hours" | "scores" | "summary" | "emptyTiers";
  readonly label: string;
}[] = [
  { key: "hours", label: "Show hours" },
  { key: "scores", label: "Show scores" },
  { key: "summary", label: "Show summary" },
  { key: "emptyTiers", label: "Show empty tiers" },
];

function buildScreenReaderPageSummary(page: PortraitPage | undefined): string {
  if (!page || page.rows.length === 0) {
    return "No visible games on this page.";
  }

  const tierMap = new Map<string, string[]>();
  for (const row of page.rows) {
    const existing = tierMap.get(row.tier) ?? [];
    for (const game of row.games) {
      existing.push(game.name);
    }
    tierMap.set(row.tier, existing);
  }

  const parts: string[] = [];
  for (const tier of TIERS) {
    const names = tierMap.get(tier);
    if (!names) {
      continue;
    }
    parts.push(
      names.length > 0 ? `Tier ${tier}: ${names.join(", ")}` : `Tier ${tier}: empty`
    );
  }
  return parts.join(". ");
}

function getButtonChoiceClass(active: boolean): string {
  return [
    "px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors duration-150 motion-reduce:transition-none",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface",
    "disabled:opacity-50 disabled:pointer-events-none",
    active
      ? "bg-accent/15 border-accent/50 text-text-primary"
      : "bg-base border-border-subtle text-text-muted hover:text-text-primary hover:border-border-medium active:bg-elevated",
  ].join(" ");
}

function hasExportMeta(
  state: PortraitState
): state is Extract<
  PortraitState,
  { status: "ready" | "saving" | "copying" | "saved" | "copied" }
> {
  return (
    state.status === "ready" ||
    state.status === "saving" ||
    state.status === "copying" ||
    state.status === "saved" ||
    state.status === "copied"
  );
}

export function SteamPortraitDialog(
  props: SteamPortraitDialogProps
): React.JSX.Element {
  const { games, positions, year, personalPlaytimeKnown, onClose } = props;
  const headingId = useId();
  const searchId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const controller = useSteamPortrait({
    games,
    positions,
    year,
    personalPlaytimeKnown,
  });
  const { state, format, page, canvasRef, options, update, copy, goTo, retry, save } =
    controller;

  const isBusy = state.status === "saving" || state.status === "copying";
  const isExportable =
    state.status === "ready" ||
    state.status === "copied" ||
    state.status === "saved";
  const saveAvailable = typeof SaveSteamPortrait === "function";

  const [rankedSnapshot] = useState(() => {
    const buckets: Record<string, (typeof games)[number][]> = {
      S: [],
      A: [],
      B: [],
      C: [],
      D: [],
    };
    for (const game of games) {
      if (game.personalTier && isTierLevel(game.personalTier)) {
        buckets[game.personalTier].push(game);
      }
    }
    const ordered: Array<{ appid: number; name: string; tier: string }> = [];
    for (const tier of TIERS) {
      const sorted = [...buckets[tier]].sort((a, b) =>
        compareGamesInTier(a, b, positions)
      );
      for (const game of sorted) {
        ordered.push({ appid: game.appid, name: game.name, tier });
      }
    }
    return ordered;
  });

  const filteredChecklist = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return rankedSnapshot;
    }
    return rankedSnapshot.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.tier.toLowerCase() === q
    );
  }, [rankedSnapshot, searchQuery]);

  const scopeLabel = year === 0 ? "Global ranking" : `${year} ranking`;
  const activeFormatMeta =
    FORMAT_OPTIONS.find((item) => item.value === format) ?? FORMAT_OPTIONS[0];
  const hiddenCount = options.hidden.size;
  const visibleCount = Math.max(0, rankedSnapshot.length - hiddenCount);

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const dialog = dialogRef.current;

    if (dialog && typeof dialog.showModal === "function" && !dialog.open) {
      dialog.showModal();
    }
    closeButtonRef.current?.focus();

    return () => {
      if (dialog && typeof dialog.close === "function" && dialog.open) {
        dialog.close();
      }
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  const handleCancel = (event: React.SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    onClose();
  };

  const handleToggleGame = (appid: number) => {
    if (isBusy) {
      return;
    }
    const next = new Set(options.hidden);
    if (next.has(appid)) {
      next.delete(appid);
    } else {
      next.add(appid);
    }
    update({ hidden: next });
  };

  const handleRestoreAll = () => {
    if (isBusy) {
      return;
    }
    update({ hidden: new Set<number>() });
  };

  const previewAspectClass =
    format === "story" ? "aspect-[9/16]" : "aspect-[4/5]";

  const exportMeta = hasExportMeta(state) ? state : null;
  const statusMessage = exportMeta?.message ?? "";
  const missingCount = exportMeta?.missing ?? 0;

  return (
    <dialog
      ref={dialogRef}
      data-testid="steam-portrait-dialog"
      aria-labelledby={headingId}
      onCancel={handleCancel}
      className="m-auto w-[min(calc(100%-1.5rem),900px)] max-h-[92dvh] overflow-y-auto rounded-2xl bg-surface text-text-primary border border-border-subtle shadow-sm p-0 backdrop:bg-black/70"
    >
      <div className="flex flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 px-4 py-3 border-b border-border-subtle bg-surface">
          <div className="min-w-0">
            <h2
              id={headingId}
              className="text-sm font-semibold tracking-tight text-text-primary truncate"
            >
              Portrait preview
            </h2>
            <p className="text-xs text-text-muted tabular-nums truncate">
              {scopeLabel} - {visibleCount} / {rankedSnapshot.length} included -{" "}
              {activeFormatMeta.dimensions}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            data-testid="portrait-close-btn"
            aria-label="Close portrait preview"
            disabled={isBusy}
            onClick={() => {
              if (!isBusy) onClose();
            }}
            className="inline-flex items-center justify-center rounded-lg p-1.5 text-text-muted border border-transparent hover:text-text-primary hover:bg-elevated active:bg-elevated/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
          >
            <X size={iconSizes.action} aria-hidden="true" />
            <span className="sr-only">Close</span>
          </button>
        </header>

        <div className="flex flex-col md:flex-row gap-5 p-4 md:p-5 items-center md:items-start">
          <div className="w-full max-w-[410px] shrink-0 flex flex-col items-center gap-3">
            <div
              className={`relative w-full max-h-[78dvh] ${previewAspectClass} overflow-hidden rounded-xl border border-border-subtle bg-base flex items-center justify-center`}
            >
              <canvas
                ref={canvasRef}
                data-testid="portrait-canvas"
                aria-hidden="true"
                className={`w-full h-full object-contain ${
                  state.status === "loading" ||
                  state.status === "empty" ||
                  state.status === "error" ||
                  state.status === "overflow"
                    ? "opacity-0 pointer-events-none"
                    : "opacity-100"
                }`}
              />

              <div className="sr-only" data-testid="portrait-sr-summary">
                {buildScreenReaderPageSummary(page)}
              </div>

              {state.status === "loading" && (
                <div
                  data-testid="portrait-skeleton"
                  className="absolute inset-0 flex flex-col gap-2.5 p-4 bg-base animate-pulse"
                >
                  <div className="h-1/5 w-full rounded-lg bg-elevated" />
                  <div className="h-1/5 w-full rounded-lg bg-elevated" />
                  <div className="h-1/5 w-full rounded-lg bg-elevated" />
                  <div className="h-1/5 w-full rounded-lg bg-elevated" />
                </div>
              )}

              {state.status === "error" && (
                <div
                  data-testid="portrait-error-state"
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center bg-base"
                >
                  <AlertTriangle
                    size={iconSizes.large}
                    className="text-danger"
                    aria-hidden="true"
                  />
                  <p className="text-xs text-text-primary leading-relaxed">
                    {state.message}
                  </p>
                  <button
                    type="button"
                    data-testid="portrait-retry-btn"
                    disabled={isBusy}
                    onClick={retry}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-medium bg-surface px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-elevated active:bg-elevated/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                  >
                    <RefreshCw size={iconSizes.metadata} aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                </div>
              )}

              {state.status === "overflow" && (
                <div
                  data-testid="portrait-overflow-state"
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center bg-base"
                >
                  <p className="text-sm font-semibold text-text-primary">
                    Too many games for one image
                  </p>
                  <p className="text-xs text-text-muted leading-relaxed">
                    Single image mode cannot fit all visible games without dropping covers below the minimum readable size.
                  </p>
                  <button
                    type="button"
                    data-testid="portrait-switch-carousel"
                    disabled={isBusy}
                    onClick={() => update({ mode: "carousel" })}
                    className="btn btn-primary btn-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Switch to carousel
                  </button>
                </div>
              )}

              {state.status === "empty" && (
                <div
                  data-testid="portrait-empty-state"
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center bg-base"
                >
                  <p className="text-sm font-semibold text-text-primary">
                    No games visible
                  </p>
                  <p className="text-xs text-text-muted leading-relaxed">
                    {hiddenCount > 0
                      ? "All ranked games are currently hidden from this preview. Use Restore all to bring them back."
                      : "Rank at least one game in this scope to generate a portrait preview."}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleRestoreAll}
                        className="btn btn-primary btn-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Restore all
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="portrait-back-btn"
                      disabled={isBusy}
                      onClick={onClose}
                      className="inline-flex items-center rounded-lg border border-border-medium bg-surface px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-elevated active:bg-elevated/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                    >
                      Back to rankings
                    </button>
                  </div>
                </div>
              )}
            </div>

            {page && page.total > 1 && (
              <div
                className="flex items-center justify-center gap-3"
                role="group"
                aria-label="Preview pages"
              >
                <button
                  type="button"
                  data-testid="portrait-prev-page"
                  aria-label="Previous page"
                  disabled={isBusy || page.number <= 1}
                  onClick={() => goTo(page.number - 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-base px-2.5 py-1 text-xs font-medium text-text-primary hover:border-border-medium hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                >
                  <ChevronLeft size={iconSizes.metadata} aria-hidden="true" />
                  <span>Previous</span>
                </button>
                <span
                  data-testid="portrait-page-indicator"
                  className="text-xs font-medium text-text-muted tabular-nums"
                >
                  Page {page.number} of {page.total}
                </span>
                <button
                  type="button"
                  data-testid="portrait-next-page"
                  aria-label="Next page"
                  disabled={isBusy || page.number >= page.total}
                  onClick={() => goTo(page.number + 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-base px-2.5 py-1 text-xs font-medium text-text-primary hover:border-border-medium hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                >
                  <span>Next</span>
                  <ChevronRight size={iconSizes.metadata} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          <div className="w-full min-w-0 flex-1 flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="portrait-save-btn"
                disabled={!isExportable || isBusy || !saveAvailable}
                onClick={() => {
                  void save();
                }}
                className="btn btn-primary btn-sm flex-1 min-w-[130px] justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
              >
                <Download size={iconSizes.action} aria-hidden="true" />
                <span>{state.status === "saving" ? "Saving..." : "Save PNG"}</span>
              </button>
              <button
                type="button"
                data-testid="portrait-copy-btn"
                disabled={!isExportable || isBusy}
                onClick={() => {
                  void copy();
                }}
                className="inline-flex items-center justify-center gap-1.5 flex-1 min-w-[130px] rounded-lg border border-border-medium bg-base px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-elevated active:bg-elevated/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
              >
                <Copy size={iconSizes.action} aria-hidden="true" />
                <span>{state.status === "copying" ? "Copying..." : "Copy image"}</span>
              </button>
            </div>

            {statusMessage && (
              <div
                role="status"
                aria-live="polite"
                data-testid="portrait-status-message"
                className="rounded-lg border border-border-subtle bg-base px-3 py-2 text-xs text-text-primary leading-relaxed"
              >
                {statusMessage}
              </div>
            )}

            {!saveAvailable && (
              <p className="text-xs text-text-muted">
                PNG saving is unavailable outside the desktop app.
              </p>
            )}

            {missingCount > 0 && state.status !== "error" && (
              <div
                data-testid="portrait-missing-warning"
                className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-text-primary"
              >
                <span>
                  {missingCount === 1
                    ? "1 cover could not be loaded and uses a fallback."
                    : `${missingCount} covers could not be loaded and use fallbacks.`}
                </span>
                <button
                  type="button"
                  data-testid="portrait-retry-btn"
                  disabled={isBusy}
                  onClick={retry}
                  className="shrink-0 inline-flex items-center gap-1 rounded-md border border-border-medium bg-surface px-2 py-1 text-xs font-medium text-text-primary hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                >
                  <RefreshCw size={iconSizes.metadata} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            <fieldset className="flex flex-col gap-1.5" disabled={isBusy}>
              <legend className="text-xs font-medium text-text-muted">Format</legend>
              <div className="flex flex-wrap gap-2">
                {FORMAT_OPTIONS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    data-testid={`portrait-format-${item.value}`}
                    aria-pressed={format === item.value}
                    disabled={isBusy}
                    onClick={() => update({ format: item.value })}
                    className={getButtonChoiceClass(format === item.value)}
                  >
                    {item.label} - {item.dimensions}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="flex flex-col gap-1.5" disabled={isBusy}>
              <legend className="text-xs font-medium text-text-muted">Layout mode</legend>
              <div className="flex flex-wrap gap-2">
                {MODE_OPTIONS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    data-testid={`portrait-mode-${item.value}`}
                    aria-pressed={options.mode === item.value}
                    disabled={isBusy}
                    onClick={() => update({ mode: item.value })}
                    className={getButtonChoiceClass(options.mode === item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="flex flex-col gap-1.5" disabled={isBusy}>
              <legend className="text-xs font-medium text-text-muted">Background</legend>
              <div className="flex flex-wrap gap-2">
                {STYLE_OPTIONS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    data-testid={`portrait-style-${item.value}`}
                    aria-pressed={options.style === item.value}
                    disabled={isBusy}
                    onClick={() => update({ style: item.value })}
                    className={getButtonChoiceClass(options.style === item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="flex flex-col gap-1.5" disabled={isBusy}>
              <legend className="text-xs font-medium text-text-muted">Overlays</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {OVERLAY_SWITCHES.map((item) => {
                  const checked = options[item.key];
                  return (
                    <label
                      key={item.key}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer select-none ${
                        checked
                          ? "border-accent/40 bg-accent/10 text-text-primary"
                          : "border-border-subtle bg-base text-text-muted hover:text-text-primary hover:border-border-medium"
                      } ${isBusy ? "opacity-50 pointer-events-none" : ""}`}
                    >
                      <span>{item.label}</span>
                      <input
                        type="checkbox"
                        role="switch"
                        data-testid={`portrait-toggle-${item.key}`}
                        checked={checked}
                        disabled={isBusy}
                        onChange={(e) => update({ [item.key]: e.target.checked })}
                        className="accent-accent h-3.5 w-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex flex-col gap-2 pt-2 border-t border-border-subtle">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={searchId}
                  className="text-xs font-medium text-text-muted"
                >
                  Included games ({visibleCount} / {rankedSnapshot.length})
                </label>
                <button
                  type="button"
                  data-testid="portrait-restore-all"
                  disabled={isBusy || hiddenCount === 0}
                  onClick={handleRestoreAll}
                  className="text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded disabled:opacity-50 disabled:pointer-events-none"
                >
                  Restore all
                </button>
              </div>

              <div className="relative">
                <Search
                  size={iconSizes.metadata}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted"
                  aria-hidden="true"
                />
                <input
                  id={searchId}
                  type="search"
                  data-testid="portrait-game-search"
                  value={searchQuery}
                  disabled={isBusy}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter ranked games"
                  className="w-full rounded-lg border border-border-subtle bg-base pl-8 pr-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                />
              </div>

              <ul
                data-testid="portrait-game-checklist"
                className="max-h-44 overflow-y-auto rounded-lg border border-border-subtle bg-base divide-y divide-border-subtle custom-scrollbar"
              >
                {filteredChecklist.length === 0 ? (
                  <li className="px-3 py-2 text-xs text-text-muted">
                    No matching games.
                  </li>
                ) : (
                  filteredChecklist.map((item) => {
                    const included = !options.hidden.has(item.appid);
                    return (
                      <li key={item.appid}>
                        <label
                          className={`flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-elevated/60 ${
                            included ? "text-text-primary" : "text-text-muted line-through"
                          } ${isBusy ? "opacity-50 pointer-events-none" : ""}`}
                        >
                          <input
                            type="checkbox"
                            data-testid={`portrait-game-toggle-${item.appid}`}
                            checked={included}
                            disabled={isBusy}
                            onChange={() => handleToggleGame(item.appid)}
                            className="accent-accent h-3.5 w-3.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                          <span className="w-4 shrink-0 font-semibold text-text-muted">
                            {item.tier}
                          </span>
                          <span className="min-w-0 truncate">{item.name}</span>
                        </label>
                      </li>
                    );
                  })
                )}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
