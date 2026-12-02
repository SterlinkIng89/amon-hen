import React, { useState, useEffect, useMemo, useRef, useId } from "react";
import { backend } from "../../../wailsjs/go/models";
import { SearchSteamGames, AddSteamTierGame } from "../../../wailsjs/go/backend/App";

export interface SteamTierGamePickerProps {
  readonly catalog: readonly backend.SteamTierCatalogItem[];
  readonly onSelect: (appid: number) => Promise<void>;
  readonly onCatalogChanged: () => Promise<void>;
  readonly onClose: () => void;
}

type SourceFilter = "all" | "own" | "family" | "manual" | "archived";

type StoreSearchState =
  | { status: "idle"; results: readonly backend.SteamSearchResult[]; error: null }
  | { status: "loading"; results: readonly backend.SteamSearchResult[]; error: null }
  | { status: "success"; results: readonly backend.SteamSearchResult[]; error: null }
  | { status: "error"; results: readonly backend.SteamSearchResult[]; error: string };

const PAGE_SIZE = 50;

function formatPersonalPlaytime(item: backend.SteamTierCatalogItem): string {
  if (!item.personalPlaytimeKnown) {
    return "Unknown hours";
  }
  const hours = item.game.playtimeHours;
  if (hours % 1 === 0) {
    return `${hours}h`;
  }
  return `${hours.toFixed(1)}h`;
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

function parsePositiveAppId(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

export function SteamTierGamePicker({
  catalog,
  onSelect,
  onCatalogChanged,
  onClose,
}: SteamTierGamePickerProps): React.JSX.Element {
  const [searchQuery, setSearchQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const [storeSearchOpen, setStoreSearchOpen] = useState(false);
  const [storeQuery, setStoreQuery] = useState("");
  const [storeState, setStoreState] = useState<StoreSearchState>({
    status: "idle",
    results: [],
    error: null,
  });
  const storeSeqRef = useRef(0);
  const [storeRetryNonce, setStoreRetryNonce] = useState(0);

  const [manualOpen, setManualOpen] = useState(false);
  const [manualAppId, setManualAppId] = useState("");
  const [manualTitle, setManualTitle] = useState("");

  const [isSaving, setIsSaving] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const searchInputId = useId();
  const ownerSelectId = useId();
  const storeInputId = useId();
  const manualAppIdInputId = useId();
  const manualTitleInputId = useId();

  const ownerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of catalog) {
      for (const owner of item.owners ?? []) {
        if (!map.has(owner.steamId)) {
          map.set(owner.steamId, owner.isSelf ? `${owner.alias || "Me"} (You)` : owner.alias);
        }
      }
    }
    return Array.from(map.entries()).map(([steamId, label]) => ({ steamId, label }));
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (q) {
        const nameMatch = item.game.name.toLowerCase().includes(q);
        const appIdMatch = String(item.game.appid).includes(q);
        if (!nameMatch && !appIdMatch) {
          return false;
        }
      }

      const owners = item.owners ?? [];
      const hasSelfOwner = item.ownedByMe === true || owners.some((o) => o.isSelf);
      const hasFamilyOwner = owners.some((o) => !o.isSelf);

      if (sourceFilter === "own" && !hasSelfOwner) return false;
      if (sourceFilter === "family" && !hasFamilyOwner) return false;
      if (sourceFilter === "manual" && !item.manuallyAdded) return false;
      if (sourceFilter === "archived" && !item.archived) return false;

      if (ownerFilter !== "all" && !owners.some((o) => o.steamId === ownerFilter)) {
        return false;
      }

      return true;
    });
  }, [catalog, searchQuery, sourceFilter, ownerFilter]);

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
    setHighlightedIndex(0);
  }, [searchQuery, sourceFilter, ownerFilter]);

  const visibleItems = useMemo(
    () => filteredCatalog.slice(0, visibleLimit),
    [filteredCatalog, visibleLimit],
  );

  useEffect(() => {
    if (visibleItems.length === 0) {
      setHighlightedIndex(0);
    } else if (highlightedIndex >= visibleItems.length) {
      setHighlightedIndex(visibleItems.length - 1);
    }
  }, [visibleItems.length, highlightedIndex]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSaving) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSaving, onClose]);

  // Explicit debounced Steam Store search (only runs when user opens Store Search)
  useEffect(() => {
    if (!storeSearchOpen) return;
    const trimmed = storeQuery.trim();
    if (!trimmed) {
      storeSeqRef.current += 1;
      setStoreState({ status: "idle", results: [], error: null });
      return;
    }

    const seq = ++storeSeqRef.current;
    let active = true;
    setStoreState((prev) => ({ status: "loading", results: prev.results, error: null }));

    const timer = setTimeout(() => {
      SearchSteamGames(trimmed)
        .then((items) => {
          if (!active || seq !== storeSeqRef.current) return;
          setStoreState({
            status: "success",
            results: items ?? [],
            error: null,
          });
        })
        .catch((err) => {
          if (!active || seq !== storeSeqRef.current) return;
          setStoreState({
            status: "error",
            results: [],
            error: getErrorMessage(err, "Failed to search Steam store."),
          });
        });
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [storeSearchOpen, storeQuery, storeRetryNonce]);

  const handleSelectLocalGame = async (appid: number) => {
    if (isSaving) return;
    if (!Number.isSafeInteger(appid) || appid <= 0) {
      setMutationError("Selected game does not have a valid positive Steam AppID.");
      return;
    }

    setIsSaving(true);
    setMutationError(null);
    try {
      await onSelect(appid);
    } catch (err) {
      setMutationError(getErrorMessage(err, "Failed to select game."));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelectStoreResult = async (result: backend.SteamSearchResult) => {
    if (isSaving) return;
    const appid = parsePositiveAppId(result.appId);
    const title = result.name.trim();
    if (appid === null || !title) {
      setMutationError("Selected Steam store result is missing a valid AppID or title.");
      return;
    }

    setIsSaving(true);
    setMutationError(null);
    try {
      await AddSteamTierGame(appid, title);
      await onCatalogChanged();
      await onSelect(appid);
    } catch (err) {
      setMutationError(getErrorMessage(err, "Failed to add selected Steam game."));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const appid = parsePositiveAppId(manualAppId);
    const title = manualTitle.trim();
    if (appid === null) {
      setMutationError("AppID must be a positive integer.");
      return;
    }
    if (!title) {
      setMutationError("Game title is required.");
      return;
    }

    setIsSaving(true);
    setMutationError(null);
    try {
      await AddSteamTierGame(appid, title);
      await onCatalogChanged();
      await onSelect(appid);
    } catch (err) {
      setMutationError(getErrorMessage(err, "Failed to add manual game."));
    } finally {
      setIsSaving(false);
    }
  };

  const handleCatalogKeyDown = (e: React.KeyboardEvent) => {
    if (visibleItems.length === 0 || isSaving) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.min(prev + 1, visibleItems.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = visibleItems[highlightedIndex];
      if (target) {
        void handleSelectLocalGame(target.game.appid);
      }
    }
  };

  const remainingCount = Math.max(0, filteredCatalog.length - visibleItems.length);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="steam-tier-picker-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60"
      onClick={() => {
        if (!isSaving) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl bg-surface border border-border-subtle rounded-2xl shadow-sm flex flex-col max-h-[88vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-subtle bg-elevated/40">
          <div>
            <h3
              id="steam-tier-picker-title"
              className="text-sm font-semibold tracking-tight text-text-primary"
            >
              Add Game to Journal or Tier List
            </h3>
            <p className="text-xs text-text-muted mt-0.5">
              Search your personal, family, and manual Steam catalog—including zero-hour and unplayed titles.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close picker"
            data-testid="picker-close-btn"
            className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-elevated transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {mutationError && (
            <div
              role="alert"
              data-testid="picker-mutation-error"
              className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-400"
            >
              {mutationError}
            </div>
          )}

          {/* Local catalog search & filters */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-8 space-y-1">
                <label
                  htmlFor={searchInputId}
                  className="block text-[11px] font-medium text-text-secondary"
                >
                  Filter local catalog
                </label>
                <input
                  id={searchInputId}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleCatalogKeyDown}
                  placeholder="Search by game title or AppID..."
                  data-testid="picker-search-input"
                  className="w-full rounded-lg bg-elevated/60 border border-border-subtle px-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
              </div>

              <div className="sm:col-span-4 space-y-1">
                <label
                  htmlFor={ownerSelectId}
                  className="block text-[11px] font-medium text-text-secondary"
                >
                  Owner
                </label>
                <select
                  id={ownerSelectId}
                  value={ownerFilter}
                  onChange={(e) => setOwnerFilter(e.target.value)}
                  data-testid="picker-owner-select"
                  className="w-full rounded-lg bg-elevated/60 border border-border-subtle px-2.5 py-1.5 text-xs text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <option value="all">All owners</option>
                  {ownerOptions.map((opt) => (
                    <option key={opt.steamId} value={opt.steamId}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Source filter pills */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Source filter">
              {(
                [
                  { id: "all", label: "All sources" },
                  { id: "own", label: "Own library" },
                  { id: "family", label: "Family" },
                  { id: "manual", label: "Manual" },
                  { id: "archived", label: "Archived" },
                ] as const
              ).map((tab) => {
                const active = sourceFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSourceFilter(tab.id)}
                    aria-pressed={active}
                    data-testid={`picker-source-${tab.id}`}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      active
                        ? "bg-accent/15 text-text-primary border-accent/40"
                        : "bg-elevated/40 text-text-secondary border-border-subtle hover:bg-elevated"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Local catalog results */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-text-muted tabular-nums">
              <span>
                Showing {visibleItems.length} of {filteredCatalog.length} catalog games
              </span>
              {visibleItems.length > 0 && <span>Use Arrow keys + Enter to select</span>}
            </div>

            {visibleItems.length === 0 ? (
              <div
                data-testid="picker-empty-catalog"
                className="p-6 text-center rounded-xl border border-dashed border-border-subtle bg-elevated/20 space-y-1"
              >
                <p className="text-xs font-medium text-text-secondary">
                  No matching games in your local catalog
                </p>
                <p className="text-[11px] text-text-muted">
                  Try clearing filters, searching the Steam store below, or adding an AppID manually.
                </p>
              </div>
            ) : (
              <ul
                role="listbox"
                aria-label="Catalog games"
                className="space-y-1.5 max-h-64 overflow-y-auto pr-1"
              >
                {visibleItems.map((item, idx) => {
                  const isHighlighted = idx === highlightedIndex;
                  const owners = item.owners ?? [];
                  const isUnavailable =
                    item.ownershipCoverage === "stale" || item.ownershipCoverage === "unknown";

                  return (
                    <li
                      key={item.game.appid}
                      role="option"
                      aria-selected={isHighlighted}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectLocalGame(item.game.appid)}
                        disabled={isSaving}
                        data-testid={`picker-item-${item.game.appid}`}
                        className={`w-full text-left flex items-center justify-between gap-3 p-2.5 rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 ${
                          isHighlighted
                            ? "bg-elevated border-accent/50"
                            : "bg-elevated/30 border-border-subtle hover:bg-elevated/70"
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-text-primary truncate">
                              {item.game.name}
                            </span>
                            <span className="text-[10px] font-mono text-text-muted tabular-nums">
                              #{item.game.appid}
                            </span>
                            {item.manuallyAdded && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-surface text-text-secondary border border-border-subtle">
                                Manual
                              </span>
                            )}
                            {item.archived && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                Archived
                              </span>
                            )}
                            {isUnavailable && !item.archived && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-surface text-text-muted border border-border-subtle">
                                Unavailable
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-text-muted">
                            <span className="tabular-nums">
                              {formatPersonalPlaytime(item)}
                            </span>
                            {owners.length > 0 && (
                              <span data-testid={`picker-owners-${item.game.appid}`}>
                                Owners:{" "}
                                {owners
                                  .map((o) =>
                                    o.isSelf
                                      ? `${o.alias || "Me"} (You)`
                                      : o.stale
                                        ? `${o.alias} (stale)`
                                        : o.alias,
                                  )
                                  .join(", ")}
                              </span>
                            )}
                          </div>
                        </div>

                        <span className="shrink-0 text-[11px] font-medium text-accent">
                          Select
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {remainingCount > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                  data-testid="picker-load-more-btn"
                  className="w-full py-1.5 rounded-lg text-xs font-medium bg-elevated/60 text-text-primary border border-border-subtle hover:bg-elevated transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent tabular-nums"
                >
                  Load more ({Math.min(PAGE_SIZE, remainingCount)} of {remainingCount} remaining)
                </button>
              </div>
            )}
          </div>

          {/* Explicit Steam Store search & Manual AppID fallback */}
          <div className="pt-3 border-t border-border-subtle space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setStoreSearchOpen((prev) => !prev);
                  if (!storeQuery && searchQuery.trim()) {
                    setStoreQuery(searchQuery.trim());
                  }
                }}
                data-testid="picker-toggle-store-btn"
                className="px-3 py-1.5 rounded-lg text-xs font-medium border border-border-subtle bg-elevated/40 text-text-primary hover:bg-elevated transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {storeSearchOpen ? "Hide Steam store search" : "Search Steam store"}
              </button>

              <button
                type="button"
                onClick={() => setManualOpen((prev) => !prev)}
                data-testid="picker-toggle-manual-btn"
                className="px-3 py-1.5 rounded-lg text-xs font-medium border border-border-subtle bg-elevated/40 text-text-primary hover:bg-elevated transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {manualOpen ? "Hide manual AppID" : "Add by AppID"}
              </button>
            </div>

            {storeSearchOpen && (
              <div
                data-testid="picker-store-section"
                className="p-3 rounded-xl bg-elevated/30 border border-border-subtle space-y-2.5"
              >
                <div className="space-y-1">
                  <label
                    htmlFor={storeInputId}
                    className="block text-[11px] font-medium text-text-secondary"
                  >
                    Search Steam store (select a match explicitly)
                  </label>
                  <input
                    id={storeInputId}
                    type="text"
                    value={storeQuery}
                    onChange={(e) => setStoreQuery(e.target.value)}
                    placeholder="Type exact game title to search Steam..."
                    data-testid="picker-store-input"
                    className="w-full rounded-lg bg-surface border border-border-subtle px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                </div>

                {storeState.status === "loading" && (
                  <div className="space-y-1.5" aria-label="Searching Steam store">
                    <div className="h-9 rounded-lg bg-surface/60 animate-pulse" />
                    <div className="h-9 rounded-lg bg-surface/60 animate-pulse" />
                  </div>
                )}

                {storeState.status === "error" && (
                  <div
                    role="alert"
                    data-testid="picker-store-error"
                    className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300"
                  >
                    <span>{storeState.error}</span>
                    <button
                      type="button"
                      onClick={() => setStoreRetryNonce((n) => n + 1)}
                      data-testid="picker-store-retry-btn"
                      className="px-2 py-0.5 rounded border border-red-500/30 hover:bg-red-500/15 cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {storeState.status === "success" && storeState.results.length === 0 && (
                  <p className="text-[11px] text-text-muted">
                    No Steam store results found for &ldquo;{storeQuery.trim()}&rdquo;.
                  </p>
                )}

                {storeState.results.length > 0 && (
                  <ul className="space-y-1 max-h-40 overflow-y-auto">
                    {storeState.results.map((res) => (
                      <li key={res.appId}>
                        <button
                          type="button"
                          onClick={() => void handleSelectStoreResult(res)}
                          disabled={isSaving}
                          data-testid={`picker-store-result-${res.appId}`}
                          className="w-full text-left flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle hover:bg-elevated transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <span className="text-xs text-text-primary truncate">
                            {res.name}{" "}
                            <span className="font-mono text-[10px] text-text-muted">
                              #{res.appId}
                            </span>
                          </span>
                          <span className="text-[11px] font-medium text-accent shrink-0">
                            Add &amp; select
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {manualOpen && (
              <form
                onSubmit={handleSubmitManual}
                data-testid="picker-manual-form"
                className="p-3 rounded-xl bg-elevated/30 border border-border-subtle grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-4 space-y-1">
                  <label
                    htmlFor={manualAppIdInputId}
                    className="block text-[11px] font-medium text-text-secondary"
                  >
                    Steam AppID
                  </label>
                  <input
                    id={manualAppIdInputId}
                    type="text"
                    value={manualAppId}
                    onChange={(e) => setManualAppId(e.target.value)}
                    disabled={isSaving}
                    placeholder="e.g. 413150"
                    data-testid="picker-manual-appid"
                    className="w-full rounded-lg bg-surface border border-border-subtle px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                </div>
                <div className="sm:col-span-5 space-y-1">
                  <label
                    htmlFor={manualTitleInputId}
                    className="block text-[11px] font-medium text-text-secondary"
                  >
                    Game title
                  </label>
                  <input
                    id={manualTitleInputId}
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    disabled={isSaving}
                    placeholder="e.g. Stardew Valley"
                    data-testid="picker-manual-title"
                    className="w-full rounded-lg bg-surface border border-border-subtle px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    disabled={isSaving}
                    data-testid="picker-manual-submit"
                    className="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    {isSaving ? "Saving..." : "Add & select"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
