import { useEffect, useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { GameArtworkConfig } from "../../types";
import { iconSizes } from "./iconSizes";
import { TagGameArtworkSection } from "./TagGameArtworkSection";

export interface TagGameArtworkDisclosureProps {
  readonly tag: string;
  readonly artwork?: GameArtworkConfig;
  readonly onArtworkChange: (next: GameArtworkConfig) => void;
}

/** Collapsible disclosure wrapping custom poster and banner artwork overrides. */
export function TagGameArtworkDisclosure({
  tag,
  artwork,
  onArtworkChange,
}: TagGameArtworkDisclosureProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const panelId = useId();

  useEffect(() => {
    setIsExpanded(false);
  }, [tag]);

  const hasCustomArtwork = Boolean(
    artwork?.poster_url || artwork?.hero_url || artwork?.grid_url,
  );

  return (
    <div className="border border-border-subtle rounded-lg bg-surface/60 overflow-hidden">
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={panelId}
        onClick={() => setIsExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-text-primary hover:bg-surface transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex items-center gap-2 min-w-0 flex-1">
          <ChevronRight
            size={iconSizes.metadata}
            aria-hidden="true"
            className={`shrink-0 text-text-muted transition-transform duration-150 motion-reduce:transition-none ${
              isExpanded ? "rotate-90" : ""
            }`}
          />
          <span className="truncate">
            Custom Game Artwork (Poster &amp; Banner overrides)
          </span>
        </span>
        {hasCustomArtwork && (
          <span className="shrink-0 px-2 py-0.5 rounded border border-accent/35 bg-accent/15 text-xs font-medium text-accent">
            Customized
          </span>
        )}
      </button>

      {isExpanded && (
        <div
          id={panelId}
          className="p-3 border-t border-border-subtle"
        >
          <TagGameArtworkSection
            tag={tag}
            artwork={artwork}
            onArtworkChange={onArtworkChange}
          />
        </div>
      )}
    </div>
  );
}
