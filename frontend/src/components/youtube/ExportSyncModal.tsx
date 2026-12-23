import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  X,
} from "lucide-react";
import {
  ApplyMatchedExportsResult,
  ExportSyncProgressEvent,
  GameProfile,
  MatchedExportItem,
  VideoFile,
} from "../../types";
import {
  ApplyMatchedExports,
  DismissExportRecord,
  GetMatchedExports,
  LoadConfig,
  UpdateExportTargetTitle,
} from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { useQuotaStatus } from "../../hooks/useQuotaStatus";
import { resolveDisplayTitle } from "../../utils/videoUtils";
import { Tooltip } from "../ui/Tooltip";

const QUOTA_VIDEO_METADATA_UPDATE = 50;
const QUOTA_PLAYLIST_ITEM_INSERT = 50;
const YOUTUBE_TITLE_MAX_LENGTH = 100;

export interface ExportSyncModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly items: readonly MatchedExportItem[] };

type ApplyState =
  | { readonly status: "idle" }
  | {
      readonly status: "applying";
      readonly progress: ExportSyncProgressEvent | null;
    }
  | { readonly status: "done"; readonly result: ApplyMatchedExportsResult }
  | { readonly status: "error"; readonly message: string };

function isProgressEvent(payload: unknown): payload is ExportSyncProgressEvent {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Record<string, unknown>;
  return (
    typeof candidate.current === "number" &&
    typeof candidate.total === "number" &&
    typeof candidate.percentage === "number"
  );
}

function isApplyResult(payload: unknown): payload is ApplyMatchedExportsResult {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Record<string, unknown>;
  return (
    Array.isArray(candidate.applied) &&
    typeof candidate.stoppedOnQuota === "boolean"
  );
}

export function calculateEstimatedQuota(
  items: readonly MatchedExportItem[],
  selectedIds: ReadonlySet<string>,
  includePlaylists: boolean,
): number {
  let total = 0;
  for (const item of items) {
    if (!selectedIds.has(item.exportId)) continue;
    total += QUOTA_VIDEO_METADATA_UPDATE;
    if (includePlaylists && item.playlistId && !item.alreadyInPlaylist) {
      total += QUOTA_PLAYLIST_ITEM_INSERT;
    }
  }
  return total;
}

function formatPlaylistSuffix(
  alreadyInPlaylist: boolean,
  includePlaylists: boolean,
): string {
  if (alreadyInPlaylist) return " (already in playlist)";
  return includePlaylists ? " (+50 quota)" : " (skipped)";
}

function getResultBannerClass(result: ApplyMatchedExportsResult): string {
  const hasFailures =
    result.stoppedOnQuota || Object.keys(result.failed).length > 0;
  return hasFailures
    ? "border-warning/30 bg-warning/10 text-amber-300"
    : "border-success/30 bg-success/10 text-emerald-300";
}

interface LocalVideoMeta {
  readonly game?: string;
  readonly youtubeTitle?: string;
  readonly description?: string;
  readonly privacy?: string;
  readonly youtubeId?: string;
  readonly playlistId?: string;
  readonly playlistTitle?: string;
  readonly episode?: number;
  readonly durationSecs?: number;
  readonly event?: string;
  readonly gameMode?: string;
  readonly customVars?: Record<string, string>;
  readonly contentType?: string;
}

function isLocalVideoMeta(value: unknown): value is LocalVideoMeta {
  return Boolean(value) && typeof value === "object";
}

function normalizePathKey(filePath: string): string {
  return filePath.replace(/\\/g, "/").toLowerCase();
}

function findVideoMetadata(
  videoMetadata: Record<string, unknown> | undefined,
  sourcePath: string,
): LocalVideoMeta | null {
  if (!videoMetadata || !sourcePath) return null;
  const exact = videoMetadata[sourcePath];
  if (isLocalVideoMeta(exact)) return exact;

  const targetKey = normalizePathKey(sourcePath);
  for (const [key, value] of Object.entries(videoMetadata)) {
    if (normalizePathKey(key) === targetKey && isLocalVideoMeta(value)) {
      return value;
    }
  }
  return null;
}

function getFileBasename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function resolveLiveTargetTitle(
  item: MatchedExportItem,
  videoMetadata: Record<string, unknown> | undefined,
  gameProfiles: Record<string, GameProfile> | undefined,
  titleSeparator: string | undefined,
): string {
  const meta = findVideoMetadata(videoMetadata, item.sourcePath);
  if (!meta) return item.targetTitle;

  const videoFile: VideoFile = {
    name: getFileBasename(item.sourcePath),
    path: item.sourcePath,
    size: 0,
    modTime: item.exportedAt || 0,
    folder: "",
    game: meta.game ?? item.gameTag ?? "",
    youtubeTitle: meta.youtubeTitle,
    description: meta.description ?? item.description,
    privacy: meta.privacy ?? item.privacy,
    youtubeId: meta.youtubeId ?? item.youtubeId,
    playlistId: meta.playlistId ?? item.playlistId,
    playlistTitle: meta.playlistTitle ?? item.playlistTitle,
    episode: meta.episode ?? item.episode,
    durationSecs: meta.durationSecs,
    event: meta.event,
    gameMode: meta.gameMode,
    customVars: meta.customVars,
    contentType: meta.contentType ?? item.contentType,
  };

  const resolved = resolveDisplayTitle(videoFile, gameProfiles, titleSeparator).trim();
  return resolved || item.targetTitle;
}

export default function ExportSyncModal({
  open,
  onClose,
  onChanged,
}: ExportSyncModalProps) {
  if (!open) return null;
  return <ExportSyncModalContent onClose={onClose} onChanged={onChanged} />;
}

interface ExportSyncModalContentProps {
  readonly onClose: () => void;
  readonly onChanged: () => void;
}

function ExportSyncModalContent({
  onClose,
  onChanged,
}: ExportSyncModalContentProps) {
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editedTitles, setEditedTitles] = useState<Record<string, string>>({});
  const [includePlaylists, setIncludePlaylists] = useState(true);
  const [deleteExportedFiles, setDeleteExportedFiles] = useState(false);
  const [dismissingIds, setDismissingIds] = useState<Set<string>>(new Set());
  const [applyState, setApplyState] = useState<ApplyState>({ status: "idle" });

  const { status: quotaStatus, refresh: refreshQuota } = useQuotaStatus();

  const includePlaylistsId = useId();
  const deleteFilesId = useId();
  const selectAllId = useId();

  const loadMatchedExports = useCallback(async () => {
    setLoadState({ status: "loading" });
    try {
      const [items, cfg] = await Promise.all([
        GetMatchedExports(),
        LoadConfig().catch(() => null),
      ]);
      const safeItems = Array.isArray(items) ? items : [];
      const videoMetadata: Record<string, unknown> | undefined =
        cfg?.video_metadata;
      const gameProfiles = cfg?.game_profiles;
      const titleSeparator = cfg?.title_separator;

      const resolvedTitles: Record<string, string> = {};
      for (const item of safeItems) {
        resolvedTitles[item.exportId] = resolveLiveTargetTitle(
          item,
          videoMetadata,
          gameProfiles,
          titleSeparator,
        );
      }

      setLoadState({ status: "ready", items: safeItems });
      setSelectedIds(new Set(safeItems.map((item) => item.exportId)));
      setEditedTitles(resolvedTitles);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setLoadState({
        status: "error",
        message: message || "Failed to load matched exports",
      });
    }
  }, []);

  useEffect(() => {
    void loadMatchedExports();
    refreshQuota();
  }, [loadMatchedExports, refreshQuota]);

  useEffect(() => {
    const unsubProgress = EventsOn("export-sync:progress", (payload: unknown) => {
      if (!isProgressEvent(payload)) return;
      setApplyState((prev) =>
        prev.status === "applying"
          ? { status: "applying", progress: payload }
          : prev,
      );
    });

    const unsubDone = EventsOn("export-sync:done", (payload: unknown) => {
      if (!isApplyResult(payload)) return;
      setApplyState({ status: "done", result: payload });
    });

    return () => {
      unsubProgress();
      unsubDone();
    };
  }, []);

  const items = loadState.status === "ready" ? loadState.items : [];

  const estimatedQuota = useMemo(
    () => calculateEstimatedQuota(items, selectedIds, includePlaylists),
    [items, selectedIds, includePlaylists],
  );

  const isApplying = applyState.status === "applying";
  const allSelected =
    items.length > 0 && items.every((item) => selectedIds.has(item.exportId));
  const exceedsQuota =
    quotaStatus !== null && estimatedQuota > quotaStatus.remaining;
  const hasInvalidSelectedTitle = items.some((item) => {
    if (!selectedIds.has(item.exportId)) return false;
    const trimmed = (editedTitles[item.exportId] ?? item.targetTitle).trim();
    return trimmed.length === 0 || trimmed.length > YOUTUBE_TITLE_MAX_LENGTH;
  });

  const handleTitleChange = (exportId: string, value: string) => {
    if (isApplying) return;
    setEditedTitles((prev) => ({
      ...prev,
      [exportId]: value,
    }));
  };

  const handleToggleAll = () => {
    if (isApplying) return;
    if (allSelected) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(items.map((item) => item.exportId)));
  };

  const handleToggleItem = (exportId: string) => {
    if (isApplying) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(exportId)) {
        next.delete(exportId);
      } else {
        next.add(exportId);
      }
      return next;
    });
  };

  const handleDismiss = async (exportId: string) => {
    if (isApplying || dismissingIds.has(exportId)) return;
    setDismissingIds((prev) => new Set(prev).add(exportId));
    try {
      await DismissExportRecord(exportId);
      setLoadState((prev) => {
        if (prev.status !== "ready") return prev;
        return {
          status: "ready",
          items: prev.items.filter((item) => item.exportId !== exportId),
        };
      });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(exportId);
        return next;
      });
      onChanged();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setApplyState({
        status: "error",
        message: message || "Failed to dismiss export record",
      });
    } finally {
      setDismissingIds((prev) => {
        const next = new Set(prev);
        next.delete(exportId);
        return next;
      });
    }
  };

  const handleApply = async () => {
    if (selectedIds.size === 0 || isApplying || hasInvalidSelectedTitle) return;
    setApplyState({ status: "applying", progress: null });

    try {
      for (const item of items) {
        if (!selectedIds.has(item.exportId)) continue;
        const trimmedTitle = (
          editedTitles[item.exportId] ?? item.targetTitle
        ).trim();
        if (trimmedTitle !== item.targetTitle) {
          await UpdateExportTargetTitle(item.exportId, trimmedTitle);
        }
      }

      const result = await ApplyMatchedExports(
        Array.from(selectedIds),
        includePlaylists,
        deleteExportedFiles,
      );
      setApplyState({ status: "done", result });
      refreshQuota();
      onChanged();
      await loadMatchedExports();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setApplyState({
        status: "error",
        message: message || "Failed to apply matched exports",
      });
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-xs z-[110] flex items-center justify-center p-4 animate-fadeIn motion-reduce:animate-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-sync-modal-title"
    >
      <div className="bg-elevated border border-border-medium rounded-xl shadow-sm max-w-3xl w-full flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-border-subtle bg-surface/50 shrink-0">
          <div className="min-w-0">
            <h2
              id="export-sync-modal-title"
              className="text-base font-semibold text-text-primary leading-tight tracking-tight"
            >
              Review Matched Exports
            </h2>
            <p className="text-xs text-text-muted mt-0.5">
              Apply real titles, descriptions, privacy, and playlists to uploaded clips
            </p>
          </div>
          <Tooltip label="Close">
            <button
              type="button"
              onClick={onClose}
              disabled={isApplying}
              aria-label="Close modal"
              className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-card border border-transparent bg-transparent cursor-pointer transition-colors duration-150 motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 disabled:pointer-events-none"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4 custom-scrollbar">
          {/* Progress Banner */}
          {applyState.status === "applying" && (
            <div
              className="rounded-lg border border-accent/35 bg-accent/10 p-4 space-y-2"
              role="status"
              aria-live="polite"
            >
              <div className="flex items-center justify-between gap-3 text-xs font-medium text-text-primary">
                <span className="flex items-center gap-2 min-w-0 truncate">
                  <Loader2
                    size={14}
                    className="shrink-0 text-accent animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {applyState.progress?.title
                      ? `Applying: ${applyState.progress.title}`
                      : "Applying metadata to YouTube..."}
                  </span>
                </span>
                <span className="tabular-nums shrink-0 text-text-secondary">
                  {applyState.progress
                    ? `${applyState.progress.current}/${applyState.progress.total} (${applyState.progress.percentage}%)`
                    : "Starting..."}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-surface overflow-hidden border border-border-subtle">
                <div
                  className="h-full bg-accent transition-[width] duration-200 motion-reduce:transition-none"
                  style={{
                    width: `${Math.min(100, Math.max(0, applyState.progress?.percentage ?? 0))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Result Banner */}
          {applyState.status === "done" && (
            <div
              className={`rounded-lg border p-4 text-xs flex items-start gap-2 ${getResultBannerClass(applyState.result)}`}
              role="status"
              aria-live="polite"
            >
              {applyState.result.stoppedOnQuota ||
              Object.keys(applyState.result.failed).length > 0 ? (
                <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="min-w-0 space-y-1">
                {applyState.result.stoppedOnQuota ? (
                  <>
                    <p className="font-semibold">
                      Paused due to YouTube daily quota limit
                    </p>
                    <p className="text-text-secondary">
                      <span className="tabular-nums font-medium">
                        {applyState.result.applied.length}
                      </span>{" "}
                      video(s) updated successfully. Remaining matched items are
                      saved so you can resume tomorrow.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold">
                      Applied metadata to{" "}
                      <span className="tabular-nums">
                        {applyState.result.applied.length}
                      </span>{" "}
                      video(s)
                    </p>
                    {Object.keys(applyState.result.failed).length > 0 && (
                      <p className="text-text-secondary">
                        <span className="tabular-nums font-medium">
                          {Object.keys(applyState.result.failed).length}
                        </span>{" "}
                        failed. Failed items remain in the list for retry.
                      </p>
                    )}
                    {applyState.result.cleanedUpPaths.length > 0 && (
                      <p className="text-text-secondary">
                        Deleted{" "}
                        <span className="tabular-nums font-medium">
                          {applyState.result.cleanedUpPaths.length}
                        </span>{" "}
                        temporary exported file(s).
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Error Banner */}
          {applyState.status === "error" && (
            <div
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-red-300 flex items-start gap-2"
              role="alert"
            >
              <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span className="min-w-0 break-words">{applyState.message}</span>
            </div>
          )}

          {/* Load States */}
          {loadState.status === "loading" && (
            <div className="space-y-3" aria-label="Loading matched exports">
              {[0, 1, 2].map((index) => (
                <div
                  key={index}
                  className="h-20 rounded-lg border border-border-subtle bg-surface/60 animate-pulse motion-reduce:animate-none"
                />
              ))}
            </div>
          )}

          {loadState.status === "error" && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 flex items-center justify-between gap-4"
            >
              <div className="flex items-start gap-2 text-xs text-red-300 min-w-0">
                <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0 break-words">{loadState.message}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadMatchedExports()}
                className="btn btn-secondary btn-sm shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {loadState.status === "ready" && items.length === 0 && (
            <div className="rounded-lg border border-border-subtle bg-surface/40 p-8 text-center space-y-2">
              <p className="text-sm font-medium text-text-primary">
                No matched exports waiting for review
              </p>
              <p className="text-xs text-text-muted">
                Exported clips uploaded to YouTube will appear here after your next
                channel sync.
              </p>
            </div>
          )}

          {loadState.status === "ready" && items.length > 0 && (
            <div className="space-y-3">
              {/* List Header */}
              <div className="flex items-center justify-between px-1">
                <label
                  htmlFor={selectAllId}
                  className="inline-flex items-center gap-2 text-xs font-medium text-text-secondary cursor-pointer select-none"
                >
                  <input
                    id={selectAllId}
                    type="checkbox"
                    checked={allSelected}
                    onChange={handleToggleAll}
                    disabled={isApplying}
                    className="h-4 w-4 rounded border-border-medium bg-surface text-accent focus:ring-accent"
                  />
                  <span>
                    Select all (
                    <span className="tabular-nums">
                      {selectedIds.size}/{items.length}
                    </span>
                    )
                  </span>
                </label>
                <span className="text-xs text-text-muted tabular-nums">
                  {items.length} matched {items.length === 1 ? "clip" : "clips"}
                </span>
              </div>

              {/* Matched Items */}
              <ul className="space-y-2.5">
                {items.map((item) => {
                  const isSelected = selectedIds.has(item.exportId);
                  const isDismissing = dismissingIds.has(item.exportId);
                  const currentTitle =
                    editedTitles[item.exportId] ?? item.targetTitle;
                  const trimmedTitle = currentTitle.trim();
                  const isTitleEmpty = trimmedTitle.length === 0;
                  const isTitleOverLimit =
                    trimmedTitle.length > YOUTUBE_TITLE_MAX_LENGTH;
                  const rowQuota =
                    QUOTA_VIDEO_METADATA_UPDATE +
                    (includePlaylists &&
                    item.playlistId &&
                    !item.alreadyInPlaylist
                      ? QUOTA_PLAYLIST_ITEM_INSERT
                      : 0);

                  return (
                    <li
                      key={item.exportId}
                      className={`rounded-lg border p-3.5 transition-colors duration-150 motion-reduce:transition-none ${
                        isSelected
                          ? "border-accent/35 bg-surface"
                          : "border-border-subtle bg-surface/50"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleItem(item.exportId)}
                          disabled={isApplying}
                          aria-label={`Select ${currentTitle || item.targetTitle}`}
                          className="mt-1 h-4 w-4 rounded border-border-medium bg-surface accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                        />

                        {item.thumbnailUrl ? (
                          <img
                            src={item.thumbnailUrl}
                            alt=""
                            className="w-20 h-11 object-cover rounded-md border border-border-subtle shrink-0 bg-base"
                          />
                        ) : (
                          <div className="w-20 h-11 rounded-md border border-border-subtle shrink-0 bg-base flex items-center justify-center text-xs text-text-muted">
                            Clip
                          </div>
                        )}

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="text-xs text-text-muted truncate">
                                {item.youtubeTitle || item.exportId}
                              </p>
                              <div className="flex items-center gap-2">
                                <ArrowRight
                                  size={14}
                                  aria-hidden="true"
                                  className="text-text-muted shrink-0"
                                />
                                <input
                                  type="text"
                                  value={currentTitle}
                                  onChange={(e) =>
                                    handleTitleChange(
                                      item.exportId,
                                      e.target.value,
                                    )
                                  }
                                  disabled={isApplying}
                                  maxLength={YOUTUBE_TITLE_MAX_LENGTH}
                                  aria-label={`Target title for ${item.youtubeTitle || item.exportId}`}
                                  placeholder="Enter YouTube title..."
                                  className={`w-full min-w-0 px-2.5 py-1 rounded-md border text-sm font-medium bg-base text-text-primary placeholder:text-text-muted transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 disabled:pointer-events-none ${
                                    isTitleEmpty || isTitleOverLimit
                                      ? "border-destructive/60"
                                      : "border-border-subtle focus:border-accent/60"
                                  }`}
                                />
                                <span
                                  className={`text-xs tabular-nums shrink-0 ${
                                    isTitleOverLimit
                                      ? "text-red-300"
                                      : currentTitle.length >= 90
                                        ? "text-amber-300"
                                        : "text-text-muted"
                                  }`}
                                >
                                  {currentTitle.length}/{YOUTUBE_TITLE_MAX_LENGTH}
                                </span>
                              </div>
                              {isTitleEmpty && (
                                <p className="text-xs text-red-300 pl-5">
                                  Target title cannot be empty.
                                </p>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => void handleDismiss(item.exportId)}
                              disabled={isApplying || isDismissing}
                              aria-label={`Dismiss ${currentTitle || item.targetTitle}`}
                              className="btn btn-ghost btn-sm shrink-0"
                            >
                              {isDismissing ? "Dismissing..." : "Dismiss"}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-text-secondary">
                              Privacy: {item.privacy || "unlisted"}
                            </span>

                            {item.playlistId && (
                              <span className="px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-text-secondary">
                                Playlist: {item.playlistTitle || item.playlistId}
                                {formatPlaylistSuffix(
                                  item.alreadyInPlaylist,
                                  includePlaylists,
                                )}
                              </span>
                            )}

                            {item.description?.trim() && (
                              <span
                                title={item.description}
                                className="px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-text-secondary"
                              >
                                Description included
                              </span>
                            )}

                            <span className="px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-text-muted tabular-nums">
                              {rowQuota} units
                            </span>
                          </div>

                          {item.status === "failed" && item.errorMsg && (
                            <p className="text-xs text-red-300">
                              Previous error: {item.errorMsg}
                            </p>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-border-subtle bg-surface/60 px-6 py-4 space-y-3 shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-2">
              <label
                htmlFor={includePlaylistsId}
                className="flex items-center gap-2 text-xs text-text-primary cursor-pointer select-none"
              >
                <input
                  id={includePlaylistsId}
                  type="checkbox"
                  checked={includePlaylists}
                  onChange={(e) => setIncludePlaylists(e.target.checked)}
                  disabled={isApplying}
                  className="h-4 w-4 rounded border-border-medium bg-surface text-accent focus:ring-accent"
                />
                <span>Also add to target playlists</span>
              </label>

              <label
                htmlFor={deleteFilesId}
                className="flex items-start gap-2 text-xs text-text-primary cursor-pointer select-none"
              >
                <input
                  id={deleteFilesId}
                  type="checkbox"
                  checked={deleteExportedFiles}
                  onChange={(e) => setDeleteExportedFiles(e.target.checked)}
                  disabled={isApplying}
                  className="mt-0.5 h-4 w-4 rounded border-border-medium bg-surface text-accent focus:ring-accent"
                />
                <span>
                  Delete temporary exported copy after applying
                  <span className="block text-xs text-text-muted">
                    Original source files and backups are never touched.
                  </span>
                </span>
              </label>
            </div>

            <div className="rounded-lg border border-border-subtle bg-base px-3.5 py-2.5 text-right shrink-0">
              <div className="text-xs text-text-muted">Estimated Quota</div>
              <div
                data-testid="estimated-quota-value"
                className={`text-sm font-semibold tabular-nums ${
                  exceedsQuota ? "text-amber-300" : "text-text-primary"
                }`}
              >
                {estimatedQuota.toLocaleString()} units
              </div>
              {quotaStatus !== null && (
                <div className="text-xs text-text-muted tabular-nums">
                  Remaining today: {quotaStatus.remaining.toLocaleString()} /{" "}
                  {quotaStatus.limit.toLocaleString()}
                </div>
              )}
            </div>
          </div>

          {exceedsQuota && (
            <p className="text-xs text-amber-300 flex items-center gap-1.5">
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
              <span>
                Estimated quota exceeds remaining daily quota. Applying will pause
                automatically if the daily limit is reached.
              </span>
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={isApplying}
              className="btn btn-ghost btn-sm"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void handleApply()}
              disabled={
                selectedIds.size === 0 || isApplying || hasInvalidSelectedTitle
              }
              className="btn btn-primary btn-sm tabular-nums"
            >
              {isApplying
                ? "Applying..."
                : `Apply to YouTube (${selectedIds.size} ${selectedIds.size === 1 ? "video" : "videos"})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
