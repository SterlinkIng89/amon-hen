import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom";
import type { SgdbAsset, TagThumbnailConfig } from "../../../../types";
import BackgroundLayerInspector from "../BackgroundLayerInspector";
import {
  FetchSteamGridDBPreview,
  RemoveTagGameArtworkAsset,
  SaveSteamGridDBAssetForTag,
  SelectCustomThumbnailImage,
} from "../../../../../wailsjs/go/backend/App";
import { loadThumbnailImageElement } from "../../../../utils/customThumbnailLoader";

const mockHeroAsset: SgdbAsset = {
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

const mockPreviewImg = { width: 1920, height: 620 } as HTMLImageElement;
let mockGalleryMode: "normal" | "no-key" = "normal";

vi.mock("../../SteamGridDBGallery", () => ({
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
      {mockGalleryMode === "no-key" ? (
        <span>Add your SteamGridDB API key in Settings</span>
      ) : (
        <button type="button" onClick={() => onSelect(mockHeroAsset)}>
          Mock select hero
        </button>
      )}
    </div>
  ),
}));

vi.mock("../../../../../wailsjs/go/backend/App", () => ({
  FetchSteamGridDBPreview: vi
    .fn()
    .mockResolvedValue("data:image/png;base64,previewdata"),
  SaveSteamGridDBAssetForTag: vi
    .fn()
    .mockResolvedValue("/cache/game_artwork/cyberpunk_2077_hero_999.png"),
  RemoveTagGameArtworkAsset: vi.fn().mockResolvedValue(undefined),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue("C:/images/custom.png"),
  ReadCustomThumbnailImage: vi
    .fn()
    .mockResolvedValue("data:image/png;base64,uploaded"),
}));

vi.mock("../../../../utils/customThumbnailLoader", async () => {
  const actual = await vi.importActual<
    typeof import("../../../../utils/customThumbnailLoader")
  >("../../../../utils/customThumbnailLoader");
  return {
    ...actual,
    loadThumbnailImageElement: vi.fn(),
  };
});

const baseConfig: TagThumbnailConfig = {
  enabled: true,
  source_type: "steam",
  steam_asset_type: "header",
  episode_position: "bottom-left",
  episode_format: "pad2",
  font_color: "#ffffff",
  font_family: "Inter",
};

describe("BackgroundLayerInspector", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGalleryMode = "normal";
    vi.mocked(FetchSteamGridDBPreview).mockResolvedValue(
      "data:image/png;base64,previewdata"
    );
    vi.mocked(SaveSteamGridDBAssetForTag).mockResolvedValue(
      "/cache/game_artwork/cyberpunk_2077_hero_999.png"
    );
    vi.mocked(RemoveTagGameArtworkAsset).mockResolvedValue(undefined);
    vi.mocked(SelectCustomThumbnailImage).mockResolvedValue(
      "C:/images/custom.png"
    );
    vi.mocked(loadThumbnailImageElement).mockResolvedValue(mockPreviewImg);
  });

  it("renders Steam header/hero selector by default and forwards selection changes", () => {
    const onChange = vi.fn();
    render(
      <BackgroundLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={baseConfig}
        onChange={onChange}
        onPreviewImage={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Steam" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    const headerBtn = screen.getByRole("button", { name: "Header Capsule" });
    const heroBtn = screen.getByRole("button", { name: "Hero (16:9)" });
    expect(headerBtn).toHaveAttribute("aria-pressed", "true");
    expect(heroBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(heroBtn);
    expect(onChange).toHaveBeenCalledWith({ steam_asset_type: "hero" });
  });

  it("previews, saves, clears preview, and calls onChange once when picking a SteamGridDB hero", async () => {
    const onChange = vi.fn();
    const onPreviewImage = vi.fn();

    render(
      <BackgroundLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={baseConfig}
        onChange={onChange}
        onPreviewImage={onPreviewImage}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));
    const gallery = screen.getByTestId("mock-sgdb-gallery");
    expect(gallery).toHaveAttribute("data-kind", "heroes");
    expect(gallery).toHaveAttribute("data-app-id", "1091500");

    fireEvent.click(screen.getByRole("button", { name: "Mock select hero" }));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    expect(SaveSteamGridDBAssetForTag).toHaveBeenCalledWith(
      "Cyberpunk 2077",
      "heroes",
      mockHeroAsset.url
    );
    expect(onChange).toHaveBeenCalledWith({
      source_type: "custom",
      custom_image_path: "/cache/game_artwork/cyberpunk_2077_hero_999.png",
    });
    expect(onPreviewImage).toHaveBeenCalledWith(mockPreviewImg);
    expect(onPreviewImage).toHaveBeenLastCalledWith(null);
  });

  it("shows an inline alert and keeps the previous image when saving fails", async () => {
    const onChange = vi.fn();
    const onPreviewImage = vi.fn();
    vi.mocked(SaveSteamGridDBAssetForTag).mockRejectedValueOnce(
      new Error("Error: Disk full")
    );

    const savedConfig: TagThumbnailConfig = {
      ...baseConfig,
      source_type: "custom",
      custom_image_path: "/cache/game_artwork/cyberpunk_2077_hero_prev.png",
    };

    render(
      <BackgroundLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={savedConfig}
        onChange={onChange}
        onPreviewImage={onPreviewImage}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Mock select hero" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Disk full");
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(onPreviewImage).toHaveBeenLastCalledWith(null);
    expect(screen.getByText("SteamGridDB hero")).toBeInTheDocument();
  });

  it("shows the gallery missing API key hint", () => {
    mockGalleryMode = "no-key";
    render(
      <BackgroundLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={baseConfig}
        onChange={vi.fn()}
        onPreviewImage={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));
    expect(
      screen.getByText("Add your SteamGridDB API key in Settings")
    ).toBeInTheDocument();
  });

  it("shows readable labels and thumbnails instead of cache paths and resets to Steam default", async () => {
    const onChange = vi.fn();
    const sgdbConfig: TagThumbnailConfig = {
      ...baseConfig,
      source_type: "custom",
      custom_image_path: "/cache/game_artwork/cyberpunk_2077_hero_999.png",
    };

    const { rerender } = render(
      <BackgroundLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={sgdbConfig}
        onChange={onChange}
        onPreviewImage={vi.fn()}
      />
    );

    expect(screen.getByText("SteamGridDB hero")).toBeInTheDocument();
    expect(
      screen.queryByText(/\/cache\/game_artwork/)
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Reset to Steam default" })
    );

    await waitFor(() => {
      expect(RemoveTagGameArtworkAsset).toHaveBeenCalledWith(
        "Cyberpunk 2077",
        "heroes"
      );
      expect(onChange).toHaveBeenCalledWith({
        source_type: "steam",
        custom_image_path: undefined,
      });
    });

    rerender(
      <BackgroundLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={{
          ...baseConfig,
          source_type: "custom",
          custom_image_path: "C:/images/custom.png",
        }}
        onChange={onChange}
        onPreviewImage={vi.fn()}
      />
    );

    expect(await screen.findByRole("img", { name: "Uploaded image" })).toHaveAttribute(
      "src",
      "data:image/png;base64,uploaded"
    );
    expect(screen.getByText("Uploaded image")).toBeInTheDocument();
    expect(screen.queryByText("C:/images/custom.png")).not.toBeInTheDocument();
  });
});
