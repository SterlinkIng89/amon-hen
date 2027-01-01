import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import type { backend } from "../../../../../wailsjs/go/models";

const inspectEditSourceMock = vi.fn<
  (path: string) => Promise<backend.EditSource>
>();
const getEditWaveformMock = vi.fn<
  (jobId: string, path: string, revision: string) => Promise<backend.EditWaveform>
>();
const cancelEditJobMock = vi.fn<(jobId: string) => Promise<void>>();
const detectEditPausesMock = vi.fn<
  (jobId: string, path: string, revision: string) => Promise<backend.PauseCandidate[]>
>();
const getCachedPausesMock = vi.fn<
  (path: string, revision: string) => Promise<backend.CachedPauses>
>();
const saveVideoEditMock = vi.fn<
  (jobId: string, req: backend.EditRequest) => Promise<backend.EditResult>
>();
const enqueueVideoEditMock = vi.fn<
  (req: backend.EditRequest) => Promise<EditQueueItem>
>();
const cancelQueuedEditMock = vi.fn<(jobId: string) => Promise<void>>();
const retryQueuedEditMock = vi.fn<(jobId: string, mode: string) => Promise<void>>();
const clearCompletedEditsMock = vi.fn<() => Promise<void>>();
const getEditQueueMock = vi.fn<() => Promise<EditQueueItem[]>>();
const getAnalysisQueueItemsMock = vi.fn<() => Promise<unknown[]>>();
const enqueuePauseAnalysisMock = vi.fn<(path: string) => Promise<void>>();
const cancelPauseAnalysisMock = vi.fn<(path: string) => Promise<void>>();
const restoreVideoOriginalMock = vi.fn<
  (jobId: string, path: string, revision: string) => Promise<backend.EditResult>
>();

type ProgressHandler = (payload: {
  jobId: string;
  path: string;
  revision: string;
  stage: string;
  percent: number;
  cancellable: boolean;
}) => void;

const progressListeners = new Set<ProgressHandler>();
const eventsOnMock = vi.fn((event: string, cb: ProgressHandler) => {
  if (event === "editor:progress") {
    progressListeners.add(cb);
  }
  return () => {
    progressListeners.delete(cb);
  };
});

function emitProgress(payload: {
  jobId: string;
  path: string;
  revision: string;
  stage: string;
  percent: number;
  cancellable: boolean;
}) {
  for (const listener of progressListeners) {
    listener(payload);
  }
}

vi.mock("../../../../../wailsjs/go/backend/App", () => ({
  InspectEditSource: (...args: [string]) => inspectEditSourceMock(...args),
  GetEditWaveform: (...args: [string, string, string]) =>
    getEditWaveformMock(...args),
  DetectEditPauses: (...args: [string, string, string]) =>
    detectEditPausesMock(...args),
  GetCachedPauses: (...args: [string, string]) =>
    getCachedPausesMock(...args),
  SaveVideoEdit: (...args: [string, backend.EditRequest]) =>
    saveVideoEditMock(...args),
  EnqueueVideoEdit: (...args: [backend.EditRequest]) =>
    enqueueVideoEditMock(...args),
  CancelQueuedEdit: (...args: [string]) => cancelQueuedEditMock(...args),
  RetryQueuedEdit: (...args: [string, string]) => retryQueuedEditMock(...args),
  ClearCompletedEdits: () => clearCompletedEditsMock(),
  GetEditQueue: () => getEditQueueMock(),
  GetAnalysisQueueItems: () => getAnalysisQueueItemsMock(),
  EnqueuePauseAnalysis: (...args: [string]) => enqueuePauseAnalysisMock(...args),
  CancelPauseAnalysis: (...args: [string]) => cancelPauseAnalysisMock(...args),
  RestoreVideoOriginal: (...args: [string, string, string]) =>
    restoreVideoOriginalMock(...args),
  CancelEditJob: (...args: [string]) => cancelEditJobMock(...args),
}));

vi.mock("../../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: (...args: [string, ProgressHandler]) => eventsOnMock(...args),
}));

import { VideoEditPanel } from "../VideoEditPanel";
import { useAppStore } from "../../../../store/useAppStore";
import { resetPauseScanStore } from "../../../../store/pauseScanStore";
import {
  resetProcessingQueueStore,
  useProcessingQueueStore,
  type EditQueueItem,
} from "../../../../store/processingQueueStore";

const TWO_HOURS_MS = 7_200_000;
const FORTY_FIVE_MIN_SEC = 45 * 60;
const SEVENTY_FIVE_MIN_SEC = 75 * 60;

function createMockVideoRef(initialSec = 0, durationSec = 7200) {
  let currentTime = initialSec;
  let paused = true;
  const play = vi.fn().mockImplementation(async () => {
    paused = false;
  });
  const pause = vi.fn().mockImplementation(() => {
    paused = true;
  });

  const el = document.createElement("video");
  Object.defineProperty(el, "currentTime", {
    get: () => currentTime,
    set: (v: number) => {
      currentTime = v;
    },
    configurable: true,
  });
  Object.defineProperty(el, "duration", {
    get: () => durationSec,
    configurable: true,
  });
  Object.defineProperty(el, "paused", {
    get: () => paused,
    configurable: true,
  });
  el.play = play;
  el.pause = pause;

  const ref: React.RefObject<HTMLVideoElement | null> = { current: el };
  return { ref, el, play, pause, getTime: () => currentTime, setTime: (s: number) => { currentTime = s; } };
}

beforeEach(() => {
  resetPauseScanStore();
  resetProcessingQueueStore();
  inspectEditSourceMock.mockReset();
  getEditWaveformMock.mockReset();
  detectEditPausesMock.mockReset();
  getCachedPausesMock.mockReset();
  saveVideoEditMock.mockReset();
  enqueueVideoEditMock.mockReset();
  cancelQueuedEditMock.mockReset();
  retryQueuedEditMock.mockReset();
  clearCompletedEditsMock.mockReset();
  getEditQueueMock.mockReset();
  getAnalysisQueueItemsMock.mockReset();
  enqueuePauseAnalysisMock.mockReset();
  cancelPauseAnalysisMock.mockReset();
  restoreVideoOriginalMock.mockReset();
  cancelEditJobMock.mockReset();
  eventsOnMock.mockClear();
  progressListeners.clear();
  useAppStore.getState().setQueue([]);
  cancelEditJobMock.mockResolvedValue(undefined);
  cancelQueuedEditMock.mockResolvedValue(undefined);
  retryQueuedEditMock.mockResolvedValue(undefined);
  clearCompletedEditsMock.mockResolvedValue(undefined);
  enqueuePauseAnalysisMock.mockResolvedValue(undefined);
  cancelPauseAnalysisMock.mockResolvedValue(undefined);
  getEditQueueMock.mockResolvedValue([]);
  getAnalysisQueueItemsMock.mockResolvedValue([]);
  enqueueVideoEditMock.mockImplementation(async (req) => {
    const item: EditQueueItem = {
      jobId: "edit-job-1",
      path: req.path,
      fileName: req.path.split("/").pop() ?? req.path,
      revision: req.revision,
      mode: req.mode,
      status: "running",
      stage: "render",
      percent: 0,
      etaSeconds: undefined,
      cancellable: true,
      enqueuedAt: Date.now(),
    };
    getEditQueueMock.mockResolvedValue([item]);
    return item;
  });
  inspectEditSourceMock.mockImplementation(() => new Promise(() => {}));
  getEditWaveformMock.mockImplementation(() => new Promise(() => {}));
  detectEditPausesMock.mockResolvedValue([]);
  getCachedPausesMock.mockResolvedValue({ hit: false, items: [] } as unknown as backend.CachedPauses);
  saveVideoEditMock.mockImplementation(() => new Promise(() => {}));
  restoreVideoOriginalMock.mockImplementation(() => new Promise(() => {}));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("VideoEditPanel", () => {
  it("splits at 45 and 75 minutes, removes middle segment for 1:30:00 final duration, and supports Undo/Redo/Restore", () => {
    const mock = createMockVideoRef(FORTY_FIVE_MIN_SEC, TWO_HOURS_MS / 1000);
    const onClose = vi.fn();

    render(
      <VideoEditPanel
        path="C:/videos/session.mp4"
        durationMs={TWO_HOURS_MS}
        videoRef={mock.ref}
        onClose={onClose}
      />,
    );

    expect(screen.getByTestId("edit-duration-original")).toHaveTextContent("2:00:00");
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");

    // S at 45 minutes
    fireEvent.keyDown(document, { key: "s" });
    // S alone changes no duration
    expect(screen.getByTestId("edit-duration-original")).toHaveTextContent("2:00:00");
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");

    // S at 75 minutes
    mock.setTime(SEVENTY_FIVE_MIN_SEC);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "s" });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");

    // Select middle segment (45m - 75m)
    const segments = screen.getAllByTestId("timeline-segment");
    expect(segments).toHaveLength(3);
    fireEvent.doubleClick(segments[1]);

    // Delete marks only the selection
    fireEvent.keyDown(document, { key: "Delete" });
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("30:00");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");

    // Cut list contains the removed range
    expect(screen.getByTestId("edit-cut-list")).toHaveTextContent("45:00");
    expect(screen.getByTestId("edit-cut-list")).toHaveTextContent("1:15:00");

    // Undo restores final duration to 2:00:00
    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");

    // Redo re-applies removal -> 1:30:00
    fireEvent.keyDown(document, { key: "y", ctrlKey: true });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");

    // Restore from cut list
    fireEvent.click(screen.getByRole("button", { name: /Restore cut/i }));
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
  });

  it("supports first/last trims and multiple cuts", () => {
    const mock = createMockVideoRef(600, TWO_HOURS_MS / 1000);

    render(
      <VideoEditPanel
        path="C:/videos/session.mp4"
        durationMs={TWO_HOURS_MS}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    // Split at 10m and 110m
    fireEvent.keyDown(document, { key: "s" });
    mock.setTime(6600);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "s" });

    // Remove first 10m
    let segments = screen.getAllByTestId("timeline-segment");
    expect(segments).toHaveLength(3);
    fireEvent.doubleClick(segments[0]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:50:00");

    // Remove last 10m
    segments = screen.getAllByTestId("timeline-segment");
    fireEvent.doubleClick(segments[2]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("20:00");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:40:00");
  });

  it("sets range endpoints with I/O and [/], ignores repeats for destructive keys, and ignores typing/modal focus", () => {
    const mock = createMockVideoRef(10, 120);

    render(
      <div>
        <input data-testid="external-input" type="text" />
        <VideoEditPanel
          path="C:/videos/short.mp4"
          durationMs={120_000}
          videoRef={mock.ref}
          onClose={vi.fn()}
        />
      </div>,
    );

    // Typing in an input ignores S, Delete, Space
    const input = screen.getByTestId("external-input");
    input.focus();
    fireEvent.keyDown(input, { key: "s" });
    fireEvent.keyDown(input, { key: " " });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(1);
    expect(mock.play).not.toHaveBeenCalled();

    input.blur();

    // I sets start at 10s, O sets end at 30s
    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(30);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });

    // Repeat Delete is ignored
    fireEvent.keyDown(document, { key: "Delete", repeat: true });
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");

    // Non-repeat Delete applies removal
    fireEvent.keyDown(document, { key: "Delete", repeat: false });
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:20");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:40");

    // Bracket keys [ and ] also set selection endpoints
    mock.setTime(50);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "[" });
    mock.setTime(60);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "]" });
    expect(screen.getByLabelText("Selection start (ms)")).toHaveValue(50_000);
    expect(screen.getByLabelText("Selection end (ms)")).toHaveValue(60_000);
  });

  it("handles Escape order: clears selection before closing, and closes discard dialog without losing edits", () => {
    const mock = createMockVideoRef(10, 120);
    const onClose = vi.fn();

    render(
      <VideoEditPanel
        path="C:/videos/short.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={onClose}
      />,
    );

    // Create a split so plan is dirty
    fireEvent.keyDown(document, { key: "s" });
    // Select a range
    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(25);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });
    expect(screen.getByTestId("edit-selection")).toBeInTheDocument();

    // First Escape clears selection, does not close or open dialog
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("edit-selection")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    // Second Escape opens discard confirmation dialog because edits are dirty
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Third Escape closes the dialog without calling onClose
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Fourth Escape opens dialog again, then clicking Discard closes editor
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Discard edits" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("resets cleanly on source path change and cleans up key listeners on unmount", () => {
    const mock = createMockVideoRef(10, 120);
    const { rerender, unmount } = render(
      <VideoEditPanel
        path="C:/videos/a.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    // Split on source A
    fireEvent.keyDown(document, { key: "s" });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    // Switch to source B -> edits cleared
    rerender(
      <VideoEditPanel
        path="C:/videos/b.mp4"
        durationMs={60_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(1);
    expect(screen.getByTestId("edit-duration-original")).toHaveTextContent("1:00");

    // Unmount removes key listeners (no stale listener seeking video)
    unmount();
    const before = mock.getTime();
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(mock.getTime()).toBe(before);
  });

  it("shows jump and adjust controls in cut list and never renders a simulated save button", () => {
    const mock = createMockVideoRef(10, 120);

    render(
      <VideoEditPanel
        path="C:/videos/short.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    // Create a cut from 10s to 30s
    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(30);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });
    fireEvent.keyDown(document, { key: "Delete" });

    // Jump seeks playhead to cut start
    mock.setTime(90);
    fireEvent.click(screen.getByRole("button", { name: /Jump to cut/i }));
    expect(mock.getTime()).toBe(10);

    // Adjust selects cut for editing on timeline
    fireEvent.click(screen.getByRole("button", { name: /Adjust cut/i }));
    expect(screen.getByLabelText("Selection start (ms)")).toHaveValue(10_000);
    expect(screen.getByLabelText("Selection end (ms)")).toHaveValue(30_000);

    // No simulated save button
    expect(screen.queryByRole("button", { name: /^Save$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Export/i })).not.toBeInTheDocument();
  });

  it("connects Preview, P shortcut, Stop preview, and separate edited/source times in the two-hour example", () => {
    const mock = createMockVideoRef(FORTY_FIVE_MIN_SEC, TWO_HOURS_MS / 1000);

    render(
      <VideoEditPanel
        path="C:/videos/session.mp4"
        durationMs={TWO_HOURS_MS}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    // Split at 45:00 and 1:15:00, remove middle segment
    fireEvent.keyDown(document, { key: "s" });
    mock.setTime(SEVENTY_FIVE_MIN_SEC);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "s" });

    const segments = screen.getAllByTestId("timeline-segment");
    fireEvent.doubleClick(segments[1]);
    fireEvent.keyDown(document, { key: "Delete" });

    // Source vs Edited times displayed separately
    mock.setTime(80 * 60); // 1:20:00 source -> 50:00 edited
    fireEvent.timeUpdate(mock.el);
    expect(screen.getByTestId("edit-time-source")).toHaveTextContent("1:20:00");
    expect(screen.getByTestId("edit-time-edited")).toHaveTextContent("50:00");

    // Start preview via P shortcut from before cut
    mock.setTime(44 * 60);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "p" });
    expect(mock.play).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Stop preview/i })).toBeInTheDocument();

    // Reaches 45:00 -> skips to 1:15:00
    mock.setTime(FORTY_FIVE_MIN_SEC);
    fireEvent.timeUpdate(mock.el);
    expect(mock.getTime()).toBe(SEVENTY_FIVE_MIN_SEC);

    // Stop preview button pauses and returns to Preview state
    fireEvent.click(screen.getByRole("button", { name: /Stop preview/i }));
    expect(mock.pause).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Preview$/i })).toBeInTheDocument();

    // Paused scrubbing inside removed span stays put when preview is stopped
    mock.setTime(60 * 60);
    fireEvent.timeUpdate(mock.el);
    expect(mock.getTime()).toBe(60 * 60);
  });

  it("auditions a cut join and stops preview before changing the plan", () => {
    const mock = createMockVideoRef(0, TWO_HOURS_MS / 1000);

    render(
      <VideoEditPanel
        path="C:/videos/session.mp4"
        durationMs={TWO_HOURS_MS}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    // Create cut 45:00 - 1:15:00
    mock.setTime(FORTY_FIVE_MIN_SEC);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(SEVENTY_FIVE_MIN_SEC);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });
    fireEvent.keyDown(document, { key: "Delete" });

    // Click Preview join for cut 1 -> seeks 5s before 45:00
    fireEvent.click(screen.getByRole("button", { name: /Preview join 1/i }));
    expect(mock.getTime()).toBe(FORTY_FIVE_MIN_SEC - 5);
    expect(screen.getByRole("button", { name: /Stop preview/i })).toBeInTheDocument();

    // Split while previewing stops preview before mutating the plan
    mock.pause.mockClear();
    fireEvent.keyDown(document, { key: "s" });
    expect(mock.pause).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Preview$/i })).toBeInTheDocument();
  });

  it("shows loading waveform state while retaining manual edits, then uses source.durationMs when clean", async () => {
    const mock = createMockVideoRef(10, 120);
    let resolveSource!: (src: backend.EditSource) => void;
    let resolveWaveform!: (wf: backend.EditWaveform) => void;
    inspectEditSourceMock.mockImplementation(
      () => new Promise((res) => { resolveSource = res; }),
    );
    getEditWaveformMock.mockImplementation(
      () => new Promise((res) => { resolveWaveform = res; }),
    );

    render(
      <VideoEditPanel
        path="C:/videos/short.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/Loading waveform/i)).toBeInTheDocument();

    // User can split immediately while waveform is loading
    fireEvent.keyDown(document, { key: "s" });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    // Source resolves with a slightly different duration while plan is dirty -> manual edit retained
    await act(async () => {
      resolveSource({
        path: "C:/videos/short.mp4",
        revision: "rev-1",
        durationMs: 125_000,
        size: 1000,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource);
    });

    await waitFor(() => {
      expect(getEditWaveformMock).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      resolveWaveform({
        bucketMs: 100,
        peaks: [0.2, 0.8, 0.4],
        noAudio: false,
      } as backend.EditWaveform);
    });

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);
    expect(screen.queryByText(/Loading waveform/i)).not.toBeInTheDocument();
  });

  it("updates original duration to source.durationMs when plan is clean", async () => {
    const mock = createMockVideoRef(0, 120);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/inspected.mp4",
      revision: "rev-2",
      durationMs: 180_000,
      size: 2048,
      audioTracks: 1,
      hasOriginal: true,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 100,
      peaks: [0.1, 0.6],
      noAudio: false,
    } as backend.EditWaveform);

    render(
      <VideoEditPanel
        path="C:/videos/inspected.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-duration-original")).toHaveTextContent("3:00");
    });
    expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
  });

  it("shows distinct retry state when waveform fails while leaving editing usable", async () => {
    const mock = createMockVideoRef(10, 120);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/fail.mp4",
      revision: "rev-f",
      durationMs: 120_000,
      size: 512,
      audioTracks: 1,
      hasOriginal: true,
    } as backend.EditSource);
    getEditWaveformMock
      .mockRejectedValueOnce(new Error("waveform decode error"))
      .mockResolvedValueOnce({
        bucketMs: 100,
        peaks: [0.5, 0.9],
        noAudio: false,
      } as backend.EditWaveform);

    render(
      <VideoEditPanel
        path="C:/videos/fail.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry waveform/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/waveform decode error/i)).toBeInTheDocument();

    // Editing still works
    fireEvent.keyDown(document, { key: "s" });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    // Retry loads waveform and clears error
    fireEvent.click(screen.getByRole("button", { name: /Retry waveform/i }));
    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Retry waveform/i })).not.toBeInTheDocument();
  });

  it("distinguishes No audio and Silent track states", async () => {
    const mock = createMockVideoRef(0, 60);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/noaudio.mp4",
      revision: "rev-na",
      durationMs: 60_000,
      size: 512,
      audioTracks: 0,
      hasOriginal: true,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 100,
      peaks: [],
      noAudio: true,
    } as backend.EditWaveform);

    const { rerender } = render(
      <VideoEditPanel
        path="C:/videos/noaudio.mp4"
        durationMs={60_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/No audio/i)).toBeInTheDocument();
    });

    // Switch to a silent track (has audio, all peaks zero)
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/silent.mp4",
      revision: "rev-s",
      durationMs: 60_000,
      size: 512,
      audioTracks: 1,
      hasOriginal: true,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 100,
      peaks: [0, 0, 0, 0],
      noAudio: false,
    } as backend.EditWaveform);

    rerender(
      <VideoEditPanel
        path="C:/videos/silent.mp4"
        durationMs={60_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Silent track/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/No audio/i)).not.toBeInTheDocument();
  });

  it("reviews loading screen, long menu, and cinematic with no automatic removal and supports Undo/Redo and Restore", async () => {
    const mock = createMockVideoRef(0, 180);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/review.mp4",
      revision: "rev-r",
      durationMs: 180_000,
      size: 4096,
      audioTracks: 1,
      hasOriginal: true,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.3, 0.01, 0.5],
      noAudio: false,
    } as backend.EditWaveform);
    detectEditPausesMock.mockResolvedValue([
      {
        id: "loading",
        reason: "Loading screen",
        startMs: 10_000,
        endMs: 25_000,
      },
      {
        id: "menu",
        reason: "Long menu",
        startMs: 40_000,
        endMs: 70_000,
      },
      {
        id: "cinematic",
        reason: "Cinematic",
        startMs: 100_000,
        endMs: 120_000,
      },
    ] as backend.PauseCandidate[]);

    render(
      <VideoEditPanel
        path="C:/videos/review.mp4"
        durationMs={180_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));

    await waitFor(() => {
      expect(screen.getByTestId("pause-review-item-loading")).toBeInTheDocument();
    });

    expect(detectEditPausesMock).toHaveBeenCalledWith(
      expect.any(String),
      "C:/videos/review.mp4",
      "rev-r",
    );

    // No automatic removal on scan
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("3:00");

    // Keep loading screen, remove long menu, leave cinematic pending
    fireEvent.click(screen.getByRole("button", { name: /Keep Loading screen/i }));
    fireEvent.click(screen.getByRole("button", { name: /Remove Long menu/i }));

    // Only the menu (30s) is excluded in totals
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:30");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:30");

    // Overlays reflect Keep / Remove / Pending
    expect(screen.getByTestId("pause-overlay-loading")).toHaveAttribute("data-decision", "keep");
    expect(screen.getByTestId("pause-overlay-menu")).toHaveAttribute("data-decision", "remove");
    expect(screen.getByTestId("pause-overlay-cinematic")).toHaveAttribute("data-decision", "pending");

    // Pause suggestions create visual subdivision boundaries on the timeline
    // Boundaries: 0, 10s, 25s, 40s, 70s, 100s, 120s, 180s => 7 segments
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(7);

    // Clicking inside a pause overlay focuses counterpart row and seeks to the clicked coordinate
    const track = screen.getByTestId("edit-timeline-track");
    vi.spyOn(track, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      right: 1800,
      top: 0,
      bottom: 60,
      width: 1800,
      height: 60,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.click(screen.getByTestId("pause-overlay-cinematic"), { clientX: 1100 }); // 110s inside [100s, 120s]
    expect(screen.getByTestId("pause-review-item-cinematic")).toHaveAttribute("data-active", "true");
    expect(mock.getTime()).toBe(110);

    // Preview original plays removed candidate
    fireEvent.click(screen.getByRole("button", { name: /Preview original Long menu/i }));
    expect(mock.getTime()).toBe(40);
    expect(mock.play).toHaveBeenCalled();

    // Stop and run final preview -> skips menu (40s -> 70s)
    fireEvent.click(screen.getByRole("button", { name: /Stop preview/i }));
    mock.setTime(39);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "p" });
    mock.setTime(40);
    fireEvent.timeUpdate(mock.el);
    expect(mock.getTime()).toBe(70);
    fireEvent.click(screen.getByRole("button", { name: /Stop preview/i }));

    // Undo and Redo update both list and overlays
    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.getByTestId("pause-overlay-menu")).toHaveAttribute("data-decision", "pending");
    expect(screen.getByTestId("pause-status-menu")).toHaveTextContent("Pending");

    fireEvent.keyDown(document, { key: "y", ctrlKey: true });
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:30");
    expect(screen.getByTestId("pause-overlay-menu")).toHaveAttribute("data-decision", "remove");

    // Restore from cut list updates the review decision so it is no longer removed
    fireEvent.click(screen.getByRole("button", { name: /Restore cut 1/i }));
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.getByTestId("pause-status-menu")).toHaveTextContent("Kept");
    expect(screen.getByTestId("pause-overlay-menu")).toHaveAttribute("data-decision", "keep");
  });

  it("handles scan cancel, empty result, error retry, and stale source results without affecting manual cuts", async () => {
    const mock = createMockVideoRef(10, 120);
    let rejectFirst!: (err: Error) => void;
    let resolveStale!: (items: backend.PauseCandidate[]) => void;

    inspectEditSourceMock.mockImplementation(async (p) => ({
      path: p,
      revision: `rev-${p}`,
      durationMs: 120_000,
      size: 1000,
      audioTracks: 1,
      hasOriginal: true,
    } as backend.EditSource));
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);

    detectEditPausesMock
      .mockImplementationOnce(() => new Promise(() => {})) // will cancel
      .mockImplementationOnce(() => new Promise((_, rej) => { rejectFirst = rej; })) // will error
      .mockResolvedValueOnce([]) // empty state
      .mockImplementationOnce(() => new Promise((res) => { resolveStale = res; })); // stale across source switch

    const { rerender } = render(
      <VideoEditPanel
        path="C:/videos/a.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    // Add manual split first
    fireEvent.keyDown(document, { key: "s" });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    // 1. Start and cancel scan
    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Cancel pause scan/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Cancel pause scan/i }));
    expect(cancelEditJobMock).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    // 2. Start and fail scan -> shows error & retry
    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));
    await act(async () => {
      rejectFirst(new Error("detector failed"));
    });
    await waitFor(() => {
      expect(screen.getByText(/detector failed/i)).toBeInTheDocument();
    });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    // 3. Retry -> empty detections
    fireEvent.click(screen.getByRole("button", { name: /Retry pause detection/i }));
    await waitFor(() => {
      expect(screen.getByText(/No pauses detected/i)).toBeInTheDocument();
    });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    // 4. Start scan on source A, switch to source B before it resolves -> stale ignored
    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));
    rerender(
      <VideoEditPanel
        path="C:/videos/b.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await act(async () => {
      resolveStale([
        {
          id: "stale",
          reason: "Stale pause",
          startMs: 5_000,
          endMs: 15_000,
        },
      ] as backend.PauseCandidate[]);
    });

    expect(screen.queryByTestId("pause-review-item-stale")).not.toBeInTheDocument();
  });

  it("reattaches to an active scan across A -> B -> A navigation and exposes job-specific cancel on return", async () => {
    const mock = createMockVideoRef(0, 120);
    inspectEditSourceMock.mockImplementation(async (p) => ({
      path: p,
      revision: `rev-${p}`,
      durationMs: 120_000,
      size: 1000,
      audioTracks: 1,
      hasOriginal: false,
    } as backend.EditSource));
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);
    detectEditPausesMock.mockImplementationOnce(() => new Promise(() => {}));

    const { rerender } = render(
      <VideoEditPanel
        path="C:/videos/a.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Cancel pause scan/i })).toBeInTheDocument();
    });
    const startedJobId = detectEditPausesMock.mock.calls[0]?.[0];
    expect(startedJobId).toBeTruthy();

    // Navigate to B: A keeps running, B shows idle
    rerender(
      <VideoEditPanel
        path="C:/videos/b.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );
    expect(cancelEditJobMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("pause-scan-status")).not.toBeInTheDocument();

    // Return to A mid-scan: reattaches and offers Cancel for A's jobId
    rerender(
      <VideoEditPanel
        path="C:/videos/a.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Cancel pause scan/i })).toBeInTheDocument();
    });
    expect(detectEditPausesMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Cancel pause scan/i }));
    expect(cancelEditJobMock).toHaveBeenCalledTimes(1);
    expect(cancelEditJobMock).toHaveBeenCalledWith(startedJobId);
  });

  it("reviews a 2-hour file with 30m accepted pause, kept loading screen, and pending suggestion; sends only accepted range and resets on success", async () => {
    const mock = createMockVideoRef(0, TWO_HOURS_MS / 1000);
    const onReleaseMedia = vi.fn();
    const onReloadMedia = vi.fn();

    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/session.mp4",
      revision: "rev-1",
      durationMs: TWO_HOURS_MS,
      size: 5000,
      audioTracks: 1,
      hasOriginal: false,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.3, 0.01, 0.5],
      noAudio: false,
    } as backend.EditWaveform);
    detectEditPausesMock.mockResolvedValue([
      {
        id: "loading",
        reason: "Loading screen",
        startMs: 60_000,
        endMs: 120_000,
      },
      {
        id: "break",
        reason: "Long break",
        startMs: FORTY_FIVE_MIN_SEC * 1000,
        endMs: SEVENTY_FIVE_MIN_SEC * 1000,
      },
      {
        id: "menu",
        reason: "Pending menu",
        startMs: 100 * 60 * 1000,
        endMs: 102 * 60 * 1000,
      },
    ] as backend.PauseCandidate[]);

    let enqueuedItem!: EditQueueItem;
    enqueueVideoEditMock.mockImplementationOnce(async (req) => {
      enqueuedItem = {
        jobId: "save-job-1",
        path: req.path,
        fileName: "session.mp4",
        revision: req.revision,
        mode: req.mode,
        status: "running",
        stage: "render",
        percent: 0,
        cancellable: true,
        enqueuedAt: Date.now(),
      };
      getEditQueueMock.mockResolvedValueOnce([enqueuedItem]);
      return enqueuedItem;
    });

    render(
      <VideoEditPanel
        path="C:/videos/session.mp4"
        durationMs={TWO_HOURS_MS}
        videoRef={mock.ref}
        onClose={vi.fn()}
        onReleaseMedia={onReleaseMedia}
        onReloadMedia={onReloadMedia}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));
    await waitFor(() => {
      expect(screen.getByTestId("pause-review-item-break")).toBeInTheDocument();
    });

    // Keep loading screen, accept long break, leave pending menu pending
    fireEvent.click(screen.getByRole("button", { name: /Keep Loading screen/i }));
    fireEvent.click(screen.getByRole("button", { name: /Remove Long break/i }));

    // Open save dialog
    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    const dialog = screen.getByRole("dialog", { name: /save edited video/i });
    expect(screen.getByTestId("save-dialog-final")).toHaveTextContent("1:30:00");
    expect(dialog).toHaveTextContent(/1 pending suggestion/i);

    // Cancel confirmation sends no writes
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(enqueueVideoEditMock).not.toHaveBeenCalled();

    // Reopen and confirm save
    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));

    await waitFor(() => {
      expect(enqueueVideoEditMock).toHaveBeenCalledTimes(1);
    });
    const [req] = enqueueVideoEditMock.mock.calls[0];
    expect(req).toEqual({
      path: "C:/videos/session.mp4",
      revision: "rev-1",
      mode: "precise",
      removed: [
        {
          startMs: FORTY_FIVE_MIN_SEC * 1000,
          endMs: SEVENTY_FIVE_MIN_SEC * 1000,
        },
      ],
    });

    // Media is NOT released during render stage
    expect(onReleaseMedia).not.toHaveBeenCalled();

    // Mismatched progress event is ignored
    act(() => {
      useProcessingQueueStore.getState().applyEditProgress({
        jobId: "other-job",
        path: "C:/videos/session.mp4",
        revision: "rev-1",
        stage: "verify",
        percent: 99,
        cancellable: false,
      });
    });
    expect(screen.queryByText(/99%/)).not.toBeInTheDocument();

    // Matching progress event updates UI and exposes Cancel while cancellable
    act(() => {
      useProcessingQueueStore.getState().applyEditProgress({
        jobId: "save-job-1",
        path: "C:/videos/session.mp4",
        revision: "rev-1",
        stage: "render",
        percent: 42,
        etaSeconds: 80,
        cancellable: true,
      });
    });
    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent(/42%/);
    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent(/~1m 20s left/);
    expect(screen.getByRole("button", { name: /Cancel save/i })).toBeInTheDocument();

    // Commit stage releases media, hides Cancel, and blocks accidental Escape dismissal
    act(() => {
      useProcessingQueueStore.getState().applyEditProgress({
        jobId: "save-job-1",
        path: "C:/videos/session.mp4",
        revision: "rev-1",
        stage: "commit",
        percent: 95,
        cancellable: false,
      });
    });
    expect(onReleaseMedia).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Cancel save/i })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("edit-save-progress")).toBeInTheDocument();

    // Transition to done -> reloads edited primary and resets plan
    act(() => {
      useProcessingQueueStore.getState().setEditItems([
        {
          ...enqueuedItem,
          status: "done",
          stage: "commit",
          percent: 100,
          cancellable: false,
          result: {
            path: "C:/videos/session.mp4",
            revision: "rev-2",
            durationMs: 90 * 60 * 1000,
            size: 3800,
            hasOriginal: true,
          } as backend.EditResult,
        },
      ]);
    });

    expect(onReloadMedia).toHaveBeenCalledWith("rev-2", true);
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.queryByTestId("edit-save-progress")).not.toBeInTheDocument();
  });

  it("disables save when a pending, active, or resumable queue entry targets this path", async () => {
    const mock = createMockVideoRef(10, 120);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/queued.mp4",
      revision: "rev-q",
      durationMs: 120_000,
      size: 1000,
      audioTracks: 1,
      hasOriginal: false,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);

    render(
      <VideoEditPanel
        path="C:/videos/queued.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    // Make a cut so save would otherwise be enabled
    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(25);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });
    fireEvent.keyDown(document, { key: "Delete" });

    const saveTrigger = screen.getByRole("button", { name: /Review and save/i });
    expect(saveTrigger).not.toBeDisabled();

    // Add resumable interrupted queue entry targeting this path
    act(() => {
      useAppStore.getState().setQueue([
        {
          id: "q-1",
          videoPath: "C:/videos/queued.mp4",
          videoName: "queued.mp4",
          size: 1000,
          title: "Queued",
          description: "",
          privacy: "private",
          status: "interrupted",
          progress: 20,
          resumable: true,
        },
      ]);
    });

    expect(saveTrigger).toBeDisabled();
    expect(screen.getByTestId("edit-save-blocked-reason")).toHaveTextContent(/upload queue/i);
  });

  it("retains cuts on failure, offers Retry with Precise on precise-required, and leaves queue untouched", async () => {
    const mock = createMockVideoRef(10, 120);
    const onReloadMedia = vi.fn();
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/retry.mp4",
      revision: "rev-p",
      durationMs: 120_000,
      size: 1000,
      audioTracks: 1,
      hasOriginal: false,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);

    let failItem!: EditQueueItem;
    let passItem!: EditQueueItem;
    enqueueVideoEditMock
      .mockImplementationOnce(async (req) => {
        failItem = {
          jobId: "retry-job-1",
          path: req.path,
          fileName: "retry.mp4",
          revision: req.revision,
          mode: req.mode,
          status: "running",
          stage: "render",
          percent: 10,
          cancellable: true,
          enqueuedAt: Date.now(),
        };
        getEditQueueMock.mockResolvedValueOnce([failItem]);
        return failItem;
      })
      .mockImplementationOnce(async (req) => {
        passItem = {
          jobId: "retry-job-2",
          path: req.path,
          fileName: "retry.mp4",
          revision: req.revision,
          mode: req.mode,
          status: "running",
          stage: "render",
          percent: 10,
          cancellable: true,
          enqueuedAt: Date.now(),
        };
        getEditQueueMock.mockResolvedValueOnce([passItem]);
        return passItem;
      });

    render(
      <VideoEditPanel
        path="C:/videos/retry.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
        onReloadMedia={onReloadMedia}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(25);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });
    fireEvent.keyDown(document, { key: "Delete" });

    // Confirm Fast mode -> job fails with precise-required
    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    fireEvent.click(screen.getByRole("radio", { name: /fast/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));

    await waitFor(() => {
      expect(enqueueVideoEditMock).toHaveBeenCalledTimes(1);
    });

    act(() => {
      useProcessingQueueStore.getState().setEditItems([
        {
          ...failItem,
          status: "error",
          error: "these cuts require Precise mode: keyframe mismatch",
          preciseRequired: true,
          cancellable: false,
        },
      ]);
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry with Precise/i })).toBeInTheDocument();
    });

    // Cuts retained, queue untouched
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:15");
    expect(useAppStore.getState().queue).toHaveLength(0);

    // Retry with Precise sends mode: "precise" and retains same cut
    fireEvent.click(screen.getByRole("button", { name: /Retry with Precise/i }));
    await waitFor(() => {
      expect(enqueueVideoEditMock).toHaveBeenCalledTimes(2);
    });
    expect(enqueueVideoEditMock.mock.calls[1][0]).toMatchObject({
      path: "C:/videos/retry.mp4",
      revision: "rev-p",
      mode: "precise",
      removed: [{ startMs: 10_000, endMs: 25_000 }],
    });

    act(() => {
      useProcessingQueueStore.getState().setEditItems([
        {
          ...passItem,
          status: "done",
          stage: "commit",
          percent: 100,
          cancellable: false,
          result: {
            path: "C:/videos/retry.mp4",
            revision: "rev-p2",
            durationMs: 105_000,
            size: 900,
            hasOriginal: true,
          } as backend.EditResult,
        },
      ]);
    });

    expect(onReloadMedia).toHaveBeenCalledWith("rev-p2", true);
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
  });

  it("hides Restore original when no verified original backup exists", async () => {
    const mock = createMockVideoRef(0, 120);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/no-backup.mp4",
      revision: "rev-1",
      durationMs: 120_000,
      size: 1000,
      audioTracks: 1,
      hasOriginal: false,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);

    render(
      <VideoEditPanel
        path="C:/videos/no-backup.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    expect(
      screen.queryByRole("button", { name: /Restore original/i }),
    ).not.toBeInTheDocument();
  });

  it("requires confirmation with filename and warnings, preserves cuts on cancel, and restores focus", async () => {
    const mock = createMockVideoRef(10, 120);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/session.mp4",
      revision: "rev-2",
      durationMs: 120_000,
      size: 1000,
      audioTracks: 1,
      hasOriginal: true,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);

    render(
      <VideoEditPanel
        path="C:/videos/session.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    const trigger = await screen.findByRole("button", {
      name: /Restore original/i,
    });

    // Make a pending cut
    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(25);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });
    fireEvent.keyDown(document, { key: "Delete" });
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:15");

    // Open confirm dialog
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("alertdialog", { name: /Restore original/i });
    expect(dialog).toHaveTextContent("session.mp4");
    expect(dialog).toHaveTextContent(/replace/i);
    expect(dialog).toHaveTextContent(/pending edits/i);
    expect(dialog).toHaveTextContent(/YouTube/i);

    // Cancel preserves cuts, makes no binding call, and returns focus
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByRole("alertdialog", { name: /Restore original/i }),
    ).not.toBeInTheDocument();
    expect(restoreVideoOriginalMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:15");
    expect(document.activeElement).toBe(trigger);

    // Escape also cancels safely
    fireEvent.click(trigger);
    expect(
      screen.getByRole("alertdialog", { name: /Restore original/i }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("alertdialog", { name: /Restore original/i }),
    ).not.toBeInTheDocument();
    expect(restoreVideoOriginalMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:15");
  });

  it("restores full recording once on confirm, tracks cancellable stages, resets analysis, and keeps backup", async () => {
    const mock = createMockVideoRef(10, 90);
    const onReleaseMedia = vi.fn();
    const onReloadMedia = vi.fn();
    inspectEditSourceMock
      .mockResolvedValueOnce({
        path: "C:/videos/session.mp4",
        revision: "rev-edited",
        durationMs: 90_000,
        size: 800,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: "C:/videos/session.mp4",
        revision: "rev-restored",
        durationMs: 120_000,
        size: 1200,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);
    detectEditPausesMock.mockResolvedValue([
      {
        id: "pause-1",
        startMs: 5_000,
        endMs: 15_000,
        reason: "Long break",
      } as backend.PauseCandidate,
    ]);

    let resolveRestore!: (res: backend.EditResult) => void;
    restoreVideoOriginalMock.mockImplementation(
      () =>
        new Promise((res) => {
          resolveRestore = res;
        }),
    );

    render(
      <VideoEditPanel
        path="C:/videos/session.mp4"
        durationMs={90_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
        onReleaseMedia={onReleaseMedia}
        onReloadMedia={onReloadMedia}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    // Run pause analysis and create a pending cut
    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));
    await waitFor(() => {
      expect(screen.getByTestId("pause-review-item-pause-1")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Remove Long break/i }));
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:10");

    // Open and confirm restore
    fireEvent.click(screen.getByRole("button", { name: /Restore original/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore original" }));

    expect(onReleaseMedia).toHaveBeenCalledTimes(1);
    expect(restoreVideoOriginalMock).toHaveBeenCalledTimes(1);
    const [jobId, restorePath, restoreRevision] = restoreVideoOriginalMock.mock.calls[0];
    expect(restorePath).toBe("C:/videos/session.mp4");
    expect(restoreRevision).toBe("rev-edited");
    expect(restoreVideoOriginalMock.mock.calls[0]).toHaveLength(3);

    // Mismatched progress ignored
    act(() => {
      emitProgress({
        jobId: "other-job",
        path: "C:/videos/session.mp4",
        revision: "rev-edited",
        stage: "restore",
        percent: 88,
        cancellable: false,
      });
    });
    expect(screen.queryByText(/88%/)).not.toBeInTheDocument();

    // Matching progress shows cancel while cancellable
    act(() => {
      emitProgress({
        jobId,
        path: "C:/videos/session.mp4",
        revision: "rev-edited",
        stage: "restore",
        percent: 45,
        cancellable: true,
      });
    });
    expect(screen.getByTestId("edit-restore-progress")).toHaveTextContent(/45%/);
    fireEvent.click(screen.getByRole("button", { name: /Cancel restore/i }));
    expect(cancelEditJobMock).toHaveBeenCalledWith(jobId);

    // Commit stage hides cancel and blocks Escape
    act(() => {
      emitProgress({
        jobId,
        path: "C:/videos/session.mp4",
        revision: "rev-edited",
        stage: "commit",
        percent: 95,
        cancellable: false,
      });
    });
    expect(
      screen.queryByRole("button", { name: /Cancel restore/i }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("edit-restore-progress")).toBeInTheDocument();

    // Resolve restore
    await act(async () => {
      resolveRestore({
        path: "C:/videos/session.mp4",
        revision: "rev-restored",
        durationMs: 120_000,
        size: 1200,
        hasOriginal: true,
      } as backend.EditResult);
    });

    expect(onReloadMedia).toHaveBeenCalledWith("rev-restored", true);
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.queryByTestId("pause-review-item-pause-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("edit-restore-success")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Restore original/i }),
    ).toBeInTheDocument();
    expect(inspectEditSourceMock).toHaveBeenCalledTimes(2);
  });

  it("retains pending cuts on corrupted original and stale revision errors and allows retry", async () => {
    const mock = createMockVideoRef(10, 120);
    const onReloadMedia = vi.fn();
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/corrupt.mp4",
      revision: "rev-c1",
      durationMs: 120_000,
      size: 1000,
      audioTracks: 1,
      hasOriginal: true,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);

    restoreVideoOriginalMock
      .mockRejectedValueOnce(new Error("original backup integrity error: digest mismatch"))
      .mockRejectedValueOnce(new Error("restore request revision is stale"))
      .mockResolvedValueOnce({
        path: "C:/videos/corrupt.mp4",
        revision: "rev-c2",
        durationMs: 120_000,
        size: 1200,
        hasOriginal: true,
      } as backend.EditResult);

    render(
      <VideoEditPanel
        path="C:/videos/corrupt.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
        onReloadMedia={onReloadMedia}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    // Make a pending cut
    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(25);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });
    fireEvent.keyDown(document, { key: "Delete" });
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:15");

    // Attempt 1: corrupted original
    fireEvent.click(screen.getByRole("button", { name: /Restore original/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore original" }));

    await waitFor(() => {
      expect(screen.getByTestId("edit-restore-error")).toHaveTextContent(
        /digest mismatch/i,
      );
    });
    expect(onReloadMedia).toHaveBeenCalledWith("rev-c1", false);
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:15");

    // Attempt 2: retry -> stale revision
    fireEvent.click(screen.getByRole("button", { name: /Retry restore/i }));
    await waitFor(() => {
      expect(screen.getByTestId("edit-restore-error")).toHaveTextContent(/stale/i);
    });
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:15");

    // Attempt 3: retry -> succeeds
    fireEvent.click(screen.getByRole("button", { name: /Retry restore/i }));
    await waitFor(() => {
      expect(screen.getByTestId("edit-restore-success")).toBeInTheDocument();
    });
    expect(restoreVideoOriginalMock).toHaveBeenCalledTimes(3);
    expect(onReloadMedia).toHaveBeenCalledWith("rev-c2", true);
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
  });

  it("disables Restore original when a concurrent upload targets the video", async () => {
    const mock = createMockVideoRef(0, 120);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/queued-restore.mp4",
      revision: "rev-q",
      durationMs: 120_000,
      size: 1000,
      audioTracks: 1,
      hasOriginal: true,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);

    render(
      <VideoEditPanel
        path="C:/videos/queued-restore.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    const trigger = await screen.findByRole("button", {
      name: /Restore original/i,
    });
    expect(trigger).not.toBeDisabled();

    act(() => {
      useAppStore.getState().setQueue([
        {
          id: "q-restore",
          videoPath: "C:/videos/queued-restore.mp4",
          videoName: "queued-restore.mp4",
          size: 1000,
          title: "Queued",
          description: "",
          privacy: "private",
          status: "uploading",
          progress: 50,
        },
      ]);
    });

    expect(trigger).toBeDisabled();
    expect(restoreVideoOriginalMock).not.toHaveBeenCalled();
  });

  it("keeps original recoverable when reopening after another save", async () => {
    const mock = createMockVideoRef(10, 120);
    inspectEditSourceMock
      .mockResolvedValueOnce({
        path: "C:/videos/reopen.mp4",
        revision: "rev-s1",
        durationMs: 120_000,
        size: 1000,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: "C:/videos/reopen.mp4",
        revision: "rev-s2",
        durationMs: 105_000,
        size: 900,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: "C:/videos/reopen.mp4",
        revision: "rev-s2",
        durationMs: 105_000,
        size: 900,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.5],
      noAudio: false,
    } as backend.EditWaveform);
    let reopenItem!: EditQueueItem;
    enqueueVideoEditMock.mockImplementationOnce(async (req) => {
      reopenItem = {
        jobId: "reopen-job-1",
        path: req.path,
        fileName: "reopen.mp4",
        revision: req.revision,
        mode: req.mode,
        status: "running",
        stage: "render",
        percent: 50,
        cancellable: true,
        enqueuedAt: Date.now(),
      };
      getEditQueueMock.mockResolvedValueOnce([reopenItem]);
      return reopenItem;
    });

    const { unmount } = render(
      <VideoEditPanel
        path="C:/videos/reopen.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    fireEvent.keyDown(document, { key: "i" });
    mock.setTime(25);
    fireEvent.timeUpdate(mock.el);
    fireEvent.keyDown(document, { key: "o" });
    fireEvent.keyDown(document, { key: "Delete" });

    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));

    await waitFor(() => {
      expect(enqueueVideoEditMock).toHaveBeenCalledTimes(1);
    });

    act(() => {
      useProcessingQueueStore.getState().setEditItems([
        {
          ...reopenItem,
          status: "done",
          stage: "commit",
          percent: 100,
          cancellable: false,
          result: {
            path: "C:/videos/reopen.mp4",
            revision: "rev-s2",
            durationMs: 105_000,
            size: 900,
            hasOriginal: true,
          } as backend.EditResult,
        },
      ]);
    });

    await waitFor(() => {
      expect(screen.getByTestId("edit-save-success")).toBeInTheDocument();
    });

    // Reopen editor
    unmount();
    render(
      <VideoEditPanel
        path="C:/videos/reopen.mp4"
        durationMs={105_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    const trigger = await screen.findByRole("button", {
      name: /Restore original/i,
    });
    expect(trigger).not.toBeDisabled();
  });

  it("preserves splits, excluded intervals, undo history, zoom, and playhead across width-only resizes without re-analyzing", async () => {
    const originalRO = globalThis.ResizeObserver;
    const observers: Array<{
      callback: ResizeObserverCallback;
      target: Element | null;
    }> = [];

    globalThis.ResizeObserver = class {
      callback: ResizeObserverCallback;
      target: Element | null = null;
      constructor(cb: ResizeObserverCallback) {
        this.callback = cb;
        observers.push(this);
      }
      observe(target: Element) {
        this.target = target;
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      const mock = createMockVideoRef(FORTY_FIVE_MIN_SEC, TWO_HOURS_MS / 1000);
      inspectEditSourceMock.mockResolvedValue({
        path: "C:/videos/resize.mp4",
        revision: "rev-r1",
        durationMs: TWO_HOURS_MS,
        size: 1024,
        audioTracks: 1,
        hasOriginal: false,
      } as backend.EditSource);
      getEditWaveformMock.mockResolvedValue({
        bucketMs: 1000,
        peaks: [0.3, 0.9, 0.4],
        noAudio: false,
      } as backend.EditWaveform);

      render(
        <VideoEditPanel
          path="C:/videos/resize.mp4"
          durationMs={TWO_HOURS_MS}
          videoRef={mock.ref}
          onClose={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
      });

      const inspectCallsBefore = inspectEditSourceMock.mock.calls.length;
      const waveformCallsBefore = getEditWaveformMock.mock.calls.length;

      // Split at 45:00 and 1:15:00, remove middle segment
      fireEvent.keyDown(document, { key: "s" });
      mock.setTime(SEVENTY_FIVE_MIN_SEC);
      fireEvent.timeUpdate(mock.el);
      fireEvent.keyDown(document, { key: "s" });

      const segments = screen.getAllByTestId("timeline-segment");
      fireEvent.doubleClick(segments[1]);
      fireEvent.keyDown(document, { key: "Delete" });

      // Zoom in once
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      const playheadBefore = screen.getByTestId("edit-playhead").style.left;
      const sourceTimeBefore = screen.getByTestId("edit-time-source").textContent;
      const editedTimeBefore = screen.getByTestId("edit-time-edited").textContent;

      // Trigger width-only ResizeObserver changes across 2199px, 2200px, and 3440px
      for (const nextWidth of [1280, 2199, 2200, 3440, 1920]) {
        act(() => {
          for (const obs of observers) {
            if (!obs.target) continue;
            obs.callback(
              [
                {
                  target: obs.target,
                  contentRect: {
                    width: nextWidth,
                    height: 54,
                    top: 0,
                    left: 0,
                    bottom: 54,
                    right: nextWidth,
                    x: 0,
                    y: 0,
                    toJSON: () => ({}),
                  },
                } as ResizeObserverEntry,
              ],
              obs as unknown as ResizeObserver,
            );
          }
        });
      }

      // No re-analysis or reload
      expect(inspectEditSourceMock.mock.calls.length).toBe(inspectCallsBefore);
      expect(getEditWaveformMock.mock.calls.length).toBe(waveformCallsBefore);

      // State preserved
      expect(screen.getAllByTestId("timeline-segment")).toHaveLength(3);
      expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("30:00");
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");
      expect(screen.getByTestId("edit-playhead").style.left).toBe(playheadBefore);
      expect(screen.getByTestId("edit-time-source")).toHaveTextContent(sourceTimeBefore ?? "");
      expect(screen.getByTestId("edit-time-edited")).toHaveTextContent(editedTimeBefore ?? "");

      // Undo history preserved
      fireEvent.keyDown(document, { key: "z", ctrlKey: true });
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");
    } finally {
      globalThis.ResizeObserver = originalRO;
    }
  });

  it("docks pause review beside media on ultrawide with sufficient pane width and preserves decisions and focus across 2199/2200 resizes", async () => {
    const originalMatchMedia = window.matchMedia;
    const originalRO = globalThis.ResizeObserver;

    type MqlListener = (e: MediaQueryListEvent) => void;
    let currentWidth = 1920;
    const mqlListeners = new Set<MqlListener>();

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return query.includes("2200px") ? currentWidth >= 2200 : false;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: MqlListener) => {
        mqlListeners.add(cb);
      },
      removeEventListener: (_type: string, cb: MqlListener) => {
        mqlListeners.delete(cb);
      },
      addListener: (cb: MqlListener) => {
        mqlListeners.add(cb);
      },
      removeListener: (cb: MqlListener) => {
        mqlListeners.delete(cb);
      },
      dispatchEvent: () => true,
    }));

    const observers: Array<{
      callback: ResizeObserverCallback;
      target: Element | null;
    }> = [];

    class MockResizeObserver {
      callback: ResizeObserverCallback;
      target: Element | null = null;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push(this);
      }
      observe(target: Element) {
        this.target = target;
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const emitResize = (viewportWidth: number, paneWidth: number) => {
      currentWidth = viewportWidth;
      Object.defineProperty(window, "innerWidth", {
        writable: true,
        configurable: true,
        value: viewportWidth,
      });
      act(() => {
        const matches = viewportWidth >= 2200;
        for (const cb of mqlListeners) {
          cb({ matches, media: "(min-width: 2200px)" } as MediaQueryListEvent);
        }
        for (const obs of observers) {
          if (!obs.target) continue;
          obs.callback(
            [
              {
                target: obs.target,
                contentRect: {
                  width: paneWidth,
                  height: 600,
                  top: 0,
                  left: 0,
                  bottom: 600,
                  right: paneWidth,
                  x: 0,
                  y: 0,
                  toJSON: () => ({}),
                },
              } as ResizeObserverEntry,
            ],
            obs as unknown as ResizeObserver,
          );
        }
      });
    };

    try {
      inspectEditSourceMock.mockResolvedValueOnce({
        path: "C:/videos/session.mp4",
        revision: "rev-uw",
        durationMs: 180_000,
        size: 1000,
        audioTracks: 1,
        hasOriginal: false,
      } as backend.EditSource);
      getEditWaveformMock.mockResolvedValueOnce({
        path: "C:/videos/session.mp4",
        revision: "rev-uw",
        bucketMs: 1000,
        peaks: Array.from({ length: 180 }, () => 0.5),
        noAudio: false,
      } as backend.EditWaveform);
      detectEditPausesMock.mockResolvedValueOnce([
        {
          id: "pause-loading",
          startMs: 10_000,
          endMs: 25_000,
          reason: "Loading screen",
        },
        {
          id: "pause-menu",
          startMs: 40_000,
          endMs: 70_000,
          reason: "Menu idle",
        },
        {
          id: "pause-quiet",
          startMs: 100_000,
          endMs: 120_000,
          reason: "Quiet dialogue",
        },
      ] as backend.PauseCandidate[]);

      const mock = createMockVideoRef(0, 180);
      render(
        <VideoEditPanel
          path="C:/videos/session.mp4"
          durationMs={180_000}
          videoRef={mock.ref}
          onClose={vi.fn()}
          mediaSlot={<div data-testid="mock-video-media">video</div>}
        />,
      );

      await waitFor(() => {
        expect(inspectEditSourceMock).toHaveBeenCalled();
      });

      const section = screen.getByRole("region", { name: "Video edit mode" });
      const mediaNodeBefore = screen.getByTestId("mock-video-media");

      // Standard 1920x1080 -> stacked layout
      emitResize(1920, 1600);
      expect(section).toHaveAttribute("data-edit-layout", "standard");
      expect(screen.getByTestId("pause-review-panel")).toHaveAttribute("data-layout", "stacked");

      // Detect pauses (no cut accepted implicitly)
      fireEvent.click(screen.getByRole("button", { name: "Detect pauses" }));
      await waitFor(() => {
        expect(screen.getByTestId("pause-review-item-pause-loading")).toBeInTheDocument();
      });
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("3:00");

      // Mark loading screen Keep, menu idle Remove, leave quiet pending
      const keepLoadingBtn = screen.getByRole("button", { name: "Keep Loading screen" });
      fireEvent.click(keepLoadingBtn);
      fireEvent.click(screen.getByRole("button", { name: "Remove Menu idle" }));
      expect(screen.getByTestId("pause-status-pause-loading")).toHaveTextContent("Kept");
      expect(screen.getByTestId("pause-status-pause-menu")).toHaveTextContent("Removed");
      expect(screen.getByTestId("pause-status-pause-quiet")).toHaveTextContent("Pending");
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:30");

      // Focus the Keep button before resizing across the 2199/2200 breakpoint
      keepLoadingBtn.focus();
      expect(document.activeElement).toBe(keepLoadingBtn);

      // Resize across 2199 -> 2200 -> 3440 (ultrawide with sufficient pane width)
      emitResize(2199, 1800);
      expect(section).toHaveAttribute("data-edit-layout", "standard");

      emitResize(2200, 1800);
      expect(section).toHaveAttribute("data-edit-layout", "ultrawide");
      expect(screen.getByTestId("pause-review-panel")).toHaveAttribute("data-layout", "sidebar");
      expect(section.style.gridTemplateColumns).toBe("minmax(0, 1fr) clamp(360px, 28%, 480px)");

      // Focus, DOM node identity, decisions, and final duration are preserved
      expect(document.activeElement).toBe(keepLoadingBtn);
      expect(screen.getByTestId("mock-video-media")).toBe(mediaNodeBefore);
      expect(screen.getByTestId("pause-status-pause-loading")).toHaveTextContent("Kept");
      expect(screen.getByTestId("pause-status-pause-menu")).toHaveTextContent("Removed");
      expect(screen.getByTestId("pause-status-pause-quiet")).toHaveTextContent("Pending");
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:30");

      // Ultrawide viewport with narrow pane (< 1200px) falls back cleanly to stacked
      emitResize(3440, 1000);
      expect(section).toHaveAttribute("data-edit-layout", "standard");
      expect(screen.getByTestId("pause-review-panel")).toHaveAttribute("data-layout", "stacked");

      // Back to 3440 full pane -> ultrawide sidebar again, then back to 1536 and 1024
      emitResize(3440, 3000);
      expect(section).toHaveAttribute("data-edit-layout", "ultrawide");

      emitResize(2752, 2300);
      expect(section).toHaveAttribute("data-edit-layout", "ultrawide");

      emitResize(1536, 1200);
      expect(section).toHaveAttribute("data-edit-layout", "standard");

      emitResize(1024, 900);
      expect(section).toHaveAttribute("data-edit-layout", "standard");
      expect(document.activeElement).toBe(keepLoadingBtn);
      expect(screen.getByTestId("pause-status-pause-loading")).toHaveTextContent("Kept");
      expect(screen.getByTestId("pause-status-pause-menu")).toHaveTextContent("Removed");
      expect(screen.getByTestId("pause-status-pause-quiet")).toHaveTextContent("Pending");
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:30");
    } finally {
      window.matchMedia = originalMatchMedia;
      globalThis.ResizeObserver = originalRO;
    }
  });

  it("seeds cached pause suggestions once on a pristine editor without cuts, dirty flag, or undo history", async () => {
    const mock = createMockVideoRef(0, 120);
    const onDirtyChange = vi.fn();
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/cached.mp4",
      revision: "rev-cached-1",
      durationMs: 120_000,
      size: 1024,
      audioTracks: 1,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      peaks: [0.2, 0.5, 0.3],
      bucketMs: 1000,
      noAudio: false,
    } as backend.EditWaveform);
    getCachedPausesMock.mockResolvedValue({
      hit: true,
      items: [
        { id: "c-1", reason: "low-motion", startMs: 10_000, endMs: 25_000 },
      ],
    } as backend.CachedPauses);

    render(
      <VideoEditPanel
        path="C:/videos/cached.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
        onDirtyChange={onDirtyChange}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("pause-review-item-c-1")).toBeInTheDocument();
    });

    expect(detectEditPausesMock).not.toHaveBeenCalled();
    expect(getEditWaveformMock).toHaveBeenCalled();
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00");
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
  });

  it("shows completed-empty status on an empty cache hit and offers explicit load when manual cuts exist", async () => {
    const mock = createMockVideoRef(10, 120);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/empty-cache.mp4",
      revision: "rev-empty-1",
      durationMs: 120_000,
      size: 1024,
      audioTracks: 1,
    } as backend.EditSource);
    getCachedPausesMock.mockResolvedValue({
      hit: true,
      items: [],
    } as unknown as backend.CachedPauses);

    const { unmount } = render(
      <VideoEditPanel
        path="C:/videos/empty-cache.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("cached-pauses-status")).toHaveTextContent(
        "No pauses found in analysis cache",
      );
    });
    expect(screen.getByRole("button", { name: "Detect pauses" })).toBeEnabled();
    expect(detectEditPausesMock).not.toHaveBeenCalled();
    unmount();

    // Deferred cache hit arrives after a manual split -> shows explicit prompt
    let resolveCache!: (value: backend.CachedPauses) => void;
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/manual-first.mp4",
      revision: "rev-manual-1",
      durationMs: 120_000,
      size: 1024,
      audioTracks: 1,
    } as backend.EditSource);
    getCachedPausesMock.mockReturnValue(
      new Promise<backend.CachedPauses>((resolve) => {
        resolveCache = resolve;
      }),
    );

    render(
      <VideoEditPanel
        path="C:/videos/manual-first.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    // User splits manually before cache resolves
    fireEvent.keyDown(document, { key: "s" });
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    await act(async () => {
      resolveCache({
        hit: true,
        items: [{ id: "m-1", reason: "low-motion", startMs: 30_000, endMs: 45_000 }],
      } as backend.CachedPauses);
    });

    await waitFor(() => {
      expect(screen.getByTestId("cached-pauses-prompt")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("pause-review-item-m-1")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load cached suggestions" }));
    expect(screen.getByTestId("pause-review-item-m-1")).toBeInTheDocument();
    expect(screen.queryByTestId("cached-pauses-prompt")).not.toBeInTheDocument();
    // Manual split preserved, pause suggestion adds visual subdivisions, no cut created automatically
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(4);
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
  });

  it("exposes optional quiet audio toggle off by default with zero edit/Wails side effects and resets on source change", async () => {
    const mock = createMockVideoRef(0, 20);
    const onDirtyChange = vi.fn();
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/quiet-a.mp4",
      revision: "rev-qa-1",
      durationMs: 20_000,
      size: 1024,
      audioTracks: 1,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      // 20 buckets of 1000ms: [0, 6000) quiet (6s), [6000, 10000) loud, [10000, 16000) quiet (6s), [16000, 20000) loud
      peaks: [
        0.0, 0.01, 0.005, 0.0, 0.01, 0.0,
        0.4, 0.5, 0.3, 0.2,
        0.0, 0.0, 0.01, 0.0, 0.0, 0.005,
        0.6, 0.7, 0.5, 0.4,
      ],
      bucketMs: 1000,
      noAudio: false,
    } as backend.EditWaveform);

    const { rerender } = render(
      <VideoEditPanel
        path="C:/videos/quiet-a.mp4"
        durationMs={20_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
        onDirtyChange={onDirtyChange}
      />,
    );

    const toggle = await screen.findByTestId("quiet-audio-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("quiet-audio-count")).toHaveTextContent("(2)");
    expect(screen.getByTestId("edit-waveform-status")).toHaveTextContent(
      /Low peak level.*not speech detection/i,
    );

    const inspectCalls = inspectEditSourceMock.mock.calls.length;
    const waveformCalls = getEditWaveformMock.mock.calls.length;
    const detectCalls = detectEditPausesMock.mock.calls.length;
    const cachedCalls = getCachedPausesMock.mock.calls.length;

    // Toggle on, off, and back on before switching source
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    // Zero extra Wails calls, zero pause reviews, zero cuts, not dirty, Undo disabled
    expect(inspectEditSourceMock.mock.calls.length).toBe(inspectCalls);
    expect(getEditWaveformMock.mock.calls.length).toBe(waveformCalls);
    expect(detectEditPausesMock.mock.calls.length).toBe(detectCalls);
    expect(getCachedPausesMock.mock.calls.length).toBe(cachedCalls);
    expect(screen.queryByTestId(/pause-review-item-/)).not.toBeInTheDocument();
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("0:20");
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);

    // Source change resets toggle to off and hides when audio is absent
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/no-audio-b.mp4",
      revision: "rev-nab-1",
      durationMs: 15_000,
      size: 512,
      audioTracks: 0,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      peaks: [],
      bucketMs: 1000,
      noAudio: true,
    } as backend.EditWaveform);

    rerender(
      <VideoEditPanel
        path="C:/videos/no-audio-b.mp4"
        durationMs={15_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
        onDirtyChange={onDirtyChange}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByTestId("quiet-audio-toggle")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("edit-waveform-status")).toHaveTextContent("No audio");
  });

  it("suggests pending quiet cuts with 3s preserved at each end, zero extra Wails calls, review actions, and independent highlight toggle", async () => {
    const mock = createMockVideoRef(0, 40);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/quiet-cut-a.mp4",
      revision: "rev-qc-1",
      durationMs: 40_000,
      size: 2048,
      audioTracks: 1,
    } as backend.EditSource);

    // 40 buckets of 1000ms: [0, 10s) loud, [10s, 30s) quiet (20s), [30s, 40s) loud
    const peaks = [
      ...Array.from({ length: 10 }, () => 0.4),
      ...Array.from({ length: 20 }, () => 0.005),
      ...Array.from({ length: 10 }, () => 0.5),
    ];
    getEditWaveformMock.mockResolvedValue({
      peaks,
      bucketMs: 1000,
      noAudio: false,
    } as backend.EditWaveform);

    render(
      <VideoEditPanel
        path="C:/videos/quiet-cut-a.mp4"
        durationMs={40_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    const suggestBtn = await screen.findByTestId("suggest-quiet-cuts");
    expect(suggestBtn).toBeEnabled();

    const inspectCalls = inspectEditSourceMock.mock.calls.length;
    const waveformCalls = getEditWaveformMock.mock.calls.length;
    const detectCalls = detectEditPausesMock.mock.calls.length;
    const cachedCalls = getCachedPausesMock.mock.calls.length;

    fireEvent.click(suggestBtn);

    const itemId = "quiet:rev-qc-1:13000-27000";
    const row = screen.getByTestId(`pause-review-item-${itemId}`);
    expect(row).toHaveAttribute("data-decision", "pending");
    expect(screen.getByTestId(`pause-overlay-${itemId}`)).toBeInTheDocument();
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("0:40");

    // Zero extra Wails calls
    expect(inspectEditSourceMock.mock.calls.length).toBe(inspectCalls);
    expect(getEditWaveformMock.mock.calls.length).toBe(waveformCalls);
    expect(detectEditPausesMock.mock.calls.length).toBe(detectCalls);
    expect(getCachedPausesMock.mock.calls.length).toBe(cachedCalls);

    // Toggle highlights on and off without clearing reviews
    const toggle = screen.getByTestId("quiet-audio-toggle");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId(`pause-review-item-${itemId}`)).toBeInTheDocument();

    // Remove decision updates duration; Undo/Redo work
    const removeBtn = row.querySelector('button[aria-label^="Remove "]') as HTMLButtonElement;
    fireEvent.click(removeBtn);
    expect(screen.getByTestId(`pause-status-${itemId}`)).toHaveTextContent("Removed");
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:14");
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("0:26");

    // Repeating Suggest quiet cuts preserves the existing decision
    fireEvent.click(suggestBtn);
    expect(screen.getByTestId(`pause-status-${itemId}`)).toHaveTextContent("Removed");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByTestId(`pause-status-${itemId}`)).toHaveTextContent("Pending");
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");

    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(screen.getByTestId(`pause-status-${itemId}`)).toHaveTextContent("Removed");
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:14");
  });

  it("confirms replacing untouched pending suggestions from the other detector and blocks replacing reviewed choices while preserving manual cuts", async () => {
    const mock = createMockVideoRef(5, 40);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/quiet-replace.mp4",
      revision: "rev-qr-1",
      durationMs: 40_000,
      size: 2048,
      audioTracks: 1,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      peaks: [
        ...Array.from({ length: 10 }, () => 0.4),
        ...Array.from({ length: 20 }, () => 0.005),
        ...Array.from({ length: 10 }, () => 0.5),
      ],
      bucketMs: 1000,
      noAudio: false,
    } as backend.EditWaveform);
    detectEditPausesMock.mockResolvedValue([
      {
        id: "motion-1",
        startMs: 1000,
        endMs: 5000,
        reason: "Low motion",
      },
    ] as backend.PauseCandidate[]);

    render(
      <VideoEditPanel
        path="C:/videos/quiet-replace.mp4"
        durationMs={40_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    const suggestBtn = await screen.findByTestId("suggest-quiet-cuts");

    // Add a manual split at 5s
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(2);

    // Load untouched pending motion suggestions
    fireEvent.click(screen.getByRole("button", { name: "Detect pauses" }));
    await screen.findByTestId("pause-review-item-motion-1");

    // Clicking Suggest quiet cuts prompts before replacing untouched pending motion suggestions
    fireEvent.click(suggestBtn);
    const dialog = screen.getByRole("alertdialog", { name: "Replace pending suggestions" });
    expect(dialog).toBeInTheDocument();

    // Cancel keeps motion suggestions untouched
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("pause-review-item-motion-1")).toBeInTheDocument();
    expect(screen.queryByTestId("pause-review-item-quiet:rev-qr-1:13000-27000")).not.toBeInTheDocument();

    // Confirm replaces with quiet suggestions and preserves manual split at 5s
    // (segments: [0,5], [5,13], [13,27], [27,40] due to manual split + active guide range)
    fireEvent.click(suggestBtn);
    fireEvent.click(screen.getByRole("button", { name: "Replace suggestions" }));
    const quietId = "quiet:rev-qr-1:13000-27000";
    expect(screen.getByTestId(`pause-review-item-${quietId}`)).toBeInTheDocument();
    expect(screen.queryByTestId("pause-review-item-motion-1")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("timeline-segment")).toHaveLength(4);
    expect(screen.getByTestId("edit-duration-removed")).toHaveTextContent("0:00");

    // Now mark quiet suggestion Keep -> reviewed choice blocks replacement by Detect pauses
    const quietRow = screen.getByTestId(`pause-review-item-${quietId}`);
    fireEvent.click(quietRow.querySelector('button[aria-label^="Keep "]') as HTMLButtonElement);
    fireEvent.click(screen.getByRole("button", { name: "Detect pauses" }));
    await waitFor(() => {
      expect(screen.getByTestId("quiet-cuts-status")).toHaveTextContent(/reviewed or adjusted/i);
    });
    expect(screen.getByTestId(`pause-review-item-${quietId}`)).toBeInTheDocument();
    expect(screen.queryByTestId("pause-review-item-motion-1")).not.toBeInTheDocument();
  });

  it("shows empty notice without clearing existing suggestions when no quiet runs exceed 6s, and hides control when waveform is invalid or loading", async () => {
    const mock = createMockVideoRef(0, 20);
    inspectEditSourceMock.mockResolvedValue({
      path: "C:/videos/short-quiet.mp4",
      revision: "rev-sq-1",
      durationMs: 20_000,
      size: 1024,
      audioTracks: 1,
    } as backend.EditSource);
    getEditWaveformMock.mockResolvedValue({
      // Only a 6000ms quiet run -> highlight count 1, but zero cut suggestions (> 6000ms required)
      peaks: [
        ...Array.from({ length: 6 }, () => 0),
        ...Array.from({ length: 14 }, () => 0.4),
      ],
      bucketMs: 1000,
      noAudio: false,
    } as backend.EditWaveform);

    render(
      <VideoEditPanel
        path="C:/videos/short-quiet.mp4"
        durationMs={20_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    const suggestBtn = await screen.findByTestId("suggest-quiet-cuts");
    expect(screen.getByTestId("quiet-audio-count")).toHaveTextContent("(1)");
    fireEvent.click(suggestBtn);
    expect(screen.getByTestId("quiet-cuts-status")).toHaveTextContent(/longer than 6s/i);
    expect(screen.queryByTestId(/pause-review-item-/)).not.toBeInTheDocument();
  });

  it("sends active save to background without cancelling, unlocks close, and shows inline banner with View in Queue", async () => {
    const mock = createMockVideoRef(0, 120);
    const onClose = vi.fn();
    const activeItem: EditQueueItem = {
      jobId: "bg-job-1",
      path: "C:/videos/bg.mp4",
      fileName: "bg.mp4",
      revision: "rev-bg",
      mode: "precise",
      status: "running",
      stage: "transfer",
      percent: 65,
      etaSeconds: 45,
      cancellable: true,
      enqueuedAt: Date.now(),
    };
    useProcessingQueueStore.getState().setEditItems([activeItem]);
    useAppStore.getState().setView("player");

    render(
      <VideoEditPanel
        path="C:/videos/bg.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={onClose}
      />,
    );

    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent(
      "Transferring to library drive - Precise mode - ~45s left",
    );
    expect(screen.getByRole("button", { name: /Close edit mode/i })).toBeDisabled();

    fireEvent.click(
      screen.getByRole("button", { name: "Continue in background" }),
    );

    expect(screen.queryByTestId("edit-save-progress")).not.toBeInTheDocument();
    expect(cancelQueuedEditMock).not.toHaveBeenCalled();

    const banner = screen.getByTestId("edit-save-background-banner");
    expect(banner).toHaveTextContent("Transferring to library drive");
    expect(banner).toHaveTextContent("~45s left");
    expect(banner).toHaveTextContent("65%");

    fireEvent.click(screen.getByRole("button", { name: "View in Queue" }));
    expect(useAppStore.getState().view).toBe("queue");

    const closeBtn = screen.getByRole("button", { name: /Close edit mode/i });
    expect(closeBtn).not.toBeDisabled();
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("restores live progress and ETA when returning to a video whose edit is still running", () => {
    const mock = createMockVideoRef(0, 120);
    const activeItem: EditQueueItem = {
      jobId: "restore-bg-job",
      path: "C:/videos/video-a.mp4",
      fileName: "video-a.mp4",
      revision: "rev-a",
      mode: "precise",
      status: "running",
      stage: "render",
      percent: 55,
      etaSeconds: 80,
      cancellable: true,
      enqueuedAt: Date.now(),
    };
    useProcessingQueueStore.getState().setEditItems([activeItem]);

    const { rerender } = render(
      <VideoEditPanel
        path="C:/videos/video-a.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent("55%");
    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent("~1m 20s left");

    // Switch to another video -> no save dialog
    rerender(
      <VideoEditPanel
        path="C:/videos/video-b.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("edit-save-progress")).not.toBeInTheDocument();

    // Return to video A -> live progress and ETA restored
    rerender(
      <VideoEditPanel
        path="C:/videos/video-a.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent("55%");
    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent("~1m 20s left");
  });

  it("enqueues a pause scan when clicking Queue pause scan", async () => {
    const mock = createMockVideoRef(0, 120);

    render(
      <VideoEditPanel
        path="C:/videos/scan-me.mp4"
        durationMs={120_000}
        videoRef={mock.ref}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Queue pause scan" }));
    await waitFor(() => {
      expect(enqueuePauseAnalysisMock).toHaveBeenCalledWith(
        "C:/videos/scan-me.mp4",
      );
    });
  });
});
