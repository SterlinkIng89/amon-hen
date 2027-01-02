import React, { useId } from "react";
import { ImageFraming } from "../../types";
import { DEFAULT_FRAMING, clampFraming } from "../../utils/thumbnailGenerator";

export interface ThumbnailFramingControlsProps {
  readonly framing?: ImageFraming;
  readonly onChange: (framing: ImageFraming) => void;
  readonly disabled?: boolean;
}

export default function ThumbnailFramingControls({
  framing = DEFAULT_FRAMING,
  onChange,
  disabled = false,
}: ThumbnailFramingControlsProps) {
  const sliderId = useId();
  const current = clampFraming(framing);

  const handleZoomChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newZoom = parseFloat(e.target.value);
    if (!Number.isFinite(newZoom)) return;
    onChange(
      clampFraming({
        ...current,
        zoom: newZoom,
      })
    );
  };

  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="flex items-center justify-between gap-2 text-xs">
        <label
          htmlFor={sliderId}
          className="text-text-secondary font-medium truncate"
        >
          Zoom
        </label>
        <span className="text-xs font-medium text-text-primary tabular-nums shrink-0">
          {current.zoom.toFixed(1)}x
        </span>
      </div>

      <input
        id={sliderId}
        type="range"
        min="1"
        max="3"
        step="0.05"
        value={current.zoom}
        disabled={disabled}
        onChange={handleZoomChange}
        className="w-full accent-accent h-1.5 bg-zinc-700 rounded-lg appearance-none cursor-pointer transition-opacity duration-150 motion-reduce:transition-none disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    </div>
  );
}
