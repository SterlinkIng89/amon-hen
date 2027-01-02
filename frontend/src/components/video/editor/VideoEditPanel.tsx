import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  History,
  Play,
  Redo2,
  RotateCcw,
  Save,
  ScanSearch,
  Scissors,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useVideoEdits } from "../../../hooks/useVideoEdits";
import { editedTimeAt, useEditPreview } from "../../../hooks/useEditPreview";
import { useEditRestore } from "../../../hooks/useEditRestore";
import { useEditSave } from "../../../hooks/useEditSave";
import { useEditSource } from "../../../hooks/useEditSource";
import { useLayoutMode } from "../../../hooks/useLayoutMode";
import { usePauseDetection } from "../../../hooks/usePauseDetection";
import { useProcessingQueueStore } from "../../../store/processingQueueStore";
import { useAppStore } from "../../../store/useAppStore";
import {
  combinePauseEvidence,
  suggestionSourceKind,
  type PauseReview,
  type SuggestionSourceKind,
} from "../../../utils/pauseReview";
import { keptRanges, type EditRange } from "../../../utils/videoEdits";
import {
  QUIET_AUDIO_MIN_DURATION_MS,
  QUIET_AUDIO_PEAK_THRESHOLD,
  QUIET_CUT_MIN_RUN_MS,
  quietAudioRanges,
  quietCutSuggestions,
} from "../../../utils/quietAudio";
import { formatDuration } from "../../../utils/videoUtils";
import { clampSeek, isTypingTarget } from "../../../utils/playerKeys";
import { EditRestoreDialog } from "./EditRestoreDialog";
import { EditRestoreProgressDialog } from "./EditRestoreProgressDialog";
import { EditRestoreStatusBar } from "./EditRestoreStatusBar";
import { EditSaveDialog } from "./EditSaveDialog";
import {
  EditSaveProgressDialog,
  formatSaveEta,
  formatStageLabel,
} from "./EditSaveProgressDialog";
import { EditSaveStatusBar } from "./EditSaveStatusBar";
import {
  clampViewport,
  EditTimeline,
  type DrawableTrackBounds,
  type EditViewport,
} from "./EditTimeline";
import { EditWaveformTrack } from "./EditWaveformTrack";
import { PauseReviewPanel } from "./PauseReviewPanel";
import { PauseScanStatusBar } from "./PauseScanStatusBar";
import { PauseTimelineOverlays } from "./PauseTimelineOverlays";
import { Tooltip } from "../../ui/Tooltip";
import { iconSizes } from "../../ui/iconSizes";

export type VideoEditPanelProps = {
  path: string;
  durationMs: number;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onReleaseMedia?: () => void;
  onReloadMedia?: (revision: string, changed: boolean) => void;
  mediaSlot?: React.ReactNode;
};

const SEEK_STEP_SEC = 5;
const FINE_SEEK_STEP_SEC = 1;
const MIN_SIDEBAR_PANE_WIDTH_PX = 1200;

const DETECTOR_LABEL: Record<SuggestionSourceKind, string> = {
  motion: "pause detection",
  quiet: "quiet audio",
  combined: "combined evidence",
};

const EDIT_GRID_STYLES: Record<"ultrawide" | "standard", React.CSSProperties> = {
  ultrawide: {
    gridTemplateColumns: "minmax(0, 1fr) clamp(360px, 28%, 480px)",
    gridTemplateRows: "minmax(200px, 1fr) auto auto auto",
    gridTemplateAreas:
      '"media review" "toolbar toolbar" "track track" "cuts cuts"',
  },
  standard: {
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "minmax(200px, 1fr) auto auto auto auto",
    gridTemplateAreas: '"media" "toolbar" "track" "review" "cuts"',
  },
};

function isInsideModal(el: Element | null): boolean {
  if (!el) return false;
  return Boolean(
    el.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]'),
  );
}

function formatMsAsDuration(ms: number): string {
  return formatDuration(Math.max(0, Math.round(ms)) / 1000);
}

function readCurrentMs(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  durationMs: number,
): number {
  const el = videoRef.current;
  if (!el || !Number.isFinite(el.currentTime)) return 0;
  return Math.max(0, Math.min(durationMs, Math.round(el.currentTime * 1000)));
}

export function VideoEditPanel({
  path,
  durationMs,
  videoRef,
  onClose,
  onDirtyChange,
  onReleaseMedia,
  onReloadMedia,
  mediaSlot,
}: VideoEditPanelProps): JSX.Element {
  const layoutMode = useLayoutMode();
  const panelRef = useRef<HTMLElement | null>(null);
  const [paneWidth, setPaneWidth] = useState(0);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;

    const measure = () => {
      const nextWidth = Math.round(el.clientWidth || el.getBoundingClientRect().width);
      setPaneWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    };

    measure();

    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width;
        if (width === undefined) {
          measure();
          return;
        }
        const rounded = Math.round(width);
        setPaneWidth((prev) => (prev === rounded ? prev : rounded));
      });
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const effectivePaneWidth =
    paneWidth > 0 ? paneWidth : typeof window !== "undefined" ? window.innerWidth : 0;
  const useSidebarReview =
    Boolean(mediaSlot) &&
    layoutMode === "ultrawide" &&
    effectivePaneWidth >= MIN_SIDEBAR_PANE_WIDTH_PX;
  const fallbackDurationMs = Math.max(0, Math.round(durationMs));
  const {
    source: editSource,
    waveform,
    loading: waveformLoading,
    error: waveformError,
    retry: retryWaveform,
  } = useEditSource(path);
  const safeDurationMs =
    editSource &&
    Number.isFinite(editSource.durationMs) &&
    editSource.durationMs > 0
      ? Math.round(editSource.durationMs)
      : fallbackDurationMs;
  const {
    plan,
    manual,
    reviews,
    hasReviewedChoices,
    dispatch,
    seedCached,
    loadSuggestions,
    review,
    undo,
    redo,
    canUndo,
    canRedo,
    dirty,
    reset,
  } = useVideoEdits(path, safeDurationMs);
  const {
    playing: isPlanPreviewing,
    preview,
    audition,
    stop: stopPlanPreview,
  } = useEditPreview(videoRef, plan);

  const [sourceKey, setSourceKey] = useState(path);
  const [currentMs, setCurrentMs] = useState(() =>
    readCurrentMs(videoRef, safeDurationMs || 1),
  );
  const [selection, setSelection] = useState<EditRange | null>(null);
  const [viewport, setViewport] = useState<EditViewport>(() => ({
    startMs: 0,
    endMs: Math.max(1, safeDurationMs),
  }));
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [showQuietAudio, setShowQuietAudio] = useState(false);
  const [suggestionNotice, setSuggestionNotice] = useState<{
    kind: "empty" | "blocked";
    message: string;
  } | null>(null);
  const [pendingReplace, setPendingReplace] = useState<{
    target: SuggestionSourceKind;
    items: readonly PauseReview[];
  } | null>(null);
  const [timelineBounds, setTimelineBounds] = useState<DrawableTrackBounds>({
    width: 0,
    height: 0,
  });
  const [isOriginalPreviewing, setIsOriginalPreviewing] = useState(false);

  const handleTimelineBoundsChange = useCallback((next: DrawableTrackBounds) => {
    setTimelineBounds((prev) =>
      prev.width === next.width && prev.height === next.height ? prev : next,
    );
  }, []);
  const originalPreviewCleanupRef = useRef<(() => void) | null>(null);
  const restoreTriggerRef = useRef<HTMLButtonElement | null>(null);

  const reviewGuardRef = useRef({
    reviews,
    hasReviewedChoices,
  });
  reviewGuardRef.current = {
    reviews,
    hasReviewedChoices,
  };

  const applySuggestionRequest = useCallback(
    (target: SuggestionSourceKind, items: readonly PauseReview[]) => {
      if (items.length === 0) {
        if (target === "quiet") {
          setSuggestionNotice({
            kind: "empty",
            message: `No quiet runs longer than ${QUIET_CUT_MIN_RUN_MS / 1000}s found. Existing suggestions and manual cuts are unchanged.`,
          });
        }
        return;
      }

      const current = reviewGuardRef.current;
      const activeKind = suggestionSourceKind(current.reviews);

      if (activeKind !== null && activeKind !== target) {
        if (current.hasReviewedChoices) {
          setSuggestionNotice({
            kind: "blocked",
            message: `Existing ${DETECTOR_LABEL[activeKind]} suggestions have reviewed or adjusted choices. Finish or reset them before loading ${DETECTOR_LABEL[target]} suggestions.`,
          });
          return;
        }
        setSuggestionNotice(null);
        setPendingReplace({ target, items });
        return;
      }

      setSuggestionNotice(null);
      loadSuggestions(items);
      setActiveReviewId((prev) => prev ?? items[0].id);
    },
    [loadSuggestions],
  );

  const handleConfirmReplace = useCallback(() => {
    if (!pendingReplace) return;
    const { target, items } = pendingReplace;
    setPendingReplace(null);
    const current = reviewGuardRef.current;
    const activeKind = suggestionSourceKind(current.reviews);
    if (activeKind !== null && activeKind !== target && current.hasReviewedChoices) {
      setSuggestionNotice({
        kind: "blocked",
        message: `Existing ${DETECTOR_LABEL[activeKind]} suggestions have reviewed or adjusted choices. Finish or reset them before loading ${DETECTOR_LABEL[target]} suggestions.`,
      });
      return;
    }
    setSuggestionNotice(null);
    loadSuggestions(items);
    setActiveReviewId(items[0]?.id ?? null);
  }, [loadSuggestions, pendingReplace]);

  const [latestMotion, setLatestMotion] = useState<{
    key: string;
    items: readonly PauseReview[];
  } | null>(null);
  const currentCacheKey = editSource?.revision
    ? `${path}\0${editSource.revision}`
    : null;

  const handleDetectedPauses = useCallback(
    (normalized: readonly PauseReview[]) => {
      if (currentCacheKey) {
        setLatestMotion({ key: currentCacheKey, items: normalized });
      }
      applySuggestionRequest("motion", normalized);
    },
    [applySuggestionRequest, currentCacheKey],
  );

  const {
    state: pauseScan,
    cached: cachedPauses,
    cacheError: cachedPausesError,
    detect: handleDetectPauses,
    cancel: cancelActiveScan,
  } = usePauseDetection(
    path,
    editSource?.path ?? path,
    editSource?.revision ?? "",
    handleDetectedPauses,
  );
  const seededCacheKeysRef = useRef<Set<string>>(new Set());
  const lastRevisionRef = useRef<string | null>(editSource?.revision ?? null);
  const [explicitlyLoadedKey, setExplicitlyLoadedKey] = useState<string | null>(
    null,
  );

  const isEditorPristine =
    manual.splits.length === 0 &&
    manual.removed.length === 0 &&
    reviews.length === 0 &&
    !canUndo &&
    !canRedo;

  useEffect(() => {
    const nextRevision = editSource?.revision ?? null;
    if (
      lastRevisionRef.current &&
      nextRevision &&
      lastRevisionRef.current !== nextRevision
    ) {
      setActiveReviewId(null);
      setExplicitlyLoadedKey(null);
      setSuggestionNotice(null);
      setPendingReplace(null);
      setLatestMotion(null);
    }
    lastRevisionRef.current = nextRevision;
  }, [editSource?.revision]);

  useEffect(() => {
    if (!currentCacheKey || cachedPauses === null) return;
    if (pauseScan.status !== "idle") return;
    if (seededCacheKeysRef.current.has(currentCacheKey)) return;

    if (isEditorPristine) {
      seededCacheKeysRef.current.add(currentCacheKey);
      if (cachedPauses.length > 0) {
        seedCached(cachedPauses);
        setActiveReviewId((prev) => prev ?? cachedPauses[0].id);
      }
    }
  }, [
    cachedPauses,
    currentCacheKey,
    isEditorPristine,
    pauseScan.status,
    seedCached,
  ]);

  const handleLoadCachedSuggestions = useCallback(() => {
    if (!currentCacheKey || !cachedPauses || cachedPauses.length === 0) return;
    seededCacheKeysRef.current.add(currentCacheKey);
    setExplicitlyLoadedKey(currentCacheKey);
    handleDetectedPauses(cachedPauses);
  }, [cachedPauses, currentCacheKey, handleDetectedPauses]);

  const handleResetWithoutReseed = useCallback(() => {
    if (currentCacheKey) {
      seededCacheKeysRef.current.add(currentCacheKey);
      setExplicitlyLoadedKey(currentCacheKey);
    }
    reset();
  }, [currentCacheKey, reset]);

  const showExplicitCachedPrompt =
    pauseScan.status === "idle" &&
    currentCacheKey !== null &&
    explicitlyLoadedKey !== currentCacheKey &&
    cachedPauses !== null &&
    cachedPauses.length > 0 &&
    reviews.length === 0 &&
    !isEditorPristine;

  const showCachedEmptyStatus =
    pauseScan.status === "idle" &&
    currentCacheKey !== null &&
    cachedPauses !== null &&
    cachedPauses.length === 0;

  const showCachedErrorStatus =
    pauseScan.status === "idle" &&
    currentCacheKey !== null &&
    cachedPauses === null &&
    cachedPausesError !== null;

  const stopOriginalPreview = useCallback(() => {
    const cleanup = originalPreviewCleanupRef.current;
    if (cleanup) {
      originalPreviewCleanupRef.current = null;
      cleanup();
    }
    setIsOriginalPreviewing(false);
  }, []);

  const stopPreview = useCallback(() => {
    stopOriginalPreview();
    stopPlanPreview();
  }, [stopOriginalPreview, stopPlanPreview]);

  const isPreviewing = isPlanPreviewing || isOriginalPreviewing;

  if (sourceKey !== path) {
    setSourceKey(path);
    setSelection(null);
    setViewport({ startMs: 0, endMs: Math.max(1, safeDurationMs) });
    setConfirmDiscardOpen(false);
    setActiveReviewId(null);
    setShowQuietAudio(false);
    setSuggestionNotice(null);
    setPendingReplace(null);
    setLatestMotion(null);
    setCurrentMs(readCurrentMs(videoRef, safeDurationMs || 1));
  }

  useEffect(() => {
    stopPreview();
    return () => {
      const cleanup = originalPreviewCleanupRef.current;
      if (cleanup) {
        originalPreviewCleanupRef.current = null;
        cleanup();
      }
    };
  }, [path, stopPreview]);

  const handlePreviewOriginal = useCallback(
    (range: EditRange) => {
      stopPreview();
      const el = videoRef.current;
      if (!el) return;

      const startMs = Math.max(0, Math.min(safeDurationMs, Math.round(range.startMs)));
      const endMs = Math.max(startMs, Math.min(safeDurationMs, Math.round(range.endMs)));
      setCurrentMs(startMs);
      el.currentTime = startMs / 1000;

      const checkStop = () => {
        if (el.currentTime * 1000 >= endMs) {
          el.pause();
          stopOriginalPreview();
        }
      };
      const handlePauseOrEnd = () => {
        stopOriginalPreview();
      };

      el.addEventListener("timeupdate", checkStop);
      el.addEventListener("ended", handlePauseOrEnd);
      el.addEventListener("pause", handlePauseOrEnd);
      originalPreviewCleanupRef.current = () => {
        el.removeEventListener("timeupdate", checkStop);
        el.removeEventListener("ended", handlePauseOrEnd);
        el.removeEventListener("pause", handlePauseOrEnd);
      };
      setIsOriginalPreviewing(true);
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {});
      }
    },
    [safeDurationMs, stopOriginalPreview, stopPreview, videoRef],
  );

  const handleReviewSuggestion = useCallback(
    (id: string, decision: PauseReview["decision"], range: EditRange) => {
      stopPreview();
      review(id, decision, range);
    },
    [review, stopPreview],
  );

  const handleRestoreCut = useCallback(
    (cut: EditRange) => {
      stopPreview();
      const overlapsManual = manual.removed.some(
        (r) => r.startMs < cut.endMs && r.endMs > cut.startMs,
      );
      if (overlapsManual) {
        dispatch({ type: "restore", range: cut });
      }
      for (const item of reviews) {
        if (
          item.decision === "remove" &&
          item.startMs < cut.endMs &&
          item.endMs > cut.startMs
        ) {
          review(item.id, "keep", {
            startMs: item.startMs,
            endMs: item.endMs,
          });
        }
      }
    },
    [dispatch, manual.removed, review, reviews, stopPreview],
  );

  const dirtyReportPathRef = useRef(path);
  useEffect(() => {
    if (dirtyReportPathRef.current !== path) {
      dirtyReportPathRef.current = path;
      return;
    }
    onDirtyChange?.(dirty);
  }, [dirty, path, onDirtyChange]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const syncTime = () => {
      if (!Number.isFinite(el.currentTime)) return;
      setCurrentMs(
        Math.max(
          0,
          Math.min(safeDurationMs, Math.round(el.currentTime * 1000)),
        ),
      );
    };

    syncTime();
    el.addEventListener("timeupdate", syncTime);
    el.addEventListener("seeked", syncTime);
    el.addEventListener("loadedmetadata", syncTime);
    return () => {
      el.removeEventListener("timeupdate", syncTime);
      el.removeEventListener("seeked", syncTime);
      el.removeEventListener("loadedmetadata", syncTime);
    };
  }, [videoRef, path, safeDurationMs]);

  useEffect(() => {
    setViewport((prev) => {
      const span = prev.endMs - prev.startMs;
      if (span <= 0 || prev.endMs > safeDurationMs || span >= safeDurationMs) {
        return { startMs: 0, endMs: Math.max(1, safeDurationMs) };
      }
      return prev;
    });
  }, [safeDurationMs]);

  const totals = useMemo(() => {
    const kept = keptRanges(plan);
    const finalMs = kept.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
    const removedMs = Math.max(0, plan.durationMs - finalMs);
    return {
      originalMs: plan.durationMs,
      removedMs,
      finalMs,
    };
  }, [plan]);

  const editedCurrentMs = useMemo(
    () => editedTimeAt(plan, currentMs),
    [plan, currentMs],
  );

  const handleSeek = useCallback(
    (ms: number) => {
      stopPreview();
      const clampedMs = Math.max(0, Math.min(safeDurationMs, Math.round(ms)));
      setCurrentMs(clampedMs);
      const el = videoRef.current;
      if (el) {
        el.currentTime = clampedMs / 1000;
      }
    },
    [safeDurationMs, stopPreview, videoRef],
  );

  const handleSplitAtPlayhead = useCallback(() => {
    stopPreview();
    const atMs = readCurrentMs(videoRef, safeDurationMs);
    setCurrentMs(atMs);
    dispatch({ type: "split", atMs });
  }, [dispatch, safeDurationMs, stopPreview, videoRef]);

  const handleRemoveSelection = useCallback(() => {
    if (!selection) return;
    stopPreview();
    dispatch({ type: "remove", range: selection });
  }, [dispatch, selection, stopPreview]);

  const handleRestoreSelection = useCallback(() => {
    if (!selection) return;
    stopPreview();
    dispatch({ type: "restore", range: selection });
  }, [dispatch, selection, stopPreview]);

  const handleUndo = useCallback(() => {
    stopPreview();
    undo();
  }, [stopPreview, undo]);

  const handleRedo = useCallback(() => {
    stopPreview();
    redo();
  }, [stopPreview, redo]);

  const handleTogglePreview = useCallback(() => {
    if (isPreviewing) {
      stopPreview();
    } else {
      preview();
    }
  }, [isPreviewing, preview, stopPreview]);

  const handleSetRangeEdge = useCallback(
    (edge: "start" | "end") => {
      if (safeDurationMs <= 1) return;
      const point = readCurrentMs(videoRef, safeDurationMs);
      setCurrentMs(point);

      setSelection((prev) => {
        if (edge === "start") {
          const endMs =
            prev && prev.endMs > point ? prev.endMs : safeDurationMs;
          if (point >= endMs) {
            return {
              startMs: Math.max(0, safeDurationMs - 1),
              endMs: safeDurationMs,
            };
          }
          return { startMs: point, endMs };
        }
        const startMs = prev && prev.startMs < point ? prev.startMs : 0;
        if (point <= startMs) {
          return { startMs: 0, endMs: Math.min(safeDurationMs, 1) };
        }
        return { startMs, endMs: point };
      });
    },
    [safeDurationMs, videoRef],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      if (safeDurationMs <= 1) return;
      const anchorMs = readCurrentMs(videoRef, safeDurationMs);
      setViewport((prev) => {
        const span = Math.max(1, prev.endMs - prev.startMs);
        const nextSpan = Math.round(span * factor);
        const ratio =
          anchorMs >= prev.startMs && anchorMs <= prev.endMs
            ? (anchorMs - prev.startMs) / span
            : 0.5;
        return clampViewport(anchorMs - ratio * nextSpan, nextSpan, safeDurationMs);
      });
    },
    [safeDurationMs, videoRef],
  );

  const pendingSuggestionsCount = useMemo(
    () => reviews.filter((item) => item.decision === "pending").length,
    [reviews],
  );

  const {
    blockedByQueue,
    saveBlockedReason,
    frozenSave,
    saveState,
    backgrounded,
    sendToBackground,
    openDialog: handleOpenSaveDialog,
    closeDialog: handleCloseSaveDialog,
    runSave,
    cancelSave: handleCancelSave,
    dismissStatus: handleDismissSaveStatus,
  } = useEditSave({
    path,
    editSource,
    inspectionError: waveformError,
    plan,
    finalMs: totals.finalMs,
    pendingCount: pendingSuggestionsCount,
    stopPreview,
    cancelScan: cancelActiveScan,
    onReleaseMedia,
    onReloadMedia,
    onSuccessReset: handleResetWithoutReseed,
    onRefreshSource: retryWaveform,
  });

  const handleReturnRestoreFocus = useCallback(() => {
    restoreTriggerRef.current?.focus();
  }, []);

  const handleRestoreSuccess = useCallback(
    (restoredDurationMs: number) => {
      stopPreview();
      handleResetWithoutReseed();
      setSelection(null);
      setActiveReviewId(null);
      const nextDuration =
        Number.isFinite(restoredDurationMs) && restoredDurationMs > 0
          ? Math.round(restoredDurationMs)
          : safeDurationMs;
      setViewport({ startMs: 0, endMs: Math.max(1, nextDuration) });
      setCurrentMs(0);
    },
    [handleResetWithoutReseed, safeDurationMs, stopPreview],
  );

  const {
    hasVerifiedOriginal,
    restoreBlockedReason,
    frozenRestore,
    restoreState,
    openDialog: handleOpenRestoreDialog,
    closeDialog: handleCloseRestoreDialog,
    runRestore,
    cancelRestore: handleCancelRestore,
    dismissStatus: handleDismissRestoreStatus,
  } = useEditRestore({
    path,
    editSource,
    inspectionError: waveformError,
    isSaving: saveState.status === "saving",
    stopPreview,
    cancelScan: cancelActiveScan,
    onReleaseMedia,
    onReloadMedia,
    onSuccessReset: handleRestoreSuccess,
    onRefreshSource: retryWaveform,
    onReturnFocus: handleReturnRestoreFocus,
  });

  const isSaveInProgress = saveState.status === "saving";
  const isSaveBlocking = isSaveInProgress && !backgrounded;
  const isBusy =
    isSaveBlocking || restoreState.status === "restoring";
  const isMutationBusy =
    isSaveInProgress || restoreState.status === "restoring";

  const handleQueuePauseScan = useCallback(() => {
    void useProcessingQueueStore
      .getState()
      .enqueuePauseAnalysis(path)
      .catch(() => {});
  }, [path]);

  const handleViewInQueue = useCallback(() => {
    useAppStore.getState().setView("queue");
  }, []);

  const handleRequestClose = useCallback(() => {
    if (isBusy) return;
    stopPreview();
    if (dirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [dirty, isBusy, onClose, stopPreview]);

  const latestRef = useRef({
    selection,
    confirmDiscardOpen,
    confirmReplaceOpen: pendingReplace !== null,
    isBusy,
    safeDurationMs,
    handleSplitAtPlayhead,
    handleRemoveSelection,
    handleSetRangeEdge,
    handleTogglePreview,
    handleRequestClose,
    zoomBy,
    handleUndo,
    handleRedo,
  });
  latestRef.current = {
    selection,
    confirmDiscardOpen,
    confirmReplaceOpen: pendingReplace !== null,
    isBusy,
    safeDurationMs,
    handleSplitAtPlayhead,
    handleRemoveSelection,
    handleSetRangeEdge,
    handleTogglePreview,
    handleRequestClose,
    zoomBy,
    handleUndo,
    handleRedo,
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const state = latestRef.current;

      if (state.isBusy) {
        if (e.key === "Escape") {
          e.preventDefault();
        }
        return;
      }

      if (state.confirmDiscardOpen) {
        if (e.key === "Escape" && !e.repeat) {
          e.preventDefault();
          setConfirmDiscardOpen(false);
        }
        return;
      }

      if (state.confirmReplaceOpen) {
        if (e.key === "Escape" && !e.repeat) {
          e.preventDefault();
          setPendingReplace(null);
        }
        return;
      }

      const activeEl = document.activeElement;
      const targetEl = e.target instanceof Element ? e.target : null;

      if (isInsideModal(activeEl) || isInsideModal(targetEl)) {
        return;
      }

      if (isTypingTarget(activeEl) || isTypingTarget(targetEl)) {
        return;
      }

      const hasAccel = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();

      if (hasAccel) {
        if (e.altKey) return;
        if (lowerKey === "z") {
          e.preventDefault();
          if (e.repeat) return;
          if (e.shiftKey) state.handleRedo();
          else state.handleUndo();
          return;
        }
        if (lowerKey === "y") {
          e.preventDefault();
          if (e.repeat) return;
          state.handleRedo();
          return;
        }
        return;
      }

      if (e.altKey) return;

      if (e.key === "Escape") {
        e.preventDefault();
        if (e.repeat) return;
        if (state.selection !== null) {
          setSelection(null);
        } else {
          state.handleRequestClose();
        }
        return;
      }

      if (lowerKey === "s") {
        e.preventDefault();
        if (e.repeat) return;
        state.handleSplitAtPlayhead();
        return;
      }

      if (lowerKey === "p") {
        e.preventDefault();
        if (e.repeat) return;
        state.handleTogglePreview();
        return;
      }

      if (lowerKey === "i" || e.key === "[") {
        e.preventDefault();
        state.handleSetRangeEdge("start");
        return;
      }

      if (lowerKey === "o" || e.key === "]") {
        e.preventDefault();
        state.handleSetRangeEdge("end");
        return;
      }

      if (e.key === "Delete") {
        e.preventDefault();
        if (e.repeat) return;
        state.handleRemoveSelection();
        return;
      }

      if (e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        const el = videoRef.current;
        if (!el) return;
        if (el.paused) el.play().catch(() => {});
        else el.pause();
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const el = videoRef.current;
        if (!el) return;
        const step = e.shiftKey ? FINE_SEEK_STEP_SEC : SEEK_STEP_SEC;
        const delta = e.key === "ArrowLeft" ? -step : step;
        const durationSec =
          Number.isFinite(el.duration) && el.duration > 0
            ? el.duration
            : state.safeDurationMs / 1000;
        const nextSec = clampSeek(el.currentTime, delta, durationSec);
        el.currentTime = nextSec;
        setCurrentMs(Math.round(nextSec * 1000));
        return;
      }

      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        state.zoomBy(0.6);
        return;
      }

      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        state.zoomBy(1.5);
        return;
      }
    };

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [videoRef]);

  const canRestoreSelection = useMemo(() => {
    if (!selection) return false;
    return plan.removed.some(
      (r) => r.endMs > selection.startMs && r.startMs < selection.endMs,
    );
  }, [plan.removed, selection]);

  const waveformStatus = useMemo<
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "no-audio" }
    | { kind: "silent" }
    | null
  >(() => {
    if (waveformLoading) return { kind: "loading" };
    if (waveformError) return { kind: "error", message: waveformError };
    if (
      waveform?.noAudio === true ||
      (waveform === null &&
        editSource !== null &&
        editSource.audioTracks === 0)
    ) {
      return { kind: "no-audio" };
    }
    if (
      waveform !== null &&
      (waveform.peaks.length === 0 ||
        waveform.peaks.every((peak) => Math.abs(peak) <= 0.0001))
    ) {
      return { kind: "silent" };
    }
    return null;
  }, [editSource, waveform, waveformError, waveformLoading]);

  const showWaveformCanvas = waveform !== null && !waveform.noAudio;

  const isWaveformReady =
    !waveformLoading &&
    !waveformError &&
    waveform !== null &&
    !waveform.noAudio &&
    editSource !== null &&
    editSource.path === path &&
    editSource.audioTracks !== 0 &&
    editSource.revision.trim().length > 0 &&
    safeDurationMs > 0;

  const quietRanges = useMemo<readonly EditRange[]>(() => {
    if (!waveform || waveform.noAudio) {
      return [];
    }
    return quietAudioRanges(waveform.peaks, waveform.bucketMs, safeDurationMs);
  }, [waveform, safeDurationMs]);

  const quietSuggestions = useMemo<PauseReview[]>(() => {
    if (!isWaveformReady || !editSource) {
      return [];
    }
    return quietCutSuggestions(quietRanges, safeDurationMs, editSource.revision);
  }, [editSource, isWaveformReady, quietRanges, safeDurationMs]);

  const motionEvidence = useMemo<readonly PauseReview[]>(() => {
    if (!currentCacheKey) return [];
    if (latestMotion && latestMotion.key === currentCacheKey) {
      return latestMotion.items;
    }
    return cachedPauses ?? [];
  }, [cachedPauses, currentCacheKey, latestMotion]);

  const hasQuietEvidence = isWaveformReady && quietRanges.length > 0;
  const hasMotionEvidence = motionEvidence.length > 0;
  const canCombineEvidence =
    Boolean(editSource?.revision.trim()) &&
    safeDurationMs > 0 &&
    (hasQuietEvidence || hasMotionEvidence);

  const handleCombineEvidence = useCallback(() => {
    if (!editSource || !canCombineEvidence) return;
    const combined = combinePauseEvidence(
      isWaveformReady ? quietRanges : [],
      motionEvidence,
      safeDurationMs,
      editSource.revision,
    );
    if (combined.length === 0) {
      setSuggestionNotice({
        kind: "empty",
        message:
          "No eligible quiet audio or low-motion intervals available to combine. Existing suggestions and manual cuts are unchanged.",
      });
      return;
    }
    applySuggestionRequest("combined", combined);
  }, [
    applySuggestionRequest,
    canCombineEvidence,
    editSource,
    isWaveformReady,
    motionEvidence,
    quietRanges,
    safeDurationMs,
  ]);

  const handleSuggestQuietCuts = useCallback(() => {
    if (!isWaveformReady) return;
    applySuggestionRequest("quiet", quietSuggestions);
  }, [applySuggestionRequest, isWaveformReady, quietSuggestions]);

  const activeSourceKind = suggestionSourceKind(reviews);

  const editLayout = useSidebarReview ? "ultrawide" : "standard";
  const gridStyle = mediaSlot ? EDIT_GRID_STYLES[editLayout] : undefined;

  return (
    <section
      ref={panelRef}
      aria-label="Video edit mode"
      data-edit-layout={editLayout}
      style={gridStyle}
      className={
        mediaSlot
          ? "w-full h-full min-w-0 min-h-0 flex-1 bg-surface text-text-primary relative grid overflow-y-auto overflow-x-hidden custom-scrollbar"
          : "w-full min-w-0 bg-surface border-t border-border-subtle flex flex-col shrink-0 text-text-primary relative"
      }
    >
      {mediaSlot && (
        <div
          data-testid="edit-media-slot"
          style={{ gridArea: "media" }}
          className="relative min-w-0 min-h-[200px] h-full w-full overflow-hidden flex items-center justify-center bg-black"
        >
          {mediaSlot}
        </div>
      )}

      {/* Top Action Bar & Status Strips */}
      <div
        style={mediaSlot ? { gridArea: "toolbar" } : undefined}
        className={`min-w-0 w-full flex flex-col ${mediaSlot ? "border-t border-border-subtle" : ""}`}
      >
      <div className="flex items-center justify-between gap-3 flex-wrap py-2 border-b border-border-subtle bg-base desktop-frame">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Tooltip label="Split at playhead (S)">
            <button
              type="button"
              onClick={handleSplitAtPlayhead}
              disabled={safeDurationMs <= 1}
              className="btn btn-sm btn-secondary gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Scissors size={iconSizes.metadata} aria-hidden="true" />
              <span>Split</span>
            </button>
          </Tooltip>

          <Tooltip label="Remove selected range (Delete)">
            <button
              type="button"
              onClick={handleRemoveSelection}
              disabled={!selection}
              className="btn btn-sm btn-danger gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trash2 size={iconSizes.metadata} aria-hidden="true" />
              <span>Remove</span>
            </button>
          </Tooltip>

          <Tooltip label="Restore selected range">
            <button
              type="button"
              onClick={handleRestoreSelection}
              disabled={!canRestoreSelection}
              className="btn btn-sm btn-secondary gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw size={iconSizes.metadata} aria-hidden="true" />
              <span>Restore</span>
            </button>
          </Tooltip>

          <div className="h-4 w-px bg-border-subtle mx-1" aria-hidden="true" />

          <Tooltip label="Detect sustained low-motion pauses for review">
            <button
              type="button"
              onClick={() => {
                void handleDetectPauses();
              }}
              disabled={
                safeDurationMs <= 1 ||
                pauseScan.status === "scanning" ||
                pauseScan.status === "queued"
              }
              aria-label="Detect pauses"
              className="btn btn-sm btn-secondary gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ScanSearch size={iconSizes.metadata} aria-hidden="true" />
              <span>Detect pauses</span>
            </button>
          </Tooltip>

          <Tooltip label="Add this recording to the background pause scan queue">
            <button
              type="button"
              onClick={handleQueuePauseScan}
              disabled={safeDurationMs <= 1}
              aria-label="Queue pause scan"
              className="btn btn-sm btn-secondary gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>Queue pause scan</span>
            </button>
          </Tooltip>

          <div className="h-4 w-px bg-border-subtle mx-1" aria-hidden="true" />

          <Tooltip label={isPreviewing ? "Stop preview (P)" : "Preview kept footage (P)"}>
            <button
              type="button"
              onClick={handleTogglePreview}
              disabled={totals.finalMs <= 0}
              aria-label={isPreviewing ? "Stop preview" : "Preview"}
              aria-pressed={isPreviewing}
              className="btn btn-sm btn-secondary gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {isPreviewing ? (
                <Square size={iconSizes.metadata} aria-hidden="true" />
              ) : (
                <Play size={iconSizes.metadata} aria-hidden="true" />
              )}
              <span>{isPreviewing ? "Stop preview" : "Preview"}</span>
            </button>
          </Tooltip>

          <div className="h-4 w-px bg-border-subtle mx-1" aria-hidden="true" />

          <Tooltip label="Undo (Ctrl+Z)">
            <button
              type="button"
              onClick={handleUndo}
              disabled={!canUndo}
              aria-label="Undo"
              className="btn btn-sm btn-ghost gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Undo2 size={iconSizes.metadata} aria-hidden="true" />
              <span>Undo</span>
            </button>
          </Tooltip>

          <Tooltip label="Redo (Ctrl+Y)">
            <button
              type="button"
              onClick={handleRedo}
              disabled={!canRedo}
              aria-label="Redo"
              className="btn btn-sm btn-ghost gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Redo2 size={iconSizes.metadata} aria-hidden="true" />
              <span>Redo</span>
            </button>
          </Tooltip>
        </div>

        {/* Duration & Time Summary */}
        <div className="flex items-center gap-3 flex-wrap text-xs tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="text-text-secondary">Source</span>
            <span
              data-testid="edit-time-source"
              className="font-medium text-text-primary"
            >
              {formatMsAsDuration(currentMs)}
            </span>
          </div>
          <span className="text-border-medium" aria-hidden="true">-</span>
          <div className="flex items-center gap-1.5">
            <span className="text-text-secondary">Edited</span>
            <span
              data-testid="edit-time-edited"
              className="font-medium text-accent"
            >
              {formatMsAsDuration(editedCurrentMs)}
            </span>
          </div>
          <span className="text-border-medium" aria-hidden="true">-</span>
          <div className="flex items-center gap-1.5">
            <span className="text-text-secondary">Original</span>
            <span
              data-testid="edit-duration-original"
              className="font-medium text-text-primary"
            >
              {formatMsAsDuration(totals.originalMs)}
            </span>
          </div>
          <span className="text-border-medium" aria-hidden="true">-</span>
          <div className="flex items-center gap-1.5">
            <span className="text-text-secondary">Removed</span>
            <span
              data-testid="edit-duration-removed"
              className="font-medium text-destructive"
            >
              {formatMsAsDuration(totals.removedMs)}
            </span>
          </div>
          <span className="text-border-medium" aria-hidden="true">-</span>
          <div className="flex items-center gap-1.5">
            <span className="text-text-secondary">Final</span>
            <span
              data-testid="edit-duration-final"
              className="font-semibold text-accent"
            >
              {formatMsAsDuration(totals.finalMs)}
            </span>
          </div>

          {hasVerifiedOriginal && (
            <Tooltip
              label={
                restoreBlockedReason ??
                "Restore the full original recording from local backup"
              }
            >
              <button
                ref={restoreTriggerRef}
                type="button"
                onClick={handleOpenRestoreDialog}
                disabled={Boolean(restoreBlockedReason) || isMutationBusy}
                aria-label="Restore original"
                className="btn btn-sm btn-secondary gap-1.5 ml-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <History size={iconSizes.metadata} aria-hidden="true" />
                <span>Restore original</span>
              </button>
            </Tooltip>
          )}

          <Tooltip label={saveBlockedReason ?? "Review cuts and save edited video"}>
            <button
              type="button"
              onClick={handleOpenSaveDialog}
              disabled={Boolean(saveBlockedReason) || isMutationBusy}
              aria-label="Review and save"
              className="btn btn-sm btn-primary gap-1.5 ml-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Save size={iconSizes.metadata} aria-hidden="true" />
              <span>Review and save</span>
            </button>
          </Tooltip>

          <button
            type="button"
            onClick={handleRequestClose}
            disabled={isBusy}
            aria-label="Close edit mode"
            className="btn btn-sm btn-ghost gap-1 ml-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X size={iconSizes.metadata} aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {saveState.status === "saving" && backgrounded && (() => {
        const etaLabel = formatSaveEta(saveState.stage, saveState.etaSeconds);
        return (
          <div
            role="status"
            data-testid="edit-save-background-banner"
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs min-w-0"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="font-medium text-text-primary">
                Saving in background
              </span>
              <span className="text-text-secondary">
                {formatStageLabel(saveState.stage)} -{" "}
                {saveState.mode === "precise" ? "Precise" : "Fast"} mode
                {etaLabel ? ` - ${etaLabel}` : ""}
              </span>
              <span className="tabular-nums text-text-secondary">
                {saveState.percent}%
              </span>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={saveState.percent}
                className="h-1.5 w-24 shrink-0 rounded-sm bg-base border border-border-subtle overflow-hidden"
              >
                <div
                  className="h-full bg-accent transition-all duration-150"
                  style={{ width: `${saveState.percent}%` }}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleViewInQueue}
              className="btn btn-sm btn-secondary h-6 px-2 text-xs shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              View in Queue
            </button>
          </div>
        );
      })()}

      <EditSaveStatusBar
        blockedByQueue={blockedByQueue}
        saveState={saveState}
        onRetry={(request, mode) => {
          void runSave(request, mode);
        }}
        onDismiss={handleDismissSaveStatus}
      />

      <EditRestoreStatusBar
        restoreState={restoreState}
        onRetry={(request) => {
          void runRestore(request);
        }}
        onDismiss={handleDismissRestoreStatus}
      />

      {/* Waveform Status Strip */}
      {(waveformStatus || showWaveformCanvas) && (
        <div
          data-testid="edit-waveform-status"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs text-text-secondary"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {waveformStatus?.kind === "loading" && (
              <span className="animate-pulse">Loading waveform...</span>
            )}
            {waveformStatus?.kind === "error" && (
              <span className="text-destructive truncate">
                Waveform unavailable - {waveformStatus.message}
              </span>
            )}
            {waveformStatus?.kind === "no-audio" && <span>No audio</span>}
            {waveformStatus?.kind === "silent" && <span>Silent track</span>}
            {showWaveformCanvas && (
              <span
                id="quiet-audio-description"
                className="text-text-secondary"
              >
                {waveformStatus?.kind === "silent" ? "- " : ""}Low peak level (&le; {QUIET_AUDIO_PEAK_THRESHOLD} for {QUIET_AUDIO_MIN_DURATION_MS / 1000}s+), not speech detection
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {waveformStatus?.kind === "error" && (
              <button
                type="button"
                onClick={retryWaveform}
                aria-label="Retry waveform"
                className="btn btn-sm btn-secondary h-6 px-2 text-xs gap-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
            {showWaveformCanvas && (
              <>
                <button
                  type="button"
                  data-testid="quiet-audio-toggle"
                  aria-pressed={showQuietAudio}
                  aria-describedby="quiet-audio-description"
                  onClick={() => setShowQuietAudio((prev) => !prev)}
                  className="btn btn-sm btn-secondary h-6 px-2 text-xs gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>Show quiet audio</span>
                  <span
                    data-testid="quiet-audio-count"
                    className="tabular-nums text-text-secondary"
                  >
                    ({quietRanges.length})
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="suggest-quiet-cuts"
                  disabled={!isWaveformReady}
                  aria-describedby="quiet-audio-description"
                  onClick={handleSuggestQuietCuts}
                  className="btn btn-sm btn-secondary h-6 px-2 text-xs gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                >
                  <span>Suggest quiet cuts</span>
                </button>
                <button
                  type="button"
                  data-testid="combine-pause-evidence"
                  disabled={!canCombineEvidence}
                  onClick={handleCombineEvidence}
                  className="btn btn-sm btn-secondary h-6 px-2 text-xs gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
                >
                  <span>Combine evidence</span>
                </button>
                <span
                  data-testid="available-evidence-summary"
                  className="text-[11px] text-text-secondary whitespace-nowrap"
                >
                  {hasQuietEvidence ? `Quiet audio (${quietRanges.length})` : "No quiet audio"}
                  {" - "}
                  {hasMotionEvidence ? `Low motion (${motionEvidence.length})` : "No low motion"}
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {suggestionNotice && (
        <div
          data-testid="quiet-cuts-status"
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs ${
            suggestionNotice.kind === "blocked" ? "text-warning" : "text-text-secondary"
          }`}
        >
          <span className="min-w-0">{suggestionNotice.message}</span>
          <button
            type="button"
            onClick={() => setSuggestionNotice(null)}
            aria-label="Dismiss suggestion notice"
            className="btn btn-sm btn-ghost h-6 px-2 text-xs shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Pause Detection Status Strip */}
      <PauseScanStatusBar
        state={pauseScan}
        onCancel={cancelActiveScan}
        onRetry={() => {
          void handleDetectPauses();
        }}
      />
      {showCachedEmptyStatus && (
        <div
          data-testid="cached-pauses-status"
          className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs text-text-secondary"
        >
          <span>No pauses found in analysis cache. Manual cuts are unchanged.</span>
        </div>
      )}
      {showCachedErrorStatus && (
        <div
          data-testid="cached-pauses-error"
          className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-border-subtle bg-elevated text-xs text-destructive"
        >
          <span className="truncate">
            Cached pause lookup unavailable - {cachedPausesError}
          </span>
        </div>
      )}
      </div>

      {/* Timeline */}
      <div
        style={mediaSlot ? { gridArea: "track" } : undefined}
        className="min-w-0 w-full"
      >
      <EditTimeline
        plan={plan}
        currentMs={currentMs}
        viewport={viewport}
        selection={selection}
        guideRanges={reviews}
        onViewport={setViewport}
        onSeek={handleSeek}
        onSelect={setSelection}
        onBoundsChange={handleTimelineBoundsChange}
      >
        {showWaveformCanvas && (
          <EditWaveformTrack
            peaks={waveform.peaks}
            bucketMs={waveform.bucketMs}
            viewport={viewport}
            quietRanges={showQuietAudio ? quietRanges : undefined}
            drawableWidth={timelineBounds.width > 0 ? timelineBounds.width : undefined}
            drawableHeight={timelineBounds.height > 0 ? timelineBounds.height : undefined}
          />
        )}
        <PauseTimelineOverlays
          reviews={reviews}
          viewport={viewport}
          activeId={activeReviewId}
          onSelect={(item) => {
            setActiveReviewId(item.id);
            setSelection({ startMs: item.startMs, endMs: item.endMs });
          }}
        />
      </EditTimeline>
      </div>

      {/* Pause Review List */}
      <div
        data-testid="edit-review-slot"
        style={mediaSlot ? { gridArea: "review" } : undefined}
        className={
          useSidebarReview
            ? "min-w-0 min-h-0 h-full overflow-hidden flex flex-col"
            : "min-w-0 w-full flex flex-col"
        }
      >
      {showExplicitCachedPrompt && cachedPauses && (
        <div
          data-testid="cached-pauses-prompt"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-border-subtle bg-elevated text-xs text-text-secondary min-w-0"
        >
          <span className="min-w-0">
            {cachedPauses.length} cached pause suggestion
            {cachedPauses.length === 1 ? "" : "s"} available. Load them for review without changing manual cuts.
          </span>
          <button
            type="button"
            onClick={handleLoadCachedSuggestions}
            className="btn btn-sm btn-secondary h-6 px-2 text-xs shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Load cached suggestions
          </button>
        </div>
      )}
      <PauseReviewPanel
        reviews={reviews}
        manual={manual}
        layout={useSidebarReview ? "sidebar" : "stacked"}
        activeId={activeReviewId}
        onSelectId={setActiveReviewId}
        onReview={handleReviewSuggestion}
        onInspect={(range) => {
          setSelection(range);
          handleSeek(range.startMs);
        }}
        onPreviewOriginal={handlePreviewOriginal}
      />
      </div>

      {/* Cut List & Shortcut Hints */}
      <div
        style={mediaSlot ? { gridArea: "cuts" } : undefined}
        className="flex flex-col gap-2 py-2.5 border-t border-border-subtle bg-base min-w-0 desktop-frame"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-medium text-text-primary">
            Removed cuts ({plan.removed.length})
          </span>
          <div
            aria-label="Edit shortcut hints"
            className="flex items-center gap-2 flex-wrap text-[11px] text-text-secondary"
          >
            <span>Click timeline: seek, double-click: select segment</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">S</kbd> Split</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">I</kbd>/<kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">O</kbd> Range</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">Delete</kbd> Remove</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">Ctrl+Z</kbd>/<kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">Y</kbd> Undo/Redo</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">P</kbd> Preview</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">Space</kbd> Play</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">←</kbd>/<kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">→</kbd> Seek</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">Shift+←/→</kbd> Fine</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">+/-</kbd> Zoom</span>
            <span><kbd className="px-1 py-0.5 rounded-sm bg-elevated border border-border-subtle font-mono text-text-primary">Esc</kbd> Clear/Close</span>
          </div>
        </div>

        <div
          data-testid="edit-cut-list"
          className="max-h-[clamp(80px,14vh,112px)] overflow-y-auto custom-scrollbar flex flex-col gap-1"
        >
          {plan.removed.length === 0 ? (
            <div className="text-xs text-text-secondary py-1">
              No cuts yet. Split with S or set a range with I and O, then press Delete to remove it.
            </div>
          ) : (
            plan.removed.map((cut, index) => {
              const rangeLabel = `${formatMsAsDuration(cut.startMs)} - ${formatMsAsDuration(cut.endMs)}`;
              const cutLengthLabel = formatMsAsDuration(cut.endMs - cut.startMs);
              return (
                <div
                  key={`${cut.startMs}-${cut.endMs}`}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-elevated border border-border-subtle text-xs tabular-nums"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-text-secondary">Cut {index + 1}</span>
                    <span className="text-text-primary font-medium truncate">
                      {rangeLabel}
                    </span>
                    <span className="text-text-secondary">
                      ({cutLengthLabel})
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => audition(cut)}
                      aria-label={`Preview join ${index + 1}`}
                      className="btn btn-sm btn-ghost h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Play size={12} aria-hidden="true" />
                      <span>Preview join</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSeek(cut.startMs)}
                      aria-label={`Jump to cut ${index + 1} at ${formatMsAsDuration(cut.startMs)}`}
                      className="btn btn-sm btn-ghost h-6 px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Jump
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelection({ startMs: cut.startMs, endMs: cut.endMs });
                        handleSeek(cut.startMs);
                      }}
                      aria-label={`Adjust cut ${index + 1}`}
                      className="btn btn-sm btn-ghost h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <SlidersHorizontal size={12} aria-hidden="true" />
                      <span>Adjust</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRestoreCut(cut)}
                      aria-label={`Restore cut ${index + 1}`}
                      className="btn btn-sm btn-secondary h-6 px-2 text-xs gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                      <span>Restore</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {frozenSave && (
        <EditSaveDialog
          plan={frozenSave.plan}
          pendingCount={frozenSave.pendingCount}
          path={frozenSave.path}
          hasOriginal={frozenSave.hasOriginal}
          onConfirm={(mode) => {
            void runSave(frozenSave, mode);
          }}
          onCancel={handleCloseSaveDialog}
        />
      )}

      {saveState.status === "saving" && !backgrounded && (
        <EditSaveProgressDialog
          mode={saveState.mode}
          stage={saveState.stage}
          percent={saveState.percent}
          etaSeconds={saveState.etaSeconds}
          cancellable={saveState.cancellable}
          onCancel={handleCancelSave}
          onBackground={sendToBackground}
        />
      )}

      {frozenRestore && (
        <EditRestoreDialog
          path={frozenRestore.path}
          onConfirm={() => {
            void runRestore(frozenRestore);
          }}
          onCancel={handleCloseRestoreDialog}
        />
      )}

      {restoreState.status === "restoring" && (
        <EditRestoreProgressDialog
          stage={restoreState.stage}
          percent={restoreState.percent}
          cancellable={restoreState.cancellable}
          onCancel={handleCancelRestore}
        />
      )}

      {/* Replace Pending Suggestions Confirmation Dialog */}
      {pendingReplace && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Replace pending suggestions"
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-sm rounded-md bg-elevated border border-border-medium p-4 flex flex-col gap-3 shadow-sm">
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold text-text-primary">
                Replace pending suggestions?
              </h3>
              <p className="text-xs text-text-secondary">
                Replace {reviews.length} untouched pending{" "}
                {activeSourceKind ? DETECTOR_LABEL[activeSourceKind] : "existing"}{" "}
                suggestion{reviews.length === 1 ? "" : "s"} with{" "}
                {pendingReplace.items.length}{" "}
                {DETECTOR_LABEL[pendingReplace.target]}{" "}
                suggestion{pendingReplace.items.length === 1 ? "" : "s"}? Manual cuts will not be changed.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingReplace(null)}
                className="btn btn-sm btn-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReplace}
                className="btn btn-sm btn-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Replace suggestions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discard Confirmation Dialog */}
      {confirmDiscardOpen && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Discard unsaved edits"
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-sm rounded-md bg-elevated border border-border-medium p-4 flex flex-col gap-3 shadow-sm">
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold text-text-primary">
                Discard unsaved edits?
              </h3>
              <p className="text-xs text-text-secondary">
                Closing edit mode will discard your current splits and removed cuts. Source footage is not modified.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscardOpen(false)}
                className="btn btn-sm btn-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardOpen(false);
                  onClose();
                }}
                className="btn btn-sm btn-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Discard edits
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
