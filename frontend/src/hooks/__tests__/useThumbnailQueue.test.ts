import { describe, it, expect, vi } from "vitest";
import {
  getCachedCustomThumb,
  setCachedCustomThumb,
  subscribeCustomThumb,
  notifyCustomThumbChanged,
  getCachedThumb,
  setCachedThumb,
  getCachedDuration,
  setCachedDuration,
  getCachedPreview,
  setCachedPreview,
  getEditedVideoGeneration,
  subscribeEditedVideo,
  invalidateEditedVideo,
} from "../useThumbnailQueue";

describe("useThumbnailQueue - Custom Thumbnail Cache & PubSub", () => {
  it("returns undefined for uncached video paths", () => {
    expect(getCachedCustomThumb("/path/to/uncached_video.mp4")).toBeUndefined();
  });

  it("stores and retrieves custom thumbnail URL and null (negative cache)", () => {
    const pathA = "/path/to/video_a.mp4";
    const pathB = "/path/to/video_b.mp4";

    setCachedCustomThumb(pathA, "/cache/yt_thumbs/abc.jpg");
    setCachedCustomThumb(pathB, null);

    expect(getCachedCustomThumb(pathA)).toBe("/cache/yt_thumbs/abc.jpg");
    expect(getCachedCustomThumb(pathB)).toBeNull();
  });

  it("notifies subscribers when notifyCustomThumbChanged is called with cache-busting param", () => {
    const path = "/path/to/video_subscribed.mp4";
    const listener = vi.fn();

    const unsubscribe = subscribeCustomThumb(path, listener);

    notifyCustomThumbChanged(path, "/cache/yt_thumbs/xyz.jpg");

    expect(listener).toHaveBeenCalledTimes(1);
    const calledUrl = listener.mock.calls[0][0];
    expect(calledUrl).toMatch(/^\/cache\/yt_thumbs\/xyz\.jpg\?v=\d+$/);
    expect(getCachedCustomThumb(path)).toBe(calledUrl);

    unsubscribe();
  });

  it("notifies subscribers with null when custom thumbnail is deleted/cleared", () => {
    const path = "/path/to/video_reset.mp4";
    const listener = vi.fn();

    const unsubscribe = subscribeCustomThumb(path, listener);

    notifyCustomThumbChanged(path, null);

    expect(listener).toHaveBeenCalledWith(null);
    expect(getCachedCustomThumb(path)).toBeNull();

    unsubscribe();
  });

  it("does not notify unsubscribed listeners", () => {
    const path = "/path/to/video_unsub.mp4";
    const listener = vi.fn();

    const unsubscribe = subscribeCustomThumb(path, listener);
    unsubscribe();

    notifyCustomThumbChanged(path, "/cache/yt_thumbs/new.jpg");

    expect(listener).not.toHaveBeenCalled();
  });
});

describe("useThumbnailQueue - invalidateEditedVideo", () => {
  it("clears generated thumb, duration, and preview for one path while keeping custom artwork and other files", () => {
    const target = "/path/to/edited_target.mp4";
    const other = "/path/to/untouched_other.mp4";

    setCachedThumb(target, "/cache/thumbs/target.jpg");
    setCachedDuration(target, 120);
    setCachedPreview(target, "/cache/previews/target.jpg");
    setCachedCustomThumb(target, "/cache/yt_thumbs/target_custom.jpg");

    setCachedThumb(other, "/cache/thumbs/other.jpg");
    setCachedDuration(other, 300);
    setCachedPreview(other, "/cache/previews/other.jpg");
    setCachedCustomThumb(other, "/cache/yt_thumbs/other_custom.jpg");

    const listener = vi.fn();
    const otherListener = vi.fn();
    const unsubTarget = subscribeEditedVideo(target, listener);
    const unsubOther = subscribeEditedVideo(other, otherListener);

    const prevGen = getEditedVideoGeneration(target);
    invalidateEditedVideo(target);
    const nextGen = getEditedVideoGeneration(target);

    expect(nextGen).toBe(prevGen + 1);
    expect(getCachedThumb(target)).toBeUndefined();
    expect(getCachedDuration(target)).toBeUndefined();
    expect(getCachedPreview(target)).toBeUndefined();
    expect(getCachedCustomThumb(target)).toBe("/cache/yt_thumbs/target_custom.jpg");

    expect(getCachedThumb(other)).toBe("/cache/thumbs/other.jpg");
    expect(getCachedDuration(other)).toBe(300);
    expect(getCachedPreview(other)).toBe("/cache/previews/other.jpg");
    expect(getCachedCustomThumb(other)).toBe("/cache/yt_thumbs/other_custom.jpg");

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(nextGen);
    expect(otherListener).not.toHaveBeenCalled();

    unsubTarget();
    unsubOther();
  });

  it("ignores stale cache writes from an older generation after invalidation", () => {
    const target = "/path/to/stale_gen.mp4";
    const oldGen = getEditedVideoGeneration(target);

    invalidateEditedVideo(target);
    const newGen = getEditedVideoGeneration(target);

    setCachedThumb(target, "/cache/thumbs/old.jpg", oldGen);
    setCachedDuration(target, 600, oldGen);
    setCachedPreview(target, "/cache/previews/old.jpg", oldGen);

    expect(getCachedThumb(target)).toBeUndefined();
    expect(getCachedDuration(target)).toBeUndefined();
    expect(getCachedPreview(target)).toBeUndefined();

    setCachedThumb(target, "/cache/thumbs/new.jpg", newGen);
    setCachedDuration(target, 420, newGen);
    setCachedPreview(target, "/cache/previews/new.jpg", newGen);

    expect(getCachedThumb(target)).toBe("/cache/thumbs/new.jpg");
    expect(getCachedDuration(target)).toBe(420);
    expect(getCachedPreview(target)).toBe("/cache/previews/new.jpg");
  });

  it("does not notify unsubscribed edited-video listeners", () => {
    const target = "/path/to/unsub_edited.mp4";
    const listener = vi.fn();

    const unsub = subscribeEditedVideo(target, listener);
    unsub();

    invalidateEditedVideo(target);

    expect(listener).not.toHaveBeenCalled();
  });
});
