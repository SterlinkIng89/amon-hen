import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import VideoGrid from "../VideoGrid";
import { VideoFile, VideoGroup } from "../../../types";
import { backend } from "../../../../wailsjs/go/models";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  LoadConfig: vi.fn().mockResolvedValue({ game_profiles: {} }),
}));

vi.mock("../../../store/useAppStore", () => ({
  useAppStore: () => ({
    queue: [],
  }),
}));

vi.mock("../VideoPill", () => ({
  default: ({
    video,
    selected,
    multiSelected,
    onClick,
    analysis,
  }: {
    video: VideoFile;
    selected: boolean;
    multiSelected: boolean;
    onClick?: (e: React.MouseEvent) => void;
    analysis?: backend.AnalysisRow;
  }) => (
    <div
      data-testid={`video-pill-${video.name}`}
      data-selected={selected ? "true" : "false"}
      data-multiselected={multiSelected ? "true" : "false"}
      data-pause-count={analysis ? String(analysis.pauseCount) : ""}
      onClick={onClick}
    >
      <span>{video.name}</span>
    </div>
  ),
}));

describe("VideoGrid - Group Selection and Collapse", () => {
  const mockVideo1: VideoFile = {
    path: "/videos/2026-10-19/video1.mp4",
    name: "video1.mp4",
    size: 1048576,
    modTime: 1729350000,
    folder: "/videos",
    game: "TestGame",
  };

  const mockVideo2: VideoFile = {
    path: "/videos/2026-10-19/video2.mp4",
    name: "video2.mp4",
    size: 2097152,
    modTime: 1729353600,
    folder: "/videos",
    game: "TestGame",
  };

  const mockGroup: VideoGroup = {
    label: "October 19, 2026",
    dateKey: "2026-10-19",
    videos: [mockVideo1, mockVideo2],
  };

  const baseProps = {
    folders: ["/videos"],
    activeFolders: ["/videos"],
    groups: [mockGroup],
    allVideos: [mockVideo1, mockVideo2],
    sortedVideos: [mockVideo1, mockVideo2],
    sortMode: "date" as const,
    selectedPaths: [] as string[],
    onOpenVideo: vi.fn(),
    onSelectToggle: vi.fn(),
    onUploadTarget: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls onSelectGroup with all video paths and true when group is unselected", async () => {
    const onSelectGroup = vi.fn();
    await act(async () => {
      render(<VideoGrid {...baseProps} onSelectGroup={onSelectGroup} />);
    });

    const selectButton = screen.getByLabelText(
      `Select all videos in ${mockGroup.label}`,
    );
    expect(selectButton).toHaveAttribute("role", "checkbox");
    expect(selectButton).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("2 videos")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(selectButton);
    });

    expect(onSelectGroup).toHaveBeenCalledTimes(1);
    expect(onSelectGroup).toHaveBeenCalledWith(
      [mockVideo1.path, mockVideo2.path],
      true,
    );
  });

  it("calls onSelectGroup with all video paths and false when all videos in group are selected", async () => {
    const onSelectGroup = vi.fn();
    await act(async () => {
      render(
        <VideoGrid
          {...baseProps}
          selectedPaths={[mockVideo1.path, mockVideo2.path]}
          onSelectGroup={onSelectGroup}
        />,
      );
    });

    const selectButton = screen.getByLabelText(
      `Select all videos in ${mockGroup.label}`,
    );
    expect(selectButton).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("2/2 selected")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(selectButton);
    });

    expect(onSelectGroup).toHaveBeenCalledTimes(1);
    expect(onSelectGroup).toHaveBeenCalledWith(
      [mockVideo1.path, mockVideo2.path],
      false,
    );
  });

  it("renders mixed checkbox state, count, and calls onSelectGroup with true when partially selected", async () => {
    const onSelectGroup = vi.fn();
    await act(async () => {
      render(
        <VideoGrid
          {...baseProps}
          selectedPaths={[mockVideo1.path]}
          onSelectGroup={onSelectGroup}
        />,
      );
    });

    const selectButton = screen.getByLabelText(
      `Select all videos in ${mockGroup.label}`,
    );
    expect(selectButton).toHaveAttribute("role", "checkbox");
    expect(selectButton).toHaveAttribute("aria-checked", "mixed");
    expect(screen.getByText("1/2 selected")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(selectButton);
    });

    expect(onSelectGroup).toHaveBeenCalledTimes(1);
    expect(onSelectGroup).toHaveBeenCalledWith(
      [mockVideo1.path, mockVideo2.path],
      true,
    );
  });

  it("collapses and expands the group grid on chevron button click", async () => {
    await act(async () => {
      render(<VideoGrid {...baseProps} />);
    });

    expect(screen.getByTestId("video-pill-video1.mp4")).toBeInTheDocument();
    expect(screen.getByTestId("video-pill-video2.mp4")).toBeInTheDocument();

    const collapseButton = screen.getByLabelText(
      `Collapse ${mockGroup.label}`,
    );
    await act(async () => {
      fireEvent.click(collapseButton);
    });

    expect(screen.queryByTestId("video-pill-video1.mp4")).not.toBeInTheDocument();
    expect(screen.queryByTestId("video-pill-video2.mp4")).not.toBeInTheDocument();
    expect(screen.getByText(mockGroup.label)).toBeInTheDocument();

    const expandButton = screen.getByLabelText(
      `Expand ${mockGroup.label}`,
    );
    await act(async () => {
      fireEvent.click(expandButton);
    });

    expect(screen.getByTestId("video-pill-video1.mp4")).toBeInTheDocument();
    expect(screen.getByTestId("video-pill-video2.mp4")).toBeInTheDocument();
  });

  it("renders grouped layout when groupMode is game even if sortMode is name", async () => {
    const gameGroup: VideoGroup = {
      label: "TestGame",
      dateKey: "game:TestGame",
      videos: [mockVideo1, mockVideo2],
    };

    await act(async () => {
      render(
        <VideoGrid
          {...baseProps}
          sortMode="name"
          groupMode="game"
          groups={[gameGroup]}
        />,
      );
    });

    expect(screen.getByText("TestGame")).toBeInTheDocument();
    expect(screen.getByTestId("video-pill-video1.mp4")).toBeInTheDocument();
  });

  it("renders flat layout when groupMode is none", async () => {
    await act(async () => {
      render(
        <VideoGrid
          {...baseProps}
          groupMode="none"
          groups={[]}
        />,
      );
    });

    expect(screen.queryByText(mockGroup.label)).not.toBeInTheDocument();
    expect(screen.getByTestId("video-pill-video1.mp4")).toBeInTheDocument();
    expect(screen.getByTestId("video-pill-video2.mp4")).toBeInTheDocument();
  });

  it("applies default grid density classes when no cardDensity prop is provided", async () => {
    await act(async () => {
      render(<VideoGrid {...baseProps} />);
    });

    const pill = screen.getByTestId("video-pill-video1.mp4");
    expect(pill.parentElement).toHaveClass(
      "grid-cols-[repeat(auto-fill,minmax(213px,1fr))]",
    );
    expect(pill.parentElement).toHaveClass("gap-5");
  });

  it("applies compact grid density classes when cardDensity is compact", async () => {
    await act(async () => {
      render(<VideoGrid {...baseProps} cardDensity="compact" />);
    });

    const pill = screen.getByTestId("video-pill-video1.mp4");
    expect(pill.parentElement).toHaveClass(
      "grid-cols-[repeat(auto-fill,minmax(175px,1fr))]",
    );
    expect(pill.parentElement).toHaveClass("gap-4");
  });

  it("applies large grid density classes when cardDensity is large", async () => {
    await act(async () => {
      render(<VideoGrid {...baseProps} cardDensity="large" />);
    });

    const pill = screen.getByTestId("video-pill-video1.mp4");
    expect(pill.parentElement).toHaveClass(
      "grid-cols-[repeat(auto-fill,minmax(285px,1fr))]",
    );
    expect(pill.parentElement).toHaveClass("gap-6");
  });

  it("applies desktop-frame once on grouped scroll surface and shares auto-fill tracks across sparse and full groups", async () => {
    const sparseGroup: VideoGroup = {
      label: "October 20, 2026",
      dateKey: "2026-10-20",
      videos: [mockVideo1],
    };
    const { container } = render(
      <VideoGrid
        {...baseProps}
        groups={[sparseGroup, mockGroup]}
        cardDensity="compact"
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    const frames = container.querySelectorAll(".desktop-frame");
    expect(frames).toHaveLength(1);
    expect(frames[0]).toHaveAttribute("data-scroll-layer");
    expect(frames[0]).toHaveClass("pt-5", "pb-10");

    const grids = frames[0].querySelectorAll(".grid");
    expect(grids).toHaveLength(2);
    expect(grids[0]).toHaveClass(
      "grid-cols-[repeat(auto-fill,minmax(175px,1fr))]",
      "gap-4",
    );
    expect(grids[1]).toHaveClass(
      "grid-cols-[repeat(auto-fill,minmax(175px,1fr))]",
      "gap-4",
    );
    expect(container.firstElementChild).toHaveClass("min-w-0");
  });

  it("applies desktop-frame once on ungrouped flat scroll surface", async () => {
    const { container } = render(
      <VideoGrid
        {...baseProps}
        groupMode="none"
        groups={[]}
        cardDensity="large"
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    const frames = container.querySelectorAll(".desktop-frame");
    expect(frames).toHaveLength(1);
    expect(frames[0]).toHaveAttribute("data-scroll-layer");
    expect(frames[0].querySelector(".grid")).toHaveClass(
      "grid-cols-[repeat(auto-fill,minmax(285px,1fr))]",
      "gap-6",
    );
  });
});

describe("VideoGrid - Empty and Scanning States", () => {
  const mockVideo: VideoFile = {
    path: "/videos/2026-10-19/video1.mp4",
    name: "video1.mp4",
    size: 1048576,
    modTime: 1729350000,
    folder: "/videos",
    game: "TestGame",
  };

  const baseProps = {
    folders: ["/videos"],
    activeFolders: ["/videos"],
    groups: [] as VideoGroup[],
    allVideos: [] as VideoFile[],
    sortedVideos: [] as VideoFile[],
    sortMode: "date" as const,
    selectedPaths: [] as string[],
    onOpenVideo: vi.fn(),
    onUploadTarget: vi.fn(),
  };

  it("shows add-folder state when zero folders are configured and calls only onAddFolder", async () => {
    const onAddFolder = vi.fn();
    const onRescan = vi.fn();
    const onResetFilters = vi.fn();

    await act(async () => {
      render(
        <VideoGrid
          {...baseProps}
          folders={[]}
          activeFolders={[]}
          onAddFolder={onAddFolder}
          onRescan={onRescan}
          onResetFilters={onResetFilters}
        />,
      );
    });

    expect(screen.getByText("No folders added")).toBeInTheDocument();
    const addBtn = screen.getByRole("button", { name: "Add folder" });
    expect(screen.queryByRole("button", { name: "Rescan" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset filters" })).not.toBeInTheDocument();

    fireEvent.click(addBtn);
    expect(onAddFolder).toHaveBeenCalledTimes(1);
    expect(onRescan).not.toHaveBeenCalled();
    expect(onResetFilters).not.toHaveBeenCalled();
  });

  it("shows empty scan state when folders exist with zero videos and invokes intended handlers", async () => {
    const onAddFolder = vi.fn();
    const onRescan = vi.fn();
    const onResetFilters = vi.fn();

    await act(async () => {
      render(
        <VideoGrid
          {...baseProps}
          onAddFolder={onAddFolder}
          onRescan={onRescan}
          onResetFilters={onResetFilters}
        />,
      );
    });

    expect(screen.getByText("No videos found")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset filters" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Rescan" }));
    expect(onRescan).toHaveBeenCalledTimes(1);
    expect(onAddFolder).not.toHaveBeenCalled();
    expect(onResetFilters).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Add folder" }));
    expect(onAddFolder).toHaveBeenCalledTimes(1);
    expect(onRescan).toHaveBeenCalledTimes(1);
    expect(onResetFilters).not.toHaveBeenCalled();
  });

  it("shows filtered empty state when videos exist but filters hide matches", async () => {
    const onAddFolder = vi.fn();
    const onRescan = vi.fn();
    const onResetFilters = vi.fn();

    await act(async () => {
      render(
        <VideoGrid
          {...baseProps}
          allVideos={[mockVideo]}
          sortedVideos={[]}
          onAddFolder={onAddFolder}
          onRescan={onRescan}
          onResetFilters={onResetFilters}
        />,
      );
    });

    expect(screen.getByText("No matching videos")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add folder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rescan" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(onResetFilters).toHaveBeenCalledTimes(1);
    expect(onAddFolder).not.toHaveBeenCalled();
    expect(onRescan).not.toHaveBeenCalled();
  });

  it("hides empty-state CTA buttons when optional callbacks are not provided", async () => {
    await act(async () => {
      render(<VideoGrid {...baseProps} folders={[]} activeFolders={[]} />);
    });

    expect(screen.getByText("No folders added")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows pending scan status instead of a false empty state while scanning", async () => {
    const onRescan = vi.fn();

    await act(async () => {
      render(
        <VideoGrid
          {...baseProps}
          scanning={true}
          onRescan={onRescan}
        />,
      );
    });

    expect(screen.getByRole("status")).toHaveTextContent("Scanning folders...");
    expect(screen.queryByText("No videos found")).not.toBeInTheDocument();
    expect(screen.queryByText("No folders added")).not.toBeInTheDocument();
    expect(screen.queryByText("No matching videos")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("passes analysisRows by path in both grouped and flat layouts without altering sorted indices", async () => {
    const v1: VideoFile = {
      path: "/videos/2026-10-19/video1.mp4",
      name: "video1.mp4",
      size: 1048576,
      modTime: 1729350000,
      folder: "/videos",
      game: "TestGame",
    };
    const v2: VideoFile = {
      path: "/videos/2026-10-19/video2.mp4",
      name: "video2.mp4",
      size: 2097152,
      modTime: 1729353600,
      folder: "/videos",
      game: "TestGame",
    };
    const group: VideoGroup = {
      label: "October 19, 2026",
      dateKey: "2026-10-19",
      videos: [v1, v2],
    };
    const analysisRows = new Map<string, backend.AnalysisRow>([
      [
        v1.path,
        backend.AnalysisRow.createFrom({
          path: v1.path,
          revision: "r1",
          state: "ready",
          pauseCount: 3,
          pauseMs: 12000,
          hasWaveform: true,
          hasPauses: true,
        }),
      ],
    ]);
    const onOpenVideo = vi.fn();

    const { rerender } = await act(async () =>
      render(
        <VideoGrid
          {...baseProps}
          groups={[group]}
          allVideos={[v1, v2]}
          sortedVideos={[v1, v2]}
          groupMode="date"
          analysisRows={analysisRows}
          onOpenVideo={onOpenVideo}
        />,
      ),
    );

    expect(screen.getByTestId(`video-pill-${v1.name}`)).toHaveAttribute(
      "data-pause-count",
      "3",
    );
    expect(screen.getByTestId(`video-pill-${v2.name}`)).toHaveAttribute(
      "data-pause-count",
      "",
    );

    fireEvent.click(screen.getByTestId(`video-pill-${v2.name}`));
    expect(onOpenVideo).toHaveBeenCalledWith(1, expect.anything());

    // Switch to flat mode
    await act(async () => {
      rerender(
        <VideoGrid
          {...baseProps}
          groups={[group]}
          allVideos={[v1, v2]}
          sortedVideos={[v1, v2]}
          groupMode="none"
          analysisRows={analysisRows}
          onOpenVideo={onOpenVideo}
        />,
      );
    });

    expect(screen.getByTestId(`video-pill-${v1.name}`)).toHaveAttribute(
      "data-pause-count",
      "3",
    );
    expect(screen.getByTestId(`video-pill-${v2.name}`)).toHaveAttribute(
      "data-pause-count",
      "",
    );

    fireEvent.click(screen.getByTestId(`video-pill-${v1.name}`));
    expect(onOpenVideo).toHaveBeenCalledWith(0, expect.anything());
  });
});
