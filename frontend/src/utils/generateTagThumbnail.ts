import { TagThumbnailConfig, SteamGameArtwork } from "../types";
import {
  GetCustomThumbnail,
  SaveCustomThumbnail,
  GetSteamAppID,
  GetSteamGameAssets,
  GetTagPlaylistConfig,
} from "../../wailsjs/go/backend/App";
import { parseTagThumbnailConfig } from "./tagConfigParser";
import { resolveThumbnailImageUrl } from "./thumbnailGenerator";
import {
  resolveCustomThumbnailSource,
  loadThumbnailImageElement,
} from "./customThumbnailLoader";
import { renderTagThumbnailDataUrl } from "./thumbnailRender";
import { notifyCustomThumbChanged } from "../hooks/useThumbnailQueue";

export interface GenerateTagThumbnailParams {
  readonly videoPath: string;
  readonly tag: string;
  readonly episodeNumber?: number;
  readonly config?: TagThumbnailConfig;
  readonly overwrite?: boolean;
}

export interface TagAssetCacheItem {
  readonly baseImage: HTMLImageElement | null;
  readonly logoImage: HTMLImageElement | null;
  readonly gameTitle: string;
}

const assetCache = new Map<string, Promise<TagAssetCacheItem>>();

export function clearTagThumbnailAssetCache(): void {
  assetCache.clear();
}

async function loadTagLogoImage(
  isCustomLogoSource: boolean,
  customLogoPath: string,
  steamLogoUrl?: string,
): Promise<HTMLImageElement | null> {
  if (!isCustomLogoSource) {
    const logoUrl = steamLogoUrl?.trim();
    return logoUrl ? loadThumbnailImageElement(logoUrl) : null;
  }
  if (!customLogoPath) {
    return null;
  }
  const resolvedLogo = await resolveCustomThumbnailSource(customLogoPath);
  return resolvedLogo.url ? loadThumbnailImageElement(resolvedLogo.url) : null;
}

export async function getTagThumbnailAssets(
  tag: string,
  config?: TagThumbnailConfig,
): Promise<TagAssetCacheItem> {
  const cleanTag = tag.trim();
  if (!cleanTag) {
    return { baseImage: null, logoImage: null, gameTitle: "" };
  }

  const effectiveConfig: TagThumbnailConfig = config ?? {
    enabled: true,
    source_type: "steam",
    steam_asset_type: "header",
    episode_position: "bottom-left",
    episode_format: "pad2",
  };

  const isCustomLogoSource = effectiveConfig.logo_source_type === "custom";
  const customLogoPath = isCustomLogoSource
    ? effectiveConfig.logo_image_path?.trim() || ""
    : "";
  const cacheKey = `${cleanTag.toLowerCase()}_${effectiveConfig.source_type}_${effectiveConfig.steam_asset_type || "header"}_${effectiveConfig.custom_image_path || ""}_${effectiveConfig.logo_source_type || "steam"}_${customLogoPath}`;
  const cached = assetCache.get(cacheKey);
  if (cached) return cached;

  const promise = (async (): Promise<TagAssetCacheItem> => {
    try {
      let steamAssets: SteamGameArtwork | null = null;
      let gameTitle = cleanTag;

      if (effectiveConfig.source_type !== "custom") {
        try {
          const appId = await GetSteamAppID(cleanTag);
          if (appId && appId !== "NOT_FOUND") {
            const assets = await GetSteamGameAssets(appId);
            if (assets) {
              steamAssets = assets;
              if (assets.title) gameTitle = assets.title;
            }
          }
        } catch (err) {
          console.error("Failed to fetch Steam assets for tag:", cleanTag, err);
        }
      }

      const loadBaseImage = async (): Promise<HTMLImageElement | null> => {
        if (effectiveConfig.source_type === "custom") {
          const resolved = await resolveCustomThumbnailSource(
            effectiveConfig.custom_image_path,
          );
          return resolved.url ? loadThumbnailImageElement(resolved.url) : null;
        }
        const resolvedImageUrl = resolveThumbnailImageUrl(
          "steam",
          undefined,
          effectiveConfig.steam_asset_type ?? "header",
          steamAssets,
        );
        const primary = await loadThumbnailImageElement(resolvedImageUrl);
        if (
          !primary &&
          steamAssets?.headerUrl &&
          steamAssets.headerUrl !== resolvedImageUrl
        ) {
          return loadThumbnailImageElement(steamAssets.headerUrl);
        }
        return primary;
      };

      const [baseImage, logoImage] = await Promise.all([
        loadBaseImage(),
        loadTagLogoImage(isCustomLogoSource, customLogoPath, steamAssets?.logoUrl),
      ]);

      if (!baseImage) {
        assetCache.delete(cacheKey);
      }

      return { baseImage, logoImage, gameTitle };
    } catch (err) {
      assetCache.delete(cacheKey);
      throw err;
    }
  })();

  assetCache.set(cacheKey, promise);
  return promise;
}

export async function generateAndSaveTagThumbnail({
  videoPath,
  tag,
  episodeNumber = 1,
  config,
  overwrite = false,
}: GenerateTagThumbnailParams): Promise<string | null> {
  const cleanTag = tag.trim();
  if (!videoPath || !cleanTag) {
    return null;
  }

  if (!overwrite) {
    try {
      const existing = await GetCustomThumbnail(videoPath);
      if (existing) {
        return existing;
      }
    } catch {
      // Continue to generation
    }
  }

  let effectiveConfig = config;
  if (!effectiveConfig) {
    try {
      const rawCfg = await GetTagPlaylistConfig(cleanTag);
      effectiveConfig = parseTagThumbnailConfig(rawCfg?.thumbnail_config);
    } catch {
      // fallback
    }
  }

  if (!effectiveConfig) {
    effectiveConfig = {
      enabled: true,
      source_type: "steam",
      steam_asset_type: "header",
      episode_position: "bottom-left",
      episode_format: "pad2",
    };
  }

  if (effectiveConfig.enabled === false) {
    return null;
  }

  const { baseImage, logoImage, gameTitle } = await getTagThumbnailAssets(
    cleanTag,
    effectiveConfig,
  );

  const ep =
    typeof episodeNumber === "number" && episodeNumber > 0 ? episodeNumber : 0;
  const dataUrl = renderTagThumbnailDataUrl({
    baseImage,
    logoImage,
    gameTitle,
    episodeNumber: ep,
    config: effectiveConfig,
  });

  const savedPath = await SaveCustomThumbnail(videoPath, dataUrl);
  let finalUrl: string | null = null;
  try {
    finalUrl = await GetCustomThumbnail(videoPath);
    notifyCustomThumbChanged(videoPath, finalUrl || null);
  } catch {
    notifyCustomThumbChanged(videoPath, savedPath);
  }

  return finalUrl || savedPath;
}
