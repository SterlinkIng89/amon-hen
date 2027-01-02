import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TagGameArtworkSection } from "../TagGameArtworkSection";
import * as AppBindings from "../../../../wailsjs/go/backend/App";
import { backend } from "../../../../wailsjs/go/models";
import type { SgdbAsset } from "../../../types";

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn(() => () => {}),
}));

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  SetTagGameArtwork: vi.fn(),
  UploadTagGameArtworkFile: vi.fn(),
  GetSteamAppID: vi.fn(),
  ListSteamGridDBAssets: vi.fn(),
  SaveSteamGridDBAssetForTag: vi.fn(),
  RemoveTagGameArtworkAsset: vi.fn(),
}));

const MOCK_GRID_ASSET: SgdbAsset = {
  id: 42,
  url: "https://cdn2.steamgriddb.com/grid/42.png",
  thumbUrl: "https://cdn2.steamgriddb.com/thumb/42.jpg",
  width: 600,
  height: 900,
  style: "alternate",
  mime: "image/png",
  author: "artist42",
  score: 10,
  nsfw: false,
  humor: false,
  epilepsy: false,
};

describe("TagGameArtworkSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(AppBindings.SetTagGameArtwork).mockResolvedValue(undefined);
    vi.mocked(AppBindings.GetSteamAppID).mockResolvedValue("1145360");
    vi.mocked(AppBindings.ListSteamGridDBAssets).mockResolvedValue(
      backend.SGDBAssetPage.createFrom({
        assets: [MOCK_GRID_ASSET],
        page: 0,
        hasMore: false,
      }),
    );
    vi.mocked(AppBindings.SaveSteamGridDBAssetForTag).mockResolvedValue(
      "/cache/game_artwork/lol_grid.png",
    );
    vi.mocked(AppBindings.RemoveTagGameArtworkAsset).mockResolvedValue(
      undefined,
    );
  });

  it("renders both poster and hero slots with empty state", () => {
    render(
      <TagGameArtworkSection
        tag="League of Legends"
        onArtworkChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Card Poster (2:3)")).toBeInTheDocument();
    expect(screen.getByText("Banner / Hero (16:9)")).toBeInTheDocument();
    expect(screen.getAllByText("No custom artwork")).toHaveLength(2);
  });

  it("uploads a local image file for the poster slot", async () => {
    const onArtworkChange = vi.fn();
    vi.mocked(AppBindings.UploadTagGameArtworkFile).mockResolvedValue(
      "/cache/game_artwork/lol_poster.png",
    );

    render(
      <TagGameArtworkSection
        tag="League of Legends"
        artwork={{ hero_url: "https://example.com/hero.jpg" }}
        onArtworkChange={onArtworkChange}
      />,
    );

    const uploadButtons = screen.getAllByRole("button", { name: "Upload Image" });
    fireEvent.click(uploadButtons[0]);

    await waitFor(() => {
      expect(AppBindings.UploadTagGameArtworkFile).toHaveBeenCalledWith(
        "League of Legends",
        "poster",
      );
    });

    expect(onArtworkChange).toHaveBeenCalledWith({
      poster_url: "/cache/game_artwork/lol_poster.png",
      hero_url: "https://example.com/hero.jpg",
    });
  });

  it("applies a custom URL for the hero slot", async () => {
    const onArtworkChange = vi.fn();

    render(
      <TagGameArtworkSection
        tag="League of Legends"
        artwork={{ poster_url: "https://example.com/poster.jpg" }}
        onArtworkChange={onArtworkChange}
      />,
    );

    const heroInput = screen.getByLabelText("Banner / Hero (16:9) URL");
    fireEvent.change(heroInput, {
      target: { value: "https://example.com/new-hero.jpg" },
    });

    const applyButtons = screen.getAllByRole("button", { name: "Apply" });
    fireEvent.click(applyButtons[1]);

    await waitFor(() => {
      expect(AppBindings.SetTagGameArtwork).toHaveBeenCalledWith(
        "League of Legends",
        "https://example.com/poster.jpg",
        "https://example.com/new-hero.jpg",
      );
    });

    expect(onArtworkChange).toHaveBeenCalledWith({
      poster_url: "https://example.com/poster.jpg",
      hero_url: "https://example.com/new-hero.jpg",
    });
  });

  it("clears custom artwork for a slot", async () => {
    const onArtworkChange = vi.fn();

    render(
      <TagGameArtworkSection
        tag="League of Legends"
        artwork={{
          poster_url: "https://example.com/poster.jpg",
          hero_url: "https://example.com/hero.jpg",
        }}
        onArtworkChange={onArtworkChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear Card Poster (2:3)" }));

    await waitFor(() => {
      expect(AppBindings.SetTagGameArtwork).toHaveBeenCalledWith(
        "League of Legends",
        "",
        "https://example.com/hero.jpg",
      );
    });

    expect(onArtworkChange).toHaveBeenCalledWith({
      poster_url: undefined,
      hero_url: "https://example.com/hero.jpg",
    });
  });

  it("displays an inline error if backend rejects an invalid URL", async () => {
    vi.mocked(AppBindings.SetTagGameArtwork).mockRejectedValue(
      new Error("poster URL: invalid artwork URL scheme"),
    );

    render(
      <TagGameArtworkSection
        tag="League of Legends"
        onArtworkChange={vi.fn()}
      />,
    );

    const posterInput = screen.getByLabelText("Card Poster (2:3) URL");
    fireEvent.change(posterInput, {
      target: { value: "ftp://invalid.example/poster.jpg" },
    });

    const applyButtons = screen.getAllByRole("button", { name: "Apply" });
    fireEvent.click(applyButtons[0]);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "poster URL: invalid artwork URL scheme",
      );
    });
  });

  it("renders existing custom artwork and shows guidance when preview fails", () => {
    render(
      <TagGameArtworkSection
        tag="League of Legends"
        artwork={{ poster_url: "https://example.com/broken-poster.jpg" }}
        onArtworkChange={vi.fn()}
      />,
    );

    const img = screen.getByAltText("League of Legends Card Poster (2:3)");
    expect(img).toHaveAttribute("src", "https://example.com/broken-poster.jpg");

    fireEvent.error(img);
    expect(screen.getByText("Preview unavailable")).toBeInTheDocument();
    expect(
      screen.getByText("Check the image URL or upload a local file."),
    ).toBeInTheDocument();
  });

  it("renders the Grids area and saves a selected SteamGridDB grid on confirm", async () => {
    const onArtworkChange = vi.fn();

    render(
      <TagGameArtworkSection
        tag="Hades"
        artwork={{
          poster_url: "https://example.com/poster.jpg",
          hero_url: "https://example.com/hero.jpg",
        }}
        onArtworkChange={onArtworkChange}
      />,
    );

    expect(screen.getByText("Grids (SteamGridDB)")).toBeInTheDocument();
    expect(screen.getByText("No saved grid")).toBeInTheDocument();

    const tile = await screen.findByRole("button", {
      name: /Select grid by artist42/i,
    });
    fireEvent.click(tile);

    const saveButton = screen.getByRole("button", { name: "Save Grid" });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(AppBindings.SaveSteamGridDBAssetForTag).toHaveBeenCalledWith(
        "Hades",
        "grids",
        MOCK_GRID_ASSET.url,
      );
    });

    expect(onArtworkChange).toHaveBeenCalledWith({
      poster_url: "https://example.com/poster.jpg",
      hero_url: "https://example.com/hero.jpg",
      grid_url: "/cache/game_artwork/lol_grid.png",
    });
  });

  it("displays the saved grid and removes it via RemoveTagGameArtworkAsset", async () => {
    const onArtworkChange = vi.fn();

    render(
      <TagGameArtworkSection
        tag="Hades"
        artwork={{
          hero_url: "https://example.com/hero.jpg",
          grid_url: "/cache/game_artwork/hades_grid.png",
        }}
        onArtworkChange={onArtworkChange}
      />,
    );

    const img = screen.getByAltText("Hades saved grid");
    expect(img).toHaveAttribute("src", "/cache/game_artwork/hades_grid.png");

    fireEvent.click(screen.getByRole("button", { name: "Remove saved grid" }));

    await waitFor(() => {
      expect(AppBindings.RemoveTagGameArtworkAsset).toHaveBeenCalledWith(
        "Hades",
        "grids",
      );
    });

    expect(onArtworkChange).toHaveBeenCalledWith({
      hero_url: "https://example.com/hero.jpg",
      grid_url: undefined,
    });
  });

  it("displays an inline error if saving a grid fails", async () => {
    vi.mocked(AppBindings.SaveSteamGridDBAssetForTag).mockRejectedValue(
      new Error("download failed"),
    );

    render(
      <TagGameArtworkSection
        tag="Hades"
        onArtworkChange={vi.fn()}
      />,
    );

    const tile = await screen.findByRole("button", {
      name: /Select grid by artist42/i,
    });
    fireEvent.click(tile);
    fireEvent.click(screen.getByRole("button", { name: "Save Grid" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("download failed");
    });
  });

  it("preserves grid_url when updating poster or hero slots", async () => {
    const onArtworkChange = vi.fn();

    render(
      <TagGameArtworkSection
        tag="Hades"
        artwork={{
          grid_url: "/cache/game_artwork/hades_grid.png",
        }}
        onArtworkChange={onArtworkChange}
      />,
    );

    const heroInput = screen.getByLabelText("Banner / Hero (16:9) URL");
    fireEvent.change(heroInput, {
      target: { value: "https://example.com/new-hero.jpg" },
    });

    const applyButtons = screen.getAllByRole("button", { name: "Apply" });
    fireEvent.click(applyButtons[1]);

    await waitFor(() => {
      expect(onArtworkChange).toHaveBeenCalledWith({
        poster_url: undefined,
        hero_url: "https://example.com/new-hero.jpg",
        grid_url: "/cache/game_artwork/hades_grid.png",
      });
    });
  });
});
