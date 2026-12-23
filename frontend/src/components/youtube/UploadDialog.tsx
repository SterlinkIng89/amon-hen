import React, { useState, useEffect, useRef, useId } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CloudUpload,
  EyeOff,
  Globe,
  Info,
  ListPlus,
  ListVideo,
  Loader2,
  Lock,
  Search,
  X,
} from "lucide-react";
import { VideoFile, YTPlaylist, GameProfile, PlaylistPrivacy } from "../../types";
import {
  generateYouTubeTitle,
  hasUnfilledPlaceholders,
} from "../../utils/videoUtils";
import { useAppStore } from "../../store/useAppStore";
import { QueueItem } from "./UploadQueue";
import { Tooltip } from "../ui/Tooltip";
import {
  GetChannelPlaylists,
  GetOrCreatePlaylist,
  LoadConfig,
} from "../../../wailsjs/go/backend/App";
import { useQuotaStatus } from "../../hooks/useQuotaStatus";
import {
  estimateUploadCost,
  uploadsRemaining,
  formatCountdown,
  formatResetClock,
  canAfford,
} from "../../utils/quotaStatus";

export interface UploadOptions {
  title: string;
  description: string;
  privacy: PlaylistPrivacy;
  playlistId?: string;
}

interface Props {
  video: VideoFile;
  /** Current status of this file in the queue, if any */
  queueStatus?: QueueItem["status"];
  gameProfiles?: Record<string, GameProfile>;
  onClose: () => void;
  onUploadNow: (opts: UploadOptions) => void;
  onAddToQueue: (opts: UploadOptions) => void;
}

export default function UploadDialog({
  video,
  queueStatus,
  gameProfiles,
  onClose,
  onUploadNow,
  onAddToQueue,
}: Props) {
  const headingId = useId();
  const titleInputId = useId();
  const descriptionInputId = useId();
  const playlistInputId = useId();
  const playlistCreateInputId = useId();
  const playlistListboxId = useId();
  const privacyLabelId = useId();

  const playlistContainerRef = useRef<HTMLDivElement | null>(null);
  const playlistInputRef = useRef<HTMLInputElement | null>(null);
  const playlistCreateInputRef = useRef<HTMLInputElement | null>(null);
  const toggleCreateBtnRef = useRef<HTMLButtonElement | null>(null);
  const skipNextFocusOpenRef = useRef(false);
  const submittedRef = useRef(false);

  // Block uploading the same file while it is already active
  const isAlreadyActive =
    queueStatus === "pending" ||
    queueStatus === "uploading" ||
    queueStatus === "processing";
  const [title, setTitle] = useState(
    video.youtubeTitle ||
      generateYouTubeTitle(
        video.name,
        video.game,
        video.episode,
        gameProfiles && video.game ? gameProfiles[video.game] : undefined,
        video.event,
        video.gameMode,
        video.customVars,
        video.modTime,
      ),
  );
  const [description, setDescription] = useState(
    video.description || useAppStore.getState().defaultVideoDescription || "",
  );
  const [privacy, setPrivacy] = useState<PlaylistPrivacy>(
    (video.privacy as PlaylistPrivacy) ||
      useAppStore.getState().defaultVideoPrivacy,
  );
  const [playlistId, setPlaylistId] = useState(video.playlistId || "");
  const [playlists, setPlaylists] = useState<YTPlaylist[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [playlistSearch, setPlaylistSearch] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [activePlaylistIndex, setActivePlaylistIndex] = useState(-1);
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);
  const [playlistError, setPlaylistError] = useState("");

  const [profiles, setProfiles] = useState<Record<string, GameProfile>>(
    gameProfiles || {},
  );

  const { status: quotaStatus, msUntilReset } = useQuotaStatus();
  const estimatedCost = estimateUploadCost({
    hasPlaylist: Boolean(playlistId),
    hasThumbnail: false,
  });
  const hasEnoughQuota = quotaStatus
    ? canAfford(quotaStatus.remaining, estimatedCost)
    : true;

  useEffect(() => {
    if (gameProfiles) {
      setProfiles(gameProfiles);
    } else {
      LoadConfig()
        .then((cfg) => {
          if (cfg.game_profiles) setProfiles(cfg.game_profiles);
        })
        .catch(() => {});
    }
  }, [gameProfiles]);

  useEffect(() => {
    if (!video.youtubeTitle && video.game && profiles[video.game]) {
      setTitle(
        generateYouTubeTitle(
          video.name,
          video.game,
          video.episode,
          profiles[video.game],
          video.event,
          video.gameMode,
          video.customVars,
        ),
      );
    }
  }, [profiles, video]);

  const refreshPlaylists = () =>
    GetChannelPlaylists("recent")
      .then((list) => setPlaylists(Array.isArray(list) ? list : []))
      .catch(() => {});

  useEffect(() => {
    refreshPlaylists();
  }, []);

  useEffect(() => {
    if (playlistId && playlists.length > 0) {
      const p = playlists.find((item) => item.id === playlistId);
      if (p) setPlaylistSearch(p.title);
    }
  }, [playlists, playlistId]);

  useEffect(() => {
    if (!isDropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        playlistContainerRef.current &&
        !playlistContainerRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
        setActivePlaylistIndex(-1);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isDropdownOpen]);

  useEffect(() => {
    const handleDialogEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isDropdownOpen && !isCreating) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleDialogEscape);
    return () => document.removeEventListener("keydown", handleDialogEscape);
  }, [isDropdownOpen, isCreating, onClose]);

  const filteredPlaylists = playlists.filter((p) =>
    p.title.toLowerCase().includes(playlistSearch.toLowerCase()),
  );

  const clampedActivePlaylistIndex =
    isDropdownOpen && filteredPlaylists.length > 0 && activePlaylistIndex >= 0
      ? Math.min(activePlaylistIndex, filteredPlaylists.length - 1)
      : -1;

  const returnFocusToPlaylistInput = () => {
    const input = playlistInputRef.current;
    if (!input) return;
    if (document.activeElement !== input) {
      skipNextFocusOpenRef.current = true;
      input.focus();
    }
  };

  const handleSelectPlaylist = (playlist: YTPlaylist) => {
    setPlaylistId(playlist.id);
    setPlaylistSearch(playlist.title);
    setIsDropdownOpen(false);
    setActivePlaylistIndex(-1);
    returnFocusToPlaylistInput();
  };

  const handleCreatePlaylist = async () => {
    const trimmed = newPlaylistTitle.trim();
    if (!trimmed || isCreatingPlaylist) return;
    setIsCreatingPlaylist(true);
    setPlaylistError("");
    try {
      const id = await GetOrCreatePlaylist(trimmed, "", privacy);
      // Refresh from DB — the backend already persisted the playlist row
      await refreshPlaylists();
      setNewPlaylistTitle("");
      setIsCreating(false);
      setPlaylistId(id);
      setPlaylistSearch(trimmed);
      requestAnimationFrame(returnFocusToPlaylistInput);
    } catch (e: unknown) {
      setPlaylistError(
        e instanceof Error
          ? e.message
          : String(e ?? "Failed to get or create playlist"),
      );
    } finally {
      setIsCreatingPlaylist(false);
    }
  };

  const handlePlaylistKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const count = filteredPlaylists.length;
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (!isDropdownOpen) {
        setIsDropdownOpen(true);
        setActivePlaylistIndex(count > 0 ? (step === 1 ? 0 : count - 1) : -1);
      } else if (count > 0) {
        setActivePlaylistIndex((prev) => {
          if (prev < 0) return step === 1 ? 0 : count - 1;
          return (prev + step + count) % count;
        });
      }
      return;
    }
    if (
      event.key === "Enter" &&
      isDropdownOpen &&
      clampedActivePlaylistIndex >= 0
    ) {
      const selected = filteredPlaylists[clampedActivePlaylistIndex];
      if (selected) {
        event.preventDefault();
        handleSelectPlaylist(selected);
      }
      return;
    }
    if (event.key === "Escape" && isDropdownOpen) {
      event.preventDefault();
      event.stopPropagation();
      setIsDropdownOpen(false);
      setActivePlaylistIndex(-1);
    }
  };

  const opts = (): UploadOptions => ({
    title,
    description,
    privacy,
    playlistId,
  });

  const handleAddToQueue = () => {
    if (isAlreadyActive || submittedRef.current) return;
    submittedRef.current = true;
    onAddToQueue(opts());
    onClose();
  };

  const handleUploadNow = () => {
    if (!title.trim() || isAlreadyActive || submittedRef.current) return;
    submittedRef.current = true;
    onUploadNow(opts());
    onClose();
  };

  const activePlaylistOptionId =
    clampedActivePlaylistIndex >= 0 &&
    filteredPlaylists[clampedActivePlaylistIndex]
      ? `${playlistListboxId}-option-${filteredPlaylists[clampedActivePlaylistIndex].id}`
      : undefined;

  const hasPlaceholders = hasUnfilledPlaceholders(
    video,
    video.game ? profiles[video.game] : undefined,
  );

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-fadeIn motion-reduce:animate-none"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="flex max-h-full w-full max-w-[540px] flex-col overflow-hidden rounded-md border border-border-subtle bg-card shadow-sm animate-slideUp motion-reduce:animate-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-surface px-4 py-3">
          <h3
            id={headingId}
            className="m-0 text-base font-semibold leading-tight tracking-tight text-text-primary truncate"
          >
            Upload to YouTube
          </h3>
          <Tooltip label="Close dialog">
            <button
              type="button"
              aria-label="Close upload dialog"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm text-text-secondary transition-colors duration-150 motion-reduce:transition-none hover:bg-card hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          <div className="flex flex-col gap-4 p-4 sm:p-5">
            <p
              className="m-0 break-all rounded-sm border border-border-subtle bg-elevated px-2.5 py-2 font-mono text-xs text-text-secondary"
              title={video.name}
            >
              {video.name}
            </p>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={titleInputId}
                  className="text-xs font-semibold text-text-secondary"
                >
                  Title
                </label>
                <span className="text-xs font-medium text-text-muted tabular-nums">
                  {title.length}/100
                </span>
              </div>
              <input
                id={titleInputId}
                className="w-full rounded-sm border border-border-subtle bg-elevated px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Video title"
                maxLength={100}
              />
              <span className="text-xs text-text-muted">
                Pattern: <em>Game - YYYY MM DD - Ep#</em>
              </span>
              {hasPlaceholders && (
                <div
                  role="alert"
                  className="mt-0.5 flex items-start gap-2 rounded-sm border border-warning/30 bg-warning/10 px-2.5 py-2 text-xs text-warning"
                >
                  <AlertTriangle
                    size={14}
                    className="mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    This title contains unfilled placeholder variables from its
                    game profile.
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={descriptionInputId}
                  className="text-xs font-semibold text-text-secondary"
                >
                  Description
                </label>
                <span className="text-xs font-medium text-text-muted tabular-nums">
                  {description.length}/5000
                </span>
              </div>
              <textarea
                id={descriptionInputId}
                className="min-h-[84px] w-full resize-y rounded-sm border border-border-subtle bg-elevated px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional description..."
                rows={3}
                maxLength={5000}
              />
            </div>

            <div ref={playlistContainerRef} className="flex flex-col gap-1.5 relative">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={isCreating ? playlistCreateInputId : playlistInputId}
                  className="text-xs font-semibold text-text-secondary"
                >
                  Add to Playlist (Optional)
                </label>
                <button
                  ref={toggleCreateBtnRef}
                  type="button"
                  className="btn btn-ghost btn-sm shrink-0"
                  onClick={() => {
                    if (isCreating) {
                      setIsCreating(false);
                      setPlaylistError("");
                      requestAnimationFrame(returnFocusToPlaylistInput);
                    } else {
                      setIsDropdownOpen(false);
                      setActivePlaylistIndex(-1);
                      setPlaylistError("");
                      setIsCreating(true);
                      requestAnimationFrame(() =>
                        playlistCreateInputRef.current?.focus(),
                      );
                    }
                  }}
                >
                  {isCreating ? "Cancel" : "+ Get or create"}
                </button>
              </div>

              {isCreating ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex gap-2 min-w-0">
                    <input
                      ref={playlistCreateInputRef}
                      id={playlistCreateInputId}
                      className="flex-1 min-w-0 rounded-sm border border-border-subtle bg-elevated px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                      type="text"
                      value={newPlaylistTitle}
                      onChange={(e) => setNewPlaylistTitle(e.target.value)}
                      placeholder="Playlist name..."
                      autoFocus
                      disabled={isCreatingPlaylist}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleCreatePlaylist();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setIsCreating(false);
                          setPlaylistError("");
                          requestAnimationFrame(() =>
                            toggleCreateBtnRef.current?.focus(),
                          );
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary shrink-0 min-w-[96px]"
                      onClick={() => void handleCreatePlaylist()}
                      disabled={!newPlaylistTitle.trim() || isCreatingPlaylist}
                    >
                      {isCreatingPlaylist ? (
                        <Loader2
                          size={16}
                          className="animate-spin motion-reduce:animate-none"
                          aria-hidden="true"
                        />
                      ) : (
                        "Get or create"
                      )}
                    </button>
                  </div>
                  <span className="text-xs text-text-muted">
                    If a playlist with this name already exists on your channel,
                    it will be reused.
                  </span>
                  {playlistError && (
                    <div
                      role="alert"
                      className="flex items-start gap-1.5 rounded-sm border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
                    >
                      <AlertCircle
                        size={14}
                        className="mt-0.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="break-words min-w-0">
                        {playlistError}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="relative">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
                    aria-hidden="true"
                  />
                  <input
                    ref={playlistInputRef}
                    id={playlistInputId}
                    role="combobox"
                    aria-expanded={isDropdownOpen}
                    aria-controls={playlistListboxId}
                    aria-activedescendant={activePlaylistOptionId}
                    aria-autocomplete="list"
                    autoComplete="off"
                    className="w-full rounded-sm border border-border-subtle bg-elevated pl-9 pr-9 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                    type="text"
                    value={playlistSearch}
                    onChange={(e) => {
                      setPlaylistSearch(e.target.value);
                      setIsDropdownOpen(true);
                      setActivePlaylistIndex(0);
                      if (!e.target.value) setPlaylistId("");
                    }}
                    onFocus={() => {
                      if (skipNextFocusOpenRef.current) {
                        skipNextFocusOpenRef.current = false;
                        return;
                      }
                      setIsDropdownOpen(true);
                    }}
                    onKeyDown={handlePlaylistKeyDown}
                    placeholder={
                      playlistId
                        ? playlists.find((p) => p.id === playlistId)?.title
                        : "Search or select playlist..."
                    }
                  />
                  {(playlistId || playlistSearch) && (
                    <Tooltip label="Clear playlist">
                      <button
                        type="button"
                        aria-label="Clear selected playlist"
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-text-muted transition-colors duration-150 motion-reduce:transition-none hover:bg-card hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => {
                          setPlaylistId("");
                          setPlaylistSearch("");
                          setActivePlaylistIndex(-1);
                          playlistInputRef.current?.focus();
                        }}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </Tooltip>
                  )}

                  {isDropdownOpen && (
                    <div
                      id={playlistListboxId}
                      role="listbox"
                      aria-label="Available playlists"
                      className="mt-1.5 max-h-[min(12rem,30vh)] overflow-y-auto rounded-md border border-border-medium bg-card shadow-sm custom-scrollbar"
                    >
                      {filteredPlaylists.map((p, index) => {
                        const isSelected = playlistId === p.id;
                        const isHighlighted =
                          index === clampedActivePlaylistIndex;
                        return (
                          <button
                            id={`${playlistListboxId}-option-${p.id}`}
                            role="option"
                            aria-selected={isSelected || isHighlighted}
                            type="button"
                            key={p.id}
                            className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors duration-150 motion-reduce:transition-none ${
                              isHighlighted
                                ? "bg-accent/15 text-accent"
                                : isSelected
                                  ? "bg-accent/10 text-accent"
                                  : "text-text-primary hover:bg-accent/10"
                            }`}
                            onMouseEnter={() => setActivePlaylistIndex(index)}
                            onClick={() => handleSelectPlaylist(p)}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <ListVideo
                                size={14}
                                className={`shrink-0 ${
                                  isSelected || isHighlighted
                                    ? "text-accent"
                                    : "text-text-muted"
                                }`}
                                aria-hidden="true"
                              />
                              <span className="truncate text-xs font-medium">
                                {p.title}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="whitespace-nowrap text-xs text-text-muted tabular-nums">
                                {p.videoCount} videos
                              </span>
                              {isSelected && (
                                <Check
                                  size={14}
                                  className="shrink-0 text-accent"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                          </button>
                        );
                      })}
                      {filteredPlaylists.length === 0 && (
                        <div className="flex flex-col items-center gap-2 p-3 text-center text-xs text-text-muted">
                          <span>
                            {playlistSearch.trim()
                              ? `No playlists match "${playlistSearch.trim()}"`
                              : "No playlists found"}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <span
                id={privacyLabelId}
                className="text-xs font-semibold text-text-secondary"
              >
                Privacy
              </span>
              <div
                role="group"
                aria-labelledby={privacyLabelId}
                className="grid grid-cols-3 gap-2"
              >
                {(["public", "unlisted", "private"] as const).map((p) => {
                  const isActive = privacy === p;
                  return (
                    <button
                      type="button"
                      key={p}
                      aria-pressed={isActive}
                      className={`flex flex-col items-center justify-center gap-1.5 rounded-sm border py-2.5 px-2 text-xs font-semibold cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        isActive
                          ? "bg-accent border-accent text-accent-foreground"
                          : "bg-elevated border-border-subtle text-text-secondary hover:bg-card hover:border-border-medium hover:text-text-primary"
                      }`}
                      onClick={() => setPrivacy(p)}
                    >
                      {p === "public" && (
                        <Globe size={14} aria-hidden="true" />
                      )}
                      {p === "unlisted" && (
                        <EyeOff size={14} aria-hidden="true" />
                      )}
                      {p === "private" && (
                        <Lock size={14} aria-hidden="true" />
                      )}
                      <span>{p.charAt(0).toUpperCase() + p.slice(1)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {(isAlreadyActive || quotaStatus) && (
          <div className="flex max-h-[30%] shrink-0 flex-col gap-2 overflow-y-auto border-t border-border-subtle bg-surface px-4 py-2.5 custom-scrollbar">
            {isAlreadyActive && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-sm border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
              >
                <AlertTriangle
                  size={14}
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="font-semibold">
                    {queueStatus === "uploading"
                      ? "Upload already in progress"
                      : "Already in queue"}
                  </span>
                  <span className="text-warning/80">
                    This file is{" "}
                    {queueStatus === "uploading"
                      ? "currently being uploaded"
                      : "already waiting in the queue"}
                    . Remove it from the queue first to avoid duplicates.
                  </span>
                </div>
              </div>
            )}

            {quotaStatus &&
              (hasEnoughQuota ? (
                <div className="flex items-start gap-2 rounded-sm border border-border-subtle bg-elevated px-3 py-2 text-xs text-text-secondary">
                  <Info
                    size={14}
                    className="mt-0.5 shrink-0 text-info"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 break-words tabular-nums">
                    This upload costs about{" "}
                    <span className="font-semibold text-text-primary">
                      {estimatedCost.toLocaleString()} units
                    </span>
                    . You have{" "}
                    <span className="font-semibold text-text-primary">
                      {quotaStatus.remaining.toLocaleString()} left
                    </span>{" "}
                    ({uploadsRemaining(quotaStatus.remaining, estimatedCost)}{" "}
                    uploads).
                  </span>
                </div>
              ) : (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-sm border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
                >
                  <AlertTriangle
                    size={14}
                    className="mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 break-words tabular-nums">
                    Not enough quota: needs {estimatedCost.toLocaleString()},
                    you have {quotaStatus.remaining.toLocaleString()}. Resets in{" "}
                    {formatCountdown(msUntilReset)} (at{" "}
                    {formatResetClock(quotaStatus.resetsAt)}).
                  </span>
                </div>
              ))}
          </div>
        )}

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border-subtle bg-surface px-4 py-3">
          <span className="text-xs text-text-muted">
            Queue saves for later - Upload starts now
          </span>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 ml-auto">
            <Tooltip label="Add to queue without starting now">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isAlreadyActive}
                onClick={handleAddToQueue}
              >
                <ListPlus size={16} aria-hidden="true" />
                Add to Queue
              </button>
            </Tooltip>
            <Tooltip
              label={
                hasEnoughQuota
                  ? "Start uploading immediately"
                  : "Start upload despite low quota"
              }
            >
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleUploadNow}
                disabled={!title.trim() || isAlreadyActive}
              >
                <CloudUpload size={16} aria-hidden="true" />
                {hasEnoughQuota ? "Upload Now" : "Upload anyway"}
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
}
