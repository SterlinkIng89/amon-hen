import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThumbnailElementId } from "../../../../utils/thumbnailGenerator";
import type { TagThumbnailConfig, ThumbnailVariant } from "../../../../types";
import ThumbnailStudio from "../ThumbnailStudio";

const mockSaveVariant = vi.fn();
const mockReload = vi.fn();
const mockCreateVariant = vi.fn();
const mockDuplicateVariant = vi.fn();
const mockRenameVariant = vi.fn();
const mockDeleteVariant = vi.fn();
const mockActivateVariant = vi.fn();

const mockUseThumbnailVariants = vi.fn();
let capturedCanvasProps: {
  selectedElement?: ThumbnailElementId | null;
  onSelectElement?: (element: ThumbnailElementId | null) => void;
  onConfigChange?: (patch: Partial<TagThumbnailConfig>) => void;
} = {};

vi.mock("../../../../../wailsjs/go/backend/App", () => ({
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
  SaveCustomThumbnail: vi.fn().mockResolvedValue(undefined),
  GetSteamAppID: vi.fn().mockResolvedValue("12345"),
  GetSteamGameAssets: vi.fn().mockResolvedValue(null),
  FetchSteamGridDBPreview: vi.fn().mockResolvedValue(""),
  RemoveTagGameArtworkAsset: vi.fn().mockResolvedValue(undefined),
  SaveSteamGridDBAssetForTag: vi.fn().mockResolvedValue(""),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
}));

vi.mock("../../../../hooks/useThumbnailVariants", () => ({
  useThumbnailVariants: (tag: string) => mockUseThumbnailVariants(tag),
}));

vi.mock("../../../../hooks/useThumbnailAssets", () => ({
  useThumbnailAssets: () => ({
    steamAssets: null,
    loadingAssets: false,
    baseImage: null,
    logoImage: null,
    gameTitle: "Hades",
    customImageError: null,
  }),
}));

vi.mock("../../ThumbnailCanvasEditor", () => ({
  default: (props: {
    selectedElement?: ThumbnailElementId | null;
    onSelectElement?: (element: ThumbnailElementId | null) => void;
    onConfigChange?: (patch: Partial<TagThumbnailConfig>) => void;
  }) => {
    capturedCanvasProps = props;
    return (
      <div
        data-testid="mock-canvas-editor"
        data-selected-element={props.selectedElement ?? "none"}
      >
        <button
          type="button"
          onClick={() => props.onSelectElement?.("logo")}
        >
          Select canvas logo
        </button>
        <button
          type="button"
          onClick={() => props.onSelectElement?.("title")}
        >
          Select canvas title
        </button>
        <button
          type="button"
          onClick={() => props.onSelectElement?.(null)}
        >
          Clear canvas selection
        </button>
      </div>
    );
  },
}));

const VARIANT_A: ThumbnailVariant = {
  id: "var-a",
  name: "Primary",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  config: {
    enabled: true,
    source_type: "steam",
    steam_asset_type: "header",
    episode_position: "bottom-left",
    episode_format: "pad2",
    font_color: "#ffffff",
    font_family: "Montserrat",
    logo: { enabled: true, x: 0.2, y: 0.2, scale: 1 },
    title: { enabled: true, x: 0.5, y: 0.85, scale: 1, color: "#ffffff" },
  },
};

const VARIANT_B: ThumbnailVariant = {
  id: "var-b",
  name: "Alternate",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  config: {
    enabled: true,
    source_type: "steam",
    steam_asset_type: "hero",
    episode_position: "top-right",
    episode_format: "hash",
    font_color: "#ffd600",
    font_family: "Montserrat",
    logo: { enabled: false, x: 0.2, y: 0.2, scale: 1 },
    title: { enabled: false, x: 0.5, y: 0.85, scale: 1, color: "#ffffff" },
  },
};

interface MockResizeObserverController {
  readonly trigger: () => void;
}

function installMockResizeObserver(): MockResizeObserverController {
  let callback: ResizeObserverCallback | null = null;

  class MockResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callback = cb;
    }
    observe = vi.fn();
    disconnect = vi.fn();
    unobserve = vi.fn();
  }

  Object.defineProperty(globalThis, "ResizeObserver", {
    writable: true,
    configurable: true,
    value: MockResizeObserver,
  });

  return {
    trigger: () => {
      callback?.([], {} as ResizeObserver);
    },
  };
}

function makeVariantsState(tag: string, active: ThumbnailVariant = VARIANT_A) {
  return {
    variants: [VARIANT_A, VARIANT_B],
    activeVariant: active,
    activeVariantId: active.id,
    loadedTag: tag,
    isLoading: false,
    error: null,
    loadState: { status: "ready" as const },
    reload: mockReload,
    createVariant: mockCreateVariant,
    saveVariant: mockSaveVariant,
    duplicateVariant: mockDuplicateVariant,
    renameVariant: mockRenameVariant,
    deleteVariant: mockDeleteVariant,
    activateVariant: mockActivateVariant,
  };
}

describe("ThumbnailStudio", () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    vi.clearAllMocks();
    capturedCanvasProps = {};
    mockSaveVariant.mockResolvedValue(VARIANT_A);
    mockUseThumbnailVariants.mockImplementation((tag: string) =>
      makeVariantsState(tag, VARIANT_A)
    );
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "ResizeObserver", {
      writable: true,
      configurable: true,
      value: originalResizeObserver,
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("switches data-layout-mode across compact, medium, wide and ultra widths", () => {
    let width = 500;
    const observer = installMockResizeObserver();

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          width,
          height: 800,
          top: 0,
          left: 0,
          right: width,
          bottom: 800,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect
    );

    render(
      <ThumbnailStudio
        tag="Hades"
        host="channel"
        steamAppId="1145360"
        sampleEpisode={4}
        publishActions={[
          {
            id: "publish",
            label: "Upload cover",
            variant: "primary",
            onClick: vi.fn(),
          },
        ]}
        publishHint="Applies to the selected playlist"
      />
    );

    const root = screen.getByTestId("thumbnail-studio");
    expect(root).toHaveAttribute("data-layout-mode", "compact");
    expect(root).toHaveAttribute("data-host", "channel");
    expect(
      screen.getByRole("region", { name: "Thumbnail designs" })
    ).toHaveAttribute("data-orientation", "strip");
    expect(
      screen.getByRole("group", { name: "Thumbnail layers" }).className
    ).toContain("flex-row");

    width = 900;
    act(() => {
      observer.trigger();
    });
    expect(root).toHaveAttribute("data-layout-mode", "medium");
    expect(
      screen.getByRole("region", { name: "Thumbnail designs" })
    ).toHaveAttribute("data-orientation", "strip");
    expect(
      screen.getByRole("group", { name: "Thumbnail layers" }).className
    ).toContain("flex-col");

    width = 1300;
    act(() => {
      observer.trigger();
    });
    expect(root).toHaveAttribute("data-layout-mode", "wide");
    expect(
      screen.getByRole("region", { name: "Thumbnail designs" })
    ).toHaveAttribute("data-orientation", "strip");

    width = 2000;
    act(() => {
      observer.trigger();
    });
    expect(root).toHaveAttribute("data-layout-mode", "ultra");
    expect(
      screen.getByRole("region", { name: "Thumbnail designs" })
    ).toHaveAttribute("data-orientation", "rail");
    expect(
      screen.getByRole("button", { name: "Upload cover" })
    ).toBeInTheDocument();
  });

  it("syncs selection between layer list and canvas editor", () => {
    render(
      <ThumbnailStudio
        tag="Hades"
        host="library"
        steamAppId="1145360"
        sampleEpisode={2}
        publishActions={[]}
        publishHint="Publish hint"
      />
    );

    const canvas = screen.getByTestId("mock-canvas-editor");
    const layerGroup = within(
      screen.getByRole("group", { name: "Thumbnail layers" })
    );
    expect(canvas).toHaveAttribute("data-selected-element", "none");
    expect(
      layerGroup.getByRole("button", { name: /^Background/i })
    ).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(layerGroup.getByRole("button", { name: /^Episode badge/i }));
    expect(canvas).toHaveAttribute("data-selected-element", "episode");
    expect(capturedCanvasProps.selectedElement).toBe("episode");

    fireEvent.click(screen.getByRole("button", { name: "Select canvas logo" }));
    expect(layerGroup.getByRole("button", { name: /^Logo/i })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select canvas title" })
    );
    expect(layerGroup.getByRole("button", { name: /^Title/i })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Clear canvas selection" })
    );
    expect(
      layerGroup.getByRole("button", { name: /^Background/i })
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("autosaves layer changes into the active design only", async () => {
    vi.useFakeTimers();

    render(
      <ThumbnailStudio
        tag="Hades"
        host="channel"
        steamAppId="1145360"
        sampleEpisode={1}
        publishActions={[]}
        publishHint="Publish hint"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /^Episode badge/i }));
    fireEvent.change(screen.getByLabelText("Format"), {
      target: { value: "ep" },
    });

    await act(async () => {
      vi.advanceTimersByTime(900);
      await Promise.resolve();
    });

    expect(mockSaveVariant).toHaveBeenCalledTimes(1);
    expect(mockSaveVariant).toHaveBeenCalledWith(
      "var-a",
      expect.objectContaining({
        episode_format: "ep",
      }),
      "Hades"
    );
  });
});
