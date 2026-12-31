import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ThumbnailLayerList, { type StudioLayerRow } from "../ThumbnailLayerList";

const SAMPLE_LAYERS: readonly StudioLayerRow[] = [
  {
    id: "background",
    label: "Background",
    sourceSummary: "Steam hero",
    previewUrl: "https://example.com/bg.jpg",
  },
  {
    id: "logo",
    label: "Logo",
    sourceSummary: "SteamGridDB",
    visible: true,
  },
  {
    id: "badge",
    label: "Episode badge",
    sourceSummary: "Pad 2",
    visible: false,
  },
  {
    id: "title",
    label: "Title",
    sourceSummary: "Game title",
    visible: true,
  },
];

describe("ThumbnailLayerList", () => {
  it("renders layer buttons with aria-pressed matching selected and displays source summaries", () => {
    const onSelect = vi.fn();
    const onToggleVisible = vi.fn();

    render(
      <ThumbnailLayerList
        layers={SAMPLE_LAYERS}
        selected="logo"
        orientation="vertical"
        onSelect={onSelect}
        onToggleVisible={onToggleVisible}
      />
    );

    const backgroundBtn = screen.getByRole("button", { name: /^Background/i });
    const logoBtn = screen.getByRole("button", { name: /^Logo/i });

    expect(backgroundBtn).toHaveAttribute("aria-pressed", "false");
    expect(logoBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Steam hero")).toBeInTheDocument();
    expect(screen.getByText("SteamGridDB")).toBeInTheDocument();
    expect(backgroundBtn.querySelector("img")).toHaveAttribute(
      "src",
      "https://example.com/bg.jpg"
    );
  });

  it("omits the visibility toggle for non-toggleable layers and does not change selection when toggling", () => {
    const onSelect = vi.fn();
    const onToggleVisible = vi.fn();

    render(
      <ThumbnailLayerList
        layers={SAMPLE_LAYERS}
        selected="background"
        orientation="vertical"
        onSelect={onSelect}
        onToggleVisible={onToggleVisible}
      />
    );

    expect(screen.queryByRole("button", { name: /Hide Background/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show Background/i })).not.toBeInTheDocument();

    const hideLogoBtn = screen.getByRole("button", { name: "Hide Logo" });
    fireEvent.click(hideLogoBtn);

    expect(onToggleVisible).toHaveBeenCalledWith("logo", false);
    expect(onSelect).not.toHaveBeenCalled();

    const showBadgeBtn = screen.getByRole("button", { name: "Show Episode badge" });
    fireEvent.click(showBadgeBtn);

    expect(onToggleVisible).toHaveBeenCalledWith("badge", true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("moves selection and focus with arrow keys and wraps around", () => {
    const onSelect = vi.fn();
    const onToggleVisible = vi.fn();

    render(
      <ThumbnailLayerList
        layers={SAMPLE_LAYERS}
        selected="background"
        orientation="vertical"
        onSelect={onSelect}
        onToggleVisible={onToggleVisible}
      />
    );

    const backgroundBtn = screen.getByRole("button", { name: /^Background/i });
    const logoBtn = screen.getByRole("button", { name: /^Logo/i });
    const titleBtn = screen.getByRole("button", { name: /^Title/i });

    backgroundBtn.focus();
    fireEvent.keyDown(backgroundBtn, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenLastCalledWith("logo");
    expect(logoBtn).toHaveFocus();

    fireEvent.keyDown(backgroundBtn, { key: "ArrowUp" });
    expect(onSelect).toHaveBeenLastCalledWith("title");
    expect(titleBtn).toHaveFocus();

    fireEvent.keyDown(titleBtn, { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("background");
    expect(backgroundBtn).toHaveFocus();

    fireEvent.keyDown(logoBtn, { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenLastCalledWith("background");
    expect(backgroundBtn).toHaveFocus();
  });

  it("uses horizontal overflow container in horizontal orientation and vertical stack in vertical orientation", () => {
    const { rerender } = render(
      <ThumbnailLayerList
        layers={SAMPLE_LAYERS}
        selected={null}
        orientation="horizontal"
        onSelect={vi.fn()}
        onToggleVisible={vi.fn()}
      />
    );

    const group = screen.getByRole("group", { name: "Thumbnail layers" });
    expect(group.className).toContain("flex-row");
    expect(group.className).toContain("overflow-x-auto");

    rerender(
      <ThumbnailLayerList
        layers={SAMPLE_LAYERS}
        selected={null}
        orientation="vertical"
        onSelect={vi.fn()}
        onToggleVisible={vi.fn()}
      />
    );

    expect(group.className).toContain("flex-col");
    expect(group.className).not.toContain("overflow-x-auto");
  });

  it("renders a flat empty state when layers is empty", () => {
    render(
      <ThumbnailLayerList
        layers={[]}
        selected={null}
        orientation="vertical"
        onSelect={vi.fn()}
        onToggleVisible={vi.fn()}
      />
    );

    expect(screen.getByText("No layers available.")).toBeInTheDocument();
  });
});
