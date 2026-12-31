import {
  GetSteamGameAssets,
  GetTagGameArtwork,
} from "../../../wailsjs/go/backend/App";
import type { PortraitGame, PortraitPage } from "./steamPortraitLayout";

export type PortraitArt = ReadonlyMap<number, HTMLImageElement | null>;

const MAX_CONCURRENCY = 4;
const BRIDGE_TIMEOUT_MS = 5000;
const IMAGE_TIMEOUT_MS = 5000;

interface CustomArtworkReply {
  readonly poster_url?: string;
  readonly hero_url?: string;
}

interface SteamAssetsReply {
  readonly posterUrl?: string;
  readonly headerUrl?: string;
  readonly heroUrl?: string;
}

function isSafeArtworkUrl(raw: string): boolean {
  if (!raw || raw.startsWith("//") || raw.includes("\\")) {
    return false;
  }

  if (raw.startsWith("/cache/")) {
    if (typeof window !== "undefined" && window.location?.origin) {
      try {
        const parsed = new URL(raw, window.location.origin);
        return (
          parsed.origin === window.location.origin &&
          parsed.pathname.startsWith("/cache/")
        );
      } catch {
        return false;
      }
    }
    return true;
  }

  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function collectCandidates(
  appid: number,
  custom: CustomArtworkReply | null,
  assets: SteamAssetsReply | null
): string[] {
  const hasAppId = appid > 0;
  const strId = hasAppId ? String(appid) : "";

  const defaultSteamPoster = hasAppId
    ? `https://cdn.akamai.steamstatic.com/steam/apps/${strId}/library_600x900_2x.jpg`
    : "";
  const defaultSteamHeader = hasAppId
    ? `https://steamcdn-a.akamaihd.net/steam/apps/${strId}/header.jpg`
    : "";
  const defaultSteamHero = hasAppId
    ? `https://cdn.akamai.steamstatic.com/steam/apps/${strId}/library_hero.jpg`
    : "";

  const ordered = [
    custom?.poster_url,
    assets?.posterUrl || defaultSteamPoster,
    assets?.headerUrl || defaultSteamHeader,
    custom?.hero_url,
    assets?.heroUrl || defaultSteamHero,
  ];

  const unique: string[] = [];
  for (const raw of ordered) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed || !isSafeArtworkUrl(trimmed) || unique.includes(trimmed)) {
      continue;
    }
    unique.push(trimmed);
  }
  return unique;
}

function withDeadline<T>(
  factory: () => Promise<T>,
  timeoutMs: number,
  signal: AbortSignal
): Promise<T | null> {
  if (signal.aborted) {
    return Promise.resolve(null);
  }

  return new Promise<T | null>((resolve) => {
    let settled = false;

    const finish = (value: T | null) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    };

    const onAbort = () => finish(null);
    const timer = setTimeout(() => finish(null), timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });

    let promise: Promise<T>;
    try {
      promise = factory();
    } catch {
      finish(null);
      return;
    }

    promise.then(
      (result) => finish(result),
      () => finish(null)
    );
  });
}

function isReadableImage(img: HTMLImageElement): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const probe = document.createElement("canvas");
  probe.width = 1;
  probe.height = 1;

  const ctx = probe.getContext("2d");
  if (!ctx) {
    return false;
  }

  try {
    ctx.drawImage(img, 0, 0, 1, 1);
    ctx.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

function loadCandidateImage(
  src: string,
  signal: AbortSignal
): Promise<HTMLImageElement | null> {
  if (signal.aborted || typeof Image === "undefined") {
    return Promise.resolve(null);
  }

  return new Promise<HTMLImageElement | null>((resolve) => {
    let settled = false;
    const img = new Image();

    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      img.onload = null;
      img.onerror = null;
    };

    const finish = (result: HTMLImageElement | null) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (!result) {
        img.src = "";
      }
      resolve(result);
    };

    const onAbort = () => finish(null);
    const timer = setTimeout(() => finish(null), IMAGE_TIMEOUT_MS);

    signal.addEventListener("abort", onAbort, { once: true });

    img.onload = () => {
      if (signal.aborted) {
        finish(null);
        return;
      }
      if (!isReadableImage(img)) {
        finish(null);
        return;
      }
      finish(img);
    };

    img.onerror = () => finish(null);

    img.crossOrigin = "anonymous";
    img.src = src;
  });
}

async function resolveGameArtwork(
  game: PortraitGame,
  signal: AbortSignal
): Promise<HTMLImageElement | null> {
  if (signal.aborted) {
    return null;
  }

  const trimmedName = game.name.trim();
  const strId = game.appid > 0 ? String(game.appid) : "";

  const customPromise =
    trimmedName && typeof GetTagGameArtwork === "function"
      ? withDeadline<CustomArtworkReply>(
          () => GetTagGameArtwork(trimmedName),
          BRIDGE_TIMEOUT_MS,
          signal
        )
      : Promise.resolve<CustomArtworkReply | null>(null);

  const assetsPromise =
    strId && typeof GetSteamGameAssets === "function"
      ? withDeadline<SteamAssetsReply | null>(
          () => GetSteamGameAssets(strId),
          BRIDGE_TIMEOUT_MS,
          signal
        )
      : Promise.resolve<SteamAssetsReply | null>(null);

  const [custom, assets] = await Promise.all([customPromise, assetsPromise]);
  if (signal.aborted) {
    return null;
  }

  const candidates = collectCandidates(game.appid, custom, assets);
  for (const candidate of candidates) {
    if (signal.aborted) {
      return null;
    }
    const img = await loadCandidateImage(candidate, signal);
    if (img) {
      return img;
    }
  }

  return null;
}

function collectUniqueVisibleGames(page: PortraitPage): PortraitGame[] {
  const seen = new Set<number>();
  const games: PortraitGame[] = [];

  for (const row of page.rows) {
    for (const game of row.games) {
      if (seen.has(game.appid)) {
        continue;
      }
      seen.add(game.appid);
      games.push(game);
    }
  }

  return games;
}

export async function loadPortraitArt(
  page: PortraitPage,
  signal: AbortSignal
): Promise<PortraitArt> {
  const results = new Map<number, HTMLImageElement | null>();
  if (signal.aborted) {
    return results;
  }

  const games = collectUniqueVisibleGames(page);
  if (games.length === 0) {
    return results;
  }

  let nextIndex = 0;
  const workerCount = Math.min(MAX_CONCURRENCY, games.length);

  const runWorker = async () => {
    while (!signal.aborted) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= games.length) {
        return;
      }
      const game = games[idx];
      const art = await resolveGameArtwork(game, signal);
      if (signal.aborted) {
        return;
      }
      results.set(game.appid, art);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
