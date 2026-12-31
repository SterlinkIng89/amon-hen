import React, { StrictMode } from "react";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from "vitest";
import InlinePlayer from "../InlinePlayer";
import type { VideoEditPanelProps } from "../editor/VideoEditPanel";
import type { VideoFile } from "../../../types";
import { EventsEmit } from "../../../../wailsjs/runtime/runtime";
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
        {props.mediaSlot}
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
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsEmit: vi.fn(),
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

describe("InlinePlayer analysis playback lease signaling", () => {
  const baseVideo: VideoFile = {
    name: "session-1.mp4",
    path: "C:/videos/session-1.mp4",
    folder: "C:/videos",
    size: 1024 * 1024 * 500,
    modTime: 1700000000,
    durationSecs: 300,
    game: "Hades",
  };

  const mockedEventsEmit = vi.mocked(EventsEmit);

  beforeAll(() => {
    window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    window.HTMLMediaElement.prototype.pause = vi.fn();
    window.HTMLMediaElement.prototype.load = vi.fn();
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    localStorage.clear();
    capturedEditPanelProps = null;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("emits opaque lease on playing, heartbeats every 5s, and avoids duplicate timers on seek/ratechange", () => {
    const { container, unmount } = render(
      <InlinePlayer
        video={baseVideo}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={null}
        onNext={null}
      />,
    );

    const videoEl = container.querySelector("video") as HTMLVideoElement;
    act(() => {
      fireEvent(videoEl, new Event("playing"));
    });

    expect(mockedEventsEmit).toHaveBeenCalledTimes(1);
    const [eventName, leaseId, active] = mockedEventsEmit.mock.calls[0];
    expect(eventName).toBe("analysis:playback");
    expect(active).toBe(true);
    expect(typeof leaseId).toBe("string");
    expect(leaseId).not.toContain(baseVideo.path);
    expect(leaseId).not.toContain("session-1");
    expect(leaseId).toMatch(/^[A-Za-z0-9._:-]+$/);

    act(() => {
      fireEvent(videoEl, new Event("seeked"));
      fireEvent(videoEl, new Event("ratechange"));
      fireEvent(videoEl, new Event("playing"));
    });
    expect(mockedEventsEmit).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(mockedEventsEmit).toHaveBeenCalledTimes(2);
    expect(mockedEventsEmit).toHaveBeenLastCalledWith("analysis:playback", leaseId, true);

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(mockedEventsEmit).toHaveBeenCalledTimes(3);
    expect(mockedEventsEmit).toHaveBeenLastCalledWith("analysis:playback", leaseId, true);

    unmount();
    expect(mockedEventsEmit).toHaveBeenCalledTimes(4);
    expect(mockedEventsEmit).toHaveBeenLastCalledWith("analysis:playback", leaseId, false);

    // No heartbeats leak after unmount.
    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(mockedEventsEmit).toHaveBeenCalledTimes(4);
  });

  it("releases lease on pause, ended, emptied, and error", () => {
    const { container } = render(
      <InlinePlayer
        video={baseVideo}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={null}
        onNext={null}
      />,
    );

    const videoEl = container.querySelector("video") as HTMLVideoElement;
    for (const stopEvent of ["pause", "ended", "emptied", "error"]) {
      mockedEventsEmit.mockClear();
      act(() => {
        fireEvent(videoEl, new Event("playing"));
      });
      const leaseId = mockedEventsEmit.mock.calls[0][1];
      act(() => {
        fireEvent(videoEl, new Event(stopEvent));
      });
      expect(mockedEventsEmit).toHaveBeenLastCalledWith("analysis:playback", leaseId, false);

      const callsAfterStop = mockedEventsEmit.mock.calls.length;
      act(() => {
        vi.advanceTimersByTime(10000);
      });
      expect(mockedEventsEmit).toHaveBeenCalledTimes(callsAfterStop);
    }
  });

  it("rotates lease id on media release/reload and handles StrictMode remount cleanly", () => {
    const { container, unmount } = render(
      <StrictMode>
        <InlinePlayer
          video={baseVideo}
          streamPort={8080}
          onAddToQueue={vi.fn()}
          onPrev={null}
          onNext={null}
        />
      </StrictMode>,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    const firstVideo = container.querySelector("video") as HTMLVideoElement;
    mockedEventsEmit.mockClear();

    act(() => {
      fireEvent(firstVideo, new Event("playing"));
    });
    const firstLeaseId = mockedEventsEmit.mock.calls[0][1];

    act(() => {
      capturedEditPanelProps?.onReleaseMedia?.();
    });
    expect(mockedEventsEmit).toHaveBeenLastCalledWith("analysis:playback", firstLeaseId, false);

    act(() => {
      capturedEditPanelProps?.onReloadMedia?.("rev-9", true);
    });
    const secondVideo = container.querySelector("video") as HTMLVideoElement;
    expect(secondVideo).not.toBe(firstVideo);

    act(() => {
      fireEvent(secondVideo, new Event("playing"));
    });
    const secondCall = mockedEventsEmit.mock.calls[mockedEventsEmit.mock.calls.length - 1];
    expect(secondCall[0]).toBe("analysis:playback");
    expect(secondCall[2]).toBe(true);
    expect(secondCall[1]).not.toBe(firstLeaseId);

    unmount();
    expect(mockedEventsEmit).toHaveBeenLastCalledWith("analysis:playback", secondCall[1], false);
  });

  it("signals playback while auto-repeat is enabled", () => {
    localStorage.setItem("player_autorepeat", "true");
    const { container } = render(
      <InlinePlayer
        video={baseVideo}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={null}
        onNext={null}
      />,
    );

    const videoEl = container.querySelector("video") as HTMLVideoElement;
    act(() => {
      fireEvent(videoEl, new Event("playing"));
    });
    const leaseId = mockedEventsEmit.mock.calls[0][1];

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(mockedEventsEmit).toHaveBeenLastCalledWith("analysis:playback", leaseId, true);
  });
});
