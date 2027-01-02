import { FC, FormEvent, KeyboardEvent, useEffect, useId, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, ImageIcon, Pencil, Plus, Trash2, X } from "lucide-react";
import { ThumbnailVariant } from "../../../types";

export type ThumbnailVariantPickerOrientation = "strip" | "rail";

export interface ThumbnailVariantPickerProps {
  readonly tag: string;
  readonly variants: readonly ThumbnailVariant[];
  readonly activeVariantId: string | null;
  readonly previewUrls?: Readonly<Record<string, string>>;
  readonly orientation?: ThumbnailVariantPickerOrientation;
  readonly defaultExpanded?: boolean;
  readonly isLoading?: boolean;
  readonly error?: string | null;
  readonly disabled?: boolean;
  readonly onSelect: (variantId: string) => void | Promise<unknown>;
  readonly onCreate: () => void | Promise<unknown>;
  readonly onDuplicate: (variantId: string) => void | Promise<unknown>;
  readonly onRename: (variantId: string, name: string) => void | Promise<unknown>;
  readonly onDelete: (variantId: string) => void | Promise<unknown>;
  readonly onRetry?: () => void;
}

const ORIENTATION_LAYOUT: Record<
  ThumbnailVariantPickerOrientation,
  {
    readonly root: string;
    readonly header: string;
    readonly skeletonList: string;
    readonly list: string;
    readonly cardWidth: string;
    readonly placeholderIconSize: number;
  }
> = {
  strip: {
    root: "min-w-0 max-w-full space-y-2.5 border-b border-border-subtle pb-3",
    header: "flex flex-wrap items-center justify-between gap-2 min-w-0",
    skeletonList: "flex gap-2.5 overflow-hidden py-0.5 min-w-0",
    list: "flex flex-row gap-2.5 overflow-x-auto pb-1.5 min-w-0 max-w-full custom-scrollbar",
    cardWidth: "w-36 sm:w-44",
    placeholderIconSize: 16,
  },
  rail: {
    root: "flex flex-col min-w-0 max-w-full h-full min-h-0 gap-2.5",
    header: "flex flex-col gap-2 min-w-0 shrink-0",
    skeletonList: "flex flex-col gap-2.5 overflow-hidden py-0.5 min-w-0",
    list: "flex flex-col gap-2.5 overflow-y-auto pr-1 min-w-0 min-h-0 flex-1 max-w-full custom-scrollbar",
    cardWidth: "w-full",
    placeholderIconSize: 18,
  },
};

function getVariantLabel(variant: ThumbnailVariant, index: number): string {
  const trimmed = variant.name.trim();
  return trimmed.length > 0 ? trimmed : `Design ${index + 1}`;
}

export const ThumbnailVariantPicker: FC<ThumbnailVariantPickerProps> = ({
  tag,
  variants,
  activeVariantId,
  previewUrls = {},
  orientation = "strip",
  defaultExpanded = true,
  isLoading = false,
  error = null,
  disabled = false,
  onSelect,
  onCreate,
  onDuplicate,
  onRename,
  onDelete,
  onRetry,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const panelId = useId();

  const activeIndex = activeVariantId
    ? variants.findIndex((v) => v.id === activeVariantId)
    : -1;
  const activeVariant =
    activeIndex >= 0 ? variants[activeIndex] : (variants[0] ?? null);
  const activeLabel = activeVariant
    ? getVariantLabel(activeVariant, activeIndex >= 0 ? activeIndex : 0)
    : "";

  const pendingDeleteIndex = pendingDeleteId
    ? variants.findIndex((v) => v.id === pendingDeleteId)
    : -1;
  const pendingDeleteVariant =
    pendingDeleteIndex >= 0 ? variants[pendingDeleteIndex] : null;
  const pendingDeleteLabel = pendingDeleteVariant
    ? getVariantLabel(pendingDeleteVariant, pendingDeleteIndex)
    : "";

  const canModify = Boolean(activeVariant) && !disabled && !isBusy;
  const canDelete = canModify && variants.length > 1;
  const controlsDisabled = disabled || isBusy || !tag.trim();

  // Reset transient inline UI when tag changes or referenced variant disappears.
  useEffect(() => {
    setRenamingId(null);
    setRenameDraft("");
    setPendingDeleteId(null);
  }, [tag]);

  useEffect(() => {
    if (renamingId && !variants.some((v) => v.id === renamingId)) {
      setRenamingId(null);
      setRenameDraft("");
    }
    if (pendingDeleteId && !variants.some((v) => v.id === pendingDeleteId)) {
      setPendingDeleteId(null);
    }
  }, [variants, renamingId, pendingDeleteId]);

  const runAction = async (action: () => void | Promise<unknown>) => {
    setIsBusy(true);
    try {
      await action();
    } catch {
      // Errors are surfaced via the hook's error prop.
    } finally {
      setIsBusy(false);
    }
  };

  const handleStartRename = () => {
    if (!activeVariant || !canModify) return;
    setPendingDeleteId(null);
    setRenamingId(activeVariant.id);
    setRenameDraft(activeLabel);
  };

  const handleCancelRename = () => {
    setRenamingId(null);
    setRenameDraft("");
  };

  const handleSubmitRename = async (e: FormEvent) => {
    e.preventDefault();
    if (!renamingId) return;
    const trimmed = renameDraft.trim();
    const current = variants.find((v) => v.id === renamingId);
    const currentName = current ? current.name.trim() : "";
    if (!trimmed || trimmed === currentName) {
      handleCancelRename();
      return;
    }
    await runAction(async () => {
      await onRename(renamingId, trimmed);
      setRenamingId(null);
      setRenameDraft("");
    });
  };

  const handleRenameKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      handleCancelRename();
    }
  };

  const handleRequestDelete = () => {
    if (!activeVariant || !canDelete) return;
    handleCancelRename();
    setPendingDeleteId(activeVariant.id);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteId) return;
    const targetId = pendingDeleteId;
    await runAction(async () => {
      await onDelete(targetId);
      setPendingDeleteId(null);
    });
  };

  const layout = ORIENTATION_LAYOUT[orientation];
  const isCollapsible = orientation === "strip";
  const showPreviews = !isCollapsible || isExpanded;
  const showSavedStatus = !isLoading && !error && Boolean(activeVariant);
  const savedStatus = showSavedStatus ? (
    <span
      role="status"
      className="text-xs text-text-muted whitespace-nowrap"
    >
      {isBusy ? "Saving..." : "Design saved"}
    </span>
  ) : null;

  return (
    <section
      aria-label="Thumbnail designs"
      data-orientation={orientation}
      className={
        isCollapsible && !isExpanded
          ? "min-w-0 max-w-full space-y-2 border-b border-border-subtle pb-2.5"
          : layout.root
      }
    >
      {/* Header & actions */}
      <div className={layout.header}>
        <div className="flex items-center justify-between gap-2 min-w-0">
          {isCollapsible ? (
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={panelId}
              onClick={() => setIsExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1.5 min-w-0 rounded px-1 -ml-1 py-0.5 text-left hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer"
            >
              {isExpanded ? (
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className="shrink-0 text-text-muted"
                />
              ) : (
                <ChevronRight
                  size={14}
                  aria-hidden="true"
                  className="shrink-0 text-text-muted"
                />
              )}
              <span className="text-xs font-medium text-text-secondary whitespace-nowrap">
                Designs
              </span>
              {variants.length > 0 && (
                <span className="text-xs text-text-muted tabular-nums whitespace-nowrap">
                  ({variants.length})
                </span>
              )}
              {!isExpanded && activeLabel && (
                <span
                  title={activeLabel}
                  className="text-xs text-text-muted truncate min-w-0"
                >
                  - {activeLabel}
                </span>
              )}
            </button>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-medium text-text-secondary whitespace-nowrap">
                Designs
              </span>
              {variants.length > 0 && (
                <span className="text-xs text-text-muted tabular-nums whitespace-nowrap">
                  ({variants.length})
                </span>
              )}
            </div>
          )}
          {orientation === "rail" && savedStatus}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {orientation === "strip" && savedStatus && (
            <span className="mr-1 inline-flex">{savedStatus}</span>
          )}

          <button
            type="button"
            disabled={controlsDisabled}
            onClick={() => void runAction(onCreate)}
            aria-label="New design"
            title="Save a new design starting from the current canvas"
            className="h-7 px-2 inline-flex items-center gap-1 rounded border border-border-subtle bg-elevated text-xs font-medium text-text-primary hover:bg-card hover:border-border-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus size={12} aria-hidden="true" />
            <span>New</span>
          </button>

          <button
            type="button"
            disabled={!canModify}
            onClick={() => {
              if (activeVariant) {
                void runAction(() => onDuplicate(activeVariant.id));
              }
            }}
            aria-label="Duplicate design"
            title="Duplicate active design"
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-border-subtle bg-elevated text-text-secondary hover:text-text-primary hover:bg-card hover:border-border-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Copy size={12} aria-hidden="true" />
            <span className="sr-only">Duplicate design</span>
          </button>

          <button
            type="button"
            disabled={!canModify}
            onClick={handleStartRename}
            aria-label="Rename design"
            title="Rename active design"
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-border-subtle bg-elevated text-text-secondary hover:text-text-primary hover:bg-card hover:border-border-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Pencil size={12} aria-hidden="true" />
            <span className="sr-only">Rename design</span>
          </button>

          <button
            type="button"
            disabled={!canDelete}
            onClick={handleRequestDelete}
            aria-label="Delete design"
            title={
              variants.length <= 1
                ? "Cannot delete the last design"
                : "Delete active design"
            }
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-border-subtle bg-elevated text-text-secondary hover:text-red-400 hover:bg-red-500/10 hover:border-red-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Trash2 size={12} aria-hidden="true" />
            <span className="sr-only">Delete design</span>
          </button>
        </div>
      </div>

      {/* Inline rename form */}
      {renamingId && (
        <form
          onSubmit={(e) => void handleSubmitRename(e)}
          aria-label="Rename design form"
          className="flex items-center gap-1.5 min-w-0"
        >
          <input
            type="text"
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={handleRenameKeyDown}
            aria-label="Design name"
            placeholder="Design name"
            autoFocus
            disabled={isBusy}
            className="flex-1 min-w-0 h-7 rounded border border-accent bg-elevated px-2 text-xs text-text-primary placeholder:text-text-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button
            type="submit"
            disabled={isBusy || !renameDraft.trim()}
            aria-label="Save design name"
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-accent/40 bg-accent/15 text-accent hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none shrink-0 cursor-pointer"
          >
            <Check size={12} aria-hidden="true" />
            <span className="sr-only">Save design name</span>
          </button>
          <button
            type="button"
            onClick={handleCancelRename}
            disabled={isBusy}
            aria-label="Cancel rename"
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-border-subtle bg-elevated text-text-secondary hover:text-text-primary hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none shrink-0 cursor-pointer"
          >
            <X size={12} aria-hidden="true" />
            <span className="sr-only">Cancel rename</span>
          </button>
        </form>
      )}

      {/* Inline delete confirmation */}
      {pendingDeleteVariant && (
        <div
          role="region"
          aria-label="Confirm delete design"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-300"
        >
          <span className="min-w-0 break-words">
            Delete &quot;{pendingDeleteLabel}&quot;?
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setPendingDeleteId(null)}
              className="h-6 px-2 rounded border border-border-subtle bg-elevated text-xs font-medium text-text-primary hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleConfirmDelete()}
              className="h-6 px-2 rounded border border-red-500/40 bg-red-500/20 text-xs font-medium text-red-200 hover:bg-red-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Error state */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-300"
        >
          <span className="min-w-0 truncate" title={error}>
            {error}
          </span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded shrink-0 cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {showPreviews && (
        <div
          id={panelId}
          className={
            orientation === "rail"
              ? "flex flex-col min-w-0 min-h-0 flex-1"
              : "min-w-0"
          }
        >
          {/* Loading skeleton */}
          {isLoading && variants.length === 0 && (
            <div
              role="status"
              aria-label="Loading designs"
              className={layout.skeletonList}
            >
              <span className="sr-only">Loading designs...</span>
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className={`${layout.cardWidth} shrink-0 rounded-md border border-border-subtle bg-elevated/50 p-1.5 space-y-1.5 animate-pulse motion-reduce:animate-none`}
                >
                  <div className="aspect-video w-full rounded bg-card" />
                  <div className="h-3 w-3/4 rounded bg-card" />
                </div>
              ))}
            </div>
          )}

          {/* Empty state */}
          {!isLoading && !error && variants.length === 0 && (
            <p className="text-xs text-text-muted py-1">
              No saved designs yet. Click New to save the current design.
            </p>
          )}

          {/* Variant previews */}
          {variants.length > 0 && (
            <div
              role="group"
              aria-label="Saved thumbnail designs"
              className={layout.list}
            >
              {variants.map((variant, index) => {
                const label = getVariantLabel(variant, index);
                const isActive = activeVariant?.id === variant.id;
                const previewUrl = previewUrls[variant.id];

                return (
                  <button
                    key={variant.id}
                    type="button"
                    aria-pressed={isActive}
                    aria-label={`Select design ${label}`}
                    disabled={disabled || isBusy}
                    onClick={() => {
                      if (!isActive) {
                        void runAction(() => onSelect(variant.id));
                      }
                    }}
                    className={`group flex flex-col shrink-0 rounded-md border p-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${layout.cardWidth} ${
                      isActive
                        ? "border-accent bg-accent/10"
                        : "border-border-subtle bg-elevated/40 hover:border-border-medium hover:bg-elevated"
                    }`}
                  >
                    <div className="relative aspect-video w-full overflow-hidden rounded border border-border-subtle bg-card flex items-center justify-center">
                      {previewUrl ? (
                        <img
                          src={previewUrl}
                          alt={label}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <ImageIcon
                          size={layout.placeholderIconSize}
                          aria-hidden="true"
                          className="text-text-muted"
                        />
                      )}
                      {isActive && (
                        <span className="absolute top-1 right-1 rounded-sm border border-accent/50 bg-black/80 px-1.5 py-0.5 text-[10px] font-medium leading-none text-accent">
                          In use
                        </span>
                      )}
                    </div>
                    <span
                      title={label}
                      className={`mt-1.5 block w-full text-xs truncate leading-tight ${
                        isActive
                          ? "font-semibold text-text-primary"
                          : "font-medium text-text-secondary group-hover:text-text-primary"
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
