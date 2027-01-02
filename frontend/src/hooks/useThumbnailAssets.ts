import { useState, useEffect, useMemo } from "react";
import { TagThumbnailConfig, SteamGameArtwork } from "../types";
import {
  GetSteamAppID,
  GetSteamGameAssets,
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
}

export interface UseThumbnailAssetsOptions {
  readonly skip?: boolean;
}

export function useThumbnailAssets(
  tag: string,
  config?: TagThumbnailConfig,
  steamAppIdOverride?: string | null,
  options?: UseThumbnailAssetsOptions
): ThumbnailAssetsResult {
  const skip = Boolean(options?.skip);
  const [steamAssets, setSteamAssets] = useState<SteamGameArtwork | null>(null);
  const [fetchingMetadata, setFetchingMetadata] = useState(false);
  const [decodingImage, setDecodingImage] = useState(false);
  const [decodingLogo, setDecodingLogo] = useState(false);
  const [baseImage, setBaseImage] = useState<HTMLImageElement | null>(null);
  const [logoImage, setLogoImage] = useState<HTMLImageElement | null>(null);
  const [customImageError, setCustomImageError] = useState<string | null>(null);

  // Fetch Steam assets whenever tag or steamAppIdOverride changes
  useEffect(() => {
    if (skip || !tag) {
      setSteamAssets(null);
      setFetchingMetadata(false);
      setBaseImage(null);
      setLogoImage(null);
      return;
    }
    let isCancelled = false;
    setFetchingMetadata(true);
    setBaseImage(null);
    setLogoImage(null);

    const resolveAppId = async (): Promise<string | null> => {
      if (steamAppIdOverride !== undefined) {
        return steamAppIdOverride;
      }
      return GetSteamAppID(tag);
    };

    resolveAppId()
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
      })
      .then((assets) => {
        if (isCancelled) return;
        setSteamAssets(assets ?? null);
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

  // Preload logo image element for canvas from the design config
  const isCustomLogoSource = config?.logo_source_type === "custom";
  const customLogoPath = isCustomLogoSource ? config?.logo_image_path?.trim() || "" : "";
  const steamLogoUrl = steamAssets?.logoUrl?.trim() || "";

  useEffect(() => {
    setLogoImage(null);
    if (skip) {
      setDecodingLogo(false);
      return;
    }

    const rawLogoSource = isCustomLogoSource ? customLogoPath : steamLogoUrl;
    if (!rawLogoSource) {
      setDecodingLogo(false);
      return;
    }

    let isCancelled = false;
    setDecodingLogo(true);

    void (async () => {
      const url = isCustomLogoSource
        ? (await resolveCustomThumbnailSource(rawLogoSource)).url
        : rawLogoSource;
      if (isCancelled) {
        return;
      }
      if (!url) {
        setDecodingLogo(false);
        return;
      }
      const img = await loadThumbnailImageElement(url);
      if (!isCancelled) {
        setLogoImage(img);
        setDecodingLogo(false);
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [skip, isCustomLogoSource, customLogoPath, steamLogoUrl]);

  return {
    steamAssets,
    loadingAssets: fetchingMetadata || decodingImage || decodingLogo,
    baseImage,
    logoImage,
    gameTitle: steamAssets?.title || tag || "",
    customImageError,
  };
}
