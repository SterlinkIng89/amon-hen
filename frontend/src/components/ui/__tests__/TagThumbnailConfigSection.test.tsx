import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import "@testing-library/jest-dom";
import TagThumbnailConfigSection from "../TagThumbnailConfigSection";
import { TagThumbnailConfig } from "../../../types";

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
    expect(screen.getByLabelText("Zoom")).toBeInTheDocument();
    expect(screen.getByText("1.0x")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /center image/i })).not.toBeInTheDocument();
    expect(screen.getByText("Elements & Placement")).toBeInTheDocument();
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
});


