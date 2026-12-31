import {
  ElementLayout,
  GameArtworkConfig,
  TagPlaylistConfig,
  TagThumbnailConfig,
} from "../types";

function isNonEmptyString(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasSavedTagThumbnailConfig(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  if (raw.enabled === true) return true;
  if (
    isNonEmptyString(raw.source_type) ||
    isNonEmptyString(raw.steam_asset_type) ||
    isNonEmptyString(raw.custom_image_path) ||
    isNonEmptyString(raw.episode_position) ||
    isNonEmptyString(raw.episode_format) ||
    isNonEmptyString(raw.font_color) ||
    isNonEmptyString(raw.font_family)
  ) {
    return true;
  }
  return (
    isPlainObject(raw.image_framing) ||
    isPlainObject(raw.episode_layout) ||
    isPlainObject(raw.logo) ||
    isPlainObject(raw.title)
  );
}

export function parseTagThumbnailConfig(raw?: any): TagThumbnailConfig | undefined {
  if (!raw) return undefined;
  const isCustomized = Boolean(
    raw.enabled ||
    raw.custom_image_path ||
    raw.steam_asset_type ||
    (raw.source_type && raw.source_type === "custom")
  );
  const sourceType =
    raw.source_type === "custom" || raw.source_type === "steam"
      ? raw.source_type
      : "steam";
  const assetType =
    raw.steam_asset_type === "hero"
      ? "hero"
      : raw.steam_asset_type === "header" || raw.steam_asset_type === "poster"
        ? "header"
        : undefined;

  const clampNum = (val: unknown, min: number, max: number, def: number): number => {
    const num = typeof val === "number" ? val : typeof val === "string" ? parseFloat(val) : NaN;
    return Number.isFinite(num) ? Math.max(min, Math.min(max, num)) : def;
  };

  const rawFraming = raw.image_framing;
  let framing: TagThumbnailConfig["image_framing"];
  if (rawFraming && typeof rawFraming === "object") {
    framing = {
      offset_x: clampNum(rawFraming.offset_x, 0, 1, 0.5),
      offset_y: clampNum(rawFraming.offset_y, 0, 1, 0.5),
      zoom: clampNum(rawFraming.zoom, 1, 3, 1),
    };
  }

  const parseLayout = (l: unknown): ElementLayout | undefined => {
    if (!l || typeof l !== "object") return undefined;
    const obj = l as Record<string, unknown>;
    return {
      x: clampNum(obj.x, 0, 1, 0.5),
      y: clampNum(obj.y, 0, 1, 0.5),
      scale: clampNum(obj.scale, 0.25, 3, 1),
    };
  };

  const episodeLayout = parseLayout(raw.episode_layout);

  let logo: TagThumbnailConfig["logo"];
  if (raw.logo && typeof raw.logo === "object") {
    const layout = parseLayout(raw.logo);
    if (layout) {
      logo = {
        ...layout,
        enabled: Boolean(raw.logo.enabled),
      };
    }
  }

  let title: TagThumbnailConfig["title"];
  if (raw.title && typeof raw.title === "object") {
    const layout = parseLayout(raw.title);
    if (layout) {
      title = {
        ...layout,
        enabled: Boolean(raw.title.enabled),
        text_override: typeof raw.title.text_override === "string" ? raw.title.text_override : undefined,
        color: typeof raw.title.color === "string" ? raw.title.color : undefined,
      };
    }
  }

  return {
    enabled: isCustomized,
    source_type: sourceType,
    steam_asset_type: assetType,
    custom_image_path: raw.custom_image_path,
    episode_position: raw.episode_position || "bottom-left",
    episode_format: raw.episode_format || "pad2",
    font_color: raw.font_color,
    font_family: raw.font_family,
    image_framing: framing,
    episode_layout: episodeLayout,
    logo,
    title,
  };
}

export function parseGameArtworkConfig(raw?: unknown): GameArtworkConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const posterUrl = typeof obj.poster_url === "string" ? obj.poster_url.trim() : "";
  const heroUrl = typeof obj.hero_url === "string" ? obj.hero_url.trim() : "";
  const logoUrl = typeof obj.logo_url === "string" ? obj.logo_url.trim() : "";
  const gridUrl = typeof obj.grid_url === "string" ? obj.grid_url.trim() : "";
  if (!posterUrl && !heroUrl && !logoUrl && !gridUrl) return undefined;
  return {
    ...(posterUrl ? { poster_url: posterUrl } : {}),
    ...(heroUrl ? { hero_url: heroUrl } : {}),
    ...(logoUrl ? { logo_url: logoUrl } : {}),
    ...(gridUrl ? { grid_url: gridUrl } : {}),
  };
}

export function parseTagPlaylistConfig(
  raw?: any,
  legacyVod?: string,
): TagPlaylistConfig {
  let vod = "";
  let clip = "";
  if (raw?.vod_playlist_id && raw.vod_playlist_id !== "none") {
    vod = raw.vod_playlist_id;
  } else if (legacyVod && legacyVod !== "none") {
    vod = legacyVod;
  }
  if (raw?.clip_playlist_id && raw.clip_playlist_id !== "none") {
    clip = raw.clip_playlist_id;
  }
  return {
    vod_playlist_id: vod,
    clip_playlist_id: clip,
    thumbnail_config: parseTagThumbnailConfig(raw?.thumbnail_config),
    artwork: parseGameArtworkConfig(raw?.artwork),
  };
}

export function parseTagPlaylistConfigs(
  rawConfigs: Record<string, any> = {},
  legacyPlaylists: Record<string, string> = {},
): Record<string, TagPlaylistConfig> {
  const result: Record<string, TagPlaylistConfig> = {};
  const allKeys = new Set([
    ...Object.keys(rawConfigs),
    ...Object.keys(legacyPlaylists),
  ]);
  for (const key of allKeys) {
    result[key] = parseTagPlaylistConfig(rawConfigs[key], legacyPlaylists[key]);
  }
  return result;
}
