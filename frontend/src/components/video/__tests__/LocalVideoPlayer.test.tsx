import { createRef } from "react";
import { render, fireEvent, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import {
  LocalVideoPlayer,
  PLAYER_STORAGE_KEYS,
  type LocalVideoPlayerProps,
} from "../LocalVideoPlayer";

describe("LocalVideoPlayer", () => {
  beforeAll(() => {
    window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    window.HTMLMediaElement.prototype.pause = vi.fn();
    window.HTMLMediaElement.prototype.load = vi.fn();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const createDefaultProps = (
    overrides: Partial<LocalVideoPlayerProps> = {},
  ): LocalVideoPlayerProps => ({
    videoRef: createRef<HTMLVideoElement | null>(),
    src: "http://127.0.0.1:8080/stream?path=C%3A%2Fvideos%2Fclip.mp4",
    videoKey: "C:/videos/clip.mp4",
    title: "Test Clip",
    playbackRate: 1,
    loop: false,
    clipMode: false,
    isWide: false,
    onEnded: vi.fn(),
    onDurationChange: vi.fn(),
    ...overrides,
  });

  it("renders a video element accessible via videoRef with src, crossOrigin, and loop", () => {
    const props = createDefaultProps({ loop: true });
    const { container } = render(<LocalVideoPlayer {...props} />);

    const videoEl = props.videoRef.current;
    expect(videoEl).toBeInstanceOf(HTMLVideoElement);
    expect(container.querySelector("video")).toBe(videoEl);
    expect(videoEl?.getAttribute("src")).toBe(props.src);
    expect(videoEl?.getAttribute("crossorigin")).toBe("anonymous");
    expect(videoEl?.loop).toBe(true);
    expect(videoEl?.playsInline).toBe(true);
  });

  it("disables loop on the video element when clipMode is true", () => {
    const props = createDefaultProps({ loop: true, clipMode: true });
    render(<LocalVideoPlayer {...props} />);

    expect(props.videoRef.current?.loop).toBe(false);
  });

  it("restores saved volume, muted, and playbackRate on mount and when videoKey changes", () => {
    localStorage.setItem(PLAYER_STORAGE_KEYS.volume, "0.45");
    localStorage.setItem(PLAYER_STORAGE_KEYS.muted, "true");

    const props = createDefaultProps({ playbackRate: 1.5 });
    const { rerender } = render(<LocalVideoPlayer {...props} />);

    const videoEl = props.videoRef.current as HTMLVideoElement;
    expect(videoEl.volume).toBeCloseTo(0.45);
    expect(videoEl.muted).toBe(true);
    expect(videoEl.playbackRate).toBe(1.5);
    expect(videoEl.defaultPlaybackRate).toBe(1.5);
    expect(videoEl.load).toHaveBeenCalledTimes(1);
    expect(videoEl.play).toHaveBeenCalledTimes(1);

    // Update storage and switch to a new videoKey
    localStorage.setItem(PLAYER_STORAGE_KEYS.volume, "0.8");
    localStorage.setItem(PLAYER_STORAGE_KEYS.muted, "false");

    rerender(
      <LocalVideoPlayer
        {...props}
        src="http://127.0.0.1:8080/stream?path=C%3A%2Fvideos%2Fnext.mp4"
        videoKey="C:/videos/next.mp4"
        playbackRate={2}
      />,
    );

    const nextVideoEl = props.videoRef.current as HTMLVideoElement;
    expect(nextVideoEl.volume).toBeCloseTo(0.8);
    expect(nextVideoEl.muted).toBe(false);
    expect(nextVideoEl.playbackRate).toBe(2);
    expect(nextVideoEl.defaultPlaybackRate).toBe(2);
    expect(window.HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(2);
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);
  });

  it("persists volume and muted to localStorage on volumechange", () => {
    const props = createDefaultProps();
    render(<LocalVideoPlayer {...props} />);

    const videoEl = props.videoRef.current as HTMLVideoElement;
    videoEl.volume = 0.25;
    videoEl.muted = true;
    fireEvent(videoEl, new Event("volumechange"));

    expect(localStorage.getItem(PLAYER_STORAGE_KEYS.volume)).toBe("0.25");
    expect(localStorage.getItem(PLAYER_STORAGE_KEYS.muted)).toBe("true");
  });

  it("fires onDurationChange on loadedmetadata and durationchange, re-applies playbackRate, and fires onEnded", () => {
    const onDurationChange = vi.fn();
    const onEnded = vi.fn();
    const props = createDefaultProps({
      playbackRate: 1.25,
      onDurationChange,
      onEnded,
    });
    render(<LocalVideoPlayer {...props} />);

    const videoEl = props.videoRef.current as HTMLVideoElement;
    Object.defineProperty(videoEl, "duration", {
      get: () => 95.5,
      configurable: true,
    });
    videoEl.playbackRate = 1;

    fireEvent(videoEl, new Event("loadedmetadata"));
    expect(videoEl.playbackRate).toBe(1.25);
    expect(videoEl.defaultPlaybackRate).toBe(1.25);
    expect(onDurationChange).toHaveBeenCalledWith(95.5);

    fireEvent(videoEl, new Event("durationchange"));
    expect(onDurationChange).toHaveBeenCalledTimes(2);

    fireEvent(videoEl, new Event("ended"));
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it("renders VideoSkin when clipMode is false and hides skin + toggles play/pause on click when clipMode is true", () => {
    const props = createDefaultProps({ clipMode: false });
    const { rerender } = render(<LocalVideoPlayer {...props} />);

    expect(screen.getByTestId("local-video-skin")).toBeInTheDocument();

    rerender(<LocalVideoPlayer {...props} clipMode={true} />);
    expect(screen.queryByTestId("local-video-skin")).not.toBeInTheDocument();

    const videoEl = props.videoRef.current as HTMLVideoElement;
    let paused = true;
    Object.defineProperty(videoEl, "paused", {
      get: () => paused,
      configurable: true,
    });

    vi.mocked(videoEl.play).mockClear();
    vi.mocked(videoEl.pause).mockClear();

    fireEvent.click(videoEl);
    expect(videoEl.play).toHaveBeenCalledTimes(1);

    paused = false;
    fireEvent.click(videoEl);
    expect(videoEl.pause).toHaveBeenCalledTimes(1);
  });
});
