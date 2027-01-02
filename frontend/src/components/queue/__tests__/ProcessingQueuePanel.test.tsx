import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ProcessingQueuePanel } from "../ProcessingQueuePanel";
import {
  resetProcessingQueueStore,
  useProcessingQueueStore,
  type AnalysisQueueItem,
  type EditQueueItem,
} from "../../../store/processingQueueStore";

const mocks = vi.hoisted(() => ({
  CancelQueuedEdit: vi.fn<(jobId: string) => Promise<void>>(),
  RetryQueuedEdit: vi.fn<(jobId: string, mode: string) => Promise<void>>(),
  ClearCompletedEdits: vi.fn<() => Promise<void>>(),
  CancelPauseAnalysis: vi.fn<(path: string) => Promise<void>>(),
  GetEditQueue: vi.fn<() => Promise<EditQueueItem[]>>(),
  GetAnalysisQueueItems: vi.fn<() => Promise<AnalysisQueueItem[]>>(),
}));

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  CancelQueuedEdit: mocks.CancelQueuedEdit,
  RetryQueuedEdit: mocks.RetryQueuedEdit,
  ClearCompletedEdits: mocks.ClearCompletedEdits,
  CancelPauseAnalysis: mocks.CancelPauseAnalysis,
  GetEditQueue: mocks.GetEditQueue,
  GetAnalysisQueueItems: mocks.GetAnalysisQueueItems,
  EnqueueVideoEdit: vi.fn(),
  EnqueuePauseAnalysis: vi.fn(),
}));

function makeEdit(overrides: Partial<EditQueueItem> = {}): EditQueueItem {
  return {
    jobId: "edit-1",
    path: "C:/videos/match_01.mp4",
    fileName: "match_01.mp4",
    revision: "rev-1",
    mode: "fast",
    status: "queued",
    stage: "queued",
    percent: 0,
    cancellable: true,
    enqueuedAt: 1000,
    ...overrides,
  };
}

function makeAnalysis(
  overrides: Partial<AnalysisQueueItem> = {},
): AnalysisQueueItem {
  return {
    path: "C:/videos/scan_01.mp4",
    revision: "rev-a",
    state: "queued",
    percent: 0,
    manual: true,
    ...overrides,
  };
}

describe("ProcessingQueuePanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetProcessingQueueStore();
    mocks.CancelQueuedEdit.mockResolvedValue(undefined);
    mocks.RetryQueuedEdit.mockResolvedValue(undefined);
    mocks.ClearCompletedEdits.mockResolvedValue(undefined);
    mocks.CancelPauseAnalysis.mockResolvedValue(undefined);
  });

  it("renders empty state when there are no edit or pause scan jobs", () => {
    render(<ProcessingQueuePanel />);

    expect(screen.getByText("No processing jobs")).toBeInTheDocument();
    expect(
      screen.getByText(/background video edits and pause detection scans/i),
    ).toBeInTheDocument();
  });

  it("displays active, queued, and completed video edits with stage labels, ETA, and mode badges", () => {
    useProcessingQueueStore.getState().setEditItems([
      makeEdit({
        jobId: "e-run",
        fileName: "boss_fight.mp4",
        mode: "fast",
        status: "running",
        stage: "transfer",
        percent: 64,
        etaSeconds: 42,
        cancellable: true,
      }),
      makeEdit({
        jobId: "e-commit",
        fileName: "saving_now.mp4",
        mode: "precise",
        status: "running",
        stage: "commit",
        percent: 95,
        cancellable: false,
      }),
      makeEdit({
        jobId: "e-queued",
        fileName: "next_clip.mp4",
        mode: "fast",
        status: "queued",
        stage: "queued",
        percent: 0,
        cancellable: true,
      }),
      makeEdit({
        jobId: "e-done",
        fileName: "finished.mp4",
        mode: "precise",
        status: "done",
        stage: "done",
        percent: 100,
        cancellable: false,
      }),
    ]);

    render(<ProcessingQueuePanel />);

    expect(screen.getByText("Video Edits (4)")).toBeInTheDocument();
    expect(screen.getByText("boss_fight.mp4")).toBeInTheDocument();
    expect(screen.getByText("Transferring to library drive")).toBeInTheDocument();
    expect(screen.getByText("~42s left")).toBeInTheDocument();
    expect(screen.getByText("64%")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /cancel edit boss_fight\.mp4/i }),
    ).toBeInTheDocument();

    // Non-cancellable commit stage hides Cancel button
    expect(screen.getByText("Committing")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /cancel edit saving_now\.mp4/i }),
    ).not.toBeInTheDocument();

    expect(screen.getByText("Queued")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getAllByText("Fast")).toHaveLength(2);
    expect(screen.getAllByText("Precise")).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: /clear completed/i }),
    ).toBeInTheDocument();
  });

  it("invokes cancelEdit, retryEdit (standard and precise), and clearCompletedEdits", () => {
    useProcessingQueueStore.getState().setEditItems([
      makeEdit({
        jobId: "e-cancel",
        fileName: "running.mp4",
        status: "running",
        stage: "render",
        percent: 30,
        cancellable: true,
      }),
      makeEdit({
        jobId: "e-fail-fast",
        fileName: "failed_fast.mp4",
        mode: "fast",
        status: "error",
        stage: "verify",
        percent: 80,
        error: "Frame mismatch detected",
        cancellable: false,
      }),
      makeEdit({
        jobId: "e-fail-precise",
        fileName: "failed_precise.mp4",
        mode: "precise",
        status: "cancelled",
        stage: "render",
        percent: 15,
        cancellable: false,
      }),
    ]);

    render(<ProcessingQueuePanel />);

    fireEvent.click(
      screen.getByRole("button", { name: /cancel edit running\.mp4/i }),
    );
    expect(mocks.CancelQueuedEdit).toHaveBeenCalledWith("e-cancel");

    expect(screen.getByText("Frame mismatch detected")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /retry edit failed_fast\.mp4/i }),
    );
    expect(mocks.RetryQueuedEdit).toHaveBeenCalledWith("e-fail-fast", "");

    fireEvent.click(
      screen.getByRole("button", {
        name: /retry failed_fast\.mp4 with precise/i,
      }),
    );
    expect(mocks.RetryQueuedEdit).toHaveBeenCalledWith(
      "e-fail-fast",
      "precise",
    );

    // Already precise without preciseRequired -> no duplicate Retry with Precise button
    expect(
      screen.queryByRole("button", {
        name: /retry failed_precise\.mp4 with precise/i,
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /clear completed/i }),
    );
    expect(mocks.ClearCompletedEdits).toHaveBeenCalledTimes(1);
  });

  it("displays pause detection scans with status, ETA, progress, and cancel control", () => {
    useProcessingQueueStore.getState().setAnalysisItems([
      makeAnalysis({
        path: "C:/videos/raids/raid_01.mp4",
        state: "running",
        percent: 55,
        etaSeconds: 125,
      }),
      makeAnalysis({
        path: "C:/videos/raids/raid_02.mp4",
        state: "queued",
        percent: 0,
      }),
      makeAnalysis({
        path: "C:/videos/raids/raid_03.mp4",
        state: "ready",
        percent: 100,
      }),
      makeAnalysis({
        path: "C:/videos/raids/raid_04.mp4",
        state: "failed",
        percent: 20,
        error: "Audio stream unreadable",
      }),
    ]);

    render(<ProcessingQueuePanel />);

    expect(screen.getByText("Pause Detection (4)")).toBeInTheDocument();
    expect(screen.getByText("raid_01.mp4")).toBeInTheDocument();
    expect(screen.getByText("Scanning")).toBeInTheDocument();
    expect(screen.getByText("~2m 5s left")).toBeInTheDocument();
    expect(screen.getByText("55%")).toBeInTheDocument();
    expect(screen.getByText("Queued")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("Audio stream unreadable")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /cancel pause scan raid_01\.mp4/i }),
    );
    expect(mocks.CancelPauseAnalysis).toHaveBeenCalledWith(
      "C:/videos/raids/raid_01.mp4",
    );

    // Completed/failed scans do not show a Cancel button
    expect(
      screen.queryByRole("button", { name: /cancel pause scan raid_03\.mp4/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /cancel pause scan raid_04\.mp4/i }),
    ).not.toBeInTheDocument();
  });
});
