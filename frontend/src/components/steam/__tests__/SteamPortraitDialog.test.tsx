import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import type { SteamGameInsight } from "../../../utils/steamInsightsUtils";
import type { PortraitController, PortraitState } from "../useSteamPortrait";
import type { PortraitOptions, PortraitPage } from "../steamPortraitLayout";

const { mockUseSteamPortrait } = vi.hoisted(() => ({
  mockUseSteamPortrait: vi.fn(),
}));

vi.mock("../useSteamPortrait", () => ({
  useSteamPortrait: mockUseSteamPortrait,
}));

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  SaveSteamPortrait: vi.fn(),
}));

import { SteamPortraitDialog } from "../SteamPortraitDialog";

function makeGame(
  appid: number,
  name: string,
  tier: "S" | "A" | "B" | "C" | "D" = "S"
): SteamGameInsight {
  return {
    appid,
    name,
    playtimeHours: 12,
    playtimeForever: 720,
    playtime2Weeks: 0,
    headerUrl: "",
    posterUrl: "",
    achievementsPct: 0,
    developers: "",
    publishers: "",
    genres: "",
    isUtility: false,
    ytVideosCount: 0,
    ytRecordedHours: 0,
    personalTier: tier,
    personalScore: 9,
    personalNotes: "",
  };
}

function makeOptions(overrides: Partial<PortraitOptions> = {}): PortraitOptions {
  return {
    format: "story",
    mode: "single",
    style: "classic",
    hidden: new Set<number>(),
    hours: false,
    scores: false,
    summary: false,
    emptyTiers: false,
    ...overrides,
  };
}

function makePage(overrides: Partial<PortraitPage> = {}): PortraitPage {
  const options = overrides.options ?? makeOptions();
  return {
    columns: 5,
    width: 172,
    options,
    scope: "2026",
    format: options.format,
    total: 1,
    number: 1,
    count: 2,
    rows: [
      {
        tier: "S",
        games: [
          { appid: 1, name: "Hades", hours: 12, score: 9 },
          { appid: 2, name: "Celeste", hours: 8, score: 10 },
        ],
      },
    ],
    ...overrides,
  };
}

function makeController(
  state: PortraitState,
  overrides: Partial<PortraitController> = {}
): PortraitController {
  const options = overrides.options ?? makeOptions();
  return {
    state,
    format: options.format,
    page: overrides.page !== undefined ? overrides.page : makePage({ options }),
    canvasRef: React.createRef<HTMLCanvasElement>() as React.RefObject<HTMLCanvasElement>,
    options,
    update: vi.fn(),
    copy: vi.fn().mockResolvedValue(undefined),
    goTo: vi.fn(),
    retry: vi.fn(),
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function installDialogMocks() {
  const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  });
  const close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  });
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = close;
  return { showModal, close };
}

describe("SteamPortraitDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installDialogMocks();
  });

  it("opens via showModal, focuses close button initially, and restores trigger focus on unmount", () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Trigger";
    document.body.appendChild(trigger);
    trigger.focus();

    const controller = makeController({ status: "ready", missing: 0, message: "" });
    mockUseSteamPortrait.mockReturnValue(controller);
    const onClose = vi.fn();

    const { unmount } = render(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades"), makeGame(2, "Celeste")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={2026}
        onClose={onClose}
      />
    );

    const dialog = screen.getByTestId("steam-portrait-dialog");
    expect(dialog).toBeInTheDocument();
    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("portrait-close-btn"));
    expect(onClose).toHaveBeenCalledTimes(1);

    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("blocks Escape dismissal and locks controls while saving or copying", () => {
    const onClose = vi.fn();
    const controller = makeController({
      status: "saving",
      missing: 0,
      message: "Saving PNG...",
    });
    mockUseSteamPortrait.mockReturnValue(controller);

    const { rerender } = render(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades"), makeGame(2, "Celeste")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={2026}
        onClose={onClose}
      />
    );

    const dialog = screen.getByTestId("steam-portrait-dialog");
    const cancelEvent = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    expect(screen.getByTestId("portrait-save-btn")).toBeDisabled();
    expect(screen.getByTestId("portrait-copy-btn")).toBeDisabled();
    expect(screen.getByTestId("portrait-format-post")).toBeDisabled();
    expect(screen.getByTestId("portrait-close-btn")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Saving PNG...");

    mockUseSteamPortrait.mockReturnValue(
      makeController({ status: "copying", missing: 0, message: "Copying image..." })
    );
    rerender(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades"), makeGame(2, "Celeste")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={2026}
        onClose={onClose}
      />
    );

    expect(screen.getByTestId("portrait-save-btn")).toBeDisabled();
    expect(screen.getByTestId("portrait-copy-btn")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Copying image...");
  });

  it("renders loading skeleton, error retry, missing-cover warning, and empty recovery", () => {
    const retry = vi.fn();
    const update = vi.fn();
    const onClose = vi.fn();

    mockUseSteamPortrait.mockReturnValue(makeController({ status: "loading" }, { retry, update }));
    const { rerender } = render(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades"), makeGame(2, "Celeste")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={2026}
        onClose={onClose}
      />
    );
    expect(screen.getByTestId("portrait-skeleton")).toBeInTheDocument();
    expect(screen.getByTestId("portrait-save-btn")).toBeDisabled();
    expect(screen.getByTestId("portrait-copy-btn")).toBeDisabled();

    mockUseSteamPortrait.mockReturnValue(
      makeController({ status: "error", message: "Render boom" }, { retry, update, page: undefined })
    );
    rerender(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades"), makeGame(2, "Celeste")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={2026}
        onClose={onClose}
      />
    );
    expect(screen.getByText("Render boom")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("portrait-retry-btn"));
    expect(retry).toHaveBeenCalledTimes(1);

    mockUseSteamPortrait.mockReturnValue(
      makeController({ status: "ready", missing: 1, message: "" }, { retry, update })
    );
    rerender(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades"), makeGame(2, "Celeste")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={2026}
        onClose={onClose}
      />
    );
    expect(screen.getByTestId("portrait-missing-warning")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("portrait-retry-btn"));
    expect(retry).toHaveBeenCalledTimes(2);

    mockUseSteamPortrait.mockReturnValue(
      makeController(
        { status: "empty" },
        { page: undefined, options: makeOptions({ hidden: new Set([1, 2]) }), update }
      )
    );
    rerender(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades"), makeGame(2, "Celeste")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={2026}
        onClose={onClose}
      />
    );
    expect(screen.getByTestId("portrait-empty-state")).toBeInTheDocument();
    expect(screen.getByTestId("portrait-restore-all")).toBeEnabled();
    fireEvent.click(screen.getByTestId("portrait-back-btn"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("handles overflow Switch to carousel, option toggles, checklist hide/restore, and pagination", () => {
    const update = vi.fn();
    const goTo = vi.fn();
    const save = vi.fn().mockResolvedValue(undefined);
    const copy = vi.fn().mockResolvedValue(undefined);

    mockUseSteamPortrait.mockReturnValue(
      makeController({ status: "overflow" }, { page: undefined, update, goTo, save, copy })
    );
    const { rerender } = render(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades", "S"), makeGame(2, "Celeste", "A")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={0}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByTestId("portrait-overflow-state")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("portrait-switch-carousel"));
    expect(update).toHaveBeenCalledWith({ mode: "carousel" });

    const page2 = makePage({ number: 2, total: 3, scope: "Global" });
    mockUseSteamPortrait.mockReturnValue(
      makeController(
        { status: "ready", missing: 0, message: "" },
        {
          page: page2,
          options: makeOptions({ mode: "carousel" }),
          update,
          goTo,
          save,
          copy,
        }
      )
    );
    rerender(
      <SteamPortraitDialog
        games={[makeGame(1, "Hades", "S"), makeGame(2, "Celeste", "A")]}
        positions={{}}
        personalPlaytimeKnown={{ 1: true, 2: true }}
        year={0}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText(/Global ranking/i)).toBeInTheDocument();
    expect(screen.getByTestId("portrait-page-indicator")).toHaveTextContent("Page 2 of 3");

    fireEvent.click(screen.getByTestId("portrait-prev-page"));
    expect(goTo).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByTestId("portrait-next-page"));
    expect(goTo).toHaveBeenCalledWith(3);

    fireEvent.click(screen.getByTestId("portrait-format-post"));
    expect(update).toHaveBeenCalledWith({ format: "post" });
    fireEvent.click(screen.getByTestId("portrait-style-blurred"));
    expect(update).toHaveBeenCalledWith({ style: "blurred" });
    fireEvent.click(screen.getByTestId("portrait-toggle-hours"));
    expect(update).toHaveBeenCalledWith({ hours: true });

    const checklist = screen.getByTestId("portrait-game-checklist");
    expect(within(checklist).getByText("Hades")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("portrait-game-toggle-1"));
    expect(update).toHaveBeenCalledWith({ hidden: new Set([1]) });

    fireEvent.change(screen.getByTestId("portrait-game-search"), {
      target: { value: "Celeste" },
    });
    expect(within(checklist).queryByText("Hades")).not.toBeInTheDocument();
    expect(within(checklist).getByText("Celeste")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("portrait-save-btn"));
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("portrait-copy-btn"));
    expect(copy).toHaveBeenCalledTimes(1);
  });
});
