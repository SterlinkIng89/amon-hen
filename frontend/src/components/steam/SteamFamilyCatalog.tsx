import React, { useMemo, useState, useEffect, useId } from "react";
import type { backend } from "../../../wailsjs/go/models";

export interface SteamFamilyCatalogProps {
  readonly catalog: readonly backend.SteamTierCatalogItem[];
  readonly onAddToBacklog: (appid: number) => Promise<void>;
  readonly onAddToYear: (appid: number) => Promise<void>;
}

type ComparisonFilter = "all" | "mine" | "family_additions" | "unique" | "duplicates";

const PAGE_SIZE = 50;

function deduplicateOwners(
  owners: readonly backend.SteamFamilyOwner[] | undefined,
): backend.SteamFamilyOwner[] {
  if (!owners || owners.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: backend.SteamFamilyOwner[] = [];
  for (const owner of owners) {
    if (!owner.steamId || seen.has(owner.steamId)) {
      continue;
    }
    seen.add(owner.steamId);
    result.push(owner);
  }
  return result;
}

function getCoverageBanner(
  coverage: string,
  hasUnknownSelf: boolean,
): { title: string; detail: string; className: string } {
  switch (coverage) {
    case "complete":
      return {
        title: "Complete ownership coverage",
        detail: "Your library and all configured family profiles have fresh snapshots.",
        className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
      };
    case "stale":
      return {
        title: "Recorded / outdated ownership data",
        detail:
          "One or more profiles have outdated or failed snapshots. Counts reflect recorded snapshots, not current availability.",
        className: "border-amber-500/30 bg-amber-500/10 text-amber-300",
      };
    case "partial":
      return {
        title: "Partial ownership coverage",
        detail: hasUnknownSelf
          ? "Your own ownership snapshot or a family profile has never been synced. Missing-from-library comparisons exclude unverified entries."
          : "One or more configured family profiles have never been synced.",
        className: "border-amber-500/30 bg-amber-500/10 text-amber-300",
      };
    default:
      return {
        title: "Unknown ownership coverage",
        detail:
          "No usable ownership snapshots exist yet. Sync your Steam library and family profiles to compare ownership.",
        className: "border-border-subtle bg-surface text-text-muted",
      };
  }
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err.trim();
  }
  return fallback;
}

export function SteamFamilyCatalog({
  catalog,
  onAddToBacklog,
  onAddToYear,
}: SteamFamilyCatalogProps): React.JSX.Element {
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<ComparisonFilter>("all");
  const [memberFilter, setMemberFilter] = useState<string>("all");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [expandedAppIds, setExpandedAppIds] = useState<Record<number, boolean>>({});
  const [pendingAction, setPendingAction] = useState<{
    appid: number;
    kind: "backlog" | "year";
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const searchInputId = useId();
  const memberSelectId = useId();

  const normalizedItems = useMemo(() => {
    return catalog.map((item) => {
      const owners = deduplicateOwners(item.owners);
      return {
        item,
        owners,
        copyCount: owners.length,
      };
    });
  }, [catalog]);

  const ownerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of normalizedItems) {
      for (const owner of entry.owners) {
        if (!map.has(owner.steamId)) {
          map.set(owner.steamId, owner.isSelf ? `${owner.alias || "Me"} (You)` : owner.alias);
        }
      }
    }
    return Array.from(map.entries()).map(([steamId, label]) => ({ steamId, label }));
  }, [normalizedItems]);

  const globalCoverage = useMemo(() => {
    if (catalog.length === 0) {
      return "unknown";
    }
    return catalog[0].ownershipCoverage || "unknown";
  }, [catalog]);

  const hasUnknownSelf = useMemo(
    () => catalog.some((item) => item.ownedByMe === null || item.ownedByMe === undefined),
    [catalog],
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedItems.filter(({ item, owners, copyCount }) => {
      if (q) {
        const nameMatch = item.game.name.toLowerCase().includes(q);
        const appIdMatch = String(item.game.appid).includes(q);
        if (!nameMatch && !appIdMatch) {
          return false;
        }
      }

      if (memberFilter !== "all" && !owners.some((o) => o.steamId === memberFilter)) {
        return false;
      }

      switch (filter) {
        case "mine":
          return item.ownedByMe === true || owners.some((o) => o.isSelf);
        case "family_additions":
          return item.ownedByMe === false && owners.some((o) => !o.isSelf);
        case "unique":
          return copyCount === 1;
        case "duplicates":
          return copyCount > 1;
        default:
          return true;
      }
    });
  }, [normalizedItems, searchQuery, memberFilter, filter]);

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [searchQuery, memberFilter, filter]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleLimit),
    [filteredItems, visibleLimit],
  );

  const coverageBanner = getCoverageBanner(globalCoverage, hasUnknownSelf);

  const toggleExpanded = (appid: number) => {
    setExpandedAppIds((prev) => ({
      ...prev,
      [appid]: !prev[appid],
    }));
  };

  const handleAction = async (appid: number, kind: "backlog" | "year") => {
    setPendingAction({ appid, kind });
    setActionError(null);
    try {
      if (kind === "backlog") {
        await onAddToBacklog(appid);
      } else {
        await onAddToYear(appid);
      }
    } catch (err) {
      setActionError(
        getErrorMessage(
          err,
          kind === "backlog" ? "Failed to add game to backlog." : "Failed to add game to year.",
        ),
      );
    } finally {
      setPendingAction(null);
    }
  };

  const filterTabs: ReadonlyArray<{ id: ComparisonFilter; label: string }> = [
    { id: "all", label: "All" },
    { id: "mine", label: "Mine" },
    { id: "family_additions", label: "Family additions" },
    { id: "unique", label: "Unique contributions" },
    { id: "duplicates", label: "Multiple copies" },
  ];

  return (
    <section
      aria-label="Steam family ownership catalog"
      className="flex flex-col gap-4 rounded-xl border border-border-subtle bg-surface-elevated p-4"
    >
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-text-main">
              Family Library Comparison
            </h2>
            <p className="text-xs text-text-muted">
              Compare detected ownership across your library and family profiles.
            </p>
          </div>
          <span
            data-testid="family-catalog-count"
            className="text-xs font-medium tabular-nums text-text-muted"
          >
            {filteredItems.length} {filteredItems.length === 1 ? "game" : "games"}
          </span>
        </div>

        <div
          data-testid="family-coverage-banner"
          className={`rounded-lg border px-3 py-2 text-xs ${coverageBanner.className}`}
        >
          <div className="font-medium">{coverageBanner.title}</div>
          <div className="mt-0.5 opacity-90">{coverageBanner.detail}</div>
        </div>
      </header>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[200px] flex-1">
            <label htmlFor={searchInputId} className="sr-only">
              Search games by title or AppID
            </label>
            <input
              id={searchInputId}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title or AppID..."
              data-testid="family-catalog-search"
              className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-sm text-text-main placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor={memberSelectId} className="text-xs text-text-muted">
              By member
            </label>
            <select
              id={memberSelectId}
              value={memberFilter}
              onChange={(e) => setMemberFilter(e.target.value)}
              data-testid="family-catalog-member-filter"
              className="rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-text-main focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <option value="all">All members</option>
              {ownerOptions.map((opt) => (
                <option key={opt.steamId} value={opt.steamId}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Ownership filters">
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                aria-pressed={active}
                data-testid={`family-filter-${tab.id}`}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? "border-accent bg-accent/15 text-text-main"
                    : "border-border-subtle bg-surface text-text-muted hover:text-text-main"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {filter === "family_additions" && hasUnknownSelf && (
          <p
            data-testid="family-additions-unknown-self-note"
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
          >
            Your own ownership snapshot is missing or outdated, so unverified games are excluded
            from Family additions.
          </p>
        )}

        {actionError && (
          <div
            role="alert"
            data-testid="family-catalog-action-error"
            className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {actionError}
          </div>
        )}
      </div>

      {visibleItems.length === 0 ? (
        <div
          data-testid="family-catalog-empty"
          className="rounded-lg border border-dashed border-border-subtle bg-surface px-4 py-8 text-center text-sm text-text-muted"
        >
          No games match the current ownership filters.
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {visibleItems.map(({ item, owners, copyCount }) => {
            const appid = item.game.appid;
            const isExpanded = Boolean(expandedAppIds[appid]);
            const isBacklogBusy =
              pendingAction?.appid === appid && pendingAction.kind === "backlog";
            const isYearBusy = pendingAction?.appid === appid && pendingAction.kind === "year";
            const hasStaleOwner = owners.some((o) => o.stale);

            return (
              <li
                key={appid}
                data-testid={`family-catalog-item-${appid}`}
                className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {item.game.headerUrl && (
                      <img
                        src={item.game.headerUrl}
                        alt=""
                        className="h-9 w-16 shrink-0 rounded object-cover"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-text-main">
                          {item.game.name}
                        </span>
                        {copyCount > 1 && (
                          <span
                            data-testid={`duplicate-badge-${appid}`}
                            className="inline-flex items-center rounded border border-border-subtle bg-surface-elevated px-1.5 py-0.5 text-xs font-medium tabular-nums text-text-main"
                            title={
                              hasStaleOwner || item.ownershipCoverage === "stale"
                                ? "Recorded / outdated detected copies"
                                : "Detected copies across group"
                            }
                          >
                            ×{copyCount}
                            {hasStaleOwner || item.ownershipCoverage === "stale"
                              ? " (Recorded)"
                              : ""}
                          </span>
                        )}
                        {copyCount === 1 && (
                          <span className="inline-flex items-center rounded border border-border-subtle bg-surface-elevated px-1.5 py-0.5 text-xs text-text-muted">
                            Unique
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                        <span className="tabular-nums">AppID {appid}</span>
                        {copyCount === 0 && <span>No ownership snapshot</span>}
                        {copyCount > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(appid)}
                            aria-expanded={isExpanded}
                            data-testid={`toggle-owners-${appid}`}
                            className="underline decoration-border-subtle underline-offset-2 hover:text-text-main focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            {isExpanded ? "Hide owners" : `Owners (${copyCount})`}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pendingAction !== null}
                      onClick={() => void handleAction(appid, "backlog")}
                      data-testid={`add-backlog-${appid}`}
                      className="rounded-lg border border-border-subtle bg-surface-elevated px-2.5 py-1 text-xs font-medium text-text-main hover:bg-surface disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {isBacklogBusy ? "Adding..." : "Add to backlog"}
                    </button>
                    <button
                      type="button"
                      disabled={pendingAction !== null}
                      onClick={() => void handleAction(appid, "year")}
                      data-testid={`add-year-${appid}`}
                      className="rounded-lg border border-border-subtle bg-surface-elevated px-2.5 py-1 text-xs font-medium text-text-main hover:bg-surface disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {isYearBusy ? "Adding..." : "Add to year"}
                    </button>
                  </div>
                </div>

                {isExpanded && owners.length > 0 && (
                  <ul
                    data-testid={`owners-list-${appid}`}
                    className="mt-1 flex flex-wrap gap-1.5 border-t border-border-subtle pt-2"
                  >
                    {owners.map((owner) => (
                      <li
                        key={owner.steamId}
                        className="inline-flex items-center gap-1.5 rounded border border-border-subtle bg-surface-elevated px-2 py-0.5 text-xs text-text-main"
                      >
                        <span>
                          {owner.isSelf ? `${owner.alias || "Me"} (You)` : owner.alias}
                        </span>
                        <span className="text-text-muted">
                          {owner.stale ? "Recorded / outdated" : "Fresh"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {visibleLimit < filteredItems.length && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
            data-testid="family-catalog-show-more"
            className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-text-main hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Show more ({filteredItems.length - visibleLimit} remaining)
          </button>
        </div>
      )}
    </section>
  );
}
