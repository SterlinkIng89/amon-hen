import { renderHook, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useAnalysisStatus } from "../useAnalysisStatus";
import * as appBackend from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { backend } from "../../../wailsjs/go/models";

vi.mock("../../../wailsjs/go/backend/App", () => ({
  GetAnalysisStatus: vi.fn(),
  SetAnalysisSettings: vi.fn(),
  ControlAnalysis: vi.fn(),
}));

vi.mock("../../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn(),
}));

function makeStatus(
  overrides: Partial<backend.AnalysisStatus> = {},
): backend.AnalysisStatus {
  return backend.AnalysisStatus.createFrom({
    settings: {
      waveform: false,
      pauses: false,
      paused: false,
      ...(overrides.settings ?? {}),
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

describe("useAnalysisStatus", () => {
  let eventHandler: ((payload?: unknown) => void) | null;
  let unsubscribeSpy: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.clearAllMocks();
    eventHandler = null;
    unsubscribeSpy = vi.fn<() => void>();

    vi.mocked(EventsOn).mockImplementation((eventName, cb) => {
      if (eventName === "analysis:changed") {
        eventHandler = cb as (payload?: unknown) => void;
      }
      return unsubscribeSpy;
    });

    vi.mocked(appBackend.GetAnalysisStatus).mockResolvedValue(makeStatus());
    vi.mocked(appBackend.SetAnalysisSettings).mockResolvedValue(undefined);
    vi.mocked(appBackend.ControlAnalysis).mockResolvedValue(undefined);
  });

  it("subscribes to analysis:changed before calling GetAnalysisStatus and cleans up on unmount", async () => {
    const callOrder: string[] = [];
    vi.mocked(EventsOn).mockImplementation((eventName, cb) => {
      callOrder.push(`subscribe:${eventName}`);
      if (eventName === "analysis:changed") {
        eventHandler = cb as (payload?: unknown) => void;
      }
      return unsubscribeSpy;
    });
    vi.mocked(appBackend.GetAnalysisStatus).mockImplementation(async () => {
      callOrder.push("get");
      return makeStatus({ sequence: 2 });
    });

    const { result, unmount } = renderHook(() => useAnalysisStatus());

    await waitFor(() => {
      expect(result.current.status?.sequence).toBe(2);
    });

    expect(callOrder).toEqual(["subscribe:analysis:changed", "get"]);

    unmount();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
  });

  it("ignores out-of-order responses with an older sequence number", async () => {
    let resolveFirst!: (value: backend.AnalysisStatus) => void;
    vi.mocked(appBackend.GetAnalysisStatus).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const { result } = renderHook(() => useAnalysisStatus());

    // Newer event arrives before initial GetAnalysisStatus resolves
    act(() => {
      eventHandler?.(
        makeStatus({ sequence: 10, state: "running", percent: 50 }),
      );
    });

    await waitFor(() => {
      expect(result.current.status?.sequence).toBe(10);
      expect(result.current.status?.state).toBe("running");
    });

    // Stale initial response resolves afterwards and must be ignored
    await act(async () => {
      resolveFirst(makeStatus({ sequence: 3, state: "idle", percent: 0 }));
    });

    expect(result.current.status?.sequence).toBe(10);
    expect(result.current.status?.state).toBe("running");
    expect(result.current.status?.percent).toBe(50);
  });

  it("coalesces empty invalidation events into a single refresh while in flight", async () => {
    let resolveRefresh!: (value: backend.AnalysisStatus) => void;
    vi.mocked(appBackend.GetAnalysisStatus)
      .mockResolvedValueOnce(makeStatus({ sequence: 1 }))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRefresh = resolve;
          }),
      )
      .mockResolvedValueOnce(makeStatus({ sequence: 3, state: "idle" }));

    const { result } = renderHook(() => useAnalysisStatus());

    await waitFor(() => {
      expect(result.current.status?.sequence).toBe(1);
    });

    act(() => {
      eventHandler?.();
      eventHandler?.();
      eventHandler?.();
    });

    // Only one extra GetAnalysisStatus call should be in flight
    expect(appBackend.GetAnalysisStatus).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveRefresh(makeStatus({ sequence: 2, state: "running" }));
    });

    await waitFor(() => {
      expect(result.current.status?.sequence).toBe(3);
    });
    expect(appBackend.GetAnalysisStatus).toHaveBeenCalledTimes(3);
  });

  it("serializes mutations and ignores repeated clicks while busy", async () => {
    let resolveCmd!: () => void;
    vi.mocked(appBackend.ControlAnalysis).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCmd = resolve;
        }),
    );

    const { result } = renderHook(() => useAnalysisStatus());

    await waitFor(() => {
      expect(result.current.status).not.toBeNull();
    });

    let firstPromise!: Promise<void>;
    let secondPromise!: Promise<void>;
    act(() => {
      firstPromise = result.current.command("pause");
      secondPromise = result.current.command("pause");
    });

    expect(result.current.busy).toBe(true);
    expect(appBackend.ControlAnalysis).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCmd();
      await Promise.all([firstPromise, secondPromise]);
    });

    expect(result.current.busy).toBe(false);
    expect(appBackend.ControlAnalysis).toHaveBeenCalledTimes(1);
  });

  it("separates write failure from read-after-success failure and does not replay successful commands", async () => {
    vi.mocked(appBackend.GetAnalysisStatus)
      .mockResolvedValueOnce(makeStatus({ sequence: 1 }))
      .mockRejectedValueOnce(new Error("read failed"));

    const { result } = renderHook(() => useAnalysisStatus());

    await waitFor(() => {
      expect(result.current.status?.sequence).toBe(1);
    });

    await act(async () => {
      await result.current.command("analyze-missing");
    });

    expect(appBackend.ControlAnalysis).toHaveBeenCalledTimes(1);
    expect(appBackend.ControlAnalysis).toHaveBeenCalledWith("analyze-missing");
    expect(result.current.error).toMatch(/refresh/i);
    expect(result.current.error).not.toMatch(/failed to run/i);

    // Next write failure reports write error clearly
    vi.mocked(appBackend.SetAnalysisSettings).mockRejectedValueOnce(
      new Error("disk full"),
    );

    await act(async () => {
      await result.current.save(
        backend.AnalysisSettings.createFrom({
          waveform: true,
          pauses: false,
          paused: false,
        }),
      );
    });

    expect(result.current.error).toMatch(/disk full/i);
    expect(appBackend.ControlAnalysis).toHaveBeenCalledTimes(1);
  });

  it("does not update state after unmount when a pending read resolves", async () => {
    let resolveGet!: (value: backend.AnalysisStatus) => void;
    vi.mocked(appBackend.GetAnalysisStatus).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGet = resolve;
        }),
    );

    const { unmount } = renderHook(() => useAnalysisStatus());
    unmount();

    await act(async () => {
      resolveGet(makeStatus({ sequence: 5 }));
    });

    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
  });
});
