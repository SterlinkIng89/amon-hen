import { useEffect, useRef, type RefObject } from "react";
import { Video, VideoPlayer, VideoSkin } from "@videojs/react/video";
import "@videojs/react/video/skin.css";
import { useWailsFullscreen } from "../../hooks/useWailsFullscreen";
import { readProgress, saveProgress } from "../../utils/playbackProgress";
import type { PlaybackSpeed } from "../../utils/playerKeys";

export interface LocalVideoPlayerProps {
  readonly videoRef: RefObject<HTMLVideoElement | null>;
  readonly src: string;
  readonly videoKey: string;
  readonly progressKey?: string;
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

const PROGRESS_SAVE_THROTTLE_MS = 5000;

function persistElementProgress(
  el: HTMLVideoElement,
  key: string,
  completed: boolean,
): boolean {
  const duration = el.duration;
  if (!Number.isFinite(duration) || duration <= 0) return false;

  const seconds = completed ? 0 : el.currentTime;
  if (!Number.isFinite(seconds)) return false;

  saveProgress(key, { seconds, duration, completed });
  return true;
}

function tryRestoreProgress(el: HTMLVideoElement, key: string): void {
  const duration = el.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;

  const saved = readProgress(key);
  if (!saved || saved.completed || saved.seconds <= 0 || saved.seconds >= duration) {
    return;
  }

  try {
    el.currentTime = saved.seconds;
  } catch {
    // Ignore seek failures for unsupported or stale positions.
  }
}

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
  progressKey,
  title,
  playbackRate,
  loop,
  clipMode,
  isWide,
  onEnded,
  onDurationChange,
  onLog,
}: LocalVideoPlayerProps): JSX.Element {
  const effectiveProgressKey = progressKey ?? videoKey;
  const containerRef = useRef<HTMLDivElement>(null);
  useWailsFullscreen(containerRef, onLog);

  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;

  const activeSessionRef = useRef<{
    el: HTMLVideoElement;
    key: string;
    ended: boolean;
  } | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !src) return;

    restoreVolumeAndMute(el);
    applyPlaybackRate(el, playbackRateRef.current);
    el.load();
    el.play().catch(() => {});
  }, [videoKey, src, videoRef]);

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

  useEffect(() => {
    const el = videoRef.current;
    if (!el || clipMode || !src) {
      activeSessionRef.current = null;
      return;
    }

    const session = { el, key: effectiveProgressKey, ended: false };
    activeSessionRef.current = session;

    let isActive = true;
    let hasSeeked = false;
    let lastWriteAt = -Infinity;

    const handleLoadedMetadata = (): void => {
      if (!isActive || hasSeeked || videoRef.current !== el) return;
      hasSeeked = true;
      tryRestoreProgress(el, session.key);
    };

    const handleTimeUpdate = (): void => {
      if (!isActive || session.ended || videoRef.current !== el) return;
      const now = Date.now();
      if (now - lastWriteAt < PROGRESS_SAVE_THROTTLE_MS) return;
      if (persistElementProgress(el, session.key, false)) {
        lastWriteAt = now;
      }
    };

    const handlePause = (): void => {
      if (!isActive || session.ended || el.ended || videoRef.current !== el) return;
      persistElementProgress(el, session.key, false);
    };

    el.addEventListener("loadedmetadata", handleLoadedMetadata);
    el.addEventListener("timeupdate", handleTimeUpdate);
    el.addEventListener("pause", handlePause);

    return () => {
      isActive = false;
      el.removeEventListener("loadedmetadata", handleLoadedMetadata);
      el.removeEventListener("timeupdate", handleTimeUpdate);
      el.removeEventListener("pause", handlePause);
      if (activeSessionRef.current === session) {
        activeSessionRef.current = null;
      }
      if (!session.ended) {
        persistElementProgress(el, session.key, el.ended);
      }
    };
  }, [videoKey, effectiveProgressKey, clipMode, src, videoRef]);

  const heightConstraintClass = isWide || clipMode ? "max-h-full" : "max-h-[75vh]";
  const videoClassName = `w-full h-full max-w-full object-contain outline-none ${
    clipMode ? "cursor-pointer" : ""
  } ${heightConstraintClass}`;

  const videoElement = (
    <Video
      ref={videoRef as RefObject<HTMLVideoElement>}
      key={videoKey}
      src={src || undefined}
      crossOrigin="anonymous"
      className={videoClassName}
      autoPlay
      playsInline
      loop={loop && !clipMode}
      onEnded={() => {
        if (!clipMode) {
          const session = activeSessionRef.current;
          if (session && session.key === effectiveProgressKey) {
            session.ended = true;
            persistElementProgress(session.el, session.key, true);
          } else if (videoRef.current) {
            persistElementProgress(videoRef.current, effectiveProgressKey, true);
          }
        }
        onEnded();
      }}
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
      className="w-full h-full min-w-0 min-h-0 flex items-center justify-center overflow-hidden bg-black"
    >
      {clipMode ? (
        videoElement
      ) : (
        <div
          data-testid="local-video-skin"
          className="w-full h-full min-w-0 min-h-0 flex items-center justify-center overflow-hidden"
        >
          <VideoPlayer title={title}>
            <VideoSkin>{videoElement}</VideoSkin>
          </VideoPlayer>
        </div>
      )}
    </div>
  );
}
