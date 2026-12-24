import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  EVIDENCE_LABEL,
  manualCutOverlaps,
  summarizeProposedMs,
  type PauseEvidenceKind,
  type PauseReview,
} from "../../../utils/pauseReview";
import {
  isValidRange,
  type EditPlan,
  type EditRange,
} from "../../../utils/videoEdits";
import { formatDuration } from "../../../utils/videoUtils";
import { iconSizes } from "../../ui/iconSizes";

export interface PauseReviewPanelProps {
  readonly reviews: readonly PauseReview[];
  readonly manual: EditPlan;
  readonly onReview: (
    id: string,
    decision: PauseReview["decision"],
    range: EditRange,
  ) => void;
  readonly onInspect: (range: EditRange) => void;
  readonly activeId?: string | null;
  readonly onSelectId?: (id: string | null) => void;
  readonly onPreviewOriginal?: (range: EditRange) => void;
  readonly layout?: "stacked" | "sidebar";
}

export const PAUSE_DECISION_LABEL: Record<PauseReview["decision"], string> = {
  pending: "Pending",
  keep: "Kept",
  remove: "Removed",
};

const DECISION_BADGE_CLASS: Record<PauseReview["decision"], string> = {
  pending: "border-border-medium border-dashed bg-elevated text-text-primary",
  keep: "border-accent/60 bg-accent/15 text-text-primary",
  remove: "border-destructive/60 bg-destructive/15 text-destructive",
};

const EVIDENCE_BADGE_CLASS: Record<PauseEvidenceKind, string> = {
  both: "border-accent bg-accent/15 text-text-primary font-semibold",
  quiet: "border-border-medium bg-base text-text-secondary font-medium",
  motion: "border-border-medium bg-base text-text-secondary font-medium",
};

function formatMs(ms: number): string {
  return formatDuration(Math.max(0, Math.round(ms)) / 1000);
}

interface PauseReviewRowProps {
  readonly item: PauseReview;
  readonly manual: EditPlan;
  readonly isActive: boolean;
  readonly onSelect: () => void;
  readonly onReview: PauseReviewPanelProps["onReview"];
  readonly onInspect: (range: EditRange) => void;
  readonly onPreviewOriginal?: (range: EditRange) => void;
  readonly rowRef?: React.Ref<HTMLDivElement>;
}

function PauseReviewRow({
  item,
  manual,
  isActive,
  onSelect,
  onReview,
  onInspect,
  onPreviewOriginal,
  rowRef,
}: PauseReviewRowProps): JSX.Element {
  const [draftStart, setDraftStart] = useState(() => String(item.startMs));
  const [draftEnd, setDraftEnd] = useState(() => String(item.endMs));
  const [boundsError, setBoundsError] = useState<string | null>(null);

  useEffect(() => {
    setDraftStart(String(item.startMs));
    setDraftEnd(String(item.endMs));
    setBoundsError(null);
  }, [item.startMs, item.endMs]);

  const overlaps = manualCutOverlaps(manual, item);
  const currentRange: EditRange = { startMs: item.startMs, endMs: item.endMs };
  const rangeLabel = `${formatMs(item.startMs)} - ${formatMs(item.endMs)}`;
  const durationLabel = formatMs(item.endMs - item.startMs);

  const handleApplyBounds = () => {
    const startMs = Math.round(Number(draftStart));
    const endMs = Math.round(Number(draftEnd));
    const candidate: EditRange = { startMs, endMs };
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !isValidRange(candidate, manual.durationMs)) {
      setBoundsError("Invalid range");
      return;
    }
    setBoundsError(null);
    onReview(item.id, item.decision, candidate);
  };

  return (
    <div
      ref={rowRef}
      data-testid={`pause-review-item-${item.id}`}
      data-decision={item.decision}
      data-active={isActive ? "true" : "false"}
      onClick={onSelect}
      className={`flex flex-col gap-1.5 rounded-md border px-2.5 py-2 text-xs transition-colors duration-100 motion-reduce:transition-none ${
        isActive
          ? "border-accent bg-card"
          : "border-border-subtle bg-elevated hover:border-border-medium"
      }`}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
              onInspect(currentRange);
            }}
            aria-label={`Focus suggestion ${item.reason}`}
            aria-pressed={isActive}
            className="font-medium text-text-primary hover:text-accent text-left truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            {item.reason}
          </button>

          <span
            data-testid={`pause-status-${item.id}`}
            className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[11px] font-medium ${DECISION_BADGE_CLASS[item.decision]}`}
          >
            {PAUSE_DECISION_LABEL[item.decision]}
          </span>

          {item.evidence && (
            <span
              data-testid={`pause-evidence-${item.id}`}
              className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[11px] whitespace-nowrap ${EVIDENCE_BADGE_CLASS[item.evidence]}`}
            >
              {EVIDENCE_LABEL[item.evidence]}
            </span>
          )}

          <span className="text-text-secondary tabular-nums whitespace-nowrap">
            {rangeLabel} ({durationLabel})
          </span>

          {overlaps.length > 0 && (
            <span className="inline-flex items-center rounded-sm border border-warning/60 bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning">
              Overlaps manual cut
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
              if (onPreviewOriginal) {
                onPreviewOriginal(currentRange);
              } else {
                onInspect(currentRange);
              }
            }}
            aria-label={`Preview original ${item.reason}`}
            className="btn btn-sm btn-ghost h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Play size={12} aria-hidden="true" />
            <span>Preview original</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
              onReview(item.id, "keep", currentRange);
            }}
            aria-label={`Keep ${item.reason}`}
            aria-pressed={item.decision === "keep"}
            className={`btn btn-sm h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              item.decision === "keep" ? "btn-primary" : "btn-secondary"
            }`}
          >
            <Check size={12} aria-hidden="true" />
            <span>Keep</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
              onReview(item.id, "remove", currentRange);
            }}
            aria-label={`Remove ${item.reason}`}
            aria-pressed={item.decision === "remove"}
            className={`btn btn-sm h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              item.decision === "remove" ? "btn-danger" : "btn-secondary"
            }`}
          >
            <Trash2 size={12} aria-hidden="true" />
            <span>Remove</span>
          </button>

          {item.decision !== "pending" && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect();
                onReview(item.id, "pending", currentRange);
              }}
              aria-label={`Return to pending ${item.reason}`}
              className="btn btn-sm btn-ghost h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>Return to pending</span>
            </button>
          )}
        </div>
      </div>

      <div
        className="flex items-center gap-2 flex-wrap text-[11px] tabular-nums"
        onClick={(e) => e.stopPropagation()}
      >
        <label className="flex items-center gap-1 bg-base border border-border-subtle rounded-sm px-1.5 py-0.5">
          <span className="text-text-secondary">Start (ms)</span>
          <input
            type="number"
            aria-label={`Start (ms) for ${item.reason}`}
            value={draftStart}
            min={0}
            max={manual.durationMs}
            step={100}
            onChange={(e) => setDraftStart(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleApplyBounds();
              }
            }}
            className="w-20 bg-transparent text-text-primary font-mono text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          />
        </label>

        <label className="flex items-center gap-1 bg-base border border-border-subtle rounded-sm px-1.5 py-0.5">
          <span className="text-text-secondary">End (ms)</span>
          <input
            type="number"
            aria-label={`End (ms) for ${item.reason}`}
            value={draftEnd}
            min={0}
            max={manual.durationMs}
            step={100}
            onChange={(e) => setDraftEnd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleApplyBounds();
              }
            }}
            className="w-20 bg-transparent text-text-primary font-mono text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          />
        </label>

        <button
          type="button"
          onClick={handleApplyBounds}
          aria-label={`Apply bounds for ${item.reason}`}
          className="btn btn-sm btn-ghost h-6 px-2 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Apply bounds
        </button>

        {boundsError && (
          <span role="alert" className="text-destructive">
            {boundsError}
          </span>
        )}
      </div>
    </div>
  );
}

export function PauseReviewPanel({
  reviews,
  manual,
  onReview,
  onInspect,
  activeId,
  onSelectId,
  onPreviewOriginal,
  layout = "stacked",
}: PauseReviewPanelProps): JSX.Element {
  const [expanded, setExpanded] = useState(true);
  const [evidenceFilter, setEvidenceFilter] = useState<"all" | "both">("all");
  const [internalActiveId, setInternalActiveId] = useState<string | null>(
    () => reviews[0]?.id ?? null,
  );
  const rowRefs = useRef(new Map<string, HTMLDivElement>());

  const selectedId = activeId !== undefined ? activeId : internalActiveId;
  const setSelectedId = (id: string | null) => {
    if (onSelectId) {
      onSelectId(id);
    } else {
      setInternalActiveId(id);
    }
  };

  const pendingCount = reviews.filter((item) => item.decision === "pending").length;
  const bothCount = reviews.filter((item) => item.evidence === "both").length;
  const effectiveFilter = bothCount > 0 ? evidenceFilter : "all";
  const visibleReviews = useMemo(
    () =>
      effectiveFilter === "both"
        ? reviews.filter((item) => item.evidence === "both")
        : reviews,
    [effectiveFilter, reviews],
  );
  const totalProposedMs = useMemo(() => summarizeProposedMs(reviews), [reviews]);

  const activeIndex = visibleReviews.findIndex((item) => item.id === selectedId);
  const resolvedIndex = activeIndex >= 0 ? activeIndex : 0;
  const resolvedActiveId = visibleReviews[resolvedIndex]?.id ?? null;
  const isSidebar = layout === "sidebar";

  useEffect(() => {
    if (!expanded || !resolvedActiveId) return;
    const row = rowRefs.current.get(resolvedActiveId);
    if (row && typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ block: "nearest" });
    }
  }, [expanded, resolvedActiveId, layout]);

  const navigate = (delta: -1 | 1) => {
    if (visibleReviews.length === 0) return;
    const nextIndex =
      (resolvedIndex + delta + visibleReviews.length) % visibleReviews.length;
    const target = visibleReviews[nextIndex];
    setSelectedId(target.id);
    onInspect({ startMs: target.startMs, endMs: target.endMs });
  };

  return (
    <div
      data-testid="pause-review-panel"
      data-layout={layout}
      className={
        isSidebar
          ? "flex flex-col gap-2 h-full min-h-0 min-w-0 px-3 py-2.5 border-l border-border-subtle bg-surface text-text-primary overflow-hidden"
          : "flex flex-col gap-2 py-2 border-t border-border-subtle bg-surface text-text-primary min-w-0 desktop-frame"
      }
    >
      <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse pause review" : "Expand pause review"}
            className="btn btn-sm btn-ghost h-6 px-1.5 gap-1 font-medium text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {expanded ? (
              <ChevronUp size={iconSizes.metadata} aria-hidden="true" />
            ) : (
              <ChevronDown size={iconSizes.metadata} aria-hidden="true" />
            )}
            <span>Pause suggestions ({reviews.length})</span>
          </button>

          <span
            data-testid="pause-pending-count"
            className="text-text-secondary tabular-nums"
          >
            {pendingCount} pending
          </span>

          {reviews.length > 0 && (
            <span
              data-testid="pause-proposed-duration"
              className="text-text-secondary tabular-nums"
            >
              - {formatMs(totalProposedMs)} proposed
            </span>
          )}
        </div>

        {reviews.length > 0 && (
          <div className="flex items-center gap-1 shrink-0 flex-wrap">
            {bothCount > 0 && (
              <div
                role="group"
                aria-label="Filter suggestions by evidence"
                className="flex items-center gap-1 mr-1"
              >
                <button
                  type="button"
                  onClick={() => setEvidenceFilter("all")}
                  aria-pressed={effectiveFilter === "all"}
                  className={`btn btn-sm h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    effectiveFilter === "all" ? "btn-primary" : "btn-ghost"
                  }`}
                >
                  All ({reviews.length})
                </button>
                <button
                  type="button"
                  onClick={() => setEvidenceFilter("both")}
                  aria-pressed={effectiveFilter === "both"}
                  className={`btn btn-sm h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    effectiveFilter === "both" ? "btn-primary" : "btn-ghost"
                  }`}
                >
                  Both ({bothCount})
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label="Previous suggestion"
              className="btn btn-sm btn-ghost h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft size={12} aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              onClick={() => navigate(1)}
              aria-label="Next suggestion"
              className="btn btn-sm btn-ghost h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>Next</span>
              <ChevronRight size={12} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {expanded && (
        reviews.length === 0 ? (
          <div className="text-xs text-text-secondary py-1">
            No pause suggestions. Use Detect pauses to scan for silent or idle sections without changing manual cuts.
          </div>
        ) : (
          <div
            data-testid="pause-review-list"
            className={
              isSidebar
                ? "flex-1 min-h-0 overflow-y-auto custom-scrollbar flex flex-col gap-1.5 pr-1"
                : "max-h-[clamp(112px,22vh,160px)] overflow-y-auto custom-scrollbar flex flex-col gap-1.5"
            }
          >
            {visibleReviews.map((item) => (
              <PauseReviewRow
                key={item.id}
                item={item}
                manual={manual}
                isActive={item.id === resolvedActiveId}
                onSelect={() => setSelectedId(item.id)}
                onReview={onReview}
                onInspect={onInspect}
                onPreviewOriginal={onPreviewOriginal}
                rowRef={(el) => {
                  if (el) {
                    rowRefs.current.set(item.id, el);
                  } else {
                    rowRefs.current.delete(item.id);
                  }
                }}
              />
            ))}
          </div>
        )
      )}
    </div>
  );
}
