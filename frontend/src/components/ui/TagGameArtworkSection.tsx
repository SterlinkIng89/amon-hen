import { useEffect, useState } from "react";
import { AlertCircle, ImageOff, Loader2, Trash2, Upload } from "lucide-react";
import {
  GetSteamAppID,
  RemoveTagGameArtworkAsset,
  SaveSteamGridDBAssetForTag,
  SetTagGameArtwork,
  UploadTagGameArtworkFile,
} from "../../../wailsjs/go/backend/App";
import { GameArtworkConfig, SgdbAsset } from "../../types";
import SteamGridDBGallery from "./SteamGridDBGallery";
import { iconSizes } from "./iconSizes";

export interface TagGameArtworkSectionProps {
  readonly tag: string;
  readonly artwork?: GameArtworkConfig;
  readonly onArtworkChange: (next: GameArtworkConfig) => void;
  readonly steamAppId?: string | null;
}

type ArtworkSlot = "poster" | "hero";

interface SlotDescriptor {
  readonly slot: ArtworkSlot;
  readonly title: string;
  readonly subtitle: string;
  readonly aspectClass: string;
  readonly placeholder: string;
}

const ARTWORK_SLOTS: readonly SlotDescriptor[] = [
  {
    slot: "poster",
    title: "Card Poster (2:3)",
    subtitle: "Used in vertical game cards and timeline stacks.",
    aspectClass: "aspect-[2/3] max-w-[140px]",
    placeholder: "https://example.com/poster.jpg",
  },
  {
    slot: "hero",
    title: "Banner / Hero (16:9)",
    subtitle: "Used in wide highlight cards and top game headers.",
    aspectClass: "aspect-video w-full",
    placeholder: "https://example.com/hero.jpg",
  },
];

type GridActionState = "idle" | "saving" | "removing";

function ArtworkErrorAlert({ message }: { readonly message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 text-xs text-destructive bg-destructive/15 border border-destructive/40 rounded px-2.5 py-1.5 leading-snug"
    >
      <AlertCircle
        size={iconSizes.metadata}
        className="shrink-0 mt-0.5"
        aria-hidden="true"
      />
      <span className="min-w-0 break-words">{message}</span>
    </div>
  );
}

interface ArtworkSlotCardProps {
  readonly descriptor: SlotDescriptor;
  readonly tag: string;
  readonly currentUrl: string;
  readonly otherUrl: string;
  readonly onCommit: (slot: ArtworkSlot, nextUrl: string) => void;
}

function ArtworkSlotCard({
  descriptor,
  tag,
  currentUrl,
  otherUrl,
  onCommit,
}: ArtworkSlotCardProps) {
  const { slot, title, subtitle, aspectClass, placeholder } = descriptor;
  const [urlInput, setUrlInput] = useState(currentUrl);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [previewFailed, setPreviewFailed] = useState(false);

  useEffect(() => {
    setUrlInput(currentUrl);
    setErrorMsg("");
    setPreviewFailed(false);
  }, [currentUrl, tag]);

  const trimmedInput = urlInput.trim();
  const hasArtwork = Boolean(currentUrl);

  const persistUrls = async (nextSlotUrl: string) => {
    const posterUrl = slot === "poster" ? nextSlotUrl : otherUrl;
    const heroUrl = slot === "hero" ? nextSlotUrl : otherUrl;
    await SetTagGameArtwork(tag, posterUrl, heroUrl);
    onCommit(slot, nextSlotUrl);
  };

  const runSlotAction = async (action: () => Promise<void>) => {
    if (isBusy) return;
    setIsBusy(true);
    setErrorMsg("");
    try {
      await action();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpload = () =>
    runSlotAction(async () => {
      const uploadedUrl = await UploadTagGameArtworkFile(tag, slot);
      if (uploadedUrl) {
        setUrlInput(uploadedUrl);
        setPreviewFailed(false);
        onCommit(slot, uploadedUrl);
      }
    });

  const handleApplyUrl = () => {
    if (!trimmedInput) return;
    return runSlotAction(async () => {
      await persistUrls(trimmedInput);
      setPreviewFailed(false);
    });
  };

  const handleClear = () =>
    runSlotAction(async () => {
      await persistUrls("");
      setUrlInput("");
      setPreviewFailed(false);
    });

  return (
    <div className="flex flex-col gap-3 p-3.5 rounded-lg border border-border-subtle bg-surface min-w-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="text-xs font-semibold text-text-primary m-0">
            {title}
          </h4>
          <p className="text-xs text-text-muted m-0 mt-0.5 leading-relaxed">
            {subtitle}
          </p>
        </div>
        {hasArtwork && (
          <button
            type="button"
            onClick={handleClear}
            disabled={isBusy}
            aria-label={`Clear ${title}`}
            className="btn btn-sm btn-secondary shrink-0"
          >
            Clear
          </button>
        )}
      </div>

      <div
        className={`${aspectClass} rounded-md border border-border-subtle bg-elevated overflow-hidden flex items-center justify-center`}
      >
        {hasArtwork && !previewFailed ? (
          <img
            src={currentUrl}
            alt={`${tag} ${title}`}
            className="w-full h-full object-cover"
            onError={() => setPreviewFailed(true)}
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-1.5 p-3 text-center">
            <ImageOff
              size={iconSizes.emphasis}
              className="text-text-muted shrink-0"
              aria-hidden="true"
            />
            <span className="text-xs font-medium text-text-secondary">
              {previewFailed ? "Preview unavailable" : "No custom artwork"}
            </span>
            <span className="text-xs text-text-muted leading-snug">
              {previewFailed
                ? "Check the image URL or upload a local file."
                : "Upload an image or paste a URL below."}
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleUpload}
            disabled={isBusy}
            className="btn btn-sm btn-secondary"
          >
            {isBusy ? (
              <Loader2
                size={iconSizes.action}
                className="animate-spin motion-reduce:animate-none shrink-0"
                aria-hidden="true"
              />
            ) : (
              <Upload
                size={iconSizes.action}
                className="shrink-0"
                aria-hidden="true"
              />
            )}
            <span>{isBusy ? "Working..." : "Upload Image"}</span>
          </button>
          <span className="text-xs text-text-muted">
            or paste an image URL below
          </span>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              if (errorMsg) setErrorMsg("");
            }}
            placeholder={placeholder}
            aria-label={`${title} URL`}
            disabled={isBusy}
            className="control flex-1 min-w-0"
          />
          <button
            type="button"
            onClick={handleApplyUrl}
            disabled={isBusy || !trimmedInput}
            className="btn btn-primary whitespace-nowrap shrink-0"
          >
            Apply
          </button>
        </div>

        {errorMsg && <ArtworkErrorAlert message={errorMsg} />}
      </div>
    </div>
  );
}

interface ArtworkGridsCardProps {
  readonly tag: string;
  readonly gridUrl: string;
  readonly steamAppId?: string | null;
  readonly onGridChange: (nextGridUrl: string | undefined) => void;
}

function ArtworkGridsCard({
  tag,
  gridUrl,
  steamAppId,
  onGridChange,
}: ArtworkGridsCardProps) {
  const [fetchedAppId, setFetchedAppId] = useState<string | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<SgdbAsset | null>(null);
  const [actionState, setActionState] = useState<GridActionState>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [previewFailed, setPreviewFailed] = useState(false);

  const isBusy = actionState !== "idle";
  const resolvedAppId = steamAppId !== undefined ? steamAppId : fetchedAppId;
  const hasSavedGrid = Boolean(gridUrl);

  useEffect(() => {
    setSelectedAsset(null);
    setErrorMsg("");
    setPreviewFailed(false);
  }, [tag, gridUrl]);

  useEffect(() => {
    if (steamAppId !== undefined || !tag) {
      setFetchedAppId(null);
      return;
    }

    let isCancelled = false;
    GetSteamAppID(tag)
      .then((appId) => {
        if (!isCancelled) {
          setFetchedAppId(appId?.trim() || null);
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setFetchedAppId(null);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [steamAppId, tag]);

  const runGridAction = async (
    nextState: Exclude<GridActionState, "idle">,
    action: () => Promise<void>,
  ) => {
    if (isBusy) return;
    setActionState(nextState);
    setErrorMsg("");
    try {
      await action();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setActionState("idle");
    }
  };

  const handleSaveGrid = () => {
    if (!selectedAsset) return;
    return runGridAction("saving", async () => {
      const savedUrl = await SaveSteamGridDBAssetForTag(
        tag,
        "grids",
        selectedAsset.url,
      );
      setSelectedAsset(null);
      setPreviewFailed(false);
      onGridChange(savedUrl || undefined);
    });
  };

  const handleRemoveGrid = () =>
    runGridAction("removing", async () => {
      await RemoveTagGameArtworkAsset(tag, "grids");
      setPreviewFailed(false);
      onGridChange(undefined);
    });

  return (
    <div className="flex flex-col gap-3 p-3.5 rounded-lg border border-border-subtle bg-surface min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="text-xs font-semibold text-text-primary m-0">
            Grids (SteamGridDB)
          </h4>
          <p className="text-xs text-text-muted m-0 mt-0.5 leading-relaxed">
            Save a SteamGridDB grid for this game to keep for later.
          </p>
        </div>
        {hasSavedGrid && (
          <button
            type="button"
            onClick={handleRemoveGrid}
            disabled={isBusy}
            aria-label="Remove saved grid"
            className="btn btn-sm btn-secondary shrink-0"
          >
            {actionState === "removing" ? (
              <Loader2
                size={iconSizes.action}
                className="animate-spin motion-reduce:animate-none shrink-0"
                aria-hidden="true"
              />
            ) : (
              <Trash2
                size={iconSizes.action}
                className="shrink-0"
                aria-hidden="true"
              />
            )}
            <span>{actionState === "removing" ? "Removing..." : "Remove"}</span>
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-4 items-start min-w-0">
        <div className="w-full max-w-[140px] shrink-0 aspect-[2/3] rounded-md border border-border-subtle bg-elevated overflow-hidden flex items-center justify-center">
          {hasSavedGrid && !previewFailed ? (
            <img
              src={gridUrl}
              alt={`${tag} saved grid`}
              className="w-full h-full object-cover"
              onError={() => setPreviewFailed(true)}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-1.5 p-3 text-center">
              <ImageOff
                size={iconSizes.emphasis}
                className="text-text-muted shrink-0"
                aria-hidden="true"
              />
              <span className="text-xs font-medium text-text-secondary">
                {previewFailed ? "Preview unavailable" : "No saved grid"}
              </span>
              <span className="text-xs text-text-muted leading-snug">
                {previewFailed
                  ? "Remove it or save a different grid."
                  : "Pick a grid from the gallery to save."}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 flex-1 min-w-0 w-full">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-text-muted">
              {selectedAsset
                ? `Selected: ${selectedAsset.width}x${selectedAsset.height}${selectedAsset.author ? ` - ${selectedAsset.author}` : ""}`
                : "Select a grid tile below, then confirm to save."}
            </span>
            <button
              type="button"
              onClick={handleSaveGrid}
              disabled={isBusy || !selectedAsset}
              className="btn btn-sm btn-primary whitespace-nowrap shrink-0"
            >
              {actionState === "saving" && (
                <Loader2
                  size={iconSizes.action}
                  className="animate-spin motion-reduce:animate-none shrink-0"
                  aria-hidden="true"
                />
              )}
              <span>{actionState === "saving" ? "Saving..." : "Save Grid"}</span>
            </button>
          </div>

          {errorMsg && <ArtworkErrorAlert message={errorMsg} />}

          <SteamGridDBGallery
            appId={resolvedAppId}
            kind="grids"
            selectedId={selectedAsset?.id ?? null}
            onSelect={(asset) => {
              setSelectedAsset(asset);
              if (errorMsg) setErrorMsg("");
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function TagGameArtworkSection({
  tag,
  artwork,
  onArtworkChange,
  steamAppId,
}: TagGameArtworkSectionProps) {
  const posterUrl = artwork?.poster_url ?? "";
  const heroUrl = artwork?.hero_url ?? "";
  const gridUrl = artwork?.grid_url ?? "";

  const handleCommit = (slot: ArtworkSlot, nextUrl: string) => {
    const next: GameArtworkConfig = {
      ...artwork,
      poster_url: slot === "poster" ? nextUrl || undefined : posterUrl || undefined,
      hero_url: slot === "hero" ? nextUrl || undefined : heroUrl || undefined,
    };
    onArtworkChange(next);
  };

  const handleGridChange = (nextGridUrl: string | undefined) => {
    onArtworkChange({
      ...artwork,
      grid_url: nextGridUrl,
    });
  };

  return (
    <div className="flex flex-col gap-3 p-4 border border-border-subtle rounded-lg bg-elevated/40 min-w-0">
      <div className="flex items-center justify-between pb-2 border-b border-border-subtle">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-text-primary m-0">
            Custom Game Artwork
          </h3>
          <p className="text-xs text-text-muted m-0 mt-0.5 leading-relaxed">
            Override Steam artwork or provide images for non-Steam games.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        {ARTWORK_SLOTS.map((descriptor) => (
          <ArtworkSlotCard
            key={descriptor.slot}
            descriptor={descriptor}
            tag={tag}
            currentUrl={descriptor.slot === "poster" ? posterUrl : heroUrl}
            otherUrl={descriptor.slot === "poster" ? heroUrl : posterUrl}
            onCommit={handleCommit}
          />
        ))}
      </div>

      <ArtworkGridsCard
        tag={tag}
        gridUrl={gridUrl}
        steamAppId={steamAppId}
        onGridChange={handleGridChange}
      />
    </div>
  );
}
