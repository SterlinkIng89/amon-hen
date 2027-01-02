import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useThumbnailAssets } from "../useThumbnailAssets";
import * as appBackend from "../../../wailsjs/go/backend/App";
import { backend } from "../../../wailsjs/go/models";
import { TagThumbnailConfig } from "../../types";

vi.mock("../../../wailsjs/go/backend/App", () => ({
  GetSteamAppID: vi.fn(),
  GetSteamGameAssets: vi.fn(),
  ReadCustomThumbnailImage: vi.fn(),
}));

class MockImage {
  private _src = "";
  crossOrigin = "";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  get src(): string {
    return this._src;
  }

  set src(val: string) {
    this._src = val;
    queueMicrotask(() => {
      if (val.includes("fail") || val.includes("error")) {
        this.onerror?.();
      } else {
        this.onload?.();
      }
    });
  }
}

describe("useThumbnailAssets", () => {
  const mockSteamAssets: backend.SteamGameAssets = {
    title: "Elden Ring",
    headerUrl: "https://steam.cdn/header.jpg",
    heroUrl: "https://steam.cdn/hero.jpg",
    posterUrl: "https://steam.cdn/poster.jpg",
    logoUrl: "https://steam.cdn/logo.png",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("Image", MockImage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns default empty state when tag is empty", () => {
    const { result } = renderHook(() => useThumbnailAssets(""));

    expect(result.current.loadingAssets).toBe(false);
    expect(result.current.steamAssets).toBeNull();
    expect(result.current.baseImage).toBeNull();
    expect(result.current.logoImage).toBeNull();
    expect(result.current.gameTitle).toBe("");
  });

  it("loads steam assets and decodes baseImage successfully", async () => {
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("1245620");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(mockSteamAssets);

    const { result } = renderHook(() => useThumbnailAssets("Elden Ring"));

    expect(result.current.loadingAssets).toBe(true);

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.steamAssets).toEqual(mockSteamAssets);
      expect(result.current.baseImage).not.toBeNull();
      expect(result.current.baseImage?.src).toBe(mockSteamAssets.headerUrl);
      expect(result.current.logoImage).not.toBeNull();
      expect(result.current.logoImage?.src).toBe(mockSteamAssets.logoUrl);
    });
  });

  it("resets baseImage immediately when tag changes", async () => {
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("1245620");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(mockSteamAssets);

    const { result, rerender } = renderHook(
      ({ tag }) => useThumbnailAssets(tag),
      { initialProps: { tag: "Elden Ring" } }
    );

    await waitFor(() => {
      expect(result.current.baseImage).not.toBeNull();
    });

    act(() => {
      rerender({ tag: "Dark Souls" });
    });

    // baseImage must be cleared immediately upon tag change
    expect(result.current.baseImage).toBeNull();
    expect(result.current.loadingAssets).toBe(true);

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
    });
  });

  it("keeps previous baseImage visible while switching steam_asset_type for the same tag", async () => {
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("1245620");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(mockSteamAssets);

    const headerConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "steam",
      steam_asset_type: "header",
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result, rerender } = renderHook(
      ({ cfg }) => useThumbnailAssets("Elden Ring", cfg),
      { initialProps: { cfg: headerConfig } }
    );

    await waitFor(() => {
      expect(result.current.baseImage?.src).toBe(mockSteamAssets.headerUrl);
    });

    act(() => {
      rerender({ cfg: { ...headerConfig, steam_asset_type: "hero" } });
    });

    expect(result.current.baseImage?.src).toBe(mockSteamAssets.headerUrl);

    await waitFor(() => {
      expect(result.current.baseImage?.src).toBe(mockSteamAssets.heroUrl);
    });
  });

  it("falls back to headerUrl when heroUrl fails to load", async () => {
    const failingHeroAssets: backend.SteamGameAssets = {
      title: "Hades",
      headerUrl: "https://steam.cdn/header.jpg",
      heroUrl: "https://steam.cdn/hero_fail.jpg",
      posterUrl: "https://steam.cdn/poster.jpg",
      logoUrl: "https://steam.cdn/logo.png",
    };

    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("1145360");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(failingHeroAssets);

    const heroConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "steam",
      steam_asset_type: "hero",
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result } = renderHook(() =>
      useThumbnailAssets("Hades", heroConfig)
    );

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.baseImage).not.toBeNull();
      // Fell back to headerUrl
      expect(result.current.baseImage?.src).toBe(failingHeroAssets.headerUrl);
    });
  });

  it("sets baseImage to null and finishes loading if both primary and fallback fail", async () => {
    const brokenAssets: backend.SteamGameAssets = {
      title: "Broken Game",
      headerUrl: "https://steam.cdn/header_fail.jpg",
      heroUrl: "https://steam.cdn/hero_fail.jpg",
      posterUrl: "https://steam.cdn/poster_fail.jpg",
      logoUrl: "https://steam.cdn/logo_fail.png",
    };

    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("999999");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(brokenAssets);

    const heroConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "steam",
      steam_asset_type: "hero",
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result } = renderHook(() =>
      useThumbnailAssets("Broken Game", heroConfig)
    );

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.baseImage).toBeNull();
    });
  });

  it("skips fetching and image loading when skip option is true", () => {
    const { result } = renderHook(() =>
      useThumbnailAssets("Elden Ring", undefined, undefined, { skip: true })
    );

    expect(appBackend.GetSteamAppID).not.toHaveBeenCalled();
    expect(appBackend.GetSteamGameAssets).not.toHaveBeenCalled();
    expect(result.current.loadingAssets).toBe(false);
    expect(result.current.steamAssets).toBeNull();
    expect(result.current.baseImage).toBeNull();
  });

  it("loads local custom artwork from a Windows path via ReadCustomThumbnailImage", async () => {
    const winPath = "C:\\Users\\Example\\My Downloads\\1534252510420.jpg";
    const dataUrl = "data:image/webp;base64,UklGRkYAAABXRUJQ";
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("NOT_FOUND");
    vi.mocked(appBackend.ReadCustomThumbnailImage).mockResolvedValue(dataUrl);

    const customConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "custom",
      custom_image_path: winPath,
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result } = renderHook(() =>
      useThumbnailAssets("Hylics", customConfig)
    );

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.baseImage?.src).toBe(dataUrl);
      expect(result.current.customImageError).toBeNull();
    });
    expect(appBackend.ReadCustomThumbnailImage).toHaveBeenCalledWith(winPath);
  });

  it("exposes an actionable error when ReadCustomThumbnailImage fails", async () => {
    const winPath = "C:\\Users\\Example\\Downloads\\missing.jpg";
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("NOT_FOUND");
    vi.mocked(appBackend.ReadCustomThumbnailImage).mockRejectedValue(
      new Error('selected image file "missing.jpg" was not found; please choose another file')
    );

    const customConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "custom",
      custom_image_path: winPath,
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result } = renderHook(() =>
      useThumbnailAssets("Hylics", customConfig)
    );

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.baseImage).toBeNull();
      expect(result.current.customImageError).toContain("was not found");
    });
  });

  it("exposes an actionable error when a custom image fails to decode", async () => {
    const winPath = "C:\\Users\\Example\\Downloads\\corrupt.jpg";
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("NOT_FOUND");
    vi.mocked(appBackend.ReadCustomThumbnailImage).mockResolvedValue(
      "data:image/jpeg;base64,fail_decode"
    );

    const customConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "custom",
      custom_image_path: winPath,
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result } = renderHook(() =>
      useThumbnailAssets("Hylics", customConfig)
    );

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.baseImage).toBeNull();
      expect(result.current.customImageError).toContain("choose another file");
    });
  });

  it("loads custom logo from config.logo_image_path when logo_source_type is custom", async () => {
    const customLogoPath = "/cache/game_artwork/elden_ring_logo_123.png";
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("1245620");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(mockSteamAssets);

    const customLogoConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "steam",
      logo_source_type: "custom",
      logo_image_path: customLogoPath,
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result } = renderHook(() =>
      useThumbnailAssets("Elden Ring", customLogoConfig)
    );

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.logoImage?.src).toBe(customLogoPath);
    });
  });

  it("loads local custom logo from a Windows path via ReadCustomThumbnailImage", async () => {
    const winLogoPath = "C:\\Users\\Example\\Logos\\elden_logo.png";
    const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("1245620");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(mockSteamAssets);
    vi.mocked(appBackend.ReadCustomThumbnailImage).mockResolvedValue(dataUrl);

    const customLogoConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "steam",
      logo_source_type: "custom",
      logo_image_path: winLogoPath,
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result } = renderHook(() =>
      useThumbnailAssets("Elden Ring", customLogoConfig)
    );

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.logoImage?.src).toBe(dataUrl);
    });
    expect(appBackend.ReadCustomThumbnailImage).toHaveBeenCalledWith(winLogoPath);
  });

  it("updates logoImage when switching designs", async () => {
    const designALogo = "/cache/game_artwork/design_a_logo.png";
    const designBLogo = "/cache/game_artwork/design_b_logo.png";
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("1245620");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(mockSteamAssets);

    const baseConfig: TagThumbnailConfig = {
      enabled: true,
      source_type: "steam",
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result, rerender } = renderHook(
      ({ cfg }: { cfg: TagThumbnailConfig }) =>
        useThumbnailAssets("Elden Ring", cfg),
      {
        initialProps: {
          cfg: {
            ...baseConfig,
            logo_source_type: "custom",
            logo_image_path: designALogo,
          } as TagThumbnailConfig,
        },
      }
    );

    await waitFor(() => {
      expect(result.current.logoImage?.src).toBe(designALogo);
    });

    act(() => {
      rerender({
        cfg: {
          ...baseConfig,
          logo_source_type: "custom",
          logo_image_path: designBLogo,
        },
      });
    });

    await waitFor(() => {
      expect(result.current.logoImage?.src).toBe(designBLogo);
    });

    act(() => {
      rerender({
        cfg: {
          ...baseConfig,
          logo_source_type: "steam",
        },
      });
    });

    await waitFor(() => {
      expect(result.current.logoImage?.src).toBe(mockSteamAssets.logoUrl);
    });
  });

  it("keeps logoImage null when logo_source_type is custom without logo_image_path", async () => {
    vi.mocked(appBackend.GetSteamAppID).mockResolvedValue("1245620");
    vi.mocked(appBackend.GetSteamGameAssets).mockResolvedValue(mockSteamAssets);

    const customWithoutPath: TagThumbnailConfig = {
      enabled: true,
      source_type: "steam",
      logo_source_type: "custom",
      episode_position: "bottom-left",
      episode_format: "pad2",
    };

    const { result } = renderHook(() =>
      useThumbnailAssets("Elden Ring", customWithoutPath)
    );

    await waitFor(() => {
      expect(result.current.loadingAssets).toBe(false);
      expect(result.current.baseImage?.src).toBe(mockSteamAssets.headerUrl);
    });
    expect(result.current.logoImage).toBeNull();
  });
});
