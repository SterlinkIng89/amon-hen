import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  PLAYBACK_PROGRESS_STORAGE_KEY,
  readProgress,
  saveProgress,
} from "../playbackProgress";

describe("playbackProgress", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null when no progress exists or key is empty", () => {
    expect(readProgress("")).toBeNull();
    expect(readProgress("C:/videos/missing.mp4")).toBeNull();
  });

  it("saves and reads versioned progress keyed by videoKey", () => {
    saveProgress("C:/videos/a.mp4", {
      seconds: 42.5,
      duration: 120,
      completed: false,
    });
    saveProgress("C:/videos/b.mp4", {
      seconds: 15,
      duration: 60,
      completed: false,
    });

    expect(readProgress("C:/videos/a.mp4")).toEqual({
      seconds: 42.5,
      duration: 120,
      completed: false,
    });
    expect(readProgress("C:/videos/b.mp4")).toEqual({
      seconds: 15,
      duration: 60,
      completed: false,
    });

    const raw = localStorage.getItem(PLAYBACK_PROGRESS_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw as string) as { version: number };
    expect(parsed.version).toBe(1);
  });

  it("clamps seconds to [0, duration] and resets completed items to zero", () => {
    saveProgress("C:/videos/low.mp4", {
      seconds: -10,
      duration: 100,
      completed: false,
    });
    saveProgress("C:/videos/high.mp4", {
      seconds: 250,
      duration: 100,
      completed: false,
    });
    saveProgress("C:/videos/done.mp4", {
      seconds: 99,
      duration: 100,
      completed: true,
    });

    expect(readProgress("C:/videos/low.mp4")).toEqual({
      seconds: 0,
      duration: 100,
      completed: false,
    });
    expect(readProgress("C:/videos/high.mp4")).toEqual({
      seconds: 100,
      duration: 100,
      completed: false,
    });
    expect(readProgress("C:/videos/done.mp4")).toEqual({
      seconds: 0,
      duration: 100,
      completed: true,
    });
  });

  it("ignores saves with invalid or non-positive duration", () => {
    saveProgress("C:/videos/zero.mp4", { seconds: 5, duration: 0, completed: false });
    saveProgress("C:/videos/neg.mp4", { seconds: 5, duration: -10, completed: false });
    saveProgress("C:/videos/nan.mp4", { seconds: 5, duration: Number.NaN, completed: false });
    saveProgress("C:/videos/inf.mp4", {
      seconds: 5,
      duration: Number.POSITIVE_INFINITY,
      completed: false,
    });
    saveProgress("C:/videos/bad-sec.mp4", {
      seconds: Number.NaN,
      duration: 60,
      completed: false,
    });
    saveProgress("", { seconds: 5, duration: 60, completed: false });

    expect(localStorage.getItem(PLAYBACK_PROGRESS_STORAGE_KEY)).toBeNull();
  });

  it("returns null for malformed JSON, mismatched versions, and invalid entries", () => {
    localStorage.setItem(PLAYBACK_PROGRESS_STORAGE_KEY, "{not-json");
    expect(readProgress("C:/videos/a.mp4")).toBeNull();

    localStorage.setItem(
      PLAYBACK_PROGRESS_STORAGE_KEY,
      JSON.stringify({ version: 2, entries: { "C:/videos/a.mp4": { seconds: 10, duration: 60, completed: false } } }),
    );
    expect(readProgress("C:/videos/a.mp4")).toBeNull();

    localStorage.setItem(
      PLAYBACK_PROGRESS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        entries: {
          "C:/videos/bad.mp4": { seconds: 10, duration: 0, completed: false },
          "C:/videos/over.mp4": { seconds: 90, duration: 60, completed: false },
        },
      }),
    );
    expect(readProgress("C:/videos/bad.mp4")).toBeNull();
    expect(readProgress("C:/videos/over.mp4")).toEqual({
      seconds: 60,
      duration: 60,
      completed: false,
    });
  });

  it("does not throw when localStorage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Quota exceeded");
    });

    expect(() => readProgress("C:/videos/a.mp4")).not.toThrow();
    expect(readProgress("C:/videos/a.mp4")).toBeNull();
    expect(() =>
      saveProgress("C:/videos/a.mp4", { seconds: 12, duration: 60, completed: false }),
    ).not.toThrow();
  });
});
