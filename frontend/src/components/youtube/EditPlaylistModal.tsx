import { useState, useEffect, useCallback, useRef } from "react";
import { AlertCircle, Loader2, Pencil, X } from "lucide-react";
import { YTPlaylist } from "../../types";
import { UpdatePlaylistMetadata } from "../../../wailsjs/go/backend/App";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

export interface EditPlaylistModalProps {
  readonly playlist: YTPlaylist;
  readonly onClose: () => void;
  readonly onSaved: (updated: YTPlaylist) => void;
}

export default function EditPlaylistModal({
  playlist,
  onClose,
  onSaved,
}: EditPlaylistModalProps) {
  const [title, setTitle] = useState(playlist.title);
  const [description, setDescription] = useState(playlist.description || "");
  const [privacy, setPrivacy] = useState<string>(playlist.privacy || "unlisted");
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const isTitleBlank = !title.trim();

  const handleSave = useCallback(async () => {
    if (isSaving) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setSaveError("Playlist title cannot be empty");
      return;
    }

    setIsSaving(true);
    setSaveError("");

    try {
      await UpdatePlaylistMetadata(
        playlist.id,
        cleanTitle,
        description,
        privacy,
      );
      onSaved({
        ...playlist,
        title: cleanTitle,
        description,
        privacy,
      });
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveError(msg.replace(/^Error:\s*/, ""));
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, title, description, privacy, playlist, onSaved, onClose]);

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  const isSavingRef = useRef(isSaving);
  isSavingRef.current = isSaving;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isSavingRef.current) return;
        e.preventDefault();
        onClose();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        handleSaveRef.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        handleSaveRef.current();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fadeIn motion-reduce:animate-none"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-playlist-modal-title"
        className="w-full max-w-lg max-h-[calc(100vh-2rem)] bg-card border border-border-subtle rounded-xl shadow-sm flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border-subtle bg-surface/50 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-accent/10 text-accent shrink-0">
              <Pencil size={iconSizes.action} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="edit-playlist-modal-title"
                className="text-sm font-semibold text-text-primary leading-tight"
              >
                Edit Playlist
              </h2>
              <p className="text-xs text-text-muted leading-snug">
                Update playlist details on YouTube
              </p>
            </div>
          </div>
          <Tooltip label="Close dialog">
            <button
              type="button"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-text-muted hover:text-text-primary hover:bg-surface transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 disabled:pointer-events-none shrink-0"
              onClick={onClose}
              disabled={isSaving}
              aria-label="Close modal"
            >
              <X size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Form Body */}
        <div className="p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar">
          {saveError && (
            <div
              role="alert"
              className="p-3 bg-destructive/10 border border-destructive/25 rounded-lg text-xs text-destructive flex items-start gap-2"
            >
              <AlertCircle
                size={iconSizes.action}
                className="shrink-0 mt-0.5 text-destructive"
                aria-hidden="true"
              />
              <span className="break-words min-w-0">{saveError}</span>
            </div>
          )}

          {/* Title input */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-playlist-title"
              className="text-xs font-medium text-text-secondary"
            >
              Title <span className="text-destructive">*</span>
            </label>
            <input
              id="edit-playlist-title"
              type="text"
              aria-invalid={isTitleBlank}
              aria-describedby={
                isTitleBlank ? "edit-playlist-title-error" : undefined
              }
              className="w-full bg-surface border border-border-subtle rounded-lg px-3 py-2 text-sm text-text-primary placeholder:text-text-muted transition-[color,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (saveError) setSaveError("");
              }}
              placeholder="Enter playlist title"
              disabled={isSaving}
              autoFocus
            />
            {isTitleBlank && (
              <span
                id="edit-playlist-title-error"
                className="text-xs text-destructive"
              >
                Playlist title is required.
              </span>
            )}
          </div>

          {/* Privacy select */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-playlist-privacy"
              className="text-xs font-medium text-text-secondary"
            >
              Privacy
            </label>
            <select
              id="edit-playlist-privacy"
              className="w-full bg-surface border border-border-subtle rounded-lg px-3 py-2 text-sm text-text-primary transition-[color,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:cursor-not-allowed"
              value={privacy}
              onChange={(e) => setPrivacy(e.target.value)}
              disabled={isSaving}
            >
              <option value="public">Public</option>
              <option value="unlisted">Unlisted</option>
              <option value="private">Private</option>
            </select>
          </div>

          {/* Description textarea */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-playlist-description"
              className="text-xs font-medium text-text-secondary"
            >
              Description
            </label>
            <textarea
              id="edit-playlist-description"
              rows={4}
              className="w-full bg-surface border border-border-subtle rounded-lg px-3 py-2.5 text-xs text-text-primary placeholder:text-text-muted transition-[color,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none resize-y custom-scrollbar font-sans focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Enter playlist description"
              disabled={isSaving}
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-border-subtle bg-surface/40 shrink-0 flex-wrap">
          <span className="text-xs text-text-muted hidden sm:inline">
            Press{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-surface border border-border-subtle font-mono text-xs text-text-secondary">
              Ctrl+S
            </kbd>{" "}
            to save
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClose}
              disabled={isSaving}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleSave}
              disabled={isSaving || isTitleBlank}
            >
              {isSaving ? (
                <>
                  <Loader2
                    size={iconSizes.metadata}
                    className="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Saving to YouTube...</span>
                </>
              ) : (
                "Save Changes"
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
