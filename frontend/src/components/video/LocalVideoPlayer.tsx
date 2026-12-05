import { useEffect, useRef, type RefObject } from "react";
import { Video, VideoPlayer, VideoSkin } from "@videojs/react/video";
import "@videojs/react/video/skin.css";
import { useWailsFullscreen } from "../../hooks/useWailsFullscreen";
import type { PlaybackSpeed } from "../../utils/playerKeys";

export interface LocalVideoPlayerProps {
  readonly videoRef: RefObject<HTMLVideoElement | null>;
  readonly src: string;
  readonly videoKey: string;
  readonly title: string;
  readonly playbackRate: PlaybackSpeed;
  readonly loop: boolean;
  readonly clipMode: boolean;
  readonly isWide: boolean;
  readonly onEnded: () => void;
  readonly onDurationChange: (duration: number) => void;
  readonly onLog?: (message: string) => void;
}

export const PLAYER_STORAGE_KEYS = {
  volume: "player_volume",
  muted: "player_muted",
} as const;

function applyPlaybackRate(el: HTMLVideoElement, rate: PlaybackSpeed): void {
  el.playbackRate = rate;
  el.defaultPlaybackRate = rate;
}

function restoreVolumeAndMute(el: HTMLVideoElement): void {
  const savedVolume = localStorage.getItem(PLAYER_STORAGE_KEYS.volume);
  const savedMuted = localStorage.getItem(PLAYER_STORAGE_KEYS.muted);

  if (savedVolume !== null) {
    const parsedVolume = Number.parseFloat(savedVolume);
    if (Number.isFinite(parsedVolume)) {
      el.volume = parsedVolume;
    }
  }
  if (savedMuted !== null) {
    el.muted = savedMuted === "true";
  }
}

/**
 * Local video player built on Video.js v10 (`@videojs/react`) with persisted
 * volume/mute state, playback rate syncing, clip-mode chrome toggling, and
 * Wails v2 container fullscreen handling.
 */
export function LocalVideoPlayer({
  videoRef,
  src,
  videoKey,
  title,
  playbackRate,
  loop,
  clipMode,
  isWide,
  onEnded,
  onDurationChange,
  onLog,
}: LocalVideoPlayerProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  useWailsFullscreen(containerRef, onLog);

  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    restoreVolumeAndMute(el);
    applyPlaybackRate(el, playbackRateRef.current);
    el.load();
    el.play().catch(() => {});
  }, [videoKey, videoRef]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    applyPlaybackRate(el, playbackRate);
  }, [playbackRate, clipMode, videoRef]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const handleVolumeChange = (): void => {
      localStorage.setItem(PLAYER_STORAGE_KEYS.volume, String(el.volume));
      localStorage.setItem(PLAYER_STORAGE_KEYS.muted, String(el.muted));
    };

    el.addEventListener("volumechange", handleVolumeChange);
    return () => {
      el.removeEventListener("volumechange", handleVolumeChange);
    };
  }, [videoRef, clipMode, videoKey]);

  const heightConstraintClass = isWide || clipMode ? "max-h-full" : "max-h-[75vh]";
  const videoClassName = `w-full h-full object-contain outline-none ${
    clipMode ? "cursor-pointer" : ""
  } ${heightConstraintClass}`;

  const videoElement = (
    <Video
      ref={videoRef as RefObject<HTMLVideoElement>}
      key={videoKey}
      src={src}
      crossOrigin="anonymous"
      className={videoClassName}
      autoPlay
      playsInline
      loop={loop && !clipMode}
      onEnded={onEnded}
      onClick={() => {
        if (!clipMode || !videoRef.current) return;
        if (videoRef.current.paused) {
          videoRef.current.play().catch(() => {});
        } else {
          videoRef.current.pause();
        }
      }}
      onLoadedMetadata={() => {
        const el = videoRef.current;
        if (!el) return;
        applyPlaybackRate(el, playbackRate);
        onDurationChange(el.duration);
      }}
      onDurationChange={() => {
        const el = videoRef.current;
        if (!el) return;
        onDurationChange(el.duration);
      }}
    />
  );

  return (
    <div
      ref={containerRef}
      data-local-video-player
      className="w-full h-full flex items-center justify-center"
    >
      {clipMode ? (
        videoElement
      ) : (
        <div data-testid="local-video-skin" className="w-full h-full">
          <VideoPlayer title={title}>
            <VideoSkin>{videoElement}</VideoSkin>
          </VideoPlayer>
        </div>
      )}
    </div>
  );
}
