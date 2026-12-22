import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import ExportModal from "../ExportModal";
import * as appBackend from "../../../../wailsjs/go/backend/App";
import { useAppStore } from "../../../store/useAppStore";
import { VideoFile } from "../../../types";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetDefaultExportFolder: vi.fn().mockResolvedValue("/default/videos/amonhen"),
  SetDefaultExportFolder: vi.fn().mockResolvedValue(undefined),
  SelectExportFolder: vi.fn().mockResolvedValue("/custom/chosen/export"),
  ExportVideos: vi.fn().mockResolvedValue({
    successCount: 2,
    failedCount: 0,
    exportedPaths: ["/custom/chosen/export/Valorant - 10-10-26 - 1.mp4"],
    errors: [],
  }),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(undefined),
}));

const mockVideos: VideoFile[] = [
  {
    name: "clip1.mp4",
    path: "/source/clip1.mp4",
    size: 1024,
    modTime: 1787754600000,
    folder: "/source",
    game: "Valorant",
    playlistId: "PL-val-1",
    playlistTitle: "Valorant Ranked",
    episode: 1,
    contentType: "episode",
  },
  {
    name: "clip2.mp4",
    path: "/source/clip2.mp4",
    size: 2048,
    modTime: 1787754600000,
    folder: "/source",
    game: "Valorant",
    youtubeTitle: "Custom: Manual / Title - 1",
  },
];

describe("ExportModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ defaultVideoDescription: "" });
  });

  it("loads default destination folder and renders tracking ID preview by default", async () => {
    render(
      <ExportModal
        open={true}
        selectedVideos={mockVideos}
        profiles={{}}
        titleSeparator=" - "
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Export Videos")).toBeInTheDocument();

    await waitFor(() => {
      expect(appBackend.GetDefaultExportFolder).toHaveBeenCalled();
      const input = screen.getByPlaceholderText(
        "Select destination folder...",
      ) as HTMLInputElement;
      expect(input.value).toBe("/default/videos/amonhen");
    });

    const trackingCheckbox = screen.getByLabelText(
      "Track for YouTube Studio sync (ID filenames)",
    ) as HTMLInputElement;
    expect(trackingCheckbox.checked).toBe(true);

    expect(
      screen.getAllByText("AH\u2013XXXXXXXX \u2013 Valorant.mp4"),
    ).toHaveLength(2);
    expect(
      screen.getByText("YouTube title: Custom: Manual / Title - 1"),
    ).toBeInTheDocument();
  });

  it("reverts preview and ExportVideos flag when tracking mode is toggled off", async () => {
    render(
      <ExportModal
        open={true}
        selectedVideos={mockVideos}
        profiles={{}}
        titleSeparator=" - "
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(appBackend.GetDefaultExportFolder).toHaveBeenCalled();
    });

    const trackingCheckbox = screen.getByLabelText(
      "Track for YouTube Studio sync (ID filenames)",
    );
    fireEvent.click(trackingCheckbox);

    expect(
      screen.getByText("Custom∶ Manual ∕ Title – 1.mp4"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("YouTube title: Custom: Manual / Title - 1"),
    ).not.toBeInTheDocument();

    const exportBtn = screen.getByRole("button", { name: "Export 2 Videos" });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(appBackend.ExportVideos).toHaveBeenCalledWith(
        expect.any(Array),
        "/default/videos/amonhen",
        true,
        false,
      );
      expect(screen.getByText("Export Finished")).toBeInTheDocument();
      expect(
        screen.queryByText("Next step: YouTube Studio sync"),
      ).not.toBeInTheDocument();
    });
  });

  it("allows selecting a custom destination directory", async () => {
    render(
      <ExportModal
        open={true}
        selectedVideos={mockVideos}
        profiles={{}}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(appBackend.GetDefaultExportFolder).toHaveBeenCalled();
    });

    const browseBtn = screen.getByRole("button", { name: "Browse..." });
    fireEvent.click(browseBtn);

    await waitFor(() => {
      expect(appBackend.SelectExportFolder).toHaveBeenCalled();
      const input = screen.getByPlaceholderText(
        "Select destination folder...",
      ) as HTMLInputElement;
      expect(input.value).toBe("/custom/chosen/export");
    });
  });

  it("calls ExportVideos with metadata flag and shows completion feedback", async () => {
    const onExportComplete = vi.fn();
    render(
      <ExportModal
        open={true}
        selectedVideos={mockVideos}
        profiles={{}}
        onClose={vi.fn()}
        onExportComplete={onExportComplete}
      />,
    );

    await waitFor(() => {
      expect(appBackend.GetDefaultExportFolder).toHaveBeenCalled();
    });

    // Toggle save as default
    const saveCheckbox = screen.getByLabelText(
      "Remember as default export destination",
    );
    fireEvent.click(saveCheckbox);

    const exportBtn = screen.getByRole("button", { name: "Export 2 Videos" });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(appBackend.SetDefaultExportFolder).toHaveBeenCalledWith(
        "/default/videos/amonhen",
      );
      expect(appBackend.ExportVideos).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            sourcePath: "/source/clip1.mp4",
            playlistId: "PL-val-1",
            playlistTitle: "Valorant Ranked",
            episode: 1,
            contentType: "episode",
          }),
          expect.objectContaining({
            sourcePath: "/source/clip2.mp4",
            targetTitle: "Custom: Manual / Title - 1",
            playlistId: "",
            episode: 0,
            contentType: "",
          }),
        ]),
        "/default/videos/amonhen",
        true,
        true,
      );
      expect(screen.getByText("Export Finished")).toBeInTheDocument();
      expect(
        screen.getByText("Next step: YouTube Studio sync"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          /Drag and drop the exported files into YouTube Studio/i,
        ),
      ).toBeInTheDocument();
      expect(onExportComplete).toHaveBeenCalled();
    });

    const openFolderBtn = screen.getByRole("button", { name: "Open Folder" });
    fireEvent.click(openFolderBtn);

    expect(appBackend.OpenFolderInExplorer).toHaveBeenCalledWith(
      "/default/videos/amonhen",
    );
  });

  it("falls back to defaultVideoDescription when video description is empty and sanitizes 'none' playlist", async () => {
    useAppStore.setState({
      defaultVideoDescription: "Global default channel description",
    });

    const videosWithFallbacks: VideoFile[] = [
      {
        name: "clip-empty-desc.mp4",
        path: "/source/clip-empty-desc.mp4",
        size: 1024,
        modTime: 1787754600000,
        folder: "/source",
        game: "Valorant",
        description: "   ",
        playlistId: "none",
        playlistTitle: "No Playlist",
      },
      {
        name: "clip-custom-desc.mp4",
        path: "/source/clip-custom-desc.mp4",
        size: 2048,
        modTime: 1787754600000,
        folder: "/source",
        game: "Valorant",
        description: "Custom clip description",
        playlistId: "PL-val-1",
        playlistTitle: "Valorant Ranked",
      },
    ];

    render(
      <ExportModal
        open={true}
        selectedVideos={videosWithFallbacks}
        profiles={{}}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(appBackend.GetDefaultExportFolder).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export 2 Videos" }));

    await waitFor(() => {
      expect(appBackend.ExportVideos).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            sourcePath: "/source/clip-empty-desc.mp4",
            description: "Global default channel description",
            playlistId: "",
            playlistTitle: "",
          }),
          expect.objectContaining({
            sourcePath: "/source/clip-custom-desc.mp4",
            description: "Custom clip description",
            playlistId: "PL-val-1",
            playlistTitle: "Valorant Ranked",
          }),
        ],
        "/default/videos/amonhen",
        true,
        true,
      );
    });
  });

  it("shows empty state and disables export when no videos are selected", async () => {
    render(
      <ExportModal
        open={true}
        selectedVideos={[]}
        profiles={{}}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(appBackend.GetDefaultExportFolder).toHaveBeenCalled();
    });

    expect(
      screen.getByText("No videos selected for export"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Export 0 Videos" }),
    ).toBeDisabled();
  });

  it("shows exporting progress state while ExportVideos is pending and disables close", async () => {
    let resolveExport!: (value: {
      successCount: number;
      failedCount: number;
      exportedPaths: string[];
      exportIds: string[];
      errors: string[];
    }) => void;
    vi.mocked(appBackend.ExportVideos).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveExport = resolve;
        }),
    );

    render(
      <ExportModal
        open={true}
        selectedVideos={mockVideos}
        profiles={{}}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(appBackend.GetDefaultExportFolder).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export 2 Videos" }));

    expect(screen.getByText("Exporting videos...")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Close export dialog" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    resolveExport({
      successCount: 2,
      failedCount: 0,
      exportedPaths: ["/default/videos/amonhen/clip1.mp4"],
      exportIds: [],
      errors: [],
    });

    await waitFor(() => {
      expect(screen.getByText("Export Finished")).toBeInTheDocument();
    });
  });

  it("renders partial failure warnings and long exported paths cleanly", async () => {
    const longFolder =
      "C:/Users/Streamer/Recordings/VeryLongArchiveFolderName/Season2026/ValorantRankedHighlights";
    const longExportPath = `${longFolder}/AH-12345678-Valorant-VeryLongMatchReplayFilename.mp4`;

    vi.mocked(appBackend.GetDefaultExportFolder).mockResolvedValueOnce(
      longFolder,
    );
    vi.mocked(appBackend.ExportVideos).mockResolvedValueOnce({
      successCount: 1,
      failedCount: 1,
      exportedPaths: [longExportPath],
      exportIds: [],
      errors: ["clip2.mp4: disk full"],
    });

    render(
      <ExportModal
        open={true}
        selectedVideos={mockVideos}
        profiles={{}}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      const input = screen.getByPlaceholderText(
        "Select destination folder...",
      ) as HTMLInputElement;
      expect(input.value).toBe(longFolder);
    });

    fireEvent.click(screen.getByRole("button", { name: "Export 2 Videos" }));

    await waitFor(() => {
      expect(
        screen.getByText("Export Finished with Warnings"),
      ).toBeInTheDocument();
    });

    expect(screen.getByText("1 file failed to copy:")).toBeInTheDocument();
    expect(screen.getByText("clip2.mp4: disk full")).toBeInTheDocument();
    expect(screen.getByText(longExportPath)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open Folder" }),
    ).toBeInTheDocument();
  });

  it("keeps dialog bounded and actions visible with 50 videos and long destination path", async () => {
    const fiftyVideos: VideoFile[] = Array.from({ length: 50 }, (_, idx) => ({
      name: `very_long_source_recording_filename_number_${idx + 1}_for_export_modal_check.mp4`,
      path: `/source/very_long_folder/clip_${idx + 1}.mp4`,
      size: 1024 * (idx + 1),
      modTime: 1787754600000 + idx,
      folder: "/source/very_long_folder",
      game: "Valorant",
      youtubeTitle: `Very Long Resolved YouTube Episode Title Number ${idx + 1}`,
    }));

    render(
      <ExportModal
        open={true}
        selectedVideos={fiftyVideos}
        profiles={{}}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(appBackend.GetDefaultExportFolder).toHaveBeenCalled();
    });

    const dialog = screen.getByRole("dialog").firstElementChild;
    expect(dialog).not.toBeNull();
    expect(dialog).toHaveClass("overflow-hidden", "flex", "flex-col", "min-w-0");
    expect(dialog?.className).toContain("max-h-[min(90vh,calc(100vh-2rem))]");

    expect(screen.getByText("50 items")).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Export 50 Videos" })).toBeVisible();
  });
});
