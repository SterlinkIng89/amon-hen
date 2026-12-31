import { render, screen, fireEvent } from "@testing-library/react";
import SettingsPanel from "../SettingsPanel";
import { describe, it, expect, vi } from "vitest";

// Mock Wails backend functions
vi.mock("../../../../wailsjs/go/backend/App", () => ({
  IsYouTubeAuthed: vi.fn().mockResolvedValue(true),
  GetYouTubeChannelInfo: vi.fn().mockResolvedValue({ id: "123", title: "Test", thumbnail: "" }),
  LoadConfig: vi.fn().mockResolvedValue({ tag_playlists: { "GameA": "PL_TEST" } }),
  GetAutoLaunch: vi.fn().mockResolvedValue(false),
  GetWatchFolderEnabled: vi.fn().mockResolvedValue(false),
  GetAllGameTags: vi.fn().mockResolvedValue(["GameA", "GameB"]),
  GetChannelPlaylists: vi.fn().mockResolvedValue([{ id: "PL_1", title: "Playlist 1" }]),
  SetTagPlaylist: vi.fn().mockResolvedValue(null),
  GetDefaultExportFolder: vi.fn().mockResolvedValue("/default/videos/amonhen"),
  SetDefaultExportFolder: vi.fn().mockResolvedValue(null),
  SelectExportFolder: vi.fn().mockResolvedValue("/custom/videos/folder"),
  GetSteamAppID: vi.fn().mockResolvedValue("123"),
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

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn().mockReturnValue(vi.fn()),
  EventsOff: vi.fn(),
}));

describe("SettingsPanel", () => {
  it("does not render the legacy Tag Playlists section", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);
    expect(await screen.findByRole("tab", { name: /general/i })).toBeInTheDocument();
    expect(screen.queryByText("Tag Playlists")).not.toBeInTheDocument();
  });

  it("renders the Default Export Destination section", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    expect(await screen.findByText("Default Export Destination")).toBeInTheDocument();
    const input = screen.getByPlaceholderText("e.g. C:\\Users\\...\\Videos\\AmonHen") as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input.value).toBe("/default/videos/amonhen");
  });

  it("renders Grid Card Density options and allows toggling density", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    expect(await screen.findByText("Grid Card Density")).toBeInTheDocument();
    const compactBtn = screen.getByRole("button", { name: /Compact.*175px/i });
    const comfortableBtn = screen.getByRole("button", { name: /Comfortable.*213px/i });
    const cinematicBtn = screen.getByRole("button", { name: /Cinematic.*285px/i });

    expect(compactBtn).toBeInTheDocument();
    expect(comfortableBtn).toBeInTheDocument();
    expect(cinematicBtn).toBeInTheDocument();

    fireEvent.click(compactBtn);
    expect(compactBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("supports keyboard navigation across tabs and accessible close button", async () => {
    const onClose = vi.fn();
    render(<SettingsPanel open={true} onClose={onClose} />);

    const generalTab = await screen.findByRole("tab", { name: /general/i });
    const accountsTab = screen.getByRole("tab", { name: /accounts/i });
    const closeBtn = screen.getByRole("button", { name: "Close settings" });

    generalTab.focus();
    fireEvent.keyDown(generalTab, { key: "ArrowRight" });
    expect(accountsTab).toHaveAttribute("aria-selected", "true");
    expect(accountsTab).toHaveFocus();

    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses a bounded right-anchored drawer width with a scrollable body only", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    await screen.findByRole("tab", { name: /general/i });
    const drawer = screen.getByRole("complementary", { name: "Settings" });
    expect(drawer).toHaveClass("fixed", "top-0", "right-0", "h-full");
    expect(drawer).toHaveClass("w-[clamp(380px,28vw,560px)]", "max-w-[90vw]", "min-w-0");

    const tabpanel = screen.getByRole("tabpanel");
    expect(tabpanel).toHaveClass("flex-1", "min-h-0", "overflow-y-auto", "overflow-x-hidden");
  });

  it("preserves lifted draft values when switching tabs", async () => {
    render(<SettingsPanel open={true} onClose={() => {}} />);

    const exportInput = (await screen.findByPlaceholderText(
      "e.g. C:\\Users\\...\\Videos\\AmonHen",
    )) as HTMLInputElement;
    fireEvent.change(exportInput, { target: { value: "D:\\Exports\\VeryLongPath" } });
    expect(exportInput.value).toBe("D:\\Exports\\VeryLongPath");

    fireEvent.click(screen.getByRole("tab", { name: /accounts/i }));
    fireEvent.click(screen.getByRole("tab", { name: /general/i }));

    const restoredInput = (await screen.findByPlaceholderText(
      "e.g. C:\\Users\\...\\Videos\\AmonHen",
    )) as HTMLInputElement;
    expect(restoredInput.value).toBe("D:\\Exports\\VeryLongPath");
  });
});
