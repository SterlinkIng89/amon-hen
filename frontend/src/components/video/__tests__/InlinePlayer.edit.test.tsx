import React from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from "vitest";
import InlinePlayer from "../InlinePlayer";
import { VideoFile } from "../../../types";
import {
  DeleteFiles,
  SaveVideoMetadata,
  CreateVideoClip,
} from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UploadToYouTube: vi.fn().mockResolvedValue(undefined),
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
  CreateVideoClip: vi.fn().mockResolvedValue("C:/videos/clip.mp4"),
  GetVideosFromFolders: vi.fn().mockResolvedValue([]),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(undefined),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn().mockResolvedValue({}),
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
  SaveCustomThumbnail: vi.fn().mockResolvedValue("C:/cache/yt_thumbs/test.jpg"),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
  UpdateYouTubeThumbnail: vi.fn().mockResolvedValue(""),
}));

vi.mock("../../../utils/captureVideoFrame", () => ({
  captureVideoFrameDataUrl: vi.fn().mockReturnValue("data:image/jpeg;base64,mockframe"),
}));

describe("InlinePlayer edit mode", () => {
  const baseVideo: VideoFile = {
    name: "session-1.mp4",
    path: "C:/videos/session-1.mp4",
    folder: "C:/videos",
    size: 1024 * 1024 * 500,
    modTime: 1700000000,
    durationSecs: 7200,
    game: "Hades",
  };

  beforeAll(() => {
    window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    window.HTMLMediaElement.prototype.pause = vi.fn();
    window.HTMLMediaElement.prototype.load = vi.fn();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const setupPlayer = (props?: Partial<React.ComponentProps<typeof InlinePlayer>>) => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const onAddToQueue = vi.fn();

    const utils = render(
      <InlinePlayer
        video={baseVideo}
        streamPort={8080}
        onAddToQueue={onAddToQueue}
        onPrev={onPrev}
        onNext={onNext}
        {...props}
      />,
    );

    const videoEl = utils.container.querySelector("video") as HTMLVideoElement;
    let currentTime = 2700;
    if (videoEl) {
      Object.defineProperty(videoEl, "currentTime", {
        get: () => currentTime,
        set: (v: number) => {
          currentTime = v;
        },
        configurable: true,
      });
      Object.defineProperty(videoEl, "duration", {
        get: () => props?.video?.durationSecs ?? baseVideo.durationSecs ?? 0,
        configurable: true,
      });
      fireEvent.loadedMetadata(videoEl);
    }

    return {
      ...utils,
      videoEl,
      onPrev,
      onNext,
      onAddToQueue,
      getTime: () => currentTime,
      setTime: (s: number) => {
        currentTime = s;
      },
    };
  };

  it("shows Edit button beside Clip only when duration is known", () => {
    const { unmount } = setupPlayer({
      video: { ...baseVideo, durationSecs: 0 },
    });
    expect(screen.queryByRole("button", { name: /^Edit$/i })).not.toBeInTheDocument();
    unmount();

    setupPlayer();
    const editBtn = screen.getByRole("button", { name: /^Edit$/i });
    expect(editBtn).toBeInTheDocument();
    expect(editBtn.previousElementSibling).toHaveTextContent("Clip");
  });

  it("suspends player keys, autoplay next, clip controls, and never calls DeleteFiles while editing", async () => {
    localStorage.setItem("player_autoplay", "true");
    const { container, onNext } = setupPlayer();

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));

    // Re-attach mock timing properties to the active video element in edit mode
    const activeVideo = container.querySelector("video") as HTMLVideoElement;
    let activeTime = 2700;
    Object.defineProperty(activeVideo, "currentTime", {
      get: () => activeTime,
      set: (v: number) => {
        activeTime = v;
      },
      configurable: true,
    });
    Object.defineProperty(activeVideo, "duration", {
      get: () => baseVideo.durationSecs ?? 0,
      configurable: true,
    });

    // Edit panel visible, Clip control suspended
    expect(screen.getByRole("region", { name: "Video edit mode" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Clip$/i })).not.toBeInTheDocument();

    // Ended event does not trigger autoplay next while editing
    fireEvent.ended(activeVideo);
    expect(onNext).not.toHaveBeenCalled();

    // Split at 45m and 75m, remove middle -> Delete never calls DeleteFiles
    fireEvent.keyDown(document, { key: "s" });
    activeTime = 4500;
    fireEvent.timeUpdate(activeVideo);
    fireEvent.keyDown(document, { key: "s" });

    const segments = screen.getAllByTestId("timeline-segment");
    fireEvent.doubleClick(segments[1]);
    fireEvent.keyDown(document, { key: "Delete" });

    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");
    expect(DeleteFiles).not.toHaveBeenCalled();

    // Ordinary player nav shortcut Shift+ArrowRight does not trigger onNext
    fireEvent.keyDown(document, { key: "ArrowRight", shiftKey: true });
    expect(onNext).not.toHaveBeenCalled();

    // Exit edit mode via discard dialog
    fireEvent.click(screen.getByRole("button", { name: "Close edit mode" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard edits" }));

    // Normal controls restored
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Video edit mode" })).not.toBeInTheDocument();
      const editBtn = screen.getByRole("button", { name: /^Edit$/i });
      expect(editBtn).toBeInTheDocument();
      expect(editBtn.previousElementSibling).toHaveTextContent("Clip");
    });

    // Normal player nav shortcut works again
    fireEvent.keyDown(document, { key: "ArrowRight", shiftKey: true });
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("suspends metadata auto-save while editing and supports repeated open/close", () => {
    const { rerender } = setupPlayer();

    // Open and close cleanly multiple times
    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    fireEvent.click(screen.getByRole("button", { name: "Close edit mode" }));
    expect(screen.queryByRole("region", { name: "Video edit mode" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    expect(screen.getByRole("region", { name: "Video edit mode" })).toBeInTheDocument();

    // Switch video while editing -> metadata write suspended
    vi.mocked(SaveVideoMetadata).mockClear();
    rerender(
      <InlinePlayer
        video={{ ...baseVideo, path: "C:/videos/session-2.mp4", name: "session-2.mp4" }}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
      />,
    );
    expect(SaveVideoMetadata).not.toHaveBeenCalled();
  });

  it("prompts for confirmation when switching videos with dirty edits", () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { container, rerender } = setupPlayer();

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    const activeVideo = container.querySelector("video") as HTMLVideoElement;
    let activeTime = 2700;
    Object.defineProperty(activeVideo, "currentTime", {
      get: () => activeTime,
      set: (v: number) => {
        activeTime = v;
      },
      configurable: true,
    });
    Object.defineProperty(activeVideo, "duration", {
      get: () => baseVideo.durationSecs ?? 0,
      configurable: true,
    });
    fireEvent.keyDown(document, { key: "s" });

    rerender(
      <InlinePlayer
        video={{ ...baseVideo, path: "C:/videos/session-2.mp4", name: "session-2.mp4" }}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(confirmSpy).toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Video edit mode" })).not.toBeInTheDocument();
  });

  it("keeps Clip mode saving separate clips via CreateVideoClip", async () => {
    setupPlayer();
    const editBtn = screen.getByRole("button", { name: /^Edit$/i });
    const clipBtn = editBtn.previousElementSibling as HTMLButtonElement;
    fireEvent.click(clipBtn);
    const saveClipBtn = screen.getByRole("button", { name: /Save Clip/i });
    fireEvent.click(saveClipBtn);

    await waitFor(() => {
      expect(CreateVideoClip).toHaveBeenCalled();
    });
  });
});
