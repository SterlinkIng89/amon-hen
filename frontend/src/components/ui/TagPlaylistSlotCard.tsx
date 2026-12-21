import React from "react";
import { ListVideo, Loader2, Search, Unlink, X } from "lucide-react";
import { PlaylistPrivacy, YTPlaylist } from "../../types";
import { Tooltip } from "./Tooltip";

const PRIVACY_OPTIONS: readonly PlaylistPrivacy[] = ["public", "unlisted", "private"];

export interface TagPlaylistSlotCardProps {
  readonly title: string;
  readonly variant: "vod" | "clip";
  readonly linkedPlaylist: YTPlaylist | undefined;
  readonly emptyMessage: string;
  readonly searchInputId: string;
  readonly searchAriaLabel: string;
  readonly selectAriaLabel: string;
  readonly linkButtonLabel: string;
  readonly createSectionLabel: string;
  readonly createInputId: string;
  readonly createPlaceholder: string;
  readonly applyCoverCheckboxId: string;
  readonly applyCoverAriaLabel: string;
  readonly searchQuery: string;
  readonly onSearchQueryChange: (value: string) => void;
  readonly selectedPlaylistId: string;
  readonly onSelectedPlaylistIdChange: (value: string) => void;
  readonly filteredPlaylists: readonly YTPlaylist[];
  readonly newTitle: string;
  readonly onNewTitleChange: (value: string) => void;
  readonly privacy: PlaylistPrivacy;
  readonly onPrivacyChange: (privacy: PlaylistPrivacy) => void;
  readonly applyCover: boolean;
  readonly onApplyCoverChange: (checked: boolean) => void;
  readonly isLoading: boolean;
  readonly isCreating: boolean;
  readonly canUpdateCover: boolean;
  readonly isUpdatingCover: boolean;
  readonly disableUpdateCover: boolean;
  readonly onLink: () => void;
  readonly onCreateAndLink: () => void;
  readonly onUnlink: () => void;
  readonly onUpdateCover: () => void;
}

export function TagPlaylistSlotCard({
  title,
  variant,
  linkedPlaylist,
  emptyMessage,
  searchInputId,
  searchAriaLabel,
  selectAriaLabel,
  linkButtonLabel,
  createSectionLabel,
  createInputId,
  createPlaceholder,
  applyCoverCheckboxId,
  applyCoverAriaLabel,
  searchQuery,
  onSearchQueryChange,
  selectedPlaylistId,
  onSelectedPlaylistIdChange,
  filteredPlaylists,
  newTitle,
  onNewTitleChange,
  privacy,
  onPrivacyChange,
  applyCover,
  onApplyCoverChange,
  isLoading,
  isCreating,
  canUpdateCover,
  isUpdatingCover,
  disableUpdateCover,
  onLink,
  onCreateAndLink,
  onUnlink,
  onUpdateCover,
}: TagPlaylistSlotCardProps) {
  const isVod = variant === "vod";
  const iconColorClass = isVod ? "text-accent" : "text-blue-300";
  const linkedBadgeClass = isVod
    ? "bg-emerald-500/15 text-emerald-300"
    : "bg-blue-400/15 text-blue-300";
  const linkedCardBorderClass = isVod
    ? "border-emerald-500/30"
    : "border-blue-400/30";

  return (
    <div className="flex flex-col gap-3 p-4 border border-border-subtle rounded-lg bg-elevated/40 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-text-primary m-0 flex items-center gap-1.5 min-w-0">
          <ListVideo className={`w-4 h-4 shrink-0 ${iconColorClass}`} aria-hidden="true" />
          <span className="truncate">{title}</span>
        </h3>
        {linkedPlaylist ? (
          <span
            className={`text-xs leading-none px-2 py-0.5 rounded font-medium shrink-0 ${linkedBadgeClass}`}
          >
            Linked
          </span>
        ) : (
          <span className="text-xs leading-none px-2 py-0.5 rounded bg-card border border-border-subtle text-text-muted font-medium shrink-0">
            Unlinked
          </span>
        )}
      </div>

      {linkedPlaylist ? (
        <div
          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-md bg-card border text-xs min-w-0 ${linkedCardBorderClass}`}
        >
          <span className="text-text-secondary truncate min-w-0">
            Linked:{" "}
            <strong className="text-text-primary font-semibold">
              {linkedPlaylist.title}
            </strong>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {canUpdateCover && (
              <Tooltip label="Upload clean cover artwork to this playlist">
                <button
                  type="button"
                  className="text-xs text-accent hover:underline cursor-pointer font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded disabled:opacity-50 disabled:pointer-events-none transition-colors duration-150 motion-reduce:transition-none"
                  onClick={onUpdateCover}
                  disabled={disableUpdateCover}
                >
                  {isUpdatingCover ? "Uploading..." : "Update Cover"}
                </button>
              </Tooltip>
            )}
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs text-destructive hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded disabled:opacity-50 disabled:pointer-events-none transition-colors duration-150 motion-reduce:transition-none"
              onClick={onUnlink}
              disabled={isCreating}
            >
              <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Unlink</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="px-3 py-2 rounded-md border border-dashed border-border-subtle bg-surface/50 text-xs text-text-muted">
          {emptyMessage}
        </div>
      )}

      <div className="flex flex-col gap-2 pt-2 border-t border-border-subtle">
        <label
          htmlFor={searchInputId}
          className="text-xs font-semibold text-text-secondary"
        >
          Link Existing Playlist
        </label>
        <div className="relative flex items-center">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 text-text-muted pointer-events-none"
            aria-hidden="true"
          />
          <input
            id={searchInputId}
            className="control w-full pl-8 pr-8 text-xs"
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Search playlists..."
            disabled={isLoading || isCreating}
            aria-label={searchAriaLabel}
          />
          {searchQuery && (
            <Tooltip label="Clear search">
              <button
                type="button"
                onClick={() => onSearchQueryChange("")}
                className="absolute right-1.5 p-1 rounded text-text-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-150 motion-reduce:transition-none cursor-pointer"
                aria-label="Clear playlist search"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </Tooltip>
          )}
        </div>

        <div className="flex gap-2 items-center min-w-0">
          <select
            className="control flex-1 min-w-0 cursor-pointer text-xs pr-2"
            value={selectedPlaylistId}
            onChange={(e) => onSelectedPlaylistIdChange(e.target.value)}
            disabled={isLoading || isCreating || filteredPlaylists.length === 0}
            aria-label={selectAriaLabel}
          >
            <option value="">
              {isLoading
                ? "Loading playlists..."
                : filteredPlaylists.length === 0
                  ? "No playlists found..."
                  : "Select a playlist..."}
            </option>
            {filteredPlaylists.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary whitespace-nowrap shrink-0"
            onClick={onLink}
            disabled={!selectedPlaylistId || isCreating}
          >
            {linkButtonLabel}
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2 pt-2 border-t border-border-subtle">
        <label
          htmlFor={createInputId}
          className="text-xs font-semibold text-text-secondary"
        >
          {createSectionLabel}
        </label>
        <div className="flex gap-2 items-center min-w-0">
          <input
            id={createInputId}
            className="control flex-1 min-w-0 text-xs"
            type="text"
            value={newTitle}
            onChange={(e) => onNewTitleChange(e.target.value)}
            placeholder={createPlaceholder}
            disabled={isCreating}
          />
          <button
            type="button"
            className="btn btn-primary whitespace-nowrap shrink-0"
            onClick={onCreateAndLink}
            disabled={!newTitle.trim() || isCreating}
          >
            {isCreating && (
              <Loader2
                className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            )}
            <span>Create & Link</span>
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-xs text-text-muted mr-1 font-medium">
            Visibility:
          </span>
          {PRIVACY_OPTIONS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={privacy === p}
              onClick={() => onPrivacyChange(p)}
              disabled={isCreating}
              className={`px-2 py-0.5 text-xs font-medium rounded border transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none ${
                privacy === p
                  ? "bg-accent/15 border-accent/30 text-accent"
                  : "bg-surface border-border-subtle text-text-secondary hover:text-text-primary hover:border-border-medium"
              }`}
            >
              {p.charAt(0).toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
        <label
          htmlFor={applyCoverCheckboxId}
          className="text-xs text-text-secondary flex items-center gap-1.5 cursor-pointer select-none pt-0.5"
        >
          <input
            id={applyCoverCheckboxId}
            aria-label={applyCoverAriaLabel}
            type="checkbox"
            className="checkbox checkbox-xs rounded border-border-subtle accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            checked={applyCover}
            onChange={(e) => onApplyCoverChange(e.target.checked)}
          />
          <span>Apply cover artwork automatically</span>
        </label>
      </div>
    </div>
  );
}
