import React, { useEffect, useId } from "react";
import { AlertTriangle } from "lucide-react";

interface Props {
  isOpen: boolean;
  playlistName: string;
  duplicateCount: number;
  totalCount: number;
  onAddAll: () => void;
  onAddNewOnly?: () => void;
  onCancel: () => void;
}

export default function DuplicateWarningDialog({
  isOpen,
  playlistName,
  duplicateCount,
  totalCount,
  onAddAll,
  onAddNewOnly,
  onCancel,
}: Props) {
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCancel();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const isSingle = totalCount === 1;
  const allDuplicates = duplicateCount === totalCount;
  const newCount = totalCount - duplicateCount;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 animate-fadeIn motion-reduce:animate-none">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-full max-w-[460px] overflow-hidden rounded-md border border-warning/40 bg-elevated text-text-primary shadow-sm animate-slideUp motion-reduce:animate-none"
      >
        <div className="flex items-start gap-3 border-b border-warning/25 bg-warning/10 px-5 py-4">
          <AlertTriangle
            size={20}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-warning"
          />
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-base font-semibold leading-tight tracking-tight text-text-primary"
            >
              Already added
            </h2>
            <p
              id={descriptionId}
              className="mt-1.5 break-words text-sm leading-relaxed text-text-secondary"
            >
              {isSingle ? (
                <>
                  This video is already in your{" "}
                  <span className="font-semibold text-text-primary">
                    &lsquo;{playlistName}&rsquo;
                  </span>{" "}
                  playlist.
                </>
              ) : (
                <>
                  <span className="font-semibold tabular-nums text-warning">
                    {duplicateCount}
                  </span>{" "}
                  of{" "}
                  <span className="font-medium tabular-nums text-text-primary">
                    {totalCount}
                  </span>{" "}
                  selected videos are already in your{" "}
                  <span className="font-semibold text-text-primary">
                    &lsquo;{playlistName}&rsquo;
                  </span>{" "}
                  playlist.
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5">
          <button
            type="button"
            onClick={onCancel}
            className="btn btn-ghost mr-auto"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={onAddAll}
            className="btn btn-secondary"
          >
            <span className="tabular-nums">
              Add all {totalCount > 1 ? `(${totalCount})` : "anyway"}
            </span>
          </button>

          {!allDuplicates && onAddNewOnly && (
            <button
              type="button"
              onClick={onAddNewOnly}
              className="btn btn-primary"
            >
              <span className="tabular-nums">Add only new ({newCount})</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
