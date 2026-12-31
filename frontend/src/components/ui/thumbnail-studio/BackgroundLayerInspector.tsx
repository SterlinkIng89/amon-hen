import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
} from "lucide-react";
import {
  FetchSteamGridDBPreview,
  RemoveTagGameArtworkAsset,
  SaveSteamGridDBAssetForTag,
  SelectCustomThumbnailImage,
} from "../../../../wailsjs/go/backend/App";
import type { SgdbAsset, TagThumbnailConfig } from "../../../types";
import {
  loadThumbnailImageElement,
  resolveCustomThumbnailSource,
} from "../../../utils/customThumbnailLoader";
import SteamGridDBGallery from "../SteamGridDBGallery";
import { iconSizes } from "../iconSizes";

export interface BackgroundLayerInspectorProps {
  readonly tag: string;
  readonly steamAppId: string | null | undefined;
  readonly config: TagThumbnailConfig;
  readonly onChange: (patch: Partial<TagThumbnailConfig>) => void;
  readonly onPreviewImage: (image: HTMLImageElement | null) => void;
}

type BackgroundSourceChip = "steam" | "steamgriddb" | "upload";
type SteamAssetOptionId = NonNullable<TagThumbnailConfig["steam_asset_type"]>;

const SOURCE_CHIPS: ReadonlyArray<{
  readonly id: BackgroundSourceChip;
  readonly label: string;
}> = [
  { id: "steam", label: "Steam" },
  { id: "steamgriddb", label: "SteamGridDB" },
  { id: "upload", label: "Upload" },
];

const STEAM_ASSET_OPTIONS: ReadonlyArray<{
  readonly id: SteamAssetOptionId;
  readonly label: string;
}> = [
  { id: "header", label: "Header Capsule" },
  { id: "hero", label: "Hero (16:9)" },
];

const STEAMGRIDDB_HERO_PATH_RE = /^\/cache\/game_artwork\/.+_hero_[^/]+$/i;

function isSteamGridDBHeroPath(path?: string): boolean {
  return Boolean(path && STEAMGRIDDB_HERO_PATH_RE.test(path));
}

function formatErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error:\s*/i, "").trim() || fallback;
}

function deriveSourceChip(config: TagThumbnailConfig): BackgroundSourceChip {
  if (config.source_type === "custom") {
    return isSteamGridDBHeroPath(config.custom_image_path)
      ? "steamgriddb"
      : "upload";
  }
  return "steam";
}

function getReadableSourceLabel(config: TagThumbnailConfig): string {
  if (config.source_type === "custom") {
    if (isSteamGridDBHeroPath(config.custom_image_path)) {
      return "SteamGridDB hero";
    }
    return config.custom_image_path ? "Uploaded image" : "No image selected";
  }
  return (config.steam_asset_type || "header") === "hero"
    ? "Steam hero (16:9)"
    : "Steam header capsule";
}

type SgdbActionState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly asset: SgdbAsset }
  | { readonly status: "saving"; readonly asset: SgdbAsset }
  | { readonly status: "removing" }
  | { readonly status: "error"; readonly message: string; readonly asset?: SgdbAsset };

const IDLE_SGDB_STATE: SgdbActionState = { status: "idle" };

const SEGMENT_BUTTON_BASE =
  "min-h-8 px-2 py-1 flex items-center justify-center text-center rounded border transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base disabled:opacity-40 disabled:cursor-not-allowed";
const SEGMENT_BUTTON_ACTIVE = "bg-accent/15 border-accent text-accent";
const SEGMENT_BUTTON_IDLE =
  "bg-card border-border-subtle text-text-secondary hover:bg-card-hover hover:border-border-medium hover:text-text-primary";

function InlineErrorAlert({ message }: { readonly message: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded border border-destructive/40 bg-destructive/15 px-2.5 py-1.5 text-xs leading-snug text-destructive m-0"
    >
      <AlertCircle
        size={iconSizes.metadata}
        className="mt-0.5 shrink-0"
        aria-hidden="true"
      />
      <span className="min-w-0 break-words">{message}</span>
    </p>
  );
}

export default function BackgroundLayerInspector({
  tag,
  steamAppId,
  config,
  onChange,
  onPreviewImage,
}: BackgroundLayerInspectorProps) {
  const [sourceOverride, setSourceOverride] =
    useState<BackgroundSourceChip | null>(null);
  const [sgdbState, setSgdbState] = useState<SgdbActionState>(IDLE_SGDB_STATE);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState<string>("");
  const [thumbnailError, setThumbnailError] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const onPreviewImageRef = useRef(onPreviewImage);
  onPreviewImageRef.current = onPreviewImage;

  const activeSource: BackgroundSourceChip =
    sourceOverride ?? deriveSourceChip(config);
  const hasSavedSgdbHero =
    config.source_type === "custom" &&
    isSteamGridDBHeroPath(config.custom_image_path);
  const hasCustomImage =
    config.source_type === "custom" && Boolean(config.custom_image_path);
  const readableLabel = getReadableSourceLabel(config);
  const isBusy =
    sgdbState.status === "loading" ||
    sgdbState.status === "saving" ||
    sgdbState.status === "removing";

  const selectedSgdbId =
    sgdbState.status === "loading" ||
    sgdbState.status === "saving" ||
    sgdbState.status === "error"
      ? (sgdbState.asset?.id ?? null)
      : null;

  const clearPreview = useCallback(() => {
    requestIdRef.current += 1;
    setSgdbState(IDLE_SGDB_STATE);
    onPreviewImageRef.current(null);
  }, []);

  useEffect(() => {
    setSourceOverride(null);
    setPickerError(null);
    clearPreview();
  }, [tag, clearPreview]);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      onPreviewImageRef.current(null);
    };
  }, []);

  useEffect(() => {
    const customPath =
      config.source_type === "custom" ? config.custom_image_path : undefined;
    if (!customPath) {
      setThumbnailUrl("");
      setThumbnailError(null);
      return;
    }

    let isCancelled = false;
    resolveCustomThumbnailSource(customPath).then((result) => {
      if (isCancelled) return;
      if (result.error) {
        setThumbnailUrl("");
        setThumbnailError(result.error);
      } else {
        setThumbnailUrl(result.url);
        setThumbnailError(null);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [config.source_type, config.custom_image_path]);

  const handleSourceChipClick = (chip: BackgroundSourceChip) => {
    if (chip === activeSource) return;
    setPickerError(null);
    clearPreview();
    if (chip === "steam") {
      setSourceOverride(null);
      if (config.source_type !== "steam") {
        onChange({ source_type: "steam" });
      }
      return;
    }
    setSourceOverride(chip);
  };

  const handleSelectSgdbAsset = async (asset: SgdbAsset) => {
    const reqId = ++requestIdRef.current;
    setSgdbState({ status: "loading", asset });

    try {
      const dataUrl = await FetchSteamGridDBPreview(asset.url);
      if (reqId !== requestIdRef.current) return;

      const img = await loadThumbnailImageElement(dataUrl);
      if (reqId !== requestIdRef.current) return;

      if (!img) {
        onPreviewImageRef.current(null);
        setSgdbState({
          status: "error",
          asset,
          message: "Selected SteamGridDB image could not be decoded.",
        });
        return;
      }

      onPreviewImageRef.current(img);
      setSgdbState({ status: "saving", asset });

      const cacheUrl = await SaveSteamGridDBAssetForTag(tag, "heroes", asset.url);
      if (reqId !== requestIdRef.current) return;

      setSgdbState(IDLE_SGDB_STATE);
      onPreviewImageRef.current(null);
      setSourceOverride("steamgriddb");
      onChange({ source_type: "custom", custom_image_path: cacheUrl });
    } catch (err: unknown) {
      if (reqId !== requestIdRef.current) return;
      onPreviewImageRef.current(null);
      setSgdbState({
        status: "error",
        asset,
        message: formatErrorMessage(err, "Failed to save SteamGridDB image."),
      });
    }
  };

  const handleResetToSteamDefault = async () => {
    if (!hasSavedSgdbHero || isBusy) return;
    setPickerError(null);
    setSgdbState({ status: "removing" });
    try {
      await RemoveTagGameArtworkAsset(tag, "heroes");
      clearPreview();
      setSourceOverride(null);
      onChange({ source_type: "steam", custom_image_path: undefined });
    } catch (err: unknown) {
      setSgdbState({
        status: "error",
        message: formatErrorMessage(
          err,
          "Failed to remove SteamGridDB image."
        ),
      });
    }
  };

  const handleBrowseCustomImage = async () => {
    setPickerError(null);
    try {
      const selected = await SelectCustomThumbnailImage();
      if (selected) {
        clearPreview();
        setSourceOverride("upload");
        onChange({ source_type: "custom", custom_image_path: selected });
      }
    } catch (err: unknown) {
      setPickerError(formatErrorMessage(err, "Failed to open image picker."));
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-text-secondary">
          Background source
        </span>
        <div
          role="group"
          aria-label="Background source"
          className="grid grid-cols-3 gap-1 rounded border border-border-medium bg-base p-1"
        >
          {SOURCE_CHIPS.map((chip) => {
            const isSelected = activeSource === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleSourceChipClick(chip.id)}
                className={`${SEGMENT_BUTTON_BASE} min-w-0 text-xs font-medium ${
                  isSelected ? SEGMENT_BUTTON_ACTIVE : SEGMENT_BUTTON_IDLE
                }`}
              >
                <span className="truncate">{chip.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeSource === "steam" && (
        <div
          role="group"
          aria-label="Steam Asset Type"
          className="grid grid-cols-2 gap-1 rounded border border-border-medium bg-base p-1"
        >
          {STEAM_ASSET_OPTIONS.map((opt) => {
            const isSelected = (config.steam_asset_type || "header") === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onChange({ steam_asset_type: opt.id })}
                className={`${SEGMENT_BUTTON_BASE} text-xs font-medium leading-tight ${
                  isSelected ? SEGMENT_BUTTON_ACTIVE : SEGMENT_BUTTON_IDLE
                }`}
              >
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {hasCustomImage && (activeSource === "steamgriddb" || activeSource === "upload") && (
        <div className="flex items-center gap-2.5 rounded border border-border-subtle bg-card px-2.5 py-2 min-w-0">
          <span className="h-9 w-16 shrink-0 overflow-hidden rounded-sm border border-border-subtle bg-base flex items-center justify-center">
            {thumbnailUrl ? (
              <img
                src={thumbnailUrl}
                alt={readableLabel}
                className="h-full w-full object-cover"
              />
            ) : (
              <ImageIcon
                size={iconSizes.metadata}
                className="text-text-secondary shrink-0"
                aria-hidden="true"
              />
            )}
          </span>
          <span className="min-w-0 flex-1 text-xs font-medium text-text-primary truncate">
            {readableLabel}
          </span>
        </div>
      )}

      {activeSource === "steamgriddb" && (
        <div className="flex min-w-0 flex-col gap-2">
          <SteamGridDBGallery
            appId={steamAppId ?? null}
            kind="heroes"
            selectedId={selectedSgdbId}
            onSelect={(asset) => void handleSelectSgdbAsset(asset)}
          />
          {(sgdbState.status === "loading" || sgdbState.status === "saving") && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 text-xs text-text-secondary"
            >
              <Loader2
                size={iconSizes.metadata}
                className="shrink-0 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>
                {sgdbState.status === "saving"
                  ? "Applying SteamGridDB hero..."
                  : "Loading preview..."}
              </span>
            </span>
          )}
          {sgdbState.status === "error" && (
            <InlineErrorAlert message={sgdbState.message} />
          )}
        </div>
      )}

      {activeSource === "upload" && (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              className="btn btn-sm btn-secondary shrink-0"
              onClick={() => void handleBrowseCustomImage()}
            >
              <FolderOpen size={iconSizes.action} aria-hidden="true" />
              <span>Choose Image File...</span>
            </button>
            {!hasCustomImage && (
              <span className="text-xs text-text-secondary truncate min-w-0 flex-1">
                No image selected
              </span>
            )}
          </div>
          {(pickerError || thumbnailError) && (
            <InlineErrorAlert message={pickerError || thumbnailError || ""} />
          )}
        </div>
      )}

      {hasSavedSgdbHero && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={isBusy}
            onClick={() => void handleResetToSteamDefault()}
          >
            {sgdbState.status === "removing" ? (
              <>
                <Loader2
                  size={iconSizes.metadata}
                  className="shrink-0 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>Resetting...</span>
              </>
            ) : (
              <>
                <RotateCcw size={iconSizes.metadata} aria-hidden="true" />
                <span>Reset to Steam default</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
