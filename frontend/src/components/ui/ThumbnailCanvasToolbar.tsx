import React from "react";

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

const TOOLBAR_ACTION_BUTTON_CLASS =
  "h-7 px-2.5 rounded border border-border-medium bg-card text-[11px] font-medium text-text-primary flex items-center gap-1.5 transition-colors cursor-pointer hover:enabled:bg-card-hover hover:enabled:border-zinc-500 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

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
    <div className="flex items-center justify-between gap-2 text-xs select-none flex-nowrap">
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          aria-label="Reset framing"
          title="Reset artwork framing (zoom 100%, centered)"
          disabled={!hasBaseImage}
          onClick={onResetFraming}
          className={TOOLBAR_ACTION_BUTTON_CLASS}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="22" y1="12" x2="18" y2="12" />
            <line x1="6" y1="12" x2="2" y2="12" />
            <line x1="12" y1="6" x2="12" y2="2" />
            <line x1="12" y1="22" x2="12" y2="18" />
          </svg>
          <span>Reset framing</span>
        </button>

        <button
          type="button"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          disabled={!canUndo}
          onClick={onUndo}
          className={TOOLBAR_ACTION_BUTTON_CLASS}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="1 4 1 10 7 10" />
            <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
          </svg>
          <span>Undo</span>
        </button>

        <button
          type="button"
          aria-label="Redo"
          title="Redo (Ctrl+Y or Ctrl+Shift+Z)"
          disabled={!canRedo}
          onClick={onRedo}
          className={TOOLBAR_ACTION_BUTTON_CLASS}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          <span>Redo</span>
        </button>
      </div>

      <div
        aria-live="polite"
        data-testid="canvas-toolbar-status"
        className="min-h-[24px] min-w-0 flex-1 text-center truncate font-mono text-[11px] leading-6 text-zinc-300 tabular-nums"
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
              title: "Toggle magnetic grid snap (or hold Alt while dragging)",
              onClick: onToggleSnap,
            },
            {
              label: "Grid",
              pressed: showGrid,
              ariaLabel: "Show or hide 3x3 alignment grid",
              title: "Show or hide 3x3 alignment grid",
              onClick: onToggleGrid,
            },
            {
              label: "Safe zone",
              pressed: showSafeZone,
              ariaLabel: "Toggle YouTube timestamp safe zone overlay",
              title: "Toggle YouTube timestamp safe zone (bottom-right 14% area)",
              onClick: onToggleSafeZone,
            },
          ] as const
        ).map((toggle) => (
          <button
            key={toggle.label}
            type="button"
            aria-label={toggle.ariaLabel}
            aria-pressed={toggle.pressed}
            title={toggle.title}
            onClick={toggle.onClick}
            className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              toggle.pressed
                ? "bg-accent/20 border-accent text-accent"
                : "bg-card border-border-subtle text-zinc-300 hover:bg-card-hover hover:border-border-medium hover:text-text-primary"
            }`}
          >
            {toggle.label}
          </button>
        ))}
      </div>
    </div>
  );
}
