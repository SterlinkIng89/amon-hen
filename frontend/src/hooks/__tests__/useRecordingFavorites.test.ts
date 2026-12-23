import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const STORAGE_KEY = "amon-hen-recording-favorites:v1";

async function loadHook() {
  vi.resetModules();
  return import("../useRecordingFavorites");
}

describe("useRecordingFavorites", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("toggles favorites and shares snapshot across multiple consumers", async () => {
    const { useRecordingFavorites } = await loadHook();
    const pathA = "C:\\Videos\\FolderA\\clip.mp4";
    const pathB = "C:\\Videos\\FolderB\\clip.mp4";

    const first = renderHook(() => useRecordingFavorites());
    const second = renderHook(() => useRecordingFavorites());

    expect(first.result.current.favorites.size).toBe(0);
    expect(second.result.current.favorites.size).toBe(0);

    act(() => {
      first.result.current.toggleFavorite(pathA);
    });

    expect(first.result.current.favorites.has(pathA)).toBe(true);
    expect(second.result.current.favorites.has(pathA)).toBe(true);
    expect(second.result.current.favorites.has(pathB)).toBe(false);

    act(() => {
      second.result.current.toggleFavorite(pathA);
    });

    expect(first.result.current.favorites.has(pathA)).toBe(false);
    expect(second.result.current.favorites.has(pathA)).toBe(false);
  });

  it("persists unique full paths across reloads and keeps identical filenames distinct", async () => {
    const pathA = "C:\\Videos\\FolderA\\session.mp4";
    const pathB = "C:\\Videos\\FolderB\\session.mp4";

    const mod1 = await loadHook();
    const hook1 = renderHook(() => mod1.useRecordingFavorites());

    act(() => {
      hook1.result.current.toggleFavorite(pathA);
    });

    const raw = localStorage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string)).toEqual({
      version: 1,
      paths: [pathA],
    });

    const mod2 = await loadHook();
    const hook2 = renderHook(() => mod2.useRecordingFavorites());

    expect(hook2.result.current.favorites.has(pathA)).toBe(true);
    expect(hook2.result.current.favorites.has(pathB)).toBe(false);
  });

  it("ignores malformed JSON, wrong schema version, and invalid path entries", async () => {
    const payloads = [
      "{bad-json",
      "null",
      JSON.stringify(["not-an-object"]),
      JSON.stringify({ version: 99, paths: ["C:\\Videos\\a.mp4"] }),
      JSON.stringify({ version: 1, paths: "not-an-array" }),
    ];

    for (const payload of payloads) {
      localStorage.setItem(STORAGE_KEY, payload);
      const { useRecordingFavorites } = await loadHook();
      const { result } = renderHook(() => useRecordingFavorites());
      expect(result.current.favorites.size).toBe(0);
    }

    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        paths: ["C:\\Videos\\valid.mp4", "", 42, null, "C:\\Videos\\valid.mp4"],
      }),
    );
    const { useRecordingFavorites } = await loadHook();
    const { result } = renderHook(() => useRecordingFavorites());
    expect(Array.from(result.current.favorites)).toEqual(["C:\\Videos\\valid.mp4"]);
  });

  it("ignores empty path toggles and handles storage errors without crashing", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Storage unavailable");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Quota exceeded");
    });

    const { useRecordingFavorites } = await loadHook();
    const { result } = renderHook(() => useRecordingFavorites());

    expect(result.current.favorites.size).toBe(0);

    act(() => {
      result.current.toggleFavorite("");
    });
    expect(result.current.favorites.size).toBe(0);

    act(() => {
      result.current.toggleFavorite("C:\\Videos\\safe.mp4");
    });
    expect(result.current.favorites.has("C:\\Videos\\safe.mp4")).toBe(true);
  });
});
