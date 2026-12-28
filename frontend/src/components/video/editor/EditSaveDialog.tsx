import React, { useEffect, useRef, useState } from "react";
import { extractFilename } from "../../../utils/editJobUtils";
import { keptRanges, type EditPlan } from "../../../utils/videoEdits";
import { formatDuration } from "../../../utils/videoUtils";

export type EditSaveMode = "precise" | "fast";

export interface EditSaveDialogProps {
  readonly plan: EditPlan;
  readonly pendingCount: number;
  readonly path: string;
  readonly hasOriginal: boolean;
  readonly onConfirm: (mode: EditSaveMode) => void;
  readonly onBackground?: (mode: EditSaveMode) => void;
  readonly onCancel: () => void;
}

function formatMsAsDuration(ms: number): string {
  return formatDuration(Math.max(0, Math.round(ms)) / 1000);
}

export function EditSaveDialog({
  plan,
  pendingCount,
  path,
  hasOriginal,
  onConfirm,
  onBackground,
  onCancel,
}: EditSaveDialogProps): JSX.Element {
  const [mode, setMode] = useState<EditSaveMode>("precise");
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    cancelBtnRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.repeat) {
        e.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onCancel]);

  const filename = extractFilename(path);
  const kept = keptRanges(plan);
  const finalMs = kept.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
  const removedMs = Math.max(0, plan.durationMs - finalMs);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Save edited video"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-hidden rounded-md bg-elevated border border-border-medium shadow-sm flex flex-col text-text-primary">
        <div className="shrink-0 px-4 py-3 border-b border-border-subtle flex flex-col gap-0.5 min-w-0">
          <h2 className="text-sm font-semibold text-text-primary">
            Save edited video
          </h2>
          <p className="text-xs font-medium text-text-secondary truncate" title={path}>
            {filename}
          </p>
          <p
            data-testid="save-dialog-path"
            className="text-[11px] text-text-secondary break-all max-h-10 overflow-y-auto custom-scrollbar"
            title={path}
          >
            {path}
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar p-4 flex flex-col gap-3 text-xs">
          <div className="shrink-0 grid grid-cols-3 gap-2 tabular-nums">
            <div className="rounded-md border border-border-subtle bg-base px-3 py-2 flex flex-col gap-0.5 min-w-0">
              <span className="text-text-secondary">Original</span>
              <span
                data-testid="save-dialog-original"
                className="text-sm font-semibold text-text-primary"
              >
                {formatMsAsDuration(plan.durationMs)}
              </span>
            </div>
            <div className="rounded-md border border-border-subtle bg-base px-3 py-2 flex flex-col gap-0.5 min-w-0">
              <span className="text-text-secondary">Removed</span>
              <span
                data-testid="save-dialog-removed"
                className="text-sm font-semibold text-destructive"
              >
                {formatMsAsDuration(removedMs)}
              </span>
            </div>
            <div className="rounded-md border border-border-subtle bg-base px-3 py-2 flex flex-col gap-0.5 min-w-0">
              <span className="text-text-secondary">Final</span>
              <span
                data-testid="save-dialog-final"
                className="text-sm font-semibold text-accent"
              >
                {formatMsAsDuration(finalMs)}
              </span>
            </div>
          </div>

          <div className="min-h-0 flex-1 flex flex-col gap-1.5">
            <span className="shrink-0 font-medium text-text-primary">
              Removed intervals ({plan.removed.length})
            </span>
            <ul
              data-testid="save-dialog-removed-list"
              className="min-h-[3.5rem] max-h-40 flex-1 overflow-y-auto custom-scrollbar rounded-md border border-border-subtle bg-base divide-y divide-border-subtle tabular-nums"
            >
              {plan.removed.map((cut, index) => (
                <li
                  key={`${cut.startMs}-${cut.endMs}`}
                  className="px-3 py-1.5 flex items-center justify-between gap-2 min-w-0"
                >
                  <span className="text-text-primary min-w-0 truncate">
                    Cut {index + 1} - {formatMsAsDuration(cut.startMs)} to{" "}
                    {formatMsAsDuration(cut.endMs)}
                  </span>
                  <span className="text-text-secondary shrink-0">
                    {formatMsAsDuration(cut.endMs - cut.startMs)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="shrink-0 flex flex-col gap-3">
          {pendingCount > 0 && (
            <div className="rounded-md border border-border-subtle bg-base px-3 py-2 text-text-secondary leading-relaxed">
              <span className="font-medium text-text-primary">
                {pendingCount} pending{" "}
                {pendingCount === 1 ? "suggestion" : "suggestions"} kept
              </span>{" "}
              - Unreviewed pause recommendations will remain in the final video
              and will not be removed.
            </div>
          )}

          <fieldset className="flex flex-col gap-2">
            <legend className="font-medium text-text-primary mb-1">
              Render mode
            </legend>
            <label className="flex items-start gap-2.5 rounded-md border border-border-subtle bg-base px-3 py-2 cursor-pointer focus-within:ring-2 focus-within:ring-ring">
              <input
                type="radio"
                name="edit-save-mode"
                value="precise"
                aria-label="Precise (Recommended)"
                aria-describedby="edit-save-mode-precise-desc"
                checked={mode === "precise"}
                onChange={() => setMode("precise")}
                className="mt-0.5 accent-accent"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium text-text-primary">
                  Precise (Recommended)
                </span>
                <span
                  id="edit-save-mode-precise-desc"
                  className="text-text-secondary leading-relaxed"
                >
                  Frame-accurate re-encode. Produces clean joins on every cut
                  point.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 rounded-md border border-border-subtle bg-base px-3 py-2 cursor-pointer focus-within:ring-2 focus-within:ring-ring">
              <input
                type="radio"
                name="edit-save-mode"
                value="fast"
                aria-label="Fast"
                aria-describedby="edit-save-mode-fast-desc"
                checked={mode === "fast"}
                onChange={() => setMode("fast")}
                className="mt-0.5 accent-accent"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium text-text-primary">Fast</span>
                <span
                  id="edit-save-mode-fast-desc"
                  className="text-text-secondary leading-relaxed"
                >
                  Stream copy without re-encoding. Requires keyframe
                  compatibility and may ask to retry with Precise.
                </span>
              </span>
            </label>
          </fieldset>

          <div
            data-testid="save-dialog-backup-policy"
            className="flex flex-col gap-1.5 rounded-md border border-border-subtle bg-base px-3 py-2 text-text-secondary leading-relaxed"
          >
            <p>
              <span className="font-medium text-text-primary">
                Backup policy:
              </span>{" "}
              {hasOriginal
                ? "The edited video becomes the primary library recording while your existing original backup stays preserved in the local editor backup folder."
                : "The edited video becomes the primary library recording while the full original recording is retained in the local editor backup folder before commit."}
            </p>
            <p>
              <span className="font-medium text-text-primary">
                Local-only change:
              </span>{" "}
              Nothing is uploaded to or replaced on YouTube.
            </p>
          </div>
          </div>
        </div>

        <div className="shrink-0 px-4 py-3 border-t border-border-subtle bg-elevated flex flex-wrap items-center justify-end gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="btn btn-sm btn-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Cancel
          </button>
          {onBackground && (
            <button
              type="button"
              onClick={() => onBackground(mode)}
              className="btn btn-sm btn-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Save in background
            </button>
          )}
          <button
            type="button"
            onClick={() => onConfirm(mode)}
            className="btn btn-sm btn-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Save edited video
          </button>
        </div>
      </div>
    </div>
  );
}
