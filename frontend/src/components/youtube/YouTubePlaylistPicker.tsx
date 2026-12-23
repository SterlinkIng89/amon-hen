import React, { useState, useEffect, useRef, useId } from "react";
import { AlertCircle, ListVideo, Loader2, Search, X } from "lucide-react";
import { YTPlaylist } from "../../types";
import { Tooltip } from "../ui/Tooltip";
import {
  GetChannelPlaylists,
  AddVideoToPlaylist,
  GetOrCreatePlaylist,
} from "../../../wailsjs/go/backend/App";

interface YouTubePlaylistPickerProps {
  readonly videoId: string;
  readonly playlistTitle?: string;
  readonly defaultPrivacy?: string;
  readonly onPlaylistAdded?: () => void;
}

export default function YouTubePlaylistPicker({
  videoId,
  playlistTitle,
  defaultPrivacy,
  onPlaylistAdded,
}: YouTubePlaylistPickerProps) {
  const inputId = useId();
  const listboxId = useId();
  const createInputId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toggleCreateBtnRef = useRef<HTMLButtonElement | null>(null);
  const newPlaylistInputRef = useRef<HTMLInputElement | null>(null);
  const skipNextFocusOpenRef = useRef(false);

  const [playlists, setPlaylists] = useState<YTPlaylist[]>([]);
  const [playlistSearch, setPlaylistSearch] = useState("");
  const [isPlaylistDropdownOpen, setIsPlaylistDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [isCreatingPlaylistLoading, setIsCreatingPlaylistLoading] = useState(false);
  const [isAddingPlaylist, setIsAddingPlaylist] = useState(false);
  const [playlistCreateError, setPlaylistCreateError] = useState("");
  const [playlistActionError, setPlaylistActionError] = useState("");

  const refreshPlaylists = () => {
    GetChannelPlaylists("recent")
      .then((list) => setPlaylists(Array.isArray(list) ? list : []))
      .catch(() => {});
  };

  useEffect(() => {
    refreshPlaylists();
  }, []);

  useEffect(() => {
    if (!isPlaylistDropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsPlaylistDropdownOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isPlaylistDropdownOpen]);

  const filteredPlaylists = playlists.filter((p) =>
    p.title.toLowerCase().includes(playlistSearch.toLowerCase()),
  );

  const clampedActiveIndex =
    isPlaylistDropdownOpen && filteredPlaylists.length > 0 && activeIndex >= 0
      ? Math.min(activeIndex, filteredPlaylists.length - 1)
      : -1;

  const returnFocusToSearch = () => {
    const input = searchInputRef.current;
    if (!input) return;
    if (document.activeElement !== input) {
      skipNextFocusOpenRef.current = true;
      input.focus();
    }
  };

  const handleAddToPlaylist = async (playlistId: string) => {
    if (isAddingPlaylist) return;
    setIsAddingPlaylist(true);
    setPlaylistActionError("");
    try {
      await AddVideoToPlaylist(playlistId, videoId);
      setIsPlaylistDropdownOpen(false);
      setActiveIndex(-1);
      setPlaylistSearch("");
      onPlaylistAdded?.();
      refreshPlaylists();
      returnFocusToSearch();
    } catch (e: unknown) {
      console.error("Failed to add video to playlist:", e);
      setPlaylistActionError(
        e instanceof Error ? e.message : String(e ?? "Failed to add video to playlist"),
      );
    } finally {
      setIsAddingPlaylist(false);
    }
  };

  const handleCreatePlaylist = async () => {
    const trimmed = newPlaylistTitle.trim();
    if (!trimmed || isCreatingPlaylistLoading) return;
    setIsCreatingPlaylistLoading(true);
    setPlaylistCreateError("");
    try {
      const id = await GetOrCreatePlaylist(
        trimmed,
        "",
        defaultPrivacy || "unlisted",
      );
      await AddVideoToPlaylist(id, videoId);
      setNewPlaylistTitle("");
      setIsCreatingPlaylist(false);
      onPlaylistAdded?.();
      refreshPlaylists();
      requestAnimationFrame(returnFocusToSearch);
    } catch (e: unknown) {
      setPlaylistCreateError(
        e instanceof Error ? e.message : String(e ?? "Failed to create playlist"),
      );
    } finally {
      setIsCreatingPlaylistLoading(false);
    }
  };

  const handleToggleCreate = () => {
    if (isCreatingPlaylist) {
      setIsCreatingPlaylist(false);
      setPlaylistCreateError("");
      requestAnimationFrame(returnFocusToSearch);
      return;
    }
    setIsPlaylistDropdownOpen(false);
    setActiveIndex(-1);
    setPlaylistActionError("");
    setPlaylistCreateError("");
    setIsCreatingPlaylist(true);
    requestAnimationFrame(() => newPlaylistInputRef.current?.focus());
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const count = filteredPlaylists.length;
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (!isPlaylistDropdownOpen) {
        setIsPlaylistDropdownOpen(true);
        setActiveIndex(count > 0 ? (step === 1 ? 0 : count - 1) : -1);
      } else if (count > 0) {
        setActiveIndex((prev) => {
          if (prev < 0) return step === 1 ? 0 : count - 1;
          return (prev + step + count) % count;
        });
      }
      return;
    }
    if (event.key === "Enter" && isPlaylistDropdownOpen && clampedActiveIndex >= 0) {
      const selected = filteredPlaylists[clampedActiveIndex];
      if (selected) {
        event.preventDefault();
        void handleAddToPlaylist(selected.id);
      }
      return;
    }
    if (event.key === "Escape" && isPlaylistDropdownOpen) {
      event.preventDefault();
      event.stopPropagation();
      setIsPlaylistDropdownOpen(false);
      setActiveIndex(-1);
    }
  };

  const activeOptionId =
    clampedActiveIndex >= 0 && filteredPlaylists[clampedActiveIndex]
      ? `${listboxId}-option-${filteredPlaylists[clampedActiveIndex].id}`
      : undefined;

  return (
    <div ref={containerRef} className="flex flex-col gap-2 relative min-w-0">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <label
            htmlFor={isCreatingPlaylist ? createInputId : inputId}
            className="text-xs font-medium text-text-secondary shrink-0"
          >
            Playlist
          </label>
          {playlistTitle && (
            <span
              className="inline-flex items-center gap-1.5 min-w-0 max-w-full rounded-sm border border-info/30 bg-info/10 px-2 py-0.5 text-xs font-medium text-info"
              title={`Linked: ${playlistTitle}`}
            >
              <ListVideo size={14} className="shrink-0" aria-hidden="true" />
              <span className="truncate">Linked: {playlistTitle}</span>
            </span>
          )}
        </div>
        <button
          ref={toggleCreateBtnRef}
          type="button"
          className="btn btn-ghost btn-sm shrink-0"
          onClick={handleToggleCreate}
        >
          {isCreatingPlaylist ? "Cancel" : "New Playlist"}
        </button>
      </div>

      {isCreatingPlaylist ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-2 min-w-0">
            <input
              ref={newPlaylistInputRef}
              id={createInputId}
              className="flex-1 min-w-0 bg-elevated border border-border-subtle rounded-sm px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring"
              type="text"
              value={newPlaylistTitle}
              onChange={(e) => setNewPlaylistTitle(e.target.value)}
              placeholder="Playlist name..."
              autoFocus
              disabled={isCreatingPlaylistLoading}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleCreatePlaylist();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsCreatingPlaylist(false);
                  setPlaylistCreateError("");
                  requestAnimationFrame(() => toggleCreateBtnRef.current?.focus());
                }
              }}
            />
            <button
              type="button"
              className="btn btn-primary shrink-0 min-w-[76px]"
              onClick={() => void handleCreatePlaylist()}
              disabled={!newPlaylistTitle.trim() || isCreatingPlaylistLoading}
            >
              {isCreatingPlaylistLoading ? (
                <Loader2
                  size={16}
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                "Create"
              )}
            </button>
          </div>
          <span className="text-xs text-text-muted">
            Existing playlist with same name will be reused.
          </span>
          {playlistCreateError && (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-sm border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
            >
              <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span className="break-words min-w-0">{playlistCreateError}</span>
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
            ref={searchInputRef}
            id={inputId}
            role="combobox"
            aria-expanded={isPlaylistDropdownOpen}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            autoComplete="off"
            className="w-full bg-elevated border border-border-subtle rounded-sm pl-9 pr-9 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring"
            type="text"
            value={playlistSearch}
            disabled={isAddingPlaylist}
            onChange={(e) => {
              setPlaylistSearch(e.target.value);
              setIsPlaylistDropdownOpen(true);
              setActiveIndex(0);
            }}
            onFocus={() => {
              if (skipNextFocusOpenRef.current) {
                skipNextFocusOpenRef.current = false;
                return;
              }
              setIsPlaylistDropdownOpen(true);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Select playlist..."
          />
          {playlistSearch && (
            <Tooltip label="Clear search">
              <button
                type="button"
                aria-label="Clear playlist search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-text-muted transition-colors duration-150 motion-reduce:transition-none hover:bg-card hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  setPlaylistSearch("");
                  setActiveIndex(-1);
                  searchInputRef.current?.focus();
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </Tooltip>
          )}

          {isPlaylistDropdownOpen && (
            <div
              id={listboxId}
              role="listbox"
              aria-label="Available playlists"
              className="absolute left-0 right-0 bottom-full mb-1.5 z-50 max-h-60 overflow-y-auto rounded-md border border-border-medium bg-card shadow-sm custom-scrollbar"
            >
              {filteredPlaylists.map((p, index) => {
                const isActive = index === clampedActiveIndex;
                return (
                  <button
                    id={`${listboxId}-option-${p.id}`}
                    role="option"
                    aria-selected={isActive}
                    type="button"
                    key={p.id}
                    className={`w-full text-left px-3 py-2.5 transition-colors duration-150 motion-reduce:transition-none flex items-center justify-between gap-3 text-text-primary ${
                      isActive ? "bg-accent/15 text-accent" : "hover:bg-accent/10"
                    }`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => void handleAddToPlaylist(p.id)}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <ListVideo
                        size={14}
                        className={`shrink-0 ${isActive ? "text-accent" : "text-text-muted"}`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-medium truncate">
                        {p.title}
                      </span>
                    </div>
                    <span className="text-xs text-text-muted whitespace-nowrap tabular-nums shrink-0">
                      {p.videoCount} videos
                    </span>
                  </button>
                );
              })}
              {filteredPlaylists.length === 0 && (
                <div className="flex flex-col items-center gap-2 p-4 text-center text-xs text-text-muted">
                  <span>
                    {playlistSearch.trim()
                      ? `No playlists match "${playlistSearch.trim()}"`
                      : "No playlists found"}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setNewPlaylistTitle(playlistSearch.trim());
                      setIsPlaylistDropdownOpen(false);
                      setActiveIndex(-1);
                      setIsCreatingPlaylist(true);
                      requestAnimationFrame(() =>
                        newPlaylistInputRef.current?.focus(),
                      );
                    }}
                  >
                    Create playlist
                  </button>
                </div>
              )}
            </div>
          )}

          {playlistActionError && (
            <div
              role="alert"
              className="mt-1.5 flex items-start gap-1.5 rounded-sm border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
            >
              <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span className="break-words min-w-0">{playlistActionError}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
