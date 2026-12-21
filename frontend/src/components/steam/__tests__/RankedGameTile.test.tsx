import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { RankedGameTile, getGameInitials } from "../RankedGameTile";
import { useSteamGameData } from "../../../hooks/useSteamGameData";

vi.mock("../../../hooks/useSteamGameData", () => ({
  useSteamGameData: vi.fn(),
}));

const mockedUseSteamGameData = vi.mocked(useSteamGameData);

describe("RankedGameTile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes name and appid to useSteamGameData and renders poster first", () => {
    mockedUseSteamGameData.mockReturnValue({
      appId: "1245620",
      posterUrl: "https://example.com/poster.jpg",
      headerUrl: "https://example.com/header.jpg",
      heroUrl: "https://example.com/hero.jpg",
      achievementsPct: 0,
      isLoading: false,
    });

    render(<RankedGameTile name="Elden Ring" appid={1245620} />);

    expect(mockedUseSteamGameData).toHaveBeenCalledWith("Elden Ring", 1245620);

    const img = screen.getByRole("img", { name: "Elden Ring" }) as HTMLImageElement;
    expect(img.src).toBe("https://example.com/poster.jpg");
    expect(screen.queryByTestId("ranked-game-tile-fallback")).toBeNull();
  });

  it("falls back through poster -> header -> hero before showing initials", () => {
    mockedUseSteamGameData.mockReturnValue({
      appId: "1245620",
      posterUrl: "https://example.com/poster.jpg",
      headerUrl: "https://example.com/header.jpg",
      heroUrl: "https://example.com/hero.jpg",
      achievementsPct: 0,
      isLoading: false,
    });

    render(<RankedGameTile name="Elden Ring" appid={1245620} />);

    // Poster fails -> header
    fireEvent.error(screen.getByRole("img", { name: "Elden Ring" }));
    expect(
      (screen.getByRole("img", { name: "Elden Ring" }) as HTMLImageElement).src
    ).toBe("https://example.com/header.jpg");
    expect(screen.queryByTestId("ranked-game-tile-fallback")).toBeNull();

    // Header fails -> hero
    fireEvent.error(screen.getByRole("img", { name: "Elden Ring" }));
    expect(
      (screen.getByRole("img", { name: "Elden Ring" }) as HTMLImageElement).src
    ).toBe("https://example.com/hero.jpg");
    expect(screen.queryByTestId("ranked-game-tile-fallback")).toBeNull();

    // Hero fails -> neutral initials fallback
    fireEvent.error(screen.getByRole("img", { name: "Elden Ring" }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByTestId("ranked-game-tile-fallback")).toHaveTextContent(
      "ER"
    );
  });

  it("never renders fallback while useSteamGameData is loading", () => {
    mockedUseSteamGameData.mockReturnValue({
      appId: "",
      posterUrl: "",
      headerUrl: "",
      heroUrl: "",
      achievementsPct: 0,
      isLoading: true,
    });

    const { rerender } = render(<RankedGameTile name="League of Legends" />);

    expect(screen.getByTestId("ranked-game-tile-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("ranked-game-tile-fallback")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();

    // Once resolved with custom art, displays image without ever showing fallback
    mockedUseSteamGameData.mockReturnValue({
      appId: "",
      posterUrl: "/cache/game_artwork/lol_poster.png",
      headerUrl: "",
      heroUrl: "",
      achievementsPct: 0,
      isLoading: false,
    });

    rerender(<RankedGameTile name="League of Legends" />);

    expect(screen.queryByTestId("ranked-game-tile-loading")).toBeNull();
    expect(screen.queryByTestId("ranked-game-tile-fallback")).toBeNull();
    expect(
      (screen.getByRole("img", { name: "League of Legends" }) as HTMLImageElement)
        .src
    ).toContain("/cache/game_artwork/lol_poster.png");
  });

  it("resolves unlinked YouTube games without appid by name and shows fallback only after resolution yields no art", () => {
    mockedUseSteamGameData.mockReturnValue({
      appId: "",
      posterUrl: "",
      headerUrl: "",
      heroUrl: "",
      achievementsPct: 0,
      isLoading: false,
    });

    render(<RankedGameTile name="Hollow Knight" />);

    expect(mockedUseSteamGameData).toHaveBeenCalledWith("Hollow Knight", null);
    expect(screen.getByTestId("ranked-game-tile-fallback")).toHaveTextContent(
      "HK"
    );
  });

  it("renders a 2:3 poster-only tile with no caption text", () => {
    mockedUseSteamGameData.mockReturnValue({
      appId: "620",
      posterUrl: "https://example.com/portal2.jpg",
      headerUrl: "",
      heroUrl: "",
      achievementsPct: 0,
      isLoading: false,
    });

    render(<RankedGameTile name="Portal 2" appid={620} />);

    const tile = screen.getByTestId("ranked-game-tile");
    expect(tile.className).toContain("aspect-[2/3]");
    expect(tile.textContent).toBe("");
  });

  it("computes clean initials for single-word, multi-word, and blank titles", () => {
    expect(getGameInitials("Elden Ring")).toBe("ER");
    expect(getGameInitials("Terraria")).toBe("Te");
    expect(getGameInitials("  ")).toBe("?");
  });

  it("exposes accessible missing artwork label and reduced-motion loading state", () => {
    mockedUseSteamGameData.mockReturnValue({
      appId: "",
      posterUrl: "",
      headerUrl: "",
      heroUrl: "",
      achievementsPct: 0,
      isLoading: true,
    });

    const { rerender } = render(<RankedGameTile name="Outer Wilds" />);
    expect(screen.getByTestId("ranked-game-tile-loading").className).toContain(
      "motion-reduce:animate-none"
    );

    mockedUseSteamGameData.mockReturnValue({
      appId: "",
      posterUrl: "",
      headerUrl: "",
      heroUrl: "",
      achievementsPct: 0,
      isLoading: false,
    });

    rerender(<RankedGameTile name="Outer Wilds" />);
    expect(screen.getByTestId("ranked-game-tile-fallback")).toHaveAttribute(
      "aria-label",
      "Outer Wilds (missing artwork)"
    );
  });
});
