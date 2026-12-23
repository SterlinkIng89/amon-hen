import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import ChannelBulkEditModal from "../ChannelBulkEditModal";
import { YTVideo } from "../../../types";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UpdateYouTubeVideoMetadata: vi.fn().mockResolvedValue(undefined),
}));

const mockVideos: YTVideo[] = [
  {
    id: "vid-1",
    title: "Dark Souls VOD 01",
    description: "First stream session",
    publishedAt: "2026-01-01T00:00:00Z",
    thumbnailUrl: "",
    viewCount: 10,
    likeCount: 2,
    duration: "1:00:00",
    privacy: "public",
  },
  {
    id: "vid-2",
    title: "Dark Souls VOD 02",
    description: "Second stream session",
    publishedAt: "2026-01-02T00:00:00Z",
    thumbnailUrl: "",
    viewCount: 15,
    likeCount: 3,
    duration: "1:15:00",
    privacy: "unlisted",
  },
];

describe("ChannelBulkEditModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when open is false", () => {
    const { container } = render(
      <ChannelBulkEditModal
        open={false}
        selectedVideos={mockVideos}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders modal header with count of selected videos and disables apply when unchanged", () => {
    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={mockVideos}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );
    expect(screen.getByText(/bulk edit 2 videos/i)).toBeInTheDocument();
    expect(screen.getAllByText(/0 of 2 videos/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /apply changes/i })).toBeDisabled();
  });

  it("shows live title preview with find and replace and affected count", async () => {
    const { UpdateYouTubeVideoMetadata } = await import(
      "../../../../wailsjs/go/backend/App"
    );

    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={mockVideos}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    const findInput = screen.getByLabelText(/^find$/i);
    const replaceInput = screen.getByLabelText(/replace with/i);

    fireEvent.change(findInput, { target: { value: "VOD" } });
    fireEvent.change(replaceInput, { target: { value: "Part" } });

    expect(screen.getByText("Dark Souls Part 01")).toBeInTheDocument();
    expect(screen.getByText("Dark Souls Part 02")).toBeInTheDocument();
    expect(screen.getAllByText(/2 of 2 videos/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /apply changes/i })).toBeEnabled();
    expect(UpdateYouTubeVideoMetadata).not.toHaveBeenCalled();
  });

  it("respects case-insensitive matching toggle and marks unchanged titles", () => {
    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={mockVideos}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    const findInput = screen.getByLabelText(/^find$/i);
    const replaceInput = screen.getByLabelText(/replace with/i);
    const matchCaseCheckbox = screen.getByLabelText(/match case/i);

    fireEvent.change(findInput, { target: { value: "vod" } });
    fireEvent.change(replaceInput, { target: { value: "Episode" } });
    expect(screen.getByText("Dark Souls Episode 01")).toBeInTheDocument();

    fireEvent.click(matchCaseCheckbox);
    expect(screen.queryByText("Dark Souls Episode 01")).not.toBeInTheDocument();
    expect(screen.getByText("Dark Souls VOD 01")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /apply changes/i })).toBeDisabled();
  });

  it("previews description append and replace before and after values", async () => {
    const { UpdateYouTubeVideoMetadata } = await import(
      "../../../../wailsjs/go/backend/App"
    );

    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={mockVideos}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    // Append mode with whitespace keeps apply disabled
    fireEvent.click(screen.getByLabelText(/append to description/i));
    const descInput = screen.getByPlaceholderText(/description text/i);
    fireEvent.change(descInput, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: /apply changes/i })).toBeDisabled();

    // Append mode with content shows before and after
    fireEvent.change(descInput, { target: { value: "Links in bio" } });
    const firstCard = screen.getByTestId("preview-item-vid-1");
    expect(within(firstCard).getByText("First stream session")).toBeInTheDocument();
    expect(
      within(firstCard).getByText("First stream session\n\nLinks in bio", {
        normalizer: (text) => text,
      }),
    ).toBeInTheDocument();

    // Replace mode shows replacement text
    fireEvent.click(screen.getByLabelText(/replace description/i));
    fireEvent.change(descInput, { target: { value: "Brand new description" } });
    expect(
      within(firstCard).getByText("Brand new description"),
    ).toBeInTheDocument();
    expect(UpdateYouTubeVideoMetadata).not.toHaveBeenCalled();
  });

  it("allows expanding and collapsing long descriptions in the preview", () => {
    const longDescription =
      "Line one of a very long video description that exceeds the preview threshold easily for testing expansion behavior.\nLine two with additional details.";
    const longVideos: YTVideo[] = [
      {
        ...mockVideos[0],
        description: longDescription,
      },
    ];

    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={longVideos}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    const toggleButton = screen.getByRole("button", {
      name: /expand description for dark souls vod 01/i,
    });
    expect(toggleButton).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggleButton);
    expect(toggleButton).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("button", {
        name: /collapse description for dark souls vod 01/i,
      }),
    ).toBeInTheDocument();
  });

  it("supports privacy-only private-to-public preview and applies exact values", async () => {
    const { UpdateYouTubeVideoMetadata } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    const onCompleted = vi.fn();

    const privateVideos: YTVideo[] = [
      { ...mockVideos[0], privacy: "private" },
      { ...mockVideos[1], privacy: "public" },
    ];

    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={privateVideos}
        onClose={vi.fn()}
        onCompleted={onCompleted}
      />,
    );

    fireEvent.change(screen.getByLabelText(/visibility \/ privacy/i), {
      target: { value: "public" },
    });

    // Only the private video is affected
    expect(screen.getAllByText(/1 of 2 videos/i).length).toBeGreaterThan(0);

    const firstCard = screen.getByTestId("preview-item-vid-1");
    expect(within(firstCard).getByText("Private")).toBeInTheDocument();
    expect(within(firstCard).getByText("Public")).toBeInTheDocument();

    const secondCard = screen.getByTestId("preview-item-vid-2");
    expect(within(secondCard).getAllByText("Unchanged").length).toBe(3);

    expect(UpdateYouTubeVideoMetadata).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /apply changes/i }));

    await waitFor(() => {
      expect(UpdateYouTubeVideoMetadata).toHaveBeenCalledTimes(2);
      expect(UpdateYouTubeVideoMetadata).toHaveBeenNthCalledWith(
        1,
        "vid-1",
        "Dark Souls VOD 01",
        "First stream session",
        "public",
      );
      expect(UpdateYouTubeVideoMetadata).toHaveBeenNthCalledWith(
        2,
        "vid-2",
        "Dark Souls VOD 02",
        "Second stream session",
        "public",
      );
      expect(onCompleted).toHaveBeenCalledTimes(1);
    });
  });

  it("applies changes and calls UpdateYouTubeVideoMetadata with updated metadata", async () => {
    const { UpdateYouTubeVideoMetadata } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    const onCompleted = vi.fn();

    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={mockVideos}
        onClose={vi.fn()}
        onCompleted={onCompleted}
      />,
    );

    fireEvent.change(screen.getByLabelText(/^find$/i), {
      target: { value: "VOD" },
    });
    fireEvent.change(screen.getByLabelText(/replace with/i), {
      target: { value: "Ep" },
    });

    fireEvent.change(screen.getByLabelText(/visibility \/ privacy/i), {
      target: { value: "private" },
    });

    fireEvent.click(screen.getByLabelText(/append to description/i));
    fireEvent.change(screen.getByPlaceholderText(/description text/i), {
      target: { value: "Check out links in bio" },
    });

    fireEvent.click(screen.getByRole("button", { name: /apply changes/i }));

    await waitFor(() => {
      expect(UpdateYouTubeVideoMetadata).toHaveBeenCalledTimes(2);
      expect(UpdateYouTubeVideoMetadata).toHaveBeenNthCalledWith(
        1,
        "vid-1",
        "Dark Souls Ep 01",
        "First stream session\n\nCheck out links in bio",
        "private",
      );
      expect(UpdateYouTubeVideoMetadata).toHaveBeenNthCalledWith(
        2,
        "vid-2",
        "Dark Souls Ep 02",
        "Second stream session\n\nCheck out links in bio",
        "private",
      );
      expect(onCompleted).toHaveBeenCalledTimes(1);
    });
  });

  it("renders a scrollable list for large selections and reports partial failure feedback", async () => {
    const { UpdateYouTubeVideoMetadata } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    vi.mocked(UpdateYouTubeVideoMetadata)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Quota exceeded"));

    const largeSelection: YTVideo[] = Array.from({ length: 20 }, (_, i) => ({
      ...mockVideos[0],
      id: `vid-${i + 1}`,
      title: `Session VOD ${i + 1}`,
      description: `Description ${i + 1}`,
    }));
    const onCompleted = vi.fn();

    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={largeSelection}
        onClose={vi.fn()}
        onCompleted={onCompleted}
      />,
    );

    const previewList = screen.getByTestId("bulk-edit-preview-list");
    expect(previewList.className).toContain("overflow-y-auto");
    expect(within(previewList).getAllByRole("article")).toHaveLength(20);

    fireEvent.change(screen.getByLabelText(/visibility \/ privacy/i), {
      target: { value: "private" },
    });
    fireEvent.click(screen.getByRole("button", { name: /apply changes/i }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(
        /updated 1 of 20 videos before an error occurred: quota exceeded/i,
      );
      expect(onCompleted).not.toHaveBeenCalled();
    });
  });

  it("calls onClose without API calls on cancel, close icon, or Escape", async () => {
    const { UpdateYouTubeVideoMetadata } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    const onClose = vi.fn();
    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={mockVideos}
        onClose={onClose}
        onCompleted={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/^find$/i), {
      target: { value: "VOD" },
    });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    fireEvent.click(screen.getByRole("button", { name: /close bulk edit modal/i }));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(3);
    expect(UpdateYouTubeVideoMetadata).not.toHaveBeenCalled();
  });

  it("keeps confirmation visible and only preview scrollable for a 50-item selection", async () => {
    const { UpdateYouTubeVideoMetadata } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    const onClose = vi.fn();
    const onCompleted = vi.fn();
    const fiftyVideos: YTVideo[] = Array.from({ length: 50 }, (_, i) => ({
      ...mockVideos[0],
      id: `vid-50-${i + 1}`,
      title: `Session VOD ${i + 1}`,
      description: `Description ${i + 1}`,
    }));

    render(
      <ChannelBulkEditModal
        open={true}
        selectedVideos={fiftyVideos}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    );

    expect(screen.getByRole("dialog").firstElementChild).toHaveClass(
      "max-h-full",
      "max-w-3xl",
      "overflow-hidden",
    );

    const previewList = screen.getByTestId("bulk-edit-preview-list");
    expect(previewList).toHaveClass("overflow-y-auto", "flex-1", "min-h-0");
    expect(within(previewList).getAllByRole("article")).toHaveLength(50);

    const applyBtn = screen.getByRole("button", { name: /apply changes/i });
    expect(applyBtn).toBeVisible();
    expect(applyBtn).toBeDisabled();

    fireEvent(window, new Event("resize"));
    expect(applyBtn).toBeVisible();
    expect(UpdateYouTubeVideoMetadata).not.toHaveBeenCalled();
    expect(onCompleted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
