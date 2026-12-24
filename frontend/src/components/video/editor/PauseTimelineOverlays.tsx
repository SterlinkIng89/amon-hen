import type { CSSProperties } from "react";
import {
  isCombinedSuggestion,
  isQuietSuggestion,
  type PauseReview,
} from "../../../utils/pauseReview";
import { msToViewportPercent, type EditViewport } from "./EditTimeline";
import { PAUSE_DECISION_LABEL } from "./PauseReviewPanel";

interface PauseTimelineOverlaysProps {
  readonly reviews: readonly PauseReview[];
  readonly viewport: EditViewport;
  readonly activeId: string | null;
  readonly onSelect: (item: PauseReview) => void;
}

const OVERLAY_STYLE: Record<PauseReview["decision"], CSSProperties> = {
  pending: {
    backgroundImage:
      "repeating-linear-gradient(45deg, rgba(255,255,255,0.08) 0, rgba(255,255,255,0.08) 4px, transparent 4px, transparent 10px)",
  },
  keep: {
    backgroundImage:
      "repeating-linear-gradient(90deg, rgba(255,255,255,0.07) 0, rgba(255,255,255,0.07) 2px, transparent 2px, transparent 8px)",
  },
  remove: {
    backgroundImage:
      "repeating-linear-gradient(-45deg, rgba(239,68,68,0.18) 0, rgba(239,68,68,0.18) 5px, transparent 5px, transparent 10px)",
  },
};

const OVERLAY_CLASS: Record<PauseReview["decision"], string> = {
  pending: "border border-dashed border-border-medium text-text-primary bg-elevated/55",
  keep: "border border-accent/80 text-text-primary bg-accent/15",
  remove: "border border-destructive/80 text-destructive bg-destructive/15",
};

export function PauseTimelineOverlays({
  reviews,
  viewport,
  activeId,
  onSelect,
}: PauseTimelineOverlaysProps): JSX.Element {
  return (
    <>
      {reviews.map((item) => {
        if (item.endMs <= viewport.startMs || item.startMs >= viewport.endMs) {
          return null;
        }
        const leftPct = Math.max(0, msToViewportPercent(item.startMs, viewport));
        const rightPct = Math.min(100, msToViewportPercent(item.endMs, viewport));
        const widthPct = Math.max(0, rightPct - leftPct);
        if (widthPct <= 0) return null;

        const isActive = activeId === item.id;
        const label = PAUSE_DECISION_LABEL[item.decision];
        const suggestionLabel = isCombinedSuggestion(item)
          ? "combined evidence suggestion"
          : isQuietSuggestion(item)
            ? "quiet audio suggestion"
            : "pause suggestion";

        return (
          <button
            key={item.id}
            type="button"
            data-testid={`pause-overlay-${item.id}`}
            data-decision={item.decision}
            data-evidence={item.evidence}
            aria-label={`${label} ${suggestionLabel} ${item.reason}`}
            aria-pressed={isActive}
            onClick={() => {
              onSelect(item);
            }}
            style={{
              left: `${leftPct}%`,
              width: `${widthPct}%`,
              ...OVERLAY_STYLE[item.decision],
            }}
            className={`absolute top-1 bottom-1 z-10 rounded-sm px-1 text-[10px] font-medium flex items-start justify-start overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              OVERLAY_CLASS[item.decision]
            } ${isActive ? "ring-1 ring-inset ring-accent z-20" : ""}`}
          >
            <span className="truncate bg-base/85 px-1 rounded-sm mt-0.5">
              {label}
            </span>
          </button>
        );
      })}
    </>
  );
}
