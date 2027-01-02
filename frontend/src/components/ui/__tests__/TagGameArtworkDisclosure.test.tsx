import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TagGameArtworkDisclosure } from "../TagGameArtworkDisclosure";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  SetTagGameArtwork: vi.fn(),
  UploadTagGameArtworkFile: vi.fn(),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  ListSteamGridDBAssets: vi.fn().mockResolvedValue({
    assets: [],
    page: 0,
    hasMore: false,
  }),
  SaveSteamGridDBAssetForTag: vi.fn(),
  RemoveTagGameArtworkAsset: vi.fn(),
}));

describe("TagGameArtworkDisclosure", () => {
  it("starts collapsed and toggles expanded state with aria-controls", () => {
    render(
      <TagGameArtworkDisclosure
        tag="Hades"
        onArtworkChange={vi.fn()}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: /Custom Game Artwork \(Poster & Banner overrides\)/i,
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const panelId = trigger.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(screen.queryByText("Card Poster (2:3)")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(panelId as string)).toBeInTheDocument();
    expect(screen.getByText("Card Poster (2:3)")).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Card Poster (2:3)")).not.toBeInTheDocument();
  });

  it("shows Customized badge when poster or hero artwork is set", () => {
    const { rerender } = render(
      <TagGameArtworkDisclosure
        tag="Hades"
        onArtworkChange={vi.fn()}
      />,
    );
    expect(screen.queryByText("Customized")).not.toBeInTheDocument();

    rerender(
      <TagGameArtworkDisclosure
        tag="Hades"
        artwork={{ poster_url: "https://example.com/poster.jpg" }}
        onArtworkChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Customized")).toBeInTheDocument();

    rerender(
      <TagGameArtworkDisclosure
        tag="Hades"
        artwork={{ grid_url: "/cache/game_artwork/hades_grid.png" }}
        onArtworkChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Customized")).toBeInTheDocument();
  });

  it("collapses when the active tag changes", () => {
    const { rerender } = render(
      <TagGameArtworkDisclosure
        tag="Hades"
        onArtworkChange={vi.fn()}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: /Custom Game Artwork/i,
    });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    rerender(
      <TagGameArtworkDisclosure
        tag="Celeste"
        onArtworkChange={vi.fn()}
      />,
    );
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
});
