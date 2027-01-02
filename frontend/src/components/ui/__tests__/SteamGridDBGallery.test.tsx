import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import SteamGridDBGallery from "../SteamGridDBGallery";
import { useSteamGridDBAssets } from "../../../hooks/useSteamGridDBAssets";
import { SgdbAsset } from "../../../types";

vi.mock("../../../hooks/useSteamGridDBAssets", () => ({
  useSteamGridDBAssets: vi.fn(),
}));

const mockedUseSteamGridDBAssets = vi.mocked(useSteamGridDBAssets);

const createAsset = (overrides: Partial<SgdbAsset> = {}): SgdbAsset => ({
  id: 101,
  url: "https://cdn.example.com/full-101.png",
  thumbUrl: "https://cdn.example.com/thumb-101.png",
  width: 1920,
  height: 620,
  style: "alternate",
  mime: "image/png",
  author: "artist",
  score: 12,
  nsfw: false,
  humor: false,
  epilepsy: false,
  ...overrides,
});

describe("SteamGridDBGallery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [],
      loading: false,
      error: null,
      hasMore: false,
      loadMore: vi.fn(),
      retry: vi.fn(),
    });
  });

  it("defaults Show NSFW and Show humor toggles to off and passes them to the hook", () => {
    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    const nsfwToggle = screen.getByRole("button", { name: "Show NSFW" });
    const humorToggle = screen.getByRole("button", { name: "Show humor" });

    expect(nsfwToggle).toHaveAttribute("aria-pressed", "false");
    expect(humorToggle).toHaveAttribute("aria-pressed", "false");
    expect(mockedUseSteamGridDBAssets).toHaveBeenLastCalledWith("3830", "heroes", {
      nsfw: false,
      humor: false,
    });
  });

  it("passes updated filter flags when toggles are clicked", () => {
    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show NSFW" }));
    expect(screen.getByRole("button", { name: "Show NSFW" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(mockedUseSteamGridDBAssets).toHaveBeenLastCalledWith("3830", "heroes", {
      nsfw: true,
      humor: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "Show humor" }));
    expect(screen.getByRole("button", { name: "Show humor" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(mockedUseSteamGridDBAssets).toHaveBeenLastCalledWith("3830", "heroes", {
      nsfw: true,
      humor: true,
    });
  });

  it("does not persist toggle state across remounts", () => {
    const { unmount } = render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show NSFW" }));
    fireEvent.click(screen.getByRole("button", { name: "Show humor" }));
    unmount();

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Show NSFW" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Show humor" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("renders lazy thumbnail tiles using thumbUrl only and calls onSelect", () => {
    const onSelect = vi.fn();
    const first = createAsset({
      id: 1,
      url: "https://cdn.example.com/full-1.png",
      thumbUrl: "https://cdn.example.com/thumb-1.png",
    });
    const second = createAsset({
      id: 2,
      url: "https://cdn.example.com/full-2.png",
      thumbUrl: "https://cdn.example.com/thumb-2.png",
      epilepsy: true,
    });

    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [first, second],
      loading: false,
      error: null,
      hasMore: false,
      loadMore: vi.fn(),
      retry: vi.fn(),
    });

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={2}
        onSelect={onSelect}
      />,
    );

    const images = screen.getAllByRole("img");
    expect(images).toHaveLength(2);
    expect(images[0]).toHaveAttribute("src", first.thumbUrl);
    expect(images[0]).toHaveAttribute("loading", "lazy");
    expect(images[1]).toHaveAttribute("src", second.thumbUrl);
    expect(images[1]).toHaveAttribute("loading", "lazy");

    const buttons = screen.getAllByRole("button", { name: /Select/i });
    expect(buttons[0]).toHaveAttribute("aria-pressed", "false");
    expect(buttons[1]).toHaveAttribute("aria-pressed", "true");
    expect(buttons[1].className).toContain("border-accent");

    expect(screen.getByText("Flashing")).toBeInTheDocument();

    fireEvent.click(buttons[0]);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(first);
  });

  it("renders loading state when loading initial results", () => {
    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [],
      loading: true,
      error: null,
      hasMore: false,
      loadMore: vi.fn(),
      retry: vi.fn(),
    });

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(/Loading/i);
  });

  it("renders empty state with the asset kind", () => {
    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [],
      loading: false,
      error: null,
      hasMore: false,
      loadMore: vi.fn(),
      retry: vi.fn(),
    });

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByText("No heroes found for this game")).toBeInTheDocument();
  });

  it("renders backend error message and retry button when request fails", () => {
    const retry = vi.fn();
    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [],
      loading: false,
      error: {
        kind: "failed",
        message: "SteamGridDB API key is invalid or unauthorized (HTTP 401)",
      },
      hasMore: false,
      loadMore: vi.fn(),
      retry,
    });

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "SteamGridDB API key is invalid or unauthorized (HTTP 401)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("renders no-key state instructing the user to add their API key", () => {
    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [],
      loading: false,
      error: { kind: "no-key" },
      hasMore: false,
      loadMore: vi.fn(),
      retry: vi.fn(),
    });

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Add your SteamGridDB API key in Settings"),
    ).toBeInTheDocument();
  });

  it("renders Load more button when hasMore is true and invokes loadMore", () => {
    const loadMore = vi.fn();
    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [createAsset()],
      loading: false,
      error: null,
      hasMore: true,
      loadMore,
      retry: vi.fn(),
    });

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    const loadMoreBtn = screen.getByRole("button", { name: "Load more" });
    fireEvent.click(loadMoreBtn);
    expect(loadMore).toHaveBeenCalledTimes(1);
  });

  it("disables Load more while appending additional pages", () => {
    const loadMore = vi.fn();
    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [createAsset()],
      loading: true,
      error: null,
      hasMore: true,
      loadMore,
      retry: vi.fn(),
    });

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    const loadMoreBtn = screen.getByRole("button", { name: /Loading/i });
    expect(loadMoreBtn).toBeDisabled();
  });

  it("uses auto-fill minmax grid layout for responsive ultrawide reflow", () => {
    mockedUseSteamGridDBAssets.mockReturnValue({
      assets: [createAsset()],
      loading: false,
      error: null,
      hasMore: false,
      loadMore: vi.fn(),
      retry: vi.fn(),
    });

    render(
      <SteamGridDBGallery
        appId="3830"
        kind="heroes"
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    const grid = screen.getByTestId("sgdb-gallery-grid");
    expect(grid.style.gridTemplateColumns).toMatch(/^repeat\(auto-fill,\s*minmax\(/);
  });
});
