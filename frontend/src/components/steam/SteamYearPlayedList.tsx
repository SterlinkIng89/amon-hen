import React, { useState, useMemo, useEffect, useId } from "react";
import { backend } from "../../../wailsjs/go/models";
import {
  UpsertSteamYearGame,
  RemoveSteamYearGame,
  RemoveSteamYearRating,
} from "../../../wailsjs/go/backend/App";

export interface SteamYearPlayedListProps {
  readonly year: number;
  readonly games: readonly backend.SteamYearGame[];
  readonly catalog: readonly backend.SteamTierCatalogItem[];
  readonly onChanged: () => Promise<void>;
}

export type SteamYearStatus = "played" | "playing" | "completed" | "on_hold" | "dropped";

type StatusFilter = "all" | SteamYearStatus;

const STATUS_OPTIONS: readonly { readonly value: SteamYearStatus; readonly label: string }[] = [
  { value: "played", label: "Played" },
  { value: "playing", label: "Playing" },
  { value: "completed", label: "Completed" },
  { value: "on_hold", label: "On hold" },
  { value: "dropped", label: "Dropped" },
];

const STATUS_FILTER_TABS: readonly { readonly id: StatusFilter; readonly label: string }[] = [
  { id: "all", label: "All" },
  ...STATUS_OPTIONS.map((opt) => ({ id: opt.value as StatusFilter, label: opt.label })),
];

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return fallback;
}

function formatLifetimeHours(item: backend.SteamTierCatalogItem | undefined): string {
  if (!item || !item.personalPlaytimeKnown) {
    return "Lifetime: —";
  }
  const hours = item.game.playtimeHours;
  const formatted = hours % 1 === 0 ? `${hours}h` : `${hours.toFixed(1)}h`;
  return `Lifetime: ${formatted}`;
}

function normalizeStatus(status: string): SteamYearStatus {
  switch (status) {
    case "playing":
    case "completed":
    case "on_hold":
    case "dropped":
      return status;
    default:
      return "played";
  }
}

interface YearPlayedRowProps {
  readonly year: number;
  readonly entry: backend.SteamYearGame;
  readonly catalogItem: backend.SteamTierCatalogItem | undefined;
  readonly onChanged: () => Promise<void>;
}

function YearPlayedRow({
  year,
  entry,
  catalogItem,
  onChanged,
}: YearPlayedRowProps): React.JSX.Element {
  const initialStatus = normalizeStatus(entry.status);
  const initialNotes = entry.notes ?? "";

  const [statusDraft, setStatusDraft] = useState<SteamYearStatus>(initialStatus);
  const [notesDraft, setNotesDraft] = useState<string>(initialNotes);
  const [pendingAction, setPendingAction] = useState<"save" | "unrate" | "remove" | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  useEffect(() => {
    setStatusDraft(normalizeStatus(entry.status));
    setNotesDraft(entry.notes ?? "");
    setRowError(null);
  }, [year, entry.appid, entry.status, entry.notes]);

  const title = catalogItem?.game.name || `App #${entry.appid}`;
  const headerUrl =
    catalogItem?.game.headerUrl ||
    `https://steamcdn-a.akamaihd.net/steam/apps/${entry.appid}/header.jpg`;
  const hasAnnualRating = Boolean(entry.tier);
  const isBusy = pendingAction !== null;
  const hasDirtyNotes = notesDraft !== initialNotes;

  const runRowAction = async (
    action: "save" | "unrate" | "remove",
    fallbackError: string,
    fn: (targetYear: number) => Promise<void>,
  ): Promise<void> => {
    const targetYear = year;
    setPendingAction(action);
    setRowError(null);
    try {
      await fn(targetYear);
      await onChanged();
    } catch (err: unknown) {
      setRowError(getErrorMessage(err, fallbackError));
    } finally {
      setPendingAction(null);
    }
  };

  const commitUpsert = (nextStatus: SteamYearStatus, nextNotes: string): Promise<void> =>
    runRowAction("save", "Failed to save annual entry", (targetYear) =>
      UpsertSteamYearGame(targetYear, entry.appid, nextStatus, nextNotes),
    );

  const handleStatusChange = (nextStatus: SteamYearStatus): void => {
    setStatusDraft(nextStatus);
    void commitUpsert(nextStatus, notesDraft);
  };

  const handleNotesBlur = (): void => {
    if (notesDraft !== initialNotes && !isBusy) {
      void commitUpsert(statusDraft, notesDraft);
    }
  };

  const handleUnrate = (): Promise<void> =>
    runRowAction("unrate", "Failed to remove annual rating", (targetYear) =>
      RemoveSteamYearRating(targetYear, entry.appid),
    );

  const handleRemoveFromYear = (): Promise<void> =>
    runRowAction("remove", "Failed to remove game from year", (targetYear) =>
      RemoveSteamYearGame(targetYear, entry.appid),
    );

  return (
    <div
      data-testid={`year-played-row-${entry.appid}`}
      className="flex flex-col gap-2.5 p-3 rounded-lg bg-surface border border-border-subtle hover:border-border transition-colors"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <img
            src={headerUrl}
            alt={title}
            className="w-24 aspect-[460/215] rounded-md object-cover border border-border-subtle shrink-0"
          />

          <div className="min-w-0 flex-1 flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-foreground truncate">{title}</span>
              <span
                data-testid={`year-played-rating-badge-${entry.appid}`}
                className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${
                  hasAnnualRating
                    ? "bg-accent/15 text-accent border-accent/30"
                    : "bg-elevated text-foreground-muted border-border-subtle"
                }`}
              >
                {hasAnnualRating
                  ? `Tier ${entry.tier}${entry.score != null ? ` · ${entry.score}/10` : ""}`
                  : "Unrated"}
              </span>
              <span
                data-testid={`year-played-lifetime-${entry.appid}`}
                className="text-[11px] text-foreground-muted tabular-nums shrink-0"
              >
                {formatLifetimeHours(catalogItem)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label={`Notes for ${title}`}
                data-testid={`year-played-notes-${entry.appid}`}
                value={notesDraft}
                disabled={isBusy}
                onChange={(e) => setNotesDraft(e.target.value)}
                onBlur={handleNotesBlur}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  }
                }}
                placeholder={`Add ${year} notes...`}
                className="text-xs px-2.5 py-1 rounded bg-elevated/40 border border-border-subtle text-foreground placeholder:text-foreground-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 w-full max-w-md"
              />
              {hasDirtyNotes && (
                <button
                  type="button"
                  data-testid={`year-played-save-${entry.appid}`}
                  disabled={isBusy}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void commitUpsert(statusDraft, notesDraft)}
                  className="text-xs px-2.5 py-1 rounded bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 disabled:opacity-50 disabled:pointer-events-none transition-colors shrink-0"
                >
                  {pendingAction === "save" ? "Saving..." : "Save"}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
          <select
            aria-label={`Status for ${title}`}
            data-testid={`year-played-status-${entry.appid}`}
            value={statusDraft}
            disabled={isBusy}
            onChange={(e) => handleStatusChange(e.target.value as SteamYearStatus)}
            className="text-xs px-2.5 py-1 rounded bg-elevated border border-border-subtle text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 cursor-pointer"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {hasAnnualRating && (
            <button
              type="button"
              data-testid={`year-played-unrate-${entry.appid}`}
              disabled={isBusy}
              onClick={() => void handleUnrate()}
              className="text-xs px-2.5 py-1 rounded bg-elevated border border-border-subtle text-foreground-muted hover:text-foreground hover:border-border disabled:opacity-50 disabled:pointer-events-none transition-colors"
            >
              {pendingAction === "unrate" ? "Unrating..." : "Unrate"}
            </button>
          )}

          <button
            type="button"
            data-testid={`year-played-remove-${entry.appid}`}
            disabled={isBusy}
            onClick={() => void handleRemoveFromYear()}
            aria-label={`Remove ${title} from ${year}`}
            className="text-xs px-2.5 py-1 rounded bg-elevated border border-border-subtle text-foreground-muted hover:text-red-400 hover:border-red-500/40 disabled:opacity-50 disabled:pointer-events-none transition-colors"
          >
            {pendingAction === "remove" ? "Removing..." : "Remove"}
          </button>
        </div>
      </div>

      {rowError && (
        <div
          role="alert"
          data-testid={`year-played-error-${entry.appid}`}
          className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded px-2.5 py-1.5"
        >
          {rowError}
        </div>
      )}
    </div>
  );
}

/**
 * Displays and edits games recorded for a specific annual Steam journal.
 */
export function SteamYearPlayedList({
  year,
  games,
  catalog,
  onChanged,
}: SteamYearPlayedListProps): React.JSX.Element {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const searchId = useId();

  const catalogByAppId = useMemo(() => {
    const map = new Map<number, backend.SteamTierCatalogItem>();
    for (const item of catalog) {
      map.set(item.game.appid, item);
    }
    return map;
  }, [catalog]);

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return games.filter((entry) => {
      const normalizedStatus = normalizeStatus(entry.status);
      if (statusFilter !== "all" && normalizedStatus !== statusFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      const catalogItem = catalogByAppId.get(entry.appid);
      const name = catalogItem?.game.name.toLowerCase() ?? "";
      const notes = (entry.notes ?? "").toLowerCase();
      return name.includes(q) || notes.includes(q) || String(entry.appid).includes(q);
    });
  }, [games, statusFilter, searchQuery, catalogByAppId]);

  return (
    <section
      aria-label={`${year} played games`}
      className="bg-elevated/30 border border-border-subtle rounded-xl p-5 flex flex-col gap-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-foreground tracking-tight">
            {year} Played List
          </h3>
          <p className="text-xs text-foreground-muted">
            Track annual status and personal notes independently from Global ratings.
          </p>
        </div>

        <span className="text-xs font-medium text-foreground-muted tabular-nums">
          {games.length} {games.length === 1 ? "game" : "games"}
        </span>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTER_TABS.map((tab) => {
            const isActive = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`year-played-filter-${tab.id}`}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isActive
                    ? "bg-accent/15 text-accent border-accent/30"
                    : "bg-surface text-foreground-muted border-border-subtle hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="w-full md:w-64">
          <label htmlFor={searchId} className="sr-only">
            Search {year} played games
          </label>
          <input
            id={searchId}
            type="search"
            data-testid="year-played-search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Filter ${year} games...`}
            className="w-full text-xs px-3 py-1.5 rounded-md bg-surface border border-border-subtle text-foreground placeholder:text-foreground-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </div>

      {games.length === 0 ? (
        <div
          data-testid="year-played-empty"
          className="py-8 px-4 text-center rounded-lg border border-dashed border-border-subtle bg-surface/50"
        >
          <p className="text-sm font-medium text-foreground">No games recorded for {year} yet</p>
          <p className="text-xs text-foreground-muted mt-1">
            Add a game from the picker or accept an annual suggestion to start tracking {year}.
          </p>
        </div>
      ) : filteredGames.length === 0 ? (
        <div
          data-testid="year-played-no-matches"
          className="py-6 px-4 text-center rounded-lg border border-border-subtle bg-surface/50"
        >
          <p className="text-xs text-foreground-muted">
            No {year} games match the current filter.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {filteredGames.map((entry) => (
            <YearPlayedRow
              key={`${year}-${entry.appid}`}
              year={year}
              entry={entry}
              catalogItem={catalogByAppId.get(entry.appid)}
              onChanged={onChanged}
            />
          ))}
        </div>
      )}
    </section>
  );
}
