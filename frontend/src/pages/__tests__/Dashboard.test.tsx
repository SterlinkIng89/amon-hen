import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Dashboard from "../Dashboard";
import { enqueueEdit } from "../../store/editSaveQueue";
import { backend } from "../../../wailsjs/go/models";
import { useAppStore } from "../../store/useAppStore";
import {
  RECORDING_FAVORITES_STORAGE_KEY,
  useRecordingFavorites,
} from "../../hooks/useRecordingFavorites";
import {
  GetAnalysisRows,
  GetStreamPort,
  IsYouTubeAuthed,
  SaveVideoEdit,
} from "../../../wailsjs/go/backend/App";

// Mock Wails backend App APIs
vi.mock("../../../wailsjs/go/backend/App", () => ({
  SaveVideoEdit: vi.fn(),
  GetStreamPort: vi.fn().mockResolvedValue(0),
  IsYouTubeAuthed: vi.fn().mockResolvedValue(false),
  SaveVideoMetadata: vi.fn().mockResolvedValue(undefined),
  SyncRecentVideos: vi.fn().mockResolvedValue(undefined),
  UploadToYouTube: vi.fn().mockResolvedValue(undefined),
  LoadConfig: vi
    .fn()
    .mockResolvedValue({ folders: ["/test"], game_profiles: {} }),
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

// Mock runtime
const eventListeners: Record<string, Function[]> = {};

vi.mock("../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn((event: string, callback: Function) => {
    if (!eventListeners[event]) {
      eventListeners[event] = [];
    }
    eventListeners[event].push(callback);
    return () => {
      eventListeners[event] = eventListeners[event].filter(
        (cb) => cb !== callback,
      );
    };
  }),
  EventsOff: vi.fn(),
}));

// Mock useVideoLibrary hook
const mockHandleAddFolder = vi.fn();
const mockHandleRescan = vi.fn();
const mockToggleFolder = vi.fn();
let mockIsDraggingOver = false;

const defaultMockVideos = [
  {
    path: "/test/v1.mp4",
    name: "v1.mp4",
    size: 1024,
    modTime: 1000,
    folder: "/test",
  },
  {
    path: "/test/v2.mp4",
    name: "v2.mp4",
    size: 2048,
    modTime: 2000,
    folder: "/test",
  },
  {
    path: "/test/v3.mp4",
    name: "v3.mp4",
    size: 3072,
    modTime: 3000,
    folder: "/test",
  },
];
let mockVideos = defaultMockVideos;

vi.mock("../../hooks/useVideoLibrary", () => ({
  useVideoLibrary: () => ({
    applySavedEdit: vi.fn(),
    videos: mockVideos,
    folders: ["/test"],
    activeFolders: [],
    scanning: false,
    error: "",
    isDraggingOver: mockIsDraggingOver,
    handleAddFolder: mockHandleAddFolder,
    handleRemoveFolder: vi.fn(),
    handleRescan: mockHandleRescan,
    toggleFolder: mockToggleFolder,
  }),
}));

// Mock components
vi.mock("../../components/layout/AppHeader", () => ({
  default: ({ onSetView }: { onSetView: (v: string) => void }) => (
    <header data-testid="app-header">
      <button onClick={() => onSetView("grid")}>Nav Grid</button>
      <button onClick={() => onSetView("channel")}>Nav Channel</button>
      <button onClick={() => onSetView("stats")}>Nav Stats</button>
      <button onClick={() => onSetView("steam")}>Nav Steam</button>
    </header>
  ),
}));

vi.mock("../../components/video/VideoGrid", () => ({
  default: ({
    groups,
    sortedVideos,
    onOpenVideo,
    onQuickQueue,
    onSelectToggle,
    onSelectGroup,
    onAddFolder,
    onRescan,
    onResetFilters,
    scanning,
    selectedPaths,
  }: {
    groups?: { label: string; videos: { path: string }[] }[];
    sortedVideos?: { path: string }[];
    onOpenVideo: (idx: number, e: React.MouseEvent) => void;
    onQuickQueue: (video: { path: string; name: string; size: number }) => void;
    onSelectToggle?: (idx: number) => void;
    onSelectGroup?: (paths: string[], select: boolean) => void;
    onAddFolder?: () => void;
    onRescan?: () => void;
    onResetFilters?: () => void;
    scanning?: boolean;
    selectedPaths?: string[];
  }) => (
    <div
      data-testid="video-grid"
      data-scanning={String(Boolean(scanning))}
      data-filtered-paths={(sortedVideos ?? []).map((v) => v.path).join(",")}
      data-group-count={String(groups?.length ?? 0)}
    >
      <div data-testid="selected-count">{selectedPaths?.length ?? 0}</div>
      <button onClick={() => onQuickQueue(defaultMockVideos[0])}>Quick upload</button>
      <button
        data-testid="select-first-group"
        onClick={() =>
          onSelectGroup?.(
            groups?.[0]?.videos.map((v) => v.path) ?? [],
            true,
          )
        }
      >
        Select First Group
      </button>
      <button data-testid="select-video-0" onClick={(e) => onOpenVideo(0, e)}>
        Select Video 0
      </button>
      <button data-testid="select-video-1" onClick={(e) => onOpenVideo(1, e)}>
        Select Video 1
      </button>
      <button data-testid="select-video-2" onClick={(e) => onOpenVideo(2, e)}>
        Select Video 2
      </button>
      <button data-testid="toggle-video-0" onClick={() => onSelectToggle?.(0)}>
        Toggle Video 0
      </button>
      <button data-testid="toggle-video-1" onClick={() => onSelectToggle?.(1)}>
        Toggle Video 1
      </button>
      <button data-testid="toggle-video-2" onClick={() => onSelectToggle?.(2)}>
        Toggle Video 2
      </button>
      <button data-testid="empty-add-folder" onClick={() => onAddFolder?.()}>
        Empty Add Folder
      </button>
      <button data-testid="empty-rescan" onClick={() => onRescan?.()}>
        Empty Rescan
      </button>
      <button data-testid="empty-reset-filters" onClick={() => onResetFilters?.()}>
        Empty Reset Filters
      </button>
    </div>
  ),
}));

vi.mock("../../components/video/BulkActionBar", () => ({
  default: ({ selectedPaths }: { selectedPaths: string[] }) => (
    <div data-testid="bulk-action-bar">
      Bulk Action Bar ({selectedPaths.length})
    </div>
  ),
}));

vi.mock("../ChannelPage", () => ({
  default: () => <div data-testid="channel-page">Channel Page</div>,
}));

vi.mock("../StatsPage", () => ({
  default: () => <div data-testid="stats-page">Stats Page</div>,
}));

vi.mock("../QueuePage", () => ({
  default: () => <div data-testid="queue-page">Queue Page</div>,
}));

vi.mock("../SteamStats", () => ({
  default: () => <div data-testid="steam-page">Steam Page</div>,
}));

vi.mock("../../components/video/PlayerView", () => ({
  default: () => <div data-testid="player-view">Player View</div>,
}));

describe("Dashboard Bulk Selection Navigation", () => {
  it("shows background edits across tabs and prevents uploading the old version", async () => {
    let finish!: (result: backend.EditResult) => void;
    vi.mocked(SaveVideoEdit).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const path = defaultMockVideos[0].path;
    useAppStore.setState({ queue: [], view: "grid" });
    await act(async () => { render(<Dashboard />); });
    act(() => { enqueueEdit(backend.EditRequest.createFrom({ path, revision: "before", mode: "precise", removed: [] })); });
    fireEvent.click(screen.getByText("Quick upload"));
    expect(useAppStore.getState().queue).toHaveLength(0);
    fireEvent.click(screen.getByText("Nav Steam"));
    expect(screen.getByRole("region", { name: "Background edits" })).toHaveTextContent("v1.mp4");
    await act(async () => { finish(backend.EditResult.createFrom({ path, revision: "after" })); });
    expect(screen.queryByRole("region", { name: "Background edits" })).toBeNull();
  });

  beforeEach(() => {
    localStorage.clear();
    useAppStore.setState({ view: "grid" });
  });

  it("should hide bulk action bar and clear selection when navigating away to any other tab", async () => {
    render(<Dashboard />);

    // Initially in grid view, bulk action bar should not be visible
    expect(screen.queryByTestId("bulk-action-bar")).not.toBeInTheDocument();

    // Select video 0 using ctrl+click
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"), { ctrlKey: true });
    });

    // Now bulk action bar should be visible in grid view
    expect(screen.getByTestId("bulk-action-bar")).toBeInTheDocument();
    expect(screen.getByText("Bulk Action Bar (1)")).toBeInTheDocument();

    // Navigate to Channel page
    act(() => {
      fireEvent.click(screen.getByText("Nav Channel"));
    });
    expect(screen.getByTestId("channel-page")).toBeInTheDocument();
    expect(screen.queryByTestId("bulk-action-bar")).not.toBeInTheDocument();

    // Navigate back to Grid page
    act(() => {
      fireEvent.click(screen.getByText("Nav Grid"));
    });
    expect(screen.queryByTestId("bulk-action-bar")).not.toBeInTheDocument();

    // Select again and navigate to Stats
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"), { ctrlKey: true });
    });
    expect(screen.getByTestId("bulk-action-bar")).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByText("Nav Stats"));
    });
    expect(screen.getByTestId("stats-page")).toBeInTheDocument();
    expect(screen.queryByTestId("bulk-action-bar")).not.toBeInTheDocument();

    // Select again and navigate to Steam
    act(() => {
      fireEvent.click(screen.getByText("Nav Grid"));
    });
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"), { ctrlKey: true });
    });
    expect(screen.getByTestId("bulk-action-bar")).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
    });
    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(screen.queryByTestId("bulk-action-bar")).not.toBeInTheDocument();
  });
});

describe("Dashboard Startup YouTube Auth Resolution (#299)", () => {
  function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    for (const key of Object.keys(eventListeners)) {
      delete eventListeners[key];
    }
    useAppStore.setState({
      view: "grid",
      startupPage: "last",
      ytAuthed: false,
    });
    vi.mocked(IsYouTubeAuthed).mockResolvedValue(false);
  });

  it.each([
    ["channel", "channel-page"],
    ["stats", "stats-page"],
    ["queue", "queue-page"],
  ] as const)(
    "waits for YouTube auth before mounting %s and mounts it on true",
    async (startupView, testId) => {
      const deferred = createDeferred<boolean>();
      vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
      useAppStore.setState({ view: startupView, startupPage: startupView });

      render(<Dashboard />);

      expect(screen.queryByTestId(testId)).not.toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Checking YouTube connection…",
      );

      await act(async () => {
        deferred.resolve(true);
        await deferred.promise;
      });

      expect(screen.getByTestId(testId)).toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(useAppStore.getState().ytAuthed).toBe(true);
    },
  );

  it.each(["channel", "stats", "queue"] as const)(
    "falls back to video-grid when %s startup auth resolves false",
    async (startupView) => {
      const deferred = createDeferred<boolean>();
      vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
      useAppStore.setState({ view: startupView, startupPage: startupView });

      render(<Dashboard />);

      expect(screen.getByRole("status")).toHaveTextContent(
        "Checking YouTube connection…",
      );

      await act(async () => {
        deferred.resolve(false);
        await deferred.promise;
      });

      expect(screen.getByTestId("video-grid")).toBeInTheDocument();
      expect(useAppStore.getState().view).toBe("grid");
      expect(useAppStore.getState().startupPage).toBe(startupView);
    },
  );

  it("falls back to video-grid when startup auth check rejects", async () => {
    const deferred = createDeferred<boolean>();
    vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
    useAppStore.setState({ view: "channel", startupPage: "channel" });

    render(<Dashboard />);

    await act(async () => {
      deferred.reject(new Error("network error"));
      await deferred.promise.catch(() => {});
    });

    expect(screen.getByTestId("video-grid")).toBeInTheDocument();
    expect(useAppStore.getState().view).toBe("grid");
  });

  it("renders Steam immediately without waiting for YouTube auth", async () => {
    const deferred = createDeferred<boolean>();
    vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
    useAppStore.setState({ view: "steam", startupPage: "steam" });

    render(<Dashboard />);

    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await act(async () => {
      deferred.resolve(false);
      await deferred.promise;
    });

    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(useAppStore.getState().view).toBe("steam");
  });

  it("preserves user navigation away from a protected startup view before auth settles", async () => {
    const deferred = createDeferred<boolean>();
    vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
    useAppStore.setState({ view: "channel", startupPage: "channel" });

    render(<Dashboard />);

    expect(screen.getByRole("status")).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
    });

    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await act(async () => {
      deferred.resolve(false);
      await deferred.promise;
    });

    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(useAppStore.getState().view).toBe("steam");
  });

  it("gives youtube:auth-complete precedence over a late false auth result", async () => {
    const deferred = createDeferred<boolean>();
    vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
    useAppStore.setState({ view: "channel", startupPage: "channel" });

    render(<Dashboard />);

    expect(screen.queryByTestId("channel-page")).not.toBeInTheDocument();

    act(() => {
      for (const cb of eventListeners["youtube:auth-complete"] ?? []) {
        cb();
      }
    });

    expect(screen.getByTestId("channel-page")).toBeInTheDocument();
    expect(useAppStore.getState().ytAuthed).toBe(true);

    await act(async () => {
      deferred.resolve(false);
      await deferred.promise;
    });

    expect(screen.getByTestId("channel-page")).toBeInTheDocument();
    expect(useAppStore.getState().ytAuthed).toBe(true);
    expect(useAppStore.getState().view).toBe("channel");
  });
});

describe("Dashboard Stream Port & Player View State", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(GetStreamPort).mockReset();
  });

  it("keeps the current recording selected when a cut changes the library size order", async () => {
    vi.mocked(GetStreamPort).mockResolvedValue(54321);
    useAppStore.setState({ view: "player", sortMode: "size", selectedIndex: 1 });
    const { rerender } = render(<Dashboard />);
    await screen.findByTestId("player-view");
    try {
      mockVideos = defaultMockVideos.map(v => v.name === "v3.mp4" ? { ...v, size: 100 } : v);
      rerender(<Dashboard />);
      expect(useAppStore.getState().selectedIndex).toBe(0);
    } finally {
      mockVideos = defaultMockVideos;
      act(() => useAppStore.setState({ sortMode: "date" }));
    }
  });

  it("should show stream loading or error state when view is player and streamPort is 0 instead of pitch black empty screen", async () => {
    vi.mocked(GetStreamPort).mockResolvedValue(0);
    useAppStore.setState({ view: "player", selectedIndex: 0 });

    await act(async () => {
      render(<Dashboard />);
    });

    const streamStatus = screen.queryByTestId("stream-status");
    expect(streamStatus).toBeInTheDocument();
    expect(screen.queryByTestId("player-view")).not.toBeInTheDocument();
  });

  it("should render PlayerView when streamPort resolves to a valid port", async () => {
    vi.mocked(GetStreamPort).mockResolvedValue(54321);
    useAppStore.setState({ view: "player", selectedIndex: 0 });

    await act(async () => {
      render(<Dashboard />);
    });

    expect(await screen.findByTestId("player-view")).toBeInTheDocument();
    expect(screen.queryByTestId("stream-status")).not.toBeInTheDocument();
  });

  it("should display error message and allow returning to library or retrying when stream error occurs", async () => {
    vi.mocked(GetStreamPort).mockResolvedValue(0);
    useAppStore.setState({ view: "player", selectedIndex: 0 });

    await act(async () => {
      render(<Dashboard />);
    });

    // Simulate stream:error event from backend
    await act(async () => {
      const callbacks = eventListeners["stream:error"] || [];
      callbacks.forEach((cb) => cb("Failed to bind stream server port"));
    });

    expect(screen.getByText("Unable to connect to stream server")).toBeInTheDocument();
    expect(screen.getByText("Failed to bind stream server port")).toBeInTheDocument();

    // Click "Back to library"
    const backBtn = screen.getByText("Back to library");
    await act(async () => {
      fireEvent.click(backBtn);
    });

    expect(useAppStore.getState().view).toBe("grid");
  });
});

describe("Dashboard Multi-Selection (#125)", () => {
  beforeEach(() => {
    localStorage.clear();
    useAppStore.setState({ view: "grid", selectedIndex: -1 });
  });

  it("ctrl-click toggles and shift-click selects contiguous range from the path anchor", async () => {
    render(<Dashboard />);

    // Ctrl+Click video 0 -> selected
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"), { ctrlKey: true });
    });
    expect(screen.getByText("Bulk Action Bar (1)")).toBeInTheDocument();

    // Shift+Click video 2 -> range 0, 1, 2 selected (total 3)
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-2"), { shiftKey: true });
    });
    expect(screen.getByText("Bulk Action Bar (3)")).toBeInTheDocument();
  });

  it("plain click in selection mode toggles item, keeps selection, and does not navigate to player", async () => {
    render(<Dashboard />);

    // Ctrl+Click video 0 -> selection mode active (1 item)
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"), { ctrlKey: true });
    });
    expect(screen.getByText("Bulk Action Bar (1)")).toBeInTheDocument();

    // Normal click on video 1 -> should add video 1 to selection (now 2), NOT open player
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-1"));
    });
    expect(useAppStore.getState().view).toBe("grid");
    expect(screen.getByText("Bulk Action Bar (2)")).toBeInTheDocument();

    // Normal click on video 1 again -> should deselect video 1 (now 1)
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-1"));
    });
    expect(screen.getByText("Bulk Action Bar (1)")).toBeInTheDocument();
    expect(useAppStore.getState().view).toBe("grid");
  });

  it("plain click with no active selection opens the player", async () => {
    render(<Dashboard />);

    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"));
    });
    expect(useAppStore.getState().view).toBe("player");
    expect(useAppStore.getState().selectedIndex).toBe(0);
  });

  it("modifier clicks prevent default to avoid DOM text selection", async () => {
    render(<Dashboard />);

    const clickEvent = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      shiftKey: true,
    });
    const preventDefaultSpy = vi.spyOn(clickEvent, "preventDefault");

    act(() => {
      screen.getByTestId("select-video-0").dispatchEvent(clickEvent);
    });

    expect(preventDefaultSpy).toHaveBeenCalled();
  });

  it("onSelectToggle toggles selection for a video", async () => {
    render(<Dashboard />);

    act(() => {
      fireEvent.click(screen.getByTestId("toggle-video-0"));
    });

    expect(screen.getByText("Bulk Action Bar (1)")).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByTestId("toggle-video-0"));
    });

    expect(screen.queryByTestId("bulk-action-bar")).not.toBeInTheDocument();
  });
});

describe("Dashboard Startup YouTube Auth Resolution (#299)", () => {
  function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    for (const key of Object.keys(eventListeners)) {
      delete eventListeners[key];
    }
    useAppStore.setState({
      view: "grid",
      startupPage: "last",
      ytAuthed: false,
    });
    vi.mocked(IsYouTubeAuthed).mockResolvedValue(false);
  });

  it.each([
    ["channel", "channel-page"],
    ["stats", "stats-page"],
    ["queue", "queue-page"],
  ] as const)(
    "waits for YouTube auth before mounting %s and mounts it on true",
    async (startupView, testId) => {
      const deferred = createDeferred<boolean>();
      vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
      useAppStore.setState({ view: startupView, startupPage: startupView });

      render(<Dashboard />);

      expect(screen.queryByTestId(testId)).not.toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Checking YouTube connection…",
      );

      await act(async () => {
        deferred.resolve(true);
        await deferred.promise;
      });

      expect(screen.getByTestId(testId)).toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(useAppStore.getState().ytAuthed).toBe(true);
    },
  );

  it.each(["channel", "stats", "queue"] as const)(
    "falls back to video-grid when %s startup auth resolves false",
    async (startupView) => {
      const deferred = createDeferred<boolean>();
      vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
      useAppStore.setState({ view: startupView, startupPage: startupView });

      render(<Dashboard />);

      expect(screen.getByRole("status")).toHaveTextContent(
        "Checking YouTube connection…",
      );

      await act(async () => {
        deferred.resolve(false);
        await deferred.promise;
      });

      expect(screen.getByTestId("video-grid")).toBeInTheDocument();
      expect(useAppStore.getState().view).toBe("grid");
      expect(useAppStore.getState().startupPage).toBe(startupView);
    },
  );

  it("falls back to video-grid when startup auth check rejects", async () => {
    const deferred = createDeferred<boolean>();
    vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
    useAppStore.setState({ view: "channel", startupPage: "channel" });

    render(<Dashboard />);

    await act(async () => {
      deferred.reject(new Error("network error"));
      await deferred.promise.catch(() => {});
    });

    expect(screen.getByTestId("video-grid")).toBeInTheDocument();
    expect(useAppStore.getState().view).toBe("grid");
  });

  it("renders Steam immediately without waiting for YouTube auth", async () => {
    const deferred = createDeferred<boolean>();
    vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
    useAppStore.setState({ view: "steam", startupPage: "steam" });

    render(<Dashboard />);

    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await act(async () => {
      deferred.resolve(false);
      await deferred.promise;
    });

    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(useAppStore.getState().view).toBe("steam");
  });

  it("preserves user navigation away from a protected startup view before auth settles", async () => {
    const deferred = createDeferred<boolean>();
    vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
    useAppStore.setState({ view: "channel", startupPage: "channel" });

    render(<Dashboard />);

    expect(screen.getByRole("status")).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
    });

    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await act(async () => {
      deferred.resolve(false);
      await deferred.promise;
    });

    expect(screen.getByTestId("steam-page")).toBeInTheDocument();
    expect(useAppStore.getState().view).toBe("steam");
  });

  it("gives youtube:auth-complete precedence over a late false auth result", async () => {
    const deferred = createDeferred<boolean>();
    vi.mocked(IsYouTubeAuthed).mockReturnValueOnce(deferred.promise);
    useAppStore.setState({ view: "channel", startupPage: "channel" });

    render(<Dashboard />);

    expect(screen.queryByTestId("channel-page")).not.toBeInTheDocument();

    act(() => {
      for (const cb of eventListeners["youtube:auth-complete"] ?? []) {
        cb();
      }
    });

    expect(screen.getByTestId("channel-page")).toBeInTheDocument();
    expect(useAppStore.getState().ytAuthed).toBe(true);

    await act(async () => {
      deferred.resolve(false);
      await deferred.promise;
    });

    expect(screen.getByTestId("channel-page")).toBeInTheDocument();
    expect(useAppStore.getState().ytAuthed).toBe(true);
    expect(useAppStore.getState().view).toBe("channel");
  });
});

describe("Dashboard VideoGrid Empty-State Actions (#319)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.setState({
      view: "grid",
      sortMode: "name",
      groupMode: "game",
      filterUploaded: true,
    });
  });

  it("wires add-folder, rescan, and reset-filters while preserving sort and group mode", () => {
    render(<Dashboard />);

    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-scanning",
      "false",
    );

    act(() => {
      fireEvent.click(screen.getByTestId("empty-add-folder"));
    });
    expect(mockHandleAddFolder).toHaveBeenCalledTimes(1);
    expect(mockHandleRescan).not.toHaveBeenCalled();

    act(() => {
      fireEvent.click(screen.getByTestId("empty-rescan"));
    });
    expect(mockHandleRescan).toHaveBeenCalledTimes(1);
    expect(mockHandleAddFolder).toHaveBeenCalledTimes(1);

    act(() => {
      fireEvent.click(screen.getByTestId("empty-reset-filters"));
    });
    expect(useAppStore.getState().filterUploaded).toBe(false);
    expect(useAppStore.getState().sortMode).toBe("name");
    expect(useAppStore.getState().groupMode).toBe("game");
  });
});

describe("Dashboard Folder Drop Overlay (#356)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockIsDraggingOver = false;
    useAppStore.setState({ view: "grid" });
  });

  afterEach(() => {
    mockIsDraggingOver = false;
  });

  it("renders informational drop overlay with 24px FolderPlus, pointer-events-none, and reduced motion fade", () => {
    mockIsDraggingOver = true;
    render(<Dashboard />);

    const overlay = screen.getByTestId("folder-drop-overlay");
    expect(overlay).toBeInTheDocument();
    expect(overlay).toHaveClass(
      "pointer-events-none",
      "bg-base/80",
      "animate-fadeIn",
      "motion-reduce:animate-none",
    );

    const icon = overlay.querySelector("svg");
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveAttribute("width", "24");
    expect(icon).toHaveAttribute("height", "24");
    expect(icon).toHaveAttribute("aria-hidden", "true");

    expect(screen.getByText("Drop folder here")).toBeInTheDocument();
    expect(
      screen.getByText("Release to add as a video source"),
    ).toBeInTheDocument();
  });
});

function FavoriteToggleHelper({ path }: { path: string }) {
  const { toggleFavorite } = useRecordingFavorites();
  return (
    <button
      data-testid="helper-toggle-favorite"
      onClick={() => toggleFavorite(path)}
    >
      Toggle Star
    </button>
  );
}

describe("Dashboard Favorites Filter (#359)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.setState({
      view: "grid",
      sortMode: "date",
      groupMode: "date",
      filterUploaded: false,
      selectedIndex: -1,
    });
  });

  function setStoredFavorites(paths: string[]) {
    localStorage.setItem(
      RECORDING_FAVORITES_STORAGE_KEY,
      JSON.stringify({ version: 1, paths }),
    );
    window.dispatchEvent(
      new StorageEvent("storage", { key: RECORDING_FAVORITES_STORAGE_KEY }),
    );
  }

  it("combines favorites filter with search, preserves grouped selection, and opens the right sorted index", () => {
    render(<Dashboard />);

    act(() => {
      setStoredFavorites(["/test/v1.mp4", "/test/v2.mp4"]);
    });

    const favBtn = screen.getByRole("button", { name: "Favorites only" });
    expect(favBtn).toHaveAttribute("aria-pressed", "false");

    // Default date sort descending: v3 (3000) -> idx 0, v2 (2000) -> idx 1, v1 (1000) -> idx 2
    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-filtered-paths",
      "/test/v3.mp4,/test/v2.mp4,/test/v1.mp4",
    );

    act(() => {
      fireEvent.click(favBtn);
    });

    expect(favBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-filtered-paths",
      "/test/v2.mp4,/test/v1.mp4",
    );

    // Group selection selects only visible favorites
    act(() => {
      fireEvent.click(screen.getByTestId("select-first-group"));
    });
    expect(screen.getByTestId("selected-count")).toHaveTextContent("2");

    // Clear selection and combine search with favorites
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.getByTestId("selected-count")).toHaveTextContent("0");

    const searchInput = screen.getByRole("textbox", { name: "Search videos" });
    act(() => {
      fireEvent.change(searchInput, { target: { value: "v1" } });
    });

    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-filtered-paths",
      "/test/v1.mp4",
    );

    // Opening filtered index 0 (/test/v1.mp4) must resolve to sortedVideos index 2
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"));
    });
    expect(useAppStore.getState().view).toBe("player");
    expect(useAppStore.getState().selectedIndex).toBe(2);
  });

  it("handles removing the last visible star and resets favoritesOnly without removing saved stars", () => {
    render(
      <>
        <Dashboard />
        <FavoriteToggleHelper path="/test/v1.mp4" />
      </>,
    );

    act(() => {
      setStoredFavorites(["/test/v1.mp4"]);
    });

    const favBtn = screen.getByRole("button", { name: "Favorites only" });
    act(() => {
      fireEvent.click(favBtn);
    });
    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-filtered-paths",
      "/test/v1.mp4",
    );

    // Remove the last visible star
    act(() => {
      fireEvent.click(screen.getByTestId("helper-toggle-favorite"));
    });
    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-filtered-paths",
      "",
    );
    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-group-count",
      "0",
    );

    // Restore a saved star and ensure Reset Filters clears favoritesOnly while keeping saved stars
    act(() => {
      fireEvent.click(screen.getByTestId("helper-toggle-favorite"));
    });
    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-filtered-paths",
      "/test/v1.mp4",
    );

    act(() => {
      fireEvent.click(screen.getByTestId("empty-reset-filters"));
    });
    expect(favBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("video-grid")).toHaveAttribute(
      "data-filtered-paths",
      "/test/v3.mp4,/test/v2.mp4,/test/v1.mp4",
    );

    const persisted = JSON.parse(
      localStorage.getItem(RECORDING_FAVORITES_STORAGE_KEY) || "{}",
    );
    expect(persisted.paths).toEqual(["/test/v1.mp4"]);
  });
});

describe("Dashboard Mouse Back/Forward Navigation (#361)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockVideos = defaultMockVideos;
    vi.mocked(GetStreamPort).mockResolvedValue(8080);
    vi.mocked(IsYouTubeAuthed).mockResolvedValue(false);
    useAppStore.setState({
      view: "grid",
      sortMode: "date",
      groupMode: "date",
      filterUploaded: false,
      selectedIndex: -1,
      ytAuthed: false,
    });
  });

  afterEach(() => {
    mockVideos = defaultMockVideos;
  });

  function dispatchSideButtonGesture(button: 3 | 4) {
    const down = new MouseEvent("mousedown", {
      button,
      bubbles: true,
      cancelable: true,
    });
    const up = new MouseEvent("mouseup", {
      button,
      bubbles: true,
      cancelable: true,
    });
    const aux = new MouseEvent("auxclick", {
      button,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(down);
      window.dispatchEvent(up);
      window.dispatchEvent(aux);
    });
    return { down, up, aux };
  }

  it("navigates Library -> player -> Steam -> back -> forward once per gesture and suppresses default", () => {
    render(<Dashboard />);

    // Empty boundary should not preventDefault
    const emptyBack = dispatchSideButtonGesture(3);
    expect(emptyBack.down.defaultPrevented).toBe(false);
    expect(useAppStore.getState().view).toBe("grid");

    // Open video 0 in date sort descending (/test/v3.mp4 -> sortedIndex 0)
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"));
    });
    expect(useAppStore.getState().view).toBe("player");
    expect(useAppStore.getState().selectedIndex).toBe(0);

    // Navigate to Steam
    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
    });
    expect(useAppStore.getState().view).toBe("steam");

    // Back once -> player (/test/v3.mp4), handled once per full gesture
    const back1 = dispatchSideButtonGesture(3);
    expect(back1.down.defaultPrevented).toBe(true);
    expect(back1.up.defaultPrevented).toBe(true);
    expect(back1.aux.defaultPrevented).toBe(true);
    expect(useAppStore.getState().view).toBe("player");
    expect(useAppStore.getState().selectedIndex).toBe(0);

    // Back again -> grid
    const back2 = dispatchSideButtonGesture(3);
    expect(back2.down.defaultPrevented).toBe(true);
    expect(useAppStore.getState().view).toBe("grid");

    // Forward -> player
    const fwd1 = dispatchSideButtonGesture(4);
    expect(fwd1.down.defaultPrevented).toBe(true);
    expect(useAppStore.getState().view).toBe("player");
    expect(useAppStore.getState().selectedIndex).toBe(0);

    // Forward -> steam
    const fwd2 = dispatchSideButtonGesture(4);
    expect(fwd2.down.defaultPrevented).toBe(true);
    expect(useAppStore.getState().view).toBe("steam");

    // At forward boundary, nothing handled
    const fwdBoundary = dispatchSideButtonGesture(4);
    expect(fwdBoundary.down.defaultPrevented).toBe(false);
  });

  it("restores player video by path after sort order changes", () => {
    render(<Dashboard />);

    // date sort desc: v3 (0), v2 (1), v1 (2) -> open v3
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"));
    });
    expect(useAppStore.getState().selectedIndex).toBe(0);

    // Go to Steam and switch sortMode to name asc: v1 (0), v2 (1), v3 (2)
    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
      useAppStore.getState().setSortMode("name");
    });

    // Stepping back must restore /test/v3.mp4 at new sorted index 2
    dispatchSideButtonGesture(3);
    expect(useAppStore.getState().view).toBe("player");
    expect(useAppStore.getState().selectedIndex).toBe(2);
  });

  it("skips removed video files and auth-gated pages when signed out", () => {
    const { rerender } = render(<Dashboard />);

    // Open v3 -> go to Channel (signed out) -> go to Steam
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-0"));
    });
    act(() => {
      fireEvent.click(screen.getByText("Nav Channel"));
    });
    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
    });
    expect(useAppStore.getState().view).toBe("steam");

    // Remove /test/v3.mp4 from the library
    mockVideos = defaultMockVideos.filter((v) => v.path !== "/test/v3.mp4");
    rerender(<Dashboard />);

    // Back should skip Channel (unauthed) AND deleted player entry, landing on grid
    const back = dispatchSideButtonGesture(3);
    expect(back.down.defaultPrevented).toBe(true);
    expect(useAppStore.getState().view).toBe("grid");
  });

  it("truncates forward branch on new navigation after stepping back", () => {
    render(<Dashboard />);

    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
    });
    dispatchSideButtonGesture(3);
    expect(useAppStore.getState().view).toBe("grid");

    // Open a player view to create a new branch
    act(() => {
      fireEvent.click(screen.getByTestId("select-video-1"));
    });
    expect(useAppStore.getState().view).toBe("player");

    // Forward branch (Steam) must be gone
    const fwd = dispatchSideButtonGesture(4);
    expect(fwd.down.defaultPrevented).toBe(false);
    expect(useAppStore.getState().view).toBe("player");
  });

  it("ignores mouse side buttons inside editable inputs or active dialogs", () => {
    render(<Dashboard />);

    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
    });

    // Editable target
    const input = document.createElement("input");
    document.body.appendChild(input);
    const inputEvent = new MouseEvent("mousedown", {
      button: 3,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      input.dispatchEvent(inputEvent);
    });
    expect(inputEvent.defaultPrevented).toBe(false);
    expect(useAppStore.getState().view).toBe("steam");
    document.body.removeChild(input);

    // Active dialog
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    const dialogEvent = new MouseEvent("mousedown", {
      button: 3,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(dialogEvent);
    });
    expect(dialogEvent.defaultPrevented).toBe(false);
    expect(useAppStore.getState().view).toBe("steam");
    document.body.removeChild(dialog);
  });

  it("cleans up mouse button listeners on unmount", () => {
    const { unmount } = render(<Dashboard />);

    act(() => {
      fireEvent.click(screen.getByText("Nav Steam"));
    });
    expect(useAppStore.getState().view).toBe("steam");

    unmount();

    const afterUnmount = dispatchSideButtonGesture(3);
    expect(afterUnmount.down.defaultPrevented).toBe(false);
    expect(useAppStore.getState().view).toBe("steam");
  });
});

describe("Dashboard - Has pause suggestions filter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVideos = defaultMockVideos;
    useAppStore.setState({ view: "grid", sortMode: "date" });
    vi.mocked(GetStreamPort).mockResolvedValue(0);
    vi.mocked(IsYouTubeAuthed).mockResolvedValue(false);
    vi.mocked(GetAnalysisRows).mockResolvedValue([
      {
        path: "/test/v1.mp4",
        revision: "r1",
        state: "ready",
        pauseCount: 2,
        pauseMs: 14000,
        hasWaveform: true,
        hasPauses: true,
      },
      {
        path: "/test/v2.mp4",
        revision: "r1",
        state: "ready",
        pauseCount: 0,
        pauseMs: 0,
        hasWaveform: true,
        hasPauses: false,
      },
      {
        path: "/test/v3.mp4",
        revision: "r1",
        state: "failed",
        pauseCount: 0,
        pauseMs: 0,
        hasWaveform: false,
        hasPauses: false,
      },
    ]);
  });

  it("loads batched analysis rows, filters to positive suggestions only, and resets cleanly", async () => {
    await act(async () => {
      render(<Dashboard />);
    });

    expect(GetAnalysisRows).toHaveBeenCalledTimes(1);

    const toggle = screen.getByRole("button", { name: "Has pause suggestions" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    // Only v1.mp4 has positive pause suggestions (v3 and v2 are filtered out)
    const grid = screen.getByTestId("video-grid");
    expect(grid).toHaveAttribute("data-filtered-paths", "/test/v1.mp4");

    // Resetting filters clears suggestionsOnly and shows all videos again
    await act(async () => {
      fireEvent.click(screen.getByTestId("empty-reset-filters"));
    });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(grid).toHaveAttribute(
      "data-filtered-paths",
      "/test/v3.mp4,/test/v2.mp4,/test/v1.mp4",
    );
  });
});


