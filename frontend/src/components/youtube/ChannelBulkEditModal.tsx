import React, { useEffect, useId, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  X,
} from "lucide-react";
import { YTVideo } from "../../types";
import { UpdateYouTubeVideoMetadata } from "../../../wailsjs/go/backend/App";
import { Tooltip } from "../ui/Tooltip";

export interface ChannelBulkEditModalProps {
  readonly open: boolean;
  readonly selectedVideos: YTVideo[];
  readonly onClose: () => void;
  readonly onCompleted: () => void;
}

type DescriptionMode = "unchanged" | "replace" | "append";
type PrivacyMode = "unchanged" | "public" | "unlisted" | "private";

interface VideoPreviewItem {
  readonly video: YTVideo;
  readonly originalTitle: string;
  readonly nextTitle: string;
  readonly titleChanged: boolean;
  readonly originalDescription: string;
  readonly nextDescription: string;
  readonly descriptionChanged: boolean;
  readonly originalPrivacy: string;
  readonly nextPrivacy: string;
  readonly privacyChanged: boolean;
  readonly hasChanges: boolean;
}

const LONG_DESCRIPTION_THRESHOLD = 100;

function computeNewTitle(
  title: string,
  find: string,
  replace: string,
  caseSensitive: boolean,
): string {
  if (!find) return title;
  try {
    const flags = caseSensitive ? "g" : "gi";
    const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, flags);
    return title.replace(regex, replace);
  } catch {
    return title;
  }
}

function computeNewDescription(
  original: string,
  mode: DescriptionMode,
  text: string,
): string {
  switch (mode) {
    case "unchanged":
      return original;
    case "replace":
      return text;
    case "append":
      if (!text.trim()) return original;
      return original ? `${original}\n\n${text}` : text;
  }
}

function parsePrivacyMode(value: string): PrivacyMode {
  switch (value) {
    case "public":
    case "unlisted":
    case "private":
      return value;
    default:
      return "unchanged";
  }
}

function computeNewPrivacy(original: string, mode: PrivacyMode): string {
  if (mode === "unchanged") return original;
  return mode;
}

function formatPrivacyLabel(privacy: string): string {
  switch (privacy.toLowerCase()) {
    case "public":
      return "Public";
    case "unlisted":
      return "Unlisted";
    case "private":
      return "Private";
    default:
      return privacy || "Unknown";
  }
}

function getPrivacyBadgeClass(privacy: string, changed: boolean): string {
  if (!changed) {
    return "border-border-subtle bg-elevated text-text-secondary";
  }
  switch (privacy.toLowerCase()) {
    case "public":
      return "border-success/40 bg-success/10 text-success";
    case "unlisted":
      return "border-warning/40 bg-warning/10 text-warning";
    case "private":
      return "border-info/40 bg-info/10 text-info";
    default:
      return "border-accent/40 bg-accent/10 text-accent";
  }
}

function isLongDescription(text: string): boolean {
  return text.length > LONG_DESCRIPTION_THRESHOLD || text.includes("\n");
}

function formatDescriptionValue(text: string): string {
  return text.length > 0 ? text : "Empty description";
}

type BadgeTone = "accent" | "info" | "success";

const CHANGED_BADGE_STYLES: Record<BadgeTone, string> = {
  accent: "border-accent/35 bg-accent/10 text-accent",
  info: "border-info/35 bg-info/10 text-info",
  success: "border-success/35 bg-success/10 text-success",
};

function ChangeBadge({
  changed,
  tone,
}: {
  readonly changed: boolean;
  readonly tone: BadgeTone;
}) {
  return (
    <span
      className={`rounded-sm border px-1.5 py-0.5 text-xs font-medium ${
        changed
          ? CHANGED_BADGE_STYLES[tone]
          : "border-border-subtle bg-surface text-text-muted"
      }`}
    >
      {changed ? "Modified" : "Unchanged"}
    </span>
  );
}

function descriptionTextClass(
  isExpanded: boolean,
  isEmpty: boolean,
  toneClass: string,
): string {
  return `whitespace-pre-wrap break-words text-xs leading-relaxed ${toneClass} ${
    isExpanded ? "" : "line-clamp-2"
  } ${isEmpty ? "italic text-text-muted" : ""}`.trim();
}

function VideoPreviewCard({
  item,
  isExpanded,
  onToggleExpand,
}: {
  readonly item: VideoPreviewItem;
  readonly isExpanded: boolean;
  readonly onToggleExpand: (videoId: string) => void;
}) {
  const canExpandDescription =
    isLongDescription(item.originalDescription) ||
    isLongDescription(item.nextDescription);

  return (
    <article
      data-testid={`preview-item-${item.video.id}`}
      className={`min-w-0 space-y-2.5 rounded-md border p-3 transition-colors duration-150 motion-reduce:transition-none ${
        item.hasChanges
          ? "border-accent/30 bg-elevated"
          : "border-border-subtle bg-base/50"
      }`}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">Title</span>
          <ChangeBadge changed={item.titleChanged} tone="accent" />
        </div>
        {item.titleChanged ? (
          <div className="min-w-0 space-y-0.5 text-xs">
            <p className="break-words text-text-muted line-through">
              {item.originalTitle}
            </p>
            <p className="break-words font-medium text-accent">
              {item.nextTitle}
            </p>
          </div>
        ) : (
          <p className="break-words text-xs font-medium text-text-primary">
            {item.originalTitle}
          </p>
        )}
      </div>

      <div className="min-w-0 space-y-1 border-t border-border-subtle/60 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">
            Privacy
          </span>
          <ChangeBadge changed={item.privacyChanged} tone="info" />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`rounded-sm border px-2 py-0.5 font-medium ${getPrivacyBadgeClass(
              item.originalPrivacy,
              false,
            )}`}
          >
            {formatPrivacyLabel(item.originalPrivacy)}
          </span>
          {item.privacyChanged && (
            <>
              <ArrowRight
                size={14}
                className="shrink-0 text-text-muted"
                aria-hidden="true"
              />
              <span
                className={`rounded-sm border px-2 py-0.5 font-medium ${getPrivacyBadgeClass(
                  item.nextPrivacy,
                  true,
                )}`}
              >
                {formatPrivacyLabel(item.nextPrivacy)}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="min-w-0 space-y-1 border-t border-border-subtle/60 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-text-secondary">
              Description
            </span>
            {canExpandDescription && (
              <Tooltip
                label={
                  isExpanded
                    ? "Collapse long description"
                    : "Expand full description"
                }
              >
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-label={`${isExpanded ? "Collapse" : "Expand"} description for ${item.originalTitle}`}
                  onClick={() => onToggleExpand(item.video.id)}
                  className="inline-flex items-center gap-1 rounded-sm border border-border-subtle bg-surface px-1.5 py-0.5 text-xs text-text-secondary transition-colors duration-150 hover:border-border-medium hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  {isExpanded ? (
                    <ChevronDown size={14} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={14} aria-hidden="true" />
                  )}
                  <span>{isExpanded ? "Collapse" : "Expand"}</span>
                </button>
              </Tooltip>
            )}
          </div>
          <ChangeBadge changed={item.descriptionChanged} tone="success" />
        </div>

        {item.descriptionChanged ? (
          <div className="grid min-w-0 grid-cols-1 items-stretch gap-2 sm:grid-cols-2">
            <div className="min-w-0 rounded-sm border border-border-subtle/70 bg-base/70 p-2">
              <span className="mb-1 block text-xs font-medium text-text-muted">
                Before
              </span>
              <p
                className={descriptionTextClass(
                  isExpanded,
                  item.originalDescription.length === 0,
                  "text-text-muted",
                )}
              >
                {formatDescriptionValue(item.originalDescription)}
              </p>
            </div>
            <div className="min-w-0 rounded-sm border border-success/30 bg-success/5 p-2">
              <span className="mb-1 block text-xs font-medium text-success">
                After
              </span>
              <p
                className={descriptionTextClass(
                  isExpanded,
                  item.nextDescription.length === 0,
                  "text-text-primary",
                )}
              >
                {formatDescriptionValue(item.nextDescription)}
              </p>
            </div>
          </div>
        ) : (
          <p
            className={descriptionTextClass(
              isExpanded,
              item.originalDescription.length === 0,
              "text-text-muted",
            )}
          >
            {formatDescriptionValue(item.originalDescription)}
          </p>
        )}
      </div>
    </article>
  );
}

export default function ChannelBulkEditModal({
  open,
  selectedVideos,
  onClose,
  onCompleted,
}: ChannelBulkEditModalProps) {
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [privacyMode, setPrivacyMode] = useState<PrivacyMode>("unchanged");
  const [descMode, setDescMode] = useState<DescriptionMode>("unchanged");
  const [descText, setDescText] = useState("");
  const [expandedDescriptions, setExpandedDescriptions] = useState<
    Record<string, boolean>
  >({});
  const [isSaving, setIsSaving] = useState(false);
  const [progress, setProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const headingId = useId();
  const findInputId = useId();
  const replaceInputId = useId();
  const privacySelectId = useId();
  const matchCaseId = useId();
  const descUnchangedId = useId();
  const descReplaceId = useId();
  const descAppendId = useId();
  const descTextareaId = useId();

  useEffect(() => {
    if (!open || isSaving) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isSaving, onClose]);

  const previewItems = useMemo<VideoPreviewItem[]>(
    () =>
      selectedVideos.map((video) => {
        const originalTitle = video.title;
        const nextTitle = computeNewTitle(
          originalTitle,
          findText,
          replaceText,
          matchCase,
        );
        const originalDescription = video.description || "";
        const nextDescription = computeNewDescription(
          originalDescription,
          descMode,
          descText,
        );
        const originalPrivacy = video.privacy;
        const nextPrivacy = computeNewPrivacy(originalPrivacy, privacyMode);
        const titleChanged = nextTitle !== originalTitle;
        const descriptionChanged = nextDescription !== originalDescription;
        const privacyChanged = nextPrivacy !== originalPrivacy;

        return {
          video,
          originalTitle,
          nextTitle,
          titleChanged,
          originalDescription,
          nextDescription,
          descriptionChanged,
          originalPrivacy,
          nextPrivacy,
          privacyChanged,
          hasChanges: titleChanged || descriptionChanged || privacyChanged,
        };
      }),
    [selectedVideos, findText, replaceText, matchCase, descMode, descText, privacyMode],
  );

  const affectedCount = useMemo(
    () => previewItems.filter((item) => item.hasChanges).length,
    [previewItems],
  );

  const canApply = !isSaving && affectedCount > 0;

  if (!open) return null;

  const toggleDescriptionExpanded = (videoId: string) => {
    setExpandedDescriptions((prev) => ({
      ...prev,
      [videoId]: !prev[videoId],
    }));
  };

  const handleApply = async () => {
    if (!canApply) return;
    setIsSaving(true);
    setErrorMessage(null);
    setProgress({ current: 0, total: previewItems.length });

    let succeededCount = 0;

    try {
      for (let i = 0; i < previewItems.length; i++) {
        const item = previewItems[i];
        setProgress({ current: i + 1, total: previewItems.length });
        await UpdateYouTubeVideoMetadata(
          item.video.id,
          item.nextTitle,
          item.nextDescription,
          item.nextPrivacy,
        );
        succeededCount += 1;
      }
      onCompleted();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const detail = msg || "Failed to update videos";
      if (succeededCount > 0) {
        setErrorMessage(
          `Updated ${succeededCount} of ${previewItems.length} videos before an error occurred: ${detail}`,
        );
      } else {
        setErrorMessage(detail);
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4 animate-fadeIn motion-reduce:animate-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
    >
      <div className="flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-border-medium bg-elevated shadow-sm">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle bg-surface/60 px-6 py-4">
          <div className="min-w-0">
            <h3
              id={headingId}
              className="text-base font-semibold leading-tight text-text-primary tabular-nums"
            >
              Bulk Edit {selectedVideos.length}{" "}
              {selectedVideos.length === 1 ? "Video" : "Videos"}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-text-muted">
              Review before and after titles, descriptions, and privacy before applying changes
            </p>
          </div>
          <Tooltip label="Close dialog">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              aria-label="Close bulk edit modal"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-transparent text-text-muted transition-colors duration-150 hover:bg-card hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Content Body */}
        <div className="custom-scrollbar flex flex-1 min-h-0 flex-col gap-5 overflow-y-auto p-6">
          {/* Section: Title Find & Replace */}
          <section className="space-y-3">
            <h4 className="text-xs font-semibold text-text-primary">
              Title Find &amp; Replace
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor={findInputId}
                  className="mb-1 block text-xs font-medium text-text-secondary"
                >
                  Find
                </label>
                <input
                  id={findInputId}
                  type="text"
                  className="control w-full"
                  placeholder="Text to find..."
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  disabled={isSaving}
                />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor={replaceInputId}
                  className="mb-1 block text-xs font-medium text-text-secondary"
                >
                  Replace With
                </label>
                <input
                  id={replaceInputId}
                  type="text"
                  className="control w-full"
                  placeholder="Replacement text..."
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  disabled={isSaving}
                />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <input
                id={matchCaseId}
                type="checkbox"
                checked={matchCase}
                onChange={(e) => setMatchCase(e.target.checked)}
                disabled={isSaving}
                className="h-3.5 w-3.5 rounded border-border-medium bg-base text-accent accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <label
                htmlFor={matchCaseId}
                className="cursor-pointer select-none text-xs text-text-secondary"
              >
                Match case
              </label>
            </div>
          </section>

          {/* Section: Visibility / Privacy */}
          <section className="space-y-2">
            <label
              htmlFor={privacySelectId}
              className="block text-xs font-semibold text-text-primary"
            >
              Visibility / Privacy
            </label>
            <select
              id={privacySelectId}
              value={privacyMode}
              onChange={(e) => setPrivacyMode(parsePrivacyMode(e.target.value))}
              disabled={isSaving}
              className="control w-full"
            >
              <option value="unchanged">Keep current visibility</option>
              <option value="public">Public - Visible to everyone</option>
              <option value="unlisted">Unlisted - Anyone with link can view</option>
              <option value="private">Private - Only you can view</option>
            </select>
          </section>

          {/* Section: Description */}
          <section className="space-y-3">
            <h4 className="text-xs font-semibold text-text-primary">
              Description
            </h4>
            <div className="flex flex-wrap items-center gap-4 text-xs text-text-secondary">
              <label
                htmlFor={descUnchangedId}
                className="flex cursor-pointer items-center gap-1.5"
              >
                <input
                  id={descUnchangedId}
                  type="radio"
                  name="descMode"
                  value="unchanged"
                  checked={descMode === "unchanged"}
                  onChange={() => setDescMode("unchanged")}
                  disabled={isSaving}
                  className="text-accent accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <span>Leave unchanged</span>
              </label>

              <label
                htmlFor={descReplaceId}
                className="flex cursor-pointer items-center gap-1.5"
              >
                <input
                  id={descReplaceId}
                  type="radio"
                  name="descMode"
                  value="replace"
                  checked={descMode === "replace"}
                  onChange={() => setDescMode("replace")}
                  disabled={isSaving}
                  className="text-accent accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <span>Replace description</span>
              </label>

              <label
                htmlFor={descAppendId}
                className="flex cursor-pointer items-center gap-1.5"
              >
                <input
                  id={descAppendId}
                  type="radio"
                  name="descMode"
                  value="append"
                  checked={descMode === "append"}
                  onChange={() => setDescMode("append")}
                  disabled={isSaving}
                  className="text-accent accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <span>Append to description</span>
              </label>
            </div>

            {descMode !== "unchanged" && (
              <div>
                <label htmlFor={descTextareaId} className="sr-only">
                  Description text
                </label>
                <textarea
                  id={descTextareaId}
                  rows={4}
                  className="custom-scrollbar w-full resize-none rounded-[6px] border border-border-subtle bg-base p-3 text-xs leading-relaxed text-text-primary transition-colors duration-150 placeholder:text-text-muted focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 motion-reduce:transition-none"
                  placeholder="Description text..."
                  value={descText}
                  onChange={(e) => setDescText(e.target.value)}
                  disabled={isSaving}
                />
              </div>
            )}
          </section>

          {/* Section: Combined Metadata Preview */}
          <section className="flex min-h-0 flex-1 flex-col gap-3 rounded-lg border border-border-subtle bg-surface/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-xs font-semibold text-text-primary">
                  Change Preview
                </h4>
                <p className="text-xs text-text-muted tabular-nums">
                  {affectedCount} of {previewItems.length}{" "}
                  {previewItems.length === 1 ? "video" : "videos"} affected
                </p>
              </div>
              {affectedCount > 0 ? (
                <span className="rounded-sm border border-accent/35 bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent tabular-nums">
                  {affectedCount} to update
                </span>
              ) : (
                <span className="rounded-sm border border-border-subtle bg-elevated px-2 py-0.5 text-xs font-medium text-text-muted">
                  No changes pending
                </span>
              )}
            </div>

            {previewItems.length === 0 ? (
              <div className="rounded-md border border-border-subtle bg-base/60 p-4 text-center text-xs text-text-muted">
                No videos selected.
              </div>
            ) : (
              <div
                className="custom-scrollbar min-h-0 max-h-[min(18rem,40vh)] flex-1 space-y-3 overflow-y-auto pr-1"
                data-testid="bulk-edit-preview-list"
              >
                {previewItems.map((item) => (
                  <VideoPreviewCard
                    key={item.video.id}
                    item={item}
                    isExpanded={Boolean(expandedDescriptions[item.video.id])}
                    onToggleExpand={toggleDescriptionExpanded}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Error Message */}
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs leading-relaxed text-destructive"
            >
              <AlertCircle
                size={14}
                className="mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">{errorMessage}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border-subtle bg-surface/60 px-6 py-4">
          <div className="min-w-0 text-xs text-text-muted tabular-nums" aria-live="polite">
            {progress && isSaving ? (
              <span>
                Updating {progress.current} of {progress.total}...
              </span>
            ) : (
              <span>
                {affectedCount} of {previewItems.length}{" "}
                {previewItems.length === 1 ? "video" : "videos"} with changes
              </span>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="btn btn-secondary btn-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={!canApply}
              className="btn btn-primary btn-sm"
            >
              {isSaving && (
                <div
                  className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent-foreground/30 border-t-accent-foreground motion-reduce:animate-none"
                  aria-hidden="true"
                />
              )}
              <span>Apply Changes</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
