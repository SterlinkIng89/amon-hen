import React, { useEffect, useRef, useState } from "react";
import { ListVideo, Plus, X } from "lucide-react";
import { YTPlaylist } from "../../types";
import { Tooltip } from "../ui/Tooltip";

const VIEWPORT_MARGIN_PX = 16;
const DROPDOWN_WIDTH_PX = 256;
const MIN_DROPDOWN_HEIGHT_PX = 120;
const MAX_DROPDOWN_HEIGHT_PX = 240;

export interface BulkPlaylistPickerProps {
  readonly playlists: readonly YTPlaylist[];
  readonly defaultSearch: string;
  readonly playlistSearch: string;
  readonly selectedPlaylistTitle: string;
  readonly isDropdownOpen: boolean;
  readonly savingPlaylist: boolean;
  readonly creatingNew: boolean;
  readonly newPlaylistTitle: string;
  readonly creatingNewLoading: boolean;
  readonly onPlaylistSearchChange: (value: string) => void;
  readonly onDropdownOpenChange: (open: boolean) => void;
  readonly onClearSelectedPlaylist: () => void;
  readonly onSelectPlaylist: (playlistId: string, playlistTitle: string) => void;
  readonly onCreatingNewChange: (creating: boolean) => void;
  readonly onNewPlaylistTitleChange: (title: string) => void;
  readonly onCreateNewPlaylist: () => void;
}

export function BulkPlaylistPicker({
  playlists,
  defaultSearch,
  playlistSearch,
  selectedPlaylistTitle,
  isDropdownOpen,
  savingPlaylist,
  creatingNew,
  newPlaylistTitle,
  creatingNewLoading,
  onPlaylistSearchChange,
  onDropdownOpenChange,
  onClearSelectedPlaylist,
  onSelectPlaylist,
  onCreatingNewChange,
  onNewPlaylistTitleChange,
  onCreateNewPlaylist,
}: BulkPlaylistPickerProps) {
  const newPlaylistInputRef = useRef<HTMLInputElement>(null);
  const playlistInputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [dropdownAlignRight, setDropdownAlignRight] = useState(false);
  const [dropdownMaxHeight, setDropdownMaxHeight] = useState(MAX_DROPDOWN_HEIGHT_PX);

  useEffect(() => {
    if (!isDropdownOpen) return;
    const timer = setTimeout(() => playlistInputRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [isDropdownOpen]);

  useEffect(() => {
    if (!creatingNew) return;
    const timer = setTimeout(() => newPlaylistInputRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [creatingNew]);

  useEffect(() => {
    if (!isDropdownOpen) return;

    const updateDropdownBounds = () => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      const shouldAlignRight =
        rect.left + DROPDOWN_WIDTH_PX > window.innerWidth - VIEWPORT_MARGIN_PX &&
        rect.right - DROPDOWN_WIDTH_PX >= VIEWPORT_MARGIN_PX;

      setDropdownAlignRight(shouldAlignRight);
      const availableBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN_PX;
      setDropdownMaxHeight(
        Math.max(MIN_DROPDOWN_HEIGHT_PX, Math.min(MAX_DROPDOWN_HEIGHT_PX, availableBelow)),
      );
    };

    updateDropdownBounds();
    window.addEventListener("resize", updateDropdownBounds);
    return () => window.removeEventListener("resize", updateDropdownBounds);
  }, [isDropdownOpen]);

  const filteredPlaylists = playlists.filter((p) =>
    p.title.toLowerCase().includes(playlistSearch.toLowerCase()),
  );

  return (
    <div className="flex items-center gap-1.5 min-w-0 max-w-full">
      <ListVideo
        className="w-3.5 h-3.5 text-text-muted shrink-0"
        aria-hidden="true"
      />

      {selectedPlaylistTitle ? (
        <div
          className="flex items-center gap-1 h-7 px-2 bg-accent/15 border border-accent/30 rounded-[6px] text-xs font-medium text-accent max-w-[180px] min-w-0"
          title={selectedPlaylistTitle}
        >
          <span className="truncate">{selectedPlaylistTitle}</span>
          <Tooltip label="Change playlist">
            <button
              type="button"
              aria-label="Change playlist"
              className="ml-0.5 p-0.5 bg-transparent border-none text-accent/80 hover:text-accent cursor-pointer leading-none shrink-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-150 motion-reduce:transition-none"
              onClick={onClearSelectedPlaylist}
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      ) : (
        <div ref={wrapperRef} className="relative min-w-0 max-w-full">
          <input
            ref={playlistInputRef}
            type="text"
            aria-label="Playlist search"
            className="control-sm w-[160px] max-w-full min-w-0"
            placeholder={
              savingPlaylist
                ? "Applying..."
                : `Playlist (${defaultSearch || "search..."})`
            }
            value={playlistSearch}
            onChange={(e) => {
              onPlaylistSearchChange(e.target.value);
              onCreatingNewChange(false);
              onDropdownOpenChange(true);
            }}
            onFocus={() => onDropdownOpenChange(true)}
            disabled={savingPlaylist}
          />

          {isDropdownOpen && (
            <div
              style={{ maxHeight: dropdownMaxHeight }}
              className={`absolute top-full ${dropdownAlignRight ? "right-0" : "left-0"} mt-2 w-64 max-w-[calc(100vw-2*var(--desktop-gutter))] bg-elevated border border-border-medium rounded-md shadow-sm z-[60] overflow-y-auto overflow-x-hidden custom-scrollbar animate-fadeIn motion-reduce:animate-none`}
            >
              {filteredPlaylists.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className="w-full text-left px-3 py-2 text-xs text-text-primary hover:bg-accent/10 transition-colors duration-150 motion-reduce:transition-none border-none bg-transparent cursor-pointer flex items-center justify-between gap-2 min-w-0 focus-visible:outline-none focus-visible:bg-accent/15"
                  onClick={() => onSelectPlaylist(p.id, p.title)}
                >
                  <span className="truncate min-w-0" title={p.title}>
                    {p.title}
                  </span>
                  <span className="text-xs text-text-muted shrink-0 tabular-nums">
                    {p.videoCount} videos
                  </span>
                </button>
              ))}

              <div className="border-t border-border-subtle">
                {!creatingNew ? (
                  <button
                    type="button"
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-accent hover:bg-accent/10 transition-colors duration-150 motion-reduce:transition-none border-none bg-transparent cursor-pointer flex items-center gap-2 min-w-0 focus-visible:outline-none focus-visible:bg-accent/15"
                    onClick={() => {
                      onCreatingNewChange(true);
                      onNewPlaylistTitleChange(playlistSearch || defaultSearch);
                    }}
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate min-w-0">
                      {playlistSearch
                        ? `Get or Create "${playlistSearch}"`
                        : "Get or create playlist"}
                    </span>
                  </button>
                ) : (
                  <div className="px-3 py-2 flex items-center gap-2">
                    <input
                      ref={newPlaylistInputRef}
                      type="text"
                      className="control-sm flex-1 min-w-0"
                      placeholder="Playlist name..."
                      value={newPlaylistTitle}
                      onChange={(e) => onNewPlaylistTitleChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onCreateNewPlaylist();
                        if (e.key === "Escape") onCreatingNewChange(false);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm shrink-0"
                      onClick={onCreateNewPlaylist}
                      disabled={creatingNewLoading || !newPlaylistTitle.trim()}
                    >
                      {creatingNewLoading ? (
                        <div className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      ) : (
                        "Get / Create"
                      )}
                    </button>
                    <Tooltip label="Cancel creating playlist">
                      <button
                        type="button"
                        aria-label="Cancel creating playlist"
                        className="btn btn-ghost btn-sm shrink-0 px-2"
                        onClick={() => onCreatingNewChange(false)}
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  </div>
                )}
              </div>

              {filteredPlaylists.length === 0 && !creatingNew && (
                <p className="px-3 py-2 text-xs text-text-muted text-center">
                  No playlists match
                </p>
              )}
            </div>
          )}

          {isDropdownOpen && (
            <div
              className="fixed inset-0 z-[55]"
              onClick={() => {
                onDropdownOpenChange(false);
                onCreatingNewChange(false);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
