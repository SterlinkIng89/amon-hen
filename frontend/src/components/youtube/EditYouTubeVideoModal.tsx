import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  AlertCircle,
  ChevronDown,
  ListVideo,
  Loader2,
  Pencil,
  Upload,
  X,
} from "lucide-react";
import { YTVideo, YTPlaylist, TagPlaylistConfig } from "../../types";
import {
  UpdateYouTubeVideoMetadata,
  AddVideoToPlaylist,
  GetOrCreatePlaylist,
  SelectCustomThumbnailImage,
  UpdateYouTubeThumbnail,
  LoadConfig,
} from "../../../wailsjs/go/backend/App";
import { parseTagPlaylistConfigs } from "../../utils/tagConfigParser";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import YouTubeThumbnailPicker from "./YouTubeThumbnailPicker";

export interface EditYouTubeVideoModalProps {
  readonly video: YTVideo;
  readonly playlists: readonly YTPlaylist[];
  readonly onClose: () => void;
  readonly onSaved: () => void;
}

export default function EditYouTubeVideoModal({
  video,
  playlists,
  onClose,
  onSaved,
}: EditYouTubeVideoModalProps) {
  const [editableTitle, setEditableTitle] = useState(video.title);
  const [editableDescription, setEditableDescription] = useState(
    video.description || "",
  );
  const [editablePrivacy, setEditablePrivacy] = useState<string>(
    video.privacy || "unlisted",
  );

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  // Playlists section state
  const [showPlaylists, setShowPlaylists] = useState(false);
  const [playlistSearch, setPlaylistSearch] = useState("");
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [isPlaylistActionLoading, setIsPlaylistActionLoading] = useState(false);
  const [playlistStatus, setPlaylistStatus] = useState("");
  const [playlistError, setPlaylistError] = useState("");

  // Thumbnail management state
  const [tagPlaylistConfigs, setTagPlaylistConfigs] = useState<
    Record<string, TagPlaylistConfig>
  >({});
  const [isUploadingCustom, setIsUploadingCustom] = useState(false);
  const [uploadCustomError, setUploadCustomError] = useState("");

  useEffect(() => {
    LoadConfig()
      .then((cfg) => {
        if (cfg) {
          const raw = cfg.tag_playlist_configs || {};
          const legacy = cfg.tag_playlists || {};
          setTagPlaylistConfigs(parseTagPlaylistConfigs(raw, legacy));
        }
      })
      .catch(() => {});
  }, []);

  const isSavingRef = useRef(false);

  const handleSave = useCallback(async () => {
    if (isSavingRef.current || !editableTitle.trim()) return;
    isSavingRef.current = true;
    setIsSaving(true);
    setSaveError("");

    try {
      await UpdateYouTubeVideoMetadata(
        video.id,
        editableTitle.trim(),
        editableDescription,
        editablePrivacy,
      );
      onSaved();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveError(msg.replace(/^Error:\s*/, ""));
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [
    video.id,
    editableTitle,
    editableDescription,
    editablePrivacy,
    onSaved,
    onClose,
  ]);

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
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

  const handleAddToPlaylist = async (playlistId: string, title: string) => {
    setIsPlaylistActionLoading(true);
    setPlaylistError("");
    setPlaylistStatus("");
    try {
      await AddVideoToPlaylist(playlistId, video.id);
      setPlaylistStatus(`Added to "${title}"`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setPlaylistError(msg.replace(/^Error:\s*/, ""));
    } finally {
      setIsPlaylistActionLoading(false);
    }
  };

  const handleCreateAndAddPlaylist = async () => {
    if (!newPlaylistTitle.trim() || isPlaylistActionLoading) return;
    setIsPlaylistActionLoading(true);
    setPlaylistError("");
    setPlaylistStatus("");
    try {
      const id = await GetOrCreatePlaylist(
        newPlaylistTitle.trim(),
        "",
        editablePrivacy,
      );
      await AddVideoToPlaylist(id, video.id);
      setPlaylistStatus(`Created and added to "${newPlaylistTitle.trim()}"`);
      setNewPlaylistTitle("");
      setIsCreatingPlaylist(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setPlaylistError(msg.replace(/^Error:\s*/, ""));
    } finally {
      setIsPlaylistActionLoading(false);
    }
  };

  const handleUploadCustomImage = async () => {
    setUploadCustomError("");
    try {
      const selected = await SelectCustomThumbnailImage();
      if (!selected) return;

      setIsUploadingCustom(true);
      await UpdateYouTubeThumbnail(video.id, selected);
      onSaved();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setUploadCustomError(msg.replace(/^Error:\s*/, ""));
    } finally {
      setIsUploadingCustom(false);
    }
  };

  const filteredPlaylists = playlists.filter((p) =>
    p.title.toLowerCase().includes(playlistSearch.toLowerCase()),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-fadeIn motion-reduce:animate-none"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-labelledby="edit-youtube-modal-title"
        aria-describedby="edit-youtube-modal-desc"
        aria-modal="true"
        className="bg-elevated border border-border-medium rounded-xl shadow-sm w-full max-w-2xl overflow-hidden flex flex-col max-h-full"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-3.5 border-b border-border-subtle bg-surface/50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-accent/15 border border-accent/25 flex items-center justify-center text-accent shrink-0">
              <Pencil size={iconSizes.action} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="edit-youtube-modal-title"
                className="text-sm font-semibold text-text-primary truncate leading-tight"
              >
                Edit Video on YouTube
              </h2>
              <p
                id="edit-youtube-modal-desc"
                className="text-xs text-text-muted truncate mt-0.5"
              >
                Changes update YouTube directly -{" "}
                <span className="font-mono tabular-nums">ID: {video.id}</span>
              </p>
            </div>
          </div>

          <Tooltip label="Close dialog (Esc)">
            <button
              type="button"
              className="btn btn-ghost btn-sm h-7 w-7 p-0 shrink-0"
              onClick={onClose}
              aria-label="Close dialog"
            >
              <X size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar min-h-0">
          {saveError && (
            <div
              role="alert"
              className="p-3 bg-destructive/10 border border-destructive/30 rounded-lg text-xs text-destructive flex items-start gap-2"
            >
              <AlertCircle
                size={iconSizes.action}
                className="shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">{saveError}</span>
            </div>
          )}

          {/* Title & Privacy row */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-start">
            <div className="md:col-span-3 flex flex-col gap-1.5 min-w-0">
              <label
                htmlFor="edit-video-title"
                className="text-xs font-medium text-text-secondary"
              >
                Title (YouTube)
              </label>
              <input
                id="edit-video-title"
                type="text"
                className="w-full bg-surface border border-border-subtle rounded-lg px-3 py-2 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                value={editableTitle}
                onChange={(e) => setEditableTitle(e.target.value)}
                placeholder="Enter video title"
                disabled={isSaving}
              />
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <label
                htmlFor="edit-video-privacy"
                className="text-xs font-medium text-text-secondary"
              >
                Privacy (YouTube)
              </label>
              <select
                id="edit-video-privacy"
                className="w-full bg-surface border border-border-subtle rounded-lg px-3 py-2 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring cursor-pointer disabled:opacity-50"
                value={editablePrivacy}
                onChange={(e) => setEditablePrivacy(e.target.value)}
                disabled={isSaving}
              >
                <option value="public">Public</option>
                <option value="unlisted">Unlisted</option>
                <option value="private">Private</option>
              </select>
            </div>
          </div>

          {/* Description */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-video-description"
              className="text-xs font-medium text-text-secondary"
            >
              Description (YouTube)
            </label>
            <textarea
              id="edit-video-description"
              rows={5}
              className="w-full bg-surface border border-border-subtle rounded-lg px-3 py-2.5 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring resize-y custom-scrollbar font-sans leading-relaxed disabled:opacity-50"
              value={editableDescription}
              onChange={(e) => setEditableDescription(e.target.value)}
              placeholder="Enter video description"
              disabled={isSaving}
            />
          </div>

          {/* Playlists Assignment Accordion */}
          <div className="border border-border-subtle rounded-lg bg-surface/30 overflow-hidden">
            <button
              type="button"
              aria-expanded={showPlaylists}
              className="w-full p-3 flex items-center justify-between gap-2 text-left hover:bg-surface/60 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => setShowPlaylists((prev) => !prev)}
            >
              <div className="flex items-center gap-2 min-w-0">
                <ListVideo
                  size={iconSizes.metadata}
                  className="text-text-muted shrink-0"
                  aria-hidden="true"
                />
                <span className="text-xs font-medium text-text-primary truncate">
                  Playlist Assignment
                </span>
                {video.playlistTitle && (
                  <span className="text-xs px-2 py-0.5 rounded bg-accent/15 text-accent font-medium truncate max-w-[200px]">
                    {video.playlistTitle}
                  </span>
                )}
              </div>
              <ChevronDown
                size={iconSizes.metadata}
                aria-hidden="true"
                className={`text-text-muted shrink-0 transition-transform duration-150 motion-reduce:transition-none ${
                  showPlaylists ? "rotate-180" : ""
                }`}
              />
            </button>

            {showPlaylists && (
              <div className="p-3 border-t border-border-subtle flex flex-col gap-3 bg-surface/40">
                <p className="text-xs text-text-muted">
                  Selecting a playlist adds this video to that YouTube playlist immediately.
                </p>
                {playlistStatus && (
                  <div
                    role="status"
                    className="text-xs text-success bg-success/15 border border-success/30 px-3 py-1.5 rounded-lg break-words"
                  >
                    {playlistStatus}
                  </div>
                )}
                {playlistError && (
                  <div
                    role="alert"
                    className="text-xs text-destructive bg-destructive/15 border border-destructive/30 px-3 py-1.5 rounded-lg break-words"
                  >
                    {playlistError}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label="Search YouTube playlists"
                    className="flex-1 min-w-0 bg-surface border border-border-subtle rounded-lg px-3 py-1.5 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="Search playlists..."
                    value={playlistSearch}
                    onChange={(e) => setPlaylistSearch(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm shrink-0"
                    onClick={() => setIsCreatingPlaylist((prev) => !prev)}
                  >
                    {isCreatingPlaylist ? "Cancel" : "+ New"}
                  </button>
                </div>

                {isCreatingPlaylist && (
                  <div className="flex items-center gap-2 p-2.5 rounded-lg bg-surface border border-border-subtle">
                    <input
                      type="text"
                      aria-label="New YouTube playlist name"
                      className="flex-1 min-w-0 bg-elevated border border-border-subtle rounded-md px-2.5 py-1 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring"
                      placeholder="New playlist name..."
                      value={newPlaylistTitle}
                      onChange={(e) => setNewPlaylistTitle(e.target.value)}
                      disabled={isPlaylistActionLoading}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleCreateAndAddPlaylist();
                        }
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm shrink-0"
                      onClick={handleCreateAndAddPlaylist}
                      disabled={
                        !newPlaylistTitle.trim() || isPlaylistActionLoading
                      }
                    >
                      {isPlaylistActionLoading ? "Adding..." : "Create & Add"}
                    </button>
                  </div>
                )}

                <div className="max-h-40 overflow-y-auto custom-scrollbar rounded-lg border border-border-subtle bg-surface/30 divide-y divide-border-subtle">
                  {filteredPlaylists.length === 0 ? (
                    <div className="p-3 text-center text-xs text-text-muted">
                      No playlists found
                    </div>
                  ) : (
                    filteredPlaylists.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="w-full text-left p-2.5 hover:bg-surface flex items-center justify-between gap-2 text-xs text-text-primary group transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
                        onClick={() => handleAddToPlaylist(p.id, p.title)}
                        disabled={isPlaylistActionLoading}
                      >
                        <span className="truncate flex-1 min-w-0 font-medium group-hover:text-accent">
                          {p.title}
                        </span>
                        <span className="text-xs text-text-muted shrink-0 tabular-nums">
                          {p.videoCount} videos
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Thumbnail Management Section */}
          <div className="min-w-0 overflow-hidden border border-border-subtle rounded-lg bg-surface/30 p-3.5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-semibold text-text-primary block">
                  YouTube Thumbnail Management
                </span>
                <span className="text-xs text-text-muted block mt-0.5">
                  Uploads directly to YouTube for this video.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm shrink-0"
                onClick={handleUploadCustomImage}
                disabled={isUploadingCustom}
              >
                {isUploadingCustom ? (
                  <Loader2
                    size={iconSizes.action}
                    className="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <Upload size={iconSizes.action} aria-hidden="true" />
                )}
                <span>
                  {isUploadingCustom ? "Uploading..." : "Upload Image File..."}
                </span>
              </button>
            </div>

            {uploadCustomError && (
              <p role="alert" className="text-xs text-destructive break-words">
                {uploadCustomError}
              </p>
            )}

            <YouTubeThumbnailPicker
              videoPath={video.localFile || `yt:${video.id}`}
              gameTag={video.gameTag || ""}
              episodeNumber={video.episode || 1}
              tagThumbnailConfig={
                video.gameTag
                  ? tagPlaylistConfigs[video.gameTag]?.thumbnail_config
                  : undefined
              }
              youtubeId={video.id}
              onYouTubeUpdated={() => onSaved()}
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-border-subtle bg-surface/40">
          <span className="text-xs text-text-muted hidden sm:inline">
            Press{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-surface border border-border-subtle font-mono text-xs text-text-secondary">
              Ctrl+S
            </kbd>{" "}
            to save to YouTube
          </span>
          <div className="flex items-center gap-2 ml-auto shrink-0">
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
              disabled={isSaving || !editableTitle.trim()}
            >
              {isSaving && (
                <Loader2
                  size={iconSizes.action}
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              )}
              <span>{isSaving ? "Saving to YouTube..." : "Save to YouTube"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
