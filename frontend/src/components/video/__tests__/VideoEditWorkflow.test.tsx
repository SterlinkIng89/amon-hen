import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from "vitest";
import type { backend } from "../../../../wailsjs/go/models";
import type { VideoFile } from "../../../types";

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
const createVideoClipMock = vi.fn<
  (path: string, startSec: number, endSec: number, title: string) => Promise<string>
>();
const deleteFilesMock = vi.fn<(paths: string[]) => Promise<void>>();

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UploadToYouTube: vi.fn().mockResolvedValue(undefined),
  SaveVideoMetadata: vi.fn().mockResolvedValue(undefined),
  DeleteFiles: (...args: [string[]]) => deleteFilesMock(...args),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetOrCreatePlaylist: vi.fn().mockResolvedValue("pl-1"),
  RegenerateThumbnail: vi.fn().mockResolvedValue(undefined),
  UpdateYouTubeVideoMetadata: vi.fn().mockResolvedValue(undefined),
  LoadConfig: vi.fn().mockResolvedValue({
    tag_playlist_configs: {},
  }),
  LogFrontendEvent: vi.fn().mockResolvedValue(undefined),
  SetVideoContentType: vi.fn().mockResolvedValue(undefined),
  CreateVideoClip: (...args: [string, number, number, string]) =>
    createVideoClipMock(...args),
  GetVideosFromFolders: vi.fn().mockResolvedValue([]),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(undefined),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn().mockResolvedValue({}),
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
  SaveCustomThumbnail: vi.fn().mockResolvedValue("C:/cache/yt_thumbs/test.jpg"),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
  UpdateYouTubeThumbnail: vi.fn().mockResolvedValue(""),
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
  EventsOn: vi.fn(() => () => {}),
}));

vi.mock("../../../utils/captureVideoFrame", () => ({
  captureVideoFrameDataUrl: vi
    .fn()
    .mockReturnValue("data:image/jpeg;base64,mockframe"),
}));

import InlinePlayer from "../InlinePlayer";
import { useAppStore } from "../../../store/useAppStore";

const TWO_HOURS_SEC = 7200;
const TWO_HOURS_MS = TWO_HOURS_SEC * 1000;
const CUT_START_SEC = 45 * 60;
const CUT_END_SEC = 75 * 60;
const CUT_START_MS = CUT_START_SEC * 1000;
const CUT_END_MS = CUT_END_SEC * 1000;
const EXPECTED_FINAL_MS = 5_400_000;

const baseVideo: VideoFile = {
  name: "session-2h.mp4",
  path: "C:/videos/session-2h.mp4",
  folder: "C:/videos",
  size: 1024 * 1024 * 900,
  modTime: 1700000000,
  durationSecs: TWO_HOURS_SEC,
  game: "Hades",
};

function bindVideoTiming(el: HTMLVideoElement, initialSec = 0, durationSec = TWO_HOURS_SEC) {
  let currentTime = initialSec;
  let paused = true;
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
  return {
    getTime: () => currentTime,
    setTime: (sec: number) => {
      currentTime = sec;
      fireEvent.timeUpdate(el);
    },
  };
}

describe("VideoEditWorkflow (InlinePlayer + LocalVideoPlayer)", () => {
  beforeAll(() => {
    window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    window.HTMLMediaElement.prototype.pause = vi.fn();
    window.HTMLMediaElement.prototype.load = vi.fn();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    inspectEditSourceMock.mockReset();
    getEditWaveformMock.mockReset();
    detectEditPausesMock.mockReset();
    saveVideoEditMock.mockReset();
    restoreVideoOriginalMock.mockReset();
    cancelEditJobMock.mockReset();
    createVideoClipMock.mockReset();
    deleteFilesMock.mockReset();
    localStorage.clear();
    useAppStore.getState().setQueue([]);
    cancelEditJobMock.mockResolvedValue(undefined);
    deleteFilesMock.mockResolvedValue(undefined);
    createVideoClipMock.mockResolvedValue("C:/videos/clip.mp4");
    getEditWaveformMock.mockResolvedValue({
      bucketMs: 1000,
      peaks: [0.4, 0.02, 0.6],
      noAudio: false,
    } as backend.EditWaveform);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("supports manual S splits, preview, undo/redo, confirmed save (5400000ms), and restore original", async () => {
    inspectEditSourceMock
      .mockResolvedValueOnce({
        path: baseVideo.path,
        revision: "rev-manual-1",
        durationMs: TWO_HOURS_MS,
        size: baseVideo.size,
        audioTracks: 1,
        hasOriginal: false,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: baseVideo.path,
        revision: "rev-manual-edited",
        durationMs: EXPECTED_FINAL_MS,
        size: Math.round(baseVideo.size * 0.75),
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: baseVideo.path,
        revision: "rev-manual-restored",
        durationMs: TWO_HOURS_MS,
        size: baseVideo.size,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource);

    saveVideoEditMock.mockResolvedValue({
      path: baseVideo.path,
      revision: "rev-manual-edited",
      durationMs: EXPECTED_FINAL_MS,
      size: Math.round(baseVideo.size * 0.75),
      hasOriginal: true,
    } as backend.EditResult);

    restoreVideoOriginalMock.mockResolvedValue({
      path: baseVideo.path,
      revision: "rev-manual-restored",
      durationMs: TWO_HOURS_MS,
      size: baseVideo.size,
      hasOriginal: true,
    } as backend.EditResult);

    const { container } = render(
      <InlinePlayer
        video={baseVideo}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    const initialVideo = container.querySelector("video") as HTMLVideoElement;
    bindVideoTiming(initialVideo, 0, TWO_HOURS_SEC);
    fireEvent.loadedMetadata(initialVideo);

    // Enter edit mode from the local player chrome.
    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    const activeVideo = container.querySelector("video") as HTMLVideoElement;
    const timing = bindVideoTiming(activeVideo, CUT_START_SEC, TWO_HOURS_SEC);
    fireEvent.timeUpdate(activeVideo);

    // Split manually with S at 45:00 and 1:15:00.
    fireEvent.keyDown(document, { key: "s" });
    timing.setTime(CUT_END_SEC);
    fireEvent.keyDown(document, { key: "s" });

    const segments = screen.getAllByTestId("timeline-segment");
    expect(segments).toHaveLength(3);
    fireEvent.doubleClick(segments[1]);
    fireEvent.keyDown(document, { key: "Delete" });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");

    // Preview edited output, then stop preview.
    const previewBtn = screen.getByRole("button", { name: /^Preview$/i });
    fireEvent.click(previewBtn);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Stop preview/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Stop preview/i }));

    // Undo and redo preserve the exact cut.
    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");
    fireEvent.keyDown(document, { key: "y", ctrlKey: true });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");

    // Confirm save and assert exact request and 5400000ms result.
    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    expect(screen.getByTestId("save-dialog-final")).toHaveTextContent("1:30:00");
    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));

    await waitFor(() => {
      expect(saveVideoEditMock).toHaveBeenCalledTimes(1);
    });
    const [, req] = saveVideoEditMock.mock.calls[0];
    expect(req).toEqual({
      path: baseVideo.path,
      revision: "rev-manual-1",
      mode: "precise",
      removed: [{ startMs: CUT_START_MS, endMs: CUT_END_MS }],
    });
    expect(deleteFilesMock).not.toHaveBeenCalled();

    // Wait for edited source reload so Restore original becomes available.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Restore original/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Restore original/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore original" }));

    await waitFor(() => {
      expect(restoreVideoOriginalMock).toHaveBeenCalledTimes(1);
    });
    const [, restorePath, restoreRev] = restoreVideoOriginalMock.mock.calls[0];
    expect(restorePath).toBe(baseVideo.path);
    expect(restoreRev).toBe("rev-manual-edited");
  });

  it("supports detector-driven review preserving loading screen and pending suggestion, undo/redo, preview, save (5400000ms), and restore", async () => {
    inspectEditSourceMock
      .mockResolvedValueOnce({
        path: baseVideo.path,
        revision: "rev-detect-1",
        durationMs: TWO_HOURS_MS,
        size: baseVideo.size,
        audioTracks: 1,
        hasOriginal: false,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: baseVideo.path,
        revision: "rev-detect-edited",
        durationMs: EXPECTED_FINAL_MS,
        size: Math.round(baseVideo.size * 0.75),
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource)
      .mockResolvedValueOnce({
        path: baseVideo.path,
        revision: "rev-detect-restored",
        durationMs: TWO_HOURS_MS,
        size: baseVideo.size,
        audioTracks: 1,
        hasOriginal: true,
      } as backend.EditSource);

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
        startMs: CUT_START_MS,
        endMs: CUT_END_MS,
      },
      {
        id: "menu",
        reason: "Pending menu",
        startMs: 100 * 60 * 1000,
        endMs: 102 * 60 * 1000,
      },
    ] as backend.PauseCandidate[]);

    saveVideoEditMock.mockResolvedValue({
      path: baseVideo.path,
      revision: "rev-detect-edited",
      durationMs: EXPECTED_FINAL_MS,
      size: Math.round(baseVideo.size * 0.75),
      hasOriginal: true,
    } as backend.EditResult);

    restoreVideoOriginalMock.mockResolvedValue({
      path: baseVideo.path,
      revision: "rev-detect-restored",
      durationMs: TWO_HOURS_MS,
      size: baseVideo.size,
      hasOriginal: true,
    } as backend.EditResult);

    const { container } = render(
      <InlinePlayer
        video={baseVideo}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    const initialVideo = container.querySelector("video") as HTMLVideoElement;
    bindVideoTiming(initialVideo, 0, TWO_HOURS_SEC);
    fireEvent.loadedMetadata(initialVideo);

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    await waitFor(() => {
      expect(screen.getByTestId("edit-waveform-canvas")).toBeInTheDocument();
    });

    const activeVideo = container.querySelector("video") as HTMLVideoElement;
    bindVideoTiming(activeVideo, 0, TWO_HOURS_SEC);

    // Run detector-driven pause review.
    fireEvent.click(screen.getByRole("button", { name: /Detect pauses/i }));
    await waitFor(() => {
      expect(screen.getByTestId("pause-review-item-break")).toBeInTheDocument();
    });

    // Preserve loading screen, accept 45:00-1:15:00 removal, leave menu suggestion pending.
    fireEvent.click(screen.getByRole("button", { name: /Keep Loading screen/i }));
    fireEvent.click(screen.getByRole("button", { name: /Remove Long break/i }));
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");

    // Preview, undo, and redo the reviewed decision.
    fireEvent.click(screen.getByRole("button", { name: /^Preview$/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Stop preview/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Stop preview/i }));

    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");
    fireEvent.keyDown(document, { key: "y", ctrlKey: true });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:30:00");

    // Open review dialog and verify pending suggestion warning + 1:30:00 final duration.
    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    const dialog = screen.getByRole("dialog", { name: /save edited video/i });
    expect(screen.getByTestId("save-dialog-final")).toHaveTextContent("1:30:00");
    expect(dialog).toHaveTextContent(/1 pending suggestion/i);

    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));
    await waitFor(() => {
      expect(saveVideoEditMock).toHaveBeenCalledTimes(1);
    });
    const [saveJobId, req] = saveVideoEditMock.mock.calls[0];
    expect(saveJobId).toBeTruthy();
    expect(req).toEqual({
      path: baseVideo.path,
      revision: "rev-detect-1",
      mode: "precise",
      removed: [{ startMs: CUT_START_MS, endMs: CUT_END_MS }],
    });

    // Verify restore action after edited reload.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Restore original/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Restore original/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore original" }));

    await waitFor(() => {
      expect(restoreVideoOriginalMock).toHaveBeenCalledTimes(1);
    });
    expect(restoreVideoOriginalMock.mock.calls[0][1]).toBe(baseVideo.path);
    expect(restoreVideoOriginalMock.mock.calls[0][2]).toBe("rev-detect-edited");
  });
});
