import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Focus,
  GripVertical,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Plus,
  Scissors,
  SkipBack,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { formatDuration, formatTimeWithSubseconds, computeInitialClipRange } from "../../utils/videoUtils";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

interface ClipTimelineSelectorProps {
  readonly videoRef: React.RefObject<HTMLVideoElement | null>;
  readonly videoName?: string;
  readonly duration: number;
  readonly anchorTime?: number;
  readonly defaultTitle: string;
  readonly isSaving: boolean;
  readonly onClipSave: (startSec: number, endSec: number, title: string) => void;
  readonly onCancel: () => void;
}

function clampViewWindow(
  centerTime: number,
  windowDuration: number,
  totalDuration: number
): { start: number; end: number } {
  const dur = Math.max(10, Math.min(totalDuration, windowDuration));
  let start = Math.max(0, centerTime - dur / 2);
  let end = Math.min(totalDuration, start + dur);
  if (end === totalDuration) {
    start = Math.max(0, totalDuration - dur);
  }
  return { start, end };
}

export function ClipTimelineSelector({
  videoRef,
  videoName,
  duration,
  anchorTime,
  defaultTitle,
  isSaving,
  onClipSave,
  onCancel,
}: ClipTimelineSelectorProps) {
  const safeDuration = Math.max(duration, 0.1);
  const resolvedAnchor = anchorTime ?? videoRef.current?.currentTime ?? 0;
  const initialRange = computeInitialClipRange(resolvedAnchor, safeDuration);

  const [inPoint, setInPoint] = useState<number>(() => initialRange.inPoint);
  const [outPoint, setOutPoint] = useState<number>(() => initialRange.outPoint);
  const [currentTime, setCurrentTime] = useState<number>(() => initialRange.inPoint);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [title, setTitle] = useState<string>(defaultTitle);
  const [draggingHandle, setDraggingHandle] = useState<"in" | "out" | null>(null);

  const [viewWindow, setViewWindow] = useState<{ start: number; end: number }>(() => {
    if (safeDuration > 120) {
      const center = (initialRange.inPoint + initialRange.outPoint) / 2;
      const initialSpan = Math.max(60, initialRange.outPoint - initialRange.inPoint + 60);
      return clampViewWindow(center, initialSpan, safeDuration);
    }
    return { start: 0, end: safeDuration };
  });

  const hasUserEditedRange = useRef(false);
  const trackRef = useRef<HTMLDivElement>(null);

  const viewDuration = Math.max(1, viewWindow.end - viewWindow.start);
  const isZoomed = viewDuration < safeDuration - 0.5;

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.currentTime = initialRange.inPoint;
      if (video.paused) {
        video.play().catch(() => {});
      }
    }
  }, []);

  useEffect(() => {
    if (duration > 0 && !hasUserEditedRange.current) {
      const range = computeInitialClipRange(resolvedAnchor, duration);
      setInPoint(range.inPoint);
      setOutPoint(range.outPoint);
      if (duration > 120) {
        const center = (range.inPoint + range.outPoint) / 2;
        const initialSpan = Math.max(60, range.outPoint - range.inPoint + 60);
        setViewWindow(clampViewWindow(center, initialSpan, duration));
      } else {
        setViewWindow({ start: 0, end: duration });
      }
    }
  }, [duration, resolvedAnchor]);

  useEffect(() => {
    setTitle(defaultTitle);
  }, [defaultTitle]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleTimeUpdate = () => {
      const curr = video.currentTime;
      setCurrentTime(curr);

      if (!video.paused && curr >= outPoint) {
        video.currentTime = inPoint;
      }
    };

    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => setIsPlaying(false);

    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("play", handlePlay);
    video.addEventListener("pause", handlePause);

    return () => {
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("play", handlePlay);
      video.removeEventListener("pause", handlePause);
    };
  }, [videoRef, inPoint, outPoint]);

  const setStartAtPlayhead = useCallback(() => {
    const video = videoRef.current;
    const playhead = video ? video.currentTime : currentTime;
    hasUserEditedRange.current = true;
    setInPoint(Math.max(0, Math.min(playhead, outPoint - 1)));
  }, [videoRef, currentTime, outPoint]);

  const setEndAtPlayhead = useCallback(() => {
    const video = videoRef.current;
    const playhead = video ? video.currentTime : currentTime;
    hasUserEditedRange.current = true;
    setOutPoint(Math.min(safeDuration, Math.max(playhead, inPoint + 1)));
  }, [videoRef, currentTime, inPoint, safeDuration]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT") {
        return;
      }

      const video = videoRef.current;
      const playhead = video ? video.currentTime : currentTime;

      if (e.key === "[" || e.key === "i" || e.key === "I") {
        e.preventDefault();
        setStartAtPlayhead();
      } else if (e.key === "]" || e.key === "o" || e.key === "O") {
        e.preventDefault();
        setEndAtPlayhead();
      } else if (e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        if (video) {
          if (video.paused) {
            if (video.currentTime < inPoint || video.currentTime >= outPoint) {
              video.currentTime = inPoint;
            }
            video.play().catch(() => {});
          } else {
            video.pause();
          }
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const step = e.shiftKey ? 5 : e.altKey ? 0.1 : 1;
        const target = Math.max(0, playhead - step);
        if (video) video.currentTime = target;
        setCurrentTime(target);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.shiftKey ? 5 : e.altKey ? 0.1 : 1;
        const target = Math.min(safeDuration, playhead + step);
        if (video) video.currentTime = target;
        setCurrentTime(target);
      } else if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    videoRef,
    currentTime,
    inPoint,
    outPoint,
    safeDuration,
    onCancel,
    setStartAtPlayhead,
    setEndAtPlayhead,
  ]);

  const getTimeFromPointer = useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track) return 0;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return viewWindow.start;
      const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return viewWindow.start + fraction * viewDuration;
    },
    [viewWindow.start, viewDuration]
  );

  useEffect(() => {
    if (!draggingHandle) return;

    const handlePointerMove = (e: PointerEvent) => {
      hasUserEditedRange.current = true;
      const time = getTimeFromPointer(e.clientX);
      if (draggingHandle === "in") {
        const clampedIn = Math.max(0, Math.min(time, outPoint - 1));
        setInPoint(clampedIn);
        if (videoRef.current) {
          videoRef.current.currentTime = clampedIn;
        }
        // Auto-pan view if dragged past edges
        if (clampedIn < viewWindow.start) {
          const shift = viewWindow.start - clampedIn + 5;
          setViewWindow((prev) => ({
            start: Math.max(0, prev.start - shift),
            end: Math.max(0, prev.start - shift) + viewDuration,
          }));
        }
      } else {
        const clampedOut = Math.min(safeDuration, Math.max(time, inPoint + 1));
        setOutPoint(clampedOut);
        if (videoRef.current) {
          videoRef.current.currentTime = clampedOut;
        }
        // Auto-pan view if dragged past edges
        if (clampedOut > viewWindow.end) {
          const shift = clampedOut - viewWindow.end + 5;
          setViewWindow((prev) => ({
            start: Math.min(safeDuration - viewDuration, prev.start + shift),
            end: Math.min(safeDuration, prev.end + shift),
          }));
        }
      }
    };

    const handlePointerUp = () => {
      setDraggingHandle(null);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [draggingHandle, inPoint, outPoint, safeDuration, getTimeFromPointer, videoRef, viewWindow, viewDuration]);

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.dataset.handle) return;

    const time = getTimeFromPointer(e.clientX);
    if (videoRef.current) {
      videoRef.current.currentTime = time;
      setCurrentTime(time);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (safeDuration <= 30) return;
    e.preventDefault();
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const fraction = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const mouseTime = viewWindow.start + fraction * viewDuration;

    const factor = e.deltaY < 0 ? 0.75 : 1.35;
    setViewWindow((prev) => {
      const curDur = prev.end - prev.start;
      const newDur = Math.max(10, Math.min(safeDuration, curDur * factor));
      let s = Math.max(0, mouseTime - fraction * newDur);
      let endVal = Math.min(safeDuration, s + newDur);
      if (endVal === safeDuration) s = Math.max(0, safeDuration - newDur);
      return { start: s, end: endVal };
    });
  };

  const zoomIn = () => {
    setViewWindow((prev) => {
      const curDur = prev.end - prev.start;
      if (curDur <= 10) return prev;
      return clampViewWindow((inPoint + outPoint) / 2, curDur * 0.65, safeDuration);
    });
  };

  const zoomOut = () => {
    setViewWindow((prev) => {
      const curDur = prev.end - prev.start;
      if (curDur >= safeDuration) return prev;
      return clampViewWindow((prev.start + prev.end) / 2, curDur * 1.5, safeDuration);
    });
  };

  const focusClip = () => {
    const clipDur = outPoint - inPoint;
    const targetDur = Math.max(60, clipDur * 2.5);
    setViewWindow(clampViewWindow((inPoint + outPoint) / 2, targetDur, safeDuration));
  };

  const fitFull = () => {
    setViewWindow({ start: 0, end: safeDuration });
  };

  const handleOverviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const fraction = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetTime = fraction * safeDuration;
    setViewWindow((prev) => clampViewWindow(targetTime, prev.end - prev.start, safeDuration));
  };

  const togglePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (video.currentTime < inPoint || video.currentTime >= outPoint) {
        video.currentTime = inPoint;
      }
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const rewindToStart = () => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = inPoint;
    setCurrentTime(inPoint);
    if (video.paused) {
      video.play().catch(() => {});
    }
  };

  const clipDuration = Math.max(0, outPoint - inPoint);

  // Position mappings relative to viewWindow
  const toPercent = (t: number) => ((t - viewWindow.start) / viewDuration) * 100;
  const inPercent = toPercent(inPoint);
  const outPercent = toPercent(outPoint);
  const currentPercent = toPercent(currentTime);

  const clipLeftPercent = Math.max(0, Math.min(100, inPercent));
  const clipRightPercent = Math.max(0, Math.min(100, outPercent));
  const clipVisibleWidth = Math.max(0, clipRightPercent - clipLeftPercent);

  // Overview map percentages (0 to 100% of full video)
  const overviewClipLeft = (inPoint / safeDuration) * 100;
  const overviewClipWidth = Math.max(0.5, (clipDuration / safeDuration) * 100);
  const overviewWindowLeft = (viewWindow.start / safeDuration) * 100;
  const overviewWindowWidth = Math.min(100 - overviewWindowLeft, (viewDuration / safeDuration) * 100);
  const overviewPlayheadLeft = (currentTime / safeDuration) * 100;

  const handleSaveClick = () => {
    if (isSaving || clipDuration < 1) return;
    onClipSave(inPoint, outPoint, title.trim());
  };

  return (
    <div className="w-full min-w-0 overflow-hidden bg-surface border-t border-border-subtle px-5 py-3 flex flex-col gap-3 shrink-0 text-text-primary select-none z-20">
      {/* Top Header: Badge, source title, In/Out/Duration stats, and Zoom Controls */}
      <div className="flex items-center justify-between gap-3 flex-wrap text-xs">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="bg-accent/15 text-accent border border-border-accent font-medium px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 text-xs shrink-0">
            <Scissors size={iconSizes.metadata} aria-hidden="true" />
            Clip Mode
          </span>
          {videoName && (
            <span
              className="text-text-secondary font-medium text-xs truncate min-w-0 max-w-[200px] md:max-w-[280px] xl:max-w-[360px]"
              title={videoName}
            >
              {videoName}
            </span>
          )}
          <span className="text-text-secondary text-xs hidden xl:inline-flex items-center gap-1.5 border-l border-border-subtle pl-2.5 shrink-0 whitespace-nowrap">
            <span>Keys:</span>
            <kbd className="px-1 py-0.5 bg-elevated border border-border-subtle rounded-sm font-mono text-text-primary">[</kbd>
            <span>Start -</span>
            <kbd className="px-1 py-0.5 bg-elevated border border-border-subtle rounded-sm font-mono text-text-primary">]</kbd>
            <span>End -</span>
            <kbd className="px-1 py-0.5 bg-elevated border border-border-subtle rounded-sm font-mono text-text-primary">&larr;/&rarr;</kbd>
            <span>Seek -</span>
            <kbd className="px-1 py-0.5 bg-elevated border border-border-subtle rounded-sm font-mono text-text-primary">Space</kbd>
            <span>Play</span>
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0 tabular-nums text-xs">
          {/* Zoom controls */}
          {safeDuration > 30 && (
            <div className="flex items-center gap-1 bg-elevated border border-border-subtle rounded-md p-0.5 mr-1">
              <Tooltip label="Zoom out">
                <button
                  type="button"
                  onClick={zoomOut}
                  disabled={!isZoomed}
                  aria-label="Zoom out"
                  className="btn btn-sm btn-ghost w-7 px-0 border-transparent bg-transparent"
                >
                  <ZoomOut size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
              <Tooltip label="Zoom in to selection">
                <button
                  type="button"
                  onClick={focusClip}
                  aria-label="Focus clip"
                  className={`btn btn-sm ${isZoomed ? "bg-accent/15 text-accent border-border-accent hover:enabled:bg-accent/25" : "btn-ghost border-transparent bg-transparent"}`}
                >
                  <Focus size={iconSizes.metadata} aria-hidden="true" />
                  <span>Focus Clip</span>
                </button>
              </Tooltip>
              <Tooltip label="Fit full timeline">
                <button
                  type="button"
                  onClick={fitFull}
                  aria-label="Fit full timeline"
                  className={`btn btn-sm ${!isZoomed ? "bg-card text-text-primary border-border-medium" : "btn-ghost border-transparent bg-transparent"}`}
                >
                  <Maximize2 size={iconSizes.metadata} aria-hidden="true" />
                  <span>Full</span>
                </button>
              </Tooltip>
              <Tooltip label="Zoom in">
                <button
                  type="button"
                  onClick={zoomIn}
                  disabled={viewDuration <= 10}
                  aria-label="Zoom in"
                  className="btn btn-sm btn-ghost w-7 px-0 border-transparent bg-transparent"
                >
                  <ZoomIn size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          )}

          <div className="bg-elevated px-2.5 py-1 rounded-sm border border-border-subtle flex items-center gap-1.5">
            <span className="text-text-secondary font-medium">Start:</span>
            <span className="text-text-primary font-medium">{formatTimeWithSubseconds(inPoint)}</span>
          </div>
          <div className="bg-elevated px-2.5 py-1 rounded-sm border border-border-subtle flex items-center gap-1.5">
            <span className="text-text-secondary font-medium">End:</span>
            <span className="text-text-primary font-medium">{formatTimeWithSubseconds(outPoint)}</span>
          </div>
          <div className="bg-accent/15 px-2.5 py-1 rounded-sm border border-border-accent flex items-center gap-1.5">
            <span className="text-text-primary font-medium">Duration:</span>
            <span className="text-accent font-semibold">{formatDuration(clipDuration)}</span>
          </div>
        </div>
      </div>

      {/* Mini-map Full Timeline Overview Bar */}
      {safeDuration > 60 && (
        <div className="flex flex-col gap-1 px-1">
          <div
            onClick={handleOverviewClick}
            className="relative h-2 bg-elevated hover:bg-card rounded-full cursor-pointer overflow-hidden border border-border-subtle transition-colors duration-150 motion-reduce:transition-none"
            title="Full Video Overview - Click to jump window"
          >
            {/* Full clip region in overview */}
            <div
              className="absolute top-0 bottom-0 bg-accent/80 rounded-full pointer-events-none"
              style={{
                left: `${overviewClipLeft}%`,
                width: `${overviewClipWidth}%`,
              }}
            />
            {/* Viewport window highlight */}
            {isZoomed && (
              <div
                className="absolute top-0 bottom-0 bg-foreground/25 border border-foreground/70 rounded-full pointer-events-none"
                style={{
                  left: `${overviewWindowLeft}%`,
                  width: `${overviewWindowWidth}%`,
                }}
              />
            )}
            {/* Playhead in overview */}
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-foreground rounded-full pointer-events-none -translate-x-1/2"
              style={{ left: `${overviewPlayheadLeft}%` }}
            />
          </div>
          <div className="flex justify-between items-center text-xs text-text-secondary px-0.5 tabular-nums">
            <span>0:00</span>
            <span>{formatDuration(safeDuration)} (Full)</span>
          </div>
        </div>
      )}

      {/* Main Detailed Scrubber Track */}
      <div className="relative pt-1 pb-1 px-2">
        <div
          ref={trackRef}
          onClick={handleTrackClick}
          onWheel={handleWheel}
          className="relative h-12 bg-base rounded-md border border-border-medium cursor-pointer flex items-center overflow-visible select-none"
        >
          {/* Shaded unselected left */}
          {clipLeftPercent > 0 && (
            <div
              className="absolute top-0 bottom-0 left-0 bg-base/80 rounded-l-md pointer-events-none"
              style={{ width: `${clipLeftPercent}%` }}
            />
          )}

          {/* Active clip highlighted region */}
          {clipVisibleWidth > 0 && (
            <div
              className="absolute top-0 bottom-0 bg-accent/20 border-y-2 border-accent pointer-events-none"
              style={{
                left: `${clipLeftPercent}%`,
                width: `${clipVisibleWidth}%`,
              }}
            />
          )}

          {/* Shaded unselected right */}
          {clipRightPercent < 100 && (
            <div
              className="absolute top-0 bottom-0 right-0 bg-base/80 rounded-r-md pointer-events-none"
              style={{ width: `${100 - clipRightPercent}%` }}
            />
          )}

          {/* Current playhead indicator needle */}
          {currentPercent >= 0 && currentPercent <= 100 && (
            <div
              data-testid="clip-playhead"
              className="absolute top-0 bottom-0 w-0.5 bg-foreground pointer-events-none z-30"
              style={{ left: `${currentPercent}%` }}
            >
              <div className="w-2.5 h-2.5 bg-foreground border border-base rounded-sm -translate-x-[4px] -translate-y-1.5" />
            </div>
          )}

          {/* Left in-point handle */}
          {inPercent >= -2 && inPercent <= 102 && (
            <div
              data-handle="in"
              onPointerDown={(e) => {
                e.stopPropagation();
                setDraggingHandle("in");
              }}
              aria-label={`Start marker: ${formatTimeWithSubseconds(inPoint)}`}
              className="absolute -top-1 -bottom-1 w-6 -translate-x-1/2 bg-accent hover:bg-accent-hover text-accent-foreground border border-accent-foreground/25 cursor-ew-resize flex flex-col items-center justify-center rounded-l-md z-40 transition-colors duration-150 motion-reduce:transition-none group touch-none"
              style={{ left: `${Math.max(0, Math.min(100, inPercent))}%` }}
              title={`Start Marker: ${formatTimeWithSubseconds(inPoint)} (drag or press [)`}
            >
              <GripVertical size={iconSizes.metadata} aria-hidden="true" />

              {draggingHandle === "in" && (
                <div className="absolute -top-8 left-1/2 -translate-x-1/2 bg-elevated text-text-primary border border-accent px-1.5 py-0.5 rounded-sm text-xs font-mono tabular-nums whitespace-nowrap pointer-events-none">
                  {formatTimeWithSubseconds(inPoint)}
                </div>
              )}
            </div>
          )}

          {/* Right out-point handle */}
          {outPercent >= -2 && outPercent <= 102 && (
            <div
              data-handle="out"
              onPointerDown={(e) => {
                e.stopPropagation();
                setDraggingHandle("out");
              }}
              aria-label={`End marker: ${formatTimeWithSubseconds(outPoint)}`}
              className="absolute -top-1 -bottom-1 w-6 -translate-x-1/2 bg-accent hover:bg-accent-hover text-accent-foreground border border-accent-foreground/25 cursor-ew-resize flex flex-col items-center justify-center rounded-r-md z-40 transition-colors duration-150 motion-reduce:transition-none group touch-none"
              style={{ left: `${Math.max(0, Math.min(100, outPercent))}%` }}
              title={`End Marker: ${formatTimeWithSubseconds(outPoint)} (drag or press ])`}
            >
              <GripVertical size={iconSizes.metadata} aria-hidden="true" />

              {draggingHandle === "out" && (
                <div className="absolute -top-8 left-1/2 -translate-x-1/2 bg-elevated text-text-primary border border-accent px-1.5 py-0.5 rounded-sm text-xs font-mono tabular-nums whitespace-nowrap pointer-events-none">
                  {formatTimeWithSubseconds(outPoint)}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Timeline time marks below track */}
        <div className="flex justify-between items-center text-xs text-text-secondary mt-1.5 px-1 tabular-nums">
          <span>{formatTimeWithSubseconds(viewWindow.start)}</span>
          <span className="text-text-primary font-medium">{formatTimeWithSubseconds(currentTime)}</span>
          <span>{formatTimeWithSubseconds(viewWindow.end)}</span>
        </div>
      </div>

      {/* Bottom bar: Play/Pause/Rewind/Trim + Clip Title Input + Action Buttons */}
      <div className="flex items-center gap-2.5 flex-wrap pt-0.5">
        <div className="flex items-center gap-1.5 shrink-0">
          <Tooltip label={isPlaying ? "Pause preview (Space)" : "Play clip range (Space)"}>
            <button
              type="button"
              onClick={togglePlayPause}
              aria-label={isPlaying ? "Pause preview" : "Play clip range"}
              className="btn btn-secondary w-8 px-0"
            >
              {isPlaying ? (
                <Pause size={iconSizes.navigation} aria-hidden="true" />
              ) : (
                <Play size={iconSizes.navigation} aria-hidden="true" />
              )}
            </button>
          </Tooltip>

          <Tooltip label="Replay from clip start">
            <button
              type="button"
              onClick={rewindToStart}
              aria-label="Replay from clip start"
              className="btn btn-ghost w-8 px-0"
            >
              <SkipBack size={iconSizes.navigation} aria-hidden="true" />
            </button>
          </Tooltip>

          <div className="flex items-center gap-1 border-l border-border-subtle pl-1.5 ml-0.5">
            <Tooltip label="Set start marker ([)">
              <button
                type="button"
                onClick={setStartAtPlayhead}
                aria-label="Set start marker"
                className="btn btn-sm btn-ghost w-7 px-0"
              >
                <ArrowLeftToLine size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip label="Set end marker (])">
              <button
                type="button"
                onClick={setEndAtPlayhead}
                aria-label="Set end marker"
                className="btn btn-sm btn-ghost w-7 px-0"
              >
                <ArrowRightToLine size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="flex-1 min-w-[200px] flex items-center gap-2 bg-elevated border border-border-subtle rounded-md px-3 py-1.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-ring transition-colors duration-150 motion-reduce:transition-none">
          <label htmlFor="clip-title" className="text-xs text-text-secondary shrink-0 font-medium">
            Clip Name:
          </label>
          <input
            id="clip-title"
            type="text"
            className="flex-1 min-w-0 bg-transparent text-xs text-text-primary placeholder:text-text-muted outline-none"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSaveClick();
            }}
            placeholder="Name your clip..."
            disabled={isSaving}
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="btn btn-secondary"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleSaveClick}
            disabled={isSaving || clipDuration < 1}
            className="btn btn-primary"
          >
            {isSaving ? (
              <>
                <Loader2 size={iconSizes.action} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                <span>Creating Clip...</span>
              </>
            ) : (
              <>
                <Plus size={iconSizes.action} aria-hidden="true" />
                <span>Save Clip</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
