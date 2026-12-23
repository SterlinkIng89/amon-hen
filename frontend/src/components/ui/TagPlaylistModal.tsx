import React, { useEffect, useId } from "react";
import { Gamepad2, X } from "lucide-react";
import { Tooltip } from "./Tooltip";
import TagPlaylistEditor from "./TagPlaylistEditor";

interface Props {
  readonly tag: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}

export default function TagPlaylistModal({ tag, onClose, onSaved }: Props) {
  const headingId = useId();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="bg-surface border border-border-subtle rounded-xl shadow-sm w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden transition-opacity duration-150 motion-reduce:transition-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-border-subtle shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-accent/15 border border-accent/30 flex items-center justify-center text-accent shrink-0">
              <Gamepad2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2
              id={headingId}
              className="text-base font-bold text-text-primary m-0 leading-tight truncate"
            >
              Tag Playlist Settings
            </h2>
          </div>

          <Tooltip label="Close dialog">
            <button
              type="button"
              className="btn btn-ghost btn-sm px-1.5 shrink-0 motion-reduce:transition-none"
              onClick={onClose}
              aria-label="Close modal"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-6">
          <TagPlaylistEditor
            tag={tag}
            onSaved={onSaved}
            onCancel={onClose}
            showCancel={true}
          />
        </div>
      </div>
    </div>
  );
}
