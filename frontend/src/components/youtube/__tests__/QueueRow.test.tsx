import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueueRow, type QueueRowProps } from "../QueueRow";
import type { QueueItem } from "../UploadQueue";

vi.mock("../../video/VideoPill", () => ({
  default: ({ video }: { video: { youtubeTitle?: string; name: string } }) => (
    <div data-testid="video-pill">{video.youtubeTitle || video.name}</div>
  ),
}));

function makeItem(overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    id: "row-1",
    videoPath: "C:/videos/sample.mp4",
    videoName: "sample.mp4",
    size: 1024 * 1024 * 10,
    title: "Sample Clip",
    description: "Sample description",
    privacy: "unlisted",
    status: "pending",
    progress: 0,
    ...overrides,
  };
}

function renderRow(
  itemOverrides: Partial<QueueItem> = {},
  propOverrides: Partial<QueueRowProps> = {},
) {
  const props: QueueRowProps = {
    item: makeItem(itemOverrides),
    index: 1,
    total: 3,
    editingId: null,
    draggingId: null,
    dragOverId: null,
    onEdit: vi.fn(),
    onSaveEdit: vi.fn(),
    onRemove: vi.fn(),
    onRetry: vi.fn(),
    onCancel: vi.fn(),
    onResume: vi.fn(),
    onDiscard: vi.fn(),
    onMoveUp: vi.fn(),
    onMoveDown: vi.fn(),
    onDragStart: vi.fn(),
    onDragOver: vi.fn(),
    onDrop: vi.fn(),
    onDragEnd: vi.fn(),
    ...propOverrides,
  };
  return {
    props,
    ...render(<QueueRow {...props} />),
  };
}

describe("QueueRow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders zero progress uploading state with speed, ETA, label, and cancel action", () => {
    const { props } = renderRow({
      status: "uploading",
      progress: 0,
      uploadSpeed: 1024 * 1024,
    });

    expect(screen.getByText("Uploading")).toBeInTheDocument();
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getByText(/\/s$/i)).toBeInTheDocument();
    expect(screen.getByText(/left$/i)).toBeInTheDocument();

    const cancelBtn = screen.getByRole("button", { name: /cancel upload/i });
    fireEvent.click(cancelBtn);
    expect(props.onCancel).toHaveBeenCalledWith("row-1", "C:/videos/sample.mp4");
  });

  it("renders completed state with duration, external view link, and remove button", () => {
    const { props } = renderRow({
      status: "done",
      progress: 100,
      startedAt: 1000,
      completedAt: 66000,
      url: "https://youtube.com/watch?v=abc123",
    });

    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getByText("Uploaded in 1m 5s")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view/i })).toHaveAttribute(
      "href",
      "https://youtube.com/watch?v=abc123",
    );

    fireEvent.click(screen.getByRole("button", { name: /remove item/i }));
    expect(props.onRemove).toHaveBeenCalledWith("row-1");
  });

  it("renders interrupted state with separated Resume and Discard controls", () => {
    const { props } = renderRow({
      status: "interrupted",
      progress: 42,
    });

    expect(screen.getByText("Interrupted")).toBeInTheDocument();
    expect(screen.getByText("42%")).toBeInTheDocument();

    const resumeBtn = screen.getByRole("button", { name: /resume upload/i });
    const discardBtn = screen.getByRole("button", { name: /discard session/i });
    fireEvent.click(resumeBtn);
    fireEvent.click(discardBtn);

    expect(props.onResume).toHaveBeenCalledWith("row-1", "C:/videos/sample.mp4");
    expect(props.onDiscard).toHaveBeenCalledWith("row-1", "C:/videos/sample.mp4");
  });

  it("renders pending state with edit and remove buttons", () => {
    const { props } = renderRow({ status: "pending" });

    expect(screen.getByText("Pending")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /edit metadata/i }));
    expect(props.onEdit).toHaveBeenCalledWith("row-1");

    fireEvent.click(screen.getByRole("button", { name: /remove item/i }));
    expect(props.onRemove).toHaveBeenCalledWith("row-1");
  });

  it("renders failed state with inline alert and working retry/remove buttons", () => {
    const { props } = renderRow({
      status: "error",
      error: "Quota exceeded while uploading video",
    });

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Quota exceeded while uploading video",
    );

    fireEvent.click(screen.getByRole("button", { name: /retry upload/i }));
    expect(props.onRetry).toHaveBeenCalledWith("row-1");

    fireEvent.click(screen.getByRole("button", { name: /remove item/i }));
    expect(props.onRemove).toHaveBeenCalledWith("row-1");
  });

  it("supports keyboard-accessible reorder and inline metadata editing on pending rows", () => {
    const { props, rerender } = renderRow(
      { status: "pending", title: "Very Long Clip Title That Should Never Obscure Any Action Button In The Row" },
      { index: 1, total: 3 },
    );

    expect(screen.getByText("Pending")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /move .* up/i }));
    expect(props.onMoveUp).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: /move .* down/i }));
    expect(props.onMoveDown).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: /edit metadata/i }));
    expect(props.onEdit).toHaveBeenCalledWith("row-1");

    rerender(<QueueRow {...props} editingId="row-1" />);
    const titleInput = screen.getByLabelText("Title");
    fireEvent.change(titleInput, { target: { value: "Updated Title" } });
    fireEvent.click(screen.getByRole("button", { name: "Public" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(props.onSaveEdit).toHaveBeenCalledWith("row-1", {
      title: "Updated Title",
      description: "Sample description",
      privacy: "public",
    });
  });

  it("disables move up on the first item and move down on the last item", () => {
    const { rerender, props } = renderRow({ status: "pending" }, { index: 0, total: 2 });
    expect(screen.getByRole("button", { name: /move .* up/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /move .* down/i })).not.toBeDisabled();

    rerender(<QueueRow {...props} index={1} total={2} />);
    expect(screen.getByRole("button", { name: /move .* up/i })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /move .* down/i })).toBeDisabled();
  });

  it("reserves matching metrics and action grid tracks across all row states", () => {
    const statuses: QueueItem["status"][] = [
      "pending",
      "uploading",
      "interrupted",
      "done",
      "error",
    ];

    for (const status of statuses) {
      const { unmount } = renderRow({
        status,
        progress: status === "uploading" ? 35 : status === "interrupted" ? 50 : 100,
        uploadSpeed: status === "uploading" ? 1024 * 1024 : undefined,
        error: status === "error" ? "Network error" : undefined,
      });

      const metrics = screen.getByTestId("queue-row-metrics");
      const actions = screen.getByTestId("queue-row-actions");
      const gridRow = metrics.parentElement?.parentElement;

      expect(gridRow).toHaveClass(
        "grid",
        "md:grid-cols-[1.5rem_minmax(0,1fr)_12rem_12rem]",
      );
      expect(metrics).toHaveClass("md:w-full", "min-w-0");
      expect(actions).toHaveClass("md:w-full", "min-w-0");
      unmount();
    }
  });

  it("keeps inline edit fields constrained within the row width", () => {
    renderRow({ status: "pending" }, { editingId: "row-1" });

    const titleInput = screen.getByLabelText("Title");
    const descriptionInput = screen.getByLabelText("Description");
    expect(titleInput).toHaveClass("w-full", "min-w-0");
    expect(descriptionInput).toHaveClass("w-full", "min-w-0");
  });
});
