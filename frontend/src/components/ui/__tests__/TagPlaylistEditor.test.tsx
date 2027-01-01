import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TagPlaylistEditor from "../TagPlaylistEditor";
import * as appBackend from "../../../../wailsjs/go/backend/App";
import { backend } from "../../../../wailsjs/go/models";
import type { ThumbnailVariant } from "../../../types";

const VARIANT_PRIMARY: ThumbnailVariant = {
  id: "var-1",
  name: "Default Design",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  config: {
    enabled: true,
    source_type: "steam",
    steam_asset_type: "header",
    episode_position: "bottom-left",
    episode_format: "pad2",
    font_color: "#ffffff",
    font_family: "Montserrat",
  },
};

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetOrCreatePlaylist: vi.fn().mockResolvedValue("pl-new"),
  SetTagPlaylist: vi.fn().mockResolvedValue(undefined),
  SetTagPlaylistConfig: vi.fn().mockResolvedValue(undefined),
  SetTagThumbnailConfig: vi.fn().mockResolvedValue(undefined),
  LoadConfig: vi.fn().mockResolvedValue({
    tag_playlists: {},
    tag_playlist_configs: {},
  }),
  BackfillGameTagsFromPlaylists: vi.fn().mockResolvedValue(0),
  GetSteamAppID: vi.fn().mockResolvedValue("1145360"),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn().mockResolvedValue(null),
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
  SaveCustomThumbnail: vi.fn().mockResolvedValue(""),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
  FetchSteamGridDBPreview: vi.fn().mockResolvedValue(""),
  RemoveTagGameArtworkAsset: vi.fn().mockResolvedValue(undefined),
  SaveSteamGridDBAssetForTag: vi.fn().mockResolvedValue(""),
  SetYouTubePlaylistThumbnail: vi.fn().mockResolvedValue("/cache/cover.jpg"),
  ListTagThumbnailVariants: vi.fn().mockResolvedValue([]),
  GetTagPlaylistConfig: vi.fn().mockResolvedValue({
    vod_playlist_id: "",
    clip_playlist_id: "",
    active_variant_id: "",
    thumbnail_variants: [],
  }),
  SaveTagThumbnailVariant: vi.fn().mockResolvedValue(undefined),
  DuplicateTagThumbnailVariant: vi.fn().mockResolvedValue(undefined),
  RenameTagThumbnailVariant: vi.fn().mockResolvedValue(undefined),
  DeleteTagThumbnailVariant: vi.fn().mockResolvedValue(undefined),
  SetActiveTagThumbnailVariant: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../ThumbnailCanvasEditor", () => ({
  default: () => <div data-testid="mock-canvas-editor" />,
}));

vi.mock("../../../utils/playlistCover", () => ({
  generateAndUploadPlaylistCover: vi.fn().mockResolvedValue("/cache/cover.jpg"),
}));

describe("TagPlaylistEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(appBackend.LoadConfig).mockResolvedValue(
      backend.Config.createFrom({
        tag_playlists: {},
        tag_playlist_configs: {},
      }),
    );
    vi.mocked(appBackend.GetChannelPlaylists).mockResolvedValue([]);
    vi.mocked(appBackend.ListTagThumbnailVariants).mockResolvedValue([
      backend.ThumbnailVariant.createFrom(VARIANT_PRIMARY),
    ]);
    vi.mocked(appBackend.GetTagPlaylistConfig).mockResolvedValue(
      backend.TagPlaylistConfig.createFrom({
        vod_playlist_id: "",
        clip_playlist_id: "",
        active_variant_id: "var-1",
        thumbnail_variants: [VARIANT_PRIMARY],
      }),
    );
  });

  it("renders ThumbnailStudio with host='library' and removes manual Save Thumbnail Template button", async () => {
    render(<TagPlaylistEditor tag="Hades" onSaved={vi.fn()} />);

    const studio = await screen.findByTestId("thumbnail-studio");
    expect(studio).toHaveAttribute("data-host", "library");
    expect(
      screen.queryByRole("button", { name: /save thumbnail template/i }),
    ).not.toBeInTheDocument();
  });

  it("shows no cover publish actions when neither VOD nor Clips playlist is linked", async () => {
    render(<TagPlaylistEditor tag="Hades" onSaved={vi.fn()} />);

    await screen.findByTestId("thumbnail-studio");
    expect(
      screen.queryByRole("button", { name: /upload playlist cover/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/link a vod or clips playlist above to upload a cover/i),
    ).toBeInTheDocument();
  });

  it("shows VOD and Clips publish actions when both playlist IDs exist", async () => {
    vi.mocked(appBackend.LoadConfig).mockResolvedValue(
      backend.Config.createFrom({
        tag_playlists: { Hades: "pl-vod-1" },
        tag_playlist_configs: {
          Hades: {
            vod_playlist_id: "pl-vod-1",
            clip_playlist_id: "pl-clip-1",
          },
        },
      }),
    );

    render(<TagPlaylistEditor tag="Hades" onSaved={vi.fn()} />);

    const vodBtn = await screen.findByRole("button", {
      name: "Upload playlist cover (VOD)",
    });
    const clipBtn = screen.getByRole("button", {
      name: "Upload playlist cover (Clips)",
    });

    expect(vodBtn).toBeInTheDocument();
    expect(clipBtn).toBeInTheDocument();
  });

  it("calls SetTagPlaylistConfig-independent cover upload when publish action is clicked", async () => {
    const { generateAndUploadPlaylistCover } = await import(
      "../../../utils/playlistCover"
    );
    vi.mocked(appBackend.LoadConfig).mockResolvedValue(
      backend.Config.createFrom({
        tag_playlists: { Hades: "pl-vod-1" },
        tag_playlist_configs: {
          Hades: {
            vod_playlist_id: "pl-vod-1",
            clip_playlist_id: "",
          },
        },
      }),
    );

    render(<TagPlaylistEditor tag="Hades" onSaved={vi.fn()} />);

    const vodBtn = await screen.findByRole("button", {
      name: "Upload playlist cover (VOD)",
    });

    await act(async () => {
      fireEvent.click(vodBtn);
    });

    await waitFor(() => {
      expect(generateAndUploadPlaylistCover).toHaveBeenCalledWith(
        expect.objectContaining({
          playlistId: "pl-vod-1",
        }),
      );
      expect(
        screen.getByText(/cover artwork uploaded to vod playlist/i),
      ).toBeInTheDocument();
    });
  });

  it("keeps SteamMatchBadge and TagGameArtworkDisclosure visible", async () => {
    render(<TagPlaylistEditor tag="Hades" onSaved={vi.fn()} />);

    await screen.findByTestId("thumbnail-studio");
    expect(
      screen.getByRole("button", {
        name: /custom game artwork \(poster & banner overrides\)/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/steam matched/i)).toBeInTheDocument();
  });
});
