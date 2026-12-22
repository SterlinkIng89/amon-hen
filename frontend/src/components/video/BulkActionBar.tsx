import React, { useState, useEffect, useRef, useId } from "react";
import {
  CheckSquare,
  CloudUpload,
  Download,
  Gamepad2,
  Image as ImageIcon,
  Link2,
  Trash2,
  X,
} from "lucide-react";
import {
  SetVideoGames,
  DeleteFiles,
  GetChannelPlaylists,
  SetVideosPlaylist,
  GetOrCreatePlaylist,
  LoadConfig,
  SetVideosContentType,
  GetVideosFromFolders,
} from "../../../wailsjs/go/backend/App";
import { useRecentTags } from "../../hooks/useRecentTags";
import { VideoFile, YTPlaylist, GameProfile } from "../../types";
import {
  generateYouTubeTitle,
  resolveVideoEpisode,
} from "../../utils/videoUtils";
import { useAppStore } from "../../store/useAppStore";
import TagInput from "../ui/TagInput";
import TagPlaylistModal from "../ui/TagPlaylistModal";
import { Tooltip } from "../ui/Tooltip";
import ExportModal from "./ExportModal";
import { BulkThumbnailModal } from "./BulkThumbnailModal";
import { BulkPlaylistPicker } from "./BulkPlaylistPicker";
import {
  BulkErrorBanner,
  BulkMetadataReviewPanel,
  PendingBulkChange,
  PendingTagChange,
  needsTagPlaylistModal,
  validatePendingChange,
} from "./BulkMetadataReviewPanel";
import { generateAndSaveTagThumbnail } from "../../utils/generateTagThumbnail";

import { QueueItem } from "../youtube/UploadQueue";

interface Props {
  selectedPaths: string[];
  selectedVideos: VideoFile[];
  onClearSelection: () => void;
  /** Rescan videos without clearing selection — used after tag/playlist apply */
  onRescanOnly: () => Promise<VideoFile[]> | void;
  /** Rescan + clear selection — used after a full destructive action */
  onTagsSaved: () => void;
  onFilesDeleted: () => void;
  onAddToQueue: (items: QueueItem[]) => void;
  readonly gameProfiles?: Record<string, GameProfile>;
  readonly titleSeparator?: string;
}

function getErrorMessage(error: unknown, fallback: string): string {
  const msg = error instanceof Error ? error.message : String(error);
  return msg || fallback;
}

export default function BulkActionBar({
  selectedPaths,
  selectedVideos,
  onClearSelection,
  onRescanOnly,
  onTagsSaved,
  onFilesDeleted,
  onAddToQueue,
  gameProfiles,
  titleSeparator: initialTitleSeparator,
}: Props) {
  const [game, setGame] = useState("");
  const [event, setEvent] = useState("");
  const [gameMode, setGameMode] = useState("");
  const [customVars, setCustomVars] = useState<Record<string, string>>({});

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [playlists, setPlaylists] = useState<YTPlaylist[]>([]);
  // playlistSearch: text in the search input (for filtering)
  const [playlistSearch, setPlaylistSearch] = useState("");
  // selectedPlaylistTitle: the playlist already chosen (shown as a chip)
  const [selectedPlaylistTitle, setSelectedPlaylistTitle] = useState("");
  // selectedPlaylistId: the resolved ID — used when queuing after playlist apply
  const [selectedPlaylistId, setSelectedPlaylistId] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [savingPlaylist, setSavingPlaylist] = useState(false);

  // "Create new playlist" inline form state
  const [creatingNew, setCreatingNew] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [creatingNewLoading, setCreatingNewLoading] = useState(false);

  const { suggestions, addRecentTag } = useRecentTags();

  const [fallbackProfiles, setFallbackProfiles] = useState<
    Record<string, GameProfile>
  >({});
  const [tagPlaylists, setTagPlaylists] = useState<Record<string, string>>({});
  const [selectedProfileTag, setSelectedProfileTag] = useState("");
  const [pendingTagForModal, setPendingTagForModal] = useState<string | null>(
    null,
  );
  const pendingSaveAfterTagModalRef = useRef(false);
  const tagSavedDuringModalRef = useRef(false);
  const pendingSaveSnapshotRef = useRef<PendingTagChange | null>(null);
  const applyingPendingRef = useRef(false);
  const [pendingChange, setPendingChange] = useState<PendingBulkChange | null>(
    null,
  );
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [contentTypeOverride, setContentTypeOverride] = useState("auto");
  const [savingContentType, setSavingContentType] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [thumbnailModalOpen, setThumbnailModalOpen] = useState(false);
  const [fallbackTitleSeparator, setFallbackTitleSeparator] = useState(" - ");

  const profiles = gameProfiles ?? fallbackProfiles;
  const titleSeparator = initialTitleSeparator ?? fallbackTitleSeparator;
  const selectionKey = selectedPaths.join("\0");
  const lastSyncedSelectionKeyRef = useRef<string | null>(null);
  const contentTypeSelectId = useId();

  // Invalidate delete confirmation and staged metadata review whenever selected paths change
  useEffect(() => {
    setConfirmDelete(false);
    setPendingChange(null);
    setBulkError(null);
    pendingSaveSnapshotRef.current = null;
  }, [selectionKey]);

  // Check if selected videos have YouTube IDs and share a single game tag
  const ytVideosWithTag = selectedVideos.filter((v) => Boolean(v.youtubeId && v.game));
  const uniqueTags = Array.from(
    new Set(ytVideosWithTag.map((v) => v.game?.trim()).filter(Boolean))
  );
  const canBatchThumbnails = ytVideosWithTag.length > 0 && uniqueTags.length === 1;
  const commonTag = canBatchThumbnails ? (uniqueTags[0] ?? "") : "";

  // Sync content type override and profile/tag fields only when the selection changes
  useEffect(() => {
    if (selectedPaths.length === 0) {
      lastSyncedSelectionKeyRef.current = null;
      return;
    }
    if (
      selectedVideos.length === 0 ||
      lastSyncedSelectionKeyRef.current === selectionKey
    ) {
      return;
    }
    lastSyncedSelectionKeyRef.current = selectionKey;

    const firstType = selectedVideos[0]?.contentType || "";
    const allSameType = selectedVideos.every(
      (v) => (v.contentType || "") === firstType,
    );
    setContentTypeOverride(
      allSameType && (firstType === "vod" || firstType === "clip")
        ? firstType
        : "auto",
    );

    const firstGame = selectedVideos[0]?.game || "";
    const allSameGame =
      firstGame && selectedVideos.every((v) => v.game === firstGame);
    if (allSameGame && profiles[firstGame]) {
      setSelectedProfileTag(firstGame);
      setGame(firstGame);
      setEvent(selectedVideos[0]?.event || "");
      setGameMode(selectedVideos[0]?.gameMode || "");
      setCustomVars(selectedVideos[0]?.customVars || {});
    } else if (!allSameGame) {
      setSelectedProfileTag("");
      setGame("");
      setEvent("");
      setGameMode("");
      setCustomVars({});
    }
  }, [selectionKey, selectedPaths.length, selectedVideos, profiles]);

  const commitContentTypeChange = async (
    val: string,
    targetPaths: readonly string[] = selectedPaths,
  ) => {
    setBulkError(null);
    setSavingContentType(true);
    try {
      const ct = val === "auto" ? "" : val;
      await SetVideosContentType([...targetPaths], ct);
      setContentTypeOverride(val);
      await onRescanOnly();
    } catch (e) {
      setBulkError(getErrorMessage(e, "Failed to update content type"));
      console.error("Failed to update content type", e);
    } finally {
      setSavingContentType(false);
    }
  };

  const handleContentTypeChange = async (val: string) => {
    if (savingContentType) return;
    if (selectedPaths.length > 1) {
      const normalizedVal =
        val === "vod" || val === "clip" ? val : "auto";
      setBulkError(null);
      setPendingChange({
        kind: "contentType",
        selectionKey,
        targetPaths: [...selectedPaths],
        targetVideos: selectedVideos.map((v) => ({ ...v })),
        value: normalizedVal,
      });
      return;
    }
    setContentTypeOverride(val);
    await commitContentTypeChange(val, selectedPaths);
  };

  useEffect(() => {
    LoadConfig()
      .then((cfg) => {
        setFallbackProfiles(cfg.game_profiles || {});
        setTagPlaylists(cfg.tag_playlists || {});
        setFallbackTitleSeparator(cfg.title_separator || " - ");
      })
      .catch(console.error);
  }, []);

  // Derive the default search hint from the first selected video's game tag
  const defaultSearch = selectedVideos[0]?.game || "";

  // Fetch playlists whenever dropdown opens (always fresh) and pre-fill search
  useEffect(() => {
    if (isDropdownOpen) {
      GetChannelPlaylists("recent").then(setPlaylists).catch(console.error);
      // Pre-fill with game tag if search is still empty and no playlist chosen yet
      if (!playlistSearch && !selectedPlaylistTitle) {
        setPlaylistSearch(defaultSearch);
      }
    }
  }, [isDropdownOpen]);

  if (selectedPaths.length === 0) return null;

  const hasTaggedVideos = selectedVideos.some((v) => Boolean(v.game?.trim()));

  const handleClearTag = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await SetVideoGames(selectedPaths, "", "", "", {});
      setGame("");
      setSelectedProfileTag("");
      setEvent("");
      setGameMode("");
      setCustomVars({});
      setSelectedPlaylistTitle("");
      setPlaylistSearch("");
      await onRescanOnly();
    } catch (e) {
      console.error("Failed to remove tags", e);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    const trimmedGame = game.trim();
    if (!trimmedGame || saving) return;

    if (selectedPaths.length > 1) {
      setBulkError(null);
      setPendingChange({
        kind: "tag",
        selectionKey,
        targetPaths: [...selectedPaths],
        targetVideos: selectedVideos.map((v) => ({ ...v })),
        game,
        event,
        gameMode,
        customVars: { ...customVars },
      });
      return;
    }

    // Check if we need to show the playlist linking modal
    const hasExistingTags = selectedVideos.some((v) => v.game === game);
    const isNewTagForTheseVideos = !hasExistingTags;
    if (isNewTagForTheseVideos && tagPlaylists[game] === undefined) {
      pendingSaveAfterTagModalRef.current = true;
      tagSavedDuringModalRef.current = false;
      pendingSaveSnapshotRef.current = null;
      setPendingTagForModal(game);
      return;
    }

    await performSave();
  };

  const performSave = async (snapshot?: PendingTagChange) => {
    const targetGame = snapshot ? snapshot.game : game;
    const targetEvent = snapshot ? snapshot.event : event;
    const targetGameMode = snapshot ? snapshot.gameMode : gameMode;
    const targetCustomVars = snapshot ? snapshot.customVars : customVars;
    const targetPaths = snapshot ? snapshot.targetPaths : selectedPaths;
    const targetVideos = snapshot ? snapshot.targetVideos : selectedVideos;
    if (!targetGame.trim()) return;
    setBulkError(null);
    setSaving(true);
    try {
      await SetVideoGames(
        [...targetPaths],
        targetGame,
        targetEvent,
        targetGameMode,
        { ...targetCustomVars },
      );
      if (targetGame) addRecentTag(targetGame);

      const cfg = await LoadConfig();
      setTagPlaylists(cfg.tag_playlists || {});

      // Don't clear state — keep selection visible so user sees it applied
      // Rescan first so backend calculates sequential episodes & titles for the new tag
      const rescanResult = await onRescanOnly();
      const updatedVideos =
        Array.isArray(rescanResult) && rescanResult.length > 0
          ? rescanResult
          : await GetVideosFromFolders(cfg.folders || []);

      await Promise.allSettled(
        targetPaths.map((p) => {
          const vid =
            updatedVideos.find((v) => v.path === p) ||
            targetVideos.find((v) => v.path === p);
          const ep = resolveVideoEpisode(undefined, vid?.episode, vid?.youtubeTitle);
          return generateAndSaveTagThumbnail({
            videoPath: p,
            tag: targetGame,
            episodeNumber: ep,
            overwrite: true,
          });
        }),
      );
    } catch (e) {
      setBulkError(getErrorMessage(e, "Failed to save tags"));
      console.error("Failed to save tags", e);
    } finally {
      setSaving(false);
    }
  };

  const commitSavePlaylist = async (
    pId: string,
    pTitle: string,
    targetPaths: readonly string[] = selectedPaths,
  ) => {
    setBulkError(null);
    setSavingPlaylist(true);
    try {
      await SetVideosPlaylist([...targetPaths], pId, pTitle);
      setSelectedPlaylistTitle(pTitle);
      setSelectedPlaylistId(pId);
      setPlaylistSearch("");
      setIsDropdownOpen(false);
      setCreatingNew(false);
      // Rescan to update video data but keep selection so user can queue right after
      await onRescanOnly();
    } catch (e) {
      setBulkError(getErrorMessage(e, "Failed to save playlist"));
      console.error("Failed to save playlist bulk", e);
    } finally {
      setSavingPlaylist(false);
    }
  };

  const handleSavePlaylist = async (pId: string, pTitle: string) => {
    if (savingPlaylist) return;
    if (selectedPaths.length > 1) {
      setIsDropdownOpen(false);
      setCreatingNew(false);
      setBulkError(null);
      setPendingChange({ kind: "playlist", selectionKey, targetPaths: [...selectedPaths], targetVideos: selectedVideos.map((v) => ({ ...v })), mode: "existing", playlistId: pId, playlistTitle: pTitle });
      return;
    }
    await commitSavePlaylist(pId, pTitle, selectedPaths);
  };

  const commitCreateNewPlaylist = async (
    title: string,
    targetPaths: readonly string[] = selectedPaths,
  ) => {
    setBulkError(null);
    setCreatingNewLoading(true);
    try {
      // Use GetOrCreatePlaylist to avoid duplicate playlists with the same name
      const newId = await GetOrCreatePlaylist(
        title,
        "",
        useAppStore.getState().defaultPlaylistPrivacy,
      );
      if (newId) {
        await commitSavePlaylist(newId, title, targetPaths);
        setNewPlaylistTitle("");
        setCreatingNew(false);
      }
    } catch (e) {
      setBulkError(getErrorMessage(e, "Failed to create or assign playlist"));
      console.error("Failed to get or create playlist", e);
    } finally {
      setCreatingNewLoading(false);
    }
  };

  const handleCreateNewPlaylist = async () => {
    const title = newPlaylistTitle.trim();
    if (!title || creatingNewLoading) return;
    if (selectedPaths.length > 1) {
      setIsDropdownOpen(false);
      setCreatingNew(false);
      setBulkError(null);
      setPendingChange({ kind: "playlist", selectionKey, targetPaths: [...selectedPaths], targetVideos: selectedVideos.map((v) => ({ ...v })), mode: "create", playlistId: "", playlistTitle: title });
      return;
    }
    await commitCreateNewPlaylist(title, selectedPaths);
  };

  const handleCancelPending = () => {
    setPendingChange(null);
    setBulkError(null);
  };

  const handleConfirmPending = async () => {
    if (applyingPendingRef.current || !pendingChange) return;

    const snapshot = pendingChange;
    const validationError = validatePendingChange(snapshot, selectionKey, selectedPaths);
    if (validationError) {
      setPendingChange(null);
      setBulkError(validationError);
      return;
    }

    applyingPendingRef.current = true;
    setPendingChange(null);
    setBulkError(null);

    try {
      if (snapshot.kind === "tag") {
        if (needsTagPlaylistModal(snapshot, tagPlaylists)) {
          pendingSaveAfterTagModalRef.current = true;
          tagSavedDuringModalRef.current = false;
          pendingSaveSnapshotRef.current = snapshot;
          setPendingTagForModal(snapshot.game);
          return;
        }
        await performSave(snapshot);
      } else if (snapshot.kind === "playlist") {
        if (snapshot.mode === "create") {
          await commitCreateNewPlaylist(snapshot.playlistTitle, snapshot.targetPaths);
        } else {
          await commitSavePlaylist(snapshot.playlistId, snapshot.playlistTitle, snapshot.targetPaths);
        }
      } else {
        await commitContentTypeChange(snapshot.value, snapshot.targetPaths);
      }
    } finally {
      applyingPendingRef.current = false;
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    try {
      await DeleteFiles(selectedPaths);
      onFilesDeleted();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      alert(msg || "Failed to delete files");
      console.error("Failed to delete files", e);
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleAddAllToQueue = () => {
    if (selectedVideos.length === 0) return;
    const first = selectedVideos[0];
    const rest = selectedVideos.slice(1).sort((a, b) => a.modTime - b.modTime);
    const orderedVideos = [first, ...rest];

    const items: QueueItem[] = orderedVideos
      .filter((v) => !v.youtubeId)
      .map((v) => ({
        id: crypto.randomUUID(),
        videoPath: v.path,
        videoName: v.name,
        size: v.size,
        title:
          v.youtubeTitle ||
          generateYouTubeTitle(
            v.name,
            v.game,
            v.episode,
            v.game ? profiles[v.game] : undefined,
            v.event,
            v.gameMode,
            v.customVars,
          ),
        description: v.description || "",
        privacy:
          (v.privacy as "public" | "unlisted" | "private") ||
          useAppStore.getState().defaultVideoPrivacy,
        status: "pending" as const,
        progress: 0,
        // Use the freshly-set playlist ID if the user just applied one via the bar,
        // otherwise fall back to what is stored in the video file metadata.
        playlistId: selectedPlaylistId || v.playlistId || "",
        gameTag: v.game || "",
        episode: v.episode || 0,
      }));

    if (items.length === 0) return;
    onAddToQueue(items);
    onClearSelection();
  };

  // Only count videos that haven't been uploaded yet for the queue button
  const uploadableCount = selectedVideos.filter((v) => !v.youtubeId).length;

  const pendingNeedsTagModal = needsTagPlaylistModal(pendingChange, tagPlaylists);
  const isBusy = saving || savingPlaylist || savingContentType || creatingNewLoading;

  return (
    <div className="w-full bg-elevated border-b border-border-medium z-40 shrink-0 animate-fadeIn motion-reduce:animate-none">
      <div className="desktop-frame py-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* Left: selection count + clear */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-[6px] bg-accent/15 border border-accent/30 text-xs font-semibold text-accent tabular-nums whitespace-nowrap">
            <CheckSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{selectedPaths.length} selected</span>
          </div>
          <Tooltip label="Clear current selection">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onClearSelection}
            >
              <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Clear
            </button>
          </Tooltip>
        </div>

        {/* Middle: grouped metadata editing controls (tag, playlist, content type) */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 flex-1 min-w-0">
          {/* Tag & profile action */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            <Gamepad2
              className="w-3.5 h-3.5 text-text-muted shrink-0"
              aria-hidden="true"
            />
            <select
              aria-label="Game profile"
              className="control-sm w-[128px] max-w-full min-w-0 truncate cursor-pointer"
              value={selectedProfileTag}
              onChange={(e) => {
                const tag = e.target.value;
                setSelectedProfileTag(tag);
                if (tag) {
                  setGame(tag); // Auto-fill the game tag
                } else {
                  setGame(""); // Clear it so they can type
                }
              }}
              disabled={saving}
            >
              <option value="">Singleplayer</option>
              {Object.keys(profiles).map((pTag) => (
                <option key={pTag} value={pTag}>
                  {pTag}
                </option>
              ))}
            </select>

            <TagInput
              value={game}
              onChange={setGame}
              onEnter={handleSave}
              disabled={saving || selectedProfileTag !== ""}
              className={`control-sm w-[144px] max-w-full min-w-0 ${selectedProfileTag !== "" ? "opacity-50 cursor-not-allowed" : ""}`}
              placeholder="Game Tag"
            />

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleSave}
              disabled={saving || !game.trim()}
            >
              {saving ? "Saving..." : "Apply"}
            </button>

            {hasTaggedVideos && (
              <Tooltip label="Remove game tag from selected videos">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm hover:enabled:text-destructive hover:enabled:border-destructive/40"
                  onClick={handleClearTag}
                  disabled={saving}
                >
                  Remove Tag
                </button>
              </Tooltip>
            )}

            {/* When the current tag has playlist=none (user skipped), offer a quick way to re-link */}
            {game.trim() && tagPlaylists[game.trim()] === "none" && (
              <Tooltip label={`"${game}" has no linked playlist. Click to link one.`}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm max-w-[140px] truncate"
                  onClick={() => {
                    pendingSaveAfterTagModalRef.current = false;
                    tagSavedDuringModalRef.current = false;
                    setPendingTagForModal(game.trim());
                  }}
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Link playlist
                </button>
              </Tooltip>
            )}
          </div>

          <div className="hidden xl:block w-px h-5 bg-border-subtle shrink-0" />

          <BulkPlaylistPicker
            playlists={playlists}
            defaultSearch={defaultSearch}
            playlistSearch={playlistSearch}
            selectedPlaylistTitle={selectedPlaylistTitle}
            isDropdownOpen={isDropdownOpen}
            savingPlaylist={savingPlaylist}
            creatingNew={creatingNew}
            newPlaylistTitle={newPlaylistTitle}
            creatingNewLoading={creatingNewLoading}
            onPlaylistSearchChange={setPlaylistSearch}
            onDropdownOpenChange={setIsDropdownOpen}
            onClearSelectedPlaylist={() => {
              setSelectedPlaylistTitle("");
              setPlaylistSearch("");
            }}
            onSelectPlaylist={handleSavePlaylist}
            onCreatingNewChange={setCreatingNew}
            onNewPlaylistTitleChange={setNewPlaylistTitle}
            onCreateNewPlaylist={handleCreateNewPlaylist}
          />

          <div className="hidden xl:block w-px h-5 bg-border-subtle shrink-0" />

          {/* Content Type override */}
          <div className="flex items-center gap-1.5 shrink-0 max-w-full">
            <label
              htmlFor={contentTypeSelectId}
              className="text-xs text-text-secondary font-medium whitespace-nowrap"
            >
              Type:
            </label>
            <select
              id={contentTypeSelectId}
              className="control-sm cursor-pointer"
              value={
                pendingChange?.kind === "contentType"
                  ? pendingChange.value
                  : contentTypeOverride
              }
              onChange={(e) => handleContentTypeChange(e.target.value)}
              disabled={savingContentType}
              aria-label="Content type override"
            >
              <option value="auto">Auto</option>
              <option value="vod">Force VOD</option>
              <option value="clip">Force Clip</option>
            </select>
          </div>
        </div>

        {/* Right: batch actions + isolated destructive local action */}
        <div className="flex flex-wrap items-center gap-2 ml-auto shrink-0 max-w-full">
          {/* Routine batch buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
            {uploadableCount > 0 && (
              <Tooltip
                label={`Add ${uploadableCount} video${uploadableCount > 1 ? "s" : ""} to upload queue`}
              >
                <button
                  type="button"
                  className="btn btn-ghost btn-sm tabular-nums"
                  onClick={handleAddAllToQueue}
                >
                  <CloudUpload className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Queue {uploadableCount}
                </button>
              </Tooltip>
            )}

            <Tooltip
              label={`Export ${selectedVideos.length} video${selectedVideos.length > 1 ? "s" : ""} to folder`}
            >
              <button
                type="button"
                className="btn btn-ghost btn-sm tabular-nums"
                onClick={() => setExportModalOpen(true)}
              >
                <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                Export {selectedVideos.length}
              </button>
            </Tooltip>

            {canBatchThumbnails && (
              <Tooltip
                label={`Update YouTube thumbnails for ${ytVideosWithTag.length} video${ytVideosWithTag.length > 1 ? "s" : ""}`}
              >
                <button
                  type="button"
                  className="btn btn-ghost btn-sm tabular-nums"
                  onClick={() => setThumbnailModalOpen(true)}
                >
                  <ImageIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Thumbnails ({ytVideosWithTag.length})
                </button>
              </Tooltip>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pl-3 border-l border-border-subtle shrink-0 max-w-full">
            {confirmDelete ? (
              <div
                role="group"
                aria-label="Confirm local deletion"
                className="flex flex-wrap items-center gap-2 min-w-0 max-w-full"
              >
                <span className="text-xs text-destructive font-medium tabular-nums">
                  Delete {selectedPaths.length} local{" "}
                  {selectedPaths.length === 1 ? "file" : "files"}? YouTube copies
                  stay online.
                </span>
                <button
                  type="button"
                  className="btn btn-danger btn-sm shrink-0"
                  onClick={handleDelete}
                  disabled={deleting}
                >
                  {deleting ? "Deleting..." : "Confirm Delete"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm shrink-0"
                  onClick={() => setConfirmDelete(false)}
                  disabled={deleting}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <Tooltip label="Delete selected local files from disk (keeps YouTube copies)">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm hover:enabled:text-destructive hover:enabled:border-destructive/40 hover:enabled:bg-destructive/10"
                  onClick={handleDelete}
                >
                  <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Delete
                </button>
              </Tooltip>
            )}
          </div>
        </div>
      </div>

      {pendingChange && (
        <BulkMetadataReviewPanel
          pending={pendingChange}
          needsTagModal={pendingNeedsTagModal}
          busy={isBusy}
          onConfirm={handleConfirmPending}
          onCancel={handleCancelPending}
        />
      )}

      {bulkError && (
        <BulkErrorBanner
          message={bulkError}
          onDismiss={() => setBulkError(null)}
        />
      )}

      {exportModalOpen && (
        <ExportModal
          open={exportModalOpen}
          selectedVideos={selectedVideos}
          profiles={profiles}
          titleSeparator={titleSeparator}
          onClose={() => setExportModalOpen(false)}
        />
      )}

      {pendingTagForModal && (
        <TagPlaylistModal
          tag={pendingTagForModal}
          onClose={() => {
            setPendingTagForModal(null);
            if (pendingSaveAfterTagModalRef.current) {
              const shouldSave = tagSavedDuringModalRef.current;
              const snapshot = pendingSaveSnapshotRef.current ?? undefined;
              pendingSaveAfterTagModalRef.current = false;
              tagSavedDuringModalRef.current = false;
              pendingSaveSnapshotRef.current = null;
              if (shouldSave) {
                performSave(snapshot);
              }
            }
          }}
          onSaved={() => {
            tagSavedDuringModalRef.current = true;
            // Reload tag_playlists so the "Link playlist" indicator refreshes
            LoadConfig()
              .then((cfg) => setTagPlaylists(cfg.tag_playlists || {}))
              .catch(() => {});
          }}
        />
      )}

      {thumbnailModalOpen && (
        <BulkThumbnailModal
          isOpen={thumbnailModalOpen}
          onClose={() => setThumbnailModalOpen(false)}
          tag={commonTag}
          videos={ytVideosWithTag}
          onCompleted={onRescanOnly}
        />
      )}
    </div>
  );
}
