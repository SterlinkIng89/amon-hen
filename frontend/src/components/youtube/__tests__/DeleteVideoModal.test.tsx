import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import DeleteVideoModal from "../DeleteVideoModal";
import { YTVideo } from "../../../types";
import * as appBackend from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  DeleteYouTubeVideo: vi.fn().mockResolvedValue(undefined),
  DeleteYouTubeVideos: vi.fn().mockResolvedValue([["vid-1", "vid-2"], []]),
}));

const mockSingleVideo: YTVideo = {
  id: "vid-single",
  title: "Amazing Match 1v5 Ace",
  description: "Epic clutch moment",
  publishedAt: "2026-02-15T12:00:00Z",
  thumbnailUrl: "https://example.com/single.jpg",
  viewCount: 1500,
  likeCount: 120,
  duration: "04:12",
  privacy: "public",
  localFile: "C:\\Videos\\ace.mp4",
};

const mockBulkVideos: YTVideo[] = [
  mockSingleVideo,
  {
    id: "vid-bulk-2",
    title: "Eco Round Strategy",
    description: "Guide on eco rounds",
    publishedAt: "2026-02-16T15:30:00Z",
    thumbnailUrl: "https://example.com/bulk2.jpg",
    viewCount: 340,
    likeCount: 45,
    duration: "10:00",
    privacy: "unlisted",
  },
];

describe("DeleteVideoModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("single mode: requires acknowledgement checkbox AND typing DELETE to enable confirm button", () => {
    const handleClose = vi.fn();
    const handleDeleted = vi.fn();

    render(
      <DeleteVideoModal
        videos={[mockSingleVideo]}
        onClose={handleClose}
        onDeleted={handleDeleted}
      />,
    );

    expect(screen.getByText("Amazing Match 1v5 Ace")).toBeInTheDocument();
    expect(screen.getByText(/vid-single/)).toBeInTheDocument();

    const deleteBtn = screen.getByRole("button", { name: /^Delete Video$/i });
    expect(deleteBtn).toBeDisabled();

    // Check acknowledgement checkbox
    const ackCheckbox = screen.getByRole("checkbox", {
      name: /I understand this video will be permanently erased/i,
    });
    fireEvent.click(ackCheckbox);
    expect(deleteBtn).toBeDisabled();

    // Type incorrect text
    const textInput = screen.getByPlaceholderText('Type "DELETE" to confirm');
    fireEvent.change(textInput, { target: { value: "del" } });
    expect(deleteBtn).toBeDisabled();

    // Type DELETE
    fireEvent.change(textInput, { target: { value: "DELETE" } });
    expect(deleteBtn).not.toBeDisabled();
  });

  it("single mode: invokes DeleteYouTubeVideo with deleteLocalFile=false by default", async () => {
    const handleClose = vi.fn();
    const handleDeleted = vi.fn();

    render(
      <DeleteVideoModal
        videos={[mockSingleVideo]}
        onClose={handleClose}
        onDeleted={handleDeleted}
      />,
    );

    const ackCheckbox = screen.getByRole("checkbox", {
      name: /I understand this video will be permanently erased/i,
    });
    fireEvent.click(ackCheckbox);

    const textInput = screen.getByPlaceholderText('Type "DELETE" to confirm');
    fireEvent.change(textInput, { target: { value: "DELETE" } });

    const deleteBtn = screen.getByRole("button", { name: /^Delete Video$/i });
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(appBackend.DeleteYouTubeVideo).toHaveBeenCalledWith(
        "vid-single",
        false,
      );
      expect(handleDeleted).toHaveBeenCalledWith(["vid-single"]);
      expect(handleClose).toHaveBeenCalled();
    });
  });

  it("single mode: passes deleteLocalFile=true when local file checkbox is checked", async () => {
    const handleClose = vi.fn();
    const handleDeleted = vi.fn();

    render(
      <DeleteVideoModal
        videos={[mockSingleVideo]}
        onClose={handleClose}
        onDeleted={handleDeleted}
      />,
    );

    const localCheckbox = screen.getByRole("checkbox", {
      name: /Also delete local recording file from disk/i,
    });
    fireEvent.click(localCheckbox);

    const ackCheckbox = screen.getByRole("checkbox", {
      name: /I understand this video will be permanently erased/i,
    });
    fireEvent.click(ackCheckbox);

    const textInput = screen.getByPlaceholderText('Type "DELETE" to confirm');
    fireEvent.change(textInput, { target: { value: "DELETE" } });

    const deleteBtn = screen.getByRole("button", { name: /^Delete Video$/i });
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(appBackend.DeleteYouTubeVideo).toHaveBeenCalledWith(
        "vid-single",
        true,
      );
    });
  });

  it("bulk mode: displays item count, lists all titles, and calls DeleteYouTubeVideos", async () => {
    const handleClose = vi.fn();
    const handleDeleted = vi.fn();

    render(
      <DeleteVideoModal
        videos={mockBulkVideos}
        onClose={handleClose}
        onDeleted={handleDeleted}
      />,
    );

    expect(screen.getByText("Delete 2 Videos from YouTube?")).toBeInTheDocument();
    expect(screen.getByText("Amazing Match 1v5 Ace")).toBeInTheDocument();
    expect(screen.getByText("Eco Round Strategy")).toBeInTheDocument();

    const deleteBtn = screen.getByRole("button", { name: /Delete 2 Videos/i });
    expect(deleteBtn).toBeDisabled();

    // Type DELETE
    const textInput = screen.getByPlaceholderText('Type "DELETE" to confirm');
    fireEvent.change(textInput, { target: { value: "DELETE" } });
    expect(deleteBtn).not.toBeDisabled();

    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(appBackend.DeleteYouTubeVideos).toHaveBeenCalledWith(
        ["vid-single", "vid-bulk-2"],
        false,
      );
      expect(handleDeleted).toHaveBeenCalledWith(["vid-1", "vid-2"]);
      expect(handleClose).toHaveBeenCalled();
    });
  });

  it("handles errors gracefully and displays error message", async () => {
    vi.mocked(appBackend.DeleteYouTubeVideo).mockRejectedValueOnce(
      new Error("Quota exceeded for YouTube API"),
    );

    render(
      <DeleteVideoModal
        videos={[mockSingleVideo]}
        onClose={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const ackCheckbox = screen.getByRole("checkbox", {
      name: /I understand this video will be permanently erased/i,
    });
    fireEvent.click(ackCheckbox);

    const textInput = screen.getByPlaceholderText('Type "DELETE" to confirm');
    fireEvent.change(textInput, { target: { value: "DELETE" } });

    const deleteBtn = screen.getByRole("button", { name: /^Delete Video$/i });
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Quota exceeded for YouTube API/i,
      );
    });
  });

  it("updates deletion summary when toggling local file removal in single and bulk modes", () => {
    const { rerender } = render(
      <DeleteVideoModal
        videos={[mockSingleVideo]}
        onClose={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      /Target: YouTube only\. Local recording copy will be kept\./i,
    );

    const localCheckbox = screen.getByRole("checkbox", {
      name: /Also delete local recording file from disk/i,
    });
    fireEvent.click(localCheckbox);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Target: YouTube and local disk copy/i,
    );

    rerender(
      <DeleteVideoModal
        videos={mockBulkVideos}
        onClose={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      /Target: 2 videos on YouTube and local disk copies/i,
    );

    fireEvent.click(localCheckbox);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Target: 2 videos on YouTube only\. Local recording copies will be kept\./i,
    );
  });

  it("bulk mode: passes deleteLocalFile=true when local file checkbox is checked", async () => {
    render(
      <DeleteVideoModal
        videos={mockBulkVideos}
        onClose={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Also delete local recording file from disk/i,
      }),
    );
    fireEvent.change(screen.getByPlaceholderText('Type "DELETE" to confirm'), {
      target: { value: "DELETE" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Delete 2 Videos/i }));

    await waitFor(() => {
      expect(appBackend.DeleteYouTubeVideos).toHaveBeenCalledWith(
        ["vid-single", "vid-bulk-2"],
        true,
      );
    });
  });

  it("bulk mode: keeps partial errors visible and notifies deleted ids", async () => {
    const handleClose = vi.fn();
    const handleDeleted = vi.fn();
    vi.mocked(appBackend.DeleteYouTubeVideos).mockResolvedValueOnce([
      ["vid-single"],
      ["vid-bulk-2: quota exceeded"],
    ] as unknown as Awaited<ReturnType<typeof appBackend.DeleteYouTubeVideos>>);

    render(
      <DeleteVideoModal
        videos={mockBulkVideos}
        onClose={handleClose}
        onDeleted={handleDeleted}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('Type "DELETE" to confirm'), {
      target: { value: "DELETE" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Delete 2 Videos/i }));

    await waitFor(() => {
      expect(handleDeleted).toHaveBeenCalledWith(["vid-single"]);
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Deleted 1 video\(s\), but encountered 1 error\(s\)/i,
      );
      expect(screen.getByRole("alert")).toHaveTextContent(
        /vid-bulk-2: quota exceeded/i,
      );
    });
    expect(handleClose).not.toHaveBeenCalled();
  });

  it("canceling or pressing Escape does not call delete bindings", () => {
    const handleClose = vi.fn();
    render(
      <DeleteVideoModal
        videos={[mockSingleVideo]}
        onClose={handleClose}
        onDeleted={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(handleClose).toHaveBeenCalledTimes(2);
    expect(appBackend.DeleteYouTubeVideo).not.toHaveBeenCalled();
    expect(appBackend.DeleteYouTubeVideos).not.toHaveBeenCalled();
  });

  it("prevents repeated submissions while deletion is in flight", async () => {
    let resolveDelete: () => void = () => {};
    vi.mocked(appBackend.DeleteYouTubeVideo).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
    );

    render(
      <DeleteVideoModal
        videos={[mockSingleVideo]}
        onClose={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /I understand this video will be permanently erased/i,
      }),
    );
    fireEvent.change(screen.getByPlaceholderText('Type "DELETE" to confirm'), {
      target: { value: "DELETE" },
    });

    const deleteBtn = screen.getByRole("button", { name: /^Delete Video$/i });
    fireEvent.click(deleteBtn);
    fireEvent.click(deleteBtn);

    expect(appBackend.DeleteYouTubeVideo).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /deleting/i })).toBeDisabled();

    resolveDelete();
    await waitFor(() => {
      expect(appBackend.DeleteYouTubeVideo).toHaveBeenCalledTimes(1);
    });
  });

  it("bounds dialog height and preserves deletion eligibility across resize", () => {
    const handleClose = vi.fn();
    const handleDeleted = vi.fn();

    render(
      <DeleteVideoModal
        videos={[mockSingleVideo]}
        onClose={handleClose}
        onDeleted={handleDeleted}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("max-h-full", "max-w-lg", "overflow-hidden");

    const ackCheckbox = screen.getByRole("checkbox", {
      name: /I understand this video will be permanently erased/i,
    });
    const textInput = screen.getByPlaceholderText('Type "DELETE" to confirm');
    const deleteBtn = screen.getByRole("button", { name: /^Delete Video$/i });

    expect(deleteBtn).toBeDisabled();
    fireEvent.click(ackCheckbox);
    fireEvent.change(textInput, { target: { value: "DEL" } });
    expect(deleteBtn).toBeDisabled();

    fireEvent(window, new Event("resize"));
    expect(ackCheckbox).toBeChecked();
    expect(textInput).toHaveValue("DEL");
    expect(deleteBtn).toBeDisabled();
    expect(appBackend.DeleteYouTubeVideo).not.toHaveBeenCalled();
    expect(appBackend.DeleteYouTubeVideos).not.toHaveBeenCalled();
    expect(handleClose).not.toHaveBeenCalled();
    expect(handleDeleted).not.toHaveBeenCalled();

    fireEvent.change(textInput, { target: { value: "DELETE" } });
    fireEvent(window, new Event("resize"));
    expect(deleteBtn).not.toBeDisabled();
    expect(appBackend.DeleteYouTubeVideo).not.toHaveBeenCalled();
  });
});
