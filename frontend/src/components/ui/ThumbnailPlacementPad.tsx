import React, { useId } from "react";
import {
  ANCHOR_PRESETS,
  AnchorPresetId,
  detectActiveAnchorPreset,
  ElementHalfDimensions,
  getPresetCoordinates,
} from "../../utils/thumbnailSnap";

export interface ThumbnailPlacementPadProps {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly minScale: number;
  readonly maxScale: number;
  readonly elementSize?: ElementHalfDimensions;
  readonly onChangeCoord: (x: number, y: number) => void;
  readonly onChangeScale: (scale: number) => void;
}

interface AnchorGlyphCoords {
  readonly gx: number;
  readonly gy: number;
}

const PRESET_ORDER: readonly AnchorPresetId[] = [
  "top-left",
  "top-center",
  "top-right",
  "center-left",
  "center",
  "center-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
];

const GLYPH_POSITIONS: Record<AnchorPresetId, AnchorGlyphCoords> = {
  "top-left": { gx: 2.25, gy: 2.25 },
  "top-center": { gx: 4.25, gy: 2.25 },
  "top-right": { gx: 6.25, gy: 2.25 },
  "center-left": { gx: 2.25, gy: 4.25 },
  "center": { gx: 4.25, gy: 4.25 },
  "center-right": { gx: 6.25, gy: 4.25 },
  "bottom-left": { gx: 2.25, gy: 6.25 },
  "bottom-center": { gx: 4.25, gy: 6.25 },
  "bottom-right": { gx: 6.25, gy: 6.25 },
};

const CENTER_TOLERANCE = 0.01;

function AlignmentGlyph({ presetId }: { readonly presetId: AnchorPresetId }) {
  const { gx, gy } = GLYPH_POSITIONS[presetId];
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="10"
        height="10"
        rx="1.5"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1"
      />
      <rect
        x={gx}
        y={gy}
        width="3.5"
        height="3.5"
        rx="0.75"
        fill="currentColor"
      />
    </svg>
  );
}

export function ThumbnailPlacementPad({
  label,
  x,
  y,
  scale,
  minScale,
  maxScale,
  elementSize,
  onChangeCoord,
  onChangeScale,
}: ThumbnailPlacementPadProps) {
  const sliderId = useId();
  const activePreset = detectActiveAnchorPreset({ x, y }, elementSize);
  const isCenteredX = Math.abs(x - 0.5) < CENTER_TOLERANCE;
  const isCenteredY = Math.abs(y - 0.5) < CENTER_TOLERANCE;
  const isCenteredBoth = isCenteredX && isCenteredY;

  const handleScaleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const parsed = parseFloat(e.target.value);
    if (!Number.isNaN(parsed)) {
      onChangeScale(parsed);
    }
  };

  const centerButtons = [
    {
      text: "Center X",
      title: "Center horizontally at X = 50%",
      isActive: isCenteredX,
      onClick: () => onChangeCoord(0.5, y),
    },
    {
      text: "Center Y",
      title: "Center vertically at Y = 50%",
      isActive: isCenteredY,
      onClick: () => onChangeCoord(x, 0.5),
    },
    {
      text: "Center Both",
      title: "Center both horizontally and vertically at 50%",
      isActive: isCenteredBoth,
      onClick: () => onChangeCoord(0.5, 0.5),
    },
  ] as const;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-text-muted font-medium">Placement</span>
        <span className="text-text-secondary font-mono text-[10px] tabular-nums">
          X: {Math.round(x * 100)}% - Y: {Math.round(y * 100)}%
        </span>
      </div>

      <div className="flex items-center gap-3">
        <div
          role="group"
          aria-label={`${label} alignment grid`}
          className="grid grid-cols-3 gap-1 p-1 bg-surface border border-border-subtle rounded shrink-0"
        >
          {PRESET_ORDER.map((id) => {
            const isActive = activePreset === id;
            const presetInfo = ANCHOR_PRESETS[id];
            const targetCoords = getPresetCoordinates(id, elementSize);
            return (
              <button
                key={id}
                type="button"
                aria-label={`${label} ${presetInfo.label}`}
                aria-pressed={isActive}
                title={`${label} ${presetInfo.label} (${Math.round(targetCoords.x * 100)}%, ${Math.round(targetCoords.y * 100)}%)`}
                onClick={() => onChangeCoord(targetCoords.x, targetCoords.y)}
                className={`w-6 h-6 rounded border transition-colors flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isActive
                    ? "bg-accent/15 border-accent text-accent"
                    : "bg-surface hover:bg-elevated text-text-muted hover:text-text-primary border-border-subtle"
                }`}
              >
                <AlignmentGlyph presetId={id} />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 flex-1">
          {centerButtons.map((btn) => (
            <button
              key={btn.text}
              type="button"
              aria-label={`${label} ${btn.text}`}
              aria-pressed={btn.isActive}
              title={btn.title}
              onClick={btn.onClick}
              className={`h-7 flex-1 px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                btn.isActive
                  ? "bg-accent/15 border-accent text-accent"
                  : "bg-surface hover:bg-elevated border-border-subtle text-text-muted hover:text-text-primary"
              }`}
            >
              {btn.text}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <label
          htmlFor={sliderId}
          className="text-[11px] text-text-muted font-medium shrink-0"
        >
          Size
        </label>
        <input
          id={sliderId}
          type="range"
          aria-label={`${label} Size`}
          min={minScale}
          max={maxScale}
          step={0.05}
          value={scale}
          onChange={handleScaleChange}
          className="flex-1 accent-accent h-1.5 bg-white/10 rounded appearance-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <span className="text-[11px] font-mono text-text-secondary tabular-nums w-10 text-right shrink-0">
          {Math.round(scale * 100)}%
        </span>
      </div>
    </div>
  );
}

export default ThumbnailPlacementPad;
