import { renderHook, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useThumbnailVariants } from "../useThumbnailVariants";
import * as AppBindings from "../../../wailsjs/go/backend/App";
import { TagThumbnailConfig } from "../../types";

vi.mock("../../../wailsjs/go/backend/App", () => ({
  ListTagThumbnailVariants: vi.fn(),
  GetTagPlaylistConfig: vi.fn(),
  SaveTagThumbnailVariant: vi.fn(),
  DuplicateTagThumbnailVariant: vi.fn(),
  RenameTagThumbnailVariant: vi.fn(),
  DeleteTagThumbnailVariant: vi.fn(),
  SetActiveTagThumbnailVariant: vi.fn(),
}));

const BASE_CONFIG: TagThumbnailConfig = {
  enabled: true,
  source_type: "steam",
  steam_asset_type: "header",
  episode_position: "bottom-left",
  episode_format: "pad2",
  font_color: "#ffffff",
};

const VARIANT_1 = {
  id: "default",
  name: "Default",
  config: BASE_CONFIG,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const VARIANT_2 = {
  id: "var-2",
  name: "Variant 2",
  config: { ...BASE_CONFIG, font_color: "#ff0000" },
  created_at: "2026-01-02T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
};

describe("useThumbnailVariants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads variants and resolves the active variant from tag config", async () => {
    vi.mocked(AppBindings.ListTagThumbnailVariants).mockResolvedValue([
      VARIANT_1,
      VARIANT_2,
    ] as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({
      active_thumbnail_variant_id: "var-2",
    } as any);

    const { result } = renderHook(() => useThumbnailVariants("Hades"));

    await waitFor(() => {
      expect(result.current.loadedTag).toBe("Hades");
    });

    expect(result.current.variants).toHaveLength(2);
    expect(result.current.activeVariantId).toBe("var-2");
    expect(result.current.activeVariant?.name).toBe("Variant 2");
    expect(result.current.error).toBeNull();
  });

  it("switches active variant via activateVariant", async () => {
    vi.mocked(AppBindings.ListTagThumbnailVariants).mockResolvedValue([
      VARIANT_1,
      VARIANT_2,
    ] as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({
      active_thumbnail_variant_id: "default",
    } as any);
    vi.mocked(AppBindings.SetActiveTagThumbnailVariant).mockResolvedValue(
      VARIANT_2 as any,
    );

    const { result } = renderHook(() => useThumbnailVariants("Hades"));

    await waitFor(() => {
      expect(result.current.activeVariantId).toBe("default");
    });

    await act(async () => {
      await result.current.activateVariant("var-2");
    });

    expect(AppBindings.SetActiveTagThumbnailVariant).toHaveBeenCalledWith(
      "Hades",
      "var-2",
    );
    expect(result.current.activeVariantId).toBe("var-2");
    expect(result.current.activeVariant?.config.font_color).toBe("#ff0000");
  });

  it("creates a new variant and sets it active", async () => {
    vi.mocked(AppBindings.ListTagThumbnailVariants)
      .mockResolvedValueOnce([] as any)
      .mockResolvedValueOnce([VARIANT_1] as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({} as any);
    vi.mocked(AppBindings.SaveTagThumbnailVariant).mockResolvedValue(
      VARIANT_1 as any,
    );

    const { result } = renderHook(() => useThumbnailVariants("Hades"));

    await waitFor(() => {
      expect(result.current.loadedTag).toBe("Hades");
    });
    expect(result.current.variants).toHaveLength(0);
    expect(result.current.activeVariantId).toBeNull();

    await act(async () => {
      await result.current.createVariant(BASE_CONFIG);
    });

    expect(AppBindings.SaveTagThumbnailVariant).toHaveBeenCalledWith(
      "Hades",
      "",
      expect.objectContaining({ font_color: "#ffffff" }),
    );
    expect(result.current.variants).toHaveLength(1);
    expect(result.current.activeVariantId).toBe("default");
  });

  it("duplicates and renames variants without changing active variant", async () => {
    const dup = { ...VARIANT_1, id: "var-copy", name: "Default Copy" };
    const renamed = { ...dup, name: "Boss Layout" };

    vi.mocked(AppBindings.ListTagThumbnailVariants).mockResolvedValue([
      VARIANT_1,
    ] as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({
      active_thumbnail_variant_id: "default",
    } as any);
    vi.mocked(AppBindings.DuplicateTagThumbnailVariant).mockResolvedValue(
      dup as any,
    );
    vi.mocked(AppBindings.RenameTagThumbnailVariant).mockResolvedValue(
      renamed as any,
    );

    const { result } = renderHook(() => useThumbnailVariants("Hades"));

    await waitFor(() => {
      expect(result.current.activeVariantId).toBe("default");
    });

    await act(async () => {
      await result.current.duplicateVariant("default");
    });

    expect(result.current.variants.map((v) => v.id)).toEqual([
      "default",
      "var-copy",
    ]);
    expect(result.current.activeVariantId).toBe("default");

    await act(async () => {
      await result.current.renameVariant("var-copy", "Boss Layout");
    });

    expect(
      result.current.variants.find((v) => v.id === "var-copy")?.name,
    ).toBe("Boss Layout");
  });

  it("deletes active variant and falls back to the first remaining variant", async () => {
    vi.mocked(AppBindings.ListTagThumbnailVariants).mockResolvedValue([
      VARIANT_1,
      VARIANT_2,
    ] as any);
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({
      active_thumbnail_variant_id: "var-2",
    } as any);
    vi.mocked(AppBindings.DeleteTagThumbnailVariant).mockResolvedValue(
      undefined as any,
    );

    const { result } = renderHook(() => useThumbnailVariants("Hades"));

    await waitFor(() => {
      expect(result.current.activeVariantId).toBe("var-2");
    });

    await act(async () => {
      await result.current.deleteVariant("var-2");
    });

    expect(AppBindings.DeleteTagThumbnailVariant).toHaveBeenCalledWith(
      "Hades",
      "var-2",
    );
    expect(result.current.variants.map((v) => v.id)).toEqual(["default"]);
    expect(result.current.activeVariantId).toBe("default");
  });

  it("surfaces load errors cleanly", async () => {
    vi.mocked(AppBindings.ListTagThumbnailVariants).mockRejectedValue(
      new Error("Failed to read config"),
    );
    vi.mocked(AppBindings.GetTagPlaylistConfig).mockResolvedValue({} as any);

    const { result } = renderHook(() => useThumbnailVariants("Hades"));

    await waitFor(() => {
      expect(result.current.loadState.status).toBe("error");
    });

    expect(result.current.error).toBe("Failed to read config");
    expect(result.current.variants).toHaveLength(0);
    expect(result.current.activeVariant).toBeNull();
  });

  it("ignores empty tag without calling backend", () => {
    const { result } = renderHook(() => useThumbnailVariants("   "));

    expect(result.current.loadState.status).toBe("idle");
    expect(result.current.loadedTag).toBeNull();
    expect(AppBindings.ListTagThumbnailVariants).not.toHaveBeenCalled();
  });
});
