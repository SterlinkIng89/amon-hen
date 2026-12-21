import { Star } from "lucide-react";
import { useRecordingFavorites } from "../../hooks/useRecordingFavorites";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

interface RecordingFavoriteButtonProps {
  readonly path: string;
}

export function RecordingFavoriteButton({ path }: RecordingFavoriteButtonProps) {
  const { favorites, toggleFavorite } = useRecordingFavorites();
  const isFavorite = favorites.has(path);

  return (
    <Tooltip label={isFavorite ? "Remove from favorites" : "Add to favorites"}>
      <button
        type="button"
        aria-label={
          isFavorite
            ? "Remove recording from favorites"
            : "Add recording to favorites"
        }
        aria-pressed={isFavorite}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.stopPropagation();
          }
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleFavorite(path);
        }}
        className={`inline-flex items-center justify-center rounded-md p-1 transition-colors duration-150 motion-reduce:transition-none shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          isFavorite
            ? "text-amber-400 bg-amber-500/15 hover:bg-amber-500/25"
            : "text-text-muted hover:text-text-primary hover:bg-elevated"
        }`}
      >
        <Star
          size={iconSizes.action}
          className={isFavorite ? "fill-current" : undefined}
          aria-hidden="true"
        />
      </button>
    </Tooltip>
  );
}
