import { useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Globe,
  Link2,
  ListVideo,
  Loader2,
  Lock,
  Pencil,
  Trash2,
} from "lucide-react";
import { YTPlaylist } from "../../types";
import { DeletePlaylist } from "../../../wailsjs/go/backend/App";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

interface PlaylistCardProps {
  playlist: YTPlaylist;
  viewMode?: "grid" | "list";
  multiSelected?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onSelectToggle?: (e: React.MouseEvent) => void;
  onDeleted?: () => void;
  readonly onEdit?: () => void;
}

function getPrivacyBadge(rawPrivacy?: string) {
  const privacy = (rawPrivacy || "public").toLowerCase();
  switch (privacy) {
    case "private":
      return {
        label: "Private",
        className: "bg-warning/10 text-warning border-warning/25",
        icon: <Lock size={iconSizes.metadata} aria-hidden="true" />,
      };
    case "unlisted":
      return {
        label: "Unlisted",
        className: "bg-info/10 text-info border-info/25",
        icon: <Link2 size={iconSizes.metadata} aria-hidden="true" />,
      };
    default:
      return {
        label: "Public",
        className: "bg-success/10 text-success border-success/25",
        icon: <Globe size={iconSizes.metadata} aria-hidden="true" />,
      };
  }
}

export default function PlaylistCard({
  playlist,
  viewMode = "grid",
  multiSelected = false,
  onClick,
  onSelectToggle,
  onDeleted,
  onEdit,
}: PlaylistCardProps) {
  const isList = viewMode === "list";
  const heightClass = isList ? "min-h-[120px]" : "h-full";
  const thumbHeightClass = "aspect-video";

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDelete(true);
    setError("");
  };

  const handleCancelDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDelete(false);
    setError("");
  };

  const handleConfirmDelete = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setDeleting(true);
    setError("");
    try {
      await DeletePlaylist(playlist.id);
      onDeleted?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg.replace(/^Error: /, ""));
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const badge = getPrivacyBadge(playlist.privacy);

  if (confirmDelete) {
    return (
      <div
        className={`flex bg-card rounded-xl border border-destructive/40 overflow-hidden shadow-sm min-w-0 ${isList ? "flex-row" : "flex-col"} ${heightClass} relative`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {/* Dimmed thumbnail */}
        <div
          className={`relative bg-base overflow-hidden shrink-0 ${isList ? "w-[213px]" : "w-full"} ${thumbHeightClass} opacity-30`}
        >
          {playlist.thumbnailUrl ? (
            <img
              src={playlist.thumbnailUrl}
              alt={playlist.title}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-elevated text-text-muted">
              <ListVideo
                size={isList ? iconSizes.emphasis : iconSizes.large}
                aria-hidden="true"
              />
            </div>
          )}
        </div>

        {/* Warning panel */}
        <div
          className={`flex flex-col flex-1 justify-center min-w-0 ${isList ? "px-4 py-3" : "p-4"} gap-3`}
        >
          <div className="flex items-center gap-2">
            <AlertCircle
              size={iconSizes.action}
              className="text-destructive shrink-0"
              aria-hidden="true"
            />
            <span className="text-xs font-semibold text-destructive">
              Delete from YouTube?
            </span>
          </div>

          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-semibold text-text-primary leading-snug line-clamp-2 break-words">
              {playlist.title}
            </span>
            <span className="text-xs text-text-muted leading-relaxed">
              This will{" "}
              <span className="text-destructive font-semibold">
                permanently delete
              </span>{" "}
              the playlist and its{" "}
              <span className="tabular-nums">{playlist.videoCount}</span> video
              link{playlist.videoCount !== 1 ? "s" : ""} from YouTube. Videos
              themselves are not deleted.
            </span>
            {error && (
              <span
                role="alert"
                className="text-xs text-destructive font-medium mt-0.5 break-words"
              >
                {error}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn btn-danger btn-sm flex-1"
              onClick={handleConfirmDelete}
              disabled={deleting}
            >
              {deleting ? (
                <>
                  <Loader2
                    size={iconSizes.metadata}
                    className="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Deleting...</span>
                </>
              ) : (
                "Delete"
              )}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm flex-1"
              onClick={handleCancelDelete}
              disabled={deleting}
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`flex rounded-xl overflow-hidden transition-[background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none group min-w-0 ${onClick ? "cursor-pointer" : ""} ${isList ? "flex-row" : "flex-col"} ${heightClass} relative select-none border ${
        multiSelected
          ? "bg-accent/10 border-accent/60 ring-1 ring-accent/30"
          : "bg-card border-border-subtle hover:border-accent/40 hover:bg-elevated"
      }`}
    >
      {onClick && (
        <button
          type="button"
          aria-label={`Open playlist ${playlist.title}`}
          onClick={onClick}
          className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset cursor-pointer"
        />
      )}
      <div
        className={`relative bg-base overflow-hidden shrink-0 ${isList ? "w-[213px]" : "w-full"} ${thumbHeightClass}`}
      >
        {/* Top-left card action bar (selection, delete, edit) */}
        <div
          className={`absolute top-2 left-2 z-20 flex items-center gap-1.5 transition-opacity duration-150 motion-reduce:transition-none ${
            multiSelected
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
          }`}
        >
          <Tooltip
            label={multiSelected ? "Deselect playlist" : "Select playlist"}
          >
            <button
              type="button"
              aria-label={
                multiSelected
                  ? `Deselect ${playlist.title}`
                  : `Select ${playlist.title}`
              }
              aria-pressed={multiSelected}
              className={`w-7 h-7 rounded-md border flex items-center justify-center transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                multiSelected
                  ? "bg-accent border-accent text-accent-foreground"
                  : "bg-base/80 border-white/30 text-transparent hover:border-white/70"
              }`}
              onClick={(e) => {
                if (onSelectToggle) {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectToggle(e);
                }
              }}
            >
              <Check
                size={iconSizes.metadata}
                strokeWidth={2.75}
                aria-hidden="true"
              />
            </button>
          </Tooltip>

          <Tooltip label="Delete playlist from YouTube">
            <button
              type="button"
              className="w-7 h-7 rounded-md bg-base/80 border border-white/20 text-text-primary hover:text-destructive hover:border-destructive/50 flex items-center justify-center transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={handleDeleteClick}
              aria-label="Delete playlist from YouTube"
            >
              <Trash2 size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>

          {onEdit && (
            <Tooltip label="Edit playlist">
              <button
                type="button"
                className="w-7 h-7 rounded-md bg-base/80 border border-white/20 text-text-primary hover:text-accent hover:border-accent/50 flex items-center justify-center transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit();
                }}
                aria-label="Edit playlist"
              >
                <Pencil size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
          )}
        </div>

        {playlist.thumbnailUrl ? (
          <img
            src={playlist.thumbnailUrl}
            alt={playlist.title}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-elevated text-text-muted">
            <ListVideo
              size={isList ? iconSizes.emphasis : iconSizes.large}
              aria-hidden="true"
            />
          </div>
        )}

        {/* Playlist overlay — count + ListVideo icon */}
        <div
          className={`absolute right-0 top-0 bottom-0 bg-base/80 backdrop-blur-sm flex flex-col items-center justify-center gap-1 ${isList ? "w-11" : "w-1/3 gap-1.5"}`}
        >
          <span
            className={`text-text-primary font-semibold tabular-nums ${isList ? "text-xs" : "text-sm"}`}
          >
            {playlist.videoCount}
          </span>
          <ListVideo
            size={isList ? iconSizes.metadata : iconSizes.emphasis}
            className="text-text-primary"
            aria-hidden="true"
          />
        </div>
      </div>

      <div
        className={`flex flex-col flex-1 min-w-0 ${isList ? "px-3 py-2.5 justify-between gap-2" : "p-3 gap-2"}`}
      >
        <div
          data-testid="playlist-card-header"
          className="flex flex-col gap-1.5 min-w-0"
        >
          <h3
            className={`font-semibold text-text-primary line-clamp-2 break-words leading-tight ${isList ? "text-sm" : "text-sm min-h-[35px]"}`}
            title={playlist.title}
          >
            {playlist.title}
          </h3>

          <div className="flex items-center gap-1.5 flex-wrap min-h-[22px]">
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium border ${badge.className}`}
            >
              {badge.icon}
              <span>{badge.label}</span>
            </span>

            {playlist.duplicateCount !== undefined &&
              playlist.duplicateCount > 0 && (
                <Tooltip
                  label={`${playlist.duplicateCount} duplicate video${playlist.duplicateCount !== 1 ? "s" : ""} detected in playlist`}
                >
                  <span
                    data-testid="duplicate-badge"
                    className="relative z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-warning/10 text-warning border border-warning/25 tabular-nums"
                  >
                    <Copy size={iconSizes.metadata} aria-hidden="true" />
                    <span>
                      {playlist.duplicateCount} duplicate
                      {playlist.duplicateCount !== 1 ? "s" : ""}
                    </span>
                  </span>
                </Tooltip>
              )}
          </div>
        </div>

        <div
          data-testid="playlist-card-footer"
          className="flex items-center justify-between gap-2 text-xs text-text-muted mt-auto min-h-5 shrink-0"
        >
          <span className="tabular-nums whitespace-nowrap">
            {playlist.videoCount}{" "}
            {playlist.videoCount === 1 ? "video" : "videos"}
          </span>
        </div>
      </div>
    </div>
  );
}
