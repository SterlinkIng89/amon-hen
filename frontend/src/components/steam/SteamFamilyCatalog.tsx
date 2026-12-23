import React, { useMemo, useState, useEffect, useId } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookmarkPlus,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Gamepad2,
  Info,
  Search,
  User,
  Users,
} from "lucide-react";
import type { backend } from "../../../wailsjs/go/models";
import { Tooltip } from "../ui/Tooltip";

export interface SteamFamilyCatalogProps {
  readonly catalog: readonly backend.SteamTierCatalogItem[];
  readonly onAddToBacklog: (appid: number) => Promise<void>;
  readonly onAddToYear: (appid: number) => Promise<void>;
}

type ComparisonFilter = "all" | "mine" | "family_additions" | "unique" | "duplicates";

interface CoverageBannerInfo {
  readonly title: string;
  readonly detail: string;
  readonly className: string;
  readonly Icon: typeof CheckCircle2;
}

const PAGE_SIZE = 50;

const FILTER_TABS: ReadonlyArray<{ id: ComparisonFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "mine", label: "Mine" },
  { id: "family_additions", label: "Family additions" },
  { id: "unique", label: "Unique contributions" },
  { id: "duplicates", label: "Multiple copies" },
];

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

function formatOwnerLabel(owner: backend.SteamFamilyOwner): string {
  const alias = owner.alias?.trim() ?? "";
  if (owner.isSelf) {
    return `${alias || "Me"} (You)`;
  }
  return alias || owner.steamId || "Unknown member";
}

function getCoverageBanner(
  coverage: string,
  hasUnknownSelf: boolean,
): CoverageBannerInfo {
  switch (coverage) {
    case "complete":
      return {
        title: "Complete ownership coverage",
        detail: "Your library and all configured family profiles have fresh snapshots.",
        className: "border-success/30 bg-success/10 text-success",
        Icon: CheckCircle2,
      };
    case "stale":
      return {
        title: "Recorded / outdated ownership data",
        detail:
          "One or more profiles have outdated or failed snapshots. Counts reflect recorded snapshots, not current availability.",
        className: "border-warning/30 bg-warning/10 text-warning",
        Icon: AlertTriangle,
      };
    case "partial":
      return {
        title: "Partial ownership coverage",
        detail: hasUnknownSelf
          ? "Your own ownership snapshot or a family profile has never been synced. Missing-from-library comparisons exclude unverified entries."
          : "One or more configured family profiles have never been synced.",
        className: "border-warning/30 bg-warning/10 text-warning",
        Icon: AlertTriangle,
      };
    default:
      return {
        title: "Unknown ownership coverage",
        detail:
          "No usable ownership snapshots exist yet. Sync your Steam library and family profiles to compare ownership.",
        className: "border-info/30 bg-info/10 text-info",
        Icon: Info,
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
  const [failedArtworkIds, setFailedArtworkIds] = useState<Record<number, boolean>>({});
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
          map.set(owner.steamId, formatOwnerLabel(owner));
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
  const hasActiveFilters = searchQuery.trim().length > 0 || memberFilter !== "all" || filter !== "all";

  const resetFilters = () => {
    setSearchQuery("");
    setMemberFilter("all");
    setFilter("all");
  };

  const toggleExpanded = (appid: number) => {
    setExpandedAppIds((prev) => ({
      ...prev,
      [appid]: !prev[appid],
    }));
  };

  const markArtworkFailed = (appid: number) => {
    setFailedArtworkIds((prev) => (prev[appid] ? prev : { ...prev, [appid]: true }));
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

  return (
    <section
      aria-label="Steam family ownership catalog"
      className="flex flex-col gap-4 rounded-lg border border-border-subtle bg-surface p-4"
    >
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold tracking-tight text-text-primary">
              Family Library Comparison
            </h2>
            <p className="text-xs text-text-muted mt-0.5 leading-relaxed">
              Compare detected ownership across your library and family profiles.
            </p>
          </div>
          <span
            data-testid="family-catalog-count"
            className="inline-flex items-center rounded-sm border border-border-subtle bg-elevated px-2.5 py-1 text-xs font-medium tabular-nums text-text-secondary shrink-0"
          >
            {filteredItems.length} {filteredItems.length === 1 ? "game" : "games"}
          </span>
        </div>

        <div
          data-testid="family-coverage-banner"
          className={`flex items-start gap-2 rounded-sm border px-3 py-2 text-xs ${coverageBanner.className}`}
        >
          <coverageBanner.Icon className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <div className="font-semibold">{coverageBanner.title}</div>
            <div className="mt-0.5 leading-relaxed">{coverageBanner.detail}</div>
          </div>
        </div>
      </header>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <label htmlFor={searchInputId} className="sr-only">
              Search games by title or AppID
            </label>
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
              aria-hidden="true"
            />
            <input
              id={searchInputId}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title or AppID..."
              data-testid="family-catalog-search"
              className="control w-full pl-8"
            />
          </div>

          <div className="flex items-center gap-2 max-w-full">
            <label htmlFor={memberSelectId} className="text-xs font-medium text-text-muted shrink-0">
              By member
            </label>
            <select
              id={memberSelectId}
              value={memberFilter}
              onChange={(e) => setMemberFilter(e.target.value)}
              data-testid="family-catalog-member-filter"
              className="control-sm min-w-[160px] max-w-full"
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
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                aria-pressed={active}
                data-testid={`family-filter-${tab.id}`}
                className={`inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                  active
                    ? "border-border-accent bg-accent-dim text-text-primary font-semibold"
                    : "border-border-subtle bg-elevated text-text-muted font-medium hover:border-border-medium hover:text-text-primary"
                }`}
              >
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {filter === "family_additions" && hasUnknownSelf && (
          <p
            data-testid="family-additions-unknown-self-note"
            className="flex items-start gap-2 rounded-sm border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="leading-relaxed">
              Your own ownership snapshot is missing or outdated, so unverified games are excluded
              from Family additions.
            </span>
          </p>
        )}

        {actionError && (
          <div
            role="alert"
            data-testid="family-catalog-action-error"
            className="flex items-start gap-2 rounded-sm border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="min-w-0 break-words">{actionError}</span>
          </div>
        )}
      </div>

      {visibleItems.length === 0 ? (
        <div
          data-testid="family-catalog-empty"
          className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border-subtle bg-elevated/30 px-4 py-8 text-center"
        >
          <Gamepad2 className="h-6 w-6 text-text-muted" aria-hidden="true" />
          <p className="text-xs font-medium text-text-primary">
            No games match the current ownership filters.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="btn btn-secondary btn-sm mt-1"
            >
              Reset filters
            </button>
          )}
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
            const isRecorded = hasStaleOwner || item.ownershipCoverage === "stale";
            const showArtwork = Boolean(item.game.headerUrl) && !failedArtworkIds[appid];
            const gameName = item.game.name || `AppID ${appid}`;

            return (
              <li
                key={appid}
                data-testid={`family-catalog-item-${appid}`}
                className="flex flex-col gap-2 rounded-md border border-border-subtle bg-elevated/40 p-3 transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {showArtwork ? (
                      <img
                        src={item.game.headerUrl}
                        alt=""
                        loading="lazy"
                        onError={() => markArtworkFailed(appid)}
                        className="h-9 w-16 shrink-0 rounded-sm border border-border-subtle object-cover bg-card"
                      />
                    ) : (
                      <div
                        data-testid={`artwork-fallback-${appid}`}
                        aria-hidden="true"
                        className="flex h-9 w-16 shrink-0 items-center justify-center rounded-sm border border-border-subtle bg-card text-text-muted"
                      >
                        <Gamepad2 className="h-4 w-4" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className="truncate max-w-full text-sm font-medium text-text-primary"
                          title={gameName}
                        >
                          {gameName}
                        </span>
                        {copyCount > 1 && (
                          <Tooltip
                            label={
                              isRecorded
                                ? "Recorded or outdated detected copies"
                                : "Detected copies across group"
                            }
                          >
                            <span
                              data-testid={`duplicate-badge-${appid}`}
                              className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-xs font-medium tabular-nums shrink-0 ${
                                isRecorded
                                  ? "border-warning/30 bg-warning/10 text-warning"
                                  : "border-info/30 bg-info/10 text-info"
                              }`}
                            >
                              <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                ×{copyCount}
                                {isRecorded ? " (Recorded)" : ""}
                              </span>
                            </span>
                          </Tooltip>
                        )}
                        {copyCount === 1 && (
                          <span className="inline-flex items-center rounded-sm border border-border-subtle bg-card px-1.5 py-0.5 text-xs font-medium text-text-secondary shrink-0">
                            Unique
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-text-muted">
                        <span className="tabular-nums font-mono">AppID {appid}</span>
                        <span aria-hidden="true">-</span>
                        {copyCount === 0 && <span>No ownership snapshot</span>}
                        {copyCount > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(appid)}
                            aria-expanded={isExpanded}
                            data-testid={`toggle-owners-${appid}`}
                            className="inline-flex items-center gap-1 rounded-sm underline decoration-border-medium underline-offset-2 text-text-secondary hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base"
                          >
                            <span>{isExpanded ? "Hide owners" : `Owners (${copyCount})`}</span>
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Tooltip label="Add this game to your backlog">
                      <button
                        type="button"
                        disabled={pendingAction !== null}
                        onClick={() => void handleAction(appid, "backlog")}
                        data-testid={`add-backlog-${appid}`}
                        className="btn btn-secondary btn-sm"
                      >
                        <BookmarkPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{isBacklogBusy ? "Adding..." : "Add to backlog"}</span>
                      </button>
                    </Tooltip>
                    <Tooltip label="Add this game to your yearly play journal">
                      <button
                        type="button"
                        disabled={pendingAction !== null}
                        onClick={() => void handleAction(appid, "year")}
                        data-testid={`add-year-${appid}`}
                        className="btn btn-secondary btn-sm"
                      >
                        <CalendarPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{isYearBusy ? "Adding..." : "Add to year"}</span>
                      </button>
                    </Tooltip>
                  </div>
                </div>

                {isExpanded && owners.length > 0 && (
                  <ul
                    data-testid={`owners-list-${appid}`}
                    className="mt-1 flex flex-wrap gap-1.5 border-t border-border-subtle pt-2"
                  >
                    {owners.map((owner) => {
                      const OwnerIcon = owner.isSelf ? User : Users;
                      const FreshnessIcon = owner.stale ? AlertTriangle : CheckCircle2;
                      return (
                        <li
                          key={owner.steamId}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-sm border border-border-subtle bg-card px-2 py-0.5 text-xs text-text-primary"
                        >
                          <OwnerIcon className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
                          <span className="truncate">{formatOwnerLabel(owner)}</span>
                          <span className="text-text-muted" aria-hidden="true">-</span>
                          <span
                            className={`inline-flex items-center gap-1 shrink-0 font-medium ${
                              owner.stale ? "text-warning" : "text-success"
                            }`}
                          >
                            <FreshnessIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{owner.stale ? "Recorded / outdated" : "Fresh"}</span>
                          </span>
                        </li>
                      );
                    })}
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
            className="btn btn-secondary btn-sm tabular-nums"
          >
            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Show more ({filteredItems.length - visibleLimit} remaining)</span>
          </button>
        </div>
      )}
    </section>
  );
}
