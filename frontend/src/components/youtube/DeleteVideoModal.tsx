import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, HardDrive, Loader2, Trash2, X } from "lucide-react";
import { YTVideo } from "../../types";
import {
  DeleteYouTubeVideo,
  DeleteYouTubeVideos,
} from "../../../wailsjs/go/backend/App";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

export interface DeleteVideoModalProps {
  readonly videos: readonly YTVideo[];
  readonly onClose: () => void;
  readonly onDeleted: (deletedIds: string[]) => void;
}

type ModalState =
  | { readonly status: "idle" }
  | { readonly status: "deleting" }
  | { readonly status: "error"; readonly message: string };

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export default function DeleteVideoModal({
  videos,
  onClose,
  onDeleted,
}: DeleteVideoModalProps) {
  const [deleteLocalFile, setDeleteLocalFile] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmInput, setConfirmInput] = useState("");
  const [state, setState] = useState<ModalState>({ status: "idle" });
  const inFlightRef = useRef(false);

  const isDeleting = state.status === "deleting";

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isDeleting && !inFlightRef.current) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDeleting, onClose]);

  if (videos.length === 0) {
    return null;
  }

  const isBulk = videos.length > 1;
  const isInputMatched = confirmInput.trim() === "DELETE";
  const canConfirm =
    !isDeleting &&
    isInputMatched &&
    (isBulk || acknowledged);

  const handleClose = () => {
    if (isDeleting || inFlightRef.current) return;
    onClose();
  };

  const handleDelete = async () => {
    if (!canConfirm || inFlightRef.current) return;
    inFlightRef.current = true;
    setState({ status: "deleting" });

    try {
      if (!isBulk) {
        const singleVideo = videos[0];
        await DeleteYouTubeVideo(singleVideo.id, deleteLocalFile);
        onDeleted([singleVideo.id]);
        onClose();
      } else {
        const ids = videos.map((v) => v.id);
        const rawRes: unknown = await DeleteYouTubeVideos(ids, deleteLocalFile);
        const deletedIds = Array.isArray(rawRes) ? readStringArray(rawRes[0]) : [];
        const errors = Array.isArray(rawRes) ? readStringArray(rawRes[1]) : [];

        if (deletedIds.length > 0) {
          onDeleted(deletedIds);
        }

        if (errors.length > 0) {
          setState({
            status: "error",
            message: `Deleted ${deletedIds.length} video(s), but encountered ${errors.length} error(s):\n${errors.join("\n")}`,
          });
        } else {
          onClose();
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setState({
        status: "error",
        message: msg.replace(/^Error:\s*/, ""),
      });
    } finally {
      inFlightRef.current = false;
    }
  };

  const firstVideo = videos[0];
  const targetSummary = isBulk
    ? deleteLocalFile
      ? `Target: ${videos.length} videos on YouTube and local disk copies (if linked).`
      : `Target: ${videos.length} videos on YouTube only. Local recording copies will be kept.`
    : deleteLocalFile
      ? "Target: YouTube and local disk copy (if linked)."
      : "Target: YouTube only. Local recording copy will be kept.";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-fadeIn motion-reduce:animate-none"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-video-modal-title"
        aria-describedby="delete-video-modal-summary"
        className="bg-elevated border border-border-medium rounded-xl shadow-sm w-full max-w-lg overflow-hidden flex flex-col max-h-full"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Warning Banner */}
        <div className="shrink-0 bg-destructive/15 border-b border-destructive/30 px-5 py-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle
              size={iconSizes.emphasis}
              aria-hidden="true"
              className="text-destructive shrink-0 mt-0.5"
            />
            <div className="min-w-0">
              <h3
                id="delete-video-modal-title"
                className="text-sm font-semibold text-destructive leading-tight"
              >
                {isBulk
                  ? `Delete ${videos.length} Videos from YouTube?`
                  : "Delete Video from YouTube?"}
              </h3>
              <p className="text-xs text-text-secondary mt-1 leading-relaxed">
                Deletion from YouTube is{" "}
                <strong className="text-destructive font-semibold">
                  permanent and cannot be recovered
                </strong>
                . This will erase the video, comments, views, and analytics
                forever.
              </p>
            </div>
          </div>

          <Tooltip label="Close dialog (Esc)">
            <button
              type="button"
              className="btn btn-ghost btn-sm h-7 w-7 p-0 shrink-0"
              onClick={handleClose}
              disabled={isDeleting}
              aria-label="Close dialog"
            >
              <X size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Content Body */}
        <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar min-h-0">
          {/* Dynamic Target Summary */}
          <div
            id="delete-video-modal-summary"
            role="status"
            aria-live="polite"
            className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-start gap-2 tabular-nums ${
              deleteLocalFile
                ? "bg-warning/15 border-warning/30 text-warning"
                : "bg-info/15 border-info/30 text-info"
            }`}
          >
            <HardDrive
              size={iconSizes.metadata}
              aria-hidden="true"
              className="shrink-0 mt-0.5"
            />
            <span className="min-w-0 break-words">{targetSummary}</span>
          </div>

          {/* Video summary */}
          {!isBulk ? (
            <div className="flex gap-3 bg-surface/40 p-3 rounded-lg border border-border-subtle items-center min-w-0">
              {firstVideo.thumbnailUrl ? (
                <img
                  src={firstVideo.thumbnailUrl}
                  alt={firstVideo.title}
                  className="w-24 aspect-video object-cover rounded bg-black/40 shrink-0"
                />
              ) : (
                <div className="w-24 aspect-video rounded bg-black/40 shrink-0 flex items-center justify-center text-text-muted text-xs">
                  No preview
                </div>
              )}
              <div className="flex flex-col min-w-0 flex-1">
                <span className="text-xs font-semibold text-text-primary line-clamp-2 break-words">
                  {firstVideo.title}
                </span>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-1 text-xs text-text-muted">
                  <span className="font-mono tabular-nums break-all">
                    ID: {firstVideo.id}
                  </span>
                  {firstVideo.publishedAt && (
                    <>
                      <span aria-hidden="true">-</span>
                      <span className="tabular-nums">
                        {new Date(firstVideo.publishedAt).toLocaleDateString()}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-text-secondary tabular-nums">
                Selected videos ({videos.length}):
              </span>
              <div className="max-h-[min(10rem,28vh)] overflow-y-auto custom-scrollbar rounded-lg border border-border-subtle bg-surface/30 divide-y divide-border-subtle">
                {videos.map((v) => (
                  <div
                    key={v.id}
                    className="p-2.5 flex items-center justify-between text-xs gap-3 min-w-0"
                  >
                    <span className="text-text-primary truncate font-medium min-w-0 flex-1">
                      {v.title}
                    </span>
                    <span className="text-xs text-text-muted font-mono shrink-0 tabular-nums">
                      {v.id}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Local File Checkbox */}
          <label className="flex items-start gap-2.5 cursor-pointer select-none text-xs text-text-secondary">
            <input
              type="checkbox"
              className="mt-0.5 rounded border-border-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              checked={deleteLocalFile}
              onChange={(e) => setDeleteLocalFile(e.target.checked)}
              disabled={isDeleting}
            />
            <span className="min-w-0 break-words">
              Also delete local recording file from disk{" "}
              <span className="text-text-muted">(if linked)</span>
            </span>
          </label>

          {/* Acknowledgement Checkbox for single video */}
          {!isBulk && (
            <label className="flex items-start gap-2.5 cursor-pointer select-none text-xs text-text-secondary bg-destructive/10 p-2.5 rounded-lg border border-destructive/25">
              <input
                type="checkbox"
                aria-label="I understand this video will be permanently erased from YouTube"
                className="mt-0.5 rounded border-destructive/40 text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                disabled={isDeleting}
              />
              <span className="text-text-primary leading-tight font-medium min-w-0 break-words">
                I understand this video will be permanently erased from YouTube
              </span>
            </label>
          )}

          {/* Verification Text Input */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="delete-confirm-input"
              className="text-xs font-medium text-text-secondary"
            >
              To confirm, type{" "}
              <span className="font-mono text-destructive font-bold">DELETE</span>{" "}
              below:
            </label>
            <input
              id="delete-confirm-input"
              type="text"
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
              placeholder='Type "DELETE" to confirm'
              disabled={isDeleting}
              className="w-full bg-surface border border-border-medium rounded-lg px-3 py-2 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-destructive focus-visible:ring-2 focus-visible:ring-ring font-mono disabled:opacity-50"
            />
          </div>

          {/* Error Message */}
          {state.status === "error" && (
            <div
              role="alert"
              className="p-3 bg-destructive/15 border border-destructive/30 rounded-lg text-xs text-destructive whitespace-pre-line break-words"
            >
              {state.message}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="bg-surface/50 border-t border-border-subtle px-5 py-3 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleClose}
            disabled={isDeleting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm tabular-nums"
            disabled={!canConfirm}
            onClick={handleDelete}
          >
            {isDeleting ? (
              <>
                <Loader2
                  size={iconSizes.action}
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>Deleting...</span>
              </>
            ) : (
              <>
                <Trash2 size={iconSizes.action} aria-hidden="true" />
                <span>
                  {isBulk ? `Delete ${videos.length} Videos` : "Delete Video"}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
