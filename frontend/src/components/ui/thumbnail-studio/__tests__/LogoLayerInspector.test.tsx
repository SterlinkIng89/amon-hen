import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom";
import type { SgdbAsset, TagThumbnailConfig } from "../../../../types";
import LogoLayerInspector from "../LogoLayerInspector";
import {
  FetchSteamGridDBPreview,
  ReadCustomThumbnailImage,
  RemoveTagGameArtworkAsset,
  SaveSteamGridDBAssetForTag,
  SelectCustomThumbnailImage,
  SetTagGameArtwork,
  UploadTagGameArtworkFile,
} from "../../../../../wailsjs/go/backend/App";
import { loadThumbnailImageElement } from "../../../../utils/customThumbnailLoader";

const mockLogoAsset: SgdbAsset = {
  id: 77,
  url: "https://cdn2.steamgriddb.com/logo/abc123.png",
  thumbUrl: "https://cdn2.steamgriddb.com/logo/abc123_thumb.png",
  width: 600,
  height: 240,
  mime: "image/png",
  style: "official",
  nsfw: false,
  humor: false,
  epilepsy: false,
  score: 0,
  author: "artist1",
};

const mockPreviewImg = { width: 600, height: 240 } as HTMLImageElement;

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
      <button type="button" onClick={() => onSelect(mockLogoAsset)}>
        Mock select logo
      </button>
    </div>
  ),
}));

vi.mock("../../../../../wailsjs/go/backend/App", () => ({
  FetchSteamGridDBPreview: vi
    .fn()
    .mockResolvedValue("data:image/png;base64,logopreview"),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue("C:/images/logo.png"),
  ReadCustomThumbnailImage: vi
    .fn()
    .mockResolvedValue("data:image/png;base64,uploadedlogo"),
  SaveSteamGridDBAssetForTag: vi.fn(),
  RemoveTagGameArtworkAsset: vi.fn(),
  SetTagGameArtwork: vi.fn(),
  UploadTagGameArtworkFile: vi.fn(),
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
  logo_source_type: "steam",
  episode_position: "bottom-left",
  episode_format: "pad2",
  font_color: "#ffffff",
  font_family: "Inter",
  logo: {
    enabled: true,
    x: 0.2,
    y: 0.2,
    scale: 1,
  },
};

describe("LogoLayerInspector", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(FetchSteamGridDBPreview).mockResolvedValue(
      "data:image/png;base64,logopreview"
    );
    vi.mocked(SelectCustomThumbnailImage).mockResolvedValue(
      "C:/images/logo.png"
    );
    vi.mocked(ReadCustomThumbnailImage).mockResolvedValue(
      "data:image/png;base64,uploadedlogo"
    );
    vi.mocked(loadThumbnailImageElement).mockResolvedValue(mockPreviewImg);
  });

  it("renders source chips with Steam logo selected by default", () => {
    render(
      <LogoLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={baseConfig}
        onChange={vi.fn()}
        onPreviewImage={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Steam logo" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByRole("button", { name: "SteamGridDB" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(screen.getByRole("button", { name: "Upload" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("applies SteamGridDB logo only to design config and never calls tag artwork APIs", async () => {
    const onChange = vi.fn();
    const onPreviewImage = vi.fn();

    render(
      <LogoLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={baseConfig}
        onChange={onChange}
        onPreviewImage={onPreviewImage}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));
    const gallery = screen.getByTestId("mock-sgdb-gallery");
    expect(gallery).toHaveAttribute("data-kind", "logos");
    expect(gallery).toHaveAttribute("data-app-id", "1091500");

    fireEvent.click(screen.getByRole("button", { name: "Mock select logo" }));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    expect(onChange).toHaveBeenCalledWith({
      logo_source_type: "custom",
      logo_image_path: mockLogoAsset.url,
    });
    expect(onPreviewImage).toHaveBeenCalledWith(mockPreviewImg);
    expect(onPreviewImage).toHaveBeenLastCalledWith(null);
    expect(SaveSteamGridDBAssetForTag).not.toHaveBeenCalled();
    expect(RemoveTagGameArtworkAsset).not.toHaveBeenCalled();
    expect(SetTagGameArtwork).not.toHaveBeenCalled();
    expect(UploadTagGameArtworkFile).not.toHaveBeenCalled();
  });

  it("shows an inline alert and leaves config unchanged when logo preview fails", async () => {
    const onChange = vi.fn();
    const onPreviewImage = vi.fn();
    vi.mocked(FetchSteamGridDBPreview).mockRejectedValueOnce(
      new Error("Error: Network error")
    );

    render(
      <LogoLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={baseConfig}
        onChange={onChange}
        onPreviewImage={onPreviewImage}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "SteamGridDB" }));
    fireEvent.click(screen.getByRole("button", { name: "Mock select logo" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Network error");
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(onPreviewImage).toHaveBeenLastCalledWith(null);
  });

  it("uploads a custom logo into design config and resets to Steam default", async () => {
    const onChange = vi.fn();

    const { rerender } = render(
      <LogoLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={baseConfig}
        onChange={onChange}
        onPreviewImage={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose Image File..." }));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({
        logo_source_type: "custom",
        logo_image_path: "C:/images/logo.png",
      });
    });

    rerender(
      <LogoLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={{
          ...baseConfig,
          logo_source_type: "custom",
          logo_image_path: "C:/images/logo.png",
        }}
        onChange={onChange}
        onPreviewImage={vi.fn()}
      />
    );

    expect(
      await screen.findByRole("img", { name: "Uploaded logo" })
    ).toHaveAttribute("src", "data:image/png;base64,uploadedlogo");

    fireEvent.click(
      screen.getByRole("button", { name: "Reset to Steam default" })
    );

    expect(onChange).toHaveBeenCalledWith({
      logo_source_type: "steam",
      logo_image_path: undefined,
    });
    expect(RemoveTagGameArtworkAsset).not.toHaveBeenCalled();
  });

  it("updates existing logo placement and scale fields via ThumbnailPlacementPad", () => {
    const onChange = vi.fn();
    render(
      <LogoLayerInspector
        tag="Cyberpunk 2077"
        steamAppId="1091500"
        config={baseConfig}
        onChange={onChange}
        onPreviewImage={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Logo Center" }));
    expect(onChange).toHaveBeenCalledWith({
      logo: {
        enabled: true,
        x: 0.5,
        y: 0.5,
        scale: 1,
      },
    });

    const slider = screen.getByRole("slider", { name: "Logo Size" });
    fireEvent.change(slider, { target: { value: "1.5" } });
    expect(onChange).toHaveBeenCalledWith({
      logo: {
        enabled: true,
        x: 0.2,
        y: 0.2,
        scale: 1.5,
      },
    });
  });
});
