import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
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
    game_profiles: {},
    tag_playlists: {},
    steam_id: "7656119",
    steam_api_key: "STEAM_TEST_KEY",
  }),
  GetAutoLaunch: vi.fn().mockResolvedValue(false),
  GetWatchFolderEnabled: vi.fn().mockResolvedValue(false),
  GetAllGameTags: vi.fn().mockResolvedValue([]),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetDefaultExportFolder: vi.fn().mockResolvedValue(""),
  SyncChannelData: vi.fn().mockResolvedValue(undefined),
  InvalidateYouTubeClient: vi.fn().mockResolvedValue(undefined),
  SyncSteamData: vi.fn().mockResolvedValue(undefined),
  DisconnectSteam: vi.fn().mockResolvedValue(undefined),
  SaveSteamAPIKey: vi.fn().mockResolvedValue(undefined),
  GetSteamGridDBAPIKey: vi.fn().mockResolvedValue(""),
  SaveSteamGridDBAPIKey: vi.fn().mockResolvedValue(undefined),
  LoginSteam: vi.fn().mockResolvedValue("76561198000000000"),
  GetCacheDir: vi.fn().mockResolvedValue("/mock/cache/dir"),
  ImportYouTubeJSON: vi.fn().mockResolvedValue(undefined),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(undefined),
  StartYouTubeAuth: vi.fn().mockResolvedValue(undefined),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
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

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn().mockReturnValue(() => {}),
  EventsOff: vi.fn(),
  BrowserOpenURL: vi.fn(),
}));

describe("SettingsPanel - Accounts Tab (#156)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(appBackend.IsYouTubeAuthed).mockResolvedValue(true);
    vi.mocked(appBackend.LoadConfig).mockResolvedValue(
      backend.Config.createFrom({
        folders: ["/test"],
        game_profiles: {},
        tag_playlists: {},
        steam_id: "7656119",
        steam_api_key: "STEAM_TEST_KEY",
      }),
    );
  });

  it("collapses Steam key when connected, allows editing and toggling visibility", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    // Switch to Accounts tab
    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    // Connected Steam card should be visible, but key input hidden
    expect(await screen.findByText("Steam Connected")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Steam Web API Key")).not.toBeInTheDocument();

    // Click Edit API Key
    const editBtn = screen.getByRole("button", { name: /edit api key/i });
    fireEvent.click(editBtn);

    // API Key input should appear with type="password"
    const keyInput = screen.getByPlaceholderText("Steam Web API Key");
    expect(keyInput).toBeInTheDocument();
    expect(keyInput).toHaveAttribute("type", "password");

    // Toggle visibility
    const toggleBtn = screen.getByLabelText("Toggle API key visibility");
    fireEvent.click(toggleBtn);
    expect(keyInput).toHaveAttribute("type", "text");
  });

  it("triggers Sync and Disconnect actions on YouTube card", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    // Wait for channel title
    expect(await screen.findByText("Test Channel")).toBeInTheDocument();

    // Click Sync
    const syncBtn = screen.getByRole("button", { name: /^sync$/i });
    await act(async () => {
      fireEvent.click(syncBtn);
    });
    expect(appBackend.SyncChannelData).toHaveBeenCalled();

    // Click Disconnect
    const disconnectBtn = screen.getByRole("button", { name: /^disconnect$/i });
    await act(async () => {
      fireEvent.click(disconnectBtn);
    });
    expect(appBackend.InvalidateYouTubeClient).toHaveBeenCalled();
  });

  it("triggers Steam sync and disconnect actions", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    expect(await screen.findByText("Steam Connected")).toBeInTheDocument();

    const steamSyncBtn = screen.getByRole("button", { name: /sync steam/i });
    await act(async () => {
      fireEvent.click(steamSyncBtn);
    });
    expect(appBackend.SyncSteamData).toHaveBeenCalled();

    const steamDisconnectBtn = screen.getByRole("button", { name: /disconnect steam/i });
    await act(async () => {
      fireEvent.click(steamDisconnectBtn);
    });
    expect(appBackend.DisconnectSteam).toHaveBeenCalled();
  });

  it("renders System & Diagnostics card and triggers its actions", async () => {
    const onOpenDevLogs = vi.fn();
    render(<SettingsPanel open={true} onClose={() => {}} onOpenDevLogs={onOpenDevLogs} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    expect(await screen.findByText("System & Diagnostics")).toBeInTheDocument();

    // Open Cache Folder
    const openCacheBtn = screen.getByRole("button", { name: /open cache folder/i });
    await act(async () => {
      fireEvent.click(openCacheBtn);
    });
    await vi.waitFor(() => {
      expect(appBackend.GetCacheDir).toHaveBeenCalled();
      expect(appBackend.OpenFolderInExplorer).toHaveBeenCalledWith("/mock/cache/dir");
    });

    // Import YouTube JSON
    const importBtn = screen.getByRole("button", { name: /import youtube json/i });
    await act(async () => {
      fireEvent.click(importBtn);
    });
    expect(appBackend.ImportYouTubeJSON).toHaveBeenCalled();

    // API Quota & Logs
    const devLogsBtn = screen.getByRole("button", { name: /api quota & logs/i });
    fireEvent.click(devLogsBtn);
    expect(onOpenDevLogs).toHaveBeenCalled();
  });

  it("renders disconnected states and keeps secret values out of hints", async () => {
    vi.mocked(appBackend.IsYouTubeAuthed).mockResolvedValue(false);
    vi.mocked(appBackend.LoadConfig).mockResolvedValue(
      backend.Config.createFrom({
        folders: ["/test"],
        game_profiles: {},
        tag_playlists: {},
        steam_id: "",
        steam_api_key: "SECRET_STEAM_VALUE",
      }),
    );

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    await vi.waitFor(() => {
      expect(screen.getAllByText("Disconnected")).toHaveLength(2);
    });
    expect(screen.getByRole("button", { name: /sign in with google/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /connect with steam/i })).toBeInTheDocument();

    const toggleBtn = screen.getByLabelText("Toggle API key visibility");
    fireEvent.focus(toggleBtn);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("Show API key");
    expect(tooltip).not.toHaveTextContent("SECRET_STEAM_VALUE");
  });

  it("shows authorization and sync errors in their respective sections", async () => {
    vi.mocked(appBackend.SyncChannelData).mockRejectedValueOnce(new Error("YouTube sync denied"));
    vi.mocked(appBackend.SyncSteamData).mockRejectedValueOnce(new Error("Steam auth expired"));

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    expect(await screen.findByText("Test Channel")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^sync$/i }));
    });
    expect(await screen.findByText("YouTube sync denied")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /sync steam/i }));
    });
    expect(await screen.findByText("Steam auth expired")).toBeInTheDocument();
  });

  it("loads the saved SteamGridDB API key, masks it, and toggles visibility", async () => {
    vi.mocked(appBackend.GetSteamGridDBAPIKey).mockResolvedValueOnce("SGDB_SAVED_KEY");

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    const keyInput = (await screen.findByPlaceholderText(
      "SteamGridDB API Key",
    )) as HTMLInputElement;
    await vi.waitFor(() => {
      expect(keyInput.value).toBe("SGDB_SAVED_KEY");
    });
    expect(keyInput).toHaveAttribute("type", "password");
    expect(screen.getByText("Saved")).toBeInTheDocument();

    const toggleBtn = screen.getByLabelText("Toggle SteamGridDB API key visibility");
    fireEvent.click(toggleBtn);
    expect(keyInput).toHaveAttribute("type", "text");

    fireEvent.click(toggleBtn);
    expect(keyInput).toHaveAttribute("type", "password");
  });

  it("saves SteamGridDB API key on submit and shows saved status", async () => {
    vi.mocked(appBackend.GetSteamGridDBAPIKey).mockResolvedValueOnce("");

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    const keyInput = await screen.findByPlaceholderText("SteamGridDB API Key");
    expect(screen.getByText("Not set")).toBeInTheDocument();

    fireEvent.change(keyInput, { target: { value: "  NEW_SGDB_KEY  " } });
    const saveBtn = screen.getByRole("button", { name: /^save$/i });
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(appBackend.SaveSteamGridDBAPIKey).toHaveBeenCalledWith("NEW_SGDB_KEY");
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.getByText("API key saved")).toBeInTheDocument();
  });

  it("clears SteamGridDB API key when submitting empty value", async () => {
    vi.mocked(appBackend.GetSteamGridDBAPIKey).mockResolvedValueOnce("SGDB_EXISTING");

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    const keyInput = (await screen.findByPlaceholderText(
      "SteamGridDB API Key",
    )) as HTMLInputElement;
    await vi.waitFor(() => {
      expect(keyInput.value).toBe("SGDB_EXISTING");
    });

    fireEvent.change(keyInput, { target: { value: "   " } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    });

    expect(appBackend.SaveSteamGridDBAPIKey).toHaveBeenCalledWith("");
    expect(await screen.findByText("Not set")).toBeInTheDocument();
    expect(screen.getByText("API key cleared")).toBeInTheDocument();
  });

  it("shows error when saving SteamGridDB API key fails", async () => {
    vi.mocked(appBackend.GetSteamGridDBAPIKey).mockResolvedValueOnce("");
    vi.mocked(appBackend.SaveSteamGridDBAPIKey).mockRejectedValueOnce(
      new Error("Disk write failed"),
    );

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    const keyInput = await screen.findByPlaceholderText("SteamGridDB API Key");
    fireEvent.change(keyInput, { target: { value: "SGDB_FAIL" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    });

    expect(await screen.findByText("Disk write failed")).toBeInTheDocument();
  });

  it("opens SteamGridDB API preferences URL in browser and keeps input and button on one row", async () => {
    const runtime = await import("../../../../wailsjs/runtime/runtime");
    vi.mocked(appBackend.GetSteamGridDBAPIKey).mockResolvedValueOnce("");

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const accountsTab = await screen.findByRole("tab", { name: /accounts/i });
    fireEvent.click(accountsTab);

    const keyInput = await screen.findByPlaceholderText("SteamGridDB API Key");
    const form = keyInput.closest("form");
    expect(form).not.toBeNull();
    expect(form).toHaveClass("flex", "items-center", "gap-2");
    expect(form?.contains(screen.getByRole("button", { name: /^save$/i }))).toBe(true);

    const linkBtn = screen.getByRole("button", { name: /get steamgriddb api key/i });
    fireEvent.click(linkBtn);
    expect(runtime.BrowserOpenURL).toHaveBeenCalledWith(
      "https://www.steamgriddb.com/profile/preferences/api",
    );
  });
});
