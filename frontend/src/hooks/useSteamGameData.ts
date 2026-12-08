import { useState, useEffect } from "react";
import {
  GetSteamAppID,
  GetSteamGameAssets,
  GetSteamGameAchievementPct,
  GetTagGameArtwork,
} from "../../wailsjs/go/backend/App";
import { GameArtworkConfig } from "../types";

export interface SteamGameData {
  readonly appId: string;
  readonly heroUrl: string;
  readonly posterUrl: string;
  readonly headerUrl: string;
  readonly achievementsPct: number;
  readonly isLoading?: boolean;
}

const INITIAL_STEAM_DATA: SteamGameData = {
  appId: "",
  heroUrl: "",
  posterUrl: "",
  headerUrl: "",
  achievementsPct: 0,
  isLoading: false,
};

function normalizeAppId(knownAppId?: number | string | null): string {
  if (typeof knownAppId === "number") {
    return knownAppId > 0 ? String(knownAppId) : "";
  }
  return knownAppId?.trim() ?? "";
}

async function resolveSteamAppId(
  trimmedName: string,
  normalizedKnownId: string
): Promise<string> {
  if (normalizedKnownId) {
    return normalizedKnownId;
  }
  if (!trimmedName || typeof GetSteamAppID !== "function") {
    return "";
  }
  try {
    const id: unknown = await GetSteamAppID(trimmedName);
    return typeof id === "string" ? id : "";
  } catch (err) {
    console.error(err);
    return "";
  }
}

/**
 * Custom hook to retrieve Steam metadata, posters, and achievements for a game title,
 * prioritizing user-configured custom artwork when present.
 */
export function useSteamGameData(
  gameName: string,
  knownAppId?: number | string | null
): SteamGameData {
  const [data, setData] = useState<SteamGameData>(INITIAL_STEAM_DATA);

  useEffect(() => {
    let mounted = true;
    const trimmed = gameName.trim();
    const normalizedKnownId = normalizeAppId(knownAppId);

    if (!trimmed && !normalizedKnownId) {
      setData(INITIAL_STEAM_DATA);
      return;
    }

    setData({ ...INITIAL_STEAM_DATA, isLoading: true });

    const loadArtwork = async () => {
      const customPromise: Promise<GameArtworkConfig> =
        trimmed && typeof GetTagGameArtwork === "function"
          ? GetTagGameArtwork(trimmed).catch((err) => {
              console.error(err);
              return {};
            })
          : Promise.resolve({});

      const [custom, rawId] = await Promise.all([
        customPromise,
        resolveSteamAppId(trimmed, normalizedKnownId),
      ]);
      if (!mounted) return;

      const customPoster = custom?.poster_url?.trim() || "";
      const customHero = custom?.hero_url?.trim() || "";

      const strId = rawId && rawId !== "NOT_FOUND" ? rawId : "";

      let steamHeroUrl = "";
      let steamPosterUrl = "";
      let steamHeaderUrl = "";
      let achievementsPct = 0;

      if (strId) {
        steamHeroUrl = `https://cdn.akamai.steamstatic.com/steam/apps/${strId}/library_hero.jpg`;
        steamPosterUrl = `https://cdn.akamai.steamstatic.com/steam/apps/${strId}/library_600x900_2x.jpg`;
        steamHeaderUrl = `https://steamcdn-a.akamaihd.net/steam/apps/${strId}/header.jpg`;

        const assetsPromise =
          typeof GetSteamGameAssets === "function"
            ? GetSteamGameAssets(strId).catch((e) => {
                console.error(e);
                return null;
              })
            : Promise.resolve(null);

        const pctPromise =
          typeof GetSteamGameAchievementPct === "function"
            ? GetSteamGameAchievementPct(strId).catch((e) => {
                console.error(e);
                return 0;
              })
            : Promise.resolve(0);

        const [assets, pct] = await Promise.all([assetsPromise, pctPromise]);
        if (assets?.heroUrl) steamHeroUrl = assets.heroUrl;
        if (assets?.posterUrl) steamPosterUrl = assets.posterUrl;
        if (assets?.headerUrl) steamHeaderUrl = assets.headerUrl;
        if (typeof pct === "number" && pct > 0) {
          achievementsPct = pct;
        }
      }

      if (!mounted) return;

      setData({
        appId: strId,
        posterUrl: customPoster || steamPosterUrl,
        heroUrl: customHero || steamHeroUrl,
        headerUrl: customHero || steamHeaderUrl || customPoster,
        achievementsPct,
        isLoading: false,
      });
    };

    void loadArtwork();

    return () => {
      mounted = false;
    };
  }, [gameName, knownAppId]);

  return data;
}
