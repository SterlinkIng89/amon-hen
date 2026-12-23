import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useEditPreview, editedTimeAt } from "../useEditPreview";
import type { EditPlan } from "../../utils/videoEdits";

const TWO_HOURS_MS = 7_200_000;
const MIN_45_MS = 45 * 60 * 1000;
const MIN_75_MS = 75 * 60 * 1000;

interface MockVideoControl {
  ref: React.RefObject<HTMLVideoElement | null>;
  el: HTMLVideoElement;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  getTime: () => number;
  setTime: (sec: number) => void;
  setRate: (rate: number) => void;
  completeSeek: () => void;
  isPaused: () => boolean;
}

function createMockVideo(
  initialSec = 0,
  durationSec = 7200,
): MockVideoControl {
  let currentTime = initialSec;
  let paused = true;
  let playbackRate = 1;
  const play = vi.fn().mockImplementation(async () => {
    paused = false;
  });
  const pause = vi.fn().mockImplementation(() => {
    paused = true;
  });

  const el = document.createElement("video");
  Object.defineProperty(el, "currentTime", {
    get: () => currentTime,
    set: (v: number) => {
      currentTime = v;
    },
    configurable: true,
  });
  Object.defineProperty(el, "duration", {
    get: () => durationSec,
    configurable: true,
  });
  Object.defineProperty(el, "paused", {
    get: () => paused,
    configurable: true,
  });
  Object.defineProperty(el, "playbackRate", {
    get: () => playbackRate,
    set: (r: number) => {
      playbackRate = r;
    },
    configurable: true,
  });
  el.play = play;
  el.pause = pause;

  const ref: React.RefObject<HTMLVideoElement | null> = { current: el };
  return {
    ref,
    el,
    play,
    pause,
    getTime: () => currentTime,
    setTime: (s: number) => {
      currentTime = s;
    },
    setRate: (r: number) => {
      playbackRate = r;
      el.dispatchEvent(new Event("ratechange"));
    },
    completeSeek: () => {
      el.dispatchEvent(new Event("seeked"));
    },
    isPaused: () => paused,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("editedTimeAt", () => {
  it("computes elapsed edited time across a removed middle range", () => {
    const plan: EditPlan = {
      durationMs: TWO_HOURS_MS,
      splits: [MIN_45_MS, MIN_75_MS],
      removed: [{ startMs: MIN_45_MS, endMs: MIN_75_MS }],
    };

    expect(editedTimeAt(plan, 0)).toBe(0);
    expect(editedTimeAt(plan, MIN_45_MS)).toBe(MIN_45_MS);
    expect(editedTimeAt(plan, 60 * 60 * 1000)).toBe(MIN_45_MS);
    expect(editedTimeAt(plan, MIN_75_MS)).toBe(MIN_45_MS);
    expect(editedTimeAt(plan, 80 * 60 * 1000)).toBe(50 * 60 * 1000);
    expect(editedTimeAt(plan, TWO_HOURS_MS)).toBe(90 * 60 * 1000);
  });
});

describe("useEditPreview", () => {
  it("skips 45:00 to 1:15:00 in the two-hour example and pauses at end of kept footage", () => {
    const mock = createMockVideo(44 * 60, TWO_HOURS_MS / 1000);
    const plan: EditPlan = {
      durationMs: TWO_HOURS_MS,
      splits: [MIN_45_MS, MIN_75_MS],
      removed: [{ startMs: MIN_45_MS, endMs: MIN_75_MS }],
    };

    const { result } = renderHook(() => useEditPreview(mock.ref, plan));

    act(() => {
      result.current.preview();
    });
    expect(result.current.playing).toBe(true);
    expect(mock.play).toHaveBeenCalledTimes(1);

    // Reach cut start (45:00) -> jump to 1:15:00
    act(() => {
      mock.setTime(MIN_45_MS / 1000);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.getTime()).toBe(MIN_75_MS / 1000);

    // Complete seek so pending seek clears
    act(() => {
      mock.completeSeek();
    });

    // Reach end of last kept range (2:00:00) -> pause and exit preview
    act(() => {
      mock.setTime(TWO_HOURS_MS / 1000);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.pause).toHaveBeenCalled();
    expect(result.current.playing).toBe(false);
  });

  it("plays normally when there are no removed cuts (unreviewed or kept plan)", () => {
    const mock = createMockVideo(10, 120);
    const plan: EditPlan = {
      durationMs: 120_000,
      splits: [30_000, 60_000],
      removed: [],
    };

    const { result } = renderHook(() => useEditPreview(mock.ref, plan));

    act(() => {
      result.current.preview();
    });
    expect(result.current.playing).toBe(true);

    // Crossing split points does not seek
    act(() => {
      mock.setTime(30);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.getTime()).toBe(30);

    act(() => {
      mock.setTime(60);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.getTime()).toBe(60);
    expect(result.current.playing).toBe(true);
  });

  it("skips leading exclusion, trailing exclusion, and consecutive exclusions", () => {
    const mock = createMockVideo(0, 100);
    const plan: EditPlan = {
      durationMs: 100_000,
      splits: [10_000, 30_000, 40_000, 50_000, 90_000],
      removed: [
        { startMs: 0, endMs: 10_000 },
        { startMs: 30_000, endMs: 40_000 },
        { startMs: 40_000, endMs: 50_000 },
        { startMs: 90_000, endMs: 100_000 },
      ],
    };

    const { result } = renderHook(() => useEditPreview(mock.ref, plan));

    // Start inside leading exclusion -> seeks to 10s
    act(() => {
      result.current.preview();
    });
    expect(mock.getTime()).toBe(10);
    act(() => {
      mock.completeSeek();
    });

    // Hit consecutive exclusions [30s-40s] + [40s-50s] -> jumps straight to 50s
    act(() => {
      mock.setTime(30);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.getTime()).toBe(50);
    act(() => {
      mock.completeSeek();
    });

    // Hit trailing exclusion at 90s -> pauses and stops
    act(() => {
      mock.setTime(90);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.pause).toHaveBeenCalled();
    expect(result.current.playing).toBe(false);
  });

  it("handles paused scrubbing into excluded spans without skipping when preview is inactive", () => {
    const mock = createMockVideo(0, 120);
    const plan: EditPlan = {
      durationMs: 120_000,
      splits: [20_000, 60_000],
      removed: [{ startMs: 20_000, endMs: 60_000 }],
    };

    const { result } = renderHook(() => useEditPreview(mock.ref, plan));
    expect(result.current.playing).toBe(false);

    // Paused scrub into excluded span stays where user scrubbed
    act(() => {
      mock.setTime(35);
      mock.el.dispatchEvent(new Event("timeupdate"));
      mock.completeSeek();
    });
    expect(mock.getTime()).toBe(35);
    expect(result.current.playing).toBe(false);
  });

  it("jumps out when user seeks into an excluded span during active preview", () => {
    const mock = createMockVideo(5, 120);
    const plan: EditPlan = {
      durationMs: 120_000,
      splits: [20_000, 60_000],
      removed: [{ startMs: 20_000, endMs: 60_000 }],
    };

    const { result } = renderHook(() => useEditPreview(mock.ref, plan));

    act(() => {
      result.current.preview();
    });

    // Seek into excluded 20s-60s range
    act(() => {
      mock.setTime(35);
      mock.completeSeek();
    });
    expect(mock.getTime()).toBe(60);
  });

  it("auditions five seconds on either side of a join and stops after the far side", () => {
    const mock = createMockVideo(0, TWO_HOURS_MS / 1000);
    const cut = { startMs: MIN_45_MS, endMs: MIN_75_MS };
    const plan: EditPlan = {
      durationMs: TWO_HOURS_MS,
      splits: [MIN_45_MS, MIN_75_MS],
      removed: [cut],
    };

    const { result } = renderHook(() => useEditPreview(mock.ref, plan));

    act(() => {
      result.current.audition(cut);
    });
    expect(result.current.playing).toBe(true);
    // Starts 5s before 45:00
    expect(mock.getTime()).toBe(MIN_45_MS / 1000 - 5);
    act(() => {
      mock.completeSeek();
    });

    // Reaches cut start -> jumps to 1:15:00
    act(() => {
      mock.setTime(MIN_45_MS / 1000);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.getTime()).toBe(MIN_75_MS / 1000);
    act(() => {
      mock.completeSeek();
    });

    // Still playing at +4s after cut
    act(() => {
      mock.setTime(MIN_75_MS / 1000 + 4);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(result.current.playing).toBe(true);

    // Stops at +5s after cut
    act(() => {
      mock.setTime(MIN_75_MS / 1000 + 5);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.pause).toHaveBeenCalled();
    expect(result.current.playing).toBe(false);
  });

  it("bounds join audition near start or end and across a short retained island", () => {
    const mock = createMockVideo(50, 60);
    const cutNearStart = { startMs: 2_000, endMs: 10_000 };
    const islandCut = { startMs: 12_000, endMs: 20_000 };
    const cutNearEnd = { startMs: 58_000, endMs: 60_000 };
    const plan: EditPlan = {
      durationMs: 60_000,
      splits: [2_000, 10_000, 12_000, 20_000, 58_000],
      removed: [cutNearStart, islandCut, cutNearEnd],
    };

    const { result } = renderHook(() => useEditPreview(mock.ref, plan));

    // Join near start: only 2s available before cut, 2s island + 3s after island = 5s kept after
    act(() => {
      result.current.audition(cutNearStart);
    });
    expect(mock.getTime()).toBe(0);
    act(() => {
      mock.completeSeek();
      mock.setTime(2);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.getTime()).toBe(10);
    act(() => {
      mock.completeSeek();
      // Finish 2s island -> skip islandCut to 20s
      mock.setTime(12);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.getTime()).toBe(20);
    act(() => {
      mock.completeSeek();
      // Remaining 3s ends at 23s
      mock.setTime(23);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(result.current.playing).toBe(false);

    // Join near end (trailing exclusion): 5s before, nothing after
    act(() => {
      result.current.audition(cutNearEnd);
    });
    expect(mock.getTime()).toBe(53);
    act(() => {
      mock.completeSeek();
      mock.setTime(58);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(result.current.playing).toBe(false);
  });

  it("handles playback-rate changes and cancels pending timers/listeners on plan change or unmount", () => {
    const mock = createMockVideo(0, 60);
    const planA: EditPlan = {
      durationMs: 60_000,
      splits: [10_000, 20_000],
      removed: [{ startMs: 10_000, endMs: 20_000 }],
    };
    const planB: EditPlan = {
      durationMs: 60_000,
      splits: [30_000, 40_000],
      removed: [{ startMs: 30_000, endMs: 40_000 }],
    };

    const { result, rerender, unmount } = renderHook(
      ({ plan }) => useEditPreview(mock.ref, plan),
      { initialProps: { plan: planA } },
    );

    act(() => {
      result.current.preview();
    });
    expect(result.current.playing).toBe(true);

    // Playback rate 2x -> 10s of media takes 5s of wall time
    act(() => {
      mock.setRate(2);
      mock.setTime(10);
      vi.advanceTimersByTime(5000);
    });
    expect(mock.getTime()).toBe(20);

    // Changing plan stops preview and releases pending seeks
    rerender({ plan: planB });
    expect(result.current.playing).toBe(false);

    // Stale listeners do not trigger seeks after stop
    act(() => {
      mock.setTime(35);
      mock.completeSeek();
    });
    expect(mock.getTime()).toBe(35);

    // Unmount cleans up cleanly
    act(() => {
      result.current.preview();
    });
    expect(result.current.playing).toBe(true);
    unmount();
    act(() => {
      mock.setTime(35);
      mock.el.dispatchEvent(new Event("timeupdate"));
    });
    expect(mock.getTime()).toBe(35);
  });
});
