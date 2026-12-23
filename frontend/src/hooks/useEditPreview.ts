import { useCallback, useEffect, useRef, useState } from "react";
import {
  keptRanges,
  type EditPlan,
  type EditRange,
} from "../utils/videoEdits";

const AUDITION_PAD_MS = 5_000;
const FALLBACK_POLL_MS = 50;

type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: unknown) => void,
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

interface ActiveSession {
  readonly video: VideoWithFrameCallback;
  readonly ranges: readonly EditRange[];
  pendingSeekMs: number | null;
  vfcId: number | null;
  rafId: number | null;
  timerId: ReturnType<typeof setTimeout> | null;
  cleanup: () => void;
}

export interface UseEditPreviewResult {
  readonly playing: boolean;
  readonly preview: () => void;
  readonly audition: (cut: EditRange) => void;
  readonly stop: () => void;
}

export function editedTimeAt(plan: EditPlan, sourceMs: number): number {
  const kept = keptRanges(plan);
  const clamped = Math.max(0, Math.min(plan.durationMs, sourceMs));
  let elapsed = 0;
  for (const r of kept) {
    if (r.startMs >= clamped) break;
    elapsed += Math.min(r.endMs, clamped) - r.startMs;
  }
  return elapsed;
}

function buildAuditionRanges(
  kept: readonly EditRange[],
  cut: EditRange,
  padMs: number,
): EditRange[] {
  const before: EditRange[] = [];
  let remainingBefore = padMs;
  for (let i = kept.length - 1; i >= 0 && remainingBefore > 0; i--) {
    const r = kept[i];
    if (r.startMs >= cut.startMs) continue;
    const sliceEnd = Math.min(r.endMs, cut.startMs);
    if (sliceEnd <= r.startMs) continue;
    const take = Math.min(remainingBefore, sliceEnd - r.startMs);
    before.unshift({ startMs: sliceEnd - take, endMs: sliceEnd });
    remainingBefore -= take;
  }

  const after: EditRange[] = [];
  let remainingAfter = padMs;
  for (let i = 0; i < kept.length && remainingAfter > 0; i++) {
    const r = kept[i];
    if (r.endMs <= cut.endMs) continue;
    const sliceStart = Math.max(r.startMs, cut.endMs);
    if (r.endMs <= sliceStart) continue;
    const take = Math.min(remainingAfter, r.endMs - sliceStart);
    after.push({ startMs: sliceStart, endMs: sliceStart + take });
    remainingAfter -= take;
  }

  return [...before, ...after];
}

function findCurrentOrNextRange(
  ranges: readonly EditRange[],
  currentMs: number,
): { inside: EditRange | null; next: EditRange | null } {
  for (const r of ranges) {
    if (currentMs >= r.startMs && currentMs < r.endMs) {
      return { inside: r, next: null };
    }
    if (r.startMs > currentMs) {
      return { inside: null, next: r };
    }
  }
  return { inside: null, next: null };
}

function clearScheduledChecks(session: ActiveSession): void {
  if (
    session.vfcId !== null &&
    typeof session.video.cancelVideoFrameCallback === "function"
  ) {
    session.video.cancelVideoFrameCallback(session.vfcId);
  }
  session.vfcId = null;

  if (session.rafId !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(session.rafId);
  }
  session.rafId = null;

  if (session.timerId !== null) {
    clearTimeout(session.timerId);
  }
  session.timerId = null;
}

export function useEditPreview(
  ref: React.RefObject<HTMLVideoElement | null>,
  plan: EditPlan,
): UseEditPreviewResult {
  const [playing, setPlaying] = useState(false);
  const sessionRef = useRef<ActiveSession | null>(null);
  const mountedRef = useRef(true);
  const planRef = useRef(plan);
  planRef.current = plan;

  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (!session) {
      if (mountedRef.current) {
        setPlaying(false);
      }
      return;
    }
    sessionRef.current = null;
    session.pendingSeekMs = null;
    clearScheduledChecks(session);
    session.cleanup();
    session.video.pause();
    if (mountedRef.current) {
      setPlaying(false);
    }
  }, []);

  const startSession = useCallback(
    (ranges: readonly EditRange[], initialSeekMs: number | null) => {
      const el = ref.current as VideoWithFrameCallback | null;
      if (!el || ranges.length === 0) return;

      stop();

      const session: ActiveSession = {
        video: el,
        ranges,
        pendingSeekMs: null,
        vfcId: null,
        rafId: null,
        timerId: null,
        cleanup: () => {},
      };

      const seekTo = (targetMs: number) => {
        session.pendingSeekMs = targetMs;
        el.currentTime = targetMs / 1000;
      };

      const scheduleNext = (activeRange: EditRange | null) => {
        if (sessionRef.current !== session) return;
        clearScheduledChecks(session);

        if (activeRange) {
          const currentMs = Number.isFinite(el.currentTime)
            ? el.currentTime * 1000
            : activeRange.startMs;
          const rate =
            Number.isFinite(el.playbackRate) && el.playbackRate > 0
              ? el.playbackRate
              : 1;
          const remainingWallMs = Math.max(
            0,
            Math.ceil((activeRange.endMs - currentMs) / rate),
          );
          session.timerId = setTimeout(
            () => {
              session.timerId = null;
              checkPosition();
            },
            remainingWallMs > 0 ? remainingWallMs : FALLBACK_POLL_MS,
          );
        }

        if (typeof el.requestVideoFrameCallback === "function") {
          session.vfcId = el.requestVideoFrameCallback(() => {
            session.vfcId = null;
            checkPosition();
          });
        } else if (typeof requestAnimationFrame === "function") {
          session.rafId = requestAnimationFrame(() => {
            session.rafId = null;
            checkPosition();
          });
        }
      };

      const checkPosition = () => {
        if (sessionRef.current !== session) return;
        if (session.pendingSeekMs !== null) return;
        if (!Number.isFinite(el.currentTime)) return;

        const currentMs = el.currentTime * 1000;
        const { inside, next } = findCurrentOrNextRange(
          session.ranges,
          currentMs,
        );

        if (inside) {
          scheduleNext(inside);
          return;
        }

        if (next) {
          seekTo(next.startMs);
          scheduleNext(null);
          return;
        }

        stop();
      };

      const handleSeeked = () => {
        if (sessionRef.current !== session) return;
        session.pendingSeekMs = null;
        checkPosition();
      };

      const handleEnded = () => {
        if (sessionRef.current !== session) return;
        stop();
      };

      const handlePause = () => {
        if (sessionRef.current !== session) return;
        if (session.pendingSeekMs !== null) return;
        stop();
      };

      el.addEventListener("timeupdate", checkPosition);
      el.addEventListener("seeked", handleSeeked);
      el.addEventListener("ratechange", checkPosition);
      el.addEventListener("ended", handleEnded);
      el.addEventListener("pause", handlePause);

      session.cleanup = () => {
        el.removeEventListener("timeupdate", checkPosition);
        el.removeEventListener("seeked", handleSeeked);
        el.removeEventListener("ratechange", checkPosition);
        el.removeEventListener("ended", handleEnded);
        el.removeEventListener("pause", handlePause);
      };

      sessionRef.current = session;
      if (mountedRef.current) {
        setPlaying(true);
      }

      if (initialSeekMs !== null) {
        seekTo(initialSeekMs);
      }

      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {});
      }

      const currentMs = Number.isFinite(el.currentTime)
        ? el.currentTime * 1000
        : 0;
      const { inside } = findCurrentOrNextRange(ranges, currentMs);
      scheduleNext(inside);
    },
    [ref, stop],
  );

  const preview = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const ranges = keptRanges(planRef.current);
    if (ranges.length === 0) return;

    const currentMs = Number.isFinite(el.currentTime)
      ? el.currentTime * 1000
      : 0;
    const { inside, next } = findCurrentOrNextRange(ranges, currentMs);
    const initialSeekMs = inside
      ? null
      : next
        ? next.startMs
        : ranges[0].startMs;

    startSession(ranges, initialSeekMs);
  }, [ref, startSession]);

  const audition = useCallback(
    (cut: EditRange) => {
      const kept = keptRanges(planRef.current);
      const ranges = buildAuditionRanges(kept, cut, AUDITION_PAD_MS);
      if (ranges.length === 0) return;
      startSession(ranges, ranges[0].startMs);
    },
    [startSession],
  );

  const prevPlanRef = useRef(plan);
  useEffect(() => {
    if (prevPlanRef.current !== plan) {
      prevPlanRef.current = plan;
      stop();
    }
  }, [plan, stop]);

  useEffect(() => {
    const session = sessionRef.current;
    if (session && session.video !== ref.current) {
      stop();
    }
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stop();
    };
  }, [stop]);

  return { playing, preview, audition, stop };
}
