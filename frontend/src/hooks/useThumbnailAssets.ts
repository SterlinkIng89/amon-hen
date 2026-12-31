import { useState, useEffect, useMemo } from "react";
import { TagThumbnailConfig, SteamGameArtwork } from "../types";
import {
  GetSteamAppID,
  GetSteamGameAssets,
  GetTagGameArtwork,
} from "../../wailsjs/go/backend/App";
import { resolveThumbnailImageUrl } from "../utils/thumbnailGenerator";
import {
  resolveCustomThumbnailSource,
  loadThumbnailImageElement,
} from "../utils/customThumbnailLoader";

export interface ThumbnailAssetsResult {
  readonly steamAssets: SteamGameArtwork | null;
  readonly loadingAssets: boolean;
  readonly baseImage: HTMLImageElement | null;
  readonly logoImage: HTMLImageElement | null;
  readonly gameTitle: string;
  readonly customImageError?: string | null;
  readonly savedLogoUrl?: string | null;
}

export interface UseThumbnailAssetsOptions {
  readonly skip?: boolean;
  readonly logoUrlOverride?: string | null;
}

export function useThumbnailAssets(
  tag: string,
  config?: TagThumbnailConfig,
  steamAppIdOverride?: string | null,
  options?: UseThumbnailAssetsOptions
): ThumbnailAssetsResult {
  const skip = Boolean(options?.skip);
  const logoUrlOverride = options?.logoUrlOverride;
  const [steamAssets, setSteamAssets] = useState<SteamGameArtwork | null>(null);
  const [fetchedLogoUrl, setFetchedLogoUrl] = useState<string | null>(null);
  const [fetchingMetadata, setFetchingMetadata] = useState(false);
  const [decodingImage, setDecodingImage] = useState(false);
  const [baseImage, setBaseImage] = useState<HTMLImageElement | null>(null);
  const [logoImage, setLogoImage] = useState<HTMLImageElement | null>(null);
  const [customImageError, setCustomImageError] = useState<string | null>(null);

  // Fetch Steam assets and saved tag artwork whenever tag or steamAppIdOverride changes
  useEffect(() => {
    if (skip || !tag) {
      setSteamAssets(null);
      setFetchedLogoUrl(null);
      setFetchingMetadata(false);
      setBaseImage(null);
      setLogoImage(null);
      return;
    }
    let isCancelled = false;
    setFetchingMetadata(true);
    setFetchedLogoUrl(null);
    setBaseImage(null);
    setLogoImage(null);

    const resolveAppId = async (): Promise<string | null> => {
      if (steamAppIdOverride !== undefined) {
        return steamAppIdOverride;
      }
      return GetSteamAppID(tag);
    };

    const artworkPromise = GetTagGameArtwork(tag).catch((err) => {
      console.error("Failed to load tag game artwork for tag:", tag, err);
      return null;
    });

    const steamAssetsPromise = resolveAppId()
      .then((appId) => {
        if (isCancelled) return null;
        if (appId && appId !== "NOT_FOUND" && appId !== "0" && appId !== "") {
          return GetSteamGameAssets(appId);
        }
        return null;
      })
      .catch((err) => {
        console.error("Failed to load Steam assets for tag:", tag, err);
        return null;
      });

    Promise.all([steamAssetsPromise, artworkPromise])
      .then(([assets, artwork]) => {
        if (isCancelled) return;
        setSteamAssets(assets ?? null);
        setFetchedLogoUrl(artwork?.logo_url?.trim() || null);
      })
      .finally(() => {
        if (!isCancelled) setFetchingMetadata(false);
      });

    return () => {
      isCancelled = true;
    };
  }, [skip, tag, steamAppIdOverride]);

  const isCustomSource = config?.source_type === "custom";
  const customImagePath = config?.custom_image_path;

  const resolvedSteamImageUrl = useMemo(() => {
    if (isCustomSource) return "";
    return resolveThumbnailImageUrl(
      "steam",
      undefined,
      config?.steam_asset_type ?? "header",
      steamAssets
    );
  }, [isCustomSource, config?.steam_asset_type, steamAssets]);

  // Preload base image element for canvas
  useEffect(() => {
    setCustomImageError(null);
    if (skip) {
      setBaseImage(null);
      setDecodingImage(false);
      return;
    }

    if (isCustomSource) {
      setBaseImage(null);
      if (!customImagePath) {
        setDecodingImage(false);
        return;
      }

      let isCancelled = false;
      setDecodingImage(true);

      (async () => {
        const resolved = await resolveCustomThumbnailSource(customImagePath);
        if (isCancelled) return;

        if (resolved.error || !resolved.url) {
          setBaseImage(null);
          setCustomImageError(resolved.error);
          setDecodingImage(false);
          return;
        }

        const img = await loadThumbnailImageElement(resolved.url);
        if (isCancelled) return;

        if (!img) {
          setBaseImage(null);
          setCustomImageError(
            "Selected image file could not be decoded. Please choose another file."
          );
        } else {
          setBaseImage(img);
          setCustomImageError(null);
        }
        setDecodingImage(false);
      })();

      return () => {
        isCancelled = true;
      };
    }

    if (!resolvedSteamImageUrl) {
      setBaseImage(null);
      setDecodingImage(false);
      return;
    }

    let isCancelled = false;
    setDecodingImage(true);

    (async () => {
      let img = await loadThumbnailImageElement(resolvedSteamImageUrl);
      const headerUrl = steamAssets?.headerUrl;
      const canFallbackToHeader =
        Boolean(headerUrl) && headerUrl !== resolvedSteamImageUrl;

      if (!img && canFallbackToHeader && headerUrl) {
        img = await loadThumbnailImageElement(headerUrl);
      }

      if (!isCancelled) {
        setBaseImage(img);
        setDecodingImage(false);
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [skip, isCustomSource, customImagePath, resolvedSteamImageUrl, tag, steamAssets?.headerUrl]);

  // Preload logo image element for canvas (prefer saved SteamGridDB logo over Steam logo)
  const savedLogoUrl =
    logoUrlOverride !== undefined ? logoUrlOverride || null : fetchedLogoUrl;
  const logoUrl = savedLogoUrl || steamAssets?.logoUrl || null;
  useEffect(() => {
    setLogoImage(null);
    if (skip || !logoUrl) {
      return;
    }
    let isCancelled = false;
    void loadThumbnailImageElement(logoUrl).then((img) => {
      if (!isCancelled) {
        setLogoImage(img);
      }
    });
    return () => {
      isCancelled = true;
    };
  }, [skip, logoUrl]);

  return {
    steamAssets,
    loadingAssets: fetchingMetadata || decodingImage,
    baseImage,
    logoImage,
    gameTitle: steamAssets?.title || tag || "",
    customImageError,
    savedLogoUrl,
  };
}
