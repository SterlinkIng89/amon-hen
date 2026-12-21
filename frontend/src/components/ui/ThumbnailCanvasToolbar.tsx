import React from "react";
import { Crosshair, Redo2, Undo2 } from "lucide-react";
import { Tooltip } from "./Tooltip";

export interface ThumbnailCanvasToolbarProps {
  readonly hasBaseImage: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly snapEnabled: boolean;
  readonly showGrid: boolean;
  readonly showSafeZone: boolean;
  readonly statusText?: string | null;
  readonly onResetFraming: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onToggleSnap: () => void;
  readonly onToggleGrid: () => void;
  readonly onToggleSafeZone: () => void;
}

const TOOLBAR_ACTION_BUTTON_CLASS = "btn btn-sm btn-secondary";

export default function ThumbnailCanvasToolbar({
  hasBaseImage,
  canUndo,
  canRedo,
  snapEnabled,
  showGrid,
  showSafeZone,
  statusText,
  onResetFraming,
  onUndo,
  onRedo,
  onToggleSnap,
  onToggleGrid,
  onToggleSafeZone,
}: ThumbnailCanvasToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs select-none">
      <div className="flex items-center gap-1.5 shrink-0">
        <Tooltip label="Reset artwork framing (zoom 100%, centered)">
          <button
            type="button"
            aria-label="Reset framing"
            disabled={!hasBaseImage}
            onClick={onResetFraming}
            className={TOOLBAR_ACTION_BUTTON_CLASS}
          >
            <Crosshair size={16} aria-hidden="true" className="shrink-0" />
            <span>Reset framing</span>
          </button>
        </Tooltip>

        <Tooltip label="Undo (Ctrl+Z)">
          <button
            type="button"
            aria-label="Undo"
            disabled={!canUndo}
            onClick={onUndo}
            className={TOOLBAR_ACTION_BUTTON_CLASS}
          >
            <Undo2 size={16} aria-hidden="true" className="shrink-0" />
            <span>Undo</span>
          </button>
        </Tooltip>

        <Tooltip label="Redo (Ctrl+Y or Ctrl+Shift+Z)">
          <button
            type="button"
            aria-label="Redo"
            disabled={!canRedo}
            onClick={onRedo}
            className={TOOLBAR_ACTION_BUTTON_CLASS}
          >
            <Redo2 size={16} aria-hidden="true" className="shrink-0" />
            <span>Redo</span>
          </button>
        </Tooltip>
      </div>

      <div
        aria-live="polite"
        data-testid="canvas-toolbar-status"
        className="min-h-[24px] min-w-[96px] flex-1 text-center truncate font-mono text-xs leading-6 text-text-secondary tabular-nums"
      >
        {statusText || ""}
      </div>

      <div
        role="group"
        aria-label="Canvas guides"
        className="inline-flex items-center rounded-md border border-border-medium bg-base p-0.5 gap-1 shrink-0"
      >
        {(
          [
            {
              label: "Snap",
              pressed: snapEnabled,
              ariaLabel: "Toggle magnetic grid snap",
              hint: "Toggle magnetic grid snap (or hold Alt while dragging)",
              onClick: onToggleSnap,
            },
            {
              label: "Grid",
              pressed: showGrid,
              ariaLabel: "Show or hide 3x3 alignment grid",
              hint: "Show or hide 3x3 alignment grid",
              onClick: onToggleGrid,
            },
            {
              label: "Safe zone",
              pressed: showSafeZone,
              ariaLabel: "Toggle YouTube timestamp safe zone overlay",
              hint: "Toggle YouTube timestamp safe zone (bottom-right 14% area)",
              onClick: onToggleSafeZone,
            },
          ] as const
        ).map((toggle) => (
          <Tooltip key={toggle.label} label={toggle.hint}>
            <button
              type="button"
              aria-label={toggle.ariaLabel}
              aria-pressed={toggle.pressed}
              onClick={toggle.onClick}
              className={`rounded border px-2 py-0.5 text-xs font-medium transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                toggle.pressed
                  ? "bg-accent/20 border-accent text-accent"
                  : "bg-card border-border-subtle text-text-secondary hover:bg-card-hover hover:border-border-medium hover:text-text-primary"
              }`}
            >
              {toggle.label}
            </button>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
