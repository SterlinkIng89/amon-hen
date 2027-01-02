import React, { useId } from "react";
import {
  ANCHOR_PRESETS,
  AnchorPresetId,
  detectActiveAnchorPreset,
  ElementHalfDimensions,
  getPresetCoordinates,
} from "../../utils/thumbnailSnap";
import { Tooltip } from "./Tooltip";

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

export function AlignmentGlyph({ presetId }: { readonly presetId: AnchorPresetId }) {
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

  const handleScaleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const parsed = parseFloat(e.target.value);
    if (!Number.isNaN(parsed)) {
      onChangeScale(parsed);
    }
  };

  return (
    <div className="flex flex-col gap-2.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-text-secondary font-medium">Placement</span>
        <span className="text-text-primary font-mono text-xs tabular-nums">
          X: {Math.round(x * 100)}% - Y: {Math.round(y * 100)}%
        </span>
      </div>

      <div className="flex items-center gap-4">
        <div
          role="group"
          aria-label={`${label} alignment grid`}
          className="grid grid-cols-3 gap-1 p-1 bg-base border border-border-medium rounded shrink-0"
        >
          {PRESET_ORDER.map((id) => {
            const isActive = activePreset === id;
            const presetInfo = ANCHOR_PRESETS[id];
            const targetCoords = getPresetCoordinates(id, elementSize);
            return (
              <Tooltip
                key={id}
                label={`${label} ${presetInfo.label} (${Math.round(targetCoords.x * 100)}%, ${Math.round(targetCoords.y * 100)}%)`}
              >
                <button
                  type="button"
                  aria-label={`${label} ${presetInfo.label}`}
                  aria-pressed={isActive}
                  onClick={() => onChangeCoord(targetCoords.x, targetCoords.y)}
                  className={`w-7 h-7 rounded border transition-colors duration-150 motion-reduce:transition-none flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isActive
                      ? "bg-accent/20 border-accent text-accent"
                      : "bg-card border-border-subtle text-text-secondary hover:bg-card-hover hover:border-border-medium hover:text-text-primary"
                  }`}
                >
                  <AlignmentGlyph presetId={id} />
                </button>
              </Tooltip>
            );
          })}
        </div>

        <div className="flex-1 flex flex-col gap-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={sliderId}
              className="text-xs text-text-secondary font-medium truncate"
            >
              Size
            </label>
            <span className="text-xs font-mono text-text-primary tabular-nums text-right shrink-0">
              {Math.round(scale * 100)}%
            </span>
          </div>
          <input
            id={sliderId}
            type="range"
            aria-label={`${label} Size`}
            min={minScale}
            max={maxScale}
            step={0.05}
            value={scale}
            onChange={handleScaleChange}
            className="w-full accent-accent h-1.5 bg-zinc-700 rounded appearance-none cursor-pointer transition-opacity duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </div>
    </div>
  );
}

export default ThumbnailPlacementPad;
