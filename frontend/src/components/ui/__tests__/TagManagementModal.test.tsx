import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import TagManagementModal from "../TagManagementModal";
import * as appBackend from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetAllGameTags: vi.fn(),
  LoadConfig: vi.fn(),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetOrCreatePlaylist: vi.fn().mockResolvedValue("pl-new"),
  SetTagPlaylist: vi.fn().mockResolvedValue(undefined),
  SetTagPlaylistConfig: vi.fn().mockResolvedValue(undefined),
  SetTagThumbnailConfig: vi.fn().mockResolvedValue(undefined),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn().mockResolvedValue({}),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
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
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
  SaveCustomThumbnail: vi.fn().mockResolvedValue(""),
  BackfillGameTagsFromPlaylists: vi.fn().mockResolvedValue(0),
}));

describe("TagManagementModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(appBackend.GetAllGameTags).mockResolvedValue(["Valorant", "Elden Ring"]);
    vi.mocked(appBackend.LoadConfig).mockResolvedValue({
      tag_playlists: { Valorant: "pl-vod-val" },
      tag_playlist_configs: {
        Valorant: {
          vod_playlist_id: "pl-vod-val",
          clip_playlist_id: "pl-clip-val",
          thumbnail_config: {
            enabled: true,
            source_type: "steam",
            episode_position: "bottom-right",
            episode_format: "pad2",
          },
        },
      },
    } as any);
  });

  it("renders tag list with indicators and selects first tag by default", async () => {
    const onClose = vi.fn();
    render(<TagManagementModal onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByText("Valorant")).toBeInTheDocument();
      expect(screen.getByText("Elden Ring")).toBeInTheDocument();
    });

    // Badges for Valorant
    expect(screen.getByText("VOD")).toBeInTheDocument();
    expect(screen.getByText("Clip")).toBeInTheDocument();
    expect(screen.getByText("Thumb")).toBeInTheDocument();

    // Editor is populated for default tag
    await waitFor(() => {
      expect(screen.getByTestId("editor-tag-name")).toHaveTextContent('"Valorant"');
    });
  });

  it("filters tags with search bar", async () => {
    render(<TagManagementModal onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("Valorant")).toBeInTheDocument();
    });

    const searchInput = screen.getByLabelText("Search tags");
    fireEvent.change(searchInput, { target: { value: "Elden" } });

    expect(screen.getByText("Elden Ring")).toBeInTheDocument();
    expect(screen.queryByText("Valorant")).not.toBeInTheDocument();
  });

  it("allows selecting a different tag", async () => {
    render(<TagManagementModal onClose={vi.fn()} />);

    const eldenItem = await screen.findByTestId("tag-item-Elden Ring");
    expect(eldenItem).toBeInTheDocument();

    fireEvent.click(eldenItem);

    await waitFor(() => {
      expect(screen.getByTestId("editor-tag-name")).toHaveTextContent('"Elden Ring"');
    });
  });

  it("closes modal on Escape key press", async () => {
    const onClose = vi.fn();
    render(<TagManagementModal onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("closes modal on close button click", async () => {
    const onClose = vi.fn();
    render(<TagManagementModal onClose={onClose} />);

    const closeBtn = screen.getByLabelText("Close modal");
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalled();
  });

  it("uses widened desktop modal dimensions and w-64 tag sidebar", async () => {
    const { container } = render(<TagManagementModal onClose={vi.fn()} />);

    const dialog = container.querySelector(".max-w-\\[1600px\\]");
    expect(dialog).toBeInTheDocument();
    expect(dialog?.className).toContain("w-[92vw]");
    expect(dialog?.className).toContain("xl:w-[84vw]");
    expect(dialog?.className).toContain("2xl:w-[76vw]");
    expect(dialog?.className).toContain("ultra:w-[min(92vw,2400px)]");
    expect(dialog?.className).toContain("ultra:max-w-[2400px]");
    expect(dialog?.className).toContain("h-[86vh]");

    const backdrop = dialog?.parentElement;
    expect(backdrop?.className).toContain("desktop-frame");

    const sidebar = container.querySelector(".w-64");
    expect(sidebar).toBeInTheDocument();
    expect(container.querySelector(".w-80")).not.toBeInTheDocument();
  });

  it("shows empty state when no tags exist", async () => {
    vi.mocked(appBackend.GetAllGameTags).mockResolvedValue([]);
    render(<TagManagementModal onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("No tags found.")).toBeInTheDocument();
      expect(screen.getByText("No tag selected")).toBeInTheDocument();
    });
  });

  it("shows no matches message and allows adding the searched tag", async () => {
    render(<TagManagementModal onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("Valorant")).toBeInTheDocument();
    });

    const searchInput = screen.getByLabelText("Search tags");
    fireEvent.change(searchInput, { target: { value: "Hollow Knight" } });

    expect(screen.getByText('No tags matching "Hollow Knight".')).toBeInTheDocument();
    expect(screen.getByText("0 matches")).toBeInTheDocument();

    const addBtn = screen.getByRole("button", { name: /add "hollow knight"/i });
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(screen.getByTestId("editor-tag-name")).toHaveTextContent('"Hollow Knight"');
    });
  });

  it("closes modal on backdrop click and marks active tag with aria-current", async () => {
    const onClose = vi.fn();
    render(<TagManagementModal onClose={onClose} />);

    const valItem = await screen.findByTestId("tag-item-Valorant");
    expect(valItem).toHaveAttribute("aria-current", "true");

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    fireEvent.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
