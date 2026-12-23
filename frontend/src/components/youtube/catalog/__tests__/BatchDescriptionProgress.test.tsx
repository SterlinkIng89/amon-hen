import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { BatchDescriptionProgress } from "../BatchDescriptionProgress";
import { useAppStore } from "../../../../store/useAppStore";
import * as AppBindings from "../../../../../wailsjs/go/backend/App";
import { backend } from "../../../../../wailsjs/go/models";

vi.mock("../../../../../wailsjs/go/backend/App", () => ({
  UpdateYouTubeVideoMetadata: vi.fn(),
}));

describe("BatchDescriptionProgress", () => {
  const sampleVideos: backend.CatalogVideoDraft[] = [
    backend.CatalogVideoDraft.createFrom({
      videoId: "v1",
      title: "Video 1",
      description: "Default description test",
      episode: 1,
    }),
    backend.CatalogVideoDraft.createFrom({
      videoId: "v2",
      title: "Video 2",
      description: "Custom different description",
      episode: 2,
    }),
    backend.CatalogVideoDraft.createFrom({
      videoId: "v3",
      title: "Video 3",
      description: "",
      episode: 3,
    }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      defaultVideoDescription: "Default description test",
      descriptionBatches: {},
    });
  });

  it("initializes description from defaultVideoDescription in app store", () => {
    render(
      <BatchDescriptionProgress
        playlistId="pl-1"
        videos={sampleVideos}
      />
    );

    const textarea = screen.getByPlaceholderText(/Enter description template to apply/i) as HTMLTextAreaElement;
    expect(textarea.value).toBe("Default description test");
    expect(screen.getByText(/Synced:/i)).toBeInTheDocument();
    expect(screen.getByText(/Needs desc:/i)).toBeInTheDocument();
  });

  it("shows 'Use default config' when description is edited and restores default on click", () => {
    render(
      <BatchDescriptionProgress
        playlistId="pl-1"
        videos={sampleVideos}
      />
    );

    const textarea = screen.getByPlaceholderText(/Enter description template to apply/i) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Modified custom description" } });

    expect(textarea.value).toBe("Modified custom description");
    const useDefaultBtn = screen.getByRole("button", { name: /Use default config/i });
    expect(useDefaultBtn).toBeInTheDocument();

    fireEvent.click(useDefaultBtn);
    expect(textarea.value).toBe("Default description test");
  });

  it("opens confirmation modal when clicking Update unsynced and calls API on confirm", async () => {
    vi.mocked(AppBindings.UpdateYouTubeVideoMetadata).mockResolvedValue(undefined as any);
    const onVideoUpdated = vi.fn();

    render(
      <BatchDescriptionProgress
        playlistId="pl-1"
        videos={sampleVideos}
        onVideoUpdated={onVideoUpdated}
      />
    );

    // v1 is synced, v2 and v3 are unsynced (2 videos)
    const updateUnsyncedBtn = screen.getByRole("button", { name: /Update unsynced/i });
    fireEvent.click(updateUnsyncedBtn);

    // Modal should appear
    expect(screen.getByText(/Confirm Description Update/i)).toBeInTheDocument();
    expect(screen.getByText(/2 videos/i)).toBeInTheDocument();

    // Confirm
    const confirmBtn = screen.getByRole("button", { name: /Apply & update YouTube/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(AppBindings.UpdateYouTubeVideoMetadata).toHaveBeenCalledTimes(2);
    });

    expect(AppBindings.UpdateYouTubeVideoMetadata).toHaveBeenCalledWith("v2", "", "Default description test", "");
    expect(AppBindings.UpdateYouTubeVideoMetadata).toHaveBeenCalledWith("v3", "", "Default description test", "");
    expect(onVideoUpdated).toHaveBeenCalledWith("v2", "Default description test");
  });

  it("allows updating only selected videos when selectedVideoIds is provided", async () => {
    vi.mocked(AppBindings.UpdateYouTubeVideoMetadata).mockResolvedValue(undefined as any);
    const selected = new Set(["v2"]);

    render(
      <BatchDescriptionProgress
        playlistId="pl-1"
        videos={sampleVideos}
        selectedVideoIds={selected}
      />
    );

    const updateSelectedBtn = screen.getByRole("button", { name: /Update selected/i });
    fireEvent.click(updateSelectedBtn);

    expect(screen.getByText(/Confirm Description Update/i)).toBeInTheDocument();
    expect(screen.getByText(/1 video/i)).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: /Apply & update YouTube/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(AppBindings.UpdateYouTubeVideoMetadata).toHaveBeenCalledTimes(1);
    });
    expect(AppBindings.UpdateYouTubeVideoMetadata).toHaveBeenCalledWith("v2", "", "Default description test", "");
  });

  it("displays accessible running status, current item, and cancel action", () => {
    useAppStore.setState({
      descriptionBatches: {
        "pl-1": {
          items: [
            { videoId: "v1", title: "Video 1", currentDescription: "Default description test", status: "done" },
            { videoId: "v2", title: "Video 2", currentDescription: "", status: "uploading" },
            { videoId: "v3", title: "Video 3", currentDescription: "", status: "pending" },
          ],
          running: true,
          runId: 1,
          cancelRequested: false,
          progress: { current: 1, total: 3, successCount: 1, failCount: 0 },
          targetDescription: "Default description test",
        },
      },
    });

    render(
      <BatchDescriptionProgress
        playlistId="pl-1"
        videos={sampleVideos}
      />
    );

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: /Batch description update progress/i })).toHaveAttribute(
      "aria-valuenow",
      "33"
    );
    expect(screen.getByText(/Current: Video 2/i)).toBeInTheDocument();
    const cancelBtn = screen.getByRole("button", { name: /Cancel/i });
    fireEvent.click(cancelBtn);
    expect(useAppStore.getState().descriptionBatches["pl-1"]?.cancelRequested).toBe(true);
  });

  it("shows partial failure status text and retry button when some updates fail", () => {
    useAppStore.setState({
      descriptionBatches: {
        "pl-1": {
          items: [
            { videoId: "v1", title: "Video 1", currentDescription: "Default description test", status: "done" },
            { videoId: "v2", title: "Video 2", currentDescription: "", status: "failed", error: "Quota exceeded" },
          ],
          running: false,
          runId: 1,
          cancelRequested: false,
          progress: { current: 2, total: 2, successCount: 1, failCount: 1 },
          targetDescription: "Default description test",
        },
      },
    });

    render(
      <BatchDescriptionProgress
        playlistId="pl-1"
        videos={sampleVideos}
      />
    );

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText(/Batch description update finished with failures/i)).toBeInTheDocument();
    expect(screen.getByText(/1 succeeded, 1 failed/i)).toBeInTheDocument();
    expect(screen.getByText(/Quota exceeded/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry failed/i })).toBeInTheDocument();
  });

  it("shows clean completion status text when all updates succeed", () => {
    useAppStore.setState({
      descriptionBatches: {
        "pl-1": {
          items: [
            { videoId: "v1", title: "Video 1", currentDescription: "Default description test", status: "done" },
            { videoId: "v2", title: "Video 2", currentDescription: "Default description test", status: "done" },
          ],
          running: false,
          runId: 1,
          cancelRequested: false,
          progress: { current: 2, total: 2, successCount: 2, failCount: 0 },
          targetDescription: "Default description test",
        },
      },
    });

    render(
      <BatchDescriptionProgress
        playlistId="pl-1"
        videos={sampleVideos}
      />
    );

    expect(screen.getByText(/Batch description update finished/i)).toBeInTheDocument();
    expect(screen.getByText(/2 succeeded, 0 failed/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retry failed/i })).not.toBeInTheDocument();
  });
});
