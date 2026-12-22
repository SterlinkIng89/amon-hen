import React, { useState, useMemo, useEffect, useId } from "react";
import { HardDrive, Trash2 } from "lucide-react";
import { VideoFile } from "../../types";
import { DeleteFiles } from "../../../wailsjs/go/backend/App";
import { formatSize } from "../../utils/videoUtils";

export interface UploadedCleanupModalProps {
  readonly open: boolean;
  readonly uploadedVideos: VideoFile[];
  readonly onClose: () => void;
  readonly onDeleted: () => void;
}

export default function UploadedCleanupModal({
  open,
  uploadedVideos,
  onClose,
  onDeleted,
}: UploadedCleanupModalProps): React.JSX.Element | null {
  const eligibleVideos = useMemo(
    () => uploadedVideos.filter((v) => Boolean(v.youtubeId)),
    [uploadedVideos],
  );

  const [selectedPaths, setSelectedPaths] = useState<string[]>(() =>
    eligibleVideos.map((v) => v.path),
  );
  const [deleting, setDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open || deleting) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, deleting, onClose]);

  if (!open || eligibleVideos.length === 0) {
    return null;
  }

  const allSelected =
    eligibleVideos.length > 0 &&
    eligibleVideos.every((v) => selectedPaths.includes(v.path));

  const totalRecoverableBytes = eligibleVideos
    .filter((v) => selectedPaths.includes(v.path))
    .reduce((acc, v) => acc + v.size, 0);

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedPaths([]);
    } else {
      setSelectedPaths(eligibleVideos.map((v) => v.path));
    }
  };

  const handleToggleVideo = (path: string) => {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
  };

  const handleDelete = async () => {
    if (selectedPaths.length === 0 || deleting) return;
    setDeleting(true);
    setErrorMessage(null);

    try {
      await DeleteFiles(selectedPaths);
      onDeleted();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg.replace(/^Error:\s*/, ""));
    } finally {
      setDeleting(false);
    }
  };

  const selectedCount = selectedPaths.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-fadeIn motion-reduce:animate-none"
      onClick={() => {
        if (!deleting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-elevated border border-border-medium rounded-xl shadow-sm w-full max-w-xl min-w-0 overflow-hidden flex flex-col max-h-[min(90vh,calc(100vh-2rem))]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Banner */}
        <div className="bg-surface/80 border-b border-border-subtle px-5 py-4 flex items-start gap-3 shrink-0">
          <div className="w-9 h-9 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center text-accent shrink-0 mt-0.5">
            <HardDrive className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id={titleId} className="text-sm font-semibold text-text-primary">
              Clean Up Uploaded Recordings
            </h3>
            <p className="text-xs text-text-secondary mt-0.5 leading-relaxed">
              These local recordings are already uploaded to YouTube. Deleting local
              files frees disk space while keeping YouTube copies intact.
            </p>
          </div>
        </div>

        {/* List Controls & Summary */}
        <div className="bg-surface/40 px-5 py-2.5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <label className="flex items-center gap-2 cursor-pointer select-none text-text-secondary hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none">
            <input
              type="checkbox"
              aria-label="Select all"
              checked={allSelected}
              onChange={handleToggleAll}
              disabled={deleting}
              className="rounded border-border-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated"
            />
            <span className="font-medium tabular-nums">
              Select all ({eligibleVideos.length} uploaded{" "}
              {eligibleVideos.length === 1 ? "video" : "videos"})
            </span>
          </label>
          <span className="text-text-muted tabular-nums">
            Selected:{" "}
            <strong className="text-text-primary font-semibold">
              {selectedCount} {selectedCount === 1 ? "file" : "files"} -{" "}
              {formatSize(totalRecoverableBytes)}
            </strong>
          </span>
        </div>

        {/* Video List */}
        <div className="p-4 flex flex-col gap-2 overflow-y-auto overflow-x-hidden custom-scrollbar flex-1 min-h-0">
          {eligibleVideos.map((video) => {
            const isChecked = selectedPaths.includes(video.path);
            const displayName = video.youtubeTitle || video.name;

            return (
              <label
                key={video.path}
                className={`flex items-center gap-3 p-2.5 rounded-lg border transition-colors duration-150 motion-reduce:transition-none cursor-pointer select-none min-w-0 max-w-full ${
                  isChecked
                    ? "bg-surface/80 border-border-subtle hover:bg-surface"
                    : "bg-surface/20 border-transparent hover:bg-surface/40 opacity-70"
                }`}
              >
                <input
                  type="checkbox"
                  aria-label={`Select ${displayName}`}
                  checked={isChecked}
                  onChange={() => handleToggleVideo(video.path)}
                  disabled={deleting}
                  className="rounded border-border-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated shrink-0"
                />
                <div className="flex flex-col min-w-0 flex-1 overflow-hidden">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className="text-xs font-semibold text-text-primary truncate min-w-0"
                      title={displayName}
                    >
                      {displayName}
                    </span>
                    {video.youtubeId && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-mono bg-destructive/10 text-destructive border border-destructive/20 shrink-0">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <path d="M21.58 7.19c-.23-.86-.91-1.54-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42c-.86.23-1.54.91-1.77 1.77C2 8.75 2 12 2 12s0 3.25.42 4.81c.23.86.91 1.54 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42c.86-.23 1.54-.91 1.77-1.77C22 15.25 22 12 22 12s0-3.25-.42-4.81zM10 15V9l5.2 3-5.2 3z" />
                        </svg>
                        {video.youtubeId}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-xs text-text-muted min-w-0">
                    <span
                      className="truncate min-w-0 max-w-full"
                      title={video.path || video.name}
                    >
                      {video.name}
                    </span>
                    <span aria-hidden="true">-</span>
                    <span className="shrink-0 tabular-nums">{formatSize(video.size)}</span>
                    {video.modTime > 0 && (
                      <>
                        <span aria-hidden="true">-</span>
                        <span className="shrink-0 tabular-nums">
                          {new Date(video.modTime * 1000).toLocaleDateString()}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </label>
            );
          })}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mx-5 mb-2 p-2.5 bg-destructive/10 border border-destructive/20 rounded-lg text-xs text-destructive shrink-0 break-words"
          >
            {errorMessage}
          </div>
        )}

        {/* Modal Footer */}
        <div className="bg-surface/50 border-t border-border-subtle px-5 py-3 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            disabled={deleting}
          >
            Keep Files / Later
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm tabular-nums"
            disabled={selectedCount === 0 || deleting}
            onClick={handleDelete}
          >
            {deleting ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Deleting Local Files...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Delete {selectedCount} Local {selectedCount === 1 ? "Video" : "Videos"} (Free{" "}
                  {formatSize(totalRecoverableBytes)})
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
