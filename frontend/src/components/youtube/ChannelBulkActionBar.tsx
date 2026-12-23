import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import {
  ChevronDown,
  Eye,
  Globe,
  Link2,
  Loader2,
  Lock,
  Minus,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { YTPlaylist } from "../../types";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

type PrivacyValue = "public" | "unlisted" | "private";

interface VisibilityOption {
  readonly value: PrivacyValue;
  readonly label: string;
  readonly description: string;
  readonly Icon: typeof Globe;
  readonly rowClass: string;
  readonly badgeClass: string;
}

const VISIBILITY_OPTIONS: readonly VisibilityOption[] = [
  {
    value: "public",
    label: "Public",
    description: "Anyone can search and view",
    Icon: Globe,
    rowClass: "hover:bg-success/15 hover:text-success",
    badgeClass: "bg-success/15 text-success",
  },
  {
    value: "unlisted",
    label: "Unlisted",
    description: "Anyone with the link can view",
    Icon: Link2,
    rowClass: "hover:bg-info/15 hover:text-info",
    badgeClass: "bg-info/15 text-info",
  },
  {
    value: "private",
    label: "Private",
    description: "Only you can view",
    Icon: Lock,
    rowClass: "hover:bg-warning/15 hover:text-warning",
    badgeClass: "bg-warning/15 text-warning",
  },
];

const PICKER_WIDTH_PX = {
  playlist: 288,
  visibility: 224,
} as const;

type ActiveDropdown = keyof typeof PICKER_WIDTH_PX;

export interface ChannelBulkActionBarProps {
  readonly selectedCount: number;
  readonly playlists: YTPlaylist[];
  readonly isInsidePlaylist?: boolean;
  readonly isUpdating?: boolean;
  readonly onClearSelection: () => void;
  readonly onAddToPlaylist: (playlistId: string) => void;
  readonly onCreateAndAddToPlaylist?: (title: string) => Promise<void>;
  readonly onBulkUpdatePrivacy?: (privacy: "public" | "unlisted" | "private") => void;
  readonly onOpenBulkEditModal?: () => void;
  readonly onRemoveFromPlaylist?: () => void;
  readonly onDeleteFromYouTube?: () => void;
}

export default function ChannelBulkActionBar({
  selectedCount,
  playlists,
  isInsidePlaylist = false,
  isUpdating = false,
  onClearSelection,
  onAddToPlaylist,
  onCreateAndAddToPlaylist,
  onBulkUpdatePrivacy,
  onOpenBulkEditModal,
  onRemoveFromPlaylist,
  onDeleteFromYouTube,
}: ChannelBulkActionBarProps) {
  const [activeDropdown, setActiveDropdown] = useState<ActiveDropdown | null>(null);
  const [dropdownAlign, setDropdownAlign] = useState<"left" | "right">("left");
  const [playlistSearch, setPlaylistSearch] = useState("");
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const playlistBtnRef = useRef<HTMLButtonElement>(null);
  const visibilityBtnRef = useRef<HTMLButtonElement>(null);

  const updateDropdownPosition = useCallback(() => {
    if (!activeDropdown) return;
    const triggerEl =
      activeDropdown === "playlist"
        ? playlistBtnRef.current
        : visibilityBtnRef.current;
    if (!triggerEl) return;

    const popoverWidth = PICKER_WIDTH_PX[activeDropdown];
    const triggerRect = triggerEl.getBoundingClientRect();
    const paneEl =
      containerRef.current?.closest("[data-results-pane]") ??
      containerRef.current?.offsetParent;
    const rightBound = paneEl
      ? paneEl.getBoundingClientRect().right - 8
      : window.innerWidth - 8;

    setDropdownAlign(triggerRect.left + popoverWidth > rightBound ? "right" : "left");
  }, [activeDropdown]);

  useLayoutEffect(() => {
    if (!activeDropdown) return;
    updateDropdownPosition();

    window.addEventListener("resize", updateDropdownPosition);
    const paneEl = containerRef.current?.closest("[data-results-pane]");
    const observer =
      paneEl && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateDropdownPosition)
        : null;
    if (paneEl && observer) {
      observer.observe(paneEl);
    }

    return () => {
      window.removeEventListener("resize", updateDropdownPosition);
      observer?.disconnect();
    };
  }, [activeDropdown, updateDropdownPosition]);

  // Close dropdowns on outside click or Escape
  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setActiveDropdown(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveDropdown(null);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  if (selectedCount === 0) return null;

  const filteredPlaylists = playlists.filter((p) =>
    p.title.toLowerCase().includes(playlistSearch.toLowerCase()),
  );

  const handleCreatePlaylistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newPlaylistTitle.trim();
    if (!title || !onCreateAndAddToPlaylist || isCreatingPlaylist) return;

    setIsCreatingPlaylist(true);
    try {
      await onCreateAndAddToPlaylist(title);
      setNewPlaylistTitle("");
      setActiveDropdown(null);
    } catch (err) {
      console.error("Failed to create and add to playlist", err);
    } finally {
      setIsCreatingPlaylist(false);
    }
  };

  return (
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-[100] w-max max-w-[calc(100%-2rem)] animate-slideUp motion-reduce:animate-none select-none">
      <div
        ref={containerRef}
        className="bg-elevated border border-border-medium rounded-xl shadow-sm px-3 py-2 flex flex-wrap items-center justify-center gap-2"
      >
        {/* Selection Info */}
        <div className="flex items-center gap-2 pr-1 shrink-0">
          <span className="inline-flex items-center justify-center h-7 px-2.5 rounded-md bg-accent/15 border border-accent/30 text-accent text-xs font-semibold tabular-nums">
            {selectedCount}
          </span>
          <span className="text-xs font-medium text-text-primary whitespace-nowrap">
            {selectedCount === 1 ? "video selected" : "videos selected"}
          </span>
        </div>

        <div className="h-5 w-px bg-border-subtle shrink-0" aria-hidden="true" />

        {/* Action: Add to Playlist */}
        <div className="relative shrink-0">
          <button
            ref={playlistBtnRef}
            type="button"
            aria-expanded={activeDropdown === "playlist"}
            className="btn btn-primary btn-sm"
            onClick={() =>
              setActiveDropdown((prev) => (prev === "playlist" ? null : "playlist"))
            }
            disabled={isUpdating}
          >
            <Plus size={iconSizes.action} aria-hidden="true" />
            <span>Add to Playlist</span>
          </button>

          {activeDropdown === "playlist" && (
            <div
              data-testid="bulk-playlist-picker"
              data-align={dropdownAlign}
              className={`absolute bottom-full mb-2 w-72 max-w-[calc(100vw-2rem)] bg-elevated border border-border-medium rounded-xl shadow-sm z-50 overflow-hidden animate-fadeIn motion-reduce:animate-none ${
                dropdownAlign === "right" ? "right-0" : "left-0"
              }`}
            >
              <div className="p-2 border-b border-border-subtle bg-surface/50">
                <div className="relative">
                  <Search
                    size={iconSizes.metadata}
                    aria-hidden="true"
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
                  />
                  <input
                    type="text"
                    aria-label="Search YouTube playlists"
                    className="w-full bg-surface border border-border-subtle rounded-md pl-8 pr-2 py-1.5 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="Search playlists..."
                    value={playlistSearch}
                    onChange={(e) => setPlaylistSearch(e.target.value)}
                    autoFocus
                  />
                </div>
              </div>

              <div className="max-h-52 overflow-y-auto custom-scrollbar p-1">
                {filteredPlaylists.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-text-muted text-center">
                    No playlists match
                  </p>
                ) : (
                  filteredPlaylists.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="w-full text-left px-3 py-2 text-xs text-text-primary hover:bg-accent/15 rounded-md transition-colors duration-150 motion-reduce:transition-none flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      onClick={() => {
                        setActiveDropdown(null);
                        onAddToPlaylist(p.id);
                      }}
                    >
                      <span className="truncate min-w-0">{p.title}</span>
                      <span className="text-xs text-text-muted shrink-0 bg-surface px-1.5 py-0.5 rounded tabular-nums">
                        {p.videoCount}
                      </span>
                    </button>
                  ))
                )}
              </div>

              {onCreateAndAddToPlaylist && (
                <form
                  onSubmit={handleCreatePlaylistSubmit}
                  className="p-2 border-t border-border-subtle bg-surface/40 flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    aria-label="New YouTube playlist title"
                    className="flex-1 min-w-0 bg-surface border border-border-subtle rounded-md px-2 py-1.5 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="New playlist title..."
                    value={newPlaylistTitle}
                    onChange={(e) => setNewPlaylistTitle(e.target.value)}
                    disabled={isCreatingPlaylist}
                  />
                  <button
                    type="submit"
                    disabled={!newPlaylistTitle.trim() || isCreatingPlaylist}
                    className="btn btn-primary btn-sm shrink-0"
                  >
                    {isCreatingPlaylist ? "Adding..." : "Create & Add"}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Action: Set Visibility */}
        {onBulkUpdatePrivacy && (
          <div className="relative shrink-0">
            <button
              ref={visibilityBtnRef}
              type="button"
              aria-expanded={activeDropdown === "visibility"}
              className="btn btn-secondary btn-sm"
              onClick={() =>
                setActiveDropdown((prev) => (prev === "visibility" ? null : "visibility"))
              }
              disabled={isUpdating}
            >
              {isUpdating ? (
                <>
                  <Loader2
                    size={iconSizes.action}
                    className="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Updating...</span>
                </>
              ) : (
                <>
                  <Eye size={iconSizes.action} aria-hidden="true" />
                  <span>Set Visibility</span>
                  <ChevronDown size={iconSizes.metadata} aria-hidden="true" />
                </>
              )}
            </button>

            {activeDropdown === "visibility" && !isUpdating && (
              <div
                data-testid="bulk-visibility-picker"
                data-align={dropdownAlign}
                className={`absolute bottom-full mb-2 w-56 max-w-[calc(100vw-2rem)] bg-elevated border border-border-medium rounded-xl shadow-sm z-50 overflow-hidden animate-fadeIn motion-reduce:animate-none p-1 ${
                  dropdownAlign === "right" ? "right-0" : "left-0"
                }`}
              >
                {VISIBILITY_OPTIONS.map(({ value, label, description, Icon, rowClass, badgeClass }) => (
                  <button
                    key={value}
                    type="button"
                    className={`w-full text-left px-3 py-2 text-xs font-medium text-text-primary rounded-lg transition-colors duration-150 motion-reduce:transition-none flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${rowClass}`}
                    onClick={() => {
                      setActiveDropdown(null);
                      onBulkUpdatePrivacy(value);
                    }}
                  >
                    <div className={`w-6 h-6 rounded flex items-center justify-center shrink-0 ${badgeClass}`}>
                      <Icon size={iconSizes.metadata} aria-hidden="true" />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span>{label}</span>
                      <span className="text-xs font-normal text-text-muted">
                        {description}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Action: Edit Metadata */}
        {onOpenBulkEditModal && (
          <Tooltip label="Bulk edit video titles and descriptions on YouTube">
            <button
              type="button"
              className="btn btn-secondary btn-sm shrink-0"
              onClick={onOpenBulkEditModal}
              disabled={isUpdating}
            >
              <Pencil size={iconSizes.action} aria-hidden="true" />
              <span>Edit Metadata</span>
            </button>
          </Tooltip>
        )}

        {/* Action: Remove from Playlist (only inside a playlist) */}
        {isInsidePlaylist && onRemoveFromPlaylist && (
          <Tooltip label="Remove selected videos from this YouTube playlist">
            <button
              type="button"
              className="btn btn-secondary btn-sm text-warning hover:enabled:bg-warning/15 hover:enabled:border-warning/40 shrink-0"
              onClick={onRemoveFromPlaylist}
              disabled={isUpdating}
            >
              <Minus size={iconSizes.action} aria-hidden="true" />
              <span>Remove from Playlist</span>
            </button>
          </Tooltip>
        )}

        {/* Isolated destructive action */}
        {onDeleteFromYouTube && (
          <>
            <div className="h-5 w-px bg-border-subtle shrink-0" aria-hidden="true" />
            <Tooltip label="Delete selected videos from YouTube">
              <button
                type="button"
                className="btn btn-danger btn-sm shrink-0"
                onClick={onDeleteFromYouTube}
                disabled={isUpdating}
              >
                <Trash2 size={iconSizes.action} aria-hidden="true" />
                <span>Delete from YouTube</span>
              </button>
            </Tooltip>
          </>
        )}

        {/* Clear Selection */}
        <Tooltip label="Clear selection">
          <button
            type="button"
            className="btn btn-ghost btn-sm h-7 w-7 p-0 shrink-0 hover:enabled:text-destructive hover:enabled:border-destructive/40 hover:enabled:bg-destructive/15"
            onClick={onClearSelection}
            disabled={isUpdating}
            aria-label="Clear selection"
          >
            <X size={iconSizes.action} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
