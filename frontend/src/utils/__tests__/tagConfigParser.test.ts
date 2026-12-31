import { describe, it, expect } from "vitest";
import {
  getTagTemplatePreviewKey,
  getTagTemplateVariantPreviewKey,
  hasSavedTagThumbnailConfig,
  parseGameArtworkConfig,
  parseTagThumbnailConfig,
  parseTagPlaylistConfig,
  parseTagPlaylistConfigs,
  parseThumbnailVariant,
  parseThumbnailVariants,
} from "../tagConfigParser";

describe("tagConfigParser", () => {
  it("returns undefined when raw thumbnail config is missing", () => {
    expect(parseTagThumbnailConfig(undefined)).toBeUndefined();
    expect(parseTagThumbnailConfig(null)).toBeUndefined();
  });

  it("parses customized thumbnail config with auto-enabled detection", () => {
    const raw = {
      source_type: "custom",
      custom_image_path: "C:/images/test.png",
      episode_position: "top-left",
      episode_format: "ep",
      font_color: "#ff0000",
    };
    const parsed = parseTagThumbnailConfig(raw);
    expect(parsed).toEqual({
      enabled: true,
      source_type: "custom",
      steam_asset_type: undefined,
      custom_image_path: "C:/images/test.png",
      episode_position: "top-left",
      episode_format: "ep",
      font_color: "#ff0000",
      font_family: undefined,
    });
  });

  it("preserves explicit font_family when configured", () => {
    const raw = {
      source_type: "steam",
      font_family: "Nunito",
    };
    const parsed = parseTagThumbnailConfig(raw);
    expect(parsed?.font_family).toBe("Nunito");
  });

  it("defaults episode_position to bottom-left when omitted", () => {
    const parsed = parseTagThumbnailConfig({
      source_type: "steam",
    });
    expect(parsed?.episode_position).toBe("bottom-left");
  });

  it("preserves explicit bottom-right episode_position without regression", () => {
    const parsed = parseTagThumbnailConfig({
      source_type: "steam",
      episode_position: "bottom-right",
    });
    expect(parsed?.episode_position).toBe("bottom-right");
  });

  describe("logo config parsing", () => {
    it("round-trips valid logo_source_type and trimmed logo_image_path", () => {
      const parsed = parseTagThumbnailConfig({
        enabled: true,
        source_type: "steam",
        logo_source_type: "custom",
        logo_image_path: " /cache/game_artwork/hades_logo.png ",
      });
      expect(parsed?.logo_source_type).toBe("custom");
      expect(parsed?.logo_image_path).toBe("/cache/game_artwork/hades_logo.png");
    });

    it("preserves logo_source_type 'steam'", () => {
      const parsed = parseTagThumbnailConfig({
        enabled: true,
        source_type: "steam",
        logo_source_type: "steam",
      });
      expect(parsed?.logo_source_type).toBe("steam");
      expect(parsed?.logo_image_path).toBeUndefined();
    });

    it("ignores invalid logo_source_type and blank/non-string logo_image_path", () => {
      const parsed = parseTagThumbnailConfig({
        enabled: true,
        source_type: "steam",
        logo_source_type: "steamgriddb",
        logo_image_path: "   ",
      });
      expect(parsed?.logo_source_type).toBeUndefined();
      expect(parsed?.logo_image_path).toBeUndefined();

      const parsedNonString = parseTagThumbnailConfig({
        enabled: true,
        source_type: "steam",
        logo_source_type: 123,
        logo_image_path: { url: "/bad" },
      });
      expect(parsedNonString?.logo_source_type).toBeUndefined();
      expect(parsedNonString?.logo_image_path).toBeUndefined();
    });
  });

  it("maps legacy steam_asset_type 'poster' to 'header'", () => {
    const parsed = parseTagThumbnailConfig({
      source_type: "steam",
      steam_asset_type: "poster",
    });
    expect(parsed?.steam_asset_type).toBe("header");
  });

  it("parses single tag playlist config falling back to legacy vod", () => {
    const parsed = parseTagPlaylistConfig(
      { clip_playlist_id: "pl-clip" },
      "pl-legacy-vod",
    );
    expect(parsed.vod_playlist_id).toBe("pl-legacy-vod");
    expect(parsed.clip_playlist_id).toBe("pl-clip");
  });

  it("ignores 'none' playlist IDs", () => {
    const parsed = parseTagPlaylistConfig(
      { vod_playlist_id: "none", clip_playlist_id: "none" },
      "none",
    );
    expect(parsed.vod_playlist_id).toBe("");
    expect(parsed.clip_playlist_id).toBe("");
  });

  it("parses multiple tag playlist configs merged with legacy playlists", () => {
    const rawConfigs = {
      Valorant: { vod_playlist_id: "pl-v1", clip_playlist_id: "pl-v2" },
    };
    const legacy = {
      Minecraft: "pl-m1",
    };
    const all = parseTagPlaylistConfigs(rawConfigs, legacy);
    expect(all["Valorant"].vod_playlist_id).toBe("pl-v1");
    expect(all["Valorant"].clip_playlist_id).toBe("pl-v2");
    expect(all["Minecraft"].vod_playlist_id).toBe("pl-m1");
  });

  describe("image_framing parsing", () => {
    it("leaves image_framing undefined for legacy configs", () => {
      const parsed = parseTagThumbnailConfig({
        source_type: "steam",
        episode_position: "bottom-right",
      });
      expect(parsed?.image_framing).toBeUndefined();
    });

    it("parses and clamps valid image_framing", () => {
      const parsed = parseTagThumbnailConfig({
        enabled: true,
        source_type: "steam",
        image_framing: {
          offset_x: -0.2,
          offset_y: 1.5,
          zoom: 4,
        },
      });
      expect(parsed?.image_framing).toEqual({
        offset_x: 0,
        offset_y: 1,
        zoom: 3,
      });
    });

    it("ignores non-object or invalid image_framing", () => {
      const parsed = parseTagThumbnailConfig({
        enabled: true,
        source_type: "steam",
        image_framing: "invalid",
      });
      expect(parsed?.image_framing).toBeUndefined();
    });
  });

  describe("hasSavedTagThumbnailConfig", () => {
    it("returns false for null, undefined, primitives, arrays, and Go zero-value structs", () => {
      expect(hasSavedTagThumbnailConfig(undefined)).toBe(false);
      expect(hasSavedTagThumbnailConfig(null)).toBe(false);
      expect(hasSavedTagThumbnailConfig("string")).toBe(false);
      expect(hasSavedTagThumbnailConfig([])).toBe(false);
      expect(hasSavedTagThumbnailConfig({})).toBe(false);
      expect(
        hasSavedTagThumbnailConfig({
          enabled: false,
          source_type: "",
          steam_asset_type: "",
          custom_image_path: "   ",
          episode_position: "",
          episode_format: "",
          font_color: "",
          font_family: "",
        }),
      ).toBe(false);
    });

    it("returns true when enabled, any string field is nonempty, or a layout/layer object exists", () => {
      expect(hasSavedTagThumbnailConfig({ enabled: true })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ source_type: "steam" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ steam_asset_type: "hero" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ custom_image_path: "C:/bg.jpg" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ logo_source_type: "custom" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ logo_image_path: "/cache/game_artwork/logo.png" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ episode_position: "top-left" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ episode_format: "hash" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ font_color: "#ff0000" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ font_family: "Oswald" })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ image_framing: { offset_x: 0.5, offset_y: 0.5, zoom: 1 } })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ episode_layout: { x: 0.5, y: 0.5, scale: 1 } })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ logo: { enabled: false, x: 0.5, y: 0.5, scale: 1 } })).toBe(true);
      expect(hasSavedTagThumbnailConfig({ title: { enabled: false, x: 0.5, y: 0.5, scale: 1 } })).toBe(true);
    });
  });

  describe("parseGameArtworkConfig", () => {
    it("returns undefined for null, undefined, non-object, or blank URLs", () => {
      expect(parseGameArtworkConfig(undefined)).toBeUndefined();
      expect(parseGameArtworkConfig(null)).toBeUndefined();
      expect(parseGameArtworkConfig("invalid")).toBeUndefined();
      expect(parseGameArtworkConfig({})).toBeUndefined();
      expect(
        parseGameArtworkConfig({
          poster_url: "   ",
          hero_url: "",
          logo_url: "  ",
          grid_url: "",
        }),
      ).toBeUndefined();
    });

    it("parses and trims poster_url, hero_url, logo_url, and grid_url", () => {
      expect(
        parseGameArtworkConfig({
          poster_url: " /cache/game_artwork/poster.jpg ",
          hero_url: " /cache/game_artwork/hero.jpg ",
          logo_url: " /cache/game_artwork/logo.png ",
          grid_url: " /cache/game_artwork/grid.png ",
        }),
      ).toEqual({
        poster_url: "/cache/game_artwork/poster.jpg",
        hero_url: "/cache/game_artwork/hero.jpg",
        logo_url: "/cache/game_artwork/logo.png",
        grid_url: "/cache/game_artwork/grid.png",
      });
    });

    it("keeps logo_url and grid_url even when poster_url and hero_url are absent", () => {
      const parsed = parseTagPlaylistConfig({
        vod_playlist_id: "pl-1",
        artwork: {
          logo_url: "/cache/game_artwork/logo.png",
          grid_url: "/cache/game_artwork/grid.png",
        },
      });
      expect(parsed.artwork).toEqual({
        logo_url: "/cache/game_artwork/logo.png",
        grid_url: "/cache/game_artwork/grid.png",
      });
    });
  });

  describe("thumbnail variants parsing and preview keys", () => {
    it("parses valid thumbnail variants and ignores invalid entries", () => {
      expect(parseThumbnailVariant(null)).toBeUndefined();
      expect(parseThumbnailVariant({ name: "Missing ID" })).toBeUndefined();

      const variants = parseThumbnailVariants([
        {
          id: " var-1 ",
          name: " Default ",
          config: { source_type: "steam", font_color: "#ff0000" },
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-02T00:00:00Z",
        },
        { id: "" },
        "invalid",
      ]);

      expect(variants).toHaveLength(1);
      expect(variants[0]).toMatchObject({
        id: "var-1",
        name: "Default",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-02T00:00:00Z",
      });
      expect(variants[0].config.font_color).toBe("#ff0000");
    });

    it("parses thumbnail_variants and active_thumbnail_variant_id in tag playlist config", () => {
      const parsed = parseTagPlaylistConfig({
        vod_playlist_id: "pl-1",
        active_thumbnail_variant_id: "var-2",
        thumbnail_variants: [
          { id: "var-1", name: "Default", config: { source_type: "steam" } },
          { id: "var-2", name: "Alt", config: { source_type: "custom" } },
        ],
      });

      expect(parsed.active_thumbnail_variant_id).toBe("var-2");
      expect(parsed.thumbnail_variants?.map((v) => v.id)).toEqual(["var-1", "var-2"]);
    });

    it("builds lowercase tag and per-variant preview keys", () => {
      expect(getTagTemplatePreviewKey(" Hades ")).toBe("tag_template_hades");
      expect(getTagTemplateVariantPreviewKey(" Hades ", " var-abc ")).toBe(
        "tag_template_hades_var-abc",
      );
    });
  });
});
