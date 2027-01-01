import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatEta } from "../../utils/etaFormat";
import { isEditProgressPayload } from "../../utils/editJobUtils";
import {
  initProcessingQueueSubscriptions,
  resetProcessingQueueStore,
  selectActiveAnalysisCount,
  selectActiveEditCount,
  selectActiveProcessingCount,
  useProcessingQueueStore,
  type AnalysisQueueItem,
  type EditQueueItem,
} from "../processingQueueStore";
import { backend } from "../../../wailsjs/go/models";

const eventHandlers = new Map<string, (payload?: unknown) => void>();

const mocks = vi.hoisted(() => ({
  GetEditQueue: vi.fn<() => Promise<EditQueueItem[]>>(),
  GetAnalysisQueueItems: vi.fn<() => Promise<AnalysisQueueItem[]>>(),
  EnqueueVideoEdit: vi.fn<(req: backend.EditRequest) => Promise<EditQueueItem>>(),
  CancelQueuedEdit: vi.fn<(jobId: string) => Promise<void>>(),
  RetryQueuedEdit: vi.fn<(jobId: string, mode: string) => Promise<EditQueueItem>>(),
  ClearCompletedEdits: vi.fn<() => Promise<void>>(),
  EnqueuePauseAnalysis: vi.fn<(path: string) => Promise<void>>(),
  CancelPauseAnalysis: vi.fn<(path: string) => Promise<void>>(),
  EventsOn: vi.fn<(event: string, cb: (payload?: unknown) => void) => () => void>(),
}));

vi.mock("../../../wailsjs/go/backend/App", () => ({
  GetEditQueue: mocks.GetEditQueue,
  GetAnalysisQueueItems: mocks.GetAnalysisQueueItems,
  EnqueueVideoEdit: mocks.EnqueueVideoEdit,
  CancelQueuedEdit: mocks.CancelQueuedEdit,
  RetryQueuedEdit: mocks.RetryQueuedEdit,
  ClearCompletedEdits: mocks.ClearCompletedEdits,
  EnqueuePauseAnalysis: mocks.EnqueuePauseAnalysis,
  CancelPauseAnalysis: mocks.CancelPauseAnalysis,
}));

vi.mock("../../../wailsjs/runtime/runtime", () => ({
  EventsOn: mocks.EventsOn,
}));

function makeEditItem(overrides: Partial<EditQueueItem> = {}): EditQueueItem {
  return {
    jobId: "edit-1",
    path: "/videos/clip.mp4",
    fileName: "clip.mp4",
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

function makeAnalysisItem(
  overrides: Partial<AnalysisQueueItem> = {},
): AnalysisQueueItem {
  return {
    path: "/videos/clip.mp4",
    revision: "rev-1",
    state: "queued",
    percent: 0,
    manual: true,
    ...overrides,
  };
}

describe("formatEta", () => {
  it("returns null for invalid or negative inputs", () => {
    expect(formatEta(null)).toBeNull();
    expect(formatEta(undefined)).toBeNull();
    expect(formatEta(Number.NaN)).toBeNull();
    expect(formatEta(Number.POSITIVE_INFINITY)).toBeNull();
    expect(formatEta(-1)).toBeNull();
  });

  it("formats sub-5s, seconds, minutes, and hours", () => {
    expect(formatEta(0)).toBe("< 5s left");
    expect(formatEta(4)).toBe("< 5s left");
    expect(formatEta(5)).toBe("~5s left");
    expect(formatEta(42)).toBe("~42s left");
    expect(formatEta(120)).toBe("~2m left");
    expect(formatEta(135)).toBe("~2m 15s left");
    expect(formatEta(3600)).toBe("~1h left");
    expect(formatEta(4320)).toBe("~1h 12m left");
  });
});

describe("isEditProgressPayload", () => {
  it("accepts payloads with optional finite etaSeconds", () => {
    const base = {
      jobId: "edit-1",
      path: "/videos/clip.mp4",
      revision: "rev-1",
      stage: "render",
      percent: 40,
      cancellable: true,
    };
    expect(isEditProgressPayload(base)).toBe(true);
    expect(isEditProgressPayload({ ...base, etaSeconds: 32 })).toBe(true);
    expect(isEditProgressPayload({ ...base, etaSeconds: Number.NaN })).toBe(false);
    expect(isEditProgressPayload({ ...base, etaSeconds: "32" })).toBe(false);
  });
});

describe("processingQueueStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eventHandlers.clear();
    resetProcessingQueueStore();

    mocks.GetEditQueue.mockResolvedValue([]);
    mocks.GetAnalysisQueueItems.mockResolvedValue([]);
    mocks.EventsOn.mockImplementation((event, cb) => {
      eventHandlers.set(event, cb);
      return () => {
        if (eventHandlers.get(event) === cb) {
          eventHandlers.delete(event);
        }
      };
    });
  });

  it("hydrates edit and analysis queues and subscribes once at startup", async () => {
    const initialEdit = makeEditItem({ status: "running", stage: "render", percent: 25 });
    const initialAnalysis = makeAnalysisItem({ state: "running", percent: 50 });
    mocks.GetEditQueue.mockResolvedValue([initialEdit]);
    mocks.GetAnalysisQueueItems.mockResolvedValue([initialAnalysis]);

    const teardown = initProcessingQueueSubscriptions();
    // Second call is idempotent and does not register duplicate listeners.
    initProcessingQueueSubscriptions();

    expect(mocks.EventsOn).toHaveBeenCalledTimes(3);
    expect(eventHandlers.has("editor:queue:changed")).toBe(true);
    expect(eventHandlers.has("editor:progress")).toBe(true);
    expect(eventHandlers.has("analysis:changed")).toBe(true);

    await vi.waitFor(() => {
      expect(useProcessingQueueStore.getState().initialized).toBe(true);
    });

    const state = useProcessingQueueStore.getState();
    expect(state.editItems).toEqual([initialEdit]);
    expect(state.analysisItems).toEqual([initialAnalysis]);

    teardown();
    expect(eventHandlers.size).toBe(0);
  });

  it("updates reactively on editor:queue:changed, editor:progress, and analysis:changed", async () => {
    const teardown = initProcessingQueueSubscriptions();
    await vi.waitFor(() => {
      expect(useProcessingQueueStore.getState().initialized).toBe(true);
    });

    const running = makeEditItem({ jobId: "edit-9", status: "running", percent: 10 });
    eventHandlers.get("editor:queue:changed")?.([running]);
    expect(useProcessingQueueStore.getState().editItems).toEqual([running]);

    eventHandlers.get("editor:progress")?.({
      jobId: "edit-9",
      path: running.path,
      revision: running.revision,
      stage: "transfer",
      percent: 65,
      cancellable: true,
      etaSeconds: 18,
    });
    expect(useProcessingQueueStore.getState().editItems[0]).toMatchObject({
      stage: "transfer",
      percent: 65,
      etaSeconds: 18,
    });

    const updatedAnalysis = [
      makeAnalysisItem({ path: "/videos/a.mp4", state: "running", percent: 70 }),
    ];
    mocks.GetAnalysisQueueItems.mockResolvedValue(updatedAnalysis);
    eventHandlers.get("analysis:changed")?.({});

    await vi.waitFor(() => {
      expect(useProcessingQueueStore.getState().analysisItems).toEqual(
        updatedAnalysis,
      );
    });

    teardown();
  });

  it("ignores progress updates for missing or terminal jobs", () => {
    const doneItem = makeEditItem({ jobId: "done-1", status: "done", percent: 100 });
    useProcessingQueueStore.getState().setEditItems([doneItem]);

    useProcessingQueueStore.getState().applyEditProgress({
      jobId: "missing",
      path: "/videos/x.mp4",
      revision: "r",
      stage: "render",
      percent: 50,
      cancellable: true,
    });
    useProcessingQueueStore.getState().applyEditProgress({
      jobId: "done-1",
      path: doneItem.path,
      revision: doneItem.revision,
      stage: "render",
      percent: 50,
      cancellable: true,
    });

    expect(useProcessingQueueStore.getState().editItems).toEqual([doneItem]);
  });

  it("derives active/queued counts without duplicating state", () => {
    useProcessingQueueStore.getState().setEditItems([
      makeEditItem({ jobId: "1", status: "running" }),
      makeEditItem({ jobId: "2", status: "queued" }),
      makeEditItem({ jobId: "3", status: "done" }),
      makeEditItem({ jobId: "4", status: "error" }),
    ]);
    useProcessingQueueStore.getState().setAnalysisItems([
      makeAnalysisItem({ path: "/a.mp4", state: "queued" }),
      makeAnalysisItem({ path: "/b.mp4", state: "ready" }),
    ]);

    const state = useProcessingQueueStore.getState();
    expect(selectActiveEditCount(state)).toBe(2);
    expect(selectActiveAnalysisCount(state)).toBe(1);
    expect(selectActiveProcessingCount(state)).toBe(3);
  });

  it("delegates queue mutations to backend bindings", async () => {
    const created = makeEditItem({ jobId: "edit-new" });
    mocks.EnqueueVideoEdit.mockResolvedValue(created);
    mocks.GetEditQueue.mockResolvedValue([created]);
    mocks.CancelQueuedEdit.mockResolvedValue(undefined);
    mocks.RetryQueuedEdit.mockResolvedValue(created);
    mocks.ClearCompletedEdits.mockResolvedValue(undefined);
    mocks.EnqueuePauseAnalysis.mockResolvedValue(undefined);
    mocks.CancelPauseAnalysis.mockResolvedValue(undefined);

    const store = useProcessingQueueStore.getState();
    const req = backend.EditRequest.createFrom({
      path: "/videos/clip.mp4",
      revision: "rev-1",
      mode: "fast",
      removed: [],
    });

    await expect(store.enqueueEdit(req)).resolves.toEqual(created);
    expect(mocks.EnqueueVideoEdit).toHaveBeenCalledWith(req);

    await store.cancelEdit("edit-new");
    expect(mocks.CancelQueuedEdit).toHaveBeenCalledWith("edit-new");

    await store.retryEdit("edit-new");
    expect(mocks.RetryQueuedEdit).toHaveBeenCalledWith("edit-new", "");

    await store.retryEdit("edit-new", "precise");
    expect(mocks.RetryQueuedEdit).toHaveBeenCalledWith("edit-new", "precise");

    await store.clearCompletedEdits();
    expect(mocks.ClearCompletedEdits).toHaveBeenCalledTimes(1);

    await store.enqueuePauseAnalysis("/videos/clip.mp4");
    expect(mocks.EnqueuePauseAnalysis).toHaveBeenCalledWith("/videos/clip.mp4");

    await store.cancelPauseAnalysis("/videos/clip.mp4");
    expect(mocks.CancelPauseAnalysis).toHaveBeenCalledWith("/videos/clip.mp4");
  });
});
