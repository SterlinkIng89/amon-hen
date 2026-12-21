import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GameNotesDrawer } from "../GameNotesDrawer";
import { TierListBoard } from "../TierListBoard";
import type { SteamGameInsight } from "../../../utils/steamInsightsUtils";

vi.mock("../../../hooks/useSteamGameData", () => ({
  useSteamGameData: (name: string, appid?: number | null) => ({
    posterUrl: appid ? `https://cdn.example.com/${appid}-poster.jpg` : null,
    headerUrl: null,
    heroUrl: null,
    isLoading: false,
    error: null,
    resolvedName: name,
  }),
}));

function makeGame(overrides: Partial<SteamGameInsight> = {}): SteamGameInsight {
  return {
    appid: 100,
    name: "Hades",
    playtimeHours: 42.5,
    playtimeForever: 2550,
    playtime2Weeks: 0,
    headerUrl: "",
    posterUrl: "",
    achievementsPct: 100,
    developers: "Supergiant Games",
    publishers: "Supergiant Games",
    genres: "Action, Roguelike",
    ytVideosCount: 0,
    ytRecordedHours: 0,
    personalTier: "S",
    personalScore: 10,
    personalNotes: "Initial global notes",
    ...overrides,
  };
}

describe("GameNotesDrawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when game is null", () => {
    const { container } = render(
      <GameNotesDrawer game={null} onSave={vi.fn()} onClose={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders poster, title, hours, read-only tier, scope, notes textarea, and no score input", () => {
    const game = makeGame();
    render(
      <GameNotesDrawer
        game={game}
        scopeLabel="2026"
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("ranked-game-tile")).toBeInTheDocument();
    expect(screen.getByTestId("game-notes-title")).toHaveTextContent("Hades");
    expect(screen.getByTestId("game-notes-hours")).toHaveTextContent("42.5h played");
    expect(screen.getByTestId("game-notes-tier")).toHaveTextContent("Tier S");
    expect(screen.getByTestId("game-notes-scope")).toHaveTextContent("Scope: 2026");

    const textarea = screen.getByTestId("game-notes-textarea") as HTMLTextAreaElement;
    expect(textarea.value).toBe("Initial global notes");

    expect(screen.queryByLabelText(/score/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tier-editor-score")).not.toBeInTheDocument();
  });

  it("shows Unknown hours and Unranked badge when playtime is unknown and tier is unset", () => {
    const game = makeGame({
      personalTier: undefined,
      personalScore: undefined,
      personalNotes: "",
    });
    render(
      <GameNotesDrawer
        game={game}
        personalPlaytimeKnown={false}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("game-notes-hours")).toHaveTextContent("Unknown hours");
    expect(screen.getByTestId("game-notes-tier")).toHaveTextContent("Unranked");
  });

  it("closes on Escape key and outside backdrop click, but not when clicking inside", () => {
    const onClose = vi.fn();
    render(
      <GameNotesDrawer game={makeGame()} onSave={vi.fn()} onClose={onClose} />,
    );

    fireEvent.click(screen.getByTestId("game-notes-drawer"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("game-notes-drawer-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("calls onSave with appid and updated notes, showing pending state while saving", async () => {
    let resolveSave!: () => void;
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );

    render(
      <GameNotesDrawer game={makeGame()} onSave={onSave} onClose={vi.fn()} />,
    );

    const textarea = screen.getByTestId("game-notes-textarea");
    fireEvent.change(textarea, { target: { value: "Updated 2026 thoughts" } });

    const saveBtn = screen.getByTestId("game-notes-save");
    fireEvent.click(saveBtn);

    expect(onSave).toHaveBeenCalledWith(100, "Updated 2026 thoughts");
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveTextContent("Saving...");

    resolveSave();
    await waitFor(() => {
      expect(saveBtn).not.toBeDisabled();
      expect(saveBtn).toHaveTextContent("Save");
    });
  });

  it("shows an error alert when onSave rejects", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("Disk full"));
    render(
      <GameNotesDrawer game={makeGame()} onSave={onSave} onClose={vi.fn()} />,
    );

    fireEvent.click(screen.getByTestId("game-notes-save"));

    const alert = await screen.findByTestId("game-notes-error");
    expect(alert).toHaveTextContent("Disk full");
  });

  it("disables saving for unranked games in Global scope", () => {
    const onSave = vi.fn();
    const unranked = makeGame({
      personalTier: undefined,
      personalScore: undefined,
      personalNotes: "",
    });
    render(
      <GameNotesDrawer
        game={unranked}
        isGlobalScope={true}
        scopeLabel="Global"
        onSave={onSave}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("game-notes-unranked-hint")).toBeInTheDocument();
    expect(screen.getByTestId("game-notes-save")).toBeDisabled();
    fireEvent.click(screen.getByTestId("game-notes-save"));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("opens from TierListBoard tile click, saves notes without changing tier/position, and closes on Escape or outside click", async () => {
    const onSaveRating = vi.fn();
    const onRemoveRating = vi.fn();
    const onMoveGame = vi.fn().mockResolvedValue(undefined);
    const onSaveNotes = vi.fn().mockResolvedValue(undefined);

    const games: SteamGameInsight[] = [
      makeGame({ appid: 100, name: "Hades", personalTier: "S", personalNotes: "Run 1" }),
      makeGame({ appid: 200, name: "Celeste", personalTier: "A", personalNotes: "Climb" }),
    ];

    render(
      <TierListBoard
        games={games}
        positions={{ 100: 1, 200: 1 }}
        scopeLabel="2026"
        onSaveRating={onSaveRating}
        onRemoveRating={onRemoveRating}
        onMoveGame={onMoveGame}
        onSaveNotes={onSaveNotes}
      />,
    );

    expect(screen.queryByTestId("game-notes-drawer")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("board-tile-100"));

    expect(screen.getByTestId("game-notes-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("game-notes-title")).toHaveTextContent("Hades");
    expect(screen.getByTestId("game-notes-tier")).toHaveTextContent("Tier S");

    fireEvent.change(screen.getByTestId("game-notes-textarea"), {
      target: { value: "Beat Heat 32" },
    });
    fireEvent.click(screen.getByTestId("game-notes-save"));

    await waitFor(() => {
      expect(onSaveNotes).toHaveBeenCalledWith(100, "Beat Heat 32");
    });
    expect(onSaveRating).not.toHaveBeenCalled();
    expect(onMoveGame).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("game-notes-drawer")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("board-tile-200"));
    expect(screen.getByTestId("game-notes-title")).toHaveTextContent("Celeste");

    fireEvent.click(screen.getByTestId("game-notes-drawer-backdrop"));
    expect(screen.queryByTestId("game-notes-drawer")).not.toBeInTheDocument();
  });

  it("does not trigger onSave on focus or blur changes", () => {
    const onSave = vi.fn();
    render(
      <GameNotesDrawer game={makeGame()} onSave={onSave} onClose={vi.fn()} />,
    );

    const textarea = screen.getByTestId("game-notes-textarea");
    fireEvent.change(textarea, { target: { value: "Draft edit" } });
    fireEvent.blur(textarea);
    fireEvent.focus(screen.getByTestId("game-notes-close"));

    expect(onSave).not.toHaveBeenCalled();
  });

  it("traps Tab focus inside the drawer and focuses Close when textarea is disabled", () => {
    const unranked = makeGame({
      personalTier: undefined,
      personalScore: undefined,
      personalNotes: "",
    });
    render(
      <GameNotesDrawer
        game={unranked}
        isGlobalScope={true}
        scopeLabel="Global"
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const closeIconBtn = screen.getByTestId("game-notes-close");
    const cancelBtn = screen.getByTestId("game-notes-cancel");
    expect(closeIconBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(cancelBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab" });
    expect(closeIconBtn).toHaveFocus();
  });
});
