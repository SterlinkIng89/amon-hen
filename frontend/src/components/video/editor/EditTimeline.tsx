import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { EditPlan, EditRange } from "../../../utils/videoEdits";
import { formatTimeWithSubseconds } from "../../../utils/videoUtils";
import { Tooltip } from "../../ui/Tooltip";
import { iconSizes } from "../../ui/iconSizes";

export type EditViewport = { startMs: number; endMs: number };

export interface DrawableTrackBounds {
  readonly width: number;
  readonly height: number;
}

interface EditTimelineProps {
  readonly plan: EditPlan;
  readonly currentMs: number;
  readonly viewport: EditViewport;
  readonly selection: EditRange | null;
  readonly guideRanges?: readonly EditRange[];
  readonly onViewport: (v: EditViewport) => void;
  readonly onSeek: (ms: number) => void;
  readonly onSelect: (r: EditRange | null) => void;
  readonly onBoundsChange?: (bounds: DrawableTrackBounds) => void;
  readonly children?: React.ReactNode;
}

interface TimelineSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly excluded: boolean;
}

export const MIN_VIEWPORT_MS = 1_000;
const MIN_SELECTION_MS = 1;
const KEYBOARD_STEP_MS = 100;
const KEYBOARD_LARGE_STEP_MS = 1_000;

const TICK_STEPS_MS = [
  100, 250, 500, 1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000,
  300_000, 600_000, 900_000, 1_800_000,
] as const;

const EXCLUDED_HATCH_STYLE: React.CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(-45deg, rgba(255,255,255,0.09) 0, rgba(255,255,255,0.09) 6px, transparent 6px, transparent 12px)",
};

function formatSourceMs(ms: number): string {
  return formatTimeWithSubseconds(Math.max(0, ms) / 1000);
}

export function clampViewport(
  startMs: number,
  spanMs: number,
  durationMs: number,
): EditViewport {
  const safeDuration = Math.max(1, Math.round(durationMs));
  const minSpan = Math.min(safeDuration, MIN_VIEWPORT_MS);
  const span = Math.max(minSpan, Math.min(safeDuration, Math.round(spanMs)));
  const maxStart = Math.max(0, safeDuration - span);
  const start = Math.max(0, Math.min(maxStart, Math.round(startMs)));
  return { startMs: start, endMs: start + span };
}

function normalizeViewport(
  viewport: EditViewport,
  durationMs: number,
): EditViewport {
  const rawSpan = viewport.endMs - viewport.startMs;
  if (!Number.isFinite(rawSpan) || rawSpan <= 0) {
    return { startMs: 0, endMs: Math.max(1, Math.round(durationMs)) };
  }
  return clampViewport(viewport.startMs, rawSpan, durationMs);
}

function clampSelectionEdge(
  handle: "start" | "end",
  rawMs: number,
  selection: EditRange,
  durationMs: number,
): EditRange {
  const safeDuration = Math.max(1, Math.round(durationMs));
  const value = Math.round(rawMs);
  if (handle === "start") {
    const nextStart = Math.max(
      0,
      Math.min(selection.endMs - MIN_SELECTION_MS, value),
    );
    return { startMs: nextStart, endMs: selection.endMs };
  }
  const nextEnd = Math.min(
    safeDuration,
    Math.max(selection.startMs + MIN_SELECTION_MS, value),
  );
  return { startMs: selection.startMs, endMs: nextEnd };
}

export function readDrawableTrackRect(track: HTMLElement): {
  left: number;
  width: number;
  height: number;
} {
  const rect = track.getBoundingClientRect();
  const width = track.clientWidth > 0 ? track.clientWidth : rect.width;
  const height = track.clientHeight > 0 ? track.clientHeight : rect.height;
  return {
    left: rect.left + track.clientLeft,
    width,
    height,
  };
}

export function pointerToSourceMs(
  clientX: number,
  track: HTMLElement,
  viewport: EditViewport,
): number {
  const drawable = readDrawableTrackRect(track);
  if (!Number.isFinite(drawable.width) || drawable.width <= 0) {
    return viewport.startMs;
  }
  const fraction = Math.max(
    0,
    Math.min(1, (clientX - drawable.left) / drawable.width),
  );
  return Math.round(
    viewport.startMs + fraction * (viewport.endMs - viewport.startMs),
  );
}

export function msToViewportPercent(
  ms: number,
  viewport: EditViewport,
): number {
  const span = Math.max(1, viewport.endMs - viewport.startMs);
  return ((ms - viewport.startMs) / span) * 100;
}

function computeTickMarks(
  viewport: EditViewport,
  drawableWidth: number,
): number[] {
  const span = Math.max(1, viewport.endMs - viewport.startMs);
  const targetTicks =
    drawableWidth > 0
      ? Math.max(4, Math.min(12, Math.floor(drawableWidth / 140)))
      : 7;
  const roughStep = span / targetTicks;
  const step =
    TICK_STEPS_MS.find((candidate) => candidate >= roughStep) ??
    Math.ceil(roughStep / 600_000) * 600_000;

  const first = Math.ceil(viewport.startMs / step) * step;
  const ticks: number[] = [];
  for (let t = first; t <= viewport.endMs; t += step) {
    ticks.push(t);
  }
  return ticks;
}

function buildSegments(
  plan: EditPlan,
  guideRanges: readonly EditRange[] = [],
): TimelineSegment[] {
  const durationMs = Math.round(plan.durationMs);
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return [];
  }

  const boundarySet = new Set<number>([0, durationMs]);
  const addBoundary = (ms: number) => {
    if (Number.isFinite(ms) && ms > 0 && ms < durationMs) {
      boundarySet.add(Math.round(ms));
    }
  };
  for (const s of plan.splits) {
    addBoundary(s);
  }
  for (const g of guideRanges) {
    addBoundary(g.startMs);
    addBoundary(g.endMs);
  }
  const sortedRemoved = [...plan.removed]
    .filter(
      (r) =>
        Number.isFinite(r.startMs) &&
        Number.isFinite(r.endMs) &&
        r.endMs > r.startMs,
    )
    .map((r) => ({
      startMs: Math.max(0, Math.round(r.startMs)),
      endMs: Math.min(durationMs, Math.round(r.endMs)),
    }))
    .filter((r) => r.endMs > r.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  for (const r of sortedRemoved) {
    if (r.startMs > 0 && r.startMs < durationMs) boundarySet.add(r.startMs);
    if (r.endMs > 0 && r.endMs < durationMs) boundarySet.add(r.endMs);
  }

  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const segments: TimelineSegment[] = [];
  let removedIdx = 0;

  for (let i = 0; i < boundaries.length - 1; i++) {
    const startMs = boundaries[i];
    const endMs = boundaries[i + 1];
    if (endMs <= startMs) continue;

    while (
      removedIdx < sortedRemoved.length &&
      sortedRemoved[removedIdx].endMs <= startMs
    ) {
      removedIdx++;
    }

    const candidate = sortedRemoved[removedIdx];
    const excluded =
      candidate !== undefined &&
      candidate.startMs < endMs &&
      candidate.endMs > startMs;

    segments.push({ startMs, endMs, excluded });
  }

  return segments;
}

export function EditTimeline({
  plan,
  currentMs,
  viewport,
  selection,
  guideRanges = [],
  onViewport,
  onSeek,
  onSelect,
  onBoundsChange,
  children,
}: EditTimelineProps): JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null);
  const onBoundsChangeRef = useRef(onBoundsChange);
  onBoundsChangeRef.current = onBoundsChange;

  const [trackWidth, setTrackWidth] = useState(0);
  const lastBoundsRef = useRef<DrawableTrackBounds>({ width: 0, height: 0 });
  const [trackDrag, setTrackDrag] = useState<
    { kind: "handle"; side: "start" | "end" } | { kind: "scrub" } | null
  >(null);
  const suppressNextClickRef = useRef(false);

  const durationMs =
    Number.isFinite(plan.durationMs) && plan.durationMs > 0
      ? Math.round(plan.durationMs)
      : 0;
  const hasTrack = durationMs > 0;

  useEffect(() => {
    if (!hasTrack) return;
    const el = trackRef.current;
    if (!el) return;

    const measure = (fallbackWidth?: number, fallbackHeight?: number) => {
      const drawable = readDrawableTrackRect(el);
      const rawWidth = el.clientWidth > 0 ? el.clientWidth : fallbackWidth || drawable.width;
      const rawHeight = el.clientHeight > 0 ? el.clientHeight : fallbackHeight || drawable.height;
      const nextWidth = Math.max(0, Math.floor(rawWidth));
      const nextHeight = Math.max(0, Math.floor(rawHeight));
      const prev = lastBoundsRef.current;
      if (prev.width === nextWidth && prev.height === nextHeight) {
        return;
      }
      const next = { width: nextWidth, height: nextHeight };
      lastBoundsRef.current = next;
      if (prev.width !== nextWidth) {
        setTrackWidth(nextWidth);
      }
      onBoundsChangeRef.current?.(next);
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      measure(entry?.contentRect.width, entry?.contentRect.height);
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [hasTrack]);

  const activeViewport = useMemo(
    () => normalizeViewport(viewport, durationMs || 1),
    [viewport, durationMs],
  );

  const segments = useMemo(
    () => buildSegments(plan, guideRanges),
    [plan, guideRanges],
  );
  const ticks = useMemo(
    () => (durationMs > 0 ? computeTickMarks(activeViewport, trackWidth) : []),
    [activeViewport, durationMs, trackWidth],
  );

  const latestRef = useRef({
    selection,
    viewport: activeViewport,
    durationMs,
    onSelect,
    onSeek,
  });
  latestRef.current = {
    selection,
    viewport: activeViewport,
    durationMs,
    onSelect,
    onSeek,
  };

  useEffect(() => {
    if (!trackDrag) return;

    const handlePointerMove = (event: PointerEvent) => {
      const track = trackRef.current;
      const {
        selection: curSel,
        viewport: curView,
        durationMs: dur,
        onSelect: emitSelect,
        onSeek: emitSeek,
      } = latestRef.current;
      if (!track) return;

      const rawMs = pointerToSourceMs(event.clientX, track, curView);
      if (trackDrag.kind === "handle") {
        if (!curSel || dur <= 0) return;
        emitSelect(clampSelectionEdge(trackDrag.side, rawMs, curSel, dur));
        return;
      }

      suppressNextClickRef.current = true;
      emitSeek(rawMs);
    };

    const handlePointerUp = () => {
      if (trackDrag.kind === "scrub") {
        setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 0);
      }
      setTrackDrag(null);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [trackDrag]);

  if (durationMs <= 0) {
    return (
      <div className="w-full bg-surface border-t border-border-subtle px-4 py-3 text-xs text-text-secondary">
        No timeline duration available.
      </div>
    );
  }

  const viewSpanMs = activeViewport.endMs - activeViewport.startMs;
  const minSpanMs = Math.min(durationMs, MIN_VIEWPORT_MS);
  const canZoomOut = viewSpanMs < durationMs;
  const canZoomIn = viewSpanMs > minSpanMs;
  const canPanLeft = activeViewport.startMs > 0;
  const canPanRight = activeViewport.endMs < durationMs;

  const zoomAround = (factor: number, anchorMs: number) => {
    const nextSpan = Math.round(viewSpanMs * factor);
    const ratio =
      anchorMs >= activeViewport.startMs && anchorMs <= activeViewport.endMs
        ? (anchorMs - activeViewport.startMs) / viewSpanMs
        : 0.5;
    const nextStart = anchorMs - ratio * nextSpan;
    onViewport(clampViewport(nextStart, nextSpan, durationMs));
  };

  const panBy = (direction: -1 | 1) => {
    const shift = Math.max(1, Math.round(viewSpanMs * 0.25)) * direction;
    onViewport(
      clampViewport(activeViewport.startMs + shift, viewSpanMs, durationMs),
    );
  };

  const handleFit = () => {
    onViewport({ startMs: 0, endMs: durationMs });
  };

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (
      event.target instanceof Element &&
      event.target.closest("[data-handle]")
    ) {
      return;
    }
    const track = trackRef.current;
    if (!track) return;
    onSeek(pointerToSourceMs(event.clientX, track, activeViewport));
    setTrackDrag({ kind: "scrub" });
  };

  const handleTrackClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest("[data-handle]")
    ) {
      return;
    }
    const track = trackRef.current;
    if (!track) return;
    onSeek(pointerToSourceMs(event.clientX, track, activeViewport));
  };

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const panDelta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.shiftKey
          ? event.deltaY
          : null;

    if (panDelta !== null) {
      event.preventDefault();
      const shift = Math.round((panDelta / 500) * viewSpanMs);
      onViewport(
        clampViewport(activeViewport.startMs + shift, viewSpanMs, durationMs),
      );
      return;
    }

    if (durationMs <= minSpanMs) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 0.75 : 1.35;
    zoomAround(factor, currentMs);
  };

  const handleHandleKeyDown = (
    handle: "start" | "end",
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    if (!selection) return;
    const step = event.shiftKey ? KEYBOARD_LARGE_STEP_MS : KEYBOARD_STEP_MS;
    const currentValue = handle === "start" ? selection.startMs : selection.endMs;

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onSelect(clampSelectionEdge(handle, currentValue - step, selection, durationMs));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onSelect(clampSelectionEdge(handle, currentValue + step, selection, durationMs));
    } else if (event.key === "Home") {
      event.preventDefault();
      onSelect(clampSelectionEdge(handle, 0, selection, durationMs));
    } else if (event.key === "End") {
      event.preventDefault();
      onSelect(clampSelectionEdge(handle, durationMs, selection, durationMs));
    }
  };

  const handleNumericChange = (
    handle: "start" | "end",
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    if (!selection) return;
    const parsed = Number(event.target.value);
    if (!Number.isFinite(parsed)) return;
    onSelect(clampSelectionEdge(handle, parsed, selection, durationMs));
  };

  const playheadPercent = msToViewportPercent(currentMs, activeViewport);
  const playheadVisible = playheadPercent >= 0 && playheadPercent <= 100;

  const visibleSegments = segments.filter(
    (seg) => seg.endMs > activeViewport.startMs && seg.startMs < activeViewport.endMs,
  );

  const selectionLeftPct = selection
    ? Math.max(0, Math.min(100, msToViewportPercent(selection.startMs, activeViewport)))
    : 0;
  const selectionRightPct = selection
    ? Math.max(0, Math.min(100, msToViewportPercent(selection.endMs, activeViewport)))
    : 0;
  const selectionWidthPct = Math.max(0, selectionRightPct - selectionLeftPct);

  const startHandlePct = selection
    ? msToViewportPercent(selection.startMs, activeViewport)
    : -10;
  const endHandlePct = selection
    ? msToViewportPercent(selection.endMs, activeViewport)
    : -10;

  const selectionHandles = selection
    ? ([
        {
          side: "start",
          label: "Selection start",
          pct: startHandlePct,
          min: 0,
          max: Math.max(0, selection.endMs - MIN_SELECTION_MS),
          value: selection.startMs,
          roundedClass: "rounded-l-md",
        },
        {
          side: "end",
          label: "Selection end",
          pct: endHandlePct,
          min: Math.min(durationMs, selection.startMs + MIN_SELECTION_MS),
          max: durationMs,
          value: selection.endMs,
          roundedClass: "rounded-r-md",
        },
      ] as const)
    : [];

  return (
    <div className="w-full min-w-0 bg-surface border-t border-border-subtle px-4 py-3 flex flex-col gap-2.5 text-text-primary select-none">
      <div className="flex items-center justify-between gap-2 flex-wrap text-xs tabular-nums">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <div className="flex items-center gap-1 bg-elevated border border-border-subtle rounded-md p-0.5">
            <Tooltip label="Pan left">
              <button
                type="button"
                onClick={() => panBy(-1)}
                disabled={!canPanLeft}
                aria-label="Pan left"
                className="btn btn-sm btn-ghost w-7 px-0 border-transparent bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronLeft size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip label="Pan right">
              <button
                type="button"
                onClick={() => panBy(1)}
                disabled={!canPanRight}
                aria-label="Pan right"
                className="btn btn-sm btn-ghost w-7 px-0 border-transparent bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>

          <div className="flex items-center gap-1 bg-elevated border border-border-subtle rounded-md p-0.5">
            <Tooltip label="Zoom out">
              <button
                type="button"
                onClick={() => zoomAround(1.5, currentMs)}
                disabled={!canZoomOut}
                aria-label="Zoom out"
                className="btn btn-sm btn-ghost w-7 px-0 border-transparent bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ZoomOut size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip label="Fit full source timeline">
              <button
                type="button"
                onClick={handleFit}
                aria-label="Fit timeline"
                className="btn btn-sm btn-ghost px-2 border-transparent bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Maximize2 size={iconSizes.metadata} aria-hidden="true" />
                <span>Fit</span>
              </button>
            </Tooltip>
            <Tooltip label="Zoom in around playhead">
              <button
                type="button"
                onClick={() => zoomAround(0.6, currentMs)}
                disabled={!canZoomIn}
                aria-label="Zoom in"
                className="btn btn-sm btn-ghost w-7 px-0 border-transparent bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ZoomIn size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>

          <span className="text-text-secondary px-1 whitespace-nowrap">
            {formatSourceMs(activeViewport.startMs)} - {formatSourceMs(activeViewport.endMs)}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {selection ? (
            <>
              <label className="flex items-center gap-1.5 bg-elevated border border-border-subtle rounded-sm px-2 py-0.5">
                <span className="text-text-secondary">Start (ms)</span>
                <input
                  type="number"
                  aria-label="Selection start (ms)"
                  value={selection.startMs}
                  min={0}
                  max={Math.max(0, selection.endMs - MIN_SELECTION_MS)}
                  step={100}
                  onChange={(e) => handleNumericChange("start", e)}
                  className="w-24 bg-transparent text-text-primary font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                />
              </label>
              <label className="flex items-center gap-1.5 bg-elevated border border-border-subtle rounded-sm px-2 py-0.5">
                <span className="text-text-secondary">End (ms)</span>
                <input
                  type="number"
                  aria-label="Selection end (ms)"
                  value={selection.endMs}
                  min={Math.min(durationMs, selection.startMs + MIN_SELECTION_MS)}
                  max={durationMs}
                  step={100}
                  onChange={(e) => handleNumericChange("end", e)}
                  className="w-24 bg-transparent text-text-primary font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                />
              </label>
              <button
                type="button"
                onClick={() => onSelect(null)}
                aria-label="Clear selection"
                className="btn btn-sm btn-ghost px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X size={iconSizes.metadata} aria-hidden="true" />
                <span>Clear</span>
              </button>
            </>
          ) : (
            <span className="text-text-secondary">
              Playhead: <span className="text-text-primary font-medium">{formatSourceMs(currentMs)}</span>
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1 px-2">
        <div
          aria-label="Source time ruler"
          className="relative h-5 border-x border-transparent border-b border-b-border-subtle text-[11px] text-text-secondary tabular-nums overflow-hidden"
        >
          {ticks.map((tickMs) => {
            const pct = msToViewportPercent(tickMs, activeViewport);
            return (
              <div
                key={tickMs}
                className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                style={{ left: `${pct}%` }}
              >
                <span className="-translate-x-1/2 whitespace-nowrap px-0.5">
                  {formatSourceMs(tickMs)}
                </span>
                <span className="w-px h-1.5 bg-border-medium" />
              </div>
            );
          })}
        </div>

        <div
          ref={trackRef}
          data-testid="edit-timeline-track"
          onPointerDown={handleTrackPointerDown}
          onClick={handleTrackClick}
          onWheel={handleWheel}
          className="relative h-14 bg-base rounded-md border border-border-medium cursor-pointer overflow-visible touch-none"
        >
          {visibleSegments.map((seg) => {
            const leftPct = Math.max(0, msToViewportPercent(seg.startMs, activeViewport));
            const rightPct = Math.min(100, msToViewportPercent(seg.endMs, activeViewport));
            const widthPct = Math.max(0, rightPct - leftPct);
            if (widthPct <= 0) return null;

            const isSelected =
              selection !== null &&
              selection.startMs === seg.startMs &&
              selection.endMs === seg.endMs;
            const rangeLabel = `${formatSourceMs(seg.startMs)} - ${formatSourceMs(seg.endMs)}`;

            return (
              <button
                key={`${seg.startMs}-${seg.endMs}`}
                type="button"
                data-testid="timeline-segment"
                data-segment-state={seg.excluded ? "excluded" : "kept"}
                data-segment-start={seg.startMs}
                data-segment-end={seg.endMs}
                aria-pressed={isSelected}
                aria-label={`${seg.excluded ? "Excluded" : "Kept"} segment ${rangeLabel}`}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onSelect({ startMs: seg.startMs, endMs: seg.endMs });
                }}
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  ...(seg.excluded ? EXCLUDED_HATCH_STYLE : undefined),
                }}
                className={`absolute top-0 bottom-0 border-r border-border-medium flex items-center justify-center px-1 text-[11px] font-medium overflow-hidden transition-colors duration-100 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:z-20 ${
                  seg.excluded
                    ? "bg-elevated/90 text-text-secondary hover:bg-card"
                    : "bg-card/40 text-text-primary hover:bg-card/70"
                } ${isSelected ? "ring-1 ring-inset ring-accent" : ""}`}
              >
                {seg.excluded && (
                  <span className="truncate bg-base/80 px-1 rounded-sm">
                    Excluded
                  </span>
                )}
              </button>
            );
          })}

          {children}

          {selection && selectionWidthPct > 0 && (
            <div
              data-testid="edit-selection"
              className="absolute top-0 bottom-0 bg-accent/15 border-y-2 border-accent pointer-events-none z-20"
              style={{
                left: `${selectionLeftPct}%`,
                width: `${selectionWidthPct}%`,
              }}
            />
          )}

          {selectionHandles
            .filter((handle) => handle.pct >= -2 && handle.pct <= 102)
            .map((handle) => (
              <button
                key={handle.side}
                type="button"
                role="slider"
                data-handle={handle.side}
                aria-label={handle.label}
                aria-valuemin={handle.min}
                aria-valuemax={handle.max}
                aria-valuenow={handle.value}
                aria-valuetext={formatSourceMs(handle.value)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setTrackDrag({ kind: "handle", side: handle.side });
                }}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => handleHandleKeyDown(handle.side, e)}
                style={{ left: `${Math.max(0, Math.min(100, handle.pct))}%` }}
                className={`absolute -top-1 -bottom-1 w-5 -translate-x-1/2 bg-accent hover:bg-accent-hover text-accent-foreground border border-accent-foreground/25 cursor-ew-resize flex items-center justify-center z-40 touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${handle.roundedClass}`}
              >
                <GripVertical size={iconSizes.metadata} aria-hidden="true" />
              </button>
            ))}

          {playheadVisible && (
            <div
              data-testid="edit-playhead"
              className="absolute top-0 bottom-0 w-0.5 bg-foreground pointer-events-none z-30"
              style={{ left: `${playheadPercent}%` }}
            >
              <div className="w-2 h-2 bg-foreground border border-base rounded-sm -translate-x-[3px] -translate-y-1" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
