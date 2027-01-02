import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PlaylistCatalogPanel } from "../PlaylistCatalogPanel";
import { useAppStore } from "../../../../store/useAppStore";
import * as AppBindings from "../../../../../wailsjs/go/backend/App";

vi.mock("../../../../../wailsjs/go/backend/App", () => ({
  ListCatalogPlaylists: vi.fn(),
  GetPlaylistCatalogDraft: vi.fn(),
  ApplyPlaylistCatalog: vi.fn(),
  GetSteamAppID: vi.fn(),
  GetTagPlaylistConfig: vi.fn(),
  ListTagThumbnailVariants: vi.fn(),
  SaveTagThumbnailVariant: vi.fn(),
  DuplicateTagThumbnailVariant: vi.fn(),
  RenameTagThumbnailVariant: vi.fn(),
  DeleteTagThumbnailVariant: vi.fn(),
  SetActiveTagThumbnailVariant: vi.fn(),
  SetTagThumbnailConfig: vi.fn(),
  SaveCustomThumbnail: vi.fn(),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn(),
  UpdateYouTubeThumbnail: vi.fn(),
  UpdateYouTubeThumbnailForEpisode: vi.fn(),
  GetCustomThumbnail: vi.fn(),
  GetAllGameTags: vi.fn(),
  LoadConfig: vi.fn(),
}));

vi.mock("../../../../utils/thumbnailRender", () => ({
  renderTagThumbnailDataUrl: vi.fn().mockReturnValue("data:image/jpeg;base64,renderedtemplate"),
}));

vi.mock("../../../../utils/playlistCover", () => ({
  generateAndUploadPlaylistCover: vi.fn().mockResolvedValue("https://yt.com/cover.jpg"),
}));

vi.mock("../../../../hooks/useThumbnailAssets", () => ({
  useThumbnailAssets: vi.fn().mockReturnValue({
    baseImage: {} as HTMLImageElement,
    logoImage: null,
    gameTitle: "Control",
    steamAssets: null,
    loadingAssets: false,
  }),
}));

describe("PlaylistCatalogPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().clearBatchJobs();
    vi.mocked(AppBindings.GetSteamAppID).mockResolvedValue("" as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({} as any);
    vi.mocked(AppBindings.ListTagThumbnailVariants).mockResolvedValue([] as any);
    vi.mocked(AppBindings.GetSteamGameAssets).mockResolvedValue(null as any);
    vi.mocked(AppBindings.GetAllGameTags).mockResolvedValue(["control", "alan_wake", "cyberpunk"]);
    vi.mocked(AppBindings.LoadConfig).mockResolvedValue({} as any);
  });

  it("renders playlists list and empty selection state initially", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Control Walkthrough", videoCount: 5, linked: false, tag: "" },
      { playlistId: "pl-2", title: "Alan Wake Playthrough", videoCount: 3, linked: true, tag: "alan_wake" },
    ] as any);

    render(<PlaylistCatalogPanel />);

    expect(await screen.findByText("Control Walkthrough")).toBeInTheDocument();
    expect(screen.getByText("Alan Wake Playthrough")).toBeInTheDocument();
    expect(screen.getByText(/Select a playlist to map game tag and episodes/i)).toBeInTheDocument();
  });

  it("selects a playlist and displays tag with datalist and episode table in studio layout", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Control Walkthrough", videoCount: 1, linked: false, tag: "" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-1",
      title: "Control Walkthrough",
      videoCount: 1,
      kind: "vod",
      tag: "control",
      tagConfidence: "high",
      linked: false,
      steamAppId: "870780",
      needsSync: true,
      videos: [
        {
          videoId: "yt-1",
          title: "Control - Ep 1",
          existingEpisode: 0,
          episode: 1,
          conflict: false,
        },
      ],
    } as any);
    vi.mocked(AppBindings.GetSteamAppID).mockResolvedValue("870780");
    vi.mocked(AppBindings.ApplyPlaylistCatalog).mockResolvedValue(true as any);

    render(<PlaylistCatalogPanel />);

    const rowBtn = await screen.findByText("Control Walkthrough");
    fireEvent.click(rowBtn);

    expect(await screen.findByDisplayValue("control")).toBeInTheDocument();
    expect(screen.getByText("Control - Ep 1")).toBeInTheDocument();
    expect(screen.getByText(/Thumbnail Studio/i)).toBeInTheDocument();

    // Verify autocomplete datalist contains known tags
    const datalist = document.getElementById("catalog-known-tags");
    expect(datalist).toBeInTheDocument();
    expect(datalist?.children.length).toBe(3);

    // Verify saving with updateLocal
    const saveBtn = screen.getByRole("button", { name: /save & link playlist/i });
    expect(saveBtn).toBeInTheDocument();
    fireEvent.click(saveBtn);

    expect(AppBindings.ApplyPlaylistCatalog).toHaveBeenCalledWith(
      expect.objectContaining({
        playlistId: "pl-1",
        tag: "control",
        updateLocal: true,
      })
    );
  });

  it("updates previewed episode when selecting video thumbnail and toggles template editor", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Control Series", videoCount: 2, linked: true, tag: "control" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-1",
      title: "Control Series",
      videoCount: 2,
      kind: "vod",
      tag: "control",
      tagConfidence: "high",
      linked: true,
      steamAppId: "870780",
      needsSync: true,
      videos: [
        {
          videoId: "yt-1",
          title: "Control - Ep 1",
          existingEpisode: 0,
          episode: 1,
          conflict: false,
        },
        {
          videoId: "yt-2",
          title: "Control - Ep 2",
          existingEpisode: 0,
          episode: 2,
          conflict: false,
        },
      ],
    } as any);

    render(<PlaylistCatalogPanel />);

    const rowBtn = await screen.findByText("Control Series");
    fireEvent.click(rowBtn);

    expect(await screen.findByText("Control - Ep 1")).toBeInTheDocument();
    expect(screen.getByText("Control - Ep 2")).toBeInTheDocument();

    // Previewing Episode helper text is removed; shared ThumbnailStudio layers are rendered
    expect(screen.queryByText(/Previewing Episode #/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Artwork source")).not.toBeInTheDocument();
    expect(screen.getByTestId("thumbnail-studio")).toHaveAttribute("data-host", "channel");
    expect(screen.getByRole("button", { name: /^Episode badge/i })).toBeInTheDocument();

    // Click Ep 2 thumbnail preview button to switch preview without error
    const previewButtons = screen.getAllByRole("button", { name: /preview .* in thumbnail studio/i });
    expect(previewButtons.length).toBe(2);
    fireEvent.click(previewButtons[1]);

    expect(screen.queryByText(/Previewing Episode #/i)).not.toBeInTheDocument();

    // Template editor is open by default without redundant nested header or manual Save Template button
    expect(screen.queryByText(/Template Editor for "control"/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save template/i })).not.toBeInTheDocument();
    const hideBtn = screen.getByRole("button", { name: /hide editor/i });
    expect(hideBtn).toBeInTheDocument();

    // Toggle template editor to hide and show again
    fireEvent.click(hideBtn);
    const customizeBtn = screen.getByRole("button", { name: /customize/i });
    expect(customizeBtn).toBeInTheDocument();
    fireEvent.click(customizeBtn);
    expect(screen.getByRole("button", { name: /hide editor/i })).toBeInTheDocument();

    // Verify unified single interactive canvas (no duplicate preview canvas rendered in collapsible editor)
    const interactiveCanvases = screen.getAllByLabelText(/Thumbnail canvas preview with interactive elements/i);
    expect(interactiveCanvases.length).toBe(1);
    expect(screen.queryByText("Thumbnail Preview")).not.toBeInTheDocument();
  });

  it("autosaves thumbnail template config and preview after editing without clicking a Save Template button", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Control Walkthrough", videoCount: 1, linked: true, tag: "control", hasCustomTemplate: false },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-1",
      title: "Control Walkthrough",
      videoCount: 1,
      kind: "vod",
      tag: "control",
      tagConfidence: "high",
      linked: true,
      hasCustomTemplate: false,
      videos: [
        { videoId: "yt-1", title: "Control - Ep 1", existingEpisode: 0, episode: 1, conflict: false },
      ],
    } as any);
    vi.mocked(AppBindings.ListTagThumbnailVariants).mockResolvedValue([
      {
        id: "default",
        name: "Default",
        config: {
          enabled: true,
          source_type: "steam",
          steam_asset_type: "header",
          episode_position: "bottom-left",
          episode_format: "pad2",
          font_color: "#ffffff",
        },
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ] as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({
      active_thumbnail_variant_id: "default",
    } as any);
    vi.mocked(AppBindings.SaveTagThumbnailVariant).mockResolvedValue({
      id: "default",
      name: "Default",
      config: {
        enabled: true,
        source_type: "steam",
        steam_asset_type: "header",
        episode_position: "bottom-left",
        episode_format: "pad2",
        font_color: "#ff0000",
      },
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    } as any);
    vi.mocked(AppBindings.SaveCustomThumbnail).mockResolvedValue("/cache/yt_thumbs/tag_template_control.jpg");

    render(<PlaylistCatalogPanel />);

    const rowBtn = await screen.findByText("Control Walkthrough");
    fireEvent.click(rowBtn);

    expect(await screen.findByText("Thumbnail Studio")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save template/i })).not.toBeInTheDocument();

    // Wait for initial load to settle without triggering a save
    await waitFor(() => {
      expect(AppBindings.ListTagThumbnailVariants).toHaveBeenCalledWith("control");
    });
    expect(AppBindings.SaveTagThumbnailVariant).not.toHaveBeenCalled();

    // Select the Episode badge layer and edit font color to trigger autosave
    fireEvent.click(screen.getByRole("button", { name: /^Episode badge/i }));
    const colorInput = document.querySelector('input[type="color"]');
    expect(colorInput).toBeInstanceOf(HTMLInputElement);
    fireEvent.change(colorInput as HTMLInputElement, { target: { value: "#ff0000" } });

    await waitFor(
      () => {
        expect(AppBindings.SaveTagThumbnailVariant).toHaveBeenCalledWith(
          "control",
          "default",
          expect.objectContaining({ font_color: "#ff0000" })
        );
      },
      { timeout: 2500 }
    );

    await waitFor(() => {
      expect(AppBindings.SaveCustomThumbnail).toHaveBeenCalledWith(
        "tag_template_control_default",
        "data:image/jpeg;base64,renderedtemplate"
      );
      expect(AppBindings.SaveCustomThumbnail).toHaveBeenCalledWith(
        "tag_template_control",
        "data:image/jpeg;base64,renderedtemplate"
      );
    });

    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("displays sync from title button and synchronizes episodes on click", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Control Walkthrough", videoCount: 2, linked: false, tag: "control" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-1",
      title: "Control Walkthrough",
      videoCount: 2,
      kind: "vod",
      tag: "control",
      tagConfidence: "high",
      linked: false,
      videos: [
        {
          videoId: "yt-1",
          title: "Control - Episode 10 - End Game",
          existingEpisode: 1,
          episode: 1,
          titleEpisode: 10,
          source: "db",
          conflict: false,
        },
        {
          videoId: "yt-2",
          title: "Control - Episode 2 - Investigation",
          existingEpisode: 2,
          episode: 2,
          titleEpisode: 2,
          source: "title",
          conflict: false,
        },
      ],
    } as any);

    render(<PlaylistCatalogPanel />);

    const rowBtn = await screen.findByText("Control Walkthrough");
    fireEvent.click(rowBtn);

    // Mismatched row should show Title: 10 and Use 10 button
    expect(await screen.findByText("Title: 10")).toBeInTheDocument();
    const useBtn = screen.getByRole("button", { name: /Use 10/i });
    expect(useBtn).toBeInTheDocument();

    // Toolbar shows Sync all from title (1)
    const syncAllBtn = screen.getByRole("button", { name: /Sync all from title/i });
    expect(syncAllBtn).toHaveTextContent("1");

    // Click Use 10 button
    fireEvent.click(useBtn);

    // Episode input should be updated to 10
    const inputs = screen.getAllByRole("spinbutton");
    expect((inputs[0] as HTMLInputElement).value).toBe("10");

    // Mismatch pill should now be gone
    expect(screen.queryByText("Title: 10")).not.toBeInTheDocument();
    expect(syncAllBtn).toBeDisabled();
  });

  it("displays Out of order badge and disables save when episodes violate chronology", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Control Walkthrough", videoCount: 2, linked: false, tag: "control" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-1",
      title: "Control Walkthrough",
      videoCount: 2,
      kind: "vod",
      tag: "control",
      tagConfidence: "high",
      linked: false,
      videos: [
        {
          videoId: "yt-1",
          title: "Control - Part 2",
          publishedAt: "2024-01-01T12:00:00Z",
          sortDate: "2024-01-01",
          existingEpisode: 2,
          episode: 2,
          position: 1,
        },
        {
          videoId: "yt-2",
          title: "Control - Part 1",
          publishedAt: "2024-01-02T12:00:00Z",
          sortDate: "2024-01-02",
          existingEpisode: 1,
          episode: 1,
          position: 2,
        },
      ],
    } as any);

    render(<PlaylistCatalogPanel />);

    const rowBtn = await screen.findByText("Control Walkthrough");
    fireEvent.click(rowBtn);

    // Both videos violate chronological order (ep 2 before ep 1)
    expect(await screen.findAllByText("Out of order")).not.toHaveLength(0);

    // Save & link playlist button must be disabled due to chronology errors with explanatory feedback
    const saveBtn = screen.getByRole("button", { name: /save & link playlist/i });
    expect(saveBtn).toBeDisabled();
    expect(screen.getByText("Resolve chronological order violations to save")).toBeInTheDocument();
  });

  it("displays conflict banner with direct title sync action to resolve duplicates", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "P3R Playthrough", videoCount: 2, linked: false, tag: "p3r" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-1",
      title: "P3R Playthrough",
      videoCount: 2,
      kind: "vod",
      tag: "p3r",
      tagConfidence: "high",
      linked: false,
      videos: [
        {
          videoId: "yt-1",
          title: "Persona 3 Reload - 20/07/26 - 2",
          publishedAt: "2026-07-20T12:00:00Z",
          titleEpisode: 2,
          existingEpisode: 31,
          episode: 31,
          position: 1,
        },
        {
          videoId: "yt-2",
          title: "Persona 3 Reload - 14/08/26 - 31",
          publishedAt: "2026-08-14T12:00:00Z",
          titleEpisode: 31,
          existingEpisode: 31,
          episode: 31,
          position: 2,
        },
      ],
    } as any);

    render(<PlaylistCatalogPanel />);

    const rowBtn = await screen.findByText("P3R Playthrough");
    fireEvent.click(rowBtn);

    // Conflict banner is shown due to duplicate episode 31
    expect(
      await screen.findByText(/Please resolve duplicate or invalid episode numbers before saving to database/i)
    ).toBeInTheDocument();

    // Explanatory reason next to disabled save button
    expect(screen.getByText("Resolve duplicate or invalid episode numbers to save")).toBeInTheDocument();
    const saveBtn = screen.getByRole("button", { name: /save & link playlist/i });
    expect(saveBtn).toBeDisabled();

    // Resolution action via table toolbar button
    const syncAllBtn = screen.getByRole("button", { name: /Sync all from title/i });
    expect(syncAllBtn).toBeInTheDocument();
    expect(syncAllBtn).toHaveTextContent("1");

    // Clicking it applies title episode 2 to yt-1, eliminating duplicate 31
    fireEvent.click(syncAllBtn);

    await waitFor(() => {
      expect(
        screen.queryByText(/Please resolve duplicate or invalid episode numbers before saving to database/i)
      ).not.toBeInTheDocument();
      expect(saveBtn).not.toBeDisabled();
    });
  });

  it("opens DuplicateEpisodeDialog when clicking resolve and reorders episodes", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-p3r", title: "P3R", videoCount: 3, linked: false, tag: "p3r" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-p3r",
      title: "P3R",
      videoCount: 3,
      kind: "vod",
      tag: "p3r",
      videos: [
        {
          videoId: "yt-26a",
          title: "Persona 3 Reload - 10/08/26 - 26",
          publishedAt: "2026-08-10T12:00:00Z",
          sortDate: "2026-08-10",
          episode: 26,
          position: 1,
        },
        {
          videoId: "yt-26b",
          title: "Persona 3 Reload - 11/08/26 - 26",
          publishedAt: "2026-08-11T12:00:00Z",
          sortDate: "2026-08-11",
          episode: 26,
          position: 2,
        },
        {
          videoId: "yt-27",
          title: "Persona 3 Reload - 12/08/26 - 27",
          publishedAt: "2026-08-12T12:00:00Z",
          sortDate: "2026-08-12",
          episode: 27,
          position: 3,
        },
      ],
    } as any);

    render(<PlaylistCatalogPanel />);

    const rowBtn = await screen.findByText("P3R");
    fireEvent.click(rowBtn);

    // Look for Resolve duplicates button in banner
    const resolveBannerBtn = await screen.findByRole("button", { name: /resolve duplicates/i });
    expect(resolveBannerBtn).toBeInTheDocument();

    fireEvent.click(resolveBannerBtn);

    // Dialog appears
    expect(await screen.findByText("Resolve duplicate episode 26")).toBeInTheDocument();

    // Confirm dialog
    const applyBtn = screen.getByRole("button", { name: /apply sequence/i });
    fireEvent.click(applyBtn);

    // Dialog closes and duplicate warning disappears
    await waitFor(() => {
      expect(screen.queryByText("Resolve duplicate episode 26")).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Please resolve duplicate or invalid episode numbers before saving to database/i)
      ).not.toBeInTheDocument();
    });
  });

  it("switches playlists during active batch thumbnail update without crashing", async () => {
    const pendingUpdates: Array<(val: string) => void> = [];
    vi.mocked(AppBindings.UpdateYouTubeThumbnailForEpisode).mockImplementation(() => {
      return new Promise<string>((resolve) => {
        pendingUpdates.push(resolve);
      });
    });
    vi.mocked(AppBindings.SaveCustomThumbnail).mockResolvedValue("/cache/yt_thumbs/thumb.jpg");
    vi.mocked(AppBindings.GetCustomThumbnail).mockResolvedValue("/cache/yt_thumbs/thumb.jpg");

    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Dead Space 1", videoCount: 2, linked: false, tag: "dead_space" },
      { playlistId: "pl-2", title: "Deadlock", videoCount: 1, linked: false, tag: "deadlock" },
    ] as any);

    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockImplementation(async (playlistId) => {
      if (playlistId === "pl-1") {
        return {
          playlistId: "pl-1",
          title: "Dead Space 1",
          videoCount: 2,
          kind: "vod",
          tag: "dead_space",
          tagConfidence: "high",
          linked: false,
          videos: [
            { videoId: "ds-1", title: "Dead Space - Ep 1", episode: 1, thumbnailUpdatedAt: 0 },
            { videoId: "ds-2", title: "Dead Space - Ep 2", episode: 2, thumbnailUpdatedAt: 0 },
          ],
        } as any;
      }
      return {
        playlistId: "pl-2",
        title: "Deadlock",
        videoCount: 1,
        kind: "vod",
        tag: "deadlock",
        tagConfidence: "high",
        linked: false,
        videos: [
          { videoId: "dl-1", title: "Deadlock - Ep 1", episode: 1, thumbnailUpdatedAt: 0 },
        ],
      } as any;
    });

    render(<PlaylistCatalogPanel />);

    // Select Playlist 1
    const pl1Btn = await screen.findByText("Dead Space 1");
    fireEvent.click(pl1Btn);

    // Click Update Unsynced for thumbnails
    const [updateUnsyncedBtn] = await screen.findAllByRole("button", {
      name: /Update unsynced/i,
    });
    expect(updateUnsyncedBtn).toBeInTheDocument();
    fireEvent.click(updateUnsyncedBtn);

    // Cancel button should appear indicating batch is processing
    expect(await screen.findByRole("button", { name: /cancel/i })).toBeInTheDocument();

    // Now switch to Playlist 2 while batch is in progress
    const pl2Btn = screen.getByText("Deadlock");
    fireEvent.click(pl2Btn);

    // Deadlock videos should render safely without ErrorBoundary crash
    expect(await screen.findByText("Deadlock - Ep 1")).toBeInTheDocument();

    // Resolve in-flight update from previous playlist
    for (const resolve of pendingUpdates) {
      resolve("https://yt.com/done.jpg");
    }

    // Verify view is still intact and not crashed
    expect(screen.queryByText(/channel crashed/i)).not.toBeInTheDocument();
    expect(screen.getByText("Deadlock - Ep 1")).toBeInTheDocument();
  });

  it("renders YouTube Description Batch card when a playlist draft is selected", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-desc", title: "Desc Test Playlist", videoCount: 1, linked: false, tag: "hades" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-desc",
      title: "Desc Test Playlist",
      videoCount: 1,
      kind: "vod",
      tag: "hades",
      tagConfidence: "high",
      linked: false,
      videos: [
        { videoId: "h-1", title: "Hades 1", episode: 1, description: "Hello description" },
      ],
    } as any);

    render(<PlaylistCatalogPanel />);

    const plBtn = await screen.findByText("Desc Test Playlist");
    fireEvent.click(plBtn);

    expect(await screen.findByText("YouTube description batch")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Enter description template to apply/i)).toBeInTheDocument();
  });

  it("preserves batch thumbnail progress and completion state across playlist switching", async () => {
    const pendingUpdates: Array<(val: string) => void> = [];
    vi.mocked(AppBindings.SaveCustomThumbnail).mockResolvedValue("/cache/thumb.jpg");
    vi.mocked(AppBindings.GetCustomThumbnail).mockResolvedValue("/cache/thumb.jpg");
    vi.mocked(AppBindings.UpdateYouTubeThumbnailForEpisode).mockImplementation(() => {
      return new Promise<string>((resolve) => {
        pendingUpdates.push(resolve);
      });
    });

    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Dead Space 1", videoCount: 1, linked: true, tag: "dead_space" },
      { playlistId: "pl-2", title: "Deadlock", videoCount: 1, linked: true, tag: "deadlock" },
    ] as any);

    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockImplementation(async (id: string) => {
      if (id === "pl-1") {
        return {
          playlistId: "pl-1",
          title: "Dead Space 1",
          videoCount: 1,
          kind: "vod",
          tag: "dead_space",
          linked: true,
          videos: [
            { videoId: "ds-1", title: "Dead Space - Ep 1", episode: 1, thumbnailUpdatedAt: 0 },
          ],
        } as any;
      }
      return {
        playlistId: "pl-2",
        title: "Deadlock",
        videoCount: 1,
        kind: "vod",
        tag: "deadlock",
        linked: true,
        videos: [
          { videoId: "dl-1", title: "Deadlock - Ep 1", episode: 1, thumbnailUpdatedAt: 0 },
        ],
      } as any;
    });

    render(<PlaylistCatalogPanel />);

    fireEvent.click(await screen.findByText("Dead Space 1"));
    const [updateUnsyncedBtn] = await screen.findAllByRole("button", {
      name: /Update unsynced/i,
    });
    fireEvent.click(updateUnsyncedBtn);

    expect(await screen.findByRole("button", { name: /cancel/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(pendingUpdates).toHaveLength(1);
    });

    // Switch to Playlist 2 while Playlist 1 is still uploading
    fireEvent.click(screen.getByText("Deadlock"));
    expect(await screen.findByText("Deadlock - Ep 1")).toBeInTheDocument();

    // Playlist 1 row should show active background batch badge
    expect(screen.getByText(/Updating 1\/1/i)).toBeInTheDocument();

    // Complete Playlist 1's upload while viewing Playlist 2
    pendingUpdates[0]("https://yt.com/done.jpg");
    expect(await screen.findByText(/Updated \(1\)/i)).toBeInTheDocument();

    // Switch back to Playlist 1 and verify completion state is preserved
    fireEvent.click(screen.getByText("Dead Space 1"));
    expect(await screen.findByText(/Batch thumbnail update finished/i)).toBeInTheDocument();
    expect(screen.getByText(/1 succeeded, 0 failed/i)).toBeInTheDocument();
  });

  it("omits template status badge and Save Template button in Thumbnail Studio header", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-zero", title: "Fresh Game VODs", videoCount: 1, linked: true, tag: "Fresh Game" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-zero",
      title: "Fresh Game VODs",
      videoCount: 1,
      kind: "vod",
      tag: "Fresh Game",
      linked: true,
      videos: [{ videoId: "fg-1", title: "Fresh Game - Ep 1", episode: 1 }],
    } as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({
      vod_playlist_id: "pl-zero",
      clip_playlist_id: "",
      thumbnail_config: {
        enabled: false,
        source_type: "",
        episode_position: "",
        episode_format: "",
      },
    } as any);

    render(<PlaylistCatalogPanel />);

    fireEvent.click(await screen.findByText("Fresh Game VODs"));

    expect(await screen.findByText("Thumbnail Studio")).toBeInTheDocument();
    expect(screen.queryByText("Default template")).not.toBeInTheDocument();
    expect(screen.queryByText(/Customized for Fresh Game/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save Template/i })).not.toBeInTheDocument();
  });

  it("keeps Thumbnail Studio header free of template badges when switching tags", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-saved", title: "Saved Game VODs", videoCount: 1, linked: true, tag: "Saved Game" },
      { playlistId: "pl-empty", title: "Empty Game VODs", videoCount: 1, linked: true, tag: "Empty Game" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockImplementation(async (id: string) => {
      if (id === "pl-saved") {
        return {
          playlistId: "pl-saved",
          title: "Saved Game VODs",
          videoCount: 1,
          kind: "vod",
          tag: "Saved Game",
          linked: true,
          videos: [{ videoId: "sg-1", title: "Saved - Ep 1", episode: 1 }],
        } as any;
      }
      return {
        playlistId: "pl-empty",
        title: "Empty Game VODs",
        videoCount: 1,
        kind: "vod",
        tag: "Empty Game",
        linked: true,
        videos: [{ videoId: "eg-1", title: "Empty - Ep 1", episode: 1 }],
      } as any;
    });
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockImplementation(async (tag: string) => {
      if (tag === "Saved Game") {
        return {
          vod_playlist_id: "pl-saved",
          clip_playlist_id: "",
          thumbnail_config: {
            enabled: true,
            source_type: "steam",
            steam_asset_type: "hero",
            font_family: "Oswald",
          },
        } as any;
      }
      return {
        vod_playlist_id: "pl-empty",
        clip_playlist_id: "",
        thumbnail_config: {
          enabled: false,
          source_type: "",
          episode_position: "",
          episode_format: "",
        },
      } as any;
    });

    render(<PlaylistCatalogPanel />);

    fireEvent.click(await screen.findByText("Saved Game VODs"));
    expect(await screen.findByText("Thumbnail Studio")).toBeInTheDocument();
    expect(screen.queryByText(/Customized for Saved Game/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Default template")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Empty Game VODs"));
    expect(await screen.findByDisplayValue("Empty Game")).toBeInTheDocument();
    expect(screen.queryByText("Default template")).not.toBeInTheDocument();
    expect(screen.queryByText(/Customized for Saved Game/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Customized for Empty Game/i)).not.toBeInTheDocument();
  });

  it("filters to unlinked entries and restores all without losing the selected row", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-linked", title: "Alan Wake Playthrough", videoCount: 3, linked: true, tag: "alan_wake" },
      { playlistId: "pl-unlinked", title: "Control Walkthrough", videoCount: 5, linked: false, tag: "" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-linked",
      title: "Alan Wake Playthrough",
      videoCount: 3,
      kind: "vod",
      tag: "alan_wake",
      linked: true,
      videos: [{ videoId: "aw-1", title: "Alan Wake - Ep 1", episode: 1 }],
    } as any);

    render(<PlaylistCatalogPanel />);

    const linkedBtn = (await screen.findByText("Alan Wake Playthrough")).closest("button")!;
    fireEvent.click(linkedBtn);
    expect(await screen.findByDisplayValue("alan_wake")).toBeInTheDocument();
    expect(screen.getByText("2 of 2")).toBeInTheDocument();

    const unlinkedToggle = screen.getByRole("button", { name: "Unlinked only" });
    expect(unlinkedToggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(unlinkedToggle);

    expect(unlinkedToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    const sidebar = screen.getByRole("complementary", { name: "Playlist catalog" });
    expect(within(sidebar).queryByText("Alan Wake Playthrough")).not.toBeInTheDocument();
    expect(within(sidebar).getByText("Control Walkthrough")).toBeInTheDocument();
    // Selected detail remains open while filtered out
    expect(screen.getByDisplayValue("alan_wake")).toBeInTheDocument();

    // Restore all playlists
    fireEvent.click(unlinkedToggle);
    expect(unlinkedToggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
    const restoredLinkedBtn = within(sidebar).getByText("Alan Wake Playthrough").closest("button")!;
    expect(restoredLinkedBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("distinguishes filtered-out results from empty catalog and allows clearing filters", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-linked", title: "Alan Wake Playthrough", videoCount: 3, linked: true, tag: "alan_wake" },
    ] as any);

    render(<PlaylistCatalogPanel />);

    expect(await screen.findByText("Alan Wake Playthrough")).toBeInTheDocument();

    const searchInput = screen.getByRole("textbox", { name: "Search playlists" });
    fireEvent.change(searchInput, { target: { value: "nonexistent" } });

    expect(screen.getByText("0 of 1")).toBeInTheDocument();
    expect(screen.getByText("No playlists match the current filters.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear search" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
    expect(screen.getByText("Alan Wake Playthrough")).toBeInTheDocument();
  });

  it("shows empty catalog state when no playlists exist and error retry when loading fails", async () => {
    vi.mocked(AppBindings.ListCatalogPlaylists).mockRejectedValueOnce(new Error("Network error"));

    render(<PlaylistCatalogPanel />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Network error");
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValueOnce([] as any);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No playlists found.")).toBeInTheDocument();
  });

  it("renders thumbnail variant picker and supports switching, creating, duplicating, renaming, and deleting", async () => {
    const v1 = {
      id: "var-1",
      name: "Default",
      config: {
        enabled: true,
        source_type: "steam",
        steam_asset_type: "header",
        episode_position: "bottom-left",
        episode_format: "pad2",
        font_color: "#ffffff",
      },
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const v2 = {
      ...v1,
      id: "var-2",
      name: "Boss Rush",
      config: { ...v1.config, episode_position: "top-right" },
    };
    const v3 = {
      ...v1,
      id: "var-3",
      name: "Boss Rush Copy",
    };

    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Control Walkthrough", videoCount: 1, linked: true, tag: "control" },
    ] as any);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-1",
      title: "Control Walkthrough",
      videoCount: 1,
      kind: "vod",
      tag: "control",
      linked: true,
      videos: [{ videoId: "yt-1", title: "Control - Ep 1", episode: 1 }],
    } as any);
    vi.mocked(AppBindings.ListTagThumbnailVariants).mockResolvedValue([v1, v2] as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({
      active_thumbnail_variant_id: "var-1",
    } as any);
    vi.mocked(AppBindings.GetCustomThumbnail).mockImplementation(async (key: string) => {
      if (key === "tag_template_control_var-1") return "data:image/jpeg;base64,v1preview";
      if (key === "tag_template_control_var-2") return "data:image/jpeg;base64,v2preview";
      return "";
    });
    vi.mocked(AppBindings.SetActiveTagThumbnailVariant).mockImplementation(async (_tag, id) => {
      if (id === "var-2") return v2 as any;
      if (id === "var-3") return v3 as any;
      return v1 as any;
    });
    vi.mocked(AppBindings.DuplicateTagThumbnailVariant).mockResolvedValue(v3 as any);
    vi.mocked(AppBindings.RenameTagThumbnailVariant).mockResolvedValue({
      ...v3,
      name: "Alt Design",
    } as any);
    vi.mocked(AppBindings.DeleteTagThumbnailVariant).mockResolvedValue(undefined as any);

    render(<PlaylistCatalogPanel />);

    fireEvent.click(await screen.findByText("Control Walkthrough"));
    const v1Btn = await screen.findByRole("button", { name: "Select design Default" });
    const v2Btn = screen.getByRole("button", { name: "Select design Boss Rush" });
    expect(v1Btn).toHaveAttribute("aria-pressed", "true");
    expect(v2Btn).toHaveAttribute("aria-pressed", "false");

    // Switch active variant
    fireEvent.click(v2Btn);
    await waitFor(() => {
      expect(AppBindings.SetActiveTagThumbnailVariant).toHaveBeenCalledWith("control", "var-2");
    });
    expect(v2Btn).toHaveAttribute("aria-pressed", "true");

    // Duplicate active variant
    fireEvent.click(screen.getByRole("button", { name: "Duplicate design" }));
    await waitFor(() => {
      expect(AppBindings.DuplicateTagThumbnailVariant).toHaveBeenCalledWith("control", "var-2");
    });
    expect(await screen.findByRole("button", { name: "Select design Boss Rush Copy" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    // Rename active variant
    fireEvent.click(screen.getByRole("button", { name: "Rename design" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Design name" }), {
      target: { value: "Alt Design" },
    });
    fireEvent.submit(screen.getByRole("form", { name: "Rename design form" }));
    await waitFor(() => {
      expect(AppBindings.RenameTagThumbnailVariant).toHaveBeenCalledWith("control", "var-3", "Alt Design");
    });
    expect(await screen.findByRole("button", { name: "Select design Alt Design" })).toBeInTheDocument();

    // Delete active variant with confirmation
    fireEvent.click(screen.getByRole("button", { name: "Delete design" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(AppBindings.DeleteTagThumbnailVariant).toHaveBeenCalledWith("control", "var-3");
    });
    expect(screen.queryByRole("button", { name: "Select design Alt Design" })).not.toBeInTheDocument();
  });

  it("renders shared ThumbnailStudio with publish hint, re-sync thumbnails, and upload playlist cover actions", async () => {
    const { generateAndUploadPlaylistCover } = await import("../../../../utils/playlistCover");
    vi.mocked(AppBindings.SaveCustomThumbnail).mockResolvedValue("/cache/yt_thumbs/thumb.jpg");
    vi.mocked(AppBindings.GetCustomThumbnail).mockResolvedValue("/cache/yt_thumbs/thumb.jpg");
    vi.mocked(AppBindings.UpdateYouTubeThumbnailForEpisode).mockResolvedValue("https://yt.com/done.jpg");
    vi.mocked(AppBindings.ListCatalogPlaylists).mockResolvedValue([
      { playlistId: "pl-1", title: "Control Walkthrough", videoCount: 2, linked: true, tag: "control" },
    ] as never);
    vi.mocked(AppBindings.GetPlaylistCatalogDraft).mockResolvedValue({
      playlistId: "pl-1",
      title: "Control Walkthrough",
      videoCount: 2,
      kind: "vod",
      tag: "control",
      linked: true,
      videos: [
        { videoId: "yt-1", title: "Control - Ep 1", episode: 1, thumbnailUpdatedAt: 100 },
        { videoId: "yt-2", title: "Control - Ep 2", episode: 2, thumbnailUpdatedAt: 100 },
      ],
    } as never);

    render(<PlaylistCatalogPanel />);

    fireEvent.click(await screen.findByText("Control Walkthrough"));

    const studio = await screen.findByTestId("thumbnail-studio");
    expect(studio).toHaveAttribute("data-host", "channel");
    expect(
      screen.getByText("Design changes are saved automatically. Publish to update YouTube.")
    ).toBeInTheDocument();

    const uploadCoverBtn = screen.getByRole("button", { name: "Upload playlist cover" });
    expect(uploadCoverBtn).toBeEnabled();
    fireEvent.click(uploadCoverBtn);

    await waitFor(() => {
      expect(generateAndUploadPlaylistCover).toHaveBeenCalledWith(
        expect.objectContaining({
          playlistId: "pl-1",
          gameTitle: "Control",
          config: expect.objectContaining({ enabled: true }),
        })
      );
    });
    expect(await screen.findByText("Playlist cover updated on YouTube.")).toBeInTheDocument();

    const resyncBtn = screen.getByRole("button", { name: "Re-sync thumbnails (2 videos)" });
    expect(resyncBtn).toBeEnabled();
    fireEvent.click(resyncBtn);

    await waitFor(() => {
      expect(AppBindings.UpdateYouTubeThumbnailForEpisode).toHaveBeenCalled();
    });
  });
});
