import React from "react";
import {
  render,
  screen,
  fireEvent,
  within,
  waitFor,
  act,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TierListBoard } from "../TierListBoard";
import { SteamGameInsight } from "../../../utils/steamInsightsUtils";
import { useSteamGameData } from "../../../hooks/useSteamGameData";
import { useLayoutMode } from "../../../hooks/useLayoutMode";

vi.mock("../../../hooks/useSteamGameData", () => ({
  useSteamGameData: vi.fn(),
}));

vi.mock("../../../hooks/useLayoutMode", () => ({
  useLayoutMode: vi.fn(),
}));

const mockedUseSteamGameData = vi.mocked(useSteamGameData);
const mockedUseLayoutMode = vi.mocked(useLayoutMode);

function makeGame(
  overrides: Partial<SteamGameInsight> & { appid: number; name: string }
): SteamGameInsight {
  return {
    playtimeHours: 10,
    playtimeForever: 600,
    playtime2Weeks: 0,
    headerUrl: `https://example.com/${overrides.appid}/header.jpg`,
    posterUrl: `https://example.com/${overrides.appid}/poster.jpg`,
    achievementsPct: 50,
    developers: "Studio",
    publishers: "Publisher",
    genres: "Action",
    ytVideosCount: 0,
    ytRecordedHours: 0,
    ...overrides,
  };
}

function createDataTransfer(appid: number) {
  const store: Record<string, string> = { "text/plain": String(appid) };
  return {
    effectAllowed: "move",
    dropEffect: "move",
    setData: (type: string, val: string) => {
      store[type] = val;
    },
    getData: (type: string) => store[type] ?? "",
  };
}

describe("TierListBoard", () => {
  const sampleGames: readonly SteamGameInsight[] = [
    makeGame({
      appid: 105600,
      name: "Terraria",
      playtimeHours: 250,
      playtimeForever: 15000,
      personalTier: "S",
      personalScore: 10,
    }),
    makeGame({
      appid: 292030,
      name: "The Witcher 3",
      playtimeHours: 120,
      playtimeForever: 7200,
      personalTier: "S",
      personalScore: 9,
    }),
    makeGame({
      appid: 550,
      name: "Left 4 Dead 2",
      playtimeHours: 60,
      playtimeForever: 3600,
      personalTier: "A",
      personalScore: 8,
    }),
    makeGame({
      appid: 400,
      name: "Portal",
      playtimeHours: 15,
      playtimeForever: 900,
    }),
    makeGame({
      appid: 1145360,
      name: "Hades",
      playtimeHours: 80,
      playtimeForever: 4800,
    }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockedUseLayoutMode.mockReturnValue("standard");
    mockedUseSteamGameData.mockImplementation((_name, appid) => ({
      appId: String(appid ?? ""),
      posterUrl: `https://example.com/${appid ?? 0}/poster.jpg`,
      headerUrl: "",
      heroUrl: "",
      achievementsPct: 0,
      isLoading: false,
    }));
  });

  it("renders S to D tier rows with empty dashed hints and an Unranked tray below", () => {
    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    for (const tier of ["S", "A", "B", "C", "D"] as const) {
      expect(screen.getByTestId(`tier-row-${tier}`)).toBeInTheDocument();
      expect(screen.getByTestId(`tier-label-${tier}`)).toHaveTextContent(tier);
    }

    expect(screen.getByTestId("tier-empty-hint-B")).toHaveTextContent(
      "Drop games here"
    );
    expect(screen.getByTestId("tier-empty-hint-C")).toBeInTheDocument();
    expect(screen.getByTestId("tier-empty-hint-D")).toBeInTheDocument();

    const sRow = screen.getByTestId("tier-row-S");
    expect(within(sRow).getByTestId("board-tile-105600")).toBeInTheDocument();
    expect(within(sRow).getByTestId("board-tile-292030")).toBeInTheDocument();

    const unrankedTray = screen.getByTestId("unranked-tray");
    expect(within(unrankedTray).getByTestId("board-tile-400")).toBeInTheDocument();
    expect(within(unrankedTray).getByTestId("board-tile-1145360")).toBeInTheDocument();
  });

  it("renders minimal tiles without score or Move dropdown and keeps hours hover-only", () => {
    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const tile = screen.getByTestId("board-tile-105600");
    expect(within(tile).queryByText("10/10")).toBeNull();
    expect(within(tile).queryByText("Move")).toBeNull();
    expect(within(tile).queryByRole("combobox")).toBeNull();

    const hours = screen.getByTestId("tile-hours-105600");
    expect(hours).toHaveTextContent("250h");
    expect(hours.className).toContain("opacity-0");
    expect(hours.className).toContain("group-hover:opacity-100");
  });

  it("persists tier and score when dropping an unranked tile onto a tier row", async () => {
    const onSaveRating = vi.fn().mockResolvedValue(undefined);
    const onMoveGame = vi.fn().mockResolvedValue(undefined);

    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={onSaveRating}
        onRemoveRating={vi.fn()}
        onMoveGame={onMoveGame}
      />
    );

    const unrankedTile = screen.getByTestId("board-tile-1145360");
    const tierBRow = screen.getByTestId("tier-row-B");
    const dt = createDataTransfer(1145360);

    fireEvent.dragStart(unrankedTile, { dataTransfer: dt });
    fireEvent.dragOver(tierBRow, { dataTransfer: dt });
    fireEvent.drop(tierBRow, { dataTransfer: dt });

    await waitFor(() => {
      expect(onSaveRating).toHaveBeenCalledWith(1145360, "B", 6, "");
    });
    expect(onMoveGame).not.toHaveBeenCalled();
  });

  it("persists tier and position when dropping an unranked tile before a rated tile", async () => {
    const onSaveRating = vi.fn().mockResolvedValue(undefined);
    const onMoveGame = vi.fn().mockResolvedValue(undefined);

    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={onSaveRating}
        onRemoveRating={vi.fn()}
        onMoveGame={onMoveGame}
      />
    );

    const unrankedTile = screen.getByTestId("board-tile-1145360");
    const anchorTile = screen.getByTestId("board-tile-292030");
    const dt = createDataTransfer(1145360);

    fireEvent.dragStart(unrankedTile, { dataTransfer: dt });
    fireEvent.dragOver(anchorTile, { dataTransfer: dt });
    fireEvent.drop(anchorTile, { dataTransfer: dt });

    await waitFor(() => {
      expect(onSaveRating).toHaveBeenCalledWith(1145360, "S", 10, "");
      expect(onMoveGame).toHaveBeenCalledWith(1145360, "S", 292030);
    });
  });

  it("reorders rated tiles inside a tier via drag and drop", async () => {
    const onMoveGame = vi.fn().mockResolvedValue(undefined);

    render(
      <TierListBoard
        games={sampleGames}
        positions={{ 105600: 0, 292030: 1 }}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={onMoveGame}
      />
    );

    const secondTile = screen.getByTestId("board-tile-292030");
    const firstTile = screen.getByTestId("board-tile-105600");
    const dt = createDataTransfer(292030);

    fireEvent.dragStart(secondTile, { dataTransfer: dt });
    fireEvent.dragOver(firstTile, { dataTransfer: dt });
    fireEvent.drop(firstTile, { dataTransfer: dt });

    await waitFor(() => {
      expect(onMoveGame).toHaveBeenCalledWith(292030, "S", 105600);
    });
  });

  it("clears rating when dragging a rated tile back to the Unranked tray", async () => {
    const onRemoveRating = vi.fn().mockResolvedValue(undefined);

    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={onRemoveRating}
        onMoveGame={vi.fn()}
      />
    );

    const ratedTile = screen.getByTestId("board-tile-550");
    const tray = screen.getByTestId("unranked-tray");
    const dt = createDataTransfer(550);

    fireEvent.dragStart(ratedTile, { dataTransfer: dt });
    fireEvent.dragOver(tray, { dataTransfer: dt });
    fireEvent.drop(tray, { dataTransfer: dt });

    await waitFor(() => {
      expect(onRemoveRating).toHaveBeenCalledWith(550);
    });
  });

  it("supports keyboard pickup, arrow key movement, and Enter to drop", async () => {
    const onSaveRating = vi.fn().mockResolvedValue(undefined);
    const onMoveGame = vi.fn().mockResolvedValue(undefined);

    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={onSaveRating}
        onRemoveRating={vi.fn()}
        onMoveGame={onMoveGame}
      />
    );

    const unrankedTile = screen.getByTestId("board-tile-400");
    act(() => {
      unrankedTile.focus();
    });

    fireEvent.keyDown(unrankedTile, { key: "Enter" });
    expect(screen.getByTestId("board-live-region")).toHaveTextContent(
      "Picked up Portal in Unranked"
    );

    fireEvent.keyDown(unrankedTile, { key: "ArrowUp" });
    const movedTile = screen.getByTestId("board-tile-400");
    expect(
      within(screen.getByTestId("tier-row-D")).getByTestId("board-tile-400")
    ).toBeInTheDocument();
    expect(document.activeElement).toBe(movedTile);

    fireEvent.keyDown(movedTile, { key: "Enter" });
    await waitFor(() => {
      expect(onSaveRating).toHaveBeenCalledWith(400, "D", 2, "");
    });
  });

  it("cancels keyboard move on Escape without persisting", () => {
    const onMoveGame = vi.fn();

    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={onMoveGame}
      />
    );

    const tile = screen.getByTestId("board-tile-550");
    fireEvent.keyDown(tile, { key: "Enter" });
    fireEvent.keyDown(screen.getByTestId("board-tile-550"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByTestId("board-tile-550"), { key: "Escape" });

    expect(onMoveGame).not.toHaveBeenCalled();
    expect(
      within(screen.getByTestId("tier-row-A")).getByTestId("board-tile-550")
    ).toBeInTheDocument();
  });

  it("respects eligibleAppIds for annual scope while keeping Global scope unfiltered", () => {
    const { rerender } = render(
      <TierListBoard
        games={sampleGames}
        eligibleAppIds={new Set([400])}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const tray = screen.getByTestId("unranked-tray");
    expect(within(tray).getByTestId("board-tile-400")).toBeInTheDocument();
    expect(within(tray).queryByTestId("board-tile-1145360")).toBeNull();

    rerender(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    expect(within(tray).getByTestId("board-tile-400")).toBeInTheDocument();
    expect(within(tray).getByTestId("board-tile-1145360")).toBeInTheDocument();
  });

  it("shows all unranked catalog games without a 10-game cap in Global scope", () => {
    const manyGames = Array.from({ length: 14 }, (_, idx) =>
      makeGame({
        appid: 1000 + idx,
        name: `Catalog Game ${idx + 1}`,
        playtimeForever: (14 - idx) * 60,
        playtimeHours: 14 - idx,
      })
    );

    render(
      <TierListBoard
        games={manyGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const tray = screen.getByTestId("unranked-tray");
    expect(tray).toHaveTextContent("Unranked (14)");
    expect(within(tray).getAllByTestId(/^board-tile-/)).toHaveLength(14);
  });

  it("reorders Global unranked tray between Most played and Recently played", () => {
    const games = [
      makeGame({
        appid: 101,
        name: "Most Played Old",
        playtimeForever: 10000,
        playtimeHours: 166.7,
        rtime_last_played: 1000,
      }),
      makeGame({
        appid: 102,
        name: "Recent Short",
        playtimeForever: 120,
        playtimeHours: 2,
        rtime_last_played: 5000,
      }),
    ];

    render(
      <TierListBoard
        games={games}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const mostBtn = screen.getByTestId("unranked-sort-most_played");
    const recentBtn = screen.getByTestId("unranked-sort-recently_played");
    expect(mostBtn).toHaveAttribute("aria-pressed", "true");
    expect(recentBtn).toHaveAttribute("aria-pressed", "false");

    const gridBefore = screen.getByTestId("unranked-grid");
    const idsBefore = within(gridBefore)
      .getAllByTestId(/^board-tile-/)
      .map((el) => el.getAttribute("data-testid"));
    expect(idsBefore).toEqual(["board-tile-101", "board-tile-102"]);

    fireEvent.click(recentBtn);
    expect(recentBtn).toHaveAttribute("aria-pressed", "true");

    const idsAfter = within(screen.getByTestId("unranked-grid"))
      .getAllByTestId(/^board-tile-/)
      .map((el) => el.getAttribute("data-testid"));
    expect(idsAfter).toEqual(["board-tile-102", "board-tile-101"]);
  });

  it("reorders Annual unranked tray using playedSeconds and lastPlayedAt", () => {
    const games = [
      makeGame({
        appid: 201,
        name: "Annual Heavy",
        playtimeForever: 100,
        playedSeconds: 36000,
        lastPlayedAt: "2026-01-10T10:00:00Z",
      }),
      makeGame({
        appid: 202,
        name: "Annual Recent",
        playtimeForever: 9000,
        playedSeconds: 1800,
        lastPlayedAt: "2026-11-20T10:00:00Z",
      }),
    ];

    render(
      <TierListBoard
        games={games}
        eligibleAppIds={new Set([201, 202])}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const idsMost = within(screen.getByTestId("unranked-grid"))
      .getAllByTestId(/^board-tile-/)
      .map((el) => el.getAttribute("data-testid"));
    expect(idsMost).toEqual(["board-tile-201", "board-tile-202"]);

    fireEvent.click(screen.getByTestId("unranked-sort-recently_played"));

    const idsRecent = within(screen.getByTestId("unranked-grid"))
      .getAllByTestId(/^board-tile-/)
      .map((el) => el.getAttribute("data-testid"));
    expect(idsRecent).toEqual(["board-tile-202", "board-tile-201"]);
  });

  it("applies responsive breakpoint classes to tiles, tier labels, rows, and board width cap", () => {
    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const board = screen.getByTestId("tier-list-board");
    expect(board.className).toContain("w-full");
    expect(board.className).toContain("min-w-0");
    expect(board.className).toContain("max-w-none");
    expect(board.className).not.toContain("max-w-[1600px]");
    expect(board.className).not.toContain("mx-auto");

    const tile = screen.getByTestId("board-tile-105600");
    for (const cls of ["w-16", "sm:w-20", "2xl:w-24", "ultra:w-28"]) {
      expect(tile.className).toContain(cls);
    }
    expect(tile.className).toContain("overflow-hidden");
    expect(tile.className).toContain("focus-visible:ring-inset");
    expect(tile.className).not.toContain("ring-offset-1");

    const label = screen.getByTestId("tier-label-S");
    for (const cls of ["w-16", "sm:w-20", "2xl:w-24", "ultra:w-28"]) {
      expect(label.className).toContain(cls);
    }

    const row = screen.getByTestId("tier-row-S");
    for (const cls of [
      "min-h-24",
      "sm:min-h-[7.5rem]",
      "2xl:min-h-36",
      "ultra:min-h-[10.5rem]",
    ]) {
      expect(row.className).toContain(cls);
    }

    const emptyHint = screen.getByTestId("tier-empty-hint-B");
    for (const cls of [
      "min-h-24",
      "sm:min-h-[7.5rem]",
      "2xl:min-h-36",
      "ultra:min-h-[10.5rem]",
    ]) {
      expect(emptyHint.className).toContain(cls);
    }
  });

  it("renders stacked tray below the board in standard mode without sticky scroll", () => {
    mockedUseLayoutMode.mockReturnValue("standard");
    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const layout = screen.getByTestId("tier-board-layout");
    expect(layout).toHaveAttribute("data-layout-mode", "standard");
    expect(layout.className).toContain("flex-col");
    expect(layout.className).not.toContain("grid-cols-[minmax(0,1fr)_360px]");

    const tray = screen.getByTestId("unranked-tray");
    expect(tray).toHaveAttribute("data-layout-mode", "standard");
    expect(tray.className).not.toContain("sticky");

    const grid = screen.getByTestId("unranked-grid");
    expect(grid.className).not.toContain("overflow-y-auto");
  });

  it("renders sticky scrollable side-column tray in ultrawide mode", () => {
    mockedUseLayoutMode.mockReturnValue("ultrawide");
    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const board = screen.getByTestId("tier-list-board");
    expect(board.className).toContain("max-w-none");

    const layout = screen.getByTestId("tier-board-layout");
    expect(layout).toHaveAttribute("data-layout-mode", "ultrawide");
    expect(layout.className).toContain("grid-cols-[minmax(0,1fr)_360px]");

    const tray = screen.getByTestId("unranked-tray");
    expect(tray).toHaveAttribute("data-layout-mode", "ultrawide");
    expect(tray.className).toContain("sticky");
    expect(tray.className).toContain("max-h-[calc(100vh-9rem)]");

    const grid = screen.getByTestId("unranked-grid");
    expect(grid.className).toContain("overflow-y-auto");
  });

  it("supports dragging from tray to a tier and back in ultrawide mode", async () => {
    mockedUseLayoutMode.mockReturnValue("ultrawide");
    const onSaveRating = vi.fn().mockResolvedValue(undefined);
    const onRemoveRating = vi.fn().mockResolvedValue(undefined);

    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={onSaveRating}
        onRemoveRating={onRemoveRating}
        onMoveGame={vi.fn()}
      />
    );

    const unrankedTile = screen.getByTestId("board-tile-400");
    const tierBRow = screen.getByTestId("tier-row-B");
    const dtToTier = createDataTransfer(400);

    fireEvent.dragStart(unrankedTile, { dataTransfer: dtToTier });
    fireEvent.dragOver(tierBRow, { dataTransfer: dtToTier });
    fireEvent.drop(tierBRow, { dataTransfer: dtToTier });

    await waitFor(() => {
      expect(onSaveRating).toHaveBeenCalledWith(400, "B", 6, "");
    });

    const rankedTile = screen.getByTestId("board-tile-105600");
    const unrankedTray = screen.getByTestId("unranked-tray");
    const dtToTray = createDataTransfer(105600);

    fireEvent.dragStart(rankedTile, { dataTransfer: dtToTray });
    fireEvent.dragOver(unrankedTray, { dataTransfer: dtToTray });
    fireEvent.drop(unrankedTray, { dataTransfer: dtToTray });

    await waitFor(() => {
      expect(onRemoveRating).toHaveBeenCalledWith(105600);
    });
  });

  it("distinguishes tier labels, grabbed selection, and drop targets without relying on color", () => {
    render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    for (const tier of ["S", "A", "B", "C", "D"] as const) {
      const label = screen.getByTestId(`tier-label-${tier}`);
      expect(label).toHaveAttribute("aria-label", `Tier ${tier}`);
      expect(label).toHaveAttribute("data-tier", tier);
    }

    const grabbedTile = screen.getByTestId("board-tile-105600");
    fireEvent.keyDown(grabbedTile, { key: "Enter" });
    expect(grabbedTile).toHaveAttribute("data-grabbed", "true");
    expect(grabbedTile.className).toContain("ring-accent");
    expect(grabbedTile.className).toContain("ring-inset");

    const dropTile = screen.getByTestId("board-tile-292030");
    const dt = createDataTransfer(105600);
    fireEvent.dragOver(dropTile, { dataTransfer: dt });
    expect(dropTile).toHaveAttribute("data-drop-target", "true");
    expect(dropTile.className).toContain("ring-info");
    expect(dropTile.className).toContain("ring-inset");

    const hours = screen.getByTestId("tile-hours-105600");
    expect(hours.className).toContain("text-xs");
    expect(hours.className).toContain("motion-reduce:transition-none");

    const tray = screen.getByTestId("unranked-tray");
    fireEvent.dragOver(tray, { dataTransfer: dt });
    expect(tray).toHaveAttribute("data-drop-target", "true");
    expect(tray.className).toContain("border-info");
  });

  it("shows a tooltip for long game titles on focus and surfaces dismissible errors", async () => {
    const longTitle = "Extremely Long Game Title That Should Remain Readable On Focus";
    const onSaveRating = vi.fn().mockRejectedValue(new Error("Save failed"));
    const games = [
      makeGame({
        appid: 999,
        name: longTitle,
        playtimeHours: 12,
        playtimeForever: 720,
      }),
    ];

    render(
      <TierListBoard
        games={games}
        onSaveRating={onSaveRating}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn()}
      />
    );

    const tile = screen.getByTestId("board-tile-999");
    fireEvent.focus(tile);
    expect(screen.getByRole("tooltip")).toHaveTextContent(longTitle);

    const dt = createDataTransfer(999);
    fireEvent.dragStart(tile, { dataTransfer: dt });
    fireEvent.dragOver(screen.getByTestId("tier-row-A"), { dataTransfer: dt });
    fireEvent.drop(screen.getByTestId("tier-row-A"), { dataTransfer: dt });

    const alert = await screen.findByTestId("tier-board-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.className).toContain("text-destructive");

    const dismiss = within(alert).getByRole("button", { name: "Dismiss error" });
    fireEvent.click(dismiss);
    expect(screen.queryByTestId("tier-board-error")).toBeNull();
  });

  it("switches between standard and ultrawide without persisting order or losing keyboard grab", () => {
    const onSaveRating = vi.fn();
    const onRemoveRating = vi.fn();
    const onMoveGame = vi.fn();
    mockedUseLayoutMode.mockReturnValue("standard");

    const { rerender } = render(
      <TierListBoard
        games={sampleGames}
        onSaveRating={onSaveRating}
        onRemoveRating={onRemoveRating}
        onMoveGame={onMoveGame}
      />
    );

    const tile = screen.getByTestId("board-tile-400");
    fireEvent.keyDown(tile, { key: "Enter" });
    expect(tile).toHaveAttribute("data-grabbed", "true");

    const dt = createDataTransfer(400);
    fireEvent.dragOver(screen.getByTestId("tier-row-B"), { dataTransfer: dt });
    expect(screen.getByTestId("tier-row-B")).toHaveAttribute(
      "data-drop-target",
      "true"
    );

    mockedUseLayoutMode.mockReturnValue("ultrawide");
    rerender(
      <TierListBoard
        games={sampleGames}
        onSaveRating={onSaveRating}
        onRemoveRating={onRemoveRating}
        onMoveGame={onMoveGame}
      />
    );

    expect(screen.getByTestId("tier-board-layout")).toHaveAttribute(
      "data-layout-mode",
      "ultrawide"
    );
    expect(screen.getByTestId("tier-row-B")).not.toHaveAttribute(
      "data-drop-target"
    );
    expect(screen.getByTestId("board-tile-400")).toHaveAttribute(
      "data-grabbed",
      "true"
    );
    expect(onSaveRating).not.toHaveBeenCalled();
    expect(onRemoveRating).not.toHaveBeenCalled();
    expect(onMoveGame).not.toHaveBeenCalled();

    mockedUseLayoutMode.mockReturnValue("standard");
    rerender(
      <TierListBoard
        games={sampleGames}
        onSaveRating={onSaveRating}
        onRemoveRating={onRemoveRating}
        onMoveGame={onMoveGame}
      />
    );

    expect(screen.getByTestId("unranked-tray")).toHaveAttribute(
      "data-layout-mode",
      "standard"
    );
    expect(
      within(screen.getByTestId("unranked-tray")).getByTestId("board-tile-400")
    ).toBeInTheDocument();
    expect(onSaveRating).not.toHaveBeenCalled();
    expect(onRemoveRating).not.toHaveBeenCalled();
    expect(onMoveGame).not.toHaveBeenCalled();
  });
});
