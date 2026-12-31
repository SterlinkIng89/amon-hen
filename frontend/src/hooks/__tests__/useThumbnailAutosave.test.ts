import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  useThumbnailAutosave,
  DEFAULT_AUTOSAVE_DEBOUNCE_MS,
} from "../useThumbnailAutosave";
import { TagThumbnailConfig } from "../../types";

const BASE_CONFIG: TagThumbnailConfig = {
  enabled: true,
  source_type: "steam",
  steam_asset_type: "header",
  episode_position: "bottom-left",
  episode_format: "pad2",
  font_color: "#ffffff",
};

describe("useThumbnailAutosave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not save on initial load or when enabled is false", () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { rerender } = renderHook(
      ({ tag, config, enabled }) =>
        useThumbnailAutosave({ tag, config, enabled, onSave }),
      {
        initialProps: {
          tag: "control",
          config: BASE_CONFIG,
          enabled: false,
        },
      }
    );

    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTOSAVE_DEBOUNCE_MS * 2);
    });
    expect(onSave).not.toHaveBeenCalled();

    rerender({ tag: "control", config: BASE_CONFIG, enabled: true });
    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTOSAVE_DEBOUNCE_MS * 2);
    });
    expect(onSave).not.toHaveBeenCalled();
  });

  it("debounces edits and transitions status from idle to saving to saved", async () => {
    let resolveSave!: () => void;
    const onSave = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { result, rerender } = renderHook(
      ({ tag, config }) =>
        useThumbnailAutosave({ tag, config, enabled: true, onSave }),
      {
        initialProps: { tag: "control", config: BASE_CONFIG },
      }
    );

    expect(result.current.status).toEqual({ state: "idle" });

    const edit1: TagThumbnailConfig = { ...BASE_CONFIG, font_color: "#ff0000" };
    const edit2: TagThumbnailConfig = { ...BASE_CONFIG, font_color: "#00ff00" };

    rerender({ tag: "control", config: edit1 });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onSave).not.toHaveBeenCalled();

    rerender({ tag: "control", config: edit2 });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onSave).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("control", edit2);
    expect(result.current.status).toEqual({ state: "saving" });

    await act(async () => {
      resolveSave();
    });
    expect(result.current.status).toEqual({ state: "saved" });
  });

  it("flushes pending save for the previous tag on tag switch and does not write onto the new tag", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);

    const { result, rerender } = renderHook(
      ({ tag, config, enabled }) =>
        useThumbnailAutosave({ tag, config, enabled, onSave }),
      {
        initialProps: {
          tag: "control",
          config: BASE_CONFIG,
          enabled: true,
        },
      }
    );

    const editedControl: TagThumbnailConfig = {
      ...BASE_CONFIG,
      font_color: "#123456",
    };
    rerender({ tag: "control", config: editedControl, enabled: true });

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onSave).not.toHaveBeenCalled();

    // Switch tag while config still holds control's config for one render (enabled=false)
    await act(async () => {
      rerender({ tag: "alan_wake", config: editedControl, enabled: false });
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("control", editedControl);
    expect(result.current.status).toEqual({ state: "idle" });

    // Load alan_wake's config and re-enable
    const alanWakeConfig: TagThumbnailConfig = {
      ...BASE_CONFIG,
      episode_position: "top-right",
    };
    rerender({ tag: "alan_wake", config: alanWakeConfig, enabled: true });

    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTOSAVE_DEBOUNCE_MS * 2);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("flushes pending save on unmount", () => {
    const onSave = vi.fn().mockResolvedValue(undefined);

    const { rerender, unmount } = renderHook(
      ({ tag, config }) =>
        useThumbnailAutosave({ tag, config, enabled: true, onSave }),
      {
        initialProps: { tag: "control", config: BASE_CONFIG },
      }
    );

    const edited: TagThumbnailConfig = { ...BASE_CONFIG, font_color: "#abcdef" };
    rerender({ tag: "control", config: edited });

    expect(onSave).not.toHaveBeenCalled();
    unmount();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("control", edited);
  });

  it("reports error state and supports retry", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error("Disk full"))
      .mockResolvedValueOnce(undefined);

    const { result, rerender } = renderHook(
      ({ tag, config }) =>
        useThumbnailAutosave({ tag, config, enabled: true, onSave }),
      {
        initialProps: { tag: "control", config: BASE_CONFIG },
      }
    );

    const edited: TagThumbnailConfig = { ...BASE_CONFIG, font_color: "#ff5500" };
    rerender({ tag: "control", config: edited });

    await act(async () => {
      vi.advanceTimersByTime(DEFAULT_AUTOSAVE_DEBOUNCE_MS);
    });

    expect(result.current.status).toEqual({
      state: "error",
      message: "Disk full",
    });

    await act(async () => {
      result.current.retry();
    });

    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenLastCalledWith("control", edited);
    expect(result.current.status).toEqual({ state: "saved" });
  });

  it("flushes pending save for previous variant when switching variantId on the same tag", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);

    const { result, rerender } = renderHook(
      ({ tag, variantId, config, enabled }) =>
        useThumbnailAutosave({ tag, variantId, config, enabled, onSave }),
      {
        initialProps: {
          tag: "control",
          variantId: "var-1" as string | null,
          config: BASE_CONFIG,
          enabled: true,
        },
      }
    );

    const editedVar1: TagThumbnailConfig = {
      ...BASE_CONFIG,
      font_color: "#224466",
    };
    rerender({
      tag: "control",
      variantId: "var-1",
      config: editedVar1,
      enabled: true,
    });

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onSave).not.toHaveBeenCalled();

    // Switch active variant on the same tag
    await act(async () => {
      rerender({
        tag: "control",
        variantId: "var-2",
        config: editedVar1,
        enabled: false,
      });
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("control", editedVar1, "var-1");
    expect(result.current.status).toEqual({ state: "idle" });

    // Load var-2 config and re-enable
    const var2Config: TagThumbnailConfig = {
      ...BASE_CONFIG,
      episode_position: "top-right",
    };
    rerender({
      tag: "control",
      variantId: "var-2",
      config: var2Config,
      enabled: true,
    });

    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTOSAVE_DEBOUNCE_MS * 2);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("preserves saved status when first save assigns a variantId on the same tag", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);

    const { result, rerender } = renderHook(
      ({ tag, variantId, config }) =>
        useThumbnailAutosave({ tag, variantId, config, enabled: true, onSave }),
      {
        initialProps: {
          tag: "control",
          variantId: null as string | null,
          config: BASE_CONFIG,
        },
      }
    );

    const edited: TagThumbnailConfig = { ...BASE_CONFIG, font_color: "#00ffaa" };
    rerender({ tag: "control", variantId: null, config: edited });

    await act(async () => {
      vi.advanceTimersByTime(DEFAULT_AUTOSAVE_DEBOUNCE_MS);
    });

    expect(onSave).toHaveBeenCalledWith("control", edited, null);
    expect(result.current.status).toEqual({ state: "saved" });

    rerender({ tag: "control", variantId: "var-new", config: edited });
    expect(result.current.status).toEqual({ state: "saved" });
  });
});
