import React from "react";

export type HeatmapColorMode = "intensity" | "game";

interface HeatmapColorModeToggleProps {
  readonly value: HeatmapColorMode;
  readonly onChange: (mode: HeatmapColorMode) => void;
}

export const HeatmapColorModeToggle: React.FC<HeatmapColorModeToggleProps> = ({
  value,
  onChange,
}) => {
  return (
    <div
      role="group"
      aria-label="Color mode"
      className="flex items-center bg-base p-0.5 rounded-lg border border-border-subtle"
    >
      <button
        type="button"
        aria-pressed={value === "intensity"}
        onClick={() => onChange("intensity")}
        className={`px-2.5 py-1 text-xs rounded-md border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          value === "intensity"
            ? "bg-accent/15 text-accent border-accent/35 font-semibold"
            : "text-text-muted hover:text-text-primary border-transparent font-medium"
        }`}
      >
        Intensity
      </button>
      <button
        type="button"
        aria-pressed={value === "game"}
        onClick={() => onChange("game")}
        className={`px-2.5 py-1 text-xs rounded-md border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          value === "game"
            ? "bg-accent/15 text-accent border-accent/35 font-semibold"
            : "text-text-muted hover:text-text-primary border-transparent font-medium"
        }`}
      >
        Game
      </button>
    </div>
  );
};
