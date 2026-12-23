import React, { useEffect, useRef } from "react";
import { extractFilename } from "../../../utils/editJobUtils";

export interface EditRestoreDialogProps {
  readonly path: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function EditRestoreDialog({
  path,
  onConfirm,
  onCancel,
}: EditRestoreDialogProps): JSX.Element {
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

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Restore original recording"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-md max-h-[calc(100vh-2rem)] overflow-y-auto custom-scrollbar rounded-md bg-elevated border border-border-medium shadow-sm flex flex-col text-text-primary">
        <div className="px-4 py-3 border-b border-border-subtle flex flex-col gap-0.5">
          <h2 className="text-sm font-semibold text-text-primary">
            Restore original recording?
          </h2>
          <p className="text-xs text-text-secondary truncate" title={path}>
            {filename}
          </p>
        </div>

        <div className="p-4 flex flex-col gap-3 text-xs leading-relaxed text-text-secondary">
          <p>
            The full original recording will replace the current edited main
            file for{" "}
            <span className="font-medium text-text-primary break-all">
              {filename}
            </span>
            .
          </p>
          <div className="flex flex-col gap-1.5 rounded-md border border-border-subtle bg-base px-3 py-2">
            <p>
              <span className="font-medium text-text-primary">
                Pending edits:
              </span>{" "}
              Any unsaved splits, cuts, and pause review decisions will be lost
              if the restore succeeds.
            </p>
            <p>
              <span className="font-medium text-text-primary">
                Backup kept:
              </span>{" "}
              The verified original backup remains available locally so you can
              restore again after future edits.
            </p>
            <p>
              <span className="font-medium text-text-primary">
                Local-only change:
              </span>{" "}
              YouTube is unchanged. Nothing is uploaded or replaced remotely.
            </p>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-border-subtle flex items-center justify-end gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="btn btn-sm btn-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            aria-label="Confirm restore original"
            className="btn btn-sm btn-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Restore original
          </button>
        </div>
      </div>
    </div>
  );
}
