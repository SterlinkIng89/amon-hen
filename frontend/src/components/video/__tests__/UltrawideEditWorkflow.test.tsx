import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  act,
} from "@testing-library/react";
import type { backend } from "../../../../wailsjs/go/models";

const inspectEditSourceMock = vi.fn<
  (path: string) => Promise<backend.EditSource>
>();
const getEditWaveformMock = vi.fn<
  (jobId: string, path: string, revision: string) => Promise<backend.EditWaveform>
>();
const detectEditPausesMock = vi.fn<
  (jobId: string, path: string, revision: string) => Promise<backend.PauseCandidate[]>
>();
const saveVideoEditMock = vi.fn<
  (jobId: string, req: backend.EditRequest) => Promise<backend.EditResult>
>();
const restoreVideoOriginalMock = vi.fn<
  (jobId: string, path: string, revision: string) => Promise<backend.EditResult>
>();
const cancelEditJobMock = vi.fn<(jobId: string) => Promise<void>>();

type ProgressPayload = {
  jobId: string;
  path: string;
  revision: string;
  stage: string;
  percent: number;
  cancellable: boolean;
};

type ProgressHandler = (payload: ProgressPayload) => void;

const progressListeners = new Set<ProgressHandler>();
const eventsOnMock = vi.fn((event: string, cb: ProgressHandler) => {
  if (event === "editor:progress") {
    progressListeners.add(cb);
  }
  return () => {
    progressListeners.delete(cb);
  };
});

function emitProgress(payload: ProgressPayload) {
  for (const listener of progressListeners) {
    listener(payload);
  }
}

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  InspectEditSource: (...args: [string]) => inspectEditSourceMock(...args),
  GetEditWaveform: (...args: [string, string, string]) =>
    getEditWaveformMock(...args),
  GetCachedPauses: vi.fn().mockResolvedValue({ hit: false, items: [] }),
  DetectEditPauses: (...args: [string, string, string]) =>
    detectEditPausesMock(...args),
  SaveVideoEdit: (...args: [string, backend.EditRequest]) =>
    saveVideoEditMock(...args),
  RestoreVideoOriginal: (...args: [string, string, string]) =>
    restoreVideoOriginalMock(...args),
  CancelEditJob: (...args: [string]) => cancelEditJobMock(...args),
}));

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: (...args: [string, ProgressHandler]) => eventsOnMock(...args),
}));

import { VideoEditPanel } from "../editor/VideoEditPanel";
import { useAppStore } from "../../../store/useAppStore";

const TWO_HOURS_MS = 7_200_000;
const EXPECTED_FINAL_MS = 5_400_000;
const CUT_START_SEC = 45 * 60;
const CUT_END_SEC = 75 * 60;
const FIXTURE_PATH = "C:/disposable-fixtures/ultrawide-session-2h.mp4";

function createViewportController(initialWidth: number, initialHeight: number) {
  let width = initialWidth;
  let height = initialHeight;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const makeMql = (query: string): MediaQueryList => {
    const isUltrawide = query.includes("2200px");
    return {
      get matches() {
        return isUltrawide ? width >= 2200 : false;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
        if (typeof cb === "function") {
          listeners.add(cb as (event: MediaQueryListEvent) => void);
        }
      },
      removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
        if (typeof cb === "function") {
          listeners.delete(cb as (event: MediaQueryListEvent) => void);
        }
      },
      addListener: (cb: (event: MediaQueryListEvent) => void) => {
        listeners.add(cb);
      },
      removeListener: (cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb);
      },
      dispatchEvent: () => true,
    } as MediaQueryList;
  };

  Object.defineProperty(window, "innerWidth", {
    get: () => width,
    configurable: true,
  });
  Object.defineProperty(window, "innerHeight", {
    get: () => height,
    configurable: true,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => makeMql(query));

  return {
    resize(nextWidth: number, nextHeight: number) {
      const wasUltrawide = width >= 2200;
      width = nextWidth;
      height = nextHeight;
      const isUltrawide = width >= 2200;
      act(() => {
        if (wasUltrawide !== isUltrawide) {
          const event = { matches: isUltrawide, media: "(min-width: 2200px)" } as MediaQueryListEvent;
          for (const listener of listeners) {
            listener(event);
          }
        }
        window.dispatchEvent(new Event("resize"));
      });
    },
  };
}

function createMockVideoRef(initialSec = 0, durationSec = 7200) {
  let currentTime = initialSec;
  let paused = true;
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
  el.play = vi.fn().mockImplementation(async () => {
    paused = false;
  });
  el.pause = vi.fn().mockImplementation(() => {
    paused = true;
  });
  const ref: React.RefObject<HTMLVideoElement | null> = { current: el };
  return {
    ref,
    el,
    setTime(sec: number) {
      currentTime = sec;
      fireEvent.timeUpdate(el);
    },
  };
}

describe("UltrawideEditWorkflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    progressListeners.clear();
    useAppStore.getState().setQueue([]);
    cancelEditJobMock.mockResolvedValue(undefined);
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.25, 0.01, 0.65],
      noAudio: false,
    } as backend.EditWaveform);
    detectEditPausesMock.mockResolvedValue([
      {
        id: "pause-1",
        reason: "Loading screen",
        startMs: 120_000,
        endMs: 150_000,
      },
    ] as backend.PauseCandidate[]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("preserves reviewed 1:30:00 edit, pause decision, job identity, retry, and restore across 1920x1080 <-> 3440x1440 and 2199/2200px resizes", async () => {
    const viewport = createViewportController(1920, 1080);
    const mock = createMockVideoRef(CUT_START_SEC, TWO_HOURS_MS / 1000);

    let resolveSave!: (result: backend.EditResult) => void;
    let rejectRetry!: (err: Error) => void;
    let resolveRestore!: (result: backend.EditResult) => void;

    inspectEditSourceMock
      .mockResolvedValueOnce({
        path: FIXTURE_PATH,
        revision: "rev-initial",
        durationMs: TWO_HOURS_MS,
        size: 900_000_000,
        audioTracks: 1,
        hasOriginal: false,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: FIXTURE_PATH,
        revision: "rev-edited",
        durationMs: EXPECTED_FINAL_MS,
        size: 675_000_000,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: FIXTURE_PATH,
        revision: "rev-restored",
        durationMs: TWO_HOURS_MS,
        size: 900_000_000,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource);

    saveVideoEditMock
      .mockImplementationOnce(
        () =>
          new Promise((_, rej) => {
            rejectRetry = rej;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolveSave = res;
          }),
      );

    restoreVideoOriginalMock.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveRestore = res;
        }),
    );

    const onReloadMedia = vi.fn();
    render(
      <VideoEditPanel
        path={FIXTURE_PATH}
        durationMs={TWO_HOURS_MS}
        videoRef={mock.ref}
        onClose={vi.fn()}
        onReloadMedia={onReloadMedia}
        mediaSlot={<div data-testid="mock-media-slot">Preview</div>}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    const panel = screen.getByRole("region", { name: "Video edit mode" });
    expect(panel).toHaveAttribute("data-edit-layout", "standard");

    // Detect pauses and keep the suggested pause pending (no auto-removal).
    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));
    await waitFor(() => {
      expect(screen.getByTestId("pause-review-item-pause-1")).toBeInTheDocument();
    });

    // Cut 30 minutes (45:00 - 1:15:00) from a 2:00:00 recording -> 1:30:00 final.
    fireEvent.keyDown(document, { key: "s" });
    mock.setTime(CUT_END_SEC);
    fireEvent.keyDown(document, { key: "s" });
    const segments = screen.getAllByTestId("timeline-segment");
    expect(segments).toHaveLength(5);
    fireEvent.doubleClick(segments[3]);
    fireEvent.keyDown(document, { key: "Delete" });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");

    // Open save confirmation at 1920x1080, verify 1:30:00 and Cancel sends no writes.
    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    expect(screen.getByTestId("save-dialog-original")).toHaveTextContent("2:00:00");
    expect(screen.getByTestId("save-dialog-removed")).toHaveTextContent("30:00");
    expect(screen.getByTestId("save-dialog-final")).toHaveTextContent("1:30:00");
    expect(screen.getByTestId("save-dialog-backup-policy")).toHaveTextContent(/backup/i);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();

    // Move across 2199 -> 2200 -> 3440x1440 while confirmation dialog is open.
    viewport.resize(2199, 1080);
    expect(panel).toHaveAttribute("data-edit-layout", "standard");
    viewport.resize(2200, 1440);
    expect(panel).toHaveAttribute("data-edit-layout", "ultrawide");
    viewport.resize(3440, 1440);
    expect(screen.getByTestId("save-dialog-final")).toHaveTextContent("1:30:00");
    expect(saveVideoEditMock).not.toHaveBeenCalled();

    // Cancel sends zero writes.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(saveVideoEditMock).not.toHaveBeenCalled();

    // Reopen at 3440x1440, resize to 125% scaled 2752x1152 and 1536x864, then confirm once.
    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    viewport.resize(2752, 1152);
    expect(screen.getByTestId("save-dialog-final")).toHaveTextContent("1:30:00");
    viewport.resize(1536, 864);
    expect(panel).toHaveAttribute("data-edit-layout", "standard");
    expect(screen.getByTestId("save-dialog-final")).toHaveTextContent("1:30:00");
    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));

    expect(saveVideoEditMock).toHaveBeenCalledTimes(1);
    const [firstJobId, firstReq] = saveVideoEditMock.mock.calls[0];
    expect(firstReq).toMatchObject({
      path: FIXTURE_PATH,
      revision: "rev-initial",
      mode: "precise",
      removed: [{ startMs: 45 * 60 * 1000, endMs: 75 * 60 * 1000 }],
    });

    // Emit progress and resize across 2200px in both directions during save progress.
    act(() => {
      emitProgress({
        jobId: firstJobId,
        path: FIXTURE_PATH,
        revision: "rev-initial",
        stage: "render",
        percent: 42,
        cancellable: true,
      });
    });
    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent("42%");
    viewport.resize(3440, 1440);
    expect(panel).toHaveAttribute("data-edit-layout", "ultrawide");
    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent("42%");
    expect(screen.getByRole("button", { name: "Cancel save" })).toBeInTheDocument();
    expect(saveVideoEditMock).toHaveBeenCalledTimes(1);

    // Fail first save and move window to 1280x720 -> error and Retry remain visible.
    await act(async () => {
      rejectRetry(new Error("Simulated transient render error"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("edit-save-error")).toBeInTheDocument();
    });
    viewport.resize(1280, 720);
    expect(screen.getByTestId("edit-save-error")).toHaveTextContent("Simulated transient render error");
    expect(saveVideoEditMock).toHaveBeenCalledTimes(1);

    // Retry sends the exact same unchanged request.
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    expect(saveVideoEditMock).toHaveBeenCalledTimes(2);
    expect(saveVideoEditMock.mock.calls[1][1]).toEqual(firstReq);

    await act(async () => {
      resolveSave({
        path: FIXTURE_PATH,
        revision: "rev-edited",
        durationMs: EXPECTED_FINAL_MS,
        size: 675_000_000,
        hasOriginal: true,
      } as backend.EditResult);
    });

    await waitFor(() => {
      expect(screen.getByTestId("edit-save-success")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Restore original" })).toBeInTheDocument();
    });

    // Open restore confirmation and move between monitors; original protection message stays visible.
    fireEvent.click(screen.getByRole("button", { name: "Restore original" }));
    const restoreDialog = screen.getByRole("alertdialog", {
      name: /restore original recording/i,
    });
    expect(restoreDialog).toHaveTextContent("ultrawide-session-2h.mp4");
    expect(restoreDialog).toHaveTextContent(/backup kept/i);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();

    viewport.resize(3440, 1440);
    expect(screen.getByRole("alertdialog", { name: /restore original recording/i })).toHaveTextContent(
      "ultrawide-session-2h.mp4",
    );
    expect(restoreVideoOriginalMock).not.toHaveBeenCalled();

    // Confirm restore once and track progress through a viewport transition.
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore original" }));
    expect(restoreVideoOriginalMock).toHaveBeenCalledTimes(1);
    const [restoreJobId, restorePath, restoreRev] = restoreVideoOriginalMock.mock.calls[0];
    expect(restorePath).toBe(FIXTURE_PATH);
    expect(restoreRev).toBe("rev-edited");

    act(() => {
      emitProgress({
        jobId: restoreJobId,
        path: FIXTURE_PATH,
        revision: "rev-edited",
        stage: "restore",
        percent: 65,
        cancellable: true,
      });
    });
    viewport.resize(1920, 1080);
    expect(screen.getByTestId("edit-restore-progress")).toHaveTextContent("65%");
    expect(screen.getByRole("button", { name: "Cancel restore" })).toBeInTheDocument();
    expect(restoreVideoOriginalMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRestore({
        path: FIXTURE_PATH,
        revision: "rev-restored",
        durationMs: TWO_HOURS_MS,
        size: 900_000_000,
        hasOriginal: true,
      } as backend.EditResult);
    });

    await waitFor(() => {
      expect(screen.getByTestId("edit-restore-success")).toBeInTheDocument();
      expect(screen.getByTestId("edit-duration-original")).toHaveTextContent("2:00:00");
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");
    });
    expect(onReloadMedia).toHaveBeenLastCalledWith("rev-restored", true);
  });
});
