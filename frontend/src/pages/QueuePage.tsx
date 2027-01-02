import { useState, useRef, useCallback, useEffect } from "react";
import {
  CloudUpload,
  Gauge,
  Loader2,
  Play,
  Pause,
  Trash2,
  Undo2,
  Upload,
  PauseCircle,
  Clock,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { QueueItem } from "../components/youtube/UploadQueue";
import { QueueRow } from "../components/youtube/QueueRow";
import { ProcessingQueuePanel } from "../components/queue/ProcessingQueuePanel";
import { Tooltip } from "../components/ui/Tooltip";
import type { BatchProgress } from "../store/useAppStore";
import {
  selectActiveProcessingCount,
  useProcessingQueueStore,
} from "../store/processingQueueStore";
import {
  CancelUpload,
  ResumeUpload,
  DiscardUploadSession,
} from "../../wailsjs/go/backend/App";
import { formatSize } from "../utils/videoUtils";
import {
  DEFAULT_QUEUE_START_MODE,
  getQueueModeLabel,
  getQueueModePreview,
  getQueueStartActionLabel,
  isActiveUploadStatus,
  type QueueStartMode,
} from "../utils/queueScheduler";

interface QueuePageProps {
  queue: QueueItem[];
  batchProgress?: BatchProgress;
  running: boolean;
  mode?: QueueStartMode;
  onModeChange?: (mode: QueueStartMode) => void;
  onUpdateQueue: (queue: QueueItem[]) => void;
  onSetRunning: (r: boolean) => void;
  onStart: () => void;
}

type QueueTab = "uploads" | "processing";

type PendingReorderUndo = {
  before: string[];
  after: string[];
};

const QUEUE_FRAME_CLASS =
  "w-full max-w-[1440px] min-[2200px]:max-w-[1920px] mx-auto min-w-0";

const QUEUE_MODE_OPTIONS: ReadonlyArray<{
  value: QueueStartMode;
  label: string;
}> = [
  { value: "sequential", label: "One at a time" },
  { value: "all-at-once", label: "All at once" },
];

function getPendingIds(items: QueueItem[]): string[] {
  return items
    .filter((item) => item.status === "pending")
    .map((item) => item.id);
}

function sameIdOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

// ── Main QueuePage ────────────────────────────────────────────────────────────

export default function QueuePage({
  queue,
  batchProgress,
  running,
  mode: modeProp,
  onModeChange,
  onUpdateQueue,
  onSetRunning,
  onStart,
}: QueuePageProps) {
  const [activeTab, setActiveTab] = useState<QueueTab>("uploads");
  const processingCount = useProcessingQueueStore(selectActiveProcessingCount);
  const [localMode, setLocalMode] = useState<QueueStartMode>(
    modeProp ?? DEFAULT_QUEUE_START_MODE,
  );
  const mode = modeProp ?? localMode;
  const handleModeChange = (nextMode: QueueStartMode) => {
    if (running) return;
    if (onModeChange) {
      onModeChange(nextMode);
    } else {
      setLocalMode(nextMode);
    }
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [lastReorder, setLastReorder] = useState<PendingReorderUndo | null>(
    null,
  );
  const [scrollbarWidth, setScrollbarWidth] = useState(0);
  const hasObservedAfterRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isEmpty = queue.length === 0;
  const isUploadsTab = activeTab === "uploads";

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const measure = () => {
      const nextWidth = Math.max(0, el.offsetWidth - el.clientWidth);
      setScrollbarWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    };

    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild);
    }
    return () => observer.disconnect();
  }, [isEmpty, activeTab]);

  const pendingIds = getPendingIds(queue);
  const matchesAfter =
    lastReorder !== null && sameIdOrder(pendingIds, lastReorder.after);
  const matchesBefore =
    lastReorder !== null && sameIdOrder(pendingIds, lastReorder.before);

  useEffect(() => {
    if (lastReorder === null) {
      hasObservedAfterRef.current = false;
      return;
    }
    if (matchesAfter) {
      hasObservedAfterRef.current = true;
      return;
    }
    if (hasObservedAfterRef.current || !matchesBefore) {
      hasObservedAfterRef.current = false;
      setLastReorder(null);
    }
  }, [lastReorder, matchesAfter, matchesBefore]);

  // Stats
  const pendingItems = queue.filter((i) => i.status === "pending");
  const pendingCount = pendingItems.length;
  const uploadingCount = queue.filter((i) => i.status === "uploading").length;
  const activeCount = queue.filter((i) => isActiveUploadStatus(i.status)).length;
  const interruptedCount = queue.filter((i) => i.status === "interrupted").length;
  const doneCount = queue.filter((i) => i.status === "done").length;
  const errorCount = queue.filter((i) => i.status === "error").length;
  const firstPendingId = pendingItems[0]?.id ?? null;
  const pendingPositionById = new Map<string, number>();
  pendingItems.forEach((item, idx) => {
    pendingPositionById.set(item.id, idx + 1);
  });
  const modeLabel = getQueueModeLabel(mode);
  const modePreview = getQueueModePreview(queue, mode, running);
  const startActionLabel = getQueueStartActionLabel(
    pendingCount,
    activeCount,
    mode,
  );

  // Global upload speed
  const totalSpeed = queue
    .filter((i) => i.status === "uploading" && i.uploadSpeed)
    .reduce((sum, i) => sum + (i.uploadSpeed || 0), 0);

  // Global progress (whole active batch from store)
  const overallProgress =
    batchProgress && batchProgress.kind !== "idle"
      ? batchProgress.percent
      : 0;

  const applyReorder = useCallback(
    (nextQueue: QueueItem[]) => {
      const before = getPendingIds(queue);
      const after = getPendingIds(nextQueue);
      if (sameIdOrder(before, after)) {
        return;
      }
      hasObservedAfterRef.current = false;
      setLastReorder({ before, after });
      onUpdateQueue(nextQueue);
    },
    [queue, onUpdateQueue],
  );

  const handleUndoReorder = useCallback(() => {
    if (!lastReorder) return;
    if (!matchesAfter) {
      setLastReorder(null);
      return;
    }

    const pendingById = new Map<string, QueueItem>();
    for (const item of queue) {
      if (item.status === "pending") {
        pendingById.set(item.id, item);
      }
    }

    let pendingCursor = 0;
    const restoredQueue = queue.map((item) => {
      if (item.status !== "pending") {
        return item;
      }
      const nextId = lastReorder.before[pendingCursor++];
      return pendingById.get(nextId) ?? item;
    });

    hasObservedAfterRef.current = false;
    setLastReorder(null);
    onUpdateQueue(restoredQueue);
  }, [lastReorder, matchesAfter, queue, onUpdateQueue]);

  // ── Drag to reorder ──────────────────────────────────────────────────────────
  const handleDragStart = useCallback((id: string) => setDraggingId(id), []);
  const handleDragOver = useCallback((id: string) => setDragOverId(id), []);
  const handleDragEnd = useCallback(() => {
    setDraggingId(null);
    setDragOverId(null);
  }, []);

  const handleDrop = useCallback(() => {
    if (!draggingId || !dragOverId || draggingId === dragOverId) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }
    const fromIdx = queue.findIndex((i) => i.id === draggingId);
    const toIdx = queue.findIndex((i) => i.id === dragOverId);
    if (fromIdx === -1 || toIdx === -1 || queue[fromIdx].status !== "pending") {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }

    const newQueue = [...queue];
    const [moved] = newQueue.splice(fromIdx, 1);
    newQueue.splice(toIdx, 0, moved);
    applyReorder(newQueue);
    setDraggingId(null);
    setDragOverId(null);
  }, [draggingId, dragOverId, queue, applyReorder]);

  // ── Actions ──────────────────────────────────────────────────────────────────
  const handleMoveUp = (i: number) => {
    if (i <= 0 || i >= queue.length) return;
    const q = [...queue];
    [q[i - 1], q[i]] = [q[i], q[i - 1]];
    applyReorder(q);
  };

  const handleMoveDown = (i: number) => {
    if (i < 0 || i >= queue.length - 1) return;
    const q = [...queue];
    [q[i], q[i + 1]] = [q[i + 1], q[i]];
    applyReorder(q);
  };

  const handleRemove = (id: string) => {
    onUpdateQueue(queue.filter((i) => i.id !== id));
    if (editingId === id) setEditingId(null);
  };

  const handleRetry = (id: string) => {
    onUpdateQueue(
      queue.map((i) =>
        i.id === id
          ? {
              ...i,
              status: "pending",
              error: undefined,
              uploadSpeed: undefined,
              progress: 0,
              bytesUploaded: undefined,
              totalBytes: undefined,
              resumedFrom: undefined,
            }
          : i,
      ),
    );
  };

  const handleCancelUpload = async (_id: string, path: string) => {
    try {
      await CancelUpload(path);
    } catch (e) {
      console.error(e);
    }
  };

  const handleResumeUpload = async (id: string, path: string) => {
    onUpdateQueue(
      queue.map((i) =>
        i.id === id
          ? {
              ...i,
              status: "uploading" as const,
              error: undefined,
            }
          : i,
      ),
    );
    try {
      await ResumeUpload(path);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDiscardSession = async (id: string, path: string) => {
    try {
      await DiscardUploadSession(path);
    } catch (e) {
      console.error(e);
    }
    onUpdateQueue(queue.filter((i) => i.id !== id));
    if (editingId === id) setEditingId(null);
  };

  const handleClear = () => {
    onUpdateQueue(
      queue.filter(
        (i) =>
          i.status === "uploading" ||
          i.status === "pending" ||
          i.status === "interrupted",
      ),
    );
    setEditingId(null);
  };

  const handleSaveEdit = (id: string, patch: Partial<QueueItem>) => {
    onUpdateQueue(queue.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    setEditingId(null);
  };

  const summaryParts = [
    pendingCount > 0 ? `${pendingCount} pending` : null,
    uploadingCount > 0 ? `${uploadingCount} uploading` : null,
    interruptedCount > 0 ? `${interruptedCount} interrupted` : null,
    doneCount > 0 ? `${doneCount} done` : null,
    errorCount > 0 ? `${errorCount} failed` : null,
  ].filter((part): part is string => part !== null);

  const renderQueueRows = (items: QueueItem[], includeSessionHandlers = false) =>
    items.map((item) => (
      <QueueRow
        key={item.id}
        item={item}
        index={queue.indexOf(item)}
        total={queue.length}
        pendingPosition={pendingPositionById.get(item.id)}
        isNext={
          item.status === "pending" &&
          mode === "sequential" &&
          item.id === firstPendingId
        }
        editingId={editingId}
        draggingId={draggingId}
        dragOverId={dragOverId}
        onEdit={setEditingId}
        onSaveEdit={handleSaveEdit}
        onRemove={handleRemove}
        onRetry={handleRetry}
        onCancel={handleCancelUpload}
        {...(includeSessionHandlers
          ? {
              onResume: handleResumeUpload,
              onDiscard: handleDiscardSession,
            }
          : {})}
        onMoveUp={handleMoveUp}
        onMoveDown={handleMoveDown}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onDragEnd={handleDragEnd}
      />
    ));

  return (
    <div className="flex flex-col w-full h-full overflow-hidden bg-base">
      {/* ── Page header ──────────────────────────────────────────────────────── */}
      <header
        className="shrink-0 border-b border-border-subtle"
        style={
          scrollbarWidth > 0
            ? { paddingRight: `${scrollbarWidth}px` }
            : undefined
        }
      >
        <div className="desktop-frame">
          <div className={QUEUE_FRAME_CLASS}>
            {/* Top bar: title + controls */}
            <div className="flex flex-wrap items-center justify-between min-h-14 py-2 shrink-0 gap-x-4 gap-y-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <CloudUpload
              size={20}
              strokeWidth={1.75}
              className="text-accent shrink-0"
              aria-hidden="true"
            />
            <h1 className="text-sm font-semibold text-text-primary tracking-tight whitespace-nowrap">
              {isUploadsTab ? "Upload Queue" : "Processing Queue"}
            </h1>
            {isUploadsTab && summaryParts.length > 0 && (
              <span className="text-xs text-text-secondary font-normal tabular-nums truncate">
                - {summaryParts.join(" - ")}
              </span>
            )}
          </div>

          {/* Controls */}
          {isUploadsTab && (
          <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
            {totalSpeed > 0 && (
              <span className="inline-flex items-center gap-1.5 text-xs text-accent font-medium tabular-nums bg-accent/10 border border-accent/25 px-2.5 py-1 rounded-md whitespace-nowrap">
                <Gauge size={14} className="shrink-0" aria-hidden="true" />
                {formatSize(totalSpeed)}/s
              </span>
            )}
            {running && (
              <span
                data-testid="queue-running-status"
                className="inline-flex items-center gap-1.5 text-xs text-accent font-medium bg-accent/10 border border-accent/25 px-2.5 py-1 rounded-md whitespace-nowrap tabular-nums"
              >
                <Loader2
                  size={14}
                  className="animate-spin motion-reduce:animate-none shrink-0"
                  aria-hidden="true"
                />
                {modeLabel} - {activeCount} active - {pendingCount} waiting
              </span>
            )}
            {!isEmpty && (
              <div
                role="group"
                aria-label="Upload mode"
                className="inline-flex items-center rounded-md border border-border-subtle bg-elevated p-0.5 shrink-0"
              >
                {QUEUE_MODE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={mode === option.value}
                    disabled={running}
                    onClick={() => handleModeChange(option.value)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-[5px] transition-colors duration-150 motion-reduce:transition-none whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 disabled:pointer-events-none ${
                      mode === option.value
                        ? "bg-card text-text-primary border border-border-medium shadow-xs"
                        : "text-text-secondary hover:text-text-primary border border-transparent"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
            {!isEmpty && !running && (
              <Tooltip
                label={
                  pendingCount > 0
                    ? modePreview
                    : "Add pending videos to start the queue"
                }
              >
                <button
                  type="button"
                  disabled={pendingCount === 0}
                  className="btn btn-primary btn-sm gap-1.5 tabular-nums whitespace-nowrap motion-reduce:transition-none"
                  onClick={onStart}
                >
                  <Play size={16} aria-hidden="true" />
                  <span>{startActionLabel}</span>
                </button>
              </Tooltip>
            )}
            {running && (
              <Tooltip label="Pause starting new uploads. Current transfers continue.">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm gap-1.5 text-warning border-warning/30 hover:enabled:bg-warning/10 whitespace-nowrap motion-reduce:transition-none"
                  onClick={() => onSetRunning(false)}
                >
                  <Pause size={16} aria-hidden="true" />
                  <span>Pause queue</span>
                </button>
              </Tooltip>
            )}
            {(doneCount > 0 || errorCount > 0) && (
              <Tooltip label="Remove finished and failed items from the queue">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm gap-1.5 whitespace-nowrap motion-reduce:transition-none"
                  onClick={handleClear}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>Clear done</span>
                </button>
              </Tooltip>
            )}
          </div>
          )}
        </div>

            {/* Mode preview & pause hint — kept compact beside controls */}
            {isUploadsTab && !isEmpty && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pb-2.5 text-xs text-text-secondary min-w-0">
                <p data-testid="queue-mode-preview" className="min-w-0">
                  {modePreview}
                </p>
                {running && (
                  <p className="text-text-muted shrink-0">
                    Pausing stops new starts. Current transfers continue.
                  </p>
                )}
              </div>
            )}

            {/* Global progress bar — only when uploading, sits right above the border */}
            {isUploadsTab && uploadingCount > 0 && (
              <div className="flex items-center gap-3 pb-2.5 min-w-0">
                <div
                  className="flex-1 min-w-0 h-1.5 bg-elevated rounded-full overflow-hidden"
                  role="progressbar"
                  aria-label="Overall upload progress"
                  aria-valuenow={overallProgress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none bg-accent"
                    style={{ width: `${overallProgress}%` }}
                  />
                </div>
                <span className="text-xs font-semibold tabular-nums text-accent shrink-0 w-10 text-right">
                  {overallProgress}%
                </span>
              </div>
            )}

            {/* Tab bar: Uploads | Processing */}
            <div
              role="tablist"
              aria-label="Queue sections"
              className="flex items-center gap-4 -mb-px min-w-0 overflow-x-auto"
            >
              <button
                type="button"
                role="tab"
                id="queue-tab-uploads"
                aria-selected={isUploadsTab}
                aria-controls="queue-panel-uploads"
                onClick={() => setActiveTab("uploads")}
                className={`inline-flex items-center gap-1.5 px-1 py-2 text-xs font-semibold border-b-2 transition-colors duration-150 motion-reduce:transition-none whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
                  isUploadsTab
                    ? "border-accent text-text-primary"
                    : "border-transparent text-text-secondary hover:text-text-primary"
                }`}
              >
                <span>Uploads</span>
                <span className="inline-flex items-center justify-center min-w-[20px] h-[18px] px-1.5 rounded bg-elevated text-text-secondary text-xs font-medium tabular-nums border border-border-subtle">
                  {queue.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                id="queue-tab-processing"
                aria-selected={!isUploadsTab}
                aria-controls="queue-panel-processing"
                onClick={() => setActiveTab("processing")}
                className={`inline-flex items-center gap-1.5 px-1 py-2 text-xs font-semibold border-b-2 transition-colors duration-150 motion-reduce:transition-none whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
                  !isUploadsTab
                    ? "border-accent text-text-primary"
                    : "border-transparent text-text-secondary hover:text-text-primary"
                }`}
              >
                <span>Processing</span>
                <span className="inline-flex items-center justify-center min-w-[20px] h-[18px] px-1.5 rounded bg-elevated text-text-secondary text-xs font-medium tabular-nums border border-border-subtle">
                  {processingCount}
                </span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* ── Queue list ───────────────────────────────────────────────────────── */}
      <div
        ref={scrollContainerRef}
        className="desktop-frame flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar [scrollbar-gutter:stable] py-4"
      >
        {!isUploadsTab ? (
          <div
            role="tabpanel"
            id="queue-panel-processing"
            aria-labelledby="queue-tab-processing"
            className={`${QUEUE_FRAME_CLASS} min-h-full`}
          >
            <ProcessingQueuePanel />
          </div>
        ) : isEmpty ? (
          /* Empty state */
          <div
            role="tabpanel"
            id="queue-panel-uploads"
            aria-labelledby="queue-tab-uploads"
            className={`${QUEUE_FRAME_CLASS} flex flex-col items-center justify-center h-full gap-4 py-16 animate-fadeIn motion-reduce:animate-none`}
          >
            <div className="w-16 h-16 rounded-2xl bg-elevated border border-border-subtle flex items-center justify-center">
              <CloudUpload
                size={24}
                strokeWidth={1.75}
                className="text-text-muted"
                aria-hidden="true"
              />
            </div>
            <div className="text-center max-w-sm">
              <p className="text-sm font-semibold text-text-primary">
                Queue is empty
              </p>
              <p className="text-xs text-text-secondary leading-relaxed mt-1.5">
                To add your first upload, open your video library and select the
                upload button on any clip.
              </p>
            </div>
          </div>
        ) : (
          <div
            role="tabpanel"
            id="queue-panel-uploads"
            aria-labelledby="queue-tab-uploads"
            className={`${QUEUE_FRAME_CLASS} flex flex-col gap-4 pb-12`}
          >
            {/* Section: uploading */}
            {uploadingCount > 0 && (
              <section aria-label={`Uploading (${uploadingCount})`}>
                <h2 className="text-xs font-semibold text-accent mb-2 px-1 flex items-center gap-1.5 tabular-nums">
                  <Upload size={14} aria-hidden="true" />
                  <span>Uploading ({uploadingCount})</span>
                </h2>
                <div className="flex flex-col gap-2">
                  {renderQueueRows(
                    queue.filter((i) => i.status === "uploading"),
                    true,
                  )}
                </div>
              </section>
            )}

            {/* Section: interrupted */}
            {interruptedCount > 0 && (
              <section aria-label={`Interrupted (${interruptedCount})`}>
                <h2 className="text-xs font-semibold text-warning mb-2 px-1 flex items-center flex-wrap gap-1.5 tabular-nums">
                  <PauseCircle size={14} aria-hidden="true" />
                  <span>Interrupted ({interruptedCount})</span>
                  <span className="text-xs font-normal text-text-muted">
                    - saved progress ready to resume
                  </span>
                </h2>
                <div className="flex flex-col gap-2">
                  {renderQueueRows(
                    queue.filter((i) => i.status === "interrupted"),
                    true,
                  )}
                </div>
              </section>
            )}

            {/* Section: pending */}
            {pendingCount > 0 && (
              <section aria-label={`Pending (${pendingCount})`}>
                <div className="flex items-center justify-between gap-2 mb-2 px-1">
                  <h2 className="text-xs font-semibold text-text-secondary flex items-center flex-wrap gap-1.5 tabular-nums">
                    <Clock size={14} aria-hidden="true" />
                    <span>Pending ({pendingCount})</span>
                    <span className="text-xs font-normal text-text-muted">
                      - drag or use arrows to reorder
                    </span>
                  </h2>
                  {matchesAfter && (
                    <button
                      type="button"
                      onClick={handleUndoReorder}
                      className="btn btn-secondary btn-sm gap-1.5 text-accent border-accent/30 bg-accent/10 hover:enabled:bg-accent/15 motion-reduce:transition-none"
                    >
                      <Undo2 size={14} aria-hidden="true" />
                      <span>Undo</span>
                    </button>
                  )}
                </div>
                <div className="flex flex-col gap-2">
                  {renderQueueRows(queue.filter((i) => i.status === "pending"))}
                </div>
              </section>
            )}

            {/* Section: done */}
            {doneCount > 0 && (
              <section aria-label={`Done (${doneCount})`}>
                <h2 className="text-xs font-semibold text-success mb-2 px-1 flex items-center gap-1.5 tabular-nums">
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>Done ({doneCount})</span>
                </h2>
                <div className="flex flex-col gap-2">
                  {renderQueueRows(queue.filter((i) => i.status === "done"))}
                </div>
              </section>
            )}

            {/* Section: failed */}
            {errorCount > 0 && (
              <section aria-label={`Failed (${errorCount})`}>
                <h2 className="text-xs font-semibold text-destructive mb-2 px-1 flex items-center gap-1.5 tabular-nums">
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>Failed ({errorCount})</span>
                </h2>
                <div className="flex flex-col gap-2">
                  {renderQueueRows(queue.filter((i) => i.status === "error"))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
