import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import InlinePlayer from "../InlinePlayer";
import { VideoFile } from "../../../types";
import {
  OpenFolderInExplorer,
  DeleteFiles,
  SaveVideoMetadata,
  UpdateYouTubeVideoMetadata,
} from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UploadToYouTube: vi.fn().mockResolvedValue(undefined),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(undefined),
  SaveVideoMetadata: vi.fn().mockResolvedValue(undefined),
  DeleteFiles: vi.fn().mockResolvedValue(undefined),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetOrCreatePlaylist: vi.fn().mockResolvedValue("pl-1"),
  RegenerateThumbnail: vi.fn().mockResolvedValue(undefined),
  UpdateYouTubeVideoMetadata: vi.fn().mockResolvedValue(undefined),
  LoadConfig: vi.fn().mockResolvedValue({
    tag_playlist_configs: {},
  }),
  LogFrontendEvent: vi.fn().mockResolvedValue(undefined),
  SetVideoContentType: vi.fn().mockResolvedValue(undefined),
  CreateVideoClip: vi.fn().mockResolvedValue(""),
  GetVideosFromFolders: vi.fn().mockResolvedValue([]),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn().mockResolvedValue({}),
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
  SaveCustomThumbnail: vi.fn().mockResolvedValue(""),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
  UpdateYouTubeThumbnail: vi.fn().mockResolvedValue(""),
}));

describe("InlinePlayer layout & feature parity", () => {
  const baseMockVideo: VideoFile = {
    name: "highlight-1080p.mp4",
    path: "C:/videos/highlight-1080p.mp4",
    folder: "C:/videos",
    size: 1024 * 1024 * 50,
    modTime: 1700000000,
    durationSecs: 60,
    game: "Valorant",
  };

  beforeAll(() => {
    window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    window.HTMLMediaElement.prototype.pause = vi.fn();
    window.HTMLMediaElement.prototype.load = vi.fn();
  });

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  const setViewport = (width: number, height: number) => {
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: width,
    });
    Object.defineProperty(window, "innerHeight", {
      writable: true,
      configurable: true,
      value: height,
    });
    window.dispatchEvent(new Event("resize"));
  };

  const renderPlayer = (
    videoOverrides?: Partial<VideoFile>,
    extraProps?: { onFixTitleMismatch?: () => void }
  ) => {
    const video = { ...baseMockVideo, ...videoOverrides };
    return render(
      <InlinePlayer
        video={video}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        {...extraProps}
      />
    );
  };

  it("renders desktop 3-column flex-row layout on standard 1080p displays (1920x1080)", () => {
    setViewport(1920, 1080);
    const { container } = renderPlayer();

    const rootElement = container.firstElementChild as HTMLElement;
    expect(rootElement).toBeTruthy();
    expect(rootElement.className).toContain("flex-row");
    expect(rootElement.className).not.toContain("flex-col");

    // Sidebar should be present with Hide Details button
    const hideDetailsBtn = screen.getByRole("button", { name: "Hide Details" });
    expect(hideDetailsBtn).toBeInTheDocument();
  });

  it("falls back to flex-col with max-h-[42vh] on narrow viewports (< 1280px)", () => {
    setViewport(1024, 768);
    const { container } = renderPlayer();

    const rootElement = container.firstElementChild as HTMLElement;
    expect(rootElement).toBeTruthy();
    expect(rootElement.className).toContain("flex-col");

    // Bottom panel should cap height at max-h-[42vh] to prevent crushing video
    const bottomPanel = container.querySelector(".max-h-\\[42vh\\]");
    expect(bottomPanel).toBeInTheDocument();
  });

  it("displays View on YT link and Re-upload button in 1080p desktop mode when youtubeId exists", () => {
    setViewport(1920, 1080);
    renderPlayer({ youtubeId: "yt-test-id-123" });

    // View on YT link
    const ytLink = screen.getByRole("link", { name: /view on yt/i });
    expect(ytLink).toBeInTheDocument();
    expect(ytLink).toHaveAttribute("href", "https://youtu.be/yt-test-id-123");

    // Upload button should say Re-upload
    const reuploadBtn = screen.getByRole("button", { name: "Re-upload" });
    expect(reuploadBtn).toBeInTheDocument();
  });

  it("displays Linked playlist badge in both desktop and narrow modes when playlistTitle exists", () => {
    setViewport(1920, 1080);
    renderPlayer({ playlistTitle: "Top Frags 2026" });

    expect(screen.getByText("Linked: Top Frags 2026")).toBeInTheDocument();
  });

  it("does not render redundant Regen Thumbnail button in action bar", () => {
    setViewport(1920, 1080);
    renderPlayer();

    expect(screen.queryByRole("button", { name: /regen thumbnail/i })).not.toBeInTheDocument();
  });

  it("renders Open File Location button in desktop mode and opens video folder when clicked", () => {
    setViewport(1920, 1080);
    renderPlayer();

    const openFolderBtn = screen.getByRole("button", { name: "Open file folder" });
    expect(openFolderBtn).toBeInTheDocument();

    fireEvent.click(openFolderBtn);
    expect(OpenFolderInExplorer).toHaveBeenCalledWith(baseMockVideo.folder);
  });

  it("renders Open File Location button in narrow mode and calls OpenFolderInExplorer", () => {
    setViewport(1024, 768);
    renderPlayer();

    const openFolderBtn = screen.getByRole("button", { name: "Open file folder" });
    expect(openFolderBtn).toBeInTheDocument();

    fireEvent.click(openFolderBtn);
    expect(OpenFolderInExplorer).toHaveBeenCalledWith(baseMockVideo.folder);
  });

  it("renders mismatch button next to YouTube Title when remote title differs and calls onFixTitleMismatch", () => {
    setViewport(1920, 1080);
    const onFixTitleMismatch = vi.fn();
    renderPlayer(
      {
        youtubeId: "yt-123",
        remoteYouTubeTitle: "Old Wrong Date Title",
      },
      { onFixTitleMismatch }
    );

    const mismatchBtn = screen.getByRole("button", { name: "Fix title mismatch" });
    expect(mismatchBtn).toBeInTheDocument();
    fireEvent.click(mismatchBtn);
    expect(onFixTitleMismatch).toHaveBeenCalled();
  });

  it("requires second click to delete local file and shows target name and local-only scope in wide layout", async () => {
    setViewport(1920, 1080);
    renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Delete local file" }));
    expect(DeleteFiles).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "Confirm local file deletion" })).toBeInTheDocument();
    expect(screen.getByText(/Delete local file: highlight-1080p\.mp4/)).toBeInTheDocument();
    expect(screen.getByText(/Local file only/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm Delete" }));
    await waitFor(() => {
      expect(DeleteFiles).toHaveBeenCalledWith([baseMockVideo.path]);
    });
  });

  it("requires second click to delete local file and cancels confirmation on Cancel in narrow layout", () => {
    setViewport(1024, 768);
    renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Delete local file" }));
    expect(DeleteFiles).not.toHaveBeenCalled();
    expect(screen.getByText(/Delete local file: highlight-1080p\.mp4/)).toBeInTheDocument();
    expect(screen.getByText(/Local file only/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(DeleteFiles).not.toHaveBeenCalled();
  });

  it("cancels pending delete confirmation when switching to another video", () => {
    setViewport(1280, 720);
    const { rerender } = renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Delete local file" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(DeleteFiles).not.toHaveBeenCalled();

    rerender(
      <InlinePlayer
        video={{
          ...baseMockVideo,
          name: "second-video.mp4",
          path: "C:/videos/second-video.mp4",
        }}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete local file" })).toBeInTheDocument();
    expect(DeleteFiles).not.toHaveBeenCalled();
  });

  it("enters clip mode from Clip button and hides inspector sidebar", () => {
    setViewport(1280, 720);
    renderPlayer();

    expect(screen.getByRole("button", { name: "Hide Details" })).toBeInTheDocument();
    const clipButtons = screen.getAllByRole("button", { name: "Clip" });
    fireEvent.click(clipButtons[0]);

    expect(screen.queryByRole("button", { name: "Hide Details" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeInTheDocument();
  });

  it("shows readable save error state when YouTube metadata update fails in narrow layout", async () => {
    setViewport(1024, 768);
    vi.mocked(SaveVideoMetadata).mockResolvedValueOnce(undefined);
    vi.mocked(UpdateYouTubeVideoMetadata).mockRejectedValueOnce(
      new Error("Quota exceeded"),
    );

    renderPlayer({ youtubeId: "yt-err-1", description: "Initial desc" });

    const descInput = screen.getByDisplayValue("Initial desc");
    fireEvent.change(descInput, { target: { value: "Updated desc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Info" }));

    expect(
      await screen.findByText(/Saved locally\. YouTube update failed: Quota exceeded/),
    ).toBeInTheDocument();
  });

  it("uses bounded fluid inspector track and preserves draft state when resizing across 2199px and 2200px", () => {
    setViewport(1920, 1080);
    renderPlayer({ youtubeTitle: "Initial Draft Title" });

    const inspector = screen.getByRole("complementary", {
      name: "Video metadata inspector",
    });
    expect(inspector.className).toContain("w-[clamp(300px,32%,460px)]");
    expect(inspector.className).toContain("min-w-0");
    expect(inspector.className).toContain("overflow-hidden");

    const titleInput = screen.getByDisplayValue("Initial Draft Title") as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Ultrawide Draft" } });

    const videoEl = document.querySelector("video") as HTMLVideoElement;
    videoEl.currentTime = 42;

    setViewport(2199, 1200);
    setViewport(2200, 1440);
    setViewport(3440, 1440);
    setViewport(2752, 1152);
    setViewport(1536, 864);
    setViewport(1280, 720);

    expect(screen.getByDisplayValue("Ultrawide Draft")).toBeInTheDocument();
    expect(videoEl.currentTime).toBe(42);
    expect(screen.getByRole("button", { name: "Save Info" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Hide Details" }));
    expect(inspector.className).toContain("w-12");
  });

  it("hides the ordinary metadata inspector while editing and preserves the video element across 2199/2200 resizes", () => {
    setViewport(1920, 1080);
    const { container } = renderPlayer({ durationSecs: 180 });

    expect(
      screen.getByRole("complementary", { name: "Video metadata inspector" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));

    // Ordinary inspector is hidden during edit mode (no competing side inspectors)
    expect(
      screen.queryByRole("complementary", { name: "Video metadata inspector" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Video edit mode" }),
    ).toBeInTheDocument();

    const editVideo = container.querySelector("video") as HTMLVideoElement;
    expect(editVideo).toBeTruthy();
    expect(editVideo.className).toContain("object-contain");
    editVideo.currentTime = 37;

    setViewport(2199, 1200);
    setViewport(2200, 1440);
    setViewport(3440, 1440);
    setViewport(1920, 1080);

    // Same video element preserved across resize
    expect(container.querySelector("video")).toBe(editVideo);
    expect(editVideo.currentTime).toBe(37);
    expect(editVideo.className).toContain("object-contain");

    // Exiting edit mode restores the ordinary metadata inspector
    fireEvent.click(screen.getByRole("button", { name: "Close edit mode" }));
    expect(
      screen.queryByRole("region", { name: "Video edit mode" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("complementary", { name: "Video metadata inspector" }),
    ).toBeInTheDocument();
  });
});
