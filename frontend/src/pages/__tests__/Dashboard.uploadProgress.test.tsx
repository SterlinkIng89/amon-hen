import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import Dashboard from "../Dashboard";
import { useAppStore } from "../../store/useAppStore";
import type { QueueItem } from "../../components/youtube/UploadQueue";

vi.mock("../../../wailsjs/go/backend/App", () => ({
  GetStreamPort: vi.fn().mockResolvedValue(0),
  IsYouTubeAuthed: vi.fn().mockResolvedValue(true),
  SaveVideoMetadata: vi.fn().mockResolvedValue(undefined),
  SyncRecentVideos: vi.fn().mockResolvedValue(undefined),
  UploadToYouTube: vi.fn().mockResolvedValue(undefined),
  ShowUploadNotification: vi.fn().mockResolvedValue(undefined),
  SetTrayUploadProgress: vi.fn().mockResolvedValue(undefined),
  CancelUpload: vi.fn().mockResolvedValue(undefined),
  ResumeUpload: vi.fn().mockResolvedValue(undefined),
  DiscardUploadSession: vi.fn().mockResolvedValue(undefined),
  LogFrontendEvent: vi.fn().mockResolvedValue(undefined),
  LoadConfig: vi.fn().mockResolvedValue({ folders: ["/test"], game_profiles: {} }),
  GetVideosFromFolders: vi.fn().mockResolvedValue([]),
  GetAnalysisRows: vi.fn().mockResolvedValue([]),
  AddFolder: vi.fn().mockResolvedValue(""),
  RemoveFolder: vi.fn().mockResolvedValue(undefined),
  SaveFolders: vi.fn().mockResolvedValue(undefined),
  GetUploadSessions: vi.fn().mockResolvedValue([]),
  GetQuotaStatus: vi.fn().mockResolvedValue(null),
  GetAPILogs: vi.fn().mockResolvedValue([]),
  GetBackupStatus: vi.fn().mockResolvedValue({
    backupFolder: "",
    totalBackedUp: 0,
    totalBytes: 0,
    lastBackupAt: 0,
    enabledFolders: [],
  }),
  GetBackupFolder: vi.fn().mockResolvedValue(""),
  SetBackupFolder: vi.fn().mockResolvedValue(undefined),
  SelectBackupFolder: vi.fn().mockResolvedValue(""),
  RunFolderBackup: vi.fn().mockResolvedValue({
    copiedCount: 0,
    skippedCount: 0,
    failedCount: 0,
    errors: [],
  }),
}));

vi.mock("../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn(() => () => {}),
  EventsOff: vi.fn(),
}));

vi.mock("../../hooks/useVideoLibrary", () => ({
  useVideoLibrary: () => ({
    videos: [],
    folders: ["/test"],
    activeFolders: [],
    scanning: false,
    error: "",
    isDraggingOver: false,
    exportedPendingPaths: [],
    handleAddFolder: vi.fn(),
    handleRemoveFolder: vi.fn(),
    handleRescan: vi.fn(),
    toggleFolder: vi.fn(),
  }),
}));

vi.mock("../../components/youtube/DevLogsPanel", () => ({
  QuotaBadge: () => null,
  default: () => null,
}));

function makeItem(
  id: string,
  status: QueueItem["status"],
  progress: number,
  bytesUploaded: number,
  size = 100,
): QueueItem {
  return {
    id,
    videoPath: `/test/${id}.mp4`,
    videoName: `${id}.mp4`,
    size,
    title: `Video ${id}`,
    description: "",
    privacy: "unlisted",
    status,
    progress,
    bytesUploaded,
    totalBytes: size,
  };
}

describe("Dashboard unified batch upload progress", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      queue: [],
      batchProgress: { kind: "idle" },
      queueRunning: true,
      ytAuthed: true,
      view: "grid",
      queueAddedAt: 0,
      queueDoneAt: 0,
    });
    useAppStore.getState().setQueue([]);
  });

  it("shares the same byte-weighted batch percentage across AppHeader and QueuePage while keeping badge count and row values separate", async () => {
    useAppStore.getState().setQueue([
      makeItem("a", "uploading", 60, 60, 100),
      makeItem("b", "uploading", 60, 60, 100),
      makeItem("c", "uploading", 90, 90, 100),
      makeItem("d", "pending", 0, 0, 100),
    ]);

    await act(async () => {
      render(<Dashboard />);
    });

    // Away from queue: tab fill reads 52% (210/400) and badge counts 4 unfinished items
    const tabFill = screen.getByTestId("queue-progress-fill");
    expect(tabFill).toHaveStyle({ width: "52%" });
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("4");

    // Switch to Queue view: page bar matches 52%
    fireEvent.click(screen.getByRole("button", { name: /Queue/i }));
    let progressbar = screen.getByRole("progressbar", { name: /overall upload progress/i });
    expect(progressbar).toHaveAttribute("aria-valuenow", "52");
    expect(progressbar.firstElementChild).toHaveStyle({ width: "52%" });
    expect(screen.getByText("52%")).toBeInTheDocument();

    // Rows retain their distinct individual progress values
    expect(screen.getAllByText("60%").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("90%").length).toBeGreaterThanOrEqual(1);

    // Slot transition: c finishes (100/100) and d starts at 0 -> 55% (220/400)
    act(() => {
      useAppStore.getState().setQueue([
        makeItem("a", "uploading", 60, 60, 100),
        makeItem("b", "uploading", 60, 60, 100),
        makeItem("c", "done", 100, 100, 100),
        makeItem("d", "uploading", 0, 0, 100),
      ]);
    });

    progressbar = screen.getByRole("progressbar", { name: /overall upload progress/i });
    expect(progressbar).toHaveAttribute("aria-valuenow", "55");
    expect(progressbar.firstElementChild).toHaveStyle({ width: "55%" });
    expect(screen.getByText("55%")).toBeInTheDocument();

    // Switch back to Library: header tab fill also reads 55%
    fireEvent.click(screen.getByRole("button", { name: /Library/i }));
    expect(screen.getByTestId("queue-progress-fill")).toHaveStyle({ width: "55%" });
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("3");
  });
});
