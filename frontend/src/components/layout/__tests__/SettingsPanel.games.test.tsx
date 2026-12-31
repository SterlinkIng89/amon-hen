import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import SettingsPanel from "../SettingsPanel";
import * as appBackend from "../../../../wailsjs/go/backend/App";
import { backend } from "../../../../wailsjs/go/models";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  IsYouTubeAuthed: vi.fn().mockResolvedValue(true),
  GetYouTubeChannelInfo: vi.fn().mockResolvedValue({
    id: "channel-123",
    title: "Test Channel",
    thumbnail: "https://example.com/thumb.png",
  }),
  LoadConfig: vi.fn().mockResolvedValue({
    folders: ["/test"],
    game_profiles: {
      "Apex Legends": {
        type: "multiplayer",
        titleTemplate: "{game} - {gamemode} - {date}",
        modes: ["Ranked", "Trios"],
      },
      "Elden Ring": {
        type: "singleplayer",
        titleTemplate: "",
        modes: [],
      },
    },
    tag_playlists: {},
    steam_id: "",
    steam_api_key: "",
    title_separator: " - ",
  }),
  GetAutoLaunch: vi.fn().mockResolvedValue(false),
  GetWatchFolderEnabled: vi.fn().mockResolvedValue(false),
  GetAllGameTags: vi.fn().mockResolvedValue(["Apex Legends", "Elden Ring", "Valorant", "Overwatch"]),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetDefaultExportFolder: vi.fn().mockResolvedValue(""),
  SaveGameProfile: vi.fn().mockResolvedValue(undefined),
  DeleteGameProfile: vi.fn().mockResolvedValue(undefined),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(undefined),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetSteamGridDBAPIKey: vi.fn().mockResolvedValue(""),
  SaveSteamGridDBAPIKey: vi.fn().mockResolvedValue(undefined),
  GetSteamGameAssets: vi.fn().mockResolvedValue({ heroUrl: "", headerUrl: "", posterUrl: "" }),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
  GetBackupStatus: vi.fn().mockResolvedValue({
    backupFolder: "",
    totalBackedUp: 0,
    totalBytes: 0,
    lastBackupAt: 0,
    enabledFolders: [],
  }),
  SetBackupFolder: vi.fn().mockResolvedValue(undefined),
  SelectBackupFolder: vi.fn().mockResolvedValue(""),
}));

vi.mock("../../../hooks/useRecentTags", () => ({
  useRecentTags: vi.fn().mockReturnValue({
    suggestions: ["Hollow Knight", "Apex Legends", "Valorant"],
    addRecentTag: vi.fn(),
  }),
}));

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn().mockReturnValue(() => {}),
  EventsOff: vi.fn(),
  BrowserOpenURL: vi.fn(),
}));

describe("SettingsPanel - Games & Titles Tab (#157)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Tag Studio launcher and triggers onOpenTagManagement", async () => {
    const onOpenTagManagement = vi.fn();
    render(<SettingsPanel open={true} onClose={() => {}} onOpenTagManagement={onOpenTagManagement} />);

    const gamesTab = await screen.findByRole("tab", { name: /games & titles/i });
    fireEvent.click(gamesTab);

    const launcherBtn = await screen.findByRole("button", { name: /open full tag & playlist studio/i });
    expect(launcherBtn).toBeInTheDocument();

    fireEvent.click(launcherBtn);
    expect(onOpenTagManagement).toHaveBeenCalled();
  });

  it("renders datalist tag suggestions excluding tags that already have a profile", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const gamesTab = await screen.findByRole("tab", { name: /games & titles/i });
    fireEvent.click(gamesTab);

    const addBtn = await screen.findByRole("button", { name: /add profile/i });
    fireEvent.click(addBtn);

    const tagInput = screen.getByPlaceholderText(/game tag/i);
    expect(tagInput).toHaveAttribute("list", "game-tag-suggestions");

    const datalist = document.getElementById("game-tag-suggestions") as HTMLDataListElement | null;
    expect(datalist).toBeInTheDocument();

    const options = Array.from(datalist?.querySelectorAll("option") || []).map(
      (opt) => (opt as HTMLOptionElement).value,
    );

    // Unconfigured tags must appear in suggestions
    expect(options).toContain("Valorant");
    expect(options).toContain("Overwatch");
    expect(options).toContain("Hollow Knight");

    // Existing profiles must be excluded
    expect(options).not.toContain("Apex Legends");
    expect(options).not.toContain("Elden Ring");
  });

  it("appends variable chips to title template with spacing and updates live preview", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const gamesTab = await screen.findByRole("tab", { name: /games & titles/i });
    fireEvent.click(gamesTab);

    // Click "+ Add Profile"
    const addBtn = await screen.findByRole("button", { name: /add profile/i });
    fireEvent.click(addBtn);

    // Template input
    const templateInput = screen.getByPlaceholderText(/e\.g\. \{event\}/i) as HTMLInputElement;
    expect(templateInput).toBeInTheDocument();

    // Clear default template
    fireEvent.change(templateInput, { target: { value: "" } });

    // Click chip {game}
    const gameChip = screen.getByRole("button", { name: "{game}" });
    fireEvent.click(gameChip);
    expect(templateInput.value).toBe("{game}");

    // Click chip {event} - should append with leading space
    const eventChip = screen.getByRole("button", { name: "{event}" });
    fireEvent.click(eventChip);
    expect(templateInput.value).toBe("{game} {event}");

    const preview = screen.getByTestId("profile-title-preview");
    expect(preview).toBeInTheDocument();
  });

  it("renders profile cards with type badges and supports inline delete without window.confirm", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const gamesTab = await screen.findByRole("tab", { name: /games & titles/i });
    fireEvent.click(gamesTab);

    // Check profiles loaded
    expect(await screen.findByText("Apex Legends")).toBeInTheDocument();
    expect(screen.getByText("Elden Ring")).toBeInTheDocument();

    // Badges
    expect(screen.getByText("Multiplayer")).toBeInTheDocument();
    expect(screen.getByText("Singleplayer")).toBeInTheDocument();

    // Mode chips
    expect(screen.getByText("Ranked")).toBeInTheDocument();
    expect(screen.getByText("Trios")).toBeInTheDocument();

    // Find delete button for Apex Legends
    const deleteBtn = screen.getByLabelText("Delete profile for Apex Legends");
    fireEvent.click(deleteBtn);

    // Inline confirmation buttons should appear
    const confirmBtn = screen.getByRole("button", { name: /^confirm$/i });
    const cancelBtn = screen.getByRole("button", { name: /^cancel$/i });
    expect(confirmBtn).toBeInTheDocument();
    expect(cancelBtn).toBeInTheDocument();

    // Click cancel first
    fireEvent.click(cancelBtn);
    expect(screen.queryByRole("button", { name: /^confirm$/i })).not.toBeInTheDocument();
    expect(appBackend.DeleteGameProfile).not.toHaveBeenCalled();

    // Click delete again and confirm
    fireEvent.click(screen.getByLabelText("Delete profile for Apex Legends"));
    const confirmBtn2 = screen.getByRole("button", { name: /^confirm$/i });
    fireEvent.click(confirmBtn2);

    await waitFor(() => {
      expect(appBackend.DeleteGameProfile).toHaveBeenCalledWith("Apex Legends");
    });
    // Ensure window.confirm was NOT called
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("renders empty state when no profiles exist", async () => {
    vi.mocked(appBackend.LoadConfig).mockResolvedValueOnce(
      backend.Config.createFrom({
        folders: ["/test"],
        game_profiles: {},
        tag_playlists: {},
        steam_id: "",
        steam_api_key: "",
        title_separator: " - ",
      }),
    );

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const gamesTab = await screen.findByRole("tab", { name: /games & titles/i });
    fireEvent.click(gamesTab);

    expect(
      await screen.findByText(/no custom profiles\. games default to singleplayer\./i),
    ).toBeInTheDocument();
  });

  it("enforces tag validation, retains long profile names, and saves targeted profile", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const gamesTab = await screen.findByRole("tab", { name: /games & titles/i });
    fireEvent.click(gamesTab);

    const addBtn = await screen.findByRole("button", { name: /add profile/i });
    fireEvent.click(addBtn);

    const saveBtn = screen.getByRole("button", { name: /^save$/i });
    expect(saveBtn).toBeDisabled();
    expect(screen.getByText(/enter a game tag to enable saving/i)).toBeInTheDocument();

    const longName = "Very Long Competitive Tactical Shooter Championship Edition 2026";
    const tagInput = screen.getByPlaceholderText(/game tag/i);
    fireEvent.change(tagInput, { target: { value: longName } });
    expect(saveBtn).toBeEnabled();

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(appBackend.SaveGameProfile).toHaveBeenCalledWith(
        longName,
        expect.objectContaining({ type: "multiplayer" }),
      );
    });
    expect(await screen.findByText(longName)).toBeInTheDocument();
  });
});
