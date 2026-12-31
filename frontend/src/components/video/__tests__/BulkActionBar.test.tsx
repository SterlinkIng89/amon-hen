import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import BulkActionBar from "../BulkActionBar";
import * as appBackend from "../../../../wailsjs/go/backend/App";
import { backend } from "../../../../wailsjs/go/models";
import { VideoFile, GameProfile } from "../../../types";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  SetVideoGames: vi.fn().mockResolvedValue(undefined),
  DeleteFiles: vi.fn().mockResolvedValue(undefined),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  SetVideosPlaylist: vi.fn().mockResolvedValue(undefined),
  GetOrCreatePlaylist: vi.fn().mockResolvedValue("pl-123"),
  LoadConfig: vi.fn().mockResolvedValue({
    game_profiles: {},
    tag_playlists: {},
  }),
  SetVideosContentType: vi.fn().mockResolvedValue(undefined),
  GetDefaultExportFolder: vi.fn().mockResolvedValue("/default/export"),
  SetDefaultExportFolder: vi.fn().mockResolvedValue(undefined),
  SelectExportFolder: vi.fn().mockResolvedValue("/custom/export"),
  ExportVideos: vi.fn().mockResolvedValue({ successCount: 2, failedCount: 0, exportedPaths: [], errors: [] }),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn().mockResolvedValue(null),
  GetTagPlaylistConfig: vi.fn().mockResolvedValue(null),
  UpdateYouTubeThumbnail: vi.fn().mockResolvedValue(""),
  GetVideosFromFolders: vi.fn().mockResolvedValue([]),
}));

const mockVideos: VideoFile[] = [
  {
    name: "video1.mp4",
    path: "/path/video1.mp4",
    size: 1024,
    modTime: 123456,
    folder: "/path",
    game: "Valorant",
    contentType: "vod",
  },
  {
    name: "video2.mp4",
    path: "/path/video2.mp4",
    size: 2048,
    modTime: 123457,
    folder: "/path",
    game: "Valorant",
    contentType: "vod",
  },
];

describe("BulkActionBar ContentType routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders content type select with current common type", async () => {
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const select = screen.getByLabelText("Content type override") as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(select.value).toBe("vod");
  });

  it("stages Force Clip for multi-file selection and commits SetVideosContentType only after confirmation", async () => {
    const onRescanOnly = vi.fn();
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const select = screen.getByLabelText("Content type override");
    fireEvent.change(select, { target: { value: "clip" } });

    expect(appBackend.SetVideosContentType).not.toHaveBeenCalled();
    expect(onRescanOnly).not.toHaveBeenCalled();

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    expect(within(review).getByText("2 affected")).toBeInTheDocument();
    fireEvent.click(within(review).getByRole("button", { name: "Apply changes" }));

    await waitFor(() => {
      expect(appBackend.SetVideosContentType).toHaveBeenCalledWith(
        ["/path/video1.mp4", "/path/video2.mp4"],
        "clip",
      );
      expect(onRescanOnly).toHaveBeenCalled();
    });
  });

  it("stages Auto for multi-file selection and commits SetVideosContentType with empty string after confirmation", async () => {
    const onRescanOnly = vi.fn();
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const select = screen.getByLabelText("Content type override");
    fireEvent.change(select, { target: { value: "auto" } });

    expect(appBackend.SetVideosContentType).not.toHaveBeenCalled();
    expect(onRescanOnly).not.toHaveBeenCalled();

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    fireEvent.click(within(review).getByRole("button", { name: "Apply changes" }));

    await waitFor(() => {
      expect(appBackend.SetVideosContentType).toHaveBeenCalledWith(
        ["/path/video1.mp4", "/path/video2.mp4"],
        "",
      );
      expect(onRescanOnly).toHaveBeenCalled();
    });
  });

  it("opens ExportModal when clicking the Export button", async () => {
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const exportBtn = screen.getByRole("button", { name: "Export 2" });
    expect(exportBtn).toBeInTheDocument();

    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(screen.getByText("Export Videos")).toBeInTheDocument();
    });
  });

  it("renders Thumbnails button and opens BulkThumbnailModal when videos share a tag and have youtubeIds", async () => {
    const ytVideos: VideoFile[] = [
      {
        ...mockVideos[0],
        youtubeId: "yt-1",
        game: "Control",
        episode: 1,
      },
      {
        ...mockVideos[1],
        youtubeId: "yt-2",
        game: "Control",
        episode: 2,
      },
    ];

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={ytVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const thumbBtn = screen.getByRole("button", { name: /Thumbnails \(2\)/i });
    expect(thumbBtn).toBeInTheDocument();

    fireEvent.click(thumbBtn);

    await waitFor(() => {
      expect(screen.getByText("Update YouTube Thumbnails")).toBeInTheDocument();
      expect(screen.getByText(/Control/i)).toBeInTheDocument();
    });
  });

  it("calls generateAndSaveTagThumbnail for each selected path after confirming multi-file tag review", async () => {
    const tagThumb = await import("../../../utils/generateTagThumbnail");
    const spy = vi
      .spyOn(tagThumb, "generateAndSaveTagThumbnail")
      .mockResolvedValue("/cache/yt_thumbs/mock.jpg");

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const tagInput = screen.getByPlaceholderText("Game Tag");
    fireEvent.change(tagInput, { target: { value: "Valorant" } });

    const applyBtn = screen.getByRole("button", { name: "Apply" });
    fireEvent.click(applyBtn);

    expect(appBackend.SetVideoGames).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    fireEvent.click(within(review).getByRole("button", { name: "Apply changes" }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          videoPath: "/path/video1.mp4",
          tag: "Valorant",
        }),
      );
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          videoPath: "/path/video2.mp4",
          tag: "Valorant",
        }),
      );
    });
  });

  it("calls generateAndSaveTagThumbnail with updated episode numbers returned from rescan", async () => {
    const tagThumb = await import("../../../utils/generateTagThumbnail");
    const spy = vi
      .spyOn(tagThumb, "generateAndSaveTagThumbnail")
      .mockResolvedValue("/cache/yt_thumbs/mock.jpg");

    const onRescanOnly = vi.fn().mockResolvedValue([
      { ...mockVideos[0], path: "/path/video1.mp4", episode: 14, youtubeTitle: "CONTROL - 14" },
    ]);

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4"]}
        selectedVideos={mockVideos.slice(0, 1)}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const tagInput = screen.getByPlaceholderText("Game Tag");
    fireEvent.change(tagInput, { target: { value: "Valorant" } });

    const applyBtn = screen.getByRole("button", { name: "Apply" });
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          videoPath: "/path/video1.mp4",
          tag: "Valorant",
          episodeNumber: 14,
        }),
      );
    });
  });

  it("immediately uses passed gameProfiles and titleSeparator in ExportModal before LoadConfig resolves", async () => {
    vi.mocked(appBackend.LoadConfig).mockImplementation(
      () => new Promise(() => {}),
    );

    const gameProfiles: Record<string, GameProfile> = {
      "League of Legends": {
        type: "multiplayer",
        titleTemplate: "{champion} - {event} - {gamemode} - {date}",
      },
    };

    const lolClip: VideoFile = {
      name: "lol_clip.mp4",
      path: "/path/lol_clip.mp4",
      size: 4096,
      modTime: new Date(2026, 10, 22, 12, 0, 0).getTime(),
      folder: "/path",
      game: "League of Legends",
      contentType: "clip",
      event: "Flop",
      gameMode: "Summoner's Rift",
      customVars: { champion: "Neeko" },
    };

    render(
      <BulkActionBar
        selectedPaths={["/path/lol_clip.mp4"]}
        selectedVideos={[lolClip]}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
        gameProfiles={gameProfiles}
        titleSeparator=" — "
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Export 1" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    expect(
      screen.getByText("AH\u2013XXXXXXXX \u2013 League of Legends.mp4"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "YouTube title: Neeko - Flop - Summoner's Rift - 22/11/26",
      ),
    ).toBeInTheDocument();
  });

  it("preserves typed Game Tag input when re-rendered with a new selectedVideos array reference for the same paths", async () => {
    const untaggedVideos: VideoFile[] = [
      { ...mockVideos[0], game: "" },
      { ...mockVideos[1], game: "" },
    ];

    const { rerender } = render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={untaggedVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const tagInput = screen.getByPlaceholderText("Game Tag") as HTMLInputElement;
    fireEvent.change(tagInput, { target: { value: "Elden Ring" } });
    expect(tagInput.value).toBe("Elden Ring");

    rerender(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={untaggedVideos.map((v) => ({ ...v }))}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    expect((screen.getByPlaceholderText("Game Tag") as HTMLInputElement).value).toBe(
      "Elden Ring",
    );
  });

  it("preserves edited Game Tag input for profile-tagged videos when selectedVideos reference changes", async () => {
    const gameProfiles: Record<string, GameProfile> = {
      Valorant: {
        type: "multiplayer",
        titleTemplate: "{game} - {date}",
      },
    };

    const { rerender } = render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
        gameProfiles={gameProfiles}
      />,
    );

    const tagInput = screen.getByPlaceholderText("Game Tag") as HTMLInputElement;
    expect(tagInput.value).toBe("Valorant");

    fireEvent.change(tagInput, { target: { value: "Valorant Custom" } });
    expect(tagInput.value).toBe("Valorant Custom");

    rerender(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos.map((v) => ({ ...v }))}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
        gameProfiles={gameProfiles}
      />,
    );

    expect((screen.getByPlaceholderText("Game Tag") as HTMLInputElement).value).toBe(
      "Valorant Custom",
    );
  });

  it("preserves contentTypeOverride when re-rendered with a new selectedVideos array reference for the same paths", async () => {
    vi.mocked(appBackend.SetVideosContentType).mockImplementation(
      () => new Promise(() => {}),
    );

    const { rerender } = render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const select = screen.getByLabelText("Content type override") as HTMLSelectElement;
    expect(select.value).toBe("vod");

    fireEvent.change(select, { target: { value: "clip" } });
    expect(select.value).toBe("clip");

    rerender(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos.map((v) => ({ ...v }))}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    expect(
      (screen.getByLabelText("Content type override") as HTMLSelectElement).value,
    ).toBe("clip");
  });

  it("resets and auto-detects game tag, profile, and contentType when selectedPaths change", async () => {
    const gameProfiles: Record<string, GameProfile> = {
      Valorant: {
        type: "multiplayer",
        titleTemplate: "{game} - {date}",
      },
      Control: {
        type: "singleplayer",
        titleTemplate: "{game} - {episode}",
      },
    };

    const controlClip: VideoFile = {
      name: "control1.mp4",
      path: "/path/control1.mp4",
      size: 2048,
      modTime: 123458,
      folder: "/path",
      game: "Control",
      contentType: "clip",
    };

    const { rerender } = render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
        gameProfiles={gameProfiles}
      />,
    );

    expect((screen.getByPlaceholderText("Game Tag") as HTMLInputElement).value).toBe(
      "Valorant",
    );
    expect(
      (screen.getByLabelText("Content type override") as HTMLSelectElement).value,
    ).toBe("vod");

    rerender(
      <BulkActionBar
        selectedPaths={["/path/control1.mp4"]}
        selectedVideos={[controlClip]}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
        gameProfiles={gameProfiles}
      />,
    );

    expect((screen.getByPlaceholderText("Game Tag") as HTMLInputElement).value).toBe(
      "Control",
    );
    expect(
      (screen.getByLabelText("Content type override") as HTMLSelectElement).value,
    ).toBe("clip");
  });
});

describe("BulkActionBar Remove Tag", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Remove Tag button when at least one selected video has a game tag", () => {
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Remove Tag" })).toBeInTheDocument();
  });

  it("does not render Remove Tag button when all selected videos are untagged", () => {
    const untagged = mockVideos.map((v) => ({ ...v, game: "" }));
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={untagged}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Remove Tag" })).not.toBeInTheDocument();
  });

  it("calls SetVideoGames with empty tag, clears inputs, and triggers rescan on Remove Tag click", async () => {
    const onRescanOnly = vi.fn().mockResolvedValue(undefined);
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove Tag" }));

    await waitFor(() => {
      expect(appBackend.SetVideoGames).toHaveBeenCalledWith(
        ["/path/video1.mp4", "/path/video2.mp4"],
        "",
        "",
        "",
        {},
      );
      expect(onRescanOnly).toHaveBeenCalled();
    });

    expect((screen.getByPlaceholderText("Game Tag") as HTMLInputElement).value).toBe("");
  });
});

describe("BulkActionBar local delete confirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows local disk scope and YouTube retention message, and cancels without deleting", () => {
    const onFilesDeleted = vi.fn();
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={onFilesDeleted}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(
      screen.getByText(/Delete 2 local files\? YouTube copies stay online\./i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.queryByRole("button", { name: "Confirm Delete" }),
    ).not.toBeInTheDocument();
    expect(appBackend.DeleteFiles).not.toHaveBeenCalled();
    expect(onFilesDeleted).not.toHaveBeenCalled();
  });

  it("invalidates confirmation when selectedPaths change", () => {
    const onFilesDeleted = vi.fn();
    const { rerender } = render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={onFilesDeleted}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(
      screen.getByRole("button", { name: "Confirm Delete" }),
    ).toBeInTheDocument();

    rerender(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4"]}
        selectedVideos={mockVideos.slice(0, 1)}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={onFilesDeleted}
        onAddToQueue={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Confirm Delete" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(appBackend.DeleteFiles).not.toHaveBeenCalled();
    expect(onFilesDeleted).not.toHaveBeenCalled();
  });

  it("calls DeleteFiles once with reviewed paths when confirmed", async () => {
    const onFilesDeleted = vi.fn();
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={onFilesDeleted}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Delete" }));

    await waitFor(() => {
      expect(appBackend.DeleteFiles).toHaveBeenCalledTimes(1);
      expect(appBackend.DeleteFiles).toHaveBeenCalledWith([
        "/path/video1.mp4",
        "/path/video2.mp4",
      ]);
      expect(onFilesDeleted).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps queue, export, and playlist controls working with long tags", async () => {
    const onAddToQueue = vi.fn();
    const longTag = "A Very Long Game Tag Title For Overflow Testing";
    const longTagVideos: VideoFile[] = mockVideos.map((v) => ({
      ...v,
      game: longTag,
    }));

    const mockPlaylists: backend.YTPlaylist[] = [
      {
        id: "pl-1",
        title: "Long Tag Playlist Collection",
        description: "",
        thumbnailUrl: "",
        videoCount: 4,
        duplicateCount: 0,
        publishedAt: "",
        privacy: "public",
      },
    ];
    vi.mocked(appBackend.GetChannelPlaylists).mockResolvedValueOnce(mockPlaylists);

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={longTagVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={onAddToQueue}
      />,
    );

    expect(screen.getByRole("button", { name: "Export 2" })).toBeInTheDocument();

    const playlistInput = screen.getByLabelText("Playlist search");
    fireEvent.focus(playlistInput);

    await waitFor(() => {
      expect(appBackend.GetChannelPlaylists).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Queue 2" }));
    expect(onAddToQueue).toHaveBeenCalledTimes(1);
    expect(onAddToQueue.mock.calls[0][0]).toHaveLength(2);
  });
});

describe("BulkActionBar review before saving multi-file metadata", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(appBackend.LoadConfig).mockResolvedValue({
      game_profiles: {},
      tag_playlists: { Control: "pl-control" },
    } as unknown as backend.Config);
    vi.mocked(appBackend.SetVideoGames).mockResolvedValue(undefined);
    vi.mocked(appBackend.SetVideosPlaylist).mockResolvedValue(undefined);
    vi.mocked(appBackend.SetVideosContentType).mockResolvedValue(undefined);
    vi.mocked(appBackend.GetOrCreatePlaylist).mockResolvedValue("pl-new-1");
  });

  it("reviews mixed tag selection, cancels with zero side effects, and commits exact snapshot on double-click Apply changes", async () => {
    const tagThumb = await import("../../../utils/generateTagThumbnail");
    const thumbSpy = vi
      .spyOn(tagThumb, "generateAndSaveTagThumbnail")
      .mockResolvedValue("/cache/yt_thumbs/mock.jpg");
    const onRescanOnly = vi.fn().mockResolvedValue([]);

    const mixedVideos: VideoFile[] = [
      { ...mockVideos[0], game: "Valorant" },
      { ...mockVideos[1], game: "Control" },
    ];

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mixedVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const tagInput = screen.getByPlaceholderText("Game Tag");
    fireEvent.change(tagInput, { target: { value: "Control" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    expect(within(review).getByText("1 affected")).toBeInTheDocument();
    expect(within(review).getByText("Will update")).toBeInTheDocument();
    expect(within(review).getByText("Unchanged")).toBeInTheDocument();
    expect(within(review).getByText(/Final episode numbers and titles are determined after rescan/i)).toBeInTheDocument();
    expect(appBackend.SetVideoGames).not.toHaveBeenCalled();
    expect(onRescanOnly).not.toHaveBeenCalled();
    expect(thumbSpy).not.toHaveBeenCalled();

    // Cancel clears review with no side effects
    fireEvent.click(within(review).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "Review bulk metadata changes" })).not.toBeInTheDocument();
    expect(appBackend.SetVideoGames).not.toHaveBeenCalled();

    // Stage again, change input text after staging, then double-click Apply changes
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    fireEvent.change(tagInput, { target: { value: "DifferentTag" } });

    const confirmBtn = within(
      screen.getByRole("region", { name: "Review bulk metadata changes" }),
    ).getByRole("button", { name: "Apply changes" });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(appBackend.SetVideoGames).toHaveBeenCalledTimes(1);
      expect(appBackend.SetVideoGames).toHaveBeenCalledWith(
        ["/path/video1.mp4", "/path/video2.mp4"],
        "Control",
        "",
        "",
        {},
      );
    });
  });

  it("defers tag-link modal until after review confirmation for a new multi-file tag", async () => {
    vi.mocked(appBackend.LoadConfig).mockResolvedValue({
      game_profiles: {},
      tag_playlists: {},
    } as unknown as backend.Config);

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const tagInput = screen.getByPlaceholderText("Game Tag");
    fireEvent.change(tagInput, { target: { value: "Elden Ring" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    expect(within(review).getByText(/prompt to link a YouTube playlist/i)).toBeInTheDocument();
    expect(appBackend.SetVideoGames).not.toHaveBeenCalled();

    fireEvent.click(within(review).getByRole("button", { name: "Apply changes" }));
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(screen.getByText("Tag Playlist Settings")).toBeInTheDocument();
    });
    expect(appBackend.SetVideoGames).not.toHaveBeenCalled();
  });

  it("invalidates pending tag review when selectedPaths change", () => {
    const { rerender } = render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("Game Tag"), {
      target: { value: "Control" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByRole("region", { name: "Review bulk metadata changes" })).toBeInTheDocument();

    rerender(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4"]}
        selectedVideos={mockVideos.slice(0, 1)}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    expect(screen.queryByRole("region", { name: "Review bulk metadata changes" })).not.toBeInTheDocument();
    expect(appBackend.SetVideoGames).not.toHaveBeenCalled();
  });

  it("reviews existing playlist selection, supports Escape cancel, and commits once on double-click", async () => {
    const onRescanOnly = vi.fn().mockResolvedValue([]);
    vi.mocked(appBackend.GetChannelPlaylists).mockResolvedValue([
      {
        id: "pl-1",
        title: "Valorant VODs",
        description: "",
        thumbnailUrl: "",
        videoCount: 3,
        duplicateCount: 0,
        publishedAt: "",
        privacy: "public",
      } as backend.YTPlaylist,
    ]);

    const mixedVideos: VideoFile[] = [
      { ...mockVideos[0], playlistId: "pl-1", playlistTitle: "Valorant VODs" },
      { ...mockVideos[1], playlistId: "", playlistTitle: "" },
    ];

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mixedVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.focus(screen.getByLabelText("Playlist search"));
    const option = await screen.findByRole("button", { name: /Valorant VODs/i });
    fireEvent.click(option);

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    expect(within(review).getByText("1 affected")).toBeInTheDocument();
    expect(appBackend.SetVideosPlaylist).not.toHaveBeenCalled();
    expect(onRescanOnly).not.toHaveBeenCalled();

    // Cancel via Escape
    fireEvent.keyDown(review, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Review bulk metadata changes" })).not.toBeInTheDocument();
    expect(appBackend.SetVideosPlaylist).not.toHaveBeenCalled();

    // Stage again and double-click Apply changes
    fireEvent.focus(screen.getByLabelText("Playlist search"));
    fireEvent.click(await screen.findByRole("button", { name: /Valorant VODs/i }));
    const confirmBtn = within(
      screen.getByRole("region", { name: "Review bulk metadata changes" }),
    ).getByRole("button", { name: "Apply changes" });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(appBackend.SetVideosPlaylist).toHaveBeenCalledTimes(1);
      expect(appBackend.SetVideosPlaylist).toHaveBeenCalledWith(
        ["/path/video1.mp4", "/path/video2.mp4"],
        "pl-1",
        "Valorant VODs",
      );
    });
  });

  it("reviews playlist creation before calling GetOrCreatePlaylist", async () => {
    const onRescanOnly = vi.fn().mockResolvedValue([]);
    vi.mocked(appBackend.GetChannelPlaylists).mockResolvedValue([]);

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const searchInput = screen.getByLabelText("Playlist search");
    fireEvent.focus(searchInput);
    fireEvent.change(searchInput, { target: { value: "New Series" } });

    const createTrigger = await screen.findByRole("button", { name: /Get or Create "New Series"/i });
    fireEvent.click(createTrigger);

    fireEvent.click(screen.getByRole("button", { name: "Get / Create" }));

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    expect(within(review).getByText(/get or create the playlist on YouTube/i)).toBeInTheDocument();
    expect(appBackend.GetOrCreatePlaylist).not.toHaveBeenCalled();
    expect(appBackend.SetVideosPlaylist).not.toHaveBeenCalled();

    fireEvent.click(within(review).getByRole("button", { name: "Apply changes" }));

    await waitFor(() => {
      expect(appBackend.GetOrCreatePlaylist).toHaveBeenCalledTimes(1);
      expect(appBackend.SetVideosPlaylist).toHaveBeenCalledWith(
        ["/path/video1.mp4", "/path/video2.mp4"],
        "pl-new-1",
        "New Series",
      );
    });
  });

  it("reviews mixed contentType selection, cancels without changes, and invalidates on selection change", async () => {
    const onRescanOnly = vi.fn().mockResolvedValue([]);
    const mixedVideos: VideoFile[] = [
      { ...mockVideos[0], contentType: "vod" },
      { ...mockVideos[1], contentType: "clip" },
    ];

    const { rerender } = render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mixedVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const select = screen.getByLabelText("Content type override") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "clip" } });

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    expect(within(review).getByText("1 affected")).toBeInTheDocument();
    expect(appBackend.SetVideosContentType).not.toHaveBeenCalled();
    expect(onRescanOnly).not.toHaveBeenCalled();

    fireEvent.click(within(review).getByRole("button", { name: "Cancel" }));
    expect(select.value).toBe("auto");
    expect(appBackend.SetVideosContentType).not.toHaveBeenCalled();

    fireEvent.change(select, { target: { value: "vod" } });
    expect(screen.getByRole("region", { name: "Review bulk metadata changes" })).toBeInTheDocument();

    rerender(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4"]}
        selectedVideos={mixedVideos.slice(0, 1)}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );
    expect(screen.queryByRole("region", { name: "Review bulk metadata changes" })).not.toBeInTheDocument();
    expect(appBackend.SetVideosContentType).not.toHaveBeenCalled();
  });

  it("displays an alert banner when a confirmed save fails and allows dismissing it", async () => {
    vi.mocked(appBackend.SetVideosContentType).mockRejectedValueOnce(new Error("Disk write failed"));

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={mockVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Content type override"), {
      target: { value: "clip" },
    });
    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    fireEvent.click(within(review).getByRole("button", { name: "Apply changes" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Disk write failed");

    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss error" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("preserves immediate single-item flow for content type changes without review panel", async () => {
    const onRescanOnly = vi.fn().mockResolvedValue([]);
    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4"]}
        selectedVideos={mockVideos.slice(0, 1)}
        onClearSelection={vi.fn()}
        onRescanOnly={onRescanOnly}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Content type override"), {
      target: { value: "clip" },
    });

    expect(screen.queryByRole("region", { name: "Review bulk metadata changes" })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(appBackend.SetVideosContentType).toHaveBeenCalledWith(
        ["/path/video1.mp4"],
        "clip",
      );
      expect(onRescanOnly).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps Apply changes and Cancel visible with long filenames and tags", () => {
    const longName = "Very_Long_Recording_Filename_For_Overflow_Verification_2026_12_20_Final_Part_99.mp4";
    const longTag = "A Super Long Game Tag Name That Should Truncate Cleanly Without Hiding Buttons";
    const longVideos: VideoFile[] = [
      { ...mockVideos[0], name: longName, game: "Old" },
      { ...mockVideos[1], name: `${longName}_2.mp4`, game: "Older" },
    ];

    render(
      <BulkActionBar
        selectedPaths={["/path/video1.mp4", "/path/video2.mp4"]}
        selectedVideos={longVideos}
        onClearSelection={vi.fn()}
        onRescanOnly={vi.fn()}
        onTagsSaved={vi.fn()}
        onFilesDeleted={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("Game Tag"), {
      target: { value: longTag },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    const review = screen.getByRole("region", { name: "Review bulk metadata changes" });
    expect(within(review).getByRole("button", { name: "Apply changes" })).toBeVisible();
    expect(within(review).getByRole("button", { name: "Cancel" })).toBeVisible();
  });

  it("uses shared desktop-frame gutter and keeps dropdown and state consistent across resize with 50 selected items", async () => {
    const fiftyVideos: VideoFile[] = Array.from({ length: 50 }, (_, idx) => ({
      name: `recording_part_${idx + 1}_long_filename_for_layout_check.mp4`,
      path: `/path/recording_${idx + 1}.mp4`,
      size: 1024 * (idx + 1),
      modTime: 123456 + idx,
      folder: "/path",
      game: "Valorant",
      contentType: "vod",
    }));
    const fiftyPaths = fiftyVideos.map((v) => v.path);
    const longPlaylistTitle =
      "Extremely Long YouTube Playlist Title That Must Truncate Inside The Bounded Dropdown";

    vi.mocked(appBackend.GetChannelPlaylists).mockResolvedValueOnce([
      backend.YTPlaylist.createFrom({
        id: "pl-long",
        title: longPlaylistTitle,
        description: "",
        videoCount: 42,
        thumbnailUrl: "",
        publishedAt: "",
      }),
    ]);

    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    try {
      const { container } = render(
        <BulkActionBar
          selectedPaths={fiftyPaths}
          selectedVideos={fiftyVideos}
          onClearSelection={vi.fn()}
          onRescanOnly={vi.fn()}
          onTagsSaved={vi.fn()}
          onFilesDeleted={vi.fn()}
          onAddToQueue={vi.fn()}
          gameProfiles={{
            "A Very Long Competitive Game Profile Name That Should Truncate": {
              type: "multiplayer",
              titleTemplate: "{game} - {ep}",
            },
          }}
        />,
      );

      const frame = container.querySelector(".desktop-frame");
      expect(frame).not.toBeNull();
      expect(screen.getByText("50 selected")).toBeVisible();

      const playlistInput = screen.getByLabelText("Playlist search");
      fireEvent.focus(playlistInput);
      fireEvent.change(playlistInput, { target: { value: "Extremely" } });

      const playlistOption = await screen.findByText(longPlaylistTitle);
      expect(playlistOption).toHaveAttribute("title", longPlaylistTitle);
      expect(playlistOption).toHaveClass("truncate");

      // Simulate resizing across 2199px -> 2200px -> 1280px without losing draft or count
      Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 2199 });
      Object.defineProperty(window, "innerHeight", { writable: true, configurable: true, value: 1080 });
      fireEvent(window, new Event("resize"));

      Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 2200 });
      Object.defineProperty(window, "innerHeight", { writable: true, configurable: true, value: 1440 });
      fireEvent(window, new Event("resize"));

      Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1280 });
      Object.defineProperty(window, "innerHeight", { writable: true, configurable: true, value: 720 });
      fireEvent(window, new Event("resize"));

      expect(screen.getByText("50 selected")).toBeVisible();
      expect((playlistInput as HTMLInputElement).value).toBe("Extremely");
      expect(screen.getByText(longPlaylistTitle)).toBeVisible();
      expect(screen.getByRole("button", { name: "Export 50" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Delete" })).toBeVisible();
    } finally {
      Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: originalWidth });
      Object.defineProperty(window, "innerHeight", { writable: true, configurable: true, value: originalHeight });
    }
  });
});
