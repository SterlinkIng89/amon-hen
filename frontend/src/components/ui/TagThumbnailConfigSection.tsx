import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, FolderOpen, Loader2, Trash2 } from "lucide-react";
import { SgdbAsset, TagThumbnailConfig } from "../../types";
import {
  FetchSteamGridDBPreview,
  GetSteamAppID,
  RemoveTagGameArtworkAsset,
  SaveSteamGridDBAssetForTag,
  SelectCustomThumbnailImage,
} from "../../../wailsjs/go/backend/App";
import { parseTagThumbnailConfig } from "../../utils/tagConfigParser";
import { useThumbnailAssets, ThumbnailAssetsResult } from "../../hooks/useThumbnailAssets";
import { generateAndUploadPlaylistCover } from "../../utils/playlistCover";
import { loadThumbnailImageElement } from "../../utils/customThumbnailLoader";
import SteamGridDBGallery from "./SteamGridDBGallery";
import ThumbnailCanvasEditor from "./ThumbnailCanvasEditor";
import ThumbnailElementControls from "./ThumbnailElementControls";
import { iconSizes } from "./iconSizes";
import { Tooltip } from "./Tooltip";
import { ThumbnailRects, ThumbnailElementId } from "../../utils/thumbnailGenerator";
import {
  getCachedThumbnailFont,
  setCachedThumbnailFont,
} from "../../utils/thumbnailFont";

export interface SgdbPreviewAssets {
  readonly baseImage?: HTMLImageElement | null;
  readonly logoImage?: HTMLImageElement | null;
}

export interface TagThumbnailConfigSectionProps {
  readonly tag: string;
  readonly value?: Partial<TagThumbnailConfig>;
  readonly onChange: (config: TagThumbnailConfig) => void;
  readonly vodPlaylistId?: string;
  readonly clipPlaylistId?: string;
  readonly onPlaylistCoverUpdated?: (playlistId: string, thumbUrl: string) => void;
  readonly hidePreviewCanvas?: boolean;
  readonly elementRects?: ThumbnailRects;
  readonly selectedElement?: ThumbnailElementId | null;
  readonly onSelectElement?: (element: ThumbnailElementId | null) => void;
  readonly steamAppId?: string | null;
  readonly thumbnailAssets?: ThumbnailAssetsResult;
  readonly episodeNumber?: number;
  readonly onPreviewAssetsChange?: (preview: SgdbPreviewAssets | null) => void;
}

const DEFAULT_CONFIG: TagThumbnailConfig = {
  enabled: false,
  source_type: "steam",
  steam_asset_type: "header",
  episode_position: "bottom-left",
  episode_format: "pad2",
  font_color: "#ffffff",
  font_family: getCachedThumbnailFont(),
};

type SteamAssetOptionId = NonNullable<TagThumbnailConfig["steam_asset_type"]>;
type SourceOptionId = NonNullable<TagThumbnailConfig["source_type"]>;
type SourceTabId = SourceOptionId | "steamgriddb";
type SgdbTabKind = "heroes" | "logos";

const ARTWORK_SOURCE_OPTIONS: ReadonlyArray<{ readonly id: SourceTabId; readonly label: string }> = [
  { id: "steam", label: "Steam Artwork" },
  { id: "custom", label: "Custom Image" },
  { id: "steamgriddb", label: "SteamGridDB" },
];

const SGDB_ASSET_OPTIONS: ReadonlyArray<{ readonly id: SgdbTabKind; readonly label: string }> = [
  { id: "heroes", label: "Hero" },
  { id: "logos", label: "Logo" },
];

const STEAMGRIDDB_HERO_PATH_RE = /^\/cache\/game_artwork\/.+_hero_[^/]+$/i;

function isSteamGridDBHeroPath(path?: string): boolean {
  return Boolean(path && STEAMGRIDDB_HERO_PATH_RE.test(path));
}

function formatErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error:\s*/i, "").trim() || fallback;
}

type SgdbPreviewState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly kind: SgdbTabKind; readonly asset: SgdbAsset }
  | {
      readonly status: "ready";
      readonly kind: SgdbTabKind;
      readonly asset: SgdbAsset;
      readonly image: HTMLImageElement;
    }
  | {
      readonly status: "error";
      readonly kind: SgdbTabKind;
      readonly asset: SgdbAsset;
      readonly message: string;
    };

const IDLE_PREVIEW_STATE: SgdbPreviewState = { status: "idle" };

function InlineErrorAlert({ message }: { readonly message: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 text-xs text-destructive bg-destructive/15 border border-destructive/40 rounded px-2.5 py-1.5 leading-snug m-0"
    >
      <AlertCircle
        size={iconSizes.metadata}
        className="shrink-0 mt-0.5"
        aria-hidden="true"
      />
      <span className="min-w-0 break-words">{message}</span>
    </p>
  );
}

const STEAM_ASSET_OPTIONS: ReadonlyArray<{ readonly id: SteamAssetOptionId; readonly label: string }> = [
  { id: "header", label: "Header Capsule" },
  { id: "hero", label: "Hero (16:9)" },
];

const SPLIT_LAYOUT_MIN_WIDTH = 1080;
const TWO_COLUMN_DECK_MIN_WIDTH = 760;

const SEGMENT_BUTTON_BASE =
  "min-h-8 px-2 py-1 flex items-center justify-center text-center rounded border transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base disabled:opacity-40 disabled:cursor-not-allowed";
const SEGMENT_BUTTON_ACTIVE = "bg-accent/15 border-accent text-accent";
const SEGMENT_BUTTON_IDLE =
  "bg-card border-border-subtle text-text-secondary hover:bg-card-hover hover:border-border-medium hover:text-text-primary";

export default function TagThumbnailConfigSection({
  tag,
  value,
  onChange,
  vodPlaylistId,
  clipPlaylistId,
  onPlaylistCoverUpdated,
  hidePreviewCanvas = false,
  elementRects,
  selectedElement: propsSelectedElement,
  onSelectElement,
  steamAppId,
  thumbnailAssets: providedAssets,
  episodeNumber = 1,
  onPreviewAssetsChange,
}: TagThumbnailConfigSectionProps) {
  const [localRects, setLocalRects] = useState<ThumbnailRects>({});
  const [internalSelectedElement, setInternalSelectedElement] = useState<ThumbnailElementId | null>(null);
  const layoutContainerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const activeSelectedElement = propsSelectedElement !== undefined ? propsSelectedElement : internalSelectedElement;
  const handleSelectElement = (element: ThumbnailElementId | null) => {
    setInternalSelectedElement(element);
    onSelectElement?.(element);
  };
  const config = useMemo<TagThumbnailConfig>(() => {
    const parsed = parseTagThumbnailConfig(value);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      enabled: value?.enabled !== undefined ? value.enabled : Boolean(parsed?.enabled),
      font_color: value?.font_color || parsed?.font_color || DEFAULT_CONFIG.font_color,
      font_family: value?.font_family || parsed?.font_family || getCachedThumbnailFont(),
    };
  }, [value]);

  const useSplitLayout = !hidePreviewCanvas && containerWidth >= SPLIT_LAYOUT_MIN_WIDTH;
  const useTwoColumnDeck = !useSplitLayout && containerWidth >= TWO_COLUMN_DECK_MIN_WIDTH;

  useEffect(() => {
    const el = layoutContainerRef.current;
    if (!config.enabled || !el) {
      setContainerWidth(0);
      return;
    }

    const measure = () => {
      const nextWidth = Math.round(el.getBoundingClientRect().width);
      setContainerWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [config.enabled]);

  const [localLogoUrlOverride, setLocalLogoUrlOverride] = useState<string | null | undefined>(
    undefined
  );
  const hookAssets = useThumbnailAssets(tag, config, steamAppId, {
    skip: Boolean(providedAssets),
  });
  const {
    steamAssets,
    loadingAssets,
    baseImage,
    logoImage,
    gameTitle,
    customImageError,
  } = providedAssets ?? hookAssets;
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [steamGridDbOpen, setSteamGridDbOpen] = useState(false);
  const [sgdbKind, setSgdbKind] = useState<SgdbTabKind>("heroes");
  const [fetchedSteamAppId, setFetchedSteamAppId] = useState<string | null>(null);
  const [sgdbPreview, setSgdbPreview] = useState<SgdbPreviewState>(IDLE_PREVIEW_STATE);
  const [sgdbActionState, setSgdbActionState] = useState<"idle" | "saving" | "removing">("idle");
  const [sgdbActionError, setSgdbActionError] = useState<string | null>(null);
  const previewRequestIdRef = useRef(0);

  const activeSourceTab: SourceTabId = steamGridDbOpen ? "steamgriddb" : config.source_type;
  const configCustomLogoUrl =
    config.logo_source_type === "custom" ? config.logo_image_path?.trim() || null : null;
  const effectiveSavedLogoUrl =
    localLogoUrlOverride !== undefined ? localLogoUrlOverride : configCustomLogoUrl;
  const hasSavedSgdbHero =
    config.source_type === "custom" && isSteamGridDBHeroPath(config.custom_image_path);
  const hasSavedSgdbLogo = Boolean(effectiveSavedLogoUrl);
  const hasLogo = Boolean(effectiveSavedLogoUrl || steamAssets?.logoUrl);
  const canShowRemoveHero =
    hasSavedSgdbHero &&
    (activeSourceTab === "custom" || (activeSourceTab === "steamgriddb" && sgdbKind === "heroes"));
  const canShowRemoveLogo =
    hasSavedSgdbLogo && activeSourceTab === "steamgriddb" && sgdbKind === "logos";
  const removableSgdbKind: SgdbTabKind | null = canShowRemoveLogo
    ? "logos"
    : canShowRemoveHero
      ? "heroes"
      : null;
  const showSgdbError =
    Boolean(sgdbActionError) && (activeSourceTab === "custom" || activeSourceTab === "steamgriddb");
  const resolvedSgdbAppId = steamAppId !== undefined ? steamAppId : fetchedSteamAppId;
  const selectedSgdbAsset =
    sgdbPreview.status !== "idle" && sgdbPreview.kind === sgdbKind ? sgdbPreview.asset : null;
  const previewImage =
    sgdbPreview.status === "ready" && sgdbPreview.kind === "heroes" ? sgdbPreview.image : null;
  const previewLogoImage =
    sgdbPreview.status === "ready" && sgdbPreview.kind === "logos" ? sgdbPreview.image : null;
  const displayBaseImage = previewImage ?? baseImage;
  const displayLogoImage = previewLogoImage ?? logoImage;

  const onPreviewAssetsChangeRef = useRef(onPreviewAssetsChange);
  onPreviewAssetsChangeRef.current = onPreviewAssetsChange;

  useEffect(() => {
    const callback = onPreviewAssetsChangeRef.current;
    if (!callback) return;
    if (previewImage || previewLogoImage) {
      callback({
        baseImage: previewImage,
        logoImage: previewLogoImage,
      });
    } else {
      callback(null);
    }
  }, [previewImage, previewLogoImage]);

  useEffect(() => {
    return () => {
      onPreviewAssetsChangeRef.current?.(null);
    };
  }, []);

  const clearSgdbPreviewState = useCallback(() => {
    previewRequestIdRef.current += 1;
    setSgdbPreview(IDLE_PREVIEW_STATE);
    setSgdbActionError(null);
  }, []);

  useEffect(() => {
    clearSgdbPreviewState();
    setFetchedSteamAppId(null);
    setLocalLogoUrlOverride(undefined);
  }, [tag, clearSgdbPreviewState]);

  useEffect(() => {
    if (!config.enabled || !steamGridDbOpen || steamAppId !== undefined || !tag) {
      return;
    }
    let isCancelled = false;
    GetSteamAppID(tag)
      .then((appId) => {
        if (!isCancelled) {
          setFetchedSteamAppId(appId?.trim() || null);
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setFetchedSteamAppId(null);
        }
      });
    return () => {
      isCancelled = true;
    };
  }, [config.enabled, steamGridDbOpen, steamAppId, tag]);

  const update = useCallback(
    (patch: Partial<TagThumbnailConfig>) => {
      onChange({
        ...DEFAULT_CONFIG,
        ...config,
        ...patch,
      });
    },
    [config, onChange]
  );

  const handleSourceTabClick = (tabId: SourceTabId) => {
    if (tabId === "steamgriddb") {
      setSteamGridDbOpen(true);
      setSgdbActionError(null);
      return;
    }
    setSteamGridDbOpen(false);
    clearSgdbPreviewState();
    update({ source_type: tabId });
  };

  const handleSgdbKindChange = (nextKind: SgdbTabKind) => {
    if (nextKind === sgdbKind) return;
    setSgdbKind(nextKind);
    clearSgdbPreviewState();
  };

  const handleSelectSgdbAsset = async (asset: SgdbAsset) => {
    const requestedKind = sgdbKind;
    const reqId = ++previewRequestIdRef.current;
    setSgdbPreview({ status: "loading", kind: requestedKind, asset });
    setSgdbActionError(null);

    try {
      const dataUrl = await FetchSteamGridDBPreview(asset.url);
      if (reqId !== previewRequestIdRef.current) return;
      const img = await loadThumbnailImageElement(dataUrl);
      if (reqId !== previewRequestIdRef.current) return;
      if (!img) {
        setSgdbPreview({
          status: "error",
          kind: requestedKind,
          asset,
          message:
            requestedKind === "logos"
              ? "Selected SteamGridDB logo could not be decoded."
              : "Selected SteamGridDB image could not be decoded.",
        });
        return;
      }
      setSgdbPreview({ status: "ready", kind: requestedKind, asset, image: img });
    } catch (err: unknown) {
      if (reqId !== previewRequestIdRef.current) return;
      setSgdbPreview({
        status: "error",
        kind: requestedKind,
        asset,
        message: formatErrorMessage(err, "Failed to load SteamGridDB preview."),
      });
    }
  };

  const handleConfirmSgdbAsset = async () => {
    if (!selectedSgdbAsset || sgdbActionState !== "idle") return;
    setSgdbActionState("saving");
    setSgdbActionError(null);
    try {
      const cacheUrl = await SaveSteamGridDBAssetForTag(tag, sgdbKind, selectedSgdbAsset.url);
      clearSgdbPreviewState();
      setSteamGridDbOpen(false);
      if (sgdbKind === "heroes") {
        update({ source_type: "custom", custom_image_path: cacheUrl, enabled: true });
      } else {
        setLocalLogoUrlOverride(cacheUrl);
      }
    } catch (err: unknown) {
      setSgdbActionError(
        formatErrorMessage(
          err,
          sgdbKind === "logos"
            ? "Failed to save SteamGridDB logo."
            : "Failed to save SteamGridDB image."
        )
      );
    } finally {
      setSgdbActionState("idle");
    }
  };

  const handleRemoveSgdbAsset = async (kind: SgdbTabKind) => {
    if (sgdbActionState !== "idle") return;
    setSgdbActionState("removing");
    setSgdbActionError(null);
    try {
      await RemoveTagGameArtworkAsset(tag, kind);
      clearSgdbPreviewState();
      setSteamGridDbOpen(false);
      if (kind === "heroes") {
        update({ source_type: "steam", custom_image_path: undefined });
      } else {
        setLocalLogoUrlOverride(null);
      }
    } catch (err: unknown) {
      setSgdbActionError(
        formatErrorMessage(
          err,
          kind === "logos"
            ? "Failed to remove SteamGridDB logo."
            : "Failed to remove SteamGridDB image."
        )
      );
    } finally {
      setSgdbActionState("idle");
    }
  };

  const handleFontChange = (newFont: string) => {
    setCachedThumbnailFont(newFont);
    update({ font_family: newFont });
  };

  const [uploadingPlaylist, setUploadingPlaylist] = useState<"vod" | "clip" | null>(null);
  const [coverStatus, setCoverStatus] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const handleUploadCover = async (target: "vod" | "clip", targetId: string) => {
    if (!targetId || uploadingPlaylist) return;
    setUploadingPlaylist(target);
    setCoverStatus(null);
    try {
      const newThumbUrl = await generateAndUploadPlaylistCover({
        playlistId: targetId,
        baseImage: displayBaseImage,
        logoImage: displayLogoImage,
        gameTitle,
        config,
      });
      setCoverStatus({
        type: "success",
        message: `Cover updated for ${target === "vod" ? "VOD" : "Clips"} playlist!`,
      });
      onPlaylistCoverUpdated?.(targetId, newThumbUrl);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setCoverStatus({
        type: "error",
        message: msg.replace(/^Error:\s*/, ""),
      });
    } finally {
      setUploadingPlaylist(null);
    }
  };

  const handleBrowseCustomImage = async () => {
    setPickerError(null);
    try {
      const selected = await SelectCustomThumbnailImage();
      if (selected) {
        update({ custom_image_path: selected, source_type: "custom", enabled: true });
      }
    } catch (err) {
      console.error("Failed to browse custom thumbnail image", err);
      setPickerError(formatErrorMessage(err, "Failed to open image picker."));
    }
  };

  return (
    <div className="flex flex-col gap-3 pt-1">
      {/* Enable toggle */}
      <div className="flex items-center justify-between pb-1">
        <label className="text-xs font-semibold text-text-primary flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            className="checkbox checkbox-xs rounded border-border-subtle"
            checked={config.enabled}
            onChange={(e) => {
              const isEnabled = e.target.checked;
              if (isEnabled) {
                update({
                  enabled: true,
                  source_type: config.source_type || "steam",
                  steam_asset_type: config.steam_asset_type || "header",
                  episode_position: config.episode_position || "bottom-left",
                  episode_format: config.episode_format || "pad2",
                  font_color: config.font_color || "#ffffff",
                });
              } else {
                update({ enabled: false });
              }
            }}
          />
          <span>Automate YouTube thumbnail for this tag</span>
        </label>
      </div>

      {config.enabled && (
        <div
          ref={layoutContainerRef}
          data-testid="thumbnail-config-layout"
          data-layout-mode={useSplitLayout ? "split" : "stacked"}
          className={`pt-2 border-t border-border-subtle animate-fadeIn ${
            useSplitLayout
              ? "grid grid-cols-[minmax(0,1fr)_minmax(360px,420px)] gap-4 items-start"
              : "flex flex-col gap-4"
          }`}
        >
          {/* 16:9 Preview Canvas */}
          {!hidePreviewCanvas && (
            <div className="min-w-0 flex flex-col gap-1.5">
              <span className="text-xs font-medium text-text-secondary">
                Thumbnail Preview
              </span>
              <ThumbnailCanvasEditor
                config={config}
                baseImage={displayBaseImage}
                logoImage={displayLogoImage}
                gameTitle={gameTitle}
                episodeNumber={episodeNumber}
                onConfigChange={update}
                onRenderRects={setLocalRects}
                historyResetKey={tag}
                selectedElement={activeSelectedElement}
                onSelectElement={handleSelectElement}
              />
            </div>
          )}

          {/* Responsive control deck */}
          <div
            className={`min-w-0 grid gap-4 items-stretch ${
              useTwoColumnDeck ? "grid-cols-2" : "grid-cols-1"
            }`}
          >
            {/* Left Card: Artwork & Framing */}
            <div className="h-full min-w-0 flex flex-col gap-3 rounded-md border border-border-medium bg-elevated p-3">
              <span className="text-xs font-semibold text-text-primary">
                Artwork &amp; Framing
              </span>

              {/* Unified flat segmented selector for Artwork Source */}
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-text-secondary">
                  Artwork Source
                </span>
                <div
                  role="group"
                  aria-label="Artwork Source"
                  className="grid grid-cols-3 gap-1 rounded border border-border-medium bg-base p-1"
                >
                  {ARTWORK_SOURCE_OPTIONS.map((opt) => {
                    const isSelected = activeSourceTab === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isSelected}
                        className={`${SEGMENT_BUTTON_BASE} min-w-0 text-xs font-medium ${
                          isSelected ? SEGMENT_BUTTON_ACTIVE : SEGMENT_BUTTON_IDLE
                        }`}
                        onClick={() => handleSourceTabClick(opt.id)}
                      >
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Steam Asset 2-segment selector */}
              {activeSourceTab === "steam" && (
                <div className="min-h-[42px] flex flex-col justify-center gap-1.5">
                  {loadingAssets && !steamAssets ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
                      <Loader2
                        size={iconSizes.metadata}
                        className="animate-spin motion-reduce:animate-none shrink-0"
                        aria-hidden="true"
                      />
                      <span>Searching Steam artwork for "{tag}"...</span>
                    </span>
                  ) : steamAssets ? (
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
                            className={`${SEGMENT_BUTTON_BASE} text-xs font-medium leading-tight ${
                              isSelected ? SEGMENT_BUTTON_ACTIVE : SEGMENT_BUTTON_IDLE
                            }`}
                            onClick={() => update({ steam_asset_type: opt.id })}
                          >
                            <span className="truncate">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 text-xs text-warning bg-warning/10 rounded p-2 border border-warning/30 leading-snug">
                      <AlertTriangle
                        size={iconSizes.metadata}
                        className="shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        No Steam artwork found for "{tag}". You can choose "Custom Image" to upload your own artwork.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Custom Image File picker */}
              {activeSourceTab === "custom" && (
                <div className="min-h-[42px] flex flex-col justify-center gap-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary shrink-0"
                      onClick={handleBrowseCustomImage}
                    >
                      <FolderOpen size={iconSizes.action} aria-hidden="true" />
                      <span>Choose Image File...</span>
                    </button>
                    <span className="text-xs text-text-secondary truncate min-w-0 flex-1">
                      {config.custom_image_path || "No file selected"}
                    </span>
                  </div>
                  {(customImageError || pickerError) && (
                    <InlineErrorAlert message={customImageError || pickerError || ""} />
                  )}
                </div>
              )}

              {/* SteamGridDB Hero / Logo Gallery */}
              {activeSourceTab === "steamgriddb" && (
                <div className="flex min-w-0 flex-col gap-2.5">
                  <div
                    role="group"
                    aria-label="SteamGridDB Asset Type"
                    className="grid grid-cols-2 gap-1 rounded border border-border-medium bg-base p-1"
                  >
                    {SGDB_ASSET_OPTIONS.map((opt) => {
                      const isSelected = sgdbKind === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={isSelected}
                          className={`${SEGMENT_BUTTON_BASE} text-xs font-medium leading-tight ${
                            isSelected ? SEGMENT_BUTTON_ACTIVE : SEGMENT_BUTTON_IDLE
                          }`}
                          onClick={() => handleSgdbKindChange(opt.id)}
                        >
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <SteamGridDBGallery
                    appId={resolvedSgdbAppId}
                    kind={sgdbKind}
                    selectedId={selectedSgdbAsset?.id ?? null}
                    onSelect={(asset) => void handleSelectSgdbAsset(asset)}
                  />
                  {selectedSgdbAsset && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={sgdbPreview.status === "loading" || sgdbActionState !== "idle"}
                        onClick={() => void handleConfirmSgdbAsset()}
                      >
                        {sgdbActionState === "saving" ? (
                          <>
                            <Loader2
                              size={iconSizes.metadata}
                              className="animate-spin motion-reduce:animate-none shrink-0"
                              aria-hidden="true"
                            />
                            <span>Saving...</span>
                          </>
                        ) : sgdbPreview.status === "loading" ? (
                          <>
                            <Loader2
                              size={iconSizes.metadata}
                              className="animate-spin motion-reduce:animate-none shrink-0"
                              aria-hidden="true"
                            />
                            <span>Loading preview...</span>
                          </>
                        ) : (
                          <span>{sgdbKind === "logos" ? "Use this logo" : "Use this image"}</span>
                        )}
                      </button>
                    </div>
                  )}
                  {sgdbPreview.status === "error" &&
                    sgdbPreview.kind === sgdbKind &&
                    !sgdbActionError && <InlineErrorAlert message={sgdbPreview.message} />}
                </div>
              )}

              {(removableSgdbKind !== null || showSgdbError) && (
                <div className="flex min-w-0 flex-col gap-1.5">
                  {removableSgdbKind !== null && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        disabled={sgdbActionState !== "idle"}
                        onClick={() => void handleRemoveSgdbAsset(removableSgdbKind)}
                      >
                        {sgdbActionState === "removing" ? (
                          <>
                            <Loader2
                              size={iconSizes.metadata}
                              className="animate-spin motion-reduce:animate-none shrink-0"
                              aria-hidden="true"
                            />
                            <span>Removing...</span>
                          </>
                        ) : (
                          <>
                            <Trash2 size={iconSizes.metadata} aria-hidden="true" />
                            <span>
                              {removableSgdbKind === "logos"
                                ? "Remove SteamGridDB logo"
                                : "Remove SteamGridDB image"}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                  {showSgdbError && sgdbActionError && (
                    <InlineErrorAlert message={sgdbActionError} />
                  )}
                </div>
              )}

              {/* Compact Playlist Cover Footer Row */}
              {(vodPlaylistId || clipPlaylistId) && (
                <div className="mt-auto flex flex-col gap-2 pt-2 border-t border-border-subtle">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-text-primary">
                      Playlist Cover
                    </span>
                    <span className="text-xs text-text-secondary">
                      No episode badges
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    {[
                      vodPlaylistId
                        ? { target: "vod" as const, id: vodPlaylistId, label: "Upload to VOD Playlist", btnClass: "btn-primary" }
                        : null,
                      clipPlaylistId
                        ? { target: "clip" as const, id: clipPlaylistId, label: "Upload to Clips Playlist", btnClass: "btn-secondary" }
                        : null,
                    ]
                      .filter((item): item is NonNullable<typeof item> => item !== null)
                      .map((item) => (
                        <Tooltip
                          key={item.target}
                          label="Generates and uploads this artwork as the playlist cover without episode badges"
                        >
                          <button
                            type="button"
                            className={`btn btn-sm ${item.btnClass}`}
                            onClick={() => void handleUploadCover(item.target, item.id)}
                            disabled={uploadingPlaylist !== null || (loadingAssets && !displayBaseImage)}
                          >
                            {uploadingPlaylist === item.target ? (
                              <>
                                <Loader2
                                  size={iconSizes.metadata}
                                  className="animate-spin motion-reduce:animate-none shrink-0"
                                  aria-hidden="true"
                                />
                                <span>Uploading...</span>
                              </>
                            ) : (
                              <span>{item.label}</span>
                            )}
                          </button>
                        </Tooltip>
                      ))}
                  </div>
                  {coverStatus && (
                    <div
                      role={coverStatus.type === "error" ? "alert" : "status"}
                      className={`flex items-start gap-2 text-xs px-2.5 py-1.5 rounded border leading-snug ${
                        coverStatus.type === "success"
                          ? "bg-success/15 border-success/30 text-success"
                          : "bg-destructive/15 border-destructive/40 text-destructive"
                      }`}
                    >
                      {coverStatus.type === "success" ? (
                        <CheckCircle2
                          size={iconSizes.metadata}
                          className="shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          size={iconSizes.metadata}
                          className="shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <span className="min-w-0 break-words">{coverStatus.message}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Card: Elements & Placement */}
            <ThumbnailElementControls
              config={config}
              hasLogo={hasLogo}
              hasBaseImage={Boolean(displayBaseImage)}
              defaultTitle={gameTitle}
              onChange={update}
              elementRects={elementRects ?? localRects}
              selectedElement={activeSelectedElement}
              onSelectElement={handleSelectElement}
              onFontChange={handleFontChange}
            />
          </div>
        </div>
      )}
    </div>
  );
}
