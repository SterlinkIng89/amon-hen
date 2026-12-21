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

vi.mock("../../../../../wailsjs/go/backend/App", () => ({
  InspectEditSource: (...args: [string]) => inspectEditSourceMock(...args),
  GetEditWaveform: (...args: [string, string, string]) =>
    getEditWaveformMock(...args),
  DetectEditPauses: (...args: [string, string, string]) =>
    detectEditPausesMock(...args),
  CancelEditJob: (...args: [string]) => cancelEditJobMock(...args),
}));

import { VideoEditPanel } from "../VideoEditPanel";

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
  inspectEditSourceMock.mockReset();
  getEditWaveformMock.mockReset();
  detectEditPausesMock.mockReset();
  cancelEditJobMock.mockReset();
  cancelEditJobMock.mockResolvedValue(undefined);
  inspectEditSourceMock.mockImplementation(() => new Promise(() => {}));
  getEditWaveformMock.mockImplementation(() => new Promise(() => {}));
  detectEditPausesMock.mockResolvedValue([]);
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
    fireEvent.click(segments[1]);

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
    fireEvent.click(segments[0]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:50:00");

    // Remove last 10m
    segments = screen.getAllByTestId("timeline-segment");
    fireEvent.click(segments[2]);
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
    fireEvent.click(segments[1]);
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

    // Clicking overlay focuses counterpart row
    fireEvent.click(screen.getByTestId("pause-overlay-cinematic"));
    expect(screen.getByTestId("pause-review-item-cinematic")).toHaveAttribute("data-active", "true");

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
});
