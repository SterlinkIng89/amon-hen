import React from "react";
import { AlertTriangle, ArrowRight, X } from "lucide-react";
import { Tooltip } from "../ui/Tooltip";
import { VideoFile } from "../../types";

export type PendingKind = "tag" | "playlist" | "contentType";

interface PendingBase {
  readonly kind: PendingKind;
  readonly selectionKey: string;
  readonly targetPaths: readonly string[];
  readonly targetVideos: readonly VideoFile[];
}

export interface PendingTagChange extends PendingBase {
  readonly kind: "tag";
  readonly game: string;
  readonly event: string;
  readonly gameMode: string;
  readonly customVars: Readonly<Record<string, string>>;
}

export interface PendingPlaylistChange extends PendingBase {
  readonly kind: "playlist";
  readonly mode: "existing" | "create";
  readonly playlistId: string;
  readonly playlistTitle: string;
}

export interface PendingContentTypeChange extends PendingBase {
  readonly kind: "contentType";
  readonly value: "auto" | "vod" | "clip";
}

export type PendingBulkChange =
  | PendingTagChange
  | PendingPlaylistChange
  | PendingContentTypeChange;

export function needsTagPlaylistModal(
  pending: PendingBulkChange | null,
  tagPlaylists: Readonly<Record<string, string>>,
): boolean {
  if (!pending || pending.kind !== "tag") return false;
  return (
    !pending.targetVideos.some((v) => v.game === pending.game) &&
    tagPlaylists[pending.game] === undefined
  );
}

export function validatePendingChange(
  snapshot: PendingBulkChange,
  selectionKey: string,
  selectedPaths: readonly string[],
): string | null {
  const pathsMatch =
    snapshot.selectionKey === selectionKey &&
    snapshot.targetPaths.length === selectedPaths.length &&
    snapshot.targetPaths.every((p, idx) => p === selectedPaths[idx]);

  if (!pathsMatch) {
    return "Selection changed before applying. Review the updated selection and try again.";
  }
  if (snapshot.kind === "tag" && !snapshot.game.trim()) {
    return "Game tag is empty. Enter a tag and try again.";
  }
  if (
    snapshot.kind === "playlist" &&
    (!snapshot.playlistTitle.trim() ||
      (snapshot.mode === "existing" && !snapshot.playlistId))
  ) {
    return "Playlist selection is no longer valid. Try again.";
  }
  return null;
}

function formatContentTypeLabel(value: string): string {
  if (value === "vod") return "Force VOD";
  if (value === "clip") return "Force Clip";
  return "Auto";
}

function isVideoChanged(v: VideoFile, pending: PendingBulkChange): boolean {
  if (pending.kind === "tag") {
    return (
      (v.game || "") !== pending.game ||
      (v.event || "") !== pending.event ||
      (v.gameMode || "") !== pending.gameMode
    );
  }
  if (pending.kind === "playlist") {
    if (pending.mode === "create") return true;
    return (
      (v.playlistId || "") !== pending.playlistId ||
      (v.playlistTitle || "") !== pending.playlistTitle
    );
  }
  const nextCt = pending.value === "auto" ? "" : pending.value;
  return (v.contentType || "") !== nextCt;
}

function getReviewHeading(pending: PendingBulkChange): string {
  const count = pending.targetPaths.length;
  if (pending.kind === "tag") return `Review tag change for ${count} files`;
  if (pending.kind === "playlist") {
    return `Review playlist change for ${count} files`;
  }
  return `Review content type change for ${count} files`;
}

function getReviewDescription(
  pending: PendingBulkChange,
  needsTagModal: boolean,
): string {
  if (pending.kind === "tag") {
    const base =
      "Applying updates local tags, then rescans to calculate sequential episodes and YouTube titles, and regenerates tag thumbnails. Final episode numbers and titles are determined after rescan.";
    return needsTagModal
      ? `${base} Next step will prompt to link a YouTube playlist for this tag before saving.`
      : base;
  }
  if (pending.kind === "playlist") {
    return pending.mode === "create"
      ? "Applying will get or create the playlist on YouTube, then assign it to these local files and rescan."
      : "Applying updates local playlist metadata and rescans these files.";
  }
  return "Applying updates the local content type override and rescans these files. Calculated episode or title effects are updated after rescan.";
}

function getChangeLabels(
  v: VideoFile,
  pending: PendingBulkChange,
): { before: string; after: string } {
  if (pending.kind === "tag") {
    return { before: v.game || "Untagged", after: pending.game };
  }
  if (pending.kind === "playlist") {
    return {
      before: v.playlistTitle || v.playlistId || "None",
      after:
        pending.mode === "create"
          ? `${pending.playlistTitle} (get or create)`
          : pending.playlistTitle,
    };
  }
  return {
    before: formatContentTypeLabel(v.contentType || "auto"),
    after: formatContentTypeLabel(pending.value),
  };
}

interface BulkMetadataReviewPanelProps {
  readonly pending: PendingBulkChange;
  readonly needsTagModal: boolean;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function BulkMetadataReviewPanel({
  pending,
  needsTagModal,
  busy,
  onConfirm,
  onCancel,
}: BulkMetadataReviewPanelProps) {
  const affectedCount = pending.targetVideos.filter((v) =>
    isVideoChanged(v, pending),
  ).length;

  return (
    <div
      role="region"
      aria-label="Review bulk metadata changes"
      className="w-full border-t border-border-medium bg-card px-4 py-3 flex flex-col gap-2.5 min-w-0"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
          <AlertTriangle
            className="w-4 h-4 text-warning shrink-0"
            aria-hidden="true"
          />
          <span className="text-xs font-semibold text-text-primary tabular-nums truncate">
            {getReviewHeading(pending)}
          </span>
          <span className="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-info/15 border border-info/30 text-xs font-medium text-info tabular-nums shrink-0">
            {affectedCount} affected
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onConfirm}
            disabled={busy}
          >
            Apply changes
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
        </div>
      </div>

      <p className="text-xs text-text-secondary leading-relaxed">
        {getReviewDescription(pending, needsTagModal)}
      </p>

      <ul
        aria-label="Files affected by pending change"
        className="max-h-40 overflow-y-auto custom-scrollbar divide-y divide-border-subtle border border-border-subtle rounded-[6px] bg-elevated"
      >
        {pending.targetVideos.map((v) => {
          const changed = isVideoChanged(v, pending);
          const { before, after } = getChangeLabels(v, pending);
          return (
            <li
              key={v.path}
              className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs min-w-0"
            >
              <span
                className="font-medium text-text-primary truncate max-w-[320px] min-w-0"
                title={v.name}
              >
                {v.name}
              </span>
              <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                <span
                  className="text-text-muted truncate max-w-[180px]"
                  title={before}
                >
                  {before}
                </span>
                <ArrowRight
                  className="w-3.5 h-3.5 text-text-muted shrink-0"
                  aria-hidden="true"
                />
                <span
                  className="text-text-primary font-medium truncate max-w-[200px]"
                  title={after}
                >
                  {after}
                </span>
                <span
                  className={
                    changed
                      ? "ml-1 text-xs font-medium text-info shrink-0"
                      : "ml-1 text-xs text-text-muted shrink-0"
                  }
                >
                  {changed ? "Will update" : "Unchanged"}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface BulkErrorBannerProps {
  readonly message: string;
  readonly onDismiss: () => void;
}

export function BulkErrorBanner({ message, onDismiss }: BulkErrorBannerProps) {
  return (
    <div
      role="alert"
      className="w-full border-t border-destructive/40 bg-destructive/10 px-4 py-2 flex items-center justify-between gap-2 text-xs text-destructive"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{message}</span>
      </div>
      <Tooltip label="Dismiss error">
        <button
          type="button"
          aria-label="Dismiss error"
          className="p-0.5 rounded-sm hover:bg-destructive/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-150 motion-reduce:transition-none shrink-0"
          onClick={onDismiss}
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}
