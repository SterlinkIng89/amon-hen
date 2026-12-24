import React, { useEffect, useRef, useState } from "react";
import type { EditRange } from "../../../utils/videoEdits";
import type { EditViewport } from "./EditTimeline";

export interface EditWaveformTrackProps {
  readonly peaks: readonly number[];
  readonly bucketMs: number;
  readonly viewport: EditViewport;
  readonly drawableWidth?: number;
  readonly drawableHeight?: number;
  readonly quietRanges?: readonly EditRange[];
}

interface CanvasSize {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

const MAX_CANVAS_WIDTH = 4096;
const MAX_CANVAS_HEIGHT = 512;
const DEFAULT_WAVE_COLOR = "rgba(96, 165, 250, 0.55)";
const DEFAULT_BASELINE_COLOR = "rgba(148, 163, 184, 0.28)";
const DEFAULT_QUIET_RGB = "251, 191, 36";

function resolveThemeRgb(canvas: HTMLCanvasElement, varName: string, fallback: string): string {
  const raw = getComputedStyle(canvas).getPropertyValue(varName).trim();
  if (!raw) return fallback;
  const parts = raw.split(/\s+/);
  if (parts.length !== 3) return fallback;
  const valid = parts.every((part) => {
    const n = Number(part);
    return Number.isFinite(n) && n >= 0 && n <= 255;
  });
  return valid ? parts.join(", ") : fallback;
}

function readDevicePixelRatio(): number {
  const ratio = window.devicePixelRatio;
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return 1;
  }
  return Math.min(3, ratio);
}

function clampPeak(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, Math.abs(value)));
}

function drawQuietRanges(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  quietRanges: readonly EditRange[] | undefined,
  startMs: number,
  endMs: number,
  cssWidth: number,
  cssHeight: number,
): void {
  const spanMs = endMs - startMs;
  if (
    !quietRanges ||
    quietRanges.length === 0 ||
    !Number.isFinite(spanMs) ||
    spanMs <= 0
  ) {
    return;
  }

  const quietRgb = resolveThemeRgb(canvas, "--warning", DEFAULT_QUIET_RGB);
  const fillColor = `rgba(${quietRgb}, 0.14)`;
  const edgeColor = `rgba(${quietRgb}, 0.45)`;
  const edgeHeight = Math.min(2, cssHeight);

  for (let i = 0; i < quietRanges.length; i += 1) {
    const range = quietRanges[i];
    if (
      !Number.isFinite(range.startMs) ||
      !Number.isFinite(range.endMs) ||
      range.endMs <= range.startMs
    ) {
      continue;
    }
    const clippedStart = Math.max(startMs, range.startMs);
    const clippedEnd = Math.min(endMs, range.endMs);
    if (clippedEnd <= clippedStart) {
      continue;
    }
    const x = ((clippedStart - startMs) / spanMs) * cssWidth;
    const w = ((clippedEnd - clippedStart) / spanMs) * cssWidth;
    ctx.fillStyle = fillColor;
    ctx.fillRect(x, 0, w, cssHeight);
    ctx.fillStyle = edgeColor;
    ctx.fillRect(x, cssHeight - edgeHeight, w, edgeHeight);
  }
}

function drawWaveform(
  canvas: HTMLCanvasElement,
  peaks: readonly number[],
  bucketMs: number,
  startMs: number,
  endMs: number,
  size: CanvasSize,
  quietRanges: readonly EditRange[] | undefined,
): void {
  const cssWidth = Math.floor(size.width);
  const cssHeight = Math.floor(size.height);
  if (cssWidth <= 0 || cssHeight <= 0) {
    return;
  }

  const backingWidth = Math.min(
    MAX_CANVAS_WIDTH,
    Math.max(1, Math.round(cssWidth * size.dpr)),
  );
  const backingHeight = Math.min(
    MAX_CANVAS_HEIGHT,
    Math.max(1, Math.round(cssHeight * size.dpr)),
  );

  if (canvas.width !== backingWidth) {
    canvas.width = backingWidth;
  }
  if (canvas.height !== backingHeight) {
    canvas.height = backingHeight;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }

  const scaleX = backingWidth / cssWidth;
  const scaleY = backingHeight / cssHeight;
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const midY = cssHeight / 2;
  const spanMs = endMs - startMs;
  drawQuietRanges(ctx, canvas, quietRanges, startMs, endMs, cssWidth, cssHeight);

  ctx.fillStyle = DEFAULT_BASELINE_COLOR;
  ctx.fillRect(0, midY - 0.5, cssWidth, 1);

  if (
    peaks.length === 0 ||
    !Number.isFinite(bucketMs) ||
    bucketMs <= 0 ||
    !Number.isFinite(spanMs) ||
    spanMs <= 0
  ) {
    return;
  }

  const maxPeakHeight = Math.max(2, cssHeight - 6);
  const msPerPixel = spanMs / cssWidth;
  const peakCount = peaks.length;
  const totalPeaksMs = peakCount * bucketMs;

  const computedAccent = getComputedStyle(canvas)
    .getPropertyValue("--color-accent")
    .trim();
  ctx.fillStyle = computedAccent || DEFAULT_WAVE_COLOR;

  for (let x = 0; x < cssWidth; x += 1) {
    const colStartMs = startMs + x * msPerPixel;
    const colEndMs = colStartMs + msPerPixel;
    if (colEndMs <= 0 || colStartMs >= totalPeaksMs) {
      continue;
    }

    const firstIdx = Math.max(0, Math.floor(colStartMs / bucketMs));
    const lastIdx = Math.min(
      peakCount - 1,
      Math.max(firstIdx, Math.ceil(colEndMs / bucketMs) - 1),
    );

    let maxPeak = 0;
    for (let i = firstIdx; i <= lastIdx; i += 1) {
      const value = clampPeak(peaks[i]);
      if (value > maxPeak) {
        maxPeak = value;
      }
    }

    if (maxPeak <= 0) {
      continue;
    }

    const barHeight = Math.max(1, Math.sqrt(maxPeak) * maxPeakHeight);
    ctx.fillRect(x, midY - barHeight / 2, 1, barHeight);
  }
}

export function EditWaveformTrack({
  peaks,
  bucketMs,
  viewport,
  drawableWidth,
  drawableHeight,
  quietRanges,
}: EditWaveformTrackProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<CanvasSize>({
    width: 0,
    height: 0,
    dpr: 1,
  });

  const startMs = viewport.startMs;
  const endMs = viewport.endMs;
  const propWidth =
    drawableWidth !== undefined &&
    Number.isFinite(drawableWidth) &&
    drawableWidth > 0
      ? Math.floor(drawableWidth)
      : 0;
  const propHeight =
    drawableHeight !== undefined &&
    Number.isFinite(drawableHeight) &&
    drawableHeight > 0
      ? Math.floor(drawableHeight)
      : 0;
  const hasControlledBounds = propWidth > 0 && propHeight > 0;
  const effectiveWidth = propWidth > 0 ? propWidth : size.width;
  const effectiveHeight = propHeight > 0 ? propHeight : size.height;

  useEffect(() => {
    if (hasControlledBounds) return;
    const el = containerRef.current;
    if (!el) return;

    const updateSize = (width: number, height: number) => {
      const nextWidth = Math.max(0, Math.floor(width));
      const nextHeight = Math.max(0, Math.floor(height));
      const nextDpr = readDevicePixelRatio();
      setSize((prev) =>
        prev.width === nextWidth &&
        prev.height === nextHeight &&
        prev.dpr === nextDpr
          ? prev
          : { width: nextWidth, height: nextHeight, dpr: nextDpr },
      );
    };

    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      updateSize(rect.width, rect.height);
    }

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateSize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [hasControlledBounds]);

  useEffect(() => {
    const syncDpr = () => {
      const nextDpr = readDevicePixelRatio();
      setSize((prev) => (prev.dpr === nextDpr ? prev : { ...prev, dpr: nextDpr }));
    };

    syncDpr();
    window.addEventListener("resize", syncDpr);

    let mediaQuery: MediaQueryList | null = null;
    if (typeof window.matchMedia === "function") {
      mediaQuery = window.matchMedia(`(resolution: ${size.dpr}dppx)`);
      if (typeof mediaQuery.addEventListener === "function") {
        mediaQuery.addEventListener("change", syncDpr);
      }
    }

    return () => {
      window.removeEventListener("resize", syncDpr);
      if (mediaQuery && typeof mediaQuery.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", syncDpr);
      }
    };
  }, [size.dpr]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || effectiveWidth <= 0 || effectiveHeight <= 0) {
      return;
    }
    drawWaveform(
      canvas,
      peaks,
      bucketMs,
      startMs,
      endMs,
      {
        width: effectiveWidth,
        height: effectiveHeight,
        dpr: size.dpr,
      },
      quietRanges,
    );
  }, [
    peaks,
    bucketMs,
    startMs,
    endMs,
    effectiveWidth,
    effectiveHeight,
    size.dpr,
    quietRanges,
  ]);

  return (
    <div
      ref={containerRef}
      data-testid="edit-waveform-track"
      className="absolute inset-0 pointer-events-none overflow-hidden rounded-md z-10"
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        data-testid="edit-waveform-canvas"
        aria-hidden="true"
        className="block w-full h-full pointer-events-none"
      />
    </div>
  );
}
