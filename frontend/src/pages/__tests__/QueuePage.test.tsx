import React, { useState } from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import QueuePage from "../QueuePage";
import { QueueItem } from "../../components/youtube/UploadQueue";
import type { QueueRowProps } from "../../components/youtube/QueueRow";
import {
  resetProcessingQueueStore,
  useProcessingQueueStore,
} from "../../store/processingQueueStore";

const mockResumeUpload = vi.fn().mockResolvedValue(undefined);
const mockDiscardUploadSession = vi.fn().mockResolvedValue(undefined);
const mockCancelUpload = vi.fn().mockResolvedValue(undefined);

const capturedRowProps = new Map<string, QueueRowProps>();

vi.mock("../../../wailsjs/go/backend/App", () => ({
  ResumeUpload: (...args: unknown[]) => mockResumeUpload(...args),
  DiscardUploadSession: (...args: unknown[]) => mockDiscardUploadSession(...args),
  CancelUpload: (...args: unknown[]) => mockCancelUpload(...args),
}));

vi.mock("../../components/youtube/QueueRow", async () => {
  const actual = await vi.importActual<
    typeof import("../../components/youtube/QueueRow")
  >("../../components/youtube/QueueRow");
  return {
    ...actual,
    QueueRow: (props: QueueRowProps) => {
      capturedRowProps.set(props.item.id, props);
      return <actual.QueueRow {...props} />;
    },
  };
});

describe("QueuePage - Resumable Uploads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps.clear();
  });

  const interruptedItem: QueueItem = {
    id: "session-1",
    videoPath: "C:/videos/epic_gameplay.mp4",
    videoName: "epic_gameplay.mp4",
    size: 104857600,
    title: "Epic Gameplay Part 1",
    description: "Cool description",
    privacy: "unlisted",
    status: "interrupted",
    progress: 42,
    resumable: true,
    resumedFrom: 44040192,
  };

  it("renders interrupted status and resume/discard controls", () => {
    const handleUpdateQueue = vi.fn();
    render(
      <QueuePage
        queue={[interruptedItem]}
        running={false}
        onUpdateQueue={handleUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />
    );

    expect(screen.getByText("Epic Gameplay Part 1")).toBeInTheDocument();
    expect(screen.getAllByText(/interrupted/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/42%/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /resume/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /discard/i })).toBeInTheDocument();
  });

  it("calls ResumeUpload and updates status when clicking Resume", async () => {
    const handleUpdateQueue = vi.fn();
    render(
      <QueuePage
        queue={[interruptedItem]}
        running={false}
        onUpdateQueue={handleUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />
    );

    const resumeBtn = screen.getByRole("button", { name: /resume/i });
    fireEvent.click(resumeBtn);

    expect(mockResumeUpload).toHaveBeenCalledWith("C:/videos/epic_gameplay.mp4");
    expect(handleUpdateQueue).toHaveBeenCalled();
  });

  it("calls DiscardUploadSession and removes item when clicking Discard", async () => {
    const handleUpdateQueue = vi.fn();
    render(
      <QueuePage
        queue={[interruptedItem]}
        running={false}
        onUpdateQueue={handleUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />
    );

    const discardBtn = screen.getByRole("button", { name: /discard/i });
    fireEvent.click(discardBtn);

    expect(mockDiscardUploadSession).toHaveBeenCalledWith("C:/videos/epic_gameplay.mp4");
    await vi.waitFor(() => {
      expect(handleUpdateQueue).toHaveBeenCalledWith([]);
    });
  });
});

function makeItem(
  id: string,
  status: QueueItem["status"] = "pending",
  overrides: Partial<QueueItem> = {},
): QueueItem {
  return {
    id,
    videoPath: `C:/videos/${id}.mp4`,
    videoName: `${id}.mp4`,
    size: 1024,
    title: `Title ${id}`,
    description: `Desc ${id}`,
    privacy: "unlisted",
    status,
    progress: 0,
    ...overrides,
  };
}

function StatefulQueuePage({
  initialQueue,
  onStart = vi.fn(),
  onSetRunning = vi.fn(),
  onUpdateSpy,
}: {
  initialQueue: QueueItem[];
  onStart?: () => void;
  onSetRunning?: (r: boolean) => void;
  onUpdateSpy?: (queue: QueueItem[]) => void;
}) {
  const [queue, setQueue] = useState(initialQueue);
  return (
    <QueuePage
      queue={queue}
      running={false}
      onUpdateQueue={(next) => {
        onUpdateSpy?.(next);
        setQueue(next);
      }}
      onSetRunning={onSetRunning}
      onStart={onStart}
    />
  );
}

function getIds(items: QueueItem[]): string[] {
  return items.map((item) => item.id);
}

describe("QueuePage - Pending Reorder Undo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps.clear();
  });

  it("restores pending order once after drag reorder and removes undo", () => {
    const onUpdateSpy = vi.fn();
    render(
      <StatefulQueuePage
        initialQueue={[
          makeItem("u1", "uploading", { progress: 30 }),
          makeItem("p1"),
          makeItem("p2"),
          makeItem("p3"),
        ]}
        onUpdateSpy={onUpdateSpy}
      />,
    );

    expect(screen.queryByRole("button", { name: /^undo$/i })).not.toBeInTheDocument();

    const p1Card = screen.getByText("Title p1").closest('[draggable="true"]')!;
    const p3Card = screen.getByText("Title p3").closest('[draggable="true"]')!;
    fireEvent.dragStart(p1Card);
    fireEvent.dragOver(p3Card);
    fireEvent.drop(p3Card);

    expect(getIds(onUpdateSpy.mock.calls[0][0])).toEqual(["u1", "p2", "p3", "p1"]);

    const undoBtn = screen.getByRole("button", { name: /^undo$/i });
    fireEvent.click(undoBtn);

    expect(getIds(onUpdateSpy.mock.calls[1][0])).toEqual(["u1", "p1", "p2", "p3"]);
    expect(screen.queryByRole("button", { name: /^undo$/i })).not.toBeInTheDocument();
  });

  it("restores pending order once after move up and move down", () => {
    const onUpdateSpy = vi.fn();
    render(
      <StatefulQueuePage
        initialQueue={[makeItem("p1"), makeItem("p2"), makeItem("p3")]}
        onUpdateSpy={onUpdateSpy}
      />,
    );

    act(() => {
      capturedRowProps.get("p2")!.onMoveUp(1);
    });
    expect(getIds(onUpdateSpy.mock.calls[0][0])).toEqual(["p2", "p1", "p3"]);

    fireEvent.click(screen.getByRole("button", { name: /^undo$/i }));
    expect(getIds(onUpdateSpy.mock.calls[1][0])).toEqual(["p1", "p2", "p3"]);
    expect(screen.queryByRole("button", { name: /^undo$/i })).not.toBeInTheDocument();

    act(() => {
      capturedRowProps.get("p1")!.onMoveDown(0);
    });
    expect(getIds(onUpdateSpy.mock.calls[2][0])).toEqual(["p2", "p1", "p3"]);

    fireEvent.click(screen.getByRole("button", { name: /^undo$/i }));
    expect(getIds(onUpdateSpy.mock.calls[3][0])).toEqual(["p1", "p2", "p3"]);
  });

  it("keeps only the most recent reorder in undo history", () => {
    const onUpdateSpy = vi.fn();
    render(
      <StatefulQueuePage
        initialQueue={[makeItem("p1"), makeItem("p2"), makeItem("p3")]}
        onUpdateSpy={onUpdateSpy}
      />,
    );

    act(() => {
      capturedRowProps.get("p2")!.onMoveUp(1);
    });
    act(() => {
      capturedRowProps.get("p3")!.onMoveUp(2);
    });

    fireEvent.click(screen.getByRole("button", { name: /^undo$/i }));
    expect(getIds(onUpdateSpy.mock.calls[2][0])).toEqual(["p2", "p1", "p3"]);
    expect(screen.queryByRole("button", { name: /^undo$/i })).not.toBeInTheDocument();
  });

  it("does not create an undo action for no-op moves", () => {
    const onUpdateSpy = vi.fn();
    render(
      <StatefulQueuePage
        initialQueue={[makeItem("u1", "uploading"), makeItem("p1"), makeItem("p2")]}
        onUpdateSpy={onUpdateSpy}
      />,
    );

    // Move first item up
    act(() => {
      capturedRowProps.get("u1")!.onMoveUp(0);
    });
    // Move last item down
    act(() => {
      capturedRowProps.get("p2")!.onMoveDown(2);
    });
    // Swap pending p1 with non-pending u1 (pending order stays p1, p2)
    act(() => {
      capturedRowProps.get("p1")!.onMoveUp(1);
    });
    // Drop onto self
    const p1Card = screen.getByText("Title p1").closest('[draggable="true"]')!;
    fireEvent.dragStart(p1Card);
    fireEvent.dragOver(p1Card);
    fireEvent.drop(p1Card);

    expect(onUpdateSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /^undo$/i })).not.toBeInTheDocument();
  });

  it("invalidates undo when pending membership changes or an item starts uploading", () => {
    const baseQueue = [
      makeItem("p1"),
      makeItem("p2"),
      makeItem("p3"),
    ];
    const onUpdateQueue = vi.fn<(queue: QueueItem[]) => void>();
    const { rerender } = render(
      <QueuePage
        queue={baseQueue}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    act(() => {
      capturedRowProps.get("p2")!.onMoveUp(1);
    });
    const reordered = onUpdateQueue.mock.calls[0][0];
    rerender(
      <QueuePage
        queue={reordered}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /^undo$/i })).toBeInTheDocument();

    rerender(
      <QueuePage
        queue={[...reordered, makeItem("p4")]}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /^undo$/i })).not.toBeInTheDocument();

    act(() => {
      capturedRowProps.get("p1")!.onMoveUp(1);
    });
    const reordered2 = onUpdateQueue.mock.calls[1][0];
    rerender(
      <QueuePage
        queue={reordered2}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /^undo$/i })).toBeInTheDocument();

    rerender(
      <QueuePage
        queue={reordered2.filter((i) => i.id !== "p3")}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /^undo$/i })).not.toBeInTheDocument();

    act(() => {
      capturedRowProps.get("p2")!.onMoveUp(1);
    });
    const reordered3 = onUpdateQueue.mock.calls[2][0];
    rerender(
      <QueuePage
        queue={reordered3}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /^undo$/i })).toBeInTheDocument();

    rerender(
      <QueuePage
        queue={reordered3.map((i) =>
          i.id === "p2" ? { ...i, status: "uploading" as const } : i,
        )}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /^undo$/i })).not.toBeInTheDocument();
  });

  it("keeps edited metadata and upload progress current and non-pending rows fixed", () => {
    const initialQueue = [
      makeItem("u1", "uploading", { progress: 15 }),
      makeItem("p1", "pending", { title: "Original p1" }),
      makeItem("d1", "done"),
      makeItem("p2", "pending", { title: "Original p2" }),
    ];
    const onUpdateQueue = vi.fn<(queue: QueueItem[]) => void>();
    const { rerender } = render(
      <QueuePage
        queue={initialQueue}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    const p1Card = screen.getByText("Original p1").closest('[draggable="true"]')!;
    const p2Card = screen.getByText("Original p2").closest('[draggable="true"]')!;
    fireEvent.dragStart(p1Card);
    fireEvent.dragOver(p2Card);
    fireEvent.drop(p2Card);

    const reordered = onUpdateQueue.mock.calls[0][0];
    expect(getIds(reordered)).toEqual(["u1", "d1", "p2", "p1"]);

    const updatedQueue = reordered.map((item) => {
      if (item.id === "u1") return { ...item, progress: 78, uploadSpeed: 512 };
      if (item.id === "p1") return { ...item, title: "Edited p1" };
      return item;
    });
    rerender(
      <QueuePage
        queue={updatedQueue}
        running={false}
        onUpdateQueue={onUpdateQueue}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    const undoBtn = screen.getByRole("button", { name: /^undo$/i });
    expect(undoBtn).toBeInTheDocument();
    fireEvent.click(undoBtn);

    const restored = onUpdateQueue.mock.calls[1][0];
    expect(getIds(restored)).toEqual(["u1", "d1", "p1", "p2"]);
    expect(restored[0].progress).toBe(78);
    expect(restored[0].uploadSpeed).toBe(512);
    expect(restored[1].id).toBe("d1");
    expect(restored[1].status).toBe("done");
    expect(restored[2].title).toBe("Edited p1");
    expect(restored[3].id).toBe("p2");
  });

  it("renders a focusable undo button and triggers no network or upload calls", () => {
    const onStart = vi.fn();
    const onSetRunning = vi.fn();
    const onUpdateSpy = vi.fn();
    render(
      <StatefulQueuePage
        initialQueue={[makeItem("p1"), makeItem("p2")]}
        onStart={onStart}
        onSetRunning={onSetRunning}
        onUpdateSpy={onUpdateSpy}
      />,
    );

    act(() => {
      capturedRowProps.get("p2")!.onMoveUp(1);
    });

    const undoBtn = screen.getByRole("button", { name: /^undo$/i });
    expect(undoBtn).toHaveAttribute("type", "button");
    undoBtn.focus();
    expect(undoBtn).toHaveFocus();

    fireEvent.click(undoBtn);

    expect(mockCancelUpload).not.toHaveBeenCalled();
    expect(mockResumeUpload).not.toHaveBeenCalled();
    expect(mockDiscardUploadSession).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
    expect(onSetRunning).not.toHaveBeenCalled();
  });
});

describe("QueuePage - States, Controls, and Filtered Indexing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps.clear();
  });

  it("renders a clear empty state explaining how to add the first upload", () => {
    render(
      <QueuePage
        queue={[]}
        running={false}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    expect(screen.getByText("Queue is empty")).toBeInTheDocument();
    expect(
      screen.getByText(/add your first upload/i),
    ).toBeInTheDocument();
  });

  it("shows header progress bar, totals with dash separators, and pause control while running", () => {
    const onSetRunning = vi.fn();
    render(
      <QueuePage
        queue={[
          makeItem("d1", "done", { progress: 100 }),
          makeItem("u1", "uploading", { progress: 0, uploadSpeed: 2048 }),
          makeItem("e1", "error", { error: "Network dropped" }),
        ]}
        running={true}
        onUpdateQueue={vi.fn()}
        onSetRunning={onSetRunning}
        onStart={vi.fn()}
      />,
    );

    expect(screen.getByRole("progressbar", { name: /overall upload progress/i })).toBeInTheDocument();
    expect(screen.getByText(/1 uploading - 1 done - 1 failed/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /pause/i }));
    expect(onSetRunning).toHaveBeenCalledWith(false);
  });

  it("passes the unfiltered queue index to rows across all state sections", () => {
    render(
      <QueuePage
        queue={[
          makeItem("d1", "done"),
          makeItem("u1", "uploading", { progress: 25 }),
          makeItem("p1", "pending"),
          makeItem("i1", "interrupted", { progress: 50 }),
          makeItem("e1", "error", { error: "Boom" }),
        ]}
        running={false}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    expect(capturedRowProps.get("d1")?.index).toBe(0);
    expect(capturedRowProps.get("u1")?.index).toBe(1);
    expect(capturedRowProps.get("p1")?.index).toBe(2);
    expect(capturedRowProps.get("i1")?.index).toBe(3);
    expect(capturedRowProps.get("e1")?.index).toBe(4);
  });

  it("retries failed row and clears only done/failed rows", () => {
    const onUpdateSpy = vi.fn<(queue: QueueItem[]) => void>();
    render(
      <StatefulQueuePage
        initialQueue={[
          makeItem("p1", "pending"),
          makeItem("d1", "done", { progress: 100 }),
          makeItem("e1", "error", { progress: 40, error: "Timeout" }),
        ]}
        onUpdateSpy={onUpdateSpy}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /retry upload/i }));
    const afterRetry = onUpdateSpy.mock.calls[0][0];
    expect(afterRetry.find((i) => i.id === "e1")).toMatchObject({
      status: "pending",
      progress: 0,
      error: undefined,
    });

    fireEvent.click(screen.getByRole("button", { name: /clear done/i }));
    const afterClear = onUpdateSpy.mock.calls[1][0];
    expect(getIds(afterClear)).toEqual(["p1", "e1"]);
  });
});

describe("QueuePage - Shared Frame Alignment & Scrollbar Compensation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps.clear();
  });

  it("aligns header, progress bar, and queue sections in one shared responsive desktop frame", () => {
    const { container } = render(
      <QueuePage
        queue={[
          makeItem("u1", "uploading", { progress: 45, uploadSpeed: 2048 }),
          makeItem("i1", "interrupted", { progress: 30 }),
          makeItem("p1", "pending"),
          makeItem("d1", "done", { progress: 100 }),
          makeItem("e1", "error", { error: "Upload timeout" }),
        ]}
        running={true}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    const header = container.querySelector("header");
    expect(header).toBeInTheDocument();

    const headerFrame = header?.querySelector(".desktop-frame");
    expect(headerFrame).toBeInTheDocument();

    const listFrame = container.querySelector(
      ".desktop-frame.overflow-y-auto",
    );
    expect(listFrame).toBeInTheDocument();
    expect(listFrame).toHaveClass("[scrollbar-gutter:stable]", "overflow-x-hidden");

    const headerInner = headerFrame?.firstElementChild;
    const listInner = listFrame?.firstElementChild;
    expect(headerInner).toHaveClass(
      "max-w-[1440px]",
      "min-[2200px]:max-w-[1920px]",
      "mx-auto",
      "w-full",
      "min-w-0",
    );
    expect(listInner).toHaveClass(
      "max-w-[1440px]",
      "min-[2200px]:max-w-[1920px]",
      "mx-auto",
      "w-full",
      "min-w-0",
    );
    expect(listInner).not.toHaveClass("max-w-3xl", "max-w-4xl");
  });

  it("uses the shared responsive frame for the empty state", () => {
    const { container } = render(
      <QueuePage
        queue={[]}
        running={false}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    const listFrame = container.querySelector(".desktop-frame.overflow-y-auto");
    expect(listFrame?.firstElementChild).toHaveClass(
      "max-w-[1440px]",
      "min-[2200px]:max-w-[1920px]",
      "mx-auto",
      "w-full",
    );
  });

  it("compensates header paddingRight when the list scroll container has a scrollbar", () => {
    const offsetWidthSpy = vi
      .spyOn(HTMLElement.prototype, "offsetWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("overflow-y-auto") ? 1200 : 0;
      });
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("overflow-y-auto") ? 1194 : 0;
      });

    try {
      const { container } = render(
        <QueuePage
          queue={[makeItem("p1", "pending")]}
          running={false}
          onUpdateQueue={vi.fn()}
          onSetRunning={vi.fn()}
          onStart={vi.fn()}
        />,
      );

      const header = container.querySelector("header");
      expect(header).toHaveStyle({ paddingRight: "6px" });
    } finally {
      offsetWidthSpy.mockRestore();
      clientWidthSpy.mockRestore();
    }
  });
});

describe("QueuePage - Upload Start Modes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps.clear();
  });

  it("shows sequential preview, waiting order numbers, Next marker, and switches to all-at-once mode", () => {
    render(
      <StatefulQueuePage
        initialQueue={[
          makeItem("a", "pending", { title: "A" }),
          makeItem("b", "pending", { title: "B" }),
          makeItem("c", "pending", { title: "C" }),
          makeItem("d", "pending", { title: "D" }),
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: "One at a time" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Start queue" }),
    ).toBeEnabled();
    expect(screen.getByTestId("queue-mode-preview")).toHaveTextContent(
      "A starts first. B is next. The queue advances automatically.",
    );

    expect(capturedRowProps.get("a")?.pendingPosition).toBe(1);
    expect(capturedRowProps.get("a")?.isNext).toBe(true);
    expect(capturedRowProps.get("b")?.pendingPosition).toBe(2);
    expect(capturedRowProps.get("b")?.isNext).toBe(false);
    expect(capturedRowProps.get("c")?.pendingPosition).toBe(3);
    expect(capturedRowProps.get("d")?.pendingPosition).toBe(4);
    expect(screen.getAllByText("Next")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "All at once" }));
    expect(
      screen.getByRole("button", { name: "All at once" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Start all 4" }),
    ).toBeEnabled();
    expect(screen.getByTestId("queue-mode-preview")).toHaveTextContent(
      "4 uploads will start together and share bandwidth. They may finish in any order.",
    );
    expect(screen.queryByText("Next")).not.toBeInTheDocument();
  });

  it("updates preview and Next marker when reordering while an upload is active and restores on Undo", () => {
    render(
      <StatefulQueuePage
        initialQueue={[
          makeItem("a", "uploading", { title: "A", progress: 25 }),
          makeItem("b", "pending", { title: "B" }),
          makeItem("c", "pending", { title: "C" }),
          makeItem("d", "pending", { title: "D" }),
        ]}
      />,
    );

    expect(screen.getByTestId("queue-mode-preview")).toHaveTextContent(
      "On resume, waits for 1 active transfer to finish, then starts B.",
    );
    expect(capturedRowProps.get("b")?.isNext).toBe(true);

    act(() => {
      capturedRowProps.get("c")!.onMoveUp(2);
    });

    expect(screen.getByTestId("queue-mode-preview")).toHaveTextContent(
      "On resume, waits for 1 active transfer to finish, then starts C.",
    );
    expect(capturedRowProps.get("c")?.isNext).toBe(true);
    expect(capturedRowProps.get("c")?.pendingPosition).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: /^undo$/i }));
    expect(screen.getByTestId("queue-mode-preview")).toHaveTextContent(
      "On resume, waits for 1 active transfer to finish, then starts B.",
    );
    expect(capturedRowProps.get("b")?.isNext).toBe(true);
  });

  it("disables start button when no pending videos exist", () => {
    render(
      <QueuePage
        queue={[makeItem("d1", "done", { progress: 100 })]}
        running={false}
        mode="sequential"
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Start queue" })).toBeDisabled();
  });

  it("shows running mode status, active/waiting counts, and Pause queue explanation", () => {
    const onSetRunning = vi.fn();
    render(
      <QueuePage
        queue={[
          makeItem("a", "uploading", { title: "A", progress: 40 }),
          makeItem("b", "pending", { title: "B" }),
          makeItem("c", "pending", { title: "C" }),
          makeItem("d", "pending", { title: "D" }),
        ]}
        running={true}
        mode="sequential"
        onUpdateQueue={vi.fn()}
        onSetRunning={onSetRunning}
        onStart={vi.fn()}
      />,
    );

    expect(screen.getByTestId("queue-running-status")).toHaveTextContent(
      "One at a time - 1 active - 3 waiting",
    );
    expect(
      screen.getByText(/Pausing stops new starts\. Current transfers continue\./i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "One at a time" }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Pause queue" }));
    expect(onSetRunning).toHaveBeenCalledWith(false);
  });
});

describe("QueuePage - Batch Progress", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps.clear();
  });

  it("renders 0% for a zero-byte uploading start and never treats zero as 100%", () => {
    render(
      <QueuePage
        queue={[
          makeItem("u1", "uploading", { size: 100, progress: 0, bytesUploaded: 0, totalBytes: 100 }),
          makeItem("u2", "uploading", { size: 100, progress: 0, bytesUploaded: 0, totalBytes: 100 }),
        ]}
        batchProgress={{ kind: "active", percent: 0 }}
        running={true}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    const progressbar = screen.getByRole("progressbar", { name: /overall upload progress/i });
    expect(progressbar).toHaveAttribute("aria-valuenow", "0");
    expect(progressbar.firstElementChild).toHaveStyle({ width: "0%" });
    expect(progressbar.parentElement).toHaveTextContent("0%");
  });

  it("uses the provided batchProgress integer for width, aria-valuenow, and text through slot transition", () => {
    const { rerender } = render(
      <QueuePage
        queue={[
          makeItem("a", "uploading", { size: 100, progress: 60 }),
          makeItem("b", "uploading", { size: 100, progress: 60 }),
          makeItem("c", "uploading", { size: 100, progress: 90 }),
          makeItem("d", "pending", { size: 100, progress: 0 }),
        ]}
        batchProgress={{ kind: "active", percent: 52 }}
        running={true}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    let progressbar = screen.getByRole("progressbar", { name: /overall upload progress/i });
    expect(progressbar).toHaveAttribute("aria-valuenow", "52");
    expect(progressbar.firstElementChild).toHaveStyle({ width: "52%" });
    expect(screen.getByText("52%")).toBeInTheDocument();

    rerender(
      <QueuePage
        queue={[
          makeItem("a", "uploading", { size: 100, progress: 60 }),
          makeItem("b", "uploading", { size: 100, progress: 60 }),
          makeItem("c", "done", { size: 100, progress: 100 }),
          makeItem("d", "uploading", { size: 100, progress: 0 }),
        ]}
        batchProgress={{ kind: "active", percent: 55 }}
        running={true}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    progressbar = screen.getByRole("progressbar", { name: /overall upload progress/i });
    expect(progressbar).toHaveAttribute("aria-valuenow", "55");
    expect(progressbar.firstElementChild).toHaveStyle({ width: "55%" });
    expect(screen.getByText("55%")).toBeInTheDocument();
  });

  it("defaults to 0% when batchProgress prop is omitted", () => {
    render(
      <QueuePage
        queue={[
          makeItem("d1", "done", { progress: 100 }),
          makeItem("u1", "uploading", { progress: 0 }),
        ]}
        running={true}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    const progressbar = screen.getByRole("progressbar", { name: /overall upload progress/i });
    expect(progressbar).toHaveAttribute("aria-valuenow", "0");
    expect(progressbar.firstElementChild).toHaveStyle({ width: "0%" });
  });
});

describe("QueuePage - Uploads and Processing Tabs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps.clear();
    resetProcessingQueueStore();
  });

  it("defaults to Uploads tab, displays accurate tab counts, and switches to Processing panel", () => {
    useProcessingQueueStore.getState().setEditItems([
      {
        jobId: "edit-active",
        path: "C:/videos/cut.mp4",
        fileName: "cut.mp4",
        revision: "rev-1",
        mode: "fast",
        status: "running",
        stage: "render",
        percent: 48,
        etaSeconds: 20,
        cancellable: true,
        enqueuedAt: 1000,
      },
      {
        jobId: "edit-done",
        path: "C:/videos/old.mp4",
        fileName: "old.mp4",
        revision: "rev-2",
        mode: "precise",
        status: "done",
        stage: "done",
        percent: 100,
        cancellable: false,
        enqueuedAt: 900,
      },
    ]);
    useProcessingQueueStore.getState().setAnalysisItems([
      {
        path: "C:/videos/scan.mp4",
        revision: "rev-3",
        state: "queued",
        percent: 0,
        manual: true,
      },
    ]);

    render(
      <QueuePage
        queue={[makeItem("u1", "pending")]}
        running={false}
        onUpdateQueue={vi.fn()}
        onSetRunning={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    const uploadsTab = screen.getByRole("tab", { name: /uploads/i });
    const processingTab = screen.getByRole("tab", { name: /processing/i });
    expect(uploadsTab).toHaveAttribute("aria-selected", "true");
    expect(uploadsTab).toHaveTextContent("1");
    expect(processingTab).toHaveAttribute("aria-selected", "false");
    expect(processingTab).toHaveTextContent("2");
    expect(screen.getByText("Title u1")).toBeInTheDocument();

    fireEvent.click(processingTab);
    expect(processingTab).toHaveAttribute("aria-selected", "true");
    expect(uploadsTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("cut.mp4")).toBeInTheDocument();
    expect(screen.getByText("Rendering")).toBeInTheDocument();
    expect(screen.getByText("~20s left")).toBeInTheDocument();
    expect(screen.getByText("scan.mp4")).toBeInTheDocument();
    expect(screen.queryByText("Title u1")).not.toBeInTheDocument();

    fireEvent.click(uploadsTab);
    expect(uploadsTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Title u1")).toBeInTheDocument();
  });
});
