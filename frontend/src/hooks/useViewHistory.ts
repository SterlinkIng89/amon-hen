import { useCallback, useEffect, useRef } from "react";
import { VideoFile, ViewMode } from "../types";
import { useAppStore } from "../store/useAppStore";
import { HistoryState, Visit, stepHistory } from "../utils/viewHistory";

interface UseViewHistoryOptions {
  readonly view: ViewMode;
  readonly selectedVideo: VideoFile | null;
  readonly sortedVideos: readonly VideoFile[];
  readonly ytAuthed: boolean;
  readonly waitingForStartupYouTubeAuth: boolean;
  readonly modalOpen: boolean;
  readonly requiresYouTubeAuth: (view: ViewMode) => boolean;
  readonly setView: (view: ViewMode) => void;
  readonly setSelectedIndex: (index: number) => void;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
    ),
  );
}

function hasActiveDialog(): boolean {
  return Boolean(
    document.querySelector('[role="dialog"], [aria-modal="true"], dialog[open]'),
  );
}

function visitsMatch(a: Visit, b: Visit): boolean {
  if (a.view !== b.view) return false;
  return a.view !== "player" || (b.view === "player" && a.path === b.path);
}

export function useViewHistory({
  view,
  selectedVideo,
  sortedVideos,
  ytAuthed,
  waitingForStartupYouTubeAuth,
  modalOpen,
  requiresYouTubeAuth,
  setView,
  setSelectedIndex,
}: UseViewHistoryOptions): void {
  const historyRef = useRef<HistoryState>({ entries: [], index: -1 });
  const pendingReplayRef = useRef<Visit | null>(null);
  const sortedVideosRef = useRef(sortedVideos);
  sortedVideosRef.current = sortedVideos;
  const ytAuthedRef = useRef(ytAuthed);
  ytAuthedRef.current = ytAuthed;
  const modalOpenRef = useRef(modalOpen);
  modalOpenRef.current = modalOpen;

  const isVisitAvailable = useCallback(
    (entry: Visit): boolean => {
      if (entry.view === "player") {
        return sortedVideosRef.current.some((v) => v.path === entry.path);
      }
      return requiresYouTubeAuth(entry.view) ? ytAuthedRef.current : true;
    },
    [requiresYouTubeAuth],
  );

  const navigateHistory = useCallback(
    (direction: "back" | "forward"): boolean => {
      const prev = historyRef.current;
      const next = stepHistory(prev, direction, isVisitAvailable);
      if (next === prev) return false;

      const target = next.entries[next.index];
      if (!target) return false;

      let playerIdx = -1;
      if (target.view === "player") {
        playerIdx = sortedVideosRef.current.findIndex(
          (v) => v.path === target.path,
        );
        if (playerIdx === -1) return false;
      }

      const currentState = useAppStore.getState();
      const currentVisit: Visit =
        currentState.view === "player"
          ? {
              view: "player",
              path:
                sortedVideosRef.current[currentState.selectedIndex]?.path ?? "",
            }
          : { view: currentState.view };

      historyRef.current = next;
      if (!visitsMatch(currentVisit, target)) {
        pendingReplayRef.current = target;
      }
      if (playerIdx !== -1) {
        setSelectedIndex(playerIdx);
      }
      setView(target.view);
      return true;
    },
    [isVisitAvailable, setSelectedIndex, setView],
  );

  useEffect(() => {
    if (waitingForStartupYouTubeAuth) return;

    const currentVisit: Visit | null =
      view === "player"
        ? selectedVideo
          ? { view: "player", path: selectedVideo.path }
          : null
        : { view };
    if (!currentVisit) return;

    if (pendingReplayRef.current) {
      if (visitsMatch(pendingReplayRef.current, currentVisit)) {
        pendingReplayRef.current = null;
      }
      return;
    }

    historyRef.current = stepHistory(
      historyRef.current,
      currentVisit,
      isVisitAvailable,
    );
  }, [view, selectedVideo, waitingForStartupYouTubeAuth, isVisitAvailable]);

  useEffect(() => {
    let handledButton: number | null = null;

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      handledButton = null;
      if (
        modalOpenRef.current ||
        hasActiveDialog() ||
        isEditableEventTarget(e.target)
      ) {
        return;
      }

      if (navigateHistory(e.button === 3 ? "back" : "forward")) {
        handledButton = e.button;
        e.preventDefault();
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      if ((e.button === 3 || e.button === 4) && handledButton === e.button) {
        e.preventDefault();
      }
    };

    const handleAuxClick = (e: MouseEvent) => {
      if ((e.button === 3 || e.button === 4) && handledButton === e.button) {
        e.preventDefault();
        handledButton = null;
      }
    };

    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("auxclick", handleAuxClick);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("auxclick", handleAuxClick);
    };
  }, [navigateHistory]);
}
