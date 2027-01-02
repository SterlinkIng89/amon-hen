import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backend } from "../../../../wailsjs/go/models";

const eventHandlers = new Map<string, Set<(payload?: unknown) => void>>();
const detectEditPauses = vi.fn();
const cancelEditJob = vi.fn((..._args: unknown[]) => Promise.resolve());
const getAnalysisStatus = vi.fn();

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  DetectEditPauses: (...args: unknown[]) => detectEditPauses(...args),
  CancelEditJob: (...args: unknown[]) => cancelEditJob(...args),
  GetAnalysisStatus: () => getAnalysisStatus(),
}));

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: (event: string, cb: (payload?: unknown) => void) => {
    let set = eventHandlers.get(event);
    if (!set) {
      set = new Set();
      eventHandlers.set(event, set);
    }
    set.add(cb);
    return () => {
      eventHandlers.get(event)?.delete(cb);
    };
  },
}));

import {
  resetAnalysisStatusStore,
  subscribeAutoAnalysisByPath,
  getAutoAnalysisByPath,
} from "../../../store/analysisStatusStore";
import {
  cancelPauseScan,
  getPauseScanSnapshotByPath,
  makePauseScanKey,
  requestPauseScan,
  resetPauseScanStore,
  subscribePauseScanByPath,
} from "../../../store/pauseScanStore";
import { AnalysisPauseBadge } from "../AnalysisPauseBadge";
import { AnalysisProgressBanner } from "../AnalysisProgressBanner";
import { PauseScanStatusBar } from "../editor/PauseScanStatusBar";

function emitEvent(event: string, payload?: unknown): void {
  const handlers = eventHandlers.get(event);
  if (!handlers) return;
  for (const cb of Array.from(handlers)) {
    cb(payload);
  }
}

beforeEach(() => {
  eventHandlers.clear();
  detectEditPauses.mockReset();
  cancelEditJob.mockReset();
  cancelEditJob.mockResolvedValue(undefined);
  getAnalysisStatus.mockReset();
  getAnalysisStatus.mockResolvedValue(
    backend.AnalysisStatus.createFrom({
      settings: { waveform: false, pauses: false, paused: false },
      sequence: 0,
      state: "idle",
      currentPath: "",
      message: "",
      total: 0,
      completed: 0,
      failed: 0,
      percent: 0,
    }),
  );
  resetPauseScanStore();
  resetAnalysisStatusStore();
});

afterEach(() => {
  resetPauseScanStore();
  resetAnalysisStatusStore();
});

describe("PauseScanStatusBar", () => {
  it("renders indeterminate progress bar when percent is null", () => {
    const onCancel = vi.fn();
    render(
      <PauseScanStatusBar
        state={{ status: "scanning", jobId: "j1", percent: null }}
        onCancel={onCancel}
        onRetry={vi.fn()}
      />,
    );

    const bar = screen.getByRole("progressbar", { name: "Scanning pauses" });
    expect(bar).not.toHaveAttribute("aria-valuenow");
    expect(screen.getByTestId("pause-scan-progress-indeterminate")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel pause scan" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("renders determinate progress bar with bounded percent", () => {
    render(
      <PauseScanStatusBar
        state={{ status: "scanning", jobId: "j1", percent: 42 }}
        onCancel={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    const bar = screen.getByRole("progressbar", { name: "Scanning pauses - 42%" });
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    expect(screen.getByTestId("pause-scan-progress-fill")).toHaveStyle({ width: "42%" });
  });

  it("renders queued position and calls cancel", () => {
    const onCancel = vi.fn();
    render(
      <PauseScanStatusBar
        state={{ status: "queued", jobId: "j2", position: 2 }}
        onCancel={onCancel}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("Waiting for another pause scan (position 2)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel pause scan" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("pauseScanStore progress filtering and isolation", () => {
  it("tracks monotone detect progress only for matching jobId, path, and revision", () => {
    let resolveScan: (value: backend.PauseCandidate[]) => void = () => {};
    detectEditPauses.mockImplementation(
      () => new Promise<backend.PauseCandidate[]>((res) => { resolveScan = res; }),
    );

    const pathA = "C:/Videos/Folder1/clip.mp4";
    const pathB = "C:/Videos/Folder2/clip.mp4";
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    const unsubA = subscribePauseScanByPath(pathA, listenerA);
    const unsubB = subscribePauseScanByPath(pathB, listenerB);

    const jobId = requestPauseScan(pathA, "rev-a");
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).not.toHaveBeenCalled();

    // Ignore wrong stage
    emitEvent("editor:progress", { jobId, path: pathA, revision: "rev-a", stage: "waveform", percent: 50 });
    expect(getPauseScanSnapshotByPath(pathA, "rev-a").state).toEqual({
      status: "scanning",
      jobId,
      percent: null,
    });

    // Ignore wrong jobId
    emitEvent("editor:progress", { jobId: "other-job", path: pathA, revision: "rev-a", stage: "detect", percent: 30 });
    // Ignore same filename in different folder
    emitEvent("editor:progress", { jobId, path: pathB, revision: "rev-a", stage: "detect", percent: 30 });
    // Ignore stale revision
    emitEvent("editor:progress", { jobId, path: pathA, revision: "rev-old", stage: "detect", percent: 30 });

    expect(getPauseScanSnapshotByPath(pathA, "rev-a").state).toEqual({
      status: "scanning",
      jobId,
      percent: null,
    });

    // Accept valid update
    emitEvent("editor:progress", { jobId, path: pathA, revision: "rev-a", stage: "detect", percent: 42 });
    expect(getPauseScanSnapshotByPath(pathA, "rev-a").state).toEqual({
      status: "scanning",
      jobId,
      percent: 42,
    });
    // Still works when no cached revision is available
    expect(getPauseScanSnapshotByPath(pathA).state).toEqual({
      status: "scanning",
      jobId,
      percent: 42,
    });
    // Mismatched cached revision returns idle
    expect(getPauseScanSnapshotByPath(pathA, "rev-replaced").state).toEqual({
      status: "idle",
    });

    // Ignore backwards update
    emitEvent("editor:progress", { jobId, path: pathA, revision: "rev-a", stage: "detect", percent: 20 });
    expect(getPauseScanSnapshotByPath(pathA, "rev-a").state).toEqual({
      status: "scanning",
      jobId,
      percent: 42,
    });

    // Path B listener never called
    expect(listenerB).not.toHaveBeenCalled();

    // Clamp > 100
    emitEvent("editor:progress", { jobId, path: pathA, revision: "rev-a", stage: "detect", percent: 150 });
    expect(getPauseScanSnapshotByPath(pathA, "rev-a").state).toEqual({
      status: "scanning",
      jobId,
      percent: 100,
    });

    resolveScan([]);
    unsubA();
    unsubB();
  });

  it("canceling queued scan B never cancels active scan A", () => {
    detectEditPauses.mockImplementation(() => new Promise<backend.PauseCandidate[]>(() => {}));
    const pathA = "C:/Videos/a.mp4";
    const pathB = "C:/Videos/b.mp4";
    const jobA = requestPauseScan(pathA, "rev-a");
    const jobB = requestPauseScan(pathB, "rev-b");

    expect(getPauseScanSnapshotByPath(pathA, "rev-a").state.status).toBe("scanning");
    expect(getPauseScanSnapshotByPath(pathB, "rev-b").state.status).toBe("queued");

    cancelPauseScan(makePauseScanKey(pathB, "rev-b"), jobB);
    expect(getPauseScanSnapshotByPath(pathB, "rev-b").state.status).toBe("idle");
    expect(getPauseScanSnapshotByPath(pathA, "rev-a").state).toEqual({
      status: "scanning",
      jobId: jobA,
      percent: null,
    });
    expect(cancelEditJob).not.toHaveBeenCalled();
  });
});

describe("analysisStatusStore", () => {
  it("notifies only matching path and ignores stale sequences and mismatched revisions", async () => {
    const pathA = "C:/Videos/a.mp4";
    const pathB = "C:/Videos/b.mp4";
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    const unsubA = subscribeAutoAnalysisByPath(pathA, listenerA);
    const unsubB = subscribeAutoAnalysisByPath(pathB, listenerB);

    emitEvent("analysis:changed", {
      settings: { waveform: true, pauses: true, paused: false },
      sequence: 5,
      state: "running",
      currentPath: pathA,
      currentRevision: "rev-a",
      currentStage: "pauses",
      message: "",
      total: 4,
      completed: 1,
      failed: 0,
      percent: 35,
    });

    expect(getAutoAnalysisByPath(pathA, "rev-a")).toMatchObject({
      stage: "pauses",
      percent: 35,
    });
    expect(getAutoAnalysisByPath(pathA, "rev-other")).toBeNull();
    expect(getAutoAnalysisByPath(pathB)).toBeNull();
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).not.toHaveBeenCalled();

    // Ignore stale sequence
    emitEvent("analysis:changed", {
      settings: { waveform: true, pauses: true, paused: false },
      sequence: 4,
      state: "running",
      currentPath: pathA,
      currentRevision: "rev-a",
      currentStage: "pauses",
      message: "",
      total: 4,
      completed: 1,
      failed: 0,
      percent: 10,
    });
    expect(getAutoAnalysisByPath(pathA, "rev-a")?.percent).toBe(35);

    unsubA();
    unsubB();
  });
});

describe("AnalysisPauseBadge", () => {
  it("does not imply pause scan ran on waveform-only completion", () => {
    const row = backend.AnalysisRow.createFrom({
      path: "C:/Videos/a.mp4",
      revision: "rev-a",
      state: "ready",
      pauseCount: 0,
      pauseMs: 0,
      hasWaveform: true,
      hasPauses: false,
    });

    render(<AnalysisPauseBadge analysis={row} />);
    expect(screen.queryByTestId("analysis-progress-active")).not.toBeInTheDocument();
    expect(screen.queryByTestId("analysis-pause-badge")).not.toBeInTheDocument();
    expect(screen.getByTestId("analysis-status-label")).toHaveTextContent("Pause analysis not run");
  });

  it("shows labeled progress bar for active manual scan and indeterminate when unknown", () => {
    const { rerender } = render(
      <AnalysisPauseBadge
        scanState={{ status: "scanning", jobId: "j1", percent: 42 }}
      />,
    );
    expect(screen.getByRole("progressbar", { name: "Scanning pauses - 42%" })).toHaveAttribute("aria-valuenow", "42");

    rerender(
      <AnalysisPauseBadge
        analysis={backend.AnalysisRow.createFrom({
          path: "C:/Videos/a.mp4",
          revision: "rev-a",
          state: "running",
          pauseCount: 0,
          pauseMs: 0,
          hasWaveform: false,
          hasPauses: false,
        })}
      />,
    );
    const bar = screen.getByRole("progressbar", { name: "Analyzing video" });
    expect(bar).not.toHaveAttribute("aria-valuenow");
  });

  it("shows visible queued, failed, empty, and positive states", () => {
    const { rerender } = render(
      <AnalysisPauseBadge
        analysis={backend.AnalysisRow.createFrom({
          path: "a.mp4",
          revision: "r",
          state: "queued",
          pauseCount: 0,
          pauseMs: 0,
          hasWaveform: false,
          hasPauses: false,
        })}
      />,
    );
    expect(screen.getByText("Analysis queued")).toBeInTheDocument();

    rerender(
      <AnalysisPauseBadge
        analysis={backend.AnalysisRow.createFrom({
          path: "a.mp4",
          revision: "r",
          state: "failed",
          pauseCount: 0,
          pauseMs: 0,
          hasWaveform: false,
          hasPauses: false,
        })}
      />,
    );
    expect(screen.getByText("Analysis failed")).toBeInTheDocument();

    rerender(<AnalysisPauseBadge scanState={{ status: "empty" }} />);
    expect(screen.getByText("No pauses found")).toBeInTheDocument();

    rerender(
      <AnalysisPauseBadge
        analysis={backend.AnalysisRow.createFrom({
          path: "a.mp4",
          revision: "r",
          state: "ready",
          pauseCount: 2,
          pauseMs: 125000,
          hasWaveform: true,
          hasPauses: true,
        })}
      />,
    );
    expect(screen.getByTestId("analysis-pause-badge")).toHaveTextContent("2 pauses - 2:05");
  });
});

describe("AnalysisProgressBanner", () => {
  it("shows manual scan with open and cancel actions without duplicating concurrent auto row for same file", () => {
    detectEditPauses.mockImplementation(() => new Promise<backend.PauseCandidate[]>(() => {}));
    const onOpenVideoByPath = vi.fn();
    const pathA = "C:/Videos/alpha.mp4";
    const pathB = "C:/Videos/beta.mp4";

    render(<AnalysisProgressBanner onOpenVideoByPath={onOpenVideoByPath} />);

    act(() => {
      const jobA = requestPauseScan(pathA, "rev-a");
      emitEvent("editor:progress", {
        jobId: jobA,
        path: pathA,
        revision: "rev-a",
        stage: "detect",
        percent: 58,
      });
      emitEvent("analysis:changed", {
        settings: { waveform: true, pauses: true, paused: false },
        sequence: 2,
        state: "running",
        currentPath: pathA,
        currentRevision: "rev-a",
        currentStage: "pauses",
        message: "",
        total: 3,
        completed: 1,
        failed: 0,
        percent: 58,
      });
    });

    // Only manual item shown (deduplicated)
    expect(screen.getByTestId("analysis-banner-manual-item")).toBeInTheDocument();
    expect(screen.queryByTestId("analysis-banner-auto-item")).not.toBeInTheDocument();
    expect(screen.getByText("Scanning pauses - 58%")).toBeInTheDocument();

    // Concurrent automatic work on a different file shows separately with queue count
    act(() => {
      emitEvent("analysis:changed", {
        settings: { waveform: true, pauses: true, paused: false },
        sequence: 3,
        state: "running",
        currentPath: pathB,
        currentRevision: "rev-b",
        currentStage: "waveform",
        message: "",
        total: 3,
        completed: 1,
        failed: 0,
        percent: 25,
      });
    });

    expect(screen.getByTestId("analysis-banner-manual-item")).toBeInTheDocument();
    expect(screen.getByTestId("analysis-banner-auto-item")).toBeInTheDocument();
    expect(screen.getByText("Queue 1/3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open alpha.mp4" }));
    expect(onOpenVideoByPath).toHaveBeenCalledWith(pathA);

    expect(
      screen.queryByRole("button", { name: /settings/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel pause scan for alpha.mp4" }));
    expect(screen.queryByTestId("analysis-banner-manual-item")).not.toBeInTheDocument();
    expect(screen.getByTestId("analysis-banner-auto-item")).toBeInTheDocument();
  });

  it("renders waiting auto-analysis row without a duplicate Settings button", () => {
    render(<AnalysisProgressBanner onOpenVideoByPath={vi.fn()} />);

    act(() => {
      emitEvent("analysis:changed", {
        settings: { waveform: true, pauses: true, paused: false },
        sequence: 1,
        state: "waiting",
        currentPath: "",
        currentRevision: "",
        currentStage: "",
        message: "",
        total: 4,
        completed: 1,
        failed: 0,
        percent: 0,
      });
    });

    expect(screen.getByTestId("analysis-banner-auto-waiting")).toHaveTextContent(
      "Background analysis waiting - Queue 1/4",
    );
    expect(
      screen.queryByRole("button", { name: /settings/i }),
    ).not.toBeInTheDocument();
  });
});
