import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { backend } from "../../../wailsjs/go/models";
import {
  GetSteamYearSuggestions,
  GetSteamSuggestionTags,
  GetSteamTierCatalog,
  ConfirmSteamYearSuggestion,
  DismissSteamYearSuggestion,
} from "../../../wailsjs/go/backend/App";
import { SteamTierGamePicker } from "./SteamTierGamePicker";

export interface SteamYearSuggestionsProps {
  readonly year: number;
  readonly timezone: string;
  readonly onChanged: () => Promise<void>;
}

type LoadState =
  | { status: "loading"; suggestions: readonly backend.SteamYearSuggestion[]; error: null }
  | { status: "success"; suggestions: readonly backend.SteamYearSuggestion[]; error: null }
  | { status: "error"; suggestions: readonly backend.SteamYearSuggestion[]; error: string };

interface GroupDraft {
  readonly tag: string;
  readonly appid: number | null;
  readonly gameName: string;
  readonly playedYear: string;
}

interface SuggestionGroup {
  readonly key: string;
  readonly sources: readonly backend.SteamYearSuggestion[];
  readonly initialDraft: GroupDraft;
  readonly dateBasisLabel: string;
  readonly needsReviewReasons: readonly string[];
}

interface FailedSource {
  readonly sourceKey: string;
  readonly videoId: string;
  readonly title: string;
  readonly fingerprint: string;
  readonly tag: string;
  readonly appid: number;
  readonly year: number;
  readonly error: string;
}

interface BatchResult {
  readonly succeeded: number;
  readonly failed: readonly FailedSource[];
}

const PAGE_SIZE = 50;

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return fallback;
}

function formatDateBasis(basis: string, evidenceDate: string): string {
  switch (basis) {
    case "title":
      return `Title date: ${evidenceDate}`;
    case "publication":
      return `Publication date (approximate): ${evidenceDate}`;
    case "conflict":
      return `Conflicting title dates (${evidenceDate})`;
    default:
      return "No date found";
  }
}

function formatReviewReason(reason: string): string {
  switch (reason) {
    case "missing_tag":
      return "Missing tag";
    case "ambiguous_tag":
      return "Conflicting playlist tags";
    case "unresolved_appid":
      return "Unresolved Steam game";
    case "ambiguous_appid":
      return "Multiple matching Steam games";
    case "conflicting_dates":
      return "Conflicting dates in title";
    case "missing_date":
      return "Missing date";
    default:
      return reason;
  }
}

function buildGroupKey(s: backend.SteamYearSuggestion): string {
  const yearPart = s.suggestedYear != null ? String(s.suggestedYear) : "unknown";
  if (s.appid != null && s.appid > 0) {
    return `resolved:${s.appid}:${yearPart}`;
  }
  const tagPart = (s.tag || "__untagged__").trim().toLowerCase();
  return `unresolved:${tagPart}:${yearPart}`;
}

function parseValidYear(raw: string, maxYear: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d{4}$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < 1970 || parsed > maxYear) {
    return null;
  }
  return parsed;
}

export function SteamYearSuggestions({
  year,
  timezone,
  onChanged,
}: SteamYearSuggestionsProps): React.JSX.Element {
  const [loadState, setLoadState] = useState<LoadState>({
    status: "loading",
    suggestions: [],
    error: null,
  });
  const [existingTags, setExistingTags] = useState<readonly string[]>([]);
  const [catalog, setCatalog] = useState<readonly backend.SteamTierCatalogItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, GroupDraft>>({});
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [pickerGroupKey, setPickerGroupKey] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [dismissingKey, setDismissingKey] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<BatchResult | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const scopeVersionRef = useRef<number>(0);

  const catalogByAppId = useMemo(() => {
    const map = new Map<number, backend.SteamTierCatalogItem>();
    for (const item of catalog) {
      map.set(item.game.appid, item);
    }
    return map;
  }, [catalog]);

  const existingTagSet = useMemo(() => {
    const set = new Set<string>();
    for (const t of existingTags) {
      set.add(t);
    }
    return set;
  }, [existingTags]);

  const currentMaxYear = useMemo(() => Math.max(year, new Date().getFullYear()), [year]);

  const loadScopeData = useCallback(async () => {
    const requestVersion = ++scopeVersionRef.current;
    setLoadState({ status: "loading", suggestions: [], error: null });
    setSelectedKeys(new Set());
    setDrafts({});
    setVisibleCount(PAGE_SIZE);
    setBatchResult(null);
    setActionError(null);
    setPickerGroupKey(null);

    try {
      const [suggestions, tags, catalogItems] = await Promise.all([
        GetSteamYearSuggestions(year, timezone),
        GetSteamSuggestionTags(),
        GetSteamTierCatalog(true),
      ]);
      if (scopeVersionRef.current !== requestVersion) {
        return;
      }
      setExistingTags(tags ?? []);
      setCatalog(catalogItems ?? []);
      setLoadState({
        status: "success",
        suggestions: suggestions ?? [],
        error: null,
      });
    } catch (err) {
      if (scopeVersionRef.current !== requestVersion) {
        return;
      }
      setLoadState({
        status: "error",
        suggestions: [],
        error: getErrorMessage(err, "Failed to load YouTube suggestions."),
      });
    }
  }, [year, timezone]);

  useEffect(() => {
    void loadScopeData();
    return () => {
      scopeVersionRef.current += 1;
    };
  }, [loadScopeData]);

  const refreshCatalogOnly = useCallback(async () => {
    const requestVersion = scopeVersionRef.current;
    try {
      const catalogItems = await GetSteamTierCatalog(true);
      if (scopeVersionRef.current === requestVersion) {
        setCatalog(catalogItems ?? []);
      }
    } catch {
      // Keep existing catalog snapshot on transient error.
    }
  }, []);

  const groups = useMemo<readonly SuggestionGroup[]>(() => {
    const grouped = new Map<string, backend.SteamYearSuggestion[]>();
    for (const s of loadState.suggestions) {
      const key = buildGroupKey(s);
      const list = grouped.get(key);
      if (list) {
        list.push(s);
      } else {
        grouped.set(key, [s]);
      }
    }

    const result: SuggestionGroup[] = [];
    for (const [key, sources] of grouped.entries()) {
      const first = sources[0];
      const reasonsSet = new Set<string>();
      for (const s of sources) {
        for (const r of s.reviewReasons ?? []) {
          reasonsSet.add(r);
        }
      }
      const matchedTag = existingTagSet.has(first.tag) ? first.tag : "";
      const initialAppId = first.appid != null && first.appid > 0 ? first.appid : null;
      const initialYear =
        first.suggestedYear != null ? String(first.suggestedYear) : "";

      result.push({
        key,
        sources,
        initialDraft: {
          tag: matchedTag,
          appid: initialAppId,
          gameName: first.gameName || "",
          playedYear: initialYear,
        },
        dateBasisLabel: formatDateBasis(first.dateBasis, first.evidenceDate),
        needsReviewReasons: Array.from(reasonsSet),
      });
    }
    return result;
  }, [loadState.suggestions, existingTagSet]);

  const getDraft = useCallback(
    (group: SuggestionGroup): GroupDraft => drafts[group.key] ?? group.initialDraft,
    [drafts],
  );

  const isGroupReady = useCallback(
    (group: SuggestionGroup): boolean => {
      const draft = getDraft(group);
      if (!draft.tag || !existingTagSet.has(draft.tag)) {
        return false;
      }
      if (draft.appid == null || draft.appid <= 0 || !catalogByAppId.has(draft.appid)) {
        return false;
      }
      if (parseValidYear(draft.playedYear, currentMaxYear) == null) {
        return false;
      }
      return true;
    },
    [getDraft, existingTagSet, catalogByAppId, currentMaxYear],
  );

  const updateDraft = (group: SuggestionGroup, patch: Partial<GroupDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [group.key]: {
        ...(prev[group.key] ?? group.initialDraft),
        ...patch,
      },
    }));
  };

  const toggleGroupSelected = (group: SuggestionGroup) => {
    if (!isGroupReady(group)) {
      return;
    }
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(group.key)) {
        next.delete(group.key);
      } else {
        next.add(group.key);
      }
      return next;
    });
  };

  const selectedReadyGroups = useMemo(
    () => groups.filter((g) => selectedKeys.has(g.key) && isGroupReady(g)),
    [groups, selectedKeys, isGroupReady],
  );

  const runBatchConfirmation = async (
    items: readonly {
      readonly sourceKey: string;
      readonly videoId: string;
      readonly title: string;
      readonly fingerprint: string;
      readonly tag: string;
      readonly appid: number;
      readonly year: number;
    }[],
  ) => {
    if (items.length === 0 || isSubmitting) {
      return;
    }
    const requestVersion = scopeVersionRef.current;
    setIsSubmitting(true);
    setActionError(null);

    let succeeded = 0;
    const failed: FailedSource[] = [];

    for (const item of items) {
      if (scopeVersionRef.current !== requestVersion) {
        return;
      }
      try {
        await ConfirmSteamYearSuggestion(
          item.sourceKey,
          item.fingerprint,
          item.tag,
          item.appid,
          item.year,
        );
        succeeded += 1;
      } catch (err) {
        failed.push({
          ...item,
          error: getErrorMessage(err, "Confirmation failed."),
        });
      }
    }

    if (scopeVersionRef.current !== requestVersion) {
      return;
    }

    setBatchResult({ succeeded, failed });
    setIsSubmitting(false);

    if (succeeded > 0) {
      await onChanged();
      if (scopeVersionRef.current !== requestVersion) {
        return;
      }
      try {
        const refreshed = await GetSteamYearSuggestions(year, timezone);
        if (scopeVersionRef.current === requestVersion) {
          setSelectedKeys(new Set());
          setLoadState({
            status: "success",
            suggestions: refreshed ?? [],
            error: null,
          });
        }
      } catch {
        // Keep current list if refresh fails after partial success.
      }
    }
  };

  const handleConfirmSelected = async () => {
    const items: {
      sourceKey: string;
      videoId: string;
      title: string;
      fingerprint: string;
      tag: string;
      appid: number;
      year: number;
    }[] = [];

    for (const group of selectedReadyGroups) {
      const draft = getDraft(group);
      const parsedYear = parseValidYear(draft.playedYear, currentMaxYear);
      if (draft.appid == null || parsedYear == null) {
        continue;
      }
      for (const src of group.sources) {
        items.push({
          sourceKey: src.sourceKey,
          videoId: src.videoId,
          title: src.title,
          fingerprint: src.fingerprint,
          tag: draft.tag,
          appid: draft.appid,
          year: parsedYear,
        });
      }
    }

    await runBatchConfirmation(items);
  };

  const handleRetryFailed = async () => {
    if (!batchResult || batchResult.failed.length === 0) {
      return;
    }
    await runBatchConfirmation(batchResult.failed);
  };

  const handleDismissGroup = async (group: SuggestionGroup) => {
    if (isSubmitting || dismissingKey !== null) {
      return;
    }
    const requestVersion = scopeVersionRef.current;
    setDismissingKey(group.key);
    setActionError(null);

    try {
      for (const src of group.sources) {
        await DismissSteamYearSuggestion(src.sourceKey, year);
        if (scopeVersionRef.current !== requestVersion) {
          return;
        }
      }
      const refreshed = await GetSteamYearSuggestions(year, timezone);
      if (scopeVersionRef.current !== requestVersion) {
        return;
      }
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        next.delete(group.key);
        return next;
      });
      setLoadState({
        status: "success",
        suggestions: refreshed ?? [],
        error: null,
      });
    } catch (err) {
      if (scopeVersionRef.current === requestVersion) {
        setActionError(getErrorMessage(err, "Failed to dismiss suggestion."));
      }
    } finally {
      if (scopeVersionRef.current === requestVersion) {
        setDismissingKey(null);
      }
    }
  };

  const visibleGroups = groups.slice(0, visibleCount);
  const hasMore = groups.length > visibleCount;
  const activePickerGroup = pickerGroupKey
    ? groups.find((g) => g.key === pickerGroupKey) ?? null
    : null;

  return (
    <section
      aria-label="YouTube suggestions"
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold tracking-tight text-foreground">
            YouTube suggestions for {year}
          </h3>
          <p className="text-xs text-muted-foreground">
            Review tagged YouTube videos before adding them to your {year} played list ({timezone}).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadScopeData()}
            disabled={loadState.status === "loading" || isSubmitting}
            className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmSelected()}
            disabled={selectedReadyGroups.length === 0 || isSubmitting}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {isSubmitting
              ? "Adding selected..."
              : `Add selected (${selectedReadyGroups.length})`}
          </button>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {actionError}
        </div>
      )}

      {batchResult && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              Added {batchResult.succeeded} source(s)
              {batchResult.failed.length > 0
                ? `; ${batchResult.failed.length} failed`
                : "."}
            </span>
            {batchResult.failed.length > 0 && (
              <button
                type="button"
                onClick={() => void handleRetryFailed()}
                disabled={isSubmitting}
                className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
              >
                Retry failed
              </button>
            )}
          </div>
          {batchResult.failed.length > 0 && (
            <ul className="flex flex-col gap-1 text-destructive">
              {batchResult.failed.map((f) => (
                <li key={f.sourceKey}>
                  {f.title || f.videoId}: {f.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {loadState.status === "loading" && (
        <div className="flex flex-col gap-2" aria-label="Loading suggestions">
          <div className="h-16 animate-pulse rounded-md bg-muted" />
          <div className="h-16 animate-pulse rounded-md bg-muted" />
        </div>
      )}

      {loadState.status === "error" && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span>{loadState.error}</span>
          <button
            type="button"
            onClick={() => void loadScopeData()}
            className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
          >
            Retry
          </button>
        </div>
      )}

      {loadState.status === "success" && groups.length === 0 && (
        <div className="rounded-md border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
          No pending YouTube suggestions for {year}.
        </div>
      )}

      {loadState.status === "success" && groups.length > 0 && (
        <div className="flex flex-col gap-3">
          {visibleGroups.map((group) => {
            const draft = getDraft(group);
            const ready = isGroupReady(group);
            const checked = selectedKeys.has(group.key);
            const resolvedCatalogItem =
              draft.appid != null ? catalogByAppId.get(draft.appid) : undefined;
            const resolvedTitle =
              resolvedCatalogItem?.game.name ||
              draft.gameName ||
              (draft.appid != null ? `App #${draft.appid}` : "Unresolved game");

            return (
              <div
                key={group.key}
                className="flex flex-col gap-3 rounded-md border border-border bg-background p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <label className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!ready || isSubmitting}
                      onChange={() => toggleGroupSelected(group)}
                      aria-label={`Select ${resolvedTitle}`}
                      className="mt-0.5 h-4 w-4 rounded border-border"
                    />
                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {resolvedTitle}
                        </span>
                        <span className="rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground tabular-nums">
                          {group.sources.length} video{group.sources.length === 1 ? "" : "s"}
                        </span>
                        {group.needsReviewReasons.map((reason) => (
                          <span
                            key={reason}
                            className="rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs text-foreground"
                          >
                            {formatReviewReason(reason)}
                          </span>
                        ))}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {group.dateBasisLabel}
                      </span>
                    </div>
                  </label>

                  <button
                    type="button"
                    onClick={() => void handleDismissGroup(group)}
                    disabled={isSubmitting || dismissingKey === group.key}
                    className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                  >
                    {dismissingKey === group.key ? "Dismissing..." : "Dismiss"}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground">Existing tag</span>
                    <select
                      value={draft.tag}
                      onChange={(e) => updateDraft(group, { tag: e.target.value })}
                      disabled={isSubmitting}
                      className="rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="">Select existing tag...</option>
                      {existingTags.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground">Steam catalog game</span>
                    <button
                      type="button"
                      onClick={() => setPickerGroupKey(group.key)}
                      disabled={isSubmitting}
                      className="flex items-center justify-between rounded-md border border-border bg-background px-2 py-1.5 text-left text-xs text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="truncate">
                        {draft.appid != null && resolvedCatalogItem
                          ? `${resolvedCatalogItem.game.name} (#${draft.appid})`
                          : "Select catalog game..."}
                      </span>
                    </button>
                  </div>

                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground">Played year</span>
                    <input
                      type="number"
                      min={1970}
                      max={currentMaxYear}
                      value={draft.playedYear}
                      onChange={(e) => updateDraft(group, { playedYear: e.target.value })}
                      disabled={isSubmitting}
                      placeholder="YYYY"
                      className="rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                </div>

                <ul className="flex flex-col gap-1 border-t border-border pt-2 text-xs">
                  {group.sources.map((src) => (
                    <li key={src.sourceKey} className="flex items-center justify-between gap-2">
                      <a
                        href={`https://www.youtube.com/watch?v=${encodeURIComponent(src.videoId)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate text-primary hover:underline"
                      >
                        {src.title || src.videoId}
                      </a>
                      {src.tag && (
                        <span className="shrink-0 text-muted-foreground">
                          Source tag: {src.tag}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}

          {hasMore && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                className="rounded-md border border-border bg-background px-4 py-1.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Load more ({groups.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </div>
      )}

      {activePickerGroup && (
        <SteamTierGamePicker
          catalog={catalog}
          onSelect={async (appid) => {
            const matched = catalogByAppId.get(appid);
            updateDraft(activePickerGroup, {
              appid,
              gameName: matched?.game.name ?? `App #${appid}`,
            });
            setPickerGroupKey(null);
          }}
          onCatalogChanged={refreshCatalogOnly}
          onClose={() => setPickerGroupKey(null)}
        />
      )}
    </section>
  );
}
