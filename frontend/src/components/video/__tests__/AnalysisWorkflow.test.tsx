import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  act,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from "vitest";
import { backend } from "../../../../wailsjs/go/models";
import type { VideoFile } from "../../../types";

type EventListener = (...args: unknown[]) => void;

const eventListeners = new Map<string, Set<EventListener>>();

function emitWailsEvent(eventName: string, payload?: unknown) {
  const listeners = eventListeners.get(eventName);
  if (!listeners) return;
  for (const listener of listeners) {
    listener(payload);
  }
}

const getAnalysisStatusMock = vi.fn<() => Promise<backend.AnalysisStatus>>();
const setAnalysisSettingsMock = vi.fn<
  (settings: backend.AnalysisSettings) => Promise<void>
>();
const controlAnalysisMock = vi.fn<(action: string) => Promise<void>>();
const getAnalysisRowsMock = vi.fn<
  (paths: string[]) => Promise<backend.AnalysisRow[]>
>();
const getCachedPausesMock = vi.fn<
  (path: string, revision: string) => Promise<backend.CachedPauses>
>();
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
const deleteFilesMock = vi.fn<(paths: string[]) => Promise<void>>();

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetAnalysisStatus: () => getAnalysisStatusMock(),
  SetAnalysisSettings: (settings: backend.AnalysisSettings) =>
    setAnalysisSettingsMock(settings),
  ControlAnalysis: (action: string) => controlAnalysisMock(action),
  GetAnalysisRows: (paths: string[]) => getAnalysisRowsMock(paths),
  GetCachedPauses: (path: string, revision: string) =>
    getCachedPausesMock(path, revision),
  UploadToYouTube: vi.fn().mockResolvedValue(undefined),
  SaveVideoMetadata: vi.fn().mockResolvedValue(undefined),
  DeleteFiles: (paths: string[]) => deleteFilesMock(paths),
  GetChannelPlaylists: vi.fn().mockResolvedValue([]),
  GetOrCreatePlaylist: vi.fn().mockResolvedValue("pl-1"),
  RegenerateThumbnail: vi.fn().mockResolvedValue(undefined),
  UpdateYouTubeVideoMetadata: vi.fn().mockResolvedValue(undefined),
  LoadConfig: vi.fn().mockResolvedValue({
    tag_playlist_configs: {},
  }),
  LogFrontendEvent: vi.fn().mockResolvedValue(undefined),
  SetVideoContentType: vi.fn().mockResolvedValue(undefined),
  CreateVideoClip: vi.fn().mockResolvedValue("C:/videos/clip.mp4"),
  GetVideosFromFolders: vi.fn().mockResolvedValue([]),
  OpenFolderInExplorer: vi.fn().mockResolvedValue(undefined),
  GetSteamAppID: vi.fn().mockResolvedValue(""),
  GetTagGameArtwork: vi.fn().mockResolvedValue({}),
  GetSteamGameAssets: vi.fn().mockResolvedValue({}),
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
  SaveCustomThumbnail: vi.fn().mockResolvedValue("C:/cache/yt_thumbs/test.jpg"),
  SelectCustomThumbnailImage: vi.fn().mockResolvedValue(""),
  UpdateYouTubeThumbnail: vi.fn().mockResolvedValue(""),
  InspectEditSource: (path: string) => inspectEditSourceMock(path),
  GetEditWaveform: (jobId: string, path: string, revision: string) =>
    getEditWaveformMock(jobId, path, revision),
  DetectEditPauses: (jobId: string, path: string, revision: string) =>
    detectEditPausesMock(jobId, path, revision),
  SaveVideoEdit: (jobId: string, req: backend.EditRequest) =>
    saveVideoEditMock(jobId, req),
  RestoreVideoOriginal: (jobId: string, path: string, revision: string) =>
    restoreVideoOriginalMock(jobId, path, revision),
  CancelEditJob: (jobId: string) => cancelEditJobMock(jobId),
}));

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn((eventName: string, cb: EventListener) => {
    let set = eventListeners.get(eventName);
    if (!set) {
      set = new Set();
      eventListeners.set(eventName, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
    };
  }),
}));

vi.mock("../../../utils/captureVideoFrame", () => ({
  captureVideoFrameDataUrl: vi
    .fn()
    .mockReturnValue("data:image/jpeg;base64,mockframe"),
}));

import { AnalysisSettingsSection } from "../../layout/AnalysisSettingsSection";
import { AnalysisPauseBadge } from "../AnalysisPauseBadge";
import { useAnalysisRows } from "../../../hooks/useAnalysisRows";
import InlinePlayer from "../InlinePlayer";
import { useAppStore } from "../../../store/useAppStore";

const TWO_HOURS_SEC = 7200;
const TWO_HOURS_MS = TWO_HOURS_SEC * 1000;

const videoA: VideoFile = {
  name: "session-a.mp4",
  path: "C:/videos/session-a.mp4",
  folder: "C:/videos",
  size: 1024 * 1024 * 800,
  modTime: 1700000000,
  durationSecs: TWO_HOURS_SEC,
  game: "Hollow Knight",
};

const videoB: VideoFile = {
  name: "session-b.mp4",
  path: "C:/videos/session-b.mp4",
  folder: "C:/videos",
  size: 1024 * 1024 * 400,
  modTime: 1700000100,
  durationSecs: TWO_HOURS_SEC,
  game: "Celeste",
};

function makeStatus(overrides?: Partial<backend.AnalysisStatus>): backend.AnalysisStatus {
  return backend.AnalysisStatus.createFrom({
    settings: {
      waveform: false,
      pauses: false,
      paused: false,
      ...(overrides?.settings ?? {}),
    },
    sequence: 1,
    state: "disabled",
    currentPath: "",
    message: "",
    total: 0,
    completed: 0,
    failed: 0,
    percent: 0,
    ...overrides,
  });
}

function makeRow(overrides?: Partial<backend.AnalysisRow>): backend.AnalysisRow {
  return backend.AnalysisRow.createFrom({
    path: videoA.path,
    revision: "rev-a-1",
    state: "missing",
    pauseCount: 0,
    pauseMs: 0,
    hasWaveform: false,
    hasPauses: false,
    ...overrides,
  });
}

function bindVideoTiming(el: HTMLVideoElement, initialSec = 0, durationSec = TWO_HOURS_SEC) {
  let currentTime = initialSec;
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
    get: () => true,
    configurable: true,
  });
  el.play = vi.fn().mockResolvedValue(undefined);
  el.pause = vi.fn();
}

function LibraryAnalysisHarness({ videos }: { videos: readonly VideoFile[] }) {
  const rows = useAnalysisRows(videos);
  return (
    <div data-testid="library-analysis-harness">
      {videos.map((v) => {
        const row = rows.get(v.path);
        return (
          <div key={v.path} data-testid={`library-row-${v.name}`}>
            <span>{v.name}</span>
            {row ? <AnalysisPauseBadge analysis={row} /> : <span>No row</span>}
          </div>
        );
      })}
    </div>
  );
}

describe("AnalysisWorkflow (Settings, Library Badges, and Editor)", () => {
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
    deleteFilesMock.mockReset();
    getAnalysisStatusMock.mockReset();
    setAnalysisSettingsMock.mockReset();
    controlAnalysisMock.mockReset();
    getAnalysisRowsMock.mockReset();
    getCachedPausesMock.mockReset();
    eventListeners.clear();
    localStorage.clear();
    useAppStore.getState().setQueue([]);
    cancelEditJobMock.mockResolvedValue(undefined);
    deleteFilesMock.mockResolvedValue(undefined);
    getEditWaveformMock.mockResolvedValue(
      backend.EditWaveform.createFrom({
        bucketMs: 1000,
        peaks: [0.3, 0.05, 0.5],
        noAudio: false,
      }),
    );
    detectEditPausesMock.mockResolvedValue([]);
    getCachedPausesMock.mockResolvedValue(
      backend.CachedPauses.createFrom({ hit: false, items: [] }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("handles rejected settings write, cache miss, completed empty, and detected intervals via live events", async () => {
    let currentStatus = makeStatus({ sequence: 1, state: "disabled" });
    let currentRows: backend.AnalysisRow[] = [
      makeRow({ path: videoA.path, state: "missing" }),
      makeRow({ path: videoB.path, revision: "rev-b-1", state: "missing" }),
    ];

    getAnalysisStatusMock.mockImplementation(async () => currentStatus);
    getAnalysisRowsMock.mockImplementation(async () => currentRows);
    setAnalysisSettingsMock
      .mockRejectedValueOnce(new Error("Disk read-only"))
      .mockImplementationOnce(async (next) => {
        currentStatus = makeStatus({
          sequence: 2,
          state: "idle",
          settings: next,
          total: 2,
          completed: 0,
        });
      });

    render(
      <>
        <AnalysisSettingsSection />
        <LibraryAnalysisHarness videos={[videoA, videoB]} />
      </>,
    );

    // Wait for initial disabled status & missing badge state.
    await waitFor(() => {
      expect(screen.getByText("Disabled")).toBeInTheDocument();
      expect(
        screen.getAllByTestId("analysis-status-label").map((el) => el.textContent),
      ).toEqual(["Pause analysis unavailable", "Pause analysis unavailable"]);
    });

    // Rejected write displays error and keeps switch unchecked.
    const waveformSwitch = screen.getByRole("switch", {
      name: /Automatic audio waveforms/i,
    });
    fireEvent.click(waveformSwitch);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Disk read-only");
      expect(waveformSwitch).toHaveAttribute("aria-checked", "false");
    });

    // Retry succeeds and clears alert.
    fireEvent.click(waveformSwitch);
    await waitFor(() => {
      expect(waveformSwitch).toHaveAttribute("aria-checked", "true");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    // Emit completed-empty for videoB and detected intervals for videoA.
    currentRows = [
      makeRow({
        path: videoA.path,
        revision: "rev-a-1",
        state: "ready",
        hasWaveform: true,
        hasPauses: true,
        pauseCount: 2,
        pauseMs: 360000,
      }),
      makeRow({
        path: videoB.path,
        revision: "rev-b-1",
        state: "ready",
        hasWaveform: true,
        hasPauses: true,
        pauseCount: 0,
        pauseMs: 0,
      }),
    ];
    currentStatus = makeStatus({
      sequence: 3,
      state: "idle",
      settings: backend.AnalysisSettings.createFrom({
        waveform: true,
        pauses: true,
        paused: false,
      }),
      total: 2,
      completed: 2,
      percent: 100,
    });

    act(() => {
      emitWailsEvent("analysis:changed", currentStatus);
    });

    await waitFor(
      () => {
        expect(screen.getByTestId("analysis-pause-badge")).toHaveTextContent(
          "2 pauses - 6:00",
        );
        expect(screen.getByTestId("analysis-status-label")).toHaveTextContent(
          "No pause suggestions",
        );
      },
      { timeout: 3500 },
    );
  });

  it("keeps cached pause review choices, edited bounds, save, and restore intact across unrelated events", async () => {
    const cachedItems = [
      backend.PauseCandidate.createFrom({
        id: "cand-1",
        revision: "rev-a-1",
        startMs: 600_000,
        endMs: 900_000,
        reason: "Loading screen",
      }),
      backend.PauseCandidate.createFrom({
        id: "cand-2",
        revision: "rev-a-1",
        startMs: 1_800_000,
        endMs: 2_400_000,
        reason: "Long break",
      }),
    ];

    inspectEditSourceMock
      .mockResolvedValueOnce(
        backend.EditSource.createFrom({
          path: videoA.path,
          revision: "rev-a-1",
          durationMs: TWO_HOURS_MS,
          size: videoA.size,
          audioTracks: 1,
          hasOriginal: false,
        }),
      )
      .mockResolvedValueOnce(
        backend.EditSource.createFrom({
          path: videoA.path,
          revision: "rev-a-edited",
          durationMs: TWO_HOURS_MS - 600_000,
          size: videoA.size - 1000,
          audioTracks: 1,
          hasOriginal: true,
        }),
      )
      .mockResolvedValueOnce(
        backend.EditSource.createFrom({
          path: videoA.path,
          revision: "rev-a-restored",
          durationMs: TWO_HOURS_MS,
          size: videoA.size,
          audioTracks: 1,
          hasOriginal: true,
        }),
      );

    getCachedPausesMock.mockResolvedValue(
      backend.CachedPauses.createFrom({ hit: true, items: cachedItems }),
    );
    saveVideoEditMock.mockResolvedValue(
      backend.EditResult.createFrom({
        path: videoA.path,
        revision: "rev-a-edited",
        durationMs: TWO_HOURS_MS - 600_000,
        size: videoA.size - 1000,
        hasOriginal: true,
      }),
    );
    restoreVideoOriginalMock.mockResolvedValue(
      backend.EditResult.createFrom({
        path: videoA.path,
        revision: "rev-a-restored",
        durationMs: TWO_HOURS_MS,
        size: videoA.size,
        hasOriginal: true,
      }),
    );

    const { container } = render(
      <InlinePlayer
        video={videoA}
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
      expect(getCachedPausesMock).toHaveBeenCalledWith(videoA.path, "rev-a-1");
      expect(screen.getByTestId("pause-review-item-cand-1")).toBeInTheDocument();
      expect(screen.getByTestId("pause-review-item-cand-2")).toBeInTheDocument();
    });
    // Cached hit must not trigger fresh pause detection decode.
    expect(detectEditPausesMock).not.toHaveBeenCalled();

    // Reject (keep) first suggestion, accept (remove) second suggestion.
    fireEvent.click(screen.getByRole("button", { name: /Keep Loading screen/i }));
    fireEvent.click(screen.getByRole("button", { name: /Remove Long break/i }));

    await waitFor(() => {
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:50:00");
    });

    // Unrelated background analysis event must not disturb review choices or bounds.
    act(() => {
      emitWailsEvent(
        "analysis:changed",
        makeStatus({
          sequence: 99,
          state: "running",
          currentPath: videoB.path,
          total: 2,
          completed: 1,
          percent: 50,
        }),
      );
    });
    expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("1:50:00");

    // Save edited video and confirm exact accepted cut.
    fireEvent.click(screen.getByRole("button", { name: /Review and save/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));

    await waitFor(() => {
      expect(saveVideoEditMock).toHaveBeenCalledTimes(1);
    });
    const [, req] = saveVideoEditMock.mock.calls[0];
    expect(req).toEqual({
      path: videoA.path,
      revision: "rev-a-1",
      mode: "precise",
      removed: [{ startMs: 1_800_000, endMs: 2_400_000 }],
    });
    expect(deleteFilesMock).not.toHaveBeenCalled();

    // Restore original and verify timeline survives another unrelated event.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Restore original/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Restore original/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore original" }));

    await waitFor(() => {
      expect(restoreVideoOriginalMock).toHaveBeenCalledWith(
        expect.any(String),
        videoA.path,
        "rev-a-edited",
      );
    });

    act(() => {
      emitWailsEvent("analysis:changed", makeStatus({ sequence: 100, state: "idle" }));
    });
    await waitFor(() => {
      expect(screen.getByTestId("edit-duration-final")).toHaveTextContent("2:00:00");
    });
  });

  it("discards stale cached suggestions on rapid path change", async () => {
    let resolveVideoACache!: (value: backend.CachedPauses) => void;
    const videoACachePromise = new Promise<backend.CachedPauses>((resolve) => {
      resolveVideoACache = resolve;
    });

    inspectEditSourceMock.mockImplementation(async (path) => {
      if (path === videoA.path) {
        return backend.EditSource.createFrom({
          path: videoA.path,
          revision: "rev-a-1",
          durationMs: TWO_HOURS_MS,
          size: videoA.size,
          audioTracks: 1,
          hasOriginal: false,
        });
      }
      return backend.EditSource.createFrom({
        path: videoB.path,
        revision: "rev-b-1",
        durationMs: TWO_HOURS_MS,
        size: videoB.size,
        audioTracks: 1,
        hasOriginal: false,
      });
    });

    getCachedPausesMock.mockImplementation((path) => {
      if (path === videoA.path) return videoACachePromise;
      return Promise.resolve(backend.CachedPauses.createFrom({ hit: true, items: [] }));
    });

    const { container, rerender } = render(
      <InlinePlayer
        video={videoA}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
      />,
    );
    const v = container.querySelector("video") as HTMLVideoElement;
    bindVideoTiming(v, 0, TWO_HOURS_SEC);
    fireEvent.loadedMetadata(v);
    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));

    await waitFor(() => {
      expect(getCachedPausesMock).toHaveBeenCalledWith(videoA.path, "rev-a-1");
    });

    // Rapidly switch to videoB before videoA's cached response resolves.
    rerender(
      <InlinePlayer
        video={videoB}
        streamPort={8080}
        onAddToQueue={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));

    await waitFor(() => {
      expect(getCachedPausesMock).toHaveBeenCalledWith(videoB.path, "rev-b-1");
    });

    // Resolve stale videoA response — must NOT appear in videoB's editor.
    act(() => {
      resolveVideoACache(
        backend.CachedPauses.createFrom({
          hit: true,
          items: [
            backend.PauseCandidate.createFrom({
              id: "stale-cand",
              revision: "rev-a-1",
              startMs: 100_000,
              endMs: 300_000,
              reason: "Stale break",
            }),
          ],
        }),
      );
    });

    await waitFor(() => {
      expect(screen.queryByTestId("pause-review-item-stale-cand")).not.toBeInTheDocument();
    });
  });
});
