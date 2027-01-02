import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import SettingsPanel from "../SettingsPanel";
import { useAppStore } from "../../../store/useAppStore";
import * as appBackend from "../../../../wailsjs/go/backend/App";
import { backend } from "../../../../wailsjs/go/models";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  IsYouTubeAuthed: vi.fn().mockResolvedValue(false),
  GetYouTubeChannelInfo: vi.fn().mockResolvedValue(null),
  LoadConfig: vi.fn().mockResolvedValue({
    folders: ["/test"],
    game_profiles: {},
    tag_playlists: {},
    title_separator: " - ",
  }),
  GetAutoLaunch: vi.fn().mockResolvedValue(false),
  SetAutoLaunch: vi.fn().mockResolvedValue(null),
  GetWatchFolderEnabled: vi.fn().mockResolvedValue(false),
  SetWatchFolderEnabled: vi.fn().mockResolvedValue(null),
  GetAllGameTags: vi.fn().mockResolvedValue([]),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetDefaultExportFolder: vi.fn().mockResolvedValue("/export/folder"),
  SetDefaultExportFolder: vi.fn().mockResolvedValue(null),
  SetDefaultVideoDescription: vi.fn().mockResolvedValue(null),
  SelectExportFolder: vi.fn().mockResolvedValue("/new/export/folder"),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(null),
  GetBackupStatus: vi.fn().mockResolvedValue({
    backupFolder: "/backups",
    totalBackedUp: 3,
    totalBytes: 10485760,
    lastBackupAt: 1700000000,
    enabledFolders: ["/test"],
  }),
  SetBackupFolder: vi.fn().mockResolvedValue(null),
  SelectBackupFolder: vi.fn().mockResolvedValue("/new/backups"),
  GetEditScratchFolder: vi.fn().mockResolvedValue(""),
  SetEditScratchFolder: vi.fn().mockResolvedValue(undefined),
  SelectEditScratchFolder: vi.fn().mockResolvedValue("C:\\Scratch\\AmonHen"),
  GetAnalysisStatus: vi.fn().mockResolvedValue({
    settings: { waveform: false, pauses: false, paused: false },
    sequence: 1,
    state: "disabled",
    currentPath: "",
    message: "",
    total: 0,
    completed: 0,
    failed: 0,
    percent: 0,
  }),
  SetAnalysisSettings: vi.fn().mockResolvedValue(null),
  ControlAnalysis: vi.fn().mockResolvedValue(null),
  SaveGameProfile: vi.fn().mockResolvedValue(null),
  DeleteGameProfile: vi.fn().mockResolvedValue(null),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetSteamGridDBAPIKey: vi.fn().mockResolvedValue(""),
  SaveSteamGridDBAPIKey: vi.fn().mockResolvedValue(undefined),
  GetSteamGameAssets: vi.fn().mockResolvedValue({ heroUrl: "", headerUrl: "", posterUrl: "" }),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
}));

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn().mockReturnValue(() => {}),
  EventsOff: vi.fn(),
  BrowserOpenURL: vi.fn(),
}));

describe("SettingsPanel - General Tab (#155)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.setState({
      view: "grid",
      startupPage: "last",
      cardDensity: "default",
      defaultVideoPrivacy: "unlisted",
      defaultPlaylistPrivacy: "unlisted",
      defaultVideoDescription: "",
    });
  });

  it("renders 3 tabs (General, Accounts, Games & Titles) and switches views", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const generalTab = await screen.findByRole("tab", { name: /general/i });
    const accountsTab = screen.getByRole("tab", { name: /accounts/i });
    const gamesTab = screen.getByRole("tab", { name: /games/i });

    expect(generalTab).toBeInTheDocument();
    expect(accountsTab).toBeInTheDocument();
    expect(gamesTab).toBeInTheDocument();

    // In General tab, Default Privacy should be visible
    expect(screen.getByText("Default Video Privacy")).toBeInTheDocument();

    // Switch to Accounts tab
    fireEvent.click(accountsTab);
    expect(screen.queryByText("Default Video Privacy")).not.toBeInTheDocument();

    // Switch to Games & Titles tab
    fireEvent.click(gamesTab);
    expect(screen.queryByText("Default Video Privacy")).not.toBeInTheDocument();
  });

  it("updates default video and playlist privacy via segmented controls", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    await screen.findByText("Default Video Privacy");

    // Click Private under Default Video Privacy
    const videoPrivateBtn = screen.getByTestId("video-privacy-private");
    fireEvent.click(videoPrivateBtn);
    expect(useAppStore.getState().defaultVideoPrivacy).toBe("private");

    // Click Public under Default Playlist Privacy
    const playlistPublicBtn = screen.getByTestId("playlist-privacy-public");
    fireEvent.click(playlistPublicBtn);
    expect(useAppStore.getState().defaultPlaylistPrivacy).toBe("public");
  });

  it("renders export folder and calls OpenFolderInExplorer on Open Folder click", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const openFolderBtn = await screen.findByRole("button", { name: /open folder/i });
    fireEvent.click(openFolderBtn);

    expect(appBackend.OpenFolderInExplorer).toHaveBeenCalledWith("/export/folder");
  });

  it("renders default video description textarea, updates store on change, and persists to backend on blur", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const descInput = await screen.findByTestId("default-video-description-input");
    expect(descInput).toBeInTheDocument();
    expect(descInput).toHaveValue("");

    const nextDesc = "Gameplay ultrawide 3440x1440p\nPC Specs: RTX 4090";
    fireEvent.change(descInput, {
      target: { value: nextDesc },
    });

    expect(useAppStore.getState().defaultVideoDescription).toBe(nextDesc);

    fireEvent.blur(descInput);
    await waitFor(() => {
      expect(appBackend.SetDefaultVideoDescription).toHaveBeenCalledWith(nextDesc);
    });
  });

  it("hydrates default video description from backend LoadConfig", async () => {
    vi.mocked(appBackend.LoadConfig).mockResolvedValue(
      backend.Config.createFrom({
        folders: ["/test"],
        game_profiles: {},
        tag_playlists: {},
        title_separator: " - ",
        default_video_description: "Persisted backend description",
      }),
    );

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const descInput = await screen.findByTestId("default-video-description-input");
    await waitFor(() => {
      expect(descInput).toHaveValue("Persisted backend description");
    });
    expect(useAppStore.getState().defaultVideoDescription).toBe(
      "Persisted backend description",
    );

    fireEvent.change(descInput, { target: { value: "" } });
    fireEvent.blur(descInput);
    await waitFor(() => {
      expect(appBackend.SetDefaultVideoDescription).toHaveBeenCalledWith("");
    });
  });

  it("shows an error alert when saving default video description fails", async () => {
    vi.mocked(appBackend.SetDefaultVideoDescription).mockRejectedValueOnce(
      new Error("disk write failed"),
    );

    render(<SettingsPanel open={true} onClose={() => {}} />);
    const descInput = await screen.findByTestId("default-video-description-input");

    fireEvent.change(descInput, { target: { value: "New description" } });
    fireEvent.blur(descInput);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to save description",
    );
  });

  it("does not render the legacy Tag Playlists section", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    await screen.findByRole("tab", { name: /general/i });
    expect(screen.queryByText("Tag Playlists")).not.toBeInTheDocument();
  });

  it("renders Local Backup status summary and updates backup folder on Browse", async () => {
    vi.mocked(appBackend.GetBackupStatus)
      .mockResolvedValueOnce({
        backupFolder: "/backups",
        totalBackedUp: 3,
        totalBytes: 10485760,
        lastBackupAt: 1700000000,
        enabledFolders: ["/test"],
      })
      .mockResolvedValueOnce({
        backupFolder: "/new/backups",
        totalBackedUp: 3,
        totalBytes: 10485760,
        lastBackupAt: 1700000000,
        enabledFolders: ["/test"],
      });

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const summary = await screen.findByTestId("backup-status-summary");
    await waitFor(() => {
      expect(summary).toHaveTextContent("3 videos backed up (10.00 MB)");
    });

    const browseBtn = screen.getByTestId("backup-browse-btn");
    fireEvent.click(browseBtn);

    await waitFor(() => {
      expect(appBackend.SelectBackupFolder).toHaveBeenCalled();
      expect(appBackend.SetBackupFolder).toHaveBeenCalledWith("/new/backups");
    });

    const openBtn = screen.getByTestId("backup-open-folder-btn");
    fireEvent.click(openBtn);
    expect(appBackend.OpenFolderInExplorer).toHaveBeenCalledWith("/new/backups");
  });

  it("lets users select Startup page without changing current view and preserves selection on reopen", async () => {
    const { unmount } = render(<SettingsPanel open={true} onClose={() => {}} />);

    const select = await screen.findByRole("combobox", { name: "Startup page" });
    expect(select).toHaveValue("last");

    const options = Array.from((select as HTMLSelectElement).options).map(
      (o) => o.textContent,
    );
    expect(options).toEqual([
      "Last opened page",
      "Library",
      "Channel",
      "YT Stats",
      "Steam",
      "Queue",
    ]);

    fireEvent.change(select, { target: { value: "channel" } });

    expect(useAppStore.getState().startupPage).toBe("channel");
    expect(useAppStore.getState().view).toBe("grid");

    unmount();
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const reopenedSelect = await screen.findByRole("combobox", { name: "Startup page" });
    expect(reopenedSelect).toHaveValue("channel");
  });

  it("exposes Compact, Comfortable, and Cinematic presets synced with range slider and legacy density values", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const slider = await screen.findByRole("slider", { name: "Grid Card Density" });
    const compactBtn = screen.getByRole("button", { name: /Compact.*175px/i });
    const comfortableBtn = screen.getByRole("button", { name: /Comfortable.*213px/i });
    const cinematicBtn = screen.getByRole("button", { name: /Cinematic.*285px/i });

    // Legacy "default" maps to Comfortable (index 1, 213px)
    expect(slider).toHaveValue("1");
    expect(slider).toHaveAttribute("aria-valuetext", "Comfortable");
    expect(comfortableBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("card-density-min-width")).toHaveTextContent("Min 213px");

    // Preset button updates slider, store, and persisted localStorage
    fireEvent.click(compactBtn);
    expect(useAppStore.getState().cardDensity).toBe("compact");
    expect(slider).toHaveValue("0");
    expect(slider).toHaveAttribute("aria-valuetext", "Compact");
    expect(compactBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("card-density-min-width")).toHaveTextContent("Min 175px");

    // Range slider moves to Cinematic (legacy "large", index 2, 285px)
    fireEvent.change(slider, { target: { value: "2" } });
    expect(useAppStore.getState().cardDensity).toBe("large");
    expect(slider).toHaveValue("2");
    expect(slider).toHaveAttribute("aria-valuetext", "Cinematic");
    expect(cinematicBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("card-density-min-width")).toHaveTextContent("Min 285px");

    const savedPrefs = JSON.parse(localStorage.getItem("amon-hen-prefs") || "{}");
    expect(savedPrefs.cardDensity).toBe("large");

    // Returning to default via slider keeps legacy key "default"
    fireEvent.change(slider, { target: { value: "1" } });
    expect(useAppStore.getState().cardDensity).toBe("default");
    expect(comfortableBtn).toHaveAttribute("aria-pressed", "true");
    expect(JSON.parse(localStorage.getItem("amon-hen-prefs") || "{}").cardDensity).toBe(
      "default",
    );
  });

  it("mounts Video Analysis in General settings and refreshes status on reopen", async () => {
    vi.mocked(appBackend.GetAnalysisStatus)
      .mockResolvedValueOnce(
        backend.AnalysisStatus.createFrom({
          settings: { waveform: false, pauses: false, paused: false },
          sequence: 1,
          state: "disabled",
          currentPath: "",
          message: "",
          total: 0,
          completed: 0,
          failed: 0,
          percent: 0,
        }),
      )
      .mockResolvedValueOnce(
        backend.AnalysisStatus.createFrom({
          settings: { waveform: true, pauses: false, paused: false },
          sequence: 2,
          state: "idle",
          currentPath: "",
          message: "",
          total: 2,
          completed: 2,
          failed: 0,
          percent: 100,
        }),
      );

    const { unmount } = render(<SettingsPanel open={true} onClose={() => {}} />);

    const waveformSwitch = await screen.findByRole("switch", {
      name: /automatic audio waveforms/i,
    });
    expect(waveformSwitch).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Default Video Privacy")).toBeInTheDocument();

    unmount();
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const reopenedSwitch = await screen.findByRole("switch", {
      name: /automatic audio waveforms/i,
    });
    await waitFor(() => {
      expect(reopenedSwitch).toHaveAttribute("aria-checked", "true");
    });
    expect(appBackend.GetAnalysisStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByText("2/2")).toBeInTheDocument();
  });

  it("loads edit scratch folder on mount, browses, opens, clears, and persists on blur", async () => {
    vi.mocked(appBackend.GetEditScratchFolder).mockResolvedValueOnce("D:\\FastScratch");

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const input = await screen.findByTestId("edit-scratch-folder-input");
    await waitFor(() => {
      expect(input).toHaveValue("D:\\FastScratch");
    });

    const openBtn = screen.getByTestId("edit-scratch-open-folder-btn");
    fireEvent.click(openBtn);
    expect(appBackend.OpenFolderInExplorer).toHaveBeenCalledWith("D:\\FastScratch");

    const browseBtn = screen.getByTestId("edit-scratch-browse-btn");
    fireEvent.click(browseBtn);
    await waitFor(() => {
      expect(appBackend.SelectEditScratchFolder).toHaveBeenCalled();
      expect(appBackend.SetEditScratchFolder).toHaveBeenCalledWith("C:\\Scratch\\AmonHen");
      expect(input).toHaveValue("C:\\Scratch\\AmonHen");
    });

    const clearBtn = screen.getByTestId("edit-scratch-clear-btn");
    expect(clearBtn).toBeEnabled();
    fireEvent.click(clearBtn);
    await waitFor(() => {
      expect(input).toHaveValue("");
      expect(appBackend.SetEditScratchFolder).toHaveBeenCalledWith("");
    });
    expect(clearBtn).toBeDisabled();
    expect(openBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: "E:\\TempEdit" } });
    fireEvent.blur(input);
    await waitFor(() => {
      expect(appBackend.SetEditScratchFolder).toHaveBeenCalledWith("E:\\TempEdit");
    });
  });

  it("displays validation error inline when SetEditScratchFolder rejects", async () => {
    vi.mocked(appBackend.SetEditScratchFolder).mockRejectedValueOnce(
      new Error("scratch folder must be an existing directory"),
    );

    render(<SettingsPanel open={true} onClose={() => {}} />);

    const input = await screen.findByTestId("edit-scratch-folder-input");
    fireEvent.change(input, { target: { value: "Z:\\Missing" } });
    fireEvent.blur(input);

    const alert = await screen.findByTestId("edit-scratch-folder-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("scratch folder must be an existing directory");
  });
});

