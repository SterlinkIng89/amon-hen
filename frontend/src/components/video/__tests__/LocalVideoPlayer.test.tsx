import { createRef } from "react";
import { render, fireEvent, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from "vitest";
import {
  LocalVideoPlayer,
  PLAYER_STORAGE_KEYS,
  type LocalVideoPlayerProps,
} from "../LocalVideoPlayer";
import { readProgress, saveProgress } from "../../../utils/playbackProgress";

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

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const setVideoDuration = (el: HTMLVideoElement, duration: number): void => {
    Object.defineProperty(el, "duration", {
      get: () => duration,
      configurable: true,
    });
  };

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

  it("seeks once on loadedmetadata for active key and skips completed or stale progress", () => {
    saveProgress("C:/videos/resume.mp4", {
      seconds: 37.5,
      duration: 120,
      completed: false,
    });

    const props = createDefaultProps({ videoKey: "C:/videos/resume.mp4" });
    const { rerender } = render(<LocalVideoPlayer {...props} />);

    const videoEl = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(videoEl, 120);
    videoEl.currentTime = 0;

    fireEvent(videoEl, new Event("loadedmetadata"));
    expect(videoEl.currentTime).toBe(37.5);

    // Subsequent loadedmetadata must not seek again.
    videoEl.currentTime = 50;
    fireEvent(videoEl, new Event("loadedmetadata"));
    expect(videoEl.currentTime).toBe(50);

    // Completed video stays at zero.
    saveProgress("C:/videos/done.mp4", {
      seconds: 90,
      duration: 120,
      completed: true,
    });
    rerender(<LocalVideoPlayer {...props} videoKey="C:/videos/done.mp4" />);
    const doneEl = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(doneEl, 120);
    doneEl.currentTime = 0;
    fireEvent(doneEl, new Event("loadedmetadata"));
    expect(doneEl.currentTime).toBe(0);

    // Stale beyond-duration record does not seek or throw.
    saveProgress("C:/videos/stale.mp4", {
      seconds: 150,
      duration: 200,
      completed: false,
    });
    rerender(<LocalVideoPlayer {...props} videoKey="C:/videos/stale.mp4" />);
    const staleEl = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(staleEl, 100);
    staleEl.currentTime = 0;
    expect(() => fireEvent(staleEl, new Event("loadedmetadata"))).not.toThrow();
    expect(staleEl.currentTime).toBe(0);
  });

  it("throttles timeupdate writes to 5 seconds and flushes immediately on pause", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));

    const props = createDefaultProps({ videoKey: "C:/videos/throttle.mp4" });
    render(<LocalVideoPlayer {...props} />);
    const videoEl = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(videoEl, 300);

    videoEl.currentTime = 10;
    fireEvent(videoEl, new Event("timeupdate"));
    expect(readProgress("C:/videos/throttle.mp4")?.seconds).toBe(10);

    // Within 5s window: ignored.
    vi.advanceTimersByTime(4999);
    videoEl.currentTime = 15;
    fireEvent(videoEl, new Event("timeupdate"));
    expect(readProgress("C:/videos/throttle.mp4")?.seconds).toBe(10);

    // At 5s boundary: saved.
    vi.advanceTimersByTime(1);
    videoEl.currentTime = 16;
    fireEvent(videoEl, new Event("timeupdate"));
    expect(readProgress("C:/videos/throttle.mp4")?.seconds).toBe(16);

    // Pause flushes immediately even inside throttle window.
    vi.advanceTimersByTime(1000);
    videoEl.currentTime = 17.25;
    fireEvent(videoEl, new Event("pause"));
    expect(readProgress("C:/videos/throttle.mp4")?.seconds).toBe(17.25);
  });

  it("flushes A on switch to B, ignores delayed events from A, and restores A when reopened", () => {
    const props = createDefaultProps({
      videoKey: "C:/videos/a.mp4",
      src: "http://127.0.0.1:8080/stream?path=a.mp4",
    });
    const { rerender, unmount } = render(<LocalVideoPlayer {...props} />);

    const videoA = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(videoA, 200);
    videoA.currentTime = 64;

    // Switch A -> B: A should be flushed using videoA and key A.
    rerender(
      <LocalVideoPlayer
        {...props}
        videoKey="C:/videos/b.mp4"
        src="http://127.0.0.1:8080/stream?path=b.mp4"
      />,
    );
    expect(readProgress("C:/videos/a.mp4")).toEqual({
      seconds: 64,
      duration: 200,
      completed: false,
    });

    const videoB = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(videoB, 180);
    videoB.currentTime = 22;

    // Delayed events on old element A must not overwrite B or A.
    videoA.currentTime = 199;
    fireEvent(videoA, new Event("pause"));
    fireEvent(videoA, new Event("timeupdate"));
    expect(readProgress("C:/videos/a.mp4")?.seconds).toBe(64);
    expect(readProgress("C:/videos/b.mp4")).toBeNull();

    // Reopen A: restores 64s and flushes B's 22s.
    rerender(
      <LocalVideoPlayer
        {...props}
        videoKey="C:/videos/a.mp4"
        src="http://127.0.0.1:8080/stream?path=a.mp4"
      />,
    );
    expect(readProgress("C:/videos/b.mp4")).toEqual({
      seconds: 22,
      duration: 180,
      completed: false,
    });

    const reopenedA = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(reopenedA, 200);
    reopenedA.currentTime = 0;
    fireEvent(reopenedA, new Event("loadedmetadata"));
    expect(reopenedA.currentTime).toBe(64);

    // Unmount flushes latest position.
    reopenedA.currentTime = 88;
    unmount();
    expect(readProgress("C:/videos/a.mp4")?.seconds).toBe(88);
  });

  it("marks progress completed before calling onEnded and does not overwrite on teardown", () => {
    let completedBeforeCallback = false;
    const onEnded = vi.fn(() => {
      completedBeforeCallback =
        readProgress("C:/videos/ending.mp4")?.completed === true;
    });

    const props = createDefaultProps({
      videoKey: "C:/videos/ending.mp4",
      onEnded,
    });
    const { unmount } = render(<LocalVideoPlayer {...props} />);
    const videoEl = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(videoEl, 120);
    videoEl.currentTime = 120;

    fireEvent(videoEl, new Event("ended"));
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(completedBeforeCallback).toBe(true);

    unmount();
    expect(readProgress("C:/videos/ending.mp4")).toEqual({
      seconds: 0,
      duration: 120,
      completed: true,
    });
  });

  it("never restores or writes progress when clipMode is true", () => {
    saveProgress("C:/videos/clip-edit.mp4", {
      seconds: 45,
      duration: 120,
      completed: false,
    });

    const props = createDefaultProps({
      videoKey: "C:/videos/clip-edit.mp4",
      clipMode: true,
    });
    const { unmount } = render(<LocalVideoPlayer {...props} />);
    const videoEl = props.videoRef.current as HTMLVideoElement;
    setVideoDuration(videoEl, 120);
    videoEl.currentTime = 0;

    fireEvent(videoEl, new Event("loadedmetadata"));
    expect(videoEl.currentTime).toBe(0);

    videoEl.currentTime = 77;
    fireEvent(videoEl, new Event("timeupdate"));
    fireEvent(videoEl, new Event("pause"));
    fireEvent(videoEl, new Event("ended"));
    unmount();

    expect(readProgress("C:/videos/clip-edit.mp4")).toEqual({
      seconds: 45,
      duration: 120,
      completed: false,
    });
  });

  it("constrains letterboxing and uses object-contain for both wide and clip modes", () => {
    const props = createDefaultProps({ isWide: true, clipMode: false });
    const { container, rerender } = render(<LocalVideoPlayer {...props} />);

    const playerRoot = container.querySelector("[data-local-video-player]") as HTMLElement;
    expect(playerRoot.className).toContain("w-full");
    expect(playerRoot.className).toContain("h-full");
    expect(playerRoot.className).toContain("min-w-0");
    expect(playerRoot.className).toContain("min-h-0");
    expect(playerRoot.className).toContain("overflow-hidden");
    expect(playerRoot.className).toContain("bg-black");

    const skinWrapper = screen.getByTestId("local-video-skin");
    expect(skinWrapper.className).toContain("overflow-hidden");
    expect(skinWrapper.className).toContain("min-w-0");

    const videoEl = props.videoRef.current as HTMLVideoElement;
    expect(videoEl.className).toContain("object-contain");
    expect(videoEl.className).toContain("max-w-full");

    rerender(<LocalVideoPlayer {...props} clipMode={true} />);
    const clipVideoEl = props.videoRef.current as HTMLVideoElement;
    expect(clipVideoEl.className).toContain("object-contain");
    expect(clipVideoEl.className).toContain("max-w-full");
    expect(clipVideoEl.className).toContain("max-h-full");
  });
});
