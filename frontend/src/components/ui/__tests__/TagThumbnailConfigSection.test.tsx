import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import "@testing-library/jest-dom";
import TagThumbnailConfigSection from "../TagThumbnailConfigSection";
import { TagThumbnailConfig } from "../../../types";

import {
  FetchSteamGridDBPreview,
  GetSteamAppID,
  RemoveTagGameArtworkAsset,
  SaveSteamGridDBAssetForTag,
} from "../../../../wailsjs/go/backend/App";
import { loadThumbnailImageElement } from "../../../utils/customThumbnailLoader";
import { SgdbAsset } from "../../../types";

// Mock useThumbnailAssets so canvas assets are immediately ready
vi.mock("../../../hooks/useThumbnailAssets", () => ({
  useThumbnailAssets: vi.fn().mockReturnValue({
    steamAssets: {
      heroUrl: "https://steam.cdn/hero.jpg",
      headerUrl: "https://steam.cdn/header.jpg",
      posterUrl: "https://steam.cdn/poster.jpg",
    },
    loadingAssets: false,
    baseImage: {} as HTMLImageElement,
    logoImage: null,
    gameTitle: "Cyberpunk 2077",
  }),
}));

vi.mock("../../../utils/customThumbnailLoader", async () => {
  const actual = await vi.importActual<typeof import("../../../utils/customThumbnailLoader")>(
    "../../../utils/customThumbnailLoader"
  );
  return {
    ...actual,
    loadThumbnailImageElement: vi.fn().mockResolvedValue({ width: 1920, height: 620 } as HTMLImageElement),
  };
});

const mockSgdbHeroAsset: SgdbAsset = {
  id: 42,
  url: "https://cdn2.steamgriddb.com/hero/abc123.png",
  thumbUrl: "https://cdn2.steamgriddb.com/hero/abc123_thumb.png",
  width: 1920,
  height: 620,
  mime: "image/png",
  style: "alternate",
  nsfw: false,
  humor: false,
  epilepsy: false,
  score: 0,
  author: "artist1",
};

const mockSgdbLogoAsset: SgdbAsset = {
  id: 84,
  url: "https://cdn2.steamgriddb.com/logo/xyz789.png",
  thumbUrl: "https://cdn2.steamgriddb.com/logo/xyz789_thumb.png",
  width: 600,
  height: 240,
  mime: "image/png",
  style: "official",
  nsfw: false,
  humor: false,
  epilepsy: false,
  score: 0,
  author: "artist2",
};

vi.mock("../SteamGridDBGallery", () => ({
  default: ({
    appId,
    kind,
    selectedId,
    onSelect,
  }: {
    appId: string | null;
    kind: string;
    selectedId: number | null;
    onSelect: (asset: SgdbAsset) => void;
  }) => (
    <div
      data-testid="mock-sgdb-gallery"
      data-app-id={appId ?? ""}
      data-kind={kind}
      data-selected-id={selectedId ?? ""}
    >
      <button
        type="button"
        onClick={() => onSelect(kind === "logos" ? mockSgdbLogoAsset : mockSgdbHeroAsset)}
      >
        {kind === "logos" ? "Mock select logo" : "Mock select hero"}
      </button>
    </div>
  ),
}));

// Mock Wails backend App functions
vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetSteamAppID: vi.fn().mockResolvedValue("1091500"),
  GetSteamGameAssets: vi.fn().mockResolvedValue({
    heroUrl: "https://steam.cdn/hero.jpg",
    headerUrl: "https://steam.cdn/header.jpg",
    posterUrl: "https://steam.cdn/poster.jpg",
  }),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue("C:/images/custom.png"),
  SaveCustomThumbnail: vi.fn().mockResolvedValue("C:/cache/thumbs/custom.jpg"),
  SetYouTubePlaylistThumbnail: vi.fn().mockResolvedValue("/cache/yt_thumbs/custom.jpg?v=1"),
  FetchSteamGridDBPreview: vi.fn().mockResolvedValue("data:image/png;base64,previewdata"),
  SaveSteamGridDBAssetForTag: vi.fn().mockResolvedValue("/cache/game_artwork/cyberpunk_2077_hero_999.png"),
  RemoveTagGameArtworkAsset: vi.fn().mockResolvedValue(undefined),
}));

describe("TagThumbnailConfigSection", () => {
  const defaultConfig: TagThumbnailConfig = {
    enabled: true,
    source_type: "steam",
    steam_asset_type: "hero",
    episode_position: "bottom-right",
    episode_format: "hash",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    HTMLCanvasElement.prototype.toDataURL = vi.fn().mockReturnValue("data:image/jpeg;base64,123");
  });

  it("renders disabled state toggle correctly", () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={{ ...defaultConfig, enabled: false }}
        onChange={onChange}
      />
    );

    const toggle = screen.getByRole("checkbox");
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        episode_position: "bottom-right",
      })
    );
  });

  it("defaults episode_position to bottom-left when enabling without existing position", () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={{ enabled: false, source_type: "steam" }}
        onChange={onChange}
      />
    );

    const toggle = screen.getByRole("checkbox");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        episode_position: "bottom-left",
      })
    );
  });

  it("allows switching artwork source between Steam and custom image", async () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={onChange}
      />
    );

    // Click Custom Image tab
    const customTab = screen.getByRole("button", { name: /custom image/i });
    fireEvent.click(customTab);

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ source_type: "custom" })
    );
  });

  it("renders only Header Capsule and Hero (16:9) Steam asset options in a 2-column grid", () => {
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={vi.fn()}
      />
    );

    const group = screen.getByRole("group", { name: "Steam Asset Type" });
    expect(group).toHaveClass("grid-cols-2");
    expect(screen.getByRole("button", { name: "Header Capsule" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hero (16:9)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /cover poster/i })).not.toBeInTheDocument();
  });

  it("allows selecting episode position corner", () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={onChange}
      />
    );

    const topLeftBtn = screen.getByRole("button", { name: /episode top left/i });
    fireEvent.click(topLeftBtn);

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ episode_position: "top-left" })
    );
  });

  it("allows changing episode number format", () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={onChange}
      />
    );

    const formatSelect = screen.getByLabelText("Format");
    fireEvent.change(formatSelect, { target: { value: "ep" } });

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ episode_format: "ep" })
    );
  });

  it("renders cover upload button and triggers upload when vodPlaylistId is provided", async () => {
    const onPlaylistCoverUpdated = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={vi.fn()}
        vodPlaylistId="vod-pl-123"
        onPlaylistCoverUpdated={onPlaylistCoverUpdated}
      />
    );

    const uploadVodBtn = screen.getByRole("button", { name: /upload to vod/i });
    expect(uploadVodBtn).toBeInTheDocument();

    await waitFor(() => {
      expect(uploadVodBtn).not.toBeDisabled();
    });

    fireEvent.click(uploadVodBtn);

    await waitFor(() => {
      expect(onPlaylistCoverUpdated).toHaveBeenCalledWith(
        "vod-pl-123",
        expect.any(String)
      );
    });
  });

  it("renders embedded preview canvas when hidePreviewCanvas is false or omitted", () => {
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={vi.fn()}
      />
    );

    expect(screen.getByText("Thumbnail Preview")).toBeInTheDocument();
    expect(screen.getByLabelText(/Thumbnail canvas preview with interactive elements/i)).toBeInTheDocument();
  });

  it("omits embedded preview canvas when hidePreviewCanvas is true while preserving controls", () => {
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={vi.fn()}
        hidePreviewCanvas={true}
      />
    );

    expect(screen.queryByText("Thumbnail Preview")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Thumbnail canvas preview with interactive elements/i)).not.toBeInTheDocument();

    // Framing controls and 2-column deck controls remain accessible
    expect(screen.getByText("Artwork & Framing")).toBeInTheDocument();
    expect(screen.getByText("Elements & Placement")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Background" }));
    expect(screen.getByLabelText("Zoom")).toBeInTheDocument();
    expect(screen.getByText("1.0x")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /center image/i })).not.toBeInTheDocument();
  });

  it("renders episode font selector and persists chosen font to localStorage and config", () => {
    localStorage.clear();
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={onChange}
      />
    );

    const fontSelect = screen.getByLabelText("Font");
    expect(fontSelect).toBeInTheDocument();
    expect(fontSelect).toHaveValue("Montserrat");

    fireEvent.change(fontSelect, { target: { value: "Nunito" } });

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        font_family: "Nunito",
      })
    );
    expect(localStorage.getItem("amon_hen_thumbnail_font_family")).toBe("Nunito");
  });

  it("does not trigger an infinite render loop when switching episode position with nested framing and layout config", () => {
    const onChange = vi.fn();
    const configWithNestedObjects: TagThumbnailConfig = {
      ...defaultConfig,
      image_framing: { offset_x: 0.5, offset_y: 0.5, zoom: 1.2 },
      episode_layout: { x: 0.15, y: 0.85, scale: 1 },
      logo: { enabled: true, x: 0.2, y: 0.2, scale: 1 },
      title: { enabled: true, x: 0.5, y: 0.85, scale: 1 },
    };

    const { rerender } = render(
      <TagThumbnailConfigSection
        tag="Death Stranding"
        value={configWithNestedObjects}
        onChange={onChange}
      />
    );

    const topLeftBtn = screen.getByRole("button", { name: /episode top left/i });
    fireEvent.click(topLeftBtn);

    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0] as TagThumbnailConfig;
    expect(updated.episode_position).toBe("top-left");

    rerender(
      <TagThumbnailConfigSection
        tag="Death Stranding"
        value={updated}
        onChange={onChange}
      />
    );

    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("displays an actionable error when custom image loading fails", () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Hylics"
        value={{
          ...defaultConfig,
          source_type: "custom",
          custom_image_path: "C:\\Users\\Example\\Downloads\\missing.jpg",
        }}
        onChange={onChange}
        thumbnailAssets={{
          steamAssets: null,
          loadingAssets: false,
          baseImage: null,
          logoImage: null,
          gameTitle: "Hylics",
          customImageError:
            'Selected image file "missing.jpg" was not found; please choose another file.',
        }}
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("missing.jpg");
    expect(alert).toHaveTextContent("choose another file");
  });

  it("renders streamlined 2-column control deck without duplicate episode blocks or Center image button", () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={onChange}
        episodeNumber={7}
      />
    );

    expect(screen.getByText("Artwork & Framing")).toBeInTheDocument();
    expect(screen.getByText("Elements & Placement")).toBeInTheDocument();
    expect(screen.queryByText("Episode Position")).not.toBeInTheDocument();
    expect(screen.queryByText("Episode Font")).not.toBeInTheDocument();
    expect(screen.queryByText("Episode Format")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /center image/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Background" }));
    const zoomSlider = screen.getByLabelText("Zoom");
    expect(zoomSlider).toHaveValue("1");
    expect(screen.getByText("1.0x")).toBeInTheDocument();

    fireEvent.change(zoomSlider, { target: { value: "1.5" } });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        image_framing: expect.objectContaining({ zoom: 1.5 }),
      })
    );
  });

  it("shows missing Steam artwork guidance and disables zoom when no base image is available", () => {
    render(
      <TagThumbnailConfigSection
        tag="Unknown Indie"
        value={defaultConfig}
        onChange={vi.fn()}
        thumbnailAssets={{
          steamAssets: null,
          loadingAssets: false,
          baseImage: null,
          logoImage: null,
          gameTitle: "Unknown Indie",
        }}
      />
    );

    expect(
      screen.getByText(/No Steam artwork found for "Unknown Indie"/i)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Background" }));
    expect(screen.getByLabelText("Zoom")).toBeDisabled();
  });

  it("switches between stacked and split layouts from container width without remounting the canvas", () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    let resizeCallback: ResizeObserverCallback | null = null;
    const mockDisconnect = vi.fn();

    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        mockDisconnect();
      }
    } as unknown as typeof ResizeObserver;

    try {
      const { unmount } = render(
        <TagThumbnailConfigSection
          tag="Cyberpunk 2077"
          value={defaultConfig}
          onChange={vi.fn()}
        />
      );

      const layout = screen.getByTestId("thumbnail-config-layout");
      const initialCanvas = screen.getByLabelText(
        /Thumbnail canvas preview with interactive elements/i
      );
      expect(layout).toHaveAttribute("data-layout-mode", "stacked");

      let measuredWidth = 1280;
      vi.spyOn(layout, "getBoundingClientRect").mockImplementation(() => ({
        width: measuredWidth,
        height: 720,
        top: 0,
        left: 0,
        right: measuredWidth,
        bottom: 720,
        x: 0,
        y: 0,
        toJSON: () => {},
      }));

      act(() => {
        resizeCallback?.([], {} as ResizeObserver);
      });

      expect(layout).toHaveAttribute("data-layout-mode", "split");
      expect(
        screen.getByLabelText(/Thumbnail canvas preview with interactive elements/i)
      ).toBe(initialCanvas);

      measuredWidth = 900;
      act(() => {
        resizeCallback?.([], {} as ResizeObserver);
      });

      expect(layout).toHaveAttribute("data-layout-mode", "stacked");
      expect(
        screen.getByLabelText(/Thumbnail canvas preview with interactive elements/i)
      ).toBe(initialCanvas);

      unmount();
      expect(mockDisconnect).toHaveBeenCalled();
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it("switches control deck between one and two columns from container width when preview canvas is hidden", () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    let resizeCallback: ResizeObserverCallback | null = null;
    const mockDisconnect = vi.fn();

    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        mockDisconnect();
      }
    } as unknown as typeof ResizeObserver;

    try {
      const { unmount } = render(
        <TagThumbnailConfigSection
          tag="Cyberpunk 2077"
          value={defaultConfig}
          hidePreviewCanvas={true}
          onChange={vi.fn()}
        />
      );

      const layout = screen.getByTestId("thumbnail-config-layout");
      const deck = layout.firstElementChild;
      expect(deck).not.toBeNull();
      expect(deck).toHaveClass("grid-cols-1");

      let measuredWidth = 800;
      vi.spyOn(layout, "getBoundingClientRect").mockImplementation(() => ({
        width: measuredWidth,
        height: 480,
        top: 0,
        left: 0,
        right: measuredWidth,
        bottom: 480,
        x: 0,
        y: 0,
        toJSON: () => {},
      }));

      act(() => {
        resizeCallback?.([], {} as ResizeObserver);
      });

      expect(deck).toHaveClass("grid-cols-2");

      measuredWidth = 620;
      act(() => {
        resizeCallback?.([], {} as ResizeObserver);
      });

      expect(deck).toHaveClass("grid-cols-1");

      unmount();
      expect(mockDisconnect).toHaveBeenCalled();
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it("renders SteamGridDB as a third artwork source in a 3-column grid and opens hero gallery without mutating config", async () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        onChange={onChange}
      />
    );

    const group = screen.getByRole("group", { name: "Artwork Source" });
    expect(group).toHaveClass("grid-cols-3");
    const sgdbTab = screen.getByRole("button", { name: "SteamGridDB" });
    expect(sgdbTab).toBeInTheDocument();

    fireEvent.click(sgdbTab);

    expect(onChange).not.toHaveBeenCalled();
    const gallery = await screen.findByTestId("mock-sgdb-gallery");
    expect(gallery).toHaveAttribute("data-kind", "heroes");
    await waitFor(() => {
      expect(GetSteamAppID).toHaveBeenCalledWith("Cyberpunk 2077");
      expect(gallery).toHaveAttribute("data-app-id", "1091500");
    });
  });

  it("uses provided steamAppId prop for SteamGridDB gallery instead of calling GetSteamAppID", async () => {
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        steamAppId="292030"
        onChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));

    const gallery = await screen.findByTestId("mock-sgdb-gallery");
    expect(gallery).toHaveAttribute("data-app-id", "292030");
    expect(GetSteamAppID).not.toHaveBeenCalled();
  });

  it("fetches preview on tile select without saving, then saves and updates config on confirm", async () => {
    const onChange = vi.fn();
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        steamAppId="1091500"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mock select hero" }));

    await waitFor(() => {
      expect(FetchSteamGridDBPreview).toHaveBeenCalledWith(mockSgdbHeroAsset.url);
      expect(loadThumbnailImageElement).toHaveBeenCalledWith("data:image/png;base64,previewdata");
    });
    expect(SaveSteamGridDBAssetForTag).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    const useBtn = screen.getByRole("button", { name: "Use this image" });
    await waitFor(() => {
      expect(useBtn).not.toBeDisabled();
    });

    fireEvent.click(useBtn);

    await waitFor(() => {
      expect(SaveSteamGridDBAssetForTag).toHaveBeenCalledWith(
        "Cyberpunk 2077",
        "heroes",
        mockSgdbHeroAsset.url
      );
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          source_type: "custom",
          custom_image_path: "/cache/game_artwork/cyberpunk_2077_hero_999.png",
          enabled: true,
        })
      );
    });
  });

  it("shows remove button only for SteamGridDB cached hero paths and reverts to steam on remove", async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={{
          ...defaultConfig,
          source_type: "custom",
          custom_image_path: "C:/images/local.png",
        }}
        onChange={onChange}
      />
    );

    expect(
      screen.queryByRole("button", { name: "Remove SteamGridDB image" })
    ).not.toBeInTheDocument();

    rerender(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={{
          ...defaultConfig,
          source_type: "custom",
          custom_image_path: "/cache/game_artwork/cyberpunk_2077_hero_12345.png",
        }}
        onChange={onChange}
      />
    );

    const removeBtn = screen.getByRole("button", { name: "Remove SteamGridDB image" });
    fireEvent.click(removeBtn);

    await waitFor(() => {
      expect(RemoveTagGameArtworkAsset).toHaveBeenCalledWith("Cyberpunk 2077", "heroes");
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          source_type: "steam",
          custom_image_path: undefined,
        })
      );
    });
  });

  it("renders error states when preview, save, or remove fails", async () => {
    vi.mocked(FetchSteamGridDBPreview).mockRejectedValueOnce(new Error("Preview fetch failed"));
    vi.mocked(SaveSteamGridDBAssetForTag).mockRejectedValueOnce(new Error("Disk full"));
    vi.mocked(RemoveTagGameArtworkAsset).mockRejectedValueOnce(new Error("Remove denied"));

    const onChange = vi.fn();
    const { rerender } = render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        steamAppId="1091500"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mock select hero" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Preview fetch failed");

    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Disk full");
    });
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={{
          ...defaultConfig,
          source_type: "custom",
          custom_image_path: "/cache/game_artwork/cyberpunk_2077_hero_12345.png",
        }}
        steamAppId="1091500"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Custom Image" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove SteamGridDB image" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Remove denied");
    });
  });

  it("switches between Hero and Logo tabs inside the SteamGridDB panel and previews/confirms logo", async () => {
    vi.mocked(SaveSteamGridDBAssetForTag).mockResolvedValueOnce(
      "/cache/game_artwork/cyberpunk_2077_logo_777.png"
    );

    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={defaultConfig}
        steamAppId="1091500"
        onChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));

    const kindGroup = screen.getByRole("group", { name: "SteamGridDB Asset Type" });
    expect(kindGroup).toBeInTheDocument();

    const gallery = await screen.findByTestId("mock-sgdb-gallery");
    expect(gallery).toHaveAttribute("data-kind", "heroes");

    fireEvent.click(screen.getByRole("button", { name: "Logo" }));
    expect(gallery).toHaveAttribute("data-kind", "logos");

    fireEvent.click(screen.getByRole("button", { name: "Mock select logo" }));

    await waitFor(() => {
      expect(FetchSteamGridDBPreview).toHaveBeenCalledWith(mockSgdbLogoAsset.url);
    });
    expect(SaveSteamGridDBAssetForTag).not.toHaveBeenCalled();

    const useBtn = screen.getByRole("button", { name: "Use this logo" });
    await waitFor(() => {
      expect(useBtn).not.toBeDisabled();
    });

    fireEvent.click(useBtn);

    await waitFor(() => {
      expect(SaveSteamGridDBAssetForTag).toHaveBeenCalledWith(
        "Cyberpunk 2077",
        "logos",
        mockSgdbLogoAsset.url
      );
    });
  });

  it("shows remove SteamGridDB logo button when custom logo is configured and calls RemoveTagGameArtworkAsset", async () => {
    render(
      <TagThumbnailConfigSection
        tag="Cyberpunk 2077"
        value={{
          ...defaultConfig,
          logo_source_type: "custom",
          logo_image_path: "/cache/game_artwork/cyberpunk_2077_logo_777.png",
        }}
        steamAppId="1091500"
        onChange={vi.fn()}
        thumbnailAssets={{
          steamAssets: {
            title: "Cyberpunk 2077",
            heroUrl: "https://steam.cdn/hero.jpg",
            headerUrl: "https://steam.cdn/header.jpg",
            posterUrl: "https://steam.cdn/poster.jpg",
          },
          loadingAssets: false,
          baseImage: {} as HTMLImageElement,
          logoImage: {} as HTMLImageElement,
          gameTitle: "Cyberpunk 2077",
        }}
      />
    );

    // Logo layer should be enabled when custom logo is configured even without Steam logoUrl
    fireEvent.click(screen.getByRole("tab", { name: "Logo" }));
    expect(screen.getByRole("button", { name: "Enable Logo" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));
    fireEvent.click(screen.getByRole("button", { name: "Logo" }));

    const removeLogoBtn = screen.getByRole("button", { name: "Remove SteamGridDB logo" });
    fireEvent.click(removeLogoBtn);

    await waitFor(() => {
      expect(RemoveTagGameArtworkAsset).toHaveBeenCalledWith("Cyberpunk 2077", "logos");
    });
  });
});


