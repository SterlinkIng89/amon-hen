import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { AlertCircle } from "lucide-react";
import {
  GetCustomThumbnail,
  SaveCustomThumbnail,
} from "../../../../wailsjs/go/backend/App";
import { useStudioLayoutMode } from "../../../hooks/useStudioLayoutMode";
import { useThumbnailAssets } from "../../../hooks/useThumbnailAssets";
import {
  useThumbnailAutosave,
  type ThumbnailAutosaveStatus,
} from "../../../hooks/useThumbnailAutosave";
import { useThumbnailVariants } from "../../../hooks/useThumbnailVariants";
import type { SteamGameArtwork, TagThumbnailConfig } from "../../../types";
import {
  getCachedThumbnailFont,
  setCachedThumbnailFont,
} from "../../../utils/thumbnailFont";
import type { ThumbnailElementId } from "../../../utils/thumbnailGenerator";
import {
  getTagTemplatePreviewKey,
  getTagTemplateVariantPreviewKey,
} from "../../../utils/tagConfigParser";
import { renderTagThumbnailDataUrl } from "../../../utils/thumbnailRender";
import { ThumbnailVariantPicker } from "../../youtube/catalog/ThumbnailVariantPicker";
import ThumbnailCanvasEditor from "../ThumbnailCanvasEditor";
import { iconSizes } from "../iconSizes";
import BackgroundLayerInspector from "./BackgroundLayerInspector";
import BadgeLayerInspector from "./BadgeLayerInspector";
import LogoLayerInspector from "./LogoLayerInspector";
import ThumbnailLayerList, { type StudioLayerRow } from "./ThumbnailLayerList";
import ThumbnailPublishFooter from "./ThumbnailPublishFooter";
import TitleLayerInspector from "./TitleLayerInspector";
import type { StudioLayerId, StudioPublishAction } from "./studioTypes";

export interface StudioAssetsSnapshot {
  readonly baseImage: HTMLImageElement | null;
  readonly logoImage: HTMLImageElement | null;
  readonly gameTitle: string;
  readonly steamAssets: SteamGameArtwork | null;
  readonly loadingAssets: boolean;
}

export interface ThumbnailStudioProps {
  readonly tag: string;
  readonly host: "channel" | "library";
  readonly steamAppId: string | null | undefined;
  readonly sampleEpisode: number;
  readonly publishActions: readonly StudioPublishAction[];
  readonly publishHint: string;
  readonly publishStatus?: {
    readonly type: "success" | "error";
    readonly message: string;
  } | null;
  readonly disabled?: boolean;
  readonly onConfigChange?: (config: TagThumbnailConfig) => void;
  readonly onAssetsChange?: (assets: StudioAssetsSnapshot) => void;
  readonly onAutosaveStatusChange?: (status: ThumbnailAutosaveStatus) => void;
  readonly onActivePreviewSaved?: (tag: string, previewDataUrl: string) => void;
}

const DEFAULT_CONFIG: TagThumbnailConfig = {
  enabled: true,
  source_type: "steam",
  steam_asset_type: "header",
  episode_position: "bottom-left",
  episode_format: "pad2",
  font_color: "#ffffff",
  font_family: getCachedThumbnailFont(),
};

const STEAMGRIDDB_HERO_PATH_RE = /^\/cache\/game_artwork\/.+_hero_[^/]+$/i;
const STEAMGRIDDB_LOGO_CACHE_RE = /^\/cache\/game_artwork\/.+_logo_[^/]+$/i;
const STEAMGRIDDB_LOGO_URL_RE = /^https?:\/\/([^/]*\.)?steamgriddb\.com\//i;

function isSteamGridDBHeroPath(path?: string): boolean {
  return Boolean(path && STEAMGRIDDB_HERO_PATH_RE.test(path));
}

function isSteamGridDBLogoPath(path?: string): boolean {
  if (!path) return false;
  return (
    STEAMGRIDDB_LOGO_CACHE_RE.test(path) || STEAMGRIDDB_LOGO_URL_RE.test(path)
  );
}

function layerToCanvasElement(layer: StudioLayerId): ThumbnailElementId | null {
  if (layer === "badge") return "episode";
  if (layer === "logo") return "logo";
  if (layer === "title") return "title";
  return null;
}

function canvasElementToLayer(element: ThumbnailElementId | null): StudioLayerId {
  if (element === "episode") return "badge";
  if (element === "logo") return "logo";
  if (element === "title") return "title";
  return "background";
}

function buildBackgroundSummary(config: TagThumbnailConfig): string {
  if (config.source_type === "custom") {
    if (isSteamGridDBHeroPath(config.custom_image_path)) {
      return "SteamGridDB hero";
    }
    return config.custom_image_path ? "Uploaded image" : "No image";
  }
  return (config.steam_asset_type ?? "header") === "hero"
    ? "Steam hero"
    : "Steam header";
}

function buildLogoSummary(config: TagThumbnailConfig): string {
  if (config.logo?.enabled === false) {
    return "Hidden";
  }
  if (config.logo_source_type === "custom") {
    if (isSteamGridDBLogoPath(config.logo_image_path)) {
      return "SteamGridDB";
    }
    return config.logo_image_path ? "Uploaded" : "No logo";
  }
  return "Steam logo";
}

function buildBadgeSummary(config: TagThumbnailConfig): string {
  if (config.episode_format === "hash") return "Format #01";
  if (config.episode_format === "ep") return "Format EP 01";
  return "Format 01";
}

function buildTitleSummary(config: TagThumbnailConfig, gameTitle: string): string {
  if (!config.title?.enabled) {
    return "Hidden";
  }
  const customText = config.title.text_override?.trim();
  if (customText) return customText;
  return gameTitle || "Game title";
}

function normalizeConfig(raw?: Partial<TagThumbnailConfig>): TagThumbnailConfig {
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    enabled: raw?.enabled ?? true,
    source_type: raw?.source_type ?? "steam",
    steam_asset_type: raw?.steam_asset_type ?? "header",
    episode_position: raw?.episode_position ?? "bottom-left",
    episode_format: raw?.episode_format ?? "pad2",
    font_color: raw?.font_color || DEFAULT_CONFIG.font_color,
    font_family: raw?.font_family || getCachedThumbnailFont(),
  };
}

export default function ThumbnailStudio({
  tag,
  host,
  steamAppId,
  sampleEpisode,
  publishActions,
  publishHint,
  publishStatus = null,
  disabled = false,
  onConfigChange,
  onAssetsChange,
  onAutosaveStatusChange,
  onActivePreviewSaved,
}: ThumbnailStudioProps) {
  const cleanTag = tag.trim();
  const { ref: layoutRef, mode } = useStudioLayoutMode<HTMLDivElement>();

  const {
    variants,
    activeVariant,
    activeVariantId,
    loadedTag: loadedVariantsTag,
    isLoading: isLoadingVariants,
    error: variantsError,
    reload: reloadVariants,
    createVariant,
    saveVariant,
    duplicateVariant,
    renameVariant,
    deleteVariant,
    activateVariant,
  } = useThumbnailVariants(cleanTag);

  const [config, setConfig] = useState<TagThumbnailConfig>(() =>
    normalizeConfig()
  );
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [selectedLayer, setSelectedLayer] = useState<StudioLayerId>("background");
  const [previewBaseImage, setPreviewBaseImage] =
    useState<HTMLImageElement | null>(null);
  const [previewLogoImage, setPreviewLogoImage] =
    useState<HTMLImageElement | null>(null);
  const [variantPreviewUrls, setVariantPreviewUrls] = useState<
    Record<string, string>
  >({});

  const activeVariantIdRef = useRef<string | null>(activeVariantId);
  activeVariantIdRef.current = activeVariantId;
  const variantPreviewTagRef = useRef<string>("");
  const loadedPreviewIdsRef = useRef<Set<string>>(new Set());
  const hydratedRef = useRef<{ tag: string; variantId: string | null } | null>(
    null
  );

  const currentScope = cleanTag ? `${cleanTag}::${activeVariantId ?? ""}` : "";

  // Hydrate studio config when active tag or design changes.
  useEffect(() => {
    if (!cleanTag || loadedVariantsTag !== cleanTag) {
      hydratedRef.current = null;
      setLoadedScope(null);
      return;
    }

    const prevHydrated = hydratedRef.current;
    const isSameScope =
      prevHydrated?.tag === cleanTag &&
      prevHydrated?.variantId === activeVariantId;
    if (isSameScope) {
      return;
    }

    hydratedRef.current = { tag: cleanTag, variantId: activeVariantId };
    setConfig(normalizeConfig(activeVariant?.config));
    setLoadedScope(currentScope);
  }, [
    cleanTag,
    loadedVariantsTag,
    activeVariantId,
    activeVariant,
    currentScope,
  ]);

  // Reset transient selection and preview overrides when switching tags.
  useEffect(() => {
    setSelectedLayer("background");
    setPreviewBaseImage(null);
    setPreviewLogoImage(null);
  }, [cleanTag]);

  // Load cached preview thumbnails for saved designs of the current tag.
  useEffect(() => {
    if (!cleanTag || loadedVariantsTag !== cleanTag) {
      variantPreviewTagRef.current = "";
      loadedPreviewIdsRef.current.clear();
      setVariantPreviewUrls({});
      return;
    }

    if (variantPreviewTagRef.current !== cleanTag) {
      variantPreviewTagRef.current = cleanTag;
      loadedPreviewIdsRef.current.clear();
      setVariantPreviewUrls({});
    }

    const missing = variants.filter(
      (variant) => !loadedPreviewIdsRef.current.has(variant.id)
    );
    if (missing.length === 0) return;

    for (const variant of missing) {
      loadedPreviewIdsRef.current.add(variant.id);
    }

    let cancelled = false;
    void Promise.all(
      missing.map(async (variant) => {
        try {
          const url = await GetCustomThumbnail(
            getTagTemplateVariantPreviewKey(cleanTag, variant.id)
          );
          return [variant.id, typeof url === "string" ? url : ""] as const;
        } catch {
          return [variant.id, ""] as const;
        }
      })
    ).then((entries) => {
      if (cancelled || variantPreviewTagRef.current !== cleanTag) return;
      const updates: Record<string, string> = {};
      for (const [id, url] of entries) {
        if (url) updates[id] = url;
      }
      if (Object.keys(updates).length > 0) {
        setVariantPreviewUrls((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [cleanTag, loadedVariantsTag, variants]);

  const {
    steamAssets,
    baseImage,
    logoImage,
    gameTitle,
    loadingAssets,
    customImageError,
  } = useThumbnailAssets(cleanTag, config, steamAppId);

  const displayBaseImage = previewBaseImage ?? baseImage;
  const displayLogoImage = previewLogoImage ?? logoImage;

  useEffect(() => {
    onConfigChange?.(config);
  }, [config, onConfigChange]);

  useEffect(() => {
    onAssetsChange?.({
      baseImage: displayBaseImage,
      logoImage: displayLogoImage,
      gameTitle,
      steamAssets,
      loadingAssets,
    });
  }, [
    displayBaseImage,
    displayLogoImage,
    gameTitle,
    steamAssets,
    loadingAssets,
    onAssetsChange,
  ]);

  const assetsRef = useRef({
    baseImage,
    logoImage,
    gameTitle,
    sampleEpisode,
  });
  assetsRef.current = {
    baseImage,
    logoImage,
    gameTitle,
    sampleEpisode,
  };

  const cacheVariantPreview = useCallback(
    async (
      targetTag: string,
      variantId: string,
      targetConfig: TagThumbnailConfig,
      isActiveForTag: boolean,
      explicitPreviewUrl?: string
    ): Promise<void> => {
      let previewDataUrl = explicitPreviewUrl ?? "";
      if (!previewDataUrl && assetsRef.current.baseImage) {
        try {
          previewDataUrl = renderTagThumbnailDataUrl({
            baseImage: assetsRef.current.baseImage,
            logoImage: assetsRef.current.logoImage,
            gameTitle: assetsRef.current.gameTitle,
            episodeNumber: assetsRef.current.sampleEpisode,
            config: targetConfig,
          });
        } catch {
          // Ignore preview render failures in headless or transient states.
        }
      }

      if (!previewDataUrl) return;

      try {
        await SaveCustomThumbnail(
          getTagTemplateVariantPreviewKey(targetTag, variantId),
          previewDataUrl
        );
      } catch {
        // Non-fatal cache write failure.
      }

      if (variantPreviewTagRef.current === targetTag) {
        loadedPreviewIdsRef.current.add(variantId);
        setVariantPreviewUrls((prev) => ({
          ...prev,
          [variantId]: previewDataUrl,
        }));
      }

      if (isActiveForTag) {
        try {
          await SaveCustomThumbnail(
            getTagTemplatePreviewKey(targetTag),
            previewDataUrl
          );
        } catch {
          // Non-fatal cache write failure.
        }
        onActivePreviewSaved?.(targetTag, previewDataUrl);
      }
    },
    [onActivePreviewSaved]
  );

  const handleSaveVariant = useCallback(
    async (
      targetTag: string,
      targetConfig: TagThumbnailConfig,
      targetVariantId?: string | null
    ): Promise<void> => {
      const saved = await saveVariant(
        targetVariantId ?? "",
        targetConfig,
        targetTag
      );
      const isActiveForTag =
        targetTag !== cleanTag ||
        !activeVariantIdRef.current ||
        !targetVariantId ||
        saved.id === activeVariantIdRef.current;

      await cacheVariantPreview(
        targetTag,
        saved.id,
        targetConfig,
        isActiveForTag
      );
    },
    [cleanTag, saveVariant, cacheVariantPreview]
  );

  const { status: autosaveStatus, retry: retryAutosave } = useThumbnailAutosave({
    tag: cleanTag,
    variantId: activeVariantId,
    config,
    enabled:
      Boolean(cleanTag) &&
      loadedVariantsTag === cleanTag &&
      loadedScope === currentScope,
    onSave: handleSaveVariant,
  });

  useEffect(() => {
    onAutosaveStatusChange?.(autosaveStatus);
  }, [autosaveStatus, onAutosaveStatusChange]);

  const handleConfigChange = useCallback((patch: Partial<TagThumbnailConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleFontChange = useCallback((nextFont: string) => {
    setCachedThumbnailFont(nextFont);
    setConfig((prev) => ({ ...prev, font_family: nextFont }));
  }, []);

  const handleSelectCanvasElement = useCallback(
    (element: ThumbnailElementId | null) => {
      setSelectedLayer(canvasElementToLayer(element));
    },
    []
  );

  const handleToggleLayerVisible = useCallback(
    (layer: StudioLayerId, visible: boolean) => {
      if (layer === "logo") {
        setConfig((prev) => ({
          ...prev,
          logo: {
            enabled: visible,
            x: prev.logo?.x ?? 0.2,
            y: prev.logo?.y ?? 0.2,
            scale: prev.logo?.scale ?? 1,
          },
        }));
      } else if (layer === "title") {
        setConfig((prev) => ({
          ...prev,
          title: {
            enabled: visible,
            x: prev.title?.x ?? 0.5,
            y: prev.title?.y ?? 0.85,
            scale: prev.title?.scale ?? 1,
            color: prev.title?.color ?? "#ffffff",
            text_override: prev.title?.text_override,
          },
        }));
      }
    },
    []
  );

  const handleSelectVariant = useCallback(
    async (variantId: string): Promise<void> => {
      if (!cleanTag || variantId === activeVariantId) return;
      const activated = await activateVariant(variantId);
      const cachedUrl = variantPreviewUrls[variantId];
      await cacheVariantPreview(
        cleanTag,
        activated.id,
        activated.config,
        true,
        cachedUrl
      );
    },
    [cleanTag, activeVariantId, activateVariant, variantPreviewUrls, cacheVariantPreview]
  );

  const handleCreateVariant = useCallback(async (): Promise<void> => {
    if (!cleanTag) return;
    const created = await createVariant({ ...config, enabled: true });
    await cacheVariantPreview(cleanTag, created.id, created.config, true);
  }, [cleanTag, config, createVariant, cacheVariantPreview]);

  const handleDuplicateVariant = useCallback(
    async (variantId: string): Promise<void> => {
      if (!cleanTag) return;
      const dup = await duplicateVariant(variantId);
      await activateVariant(dup.id);
      await cacheVariantPreview(
        cleanTag,
        dup.id,
        dup.config,
        true,
        variantPreviewUrls[variantId]
      );
    },
    [cleanTag, duplicateVariant, activateVariant, variantPreviewUrls, cacheVariantPreview]
  );

  const handleDeleteVariant = useCallback(
    async (variantId: string): Promise<void> => {
      await deleteVariant(variantId);
      loadedPreviewIdsRef.current.delete(variantId);
      setVariantPreviewUrls((prev) => {
        if (!(variantId in prev)) return prev;
        const next = { ...prev };
        delete next[variantId];
        return next;
      });
    },
    [deleteVariant]
  );

  const layerRows = useMemo<readonly StudioLayerRow[]>(
    () => [
      {
        id: "background",
        label: "Background",
        sourceSummary: buildBackgroundSummary(config),
      },
      {
        id: "logo",
        label: "Logo",
        sourceSummary: buildLogoSummary(config),
        visible: Boolean(config.logo?.enabled),
      },
      {
        id: "badge",
        label: "Episode badge",
        sourceSummary: buildBadgeSummary(config),
      },
      {
        id: "title",
        label: "Title",
        sourceSummary: buildTitleSummary(config, gameTitle),
        visible: Boolean(config.title?.enabled),
      },
    ],
    [config, gameTitle]
  );

  const fontFamily = config.font_family || getCachedThumbnailFont();
  const isUltra = mode === "ultra";
  const isWide = mode === "wide";
  const isMedium = mode === "medium";
  const isCompact = mode === "compact";

  const designsElement = (
    <ThumbnailVariantPicker
      tag={cleanTag}
      variants={variants}
      activeVariantId={activeVariantId}
      previewUrls={variantPreviewUrls}
      orientation={isUltra ? "rail" : "strip"}
      isLoading={isLoadingVariants}
      error={variantsError}
      disabled={disabled}
      onSelect={handleSelectVariant}
      onCreate={handleCreateVariant}
      onDuplicate={handleDuplicateVariant}
      onRename={renameVariant}
      onDelete={handleDeleteVariant}
      onRetry={() => void reloadVariants()}
    />
  );

  const canvasElement = (
    <div
      className={`min-w-0 flex flex-col gap-2 ${isUltra ? "justify-center overflow-hidden" : ""}`}
      style={isUltra ? { maxHeight: "calc(100dvh - 8rem)" } : undefined}
    >
      <ThumbnailCanvasEditor
        config={config}
        baseImage={displayBaseImage}
        logoImage={displayLogoImage}
        gameTitle={gameTitle}
        episodeNumber={sampleEpisode}
        onConfigChange={handleConfigChange}
        historyResetKey={`${cleanTag}::${activeVariantId ?? ""}`}
        selectedElement={layerToCanvasElement(selectedLayer)}
        onSelectElement={handleSelectCanvasElement}
        isLoading={loadingAssets}
        emptyMessage={customImageError ?? undefined}
      />

      {autosaveStatus.state === "error" && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded border border-destructive/40 bg-destructive/15 px-2.5 py-1.5 text-xs text-destructive"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <AlertCircle
              size={iconSizes.metadata}
              className="shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{autosaveStatus.message}</span>
          </span>
          <button
            type="button"
            onClick={retryAutosave}
            className="text-xs font-medium underline shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );

  const inspectorContent = (
    <div className="min-w-0 flex flex-col gap-2">
      {selectedLayer === "background" && (
        <BackgroundLayerInspector
          tag={cleanTag}
          steamAppId={steamAppId}
          config={config}
          onChange={handleConfigChange}
          onPreviewImage={setPreviewBaseImage}
        />
      )}
      {selectedLayer === "logo" && (
        <LogoLayerInspector
          tag={cleanTag}
          steamAppId={steamAppId}
          config={config}
          onChange={handleConfigChange}
          onPreviewImage={setPreviewLogoImage}
        />
      )}
      {selectedLayer === "badge" && (
        <BadgeLayerInspector
          config={config}
          onChange={handleConfigChange}
          fontFamily={fontFamily}
          onFontChange={handleFontChange}
        />
      )}
      {selectedLayer === "title" && (
        <TitleLayerInspector
          config={config}
          onChange={handleConfigChange}
          fontFamily={fontFamily}
          onFontChange={handleFontChange}
        />
      )}
    </div>
  );

  const layersAndInspectorElement = (
    <div
      className={`min-w-0 flex flex-col gap-3 rounded-md border border-border-subtle bg-elevated p-3 ${
        isUltra ? "min-h-0 max-h-[calc(100dvh-8rem)] overflow-y-auto" : ""
      }`}
    >
      <ThumbnailLayerList
        layers={layerRows}
        selected={selectedLayer}
        orientation={isCompact ? "horizontal" : "vertical"}
        onSelect={setSelectedLayer}
        onToggleVisible={handleToggleLayerVisible}
      />
      <div className="border-t border-border-subtle pt-3 min-w-0">
        {inspectorContent}
      </div>
    </div>
  );

  return (
    <div
      ref={layoutRef as RefObject<HTMLDivElement>}
      data-testid="thumbnail-studio"
      data-layout-mode={mode}
      data-host={host}
      className="flex flex-col gap-3 w-full min-w-0 max-w-full"
    >
      {isCompact && (
        <>
          {designsElement}
          {canvasElement}
          {layersAndInspectorElement}
        </>
      )}

      {isMedium && (
        <>
          {designsElement}
          {canvasElement}
          <div className="grid grid-cols-[minmax(180px,220px)_minmax(0,1fr)] gap-3 items-start min-w-0">
            <div className="min-w-0 rounded-md border border-border-subtle bg-elevated p-3">
              <ThumbnailLayerList
                layers={layerRows}
                selected={selectedLayer}
                orientation="vertical"
                onSelect={setSelectedLayer}
                onToggleVisible={handleToggleLayerVisible}
              />
            </div>
            <div className="min-w-0 rounded-md border border-border-subtle bg-elevated p-3">
              {inspectorContent}
            </div>
          </div>
        </>
      )}

      {isWide && (
        <>
          {designsElement}
          <div className="grid grid-cols-[minmax(0,1fr)_380px] gap-4 items-start min-w-0">
            {canvasElement}
            {layersAndInspectorElement}
          </div>
        </>
      )}

      {isUltra && (
        <div className="grid grid-cols-[220px_minmax(0,1fr)_380px] gap-4 items-start min-w-0">
          <aside className="flex flex-col min-w-0 min-h-0 max-h-[calc(100dvh-8rem)] overflow-hidden rounded-md border border-border-subtle bg-elevated p-3">
            {designsElement}
          </aside>
          {canvasElement}
          {layersAndInspectorElement}
        </div>
      )}

      <ThumbnailPublishFooter
        actions={publishActions}
        hint={publishHint}
        status={publishStatus}
      />
    </div>
  );
}
