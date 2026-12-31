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
  SelectCustomThumbnailImage,
} from "../../../../wailsjs/go/backend/App";
import type { SgdbAsset, TagThumbnailConfig } from "../../../types";
import {
  loadThumbnailImageElement,
  resolveCustomThumbnailSource,
} from "../../../utils/customThumbnailLoader";
import { getElementHalfDimensions } from "../../../utils/thumbnailSnap";
import SteamGridDBGallery from "../SteamGridDBGallery";
import ThumbnailPlacementPad from "../ThumbnailPlacementPad";
import { iconSizes } from "../iconSizes";

export interface LogoLayerInspectorProps {
  readonly tag: string;
  readonly steamAppId: string | null | undefined;
  readonly config: TagThumbnailConfig;
  readonly onChange: (patch: Partial<TagThumbnailConfig>) => void;
  readonly onPreviewImage: (image: HTMLImageElement | null) => void;
}

type LogoSourceChip = "steam" | "steamgriddb" | "upload";

const DEFAULT_LOGO_LAYOUT = { x: 0.2, y: 0.2, scale: 1 } as const;

const SOURCE_CHIPS: ReadonlyArray<{
  readonly id: LogoSourceChip;
  readonly label: string;
}> = [
  { id: "steam", label: "Steam logo" },
  { id: "steamgriddb", label: "SteamGridDB" },
  { id: "upload", label: "Upload" },
];

const STEAMGRIDDB_LOGO_CACHE_RE = /^\/cache\/game_artwork\/.+_logo_[^/]+$/i;
const STEAMGRIDDB_LOGO_URL_RE = /^https?:\/\/([^/]*\.)?steamgriddb\.com\//i;

function isSteamGridDBLogoPath(path?: string): boolean {
  if (!path) return false;
  return (
    STEAMGRIDDB_LOGO_CACHE_RE.test(path) || STEAMGRIDDB_LOGO_URL_RE.test(path)
  );
}

function formatErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error:\s*/i, "").trim() || fallback;
}

function deriveSourceChip(config: TagThumbnailConfig): LogoSourceChip {
  if (config.logo_source_type === "custom") {
    return isSteamGridDBLogoPath(config.logo_image_path)
      ? "steamgriddb"
      : "upload";
  }
  return "steam";
}

function getReadableLogoLabel(config: TagThumbnailConfig): string {
  if (config.logo_source_type === "custom") {
    if (isSteamGridDBLogoPath(config.logo_image_path)) {
      return "SteamGridDB logo";
    }
    return config.logo_image_path ? "Uploaded logo" : "No logo selected";
  }
  return "Steam logo";
}

type SgdbActionState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly asset: SgdbAsset }
  | {
      readonly status: "error";
      readonly message: string;
      readonly asset?: SgdbAsset;
    };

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

export default function LogoLayerInspector({
  tag,
  steamAppId,
  config,
  onChange,
  onPreviewImage,
}: LogoLayerInspectorProps) {
  const [sourceOverride, setSourceOverride] =
    useState<LogoSourceChip | null>(null);
  const [sgdbState, setSgdbState] = useState<SgdbActionState>(IDLE_SGDB_STATE);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState<string>("");
  const [thumbnailError, setThumbnailError] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const onPreviewImageRef = useRef(onPreviewImage);
  onPreviewImageRef.current = onPreviewImage;

  const activeSource: LogoSourceChip =
    sourceOverride ?? deriveSourceChip(config);
  const isCustomLogo = config.logo_source_type === "custom";
  const hasCustomLogo = isCustomLogo && Boolean(config.logo_image_path);
  const readableLabel = getReadableLogoLabel(config);
  const isBusy = sgdbState.status === "loading";

  const selectedSgdbId =
    sgdbState.status === "loading" || sgdbState.status === "error"
      ? (sgdbState.asset?.id ?? null)
      : null;

  const logo = config.logo;
  const logoX = logo?.x ?? DEFAULT_LOGO_LAYOUT.x;
  const logoY = logo?.y ?? DEFAULT_LOGO_LAYOUT.y;
  const logoScale = logo?.scale ?? DEFAULT_LOGO_LAYOUT.scale;
  const logoSize = getElementHalfDimensions("logo", config);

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
      config.logo_source_type === "custom" ? config.logo_image_path : undefined;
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
  }, [config.logo_source_type, config.logo_image_path]);

  const handleSourceChipClick = (chip: LogoSourceChip) => {
    if (chip === activeSource) return;
    setPickerError(null);
    clearPreview();
    if (chip === "steam") {
      setSourceOverride(null);
      if (config.logo_source_type !== "steam") {
        onChange({ logo_source_type: "steam" });
      }
      return;
    }
    setSourceOverride(chip);
  };

  const handleSelectSgdbAsset = async (asset: SgdbAsset) => {
    const reqId = ++requestIdRef.current;
    setPickerError(null);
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
          message: "Selected SteamGridDB logo could not be decoded.",
        });
        return;
      }

      onPreviewImageRef.current(img);
      setSgdbState(IDLE_SGDB_STATE);
      setSourceOverride("steamgriddb");
      onChange({ logo_source_type: "custom", logo_image_path: asset.url });
      onPreviewImageRef.current(null);
    } catch (err: unknown) {
      if (reqId !== requestIdRef.current) return;
      onPreviewImageRef.current(null);
      setSgdbState({
        status: "error",
        asset,
        message: formatErrorMessage(err, "Failed to load SteamGridDB logo."),
      });
    }
  };

  const handleResetToSteamDefault = () => {
    if (!isCustomLogo) return;
    setPickerError(null);
    clearPreview();
    setSourceOverride(null);
    onChange({ logo_source_type: "steam", logo_image_path: undefined });
  };

  const handleBrowseCustomLogo = async () => {
    setPickerError(null);
    try {
      const selected = await SelectCustomThumbnailImage();
      if (selected) {
        clearPreview();
        setSourceOverride("upload");
        onChange({ logo_source_type: "custom", logo_image_path: selected });
      }
    } catch (err: unknown) {
      setPickerError(formatErrorMessage(err, "Failed to open image picker."));
    }
  };

  const handleChangeCoord = (newX: number, newY: number) => {
    onChange({
      logo: {
        enabled: logo?.enabled ?? true,
        x: newX,
        y: newY,
        scale: logoScale,
      },
    });
  };

  const handleChangeScale = (newScale: number) => {
    onChange({
      logo: {
        enabled: logo?.enabled ?? true,
        x: logoX,
        y: logoY,
        scale: newScale,
      },
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-text-secondary">
          Logo source
        </span>
        <div
          role="group"
          aria-label="Logo source"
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

      {hasCustomLogo &&
        (activeSource === "steamgriddb" || activeSource === "upload") && (
          <div className="flex items-center gap-2.5 rounded border border-border-subtle bg-card px-2.5 py-2 min-w-0">
            <span className="h-9 w-16 shrink-0 overflow-hidden rounded-sm border border-border-subtle bg-base flex items-center justify-center">
              {thumbnailUrl ? (
                <img
                  src={thumbnailUrl}
                  alt={readableLabel}
                  className="h-full w-full object-contain"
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
            kind="logos"
            selectedId={selectedSgdbId}
            onSelect={(asset) => void handleSelectSgdbAsset(asset)}
          />
          {sgdbState.status === "loading" && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 text-xs text-text-secondary"
            >
              <Loader2
                size={iconSizes.metadata}
                className="shrink-0 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>Loading preview...</span>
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
              onClick={() => void handleBrowseCustomLogo()}
            >
              <FolderOpen size={iconSizes.action} aria-hidden="true" />
              <span>Choose Image File...</span>
            </button>
            {!hasCustomLogo && (
              <span className="text-xs text-text-secondary truncate min-w-0 flex-1">
                No logo selected
              </span>
            )}
          </div>
          {(pickerError || thumbnailError) && (
            <InlineErrorAlert message={pickerError || thumbnailError || ""} />
          )}
        </div>
      )}

      {isCustomLogo && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={isBusy}
            onClick={handleResetToSteamDefault}
          >
            <RotateCcw size={iconSizes.metadata} aria-hidden="true" />
            <span>Reset to Steam default</span>
          </button>
        </div>
      )}

      <div className="border-t border-border-subtle pt-3">
        <ThumbnailPlacementPad
          label="Logo"
          x={logoX}
          y={logoY}
          scale={logoScale}
          minScale={0.4}
          maxScale={2.5}
          elementSize={logoSize}
          onChangeCoord={handleChangeCoord}
          onChangeScale={handleChangeScale}
        />
      </div>
    </div>
  );
}
