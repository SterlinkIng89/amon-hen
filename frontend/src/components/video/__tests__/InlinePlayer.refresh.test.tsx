import React from "react";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from "vitest";
import InlinePlayer from "../InlinePlayer";
import type { VideoEditPanelProps } from "../editor/VideoEditPanel";
import type { VideoFile } from "../../../types";
import {
  getCachedThumb,
  setCachedThumb,
  getCachedDuration,
  setCachedDuration,
  getCachedPreview,
  setCachedPreview,
  getCachedCustomThumb,
  setCachedCustomThumb,
} from "../../../hooks/useThumbnailQueue";
import {
  readProgress,
  saveProgress,
} from "../../../utils/playbackProgress";

let capturedEditPanelProps: VideoEditPanelProps | null = null;

vi.mock("../editor/VideoEditPanel", () => ({
  VideoEditPanel: (props: VideoEditPanelProps) => {
    capturedEditPanelProps = props;
    return (
      <section aria-label="Video edit mode" data-testid="mock-edit-panel">
        <span>Editing {props.path}</span>
      </section>
    );
  },
}));

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UploadToYouTube: vi.fn().mockResolvedValue(undefined),
  SaveVideoMetadata: vi.fn().mockResolvedValue(undefined),
  DeleteFiles: vi.fn().mockResolvedValue(undefined),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetOrCreatePlaylist: vi.fn().mockResolvedValue("pl-1"),
  UpdateYouTubeVideoMetadata: vi.fn().mockResolvedValue(undefined),
  LoadConfig: vi.fn().mockResolvedValue({
    tag_playlist_configs: {},
  }),
  LogFrontendEvent: vi.fn().mockResolvedValue(undefined),
  SetVideoContentType: vi.fn().mockResolvedValue(undefined),
  CreateVideoClip: vi.fn().mockResolvedValue("C:/videos/clip.mp4"),
  GetVideosFromFolders: vi.fn().mockResolvedValue([]),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(undefined),
  SaveCustomThumbnail: vi.fn().mockResolvedValue("C:/cache/yt_thumbs/test.jpg"),
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetSteamGameAssets: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../../utils/captureVideoFrame", () => ({
  captureVideoFrameDataUrl: vi.fn().mockReturnValue("data:image/jpeg;base64,mockframe"),
}));

describe("InlinePlayer media release and reload", () => {
  const baseVideo: VideoFile = {
    name: "session-1.mp4",
    path: "C:/videos/session-1.mp4",
    folder: "C:/videos",
    size: 1024 * 1024 * 500,
    modTime: 1700000000,
    durationSecs: 300,
    game: "Hades",
  };

  const pauseSpy = vi.fn();
  const loadSpy = vi.fn();
  const playSpy = vi.fn().mockResolvedValue(undefined);

  beforeAll(() => {
    window.HTMLMediaElement.prototype.play = playSpy;
    window.HTMLMediaElement.prototype.pause = pauseSpy;
    window.HTMLMediaElement.prototype.load = loadSpy;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    capturedEditPanelProps = null;
  });

  afterEach(() => {
    cleanup();
  });

  it("releases media handle without unmounting editor and reloads with revision URL on success", () => {
    const onTagSaved = vi.fn();
    const otherPath = "C:/videos/other-session.mp4";

    setCachedThumb(baseVideo.path, "/cache/thumbs/old.jpg");
    setCachedDuration(baseVideo.path, 300);
    setCachedPreview(baseVideo.path, "/cache/previews/old.jpg");
    setCachedCustomThumb(baseVideo.path, "/cache/yt_thumbs/custom.jpg");
    saveProgress(baseVideo.path, { seconds: 240, duration: 300, completed: false });
    saveProgress(otherPath, { seconds: 50, duration: 200, completed: false });

    const { container } = render(
      <InlinePlayer
        video={baseVideo}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={null}
        onNext={null}
        onTagSaved={onTagSaved}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    expect(screen.getByTestId("mock-edit-panel")).toBeInTheDocument();
    expect(capturedEditPanelProps?.onReleaseMedia).toBeTypeOf("function");
    expect(capturedEditPanelProps?.onReloadMedia).toBeTypeOf("function");

    const videoBefore = container.querySelector("video") as HTMLVideoElement;
    expect(videoBefore.getAttribute("src")).toContain(
      `http://127.0.0.1:8080/stream?path=${encodeURIComponent(baseVideo.path)}`,
    );

    pauseSpy.mockClear();
    loadSpy.mockClear();

    act(() => {
      capturedEditPanelProps?.onReleaseMedia?.();
    });

    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(loadSpy).toHaveBeenCalled();
    expect(screen.getByTestId("mock-edit-panel")).toBeInTheDocument();
    const releasedVideo = container.querySelector("video") as HTMLVideoElement;
    expect(releasedVideo.getAttribute("src")).toBeFalsy();

    act(() => {
      capturedEditPanelProps?.onReloadMedia?.("rev-2", true);
    });

    // Editor stays mounted tied to the same path
    expect(screen.getByTestId("mock-edit-panel")).toBeInTheDocument();

    // Video element remounted with revision-specific URL
    const reloadedVideo = container.querySelector("video") as HTMLVideoElement;
    expect(reloadedVideo).not.toBe(videoBefore);
    expect(reloadedVideo.getAttribute("src")).toBe(
      `http://127.0.0.1:8080/stream?path=${encodeURIComponent(baseVideo.path)}&rev=rev-2`,
    );

    // Derived cache invalidated, custom artwork retained
    expect(getCachedThumb(baseVideo.path)).toBeUndefined();
    expect(getCachedDuration(baseVideo.path)).toBeUndefined();
    expect(getCachedPreview(baseVideo.path)).toBeUndefined();
    expect(getCachedCustomThumb(baseVideo.path)).toBe("/cache/yt_thumbs/custom.jpg");

    // Obsolete resume position cleared for replaced path, other path untouched
    expect(readProgress(baseVideo.path)).toBeNull();
    expect(readProgress(otherPath)).toEqual({
      seconds: 50,
      duration: 200,
      completed: false,
    });

    // Existing rescan callback triggered
    expect(onTagSaved).toHaveBeenCalledTimes(1);
  });

  it("reopens previous source and keeps editor state and caches intact on failed reload", () => {
    const onTagSaved = vi.fn();

    setCachedThumb(baseVideo.path, "/cache/thumbs/keep.jpg");
    setCachedDuration(baseVideo.path, 300);
    setCachedPreview(baseVideo.path, "/cache/previews/keep.jpg");
    saveProgress(baseVideo.path, { seconds: 120, duration: 300, completed: false });

    const { container } = render(
      <InlinePlayer
        video={baseVideo}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={null}
        onNext={null}
        onTagSaved={onTagSaved}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    expect(capturedEditPanelProps?.onReleaseMedia).toBeTypeOf("function");
    expect(capturedEditPanelProps?.onReloadMedia).toBeTypeOf("function");
    const initialSrc = (container.querySelector("video") as HTMLVideoElement).getAttribute("src");

    act(() => {
      capturedEditPanelProps?.onReleaseMedia?.();
    });

    act(() => {
      capturedEditPanelProps?.onReloadMedia?.("rev-failed", false);
    });

    expect(screen.getByTestId("mock-edit-panel")).toBeInTheDocument();
    const reopenedVideo = container.querySelector("video") as HTMLVideoElement;
    expect(reopenedVideo.getAttribute("src")).toBe(initialSrc);

    expect(getCachedThumb(baseVideo.path)).toBe("/cache/thumbs/keep.jpg");
    expect(getCachedDuration(baseVideo.path)).toBe(300);
    expect(getCachedPreview(baseVideo.path)).toBe("/cache/previews/keep.jpg");
    expect(readProgress(baseVideo.path)).toEqual({
      seconds: 120,
      duration: 300,
      completed: false,
    });
    expect(onTagSaved).not.toHaveBeenCalled();
  });
});
