import { useState } from "react";
import { AlertCircle, KeyRound, Loader2 } from "lucide-react";
import { SgdbAsset, SgdbAssetKind } from "../../types";
import { useSteamGridDBAssets } from "../../hooks/useSteamGridDBAssets";
import { iconSizes } from "./iconSizes";

export interface SteamGridDBGalleryProps {
  readonly appId: string | null;
  readonly kind: SgdbAssetKind;
  readonly selectedId: number | null;
  readonly onSelect: (asset: SgdbAsset) => void;
}

const TOGGLE_BUTTON_BASE =
  "min-h-8 px-2.5 py-1 inline-flex items-center justify-center rounded border text-xs font-medium transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base disabled:opacity-50 disabled:pointer-events-none";
const TOGGLE_BUTTON_ACTIVE = "bg-accent/15 border-accent text-accent";
const TOGGLE_BUTTON_IDLE =
  "bg-card border-border-subtle text-text-secondary hover:bg-card-hover hover:border-border-medium hover:text-text-primary";

const KIND_LAYOUT: Record<
  SgdbAssetKind,
  { readonly minTileWidth: number; readonly aspectClass: string; readonly fitClass: string; readonly singular: string }
> = {
  heroes: {
    minTileWidth: 160,
    aspectClass: "aspect-[16/6]",
    fitClass: "object-cover",
    singular: "hero",
  },
  logos: {
    minTileWidth: 140,
    aspectClass: "aspect-[16/9]",
    fitClass: "object-contain p-2",
    singular: "logo",
  },
  grids: {
    minTileWidth: 110,
    aspectClass: "aspect-[2/3]",
    fitClass: "object-cover",
    singular: "grid",
  },
};

const SKELETON_COUNT = 6;

export default function SteamGridDBGallery({
  appId,
  kind,
  selectedId,
  onSelect,
}: SteamGridDBGalleryProps) {
  const [showNsfw, setShowNsfw] = useState(false);
  const [showHumor, setShowHumor] = useState(false);

  const { assets, loading, error, hasMore, loadMore, retry } =
    useSteamGridDBAssets(appId, kind, { nsfw: showNsfw, humor: showHumor });

  const layout = KIND_LAYOUT[kind];
  const gridStyle = {
    gridTemplateColumns: `repeat(auto-fill, minmax(${layout.minTileWidth}px, 1fr))`,
  };

  const renderContent = () => {
    if (error?.kind === "no-key") {
      return (
        <div className="flex items-start gap-2 rounded border border-border-medium bg-elevated px-3 py-2.5 text-xs text-text-secondary">
          <KeyRound
            size={iconSizes.metadata}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <span>Add your SteamGridDB API key in Settings</span>
        </div>
      );
    }

    if (error?.kind === "failed") {
      return (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded border border-destructive/40 bg-destructive/15 px-3 py-2.5 text-xs text-destructive"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              size={iconSizes.metadata}
              className="mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <span className="min-w-0 break-words">
              {error.message || `Failed to load SteamGridDB ${kind}. Please try again.`}
            </span>
          </div>
          <div>
            <button
              type="button"
              disabled={loading}
              onClick={retry}
              className="min-h-7 inline-flex items-center justify-center rounded border border-destructive/40 bg-base/40 px-2.5 py-1 text-xs font-medium text-destructive transition-colors duration-150 motion-reduce:transition-none hover:bg-base/70 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base disabled:opacity-50 disabled:pointer-events-none"
            >
              Retry
            </button>
          </div>
        </div>
      );
    }

    if (loading && assets.length === 0) {
      return (
        <div className="flex flex-col gap-2">
          <span
            role="status"
            className="inline-flex items-center gap-1.5 text-xs text-text-secondary"
          >
            <Loader2
              size={iconSizes.metadata}
              className="shrink-0 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span>Loading {kind}...</span>
          </span>
          <div
            data-testid="sgdb-gallery-grid"
            className="grid min-w-0 gap-2"
            style={gridStyle}
            aria-hidden="true"
          >
            {Array.from({ length: SKELETON_COUNT }).map((_, index) => (
              <div
                key={index}
                className={`${layout.aspectClass} rounded border border-border-subtle bg-elevated animate-pulse motion-reduce:animate-none`}
              />
            ))}
          </div>
        </div>
      );
    }

    if (assets.length === 0) {
      return (
        <div className="rounded border border-border-subtle bg-elevated px-3 py-4 text-center text-xs text-text-secondary">
          No {kind} found for this game
        </div>
      );
    }

    return (
      <div className="flex max-h-[360px] min-w-0 flex-col gap-2 overflow-y-auto pr-1">
        <div
          data-testid="sgdb-gallery-grid"
          className="grid min-w-0 gap-2"
          style={gridStyle}
        >
          {assets.map((asset) => {
            const isSelected = selectedId === asset.id;
            return (
              <button
                key={asset.id}
                type="button"
                aria-pressed={isSelected}
                aria-label={`Select ${layout.singular} by ${asset.author || "unknown author"} (${asset.width}x${asset.height})`}
                onClick={() => onSelect(asset)}
                className={`group relative ${layout.aspectClass} w-full overflow-hidden rounded border bg-elevated transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                  isSelected
                    ? "border-accent ring-1 ring-inset ring-accent bg-accent/10"
                    : "border-border-subtle hover:border-border-medium"
                }`}
              >
                <img
                  src={asset.thumbUrl}
                  alt={`${layout.singular} by ${asset.author || "unknown author"}`}
                  loading="lazy"
                  className={`h-full w-full ${layout.fitClass}`}
                />
                {asset.epilepsy && (
                  <span className="absolute right-1.5 top-1.5 rounded border border-warning/40 bg-base/90 px-1.5 py-0.5 text-[11px] font-medium leading-none text-warning">
                    Flashing
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {hasMore && (
          <div className="flex justify-center pt-1 pb-0.5">
            <button
              type="button"
              className="min-h-8 inline-flex items-center justify-center gap-1.5 rounded border border-border-medium bg-card px-3 py-1 text-xs font-medium text-text-primary transition-colors duration-150 motion-reduce:transition-none hover:bg-card-hover cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base disabled:opacity-50 disabled:pointer-events-none"
              disabled={loading}
              onClick={loadMore}
            >
              {loading ? (
                <>
                  <Loader2
                    size={iconSizes.metadata}
                    className="shrink-0 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Loading...</span>
                </>
              ) : (
                <span>Load more</span>
              )}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div
        role="group"
        aria-label="SteamGridDB filters"
        className="flex flex-wrap items-center gap-1.5 rounded border border-border-medium bg-base p-1 w-fit max-w-full"
      >
        <button
          type="button"
          aria-pressed={showNsfw}
          className={`${TOGGLE_BUTTON_BASE} ${
            showNsfw ? TOGGLE_BUTTON_ACTIVE : TOGGLE_BUTTON_IDLE
          }`}
          onClick={() => setShowNsfw((prev) => !prev)}
        >
          Show NSFW
        </button>
        <button
          type="button"
          aria-pressed={showHumor}
          className={`${TOGGLE_BUTTON_BASE} ${
            showHumor ? TOGGLE_BUTTON_ACTIVE : TOGGLE_BUTTON_IDLE
          }`}
          onClick={() => setShowHumor((prev) => !prev)}
        >
          Show humor
        </button>
      </div>

      {renderContent()}
    </div>
  );
}
