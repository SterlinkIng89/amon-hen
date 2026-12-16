import { useEffect, useState } from "react";
import { GameArtworkConfig } from "../../types";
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

  useEffect(() => {
    setIsExpanded(false);
  }, [tag]);

  const hasCustomArtwork = Boolean(artwork?.poster_url || artwork?.hero_url);

  return (
    <div className="border border-border-subtle rounded-lg bg-surface/60 overflow-hidden">
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-text-primary hover:bg-surface transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <span className="flex items-center gap-2 min-w-0">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`shrink-0 text-text-muted transition-transform duration-150 ${
              isExpanded ? "rotate-90" : ""
            }`}
            aria-hidden="true"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
          <span className="truncate">
            Custom Game Artwork (Poster &amp; Banner overrides)
          </span>
        </span>
        {hasCustomArtwork && (
          <span className="shrink-0 px-2 py-0.5 rounded border border-accent/30 bg-accent/10 text-[11px] font-medium text-accent">
            Customized
          </span>
        )}
      </button>

      {isExpanded && (
        <div className="p-3 border-t border-border-subtle">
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
