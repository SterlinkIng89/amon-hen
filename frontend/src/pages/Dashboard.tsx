import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { FolderPlus } from "lucide-react";
import { iconSizes } from "../components/ui/iconSizes";
import {
  IsYouTubeAuthed,
  SaveVideoMetadata,
  SyncRecentVideos,
  UploadToYouTube,
  LoadConfig,
  GetUploadSessions,
  OpenFolderInExplorer,
} from "../../wailsjs/go/backend/App";
import { EventsOn, EventsOff } from "../../wailsjs/runtime/runtime";

// Types & Utils
import { VideoFile, ViewMode, GameProfile, SortMode, PlaylistPrivacy } from "../types";
import {
  groupVideos,
  resolveDisplayTitle,
} from "../utils/videoUtils";
import { filterLibraryVideos } from "../utils/filterLibraryVideos";
import { dispatchQueueUploads } from "../utils/queueScheduler";

// Global store
import { useAppStore } from "../store/useAppStore";

// Hooks
import { useVideoLibrary } from "../hooks/useVideoLibrary";
import { useAdvancedFilters } from "../components/ui/AdvancedFilters";
import { useStreamPort } from "../hooks/useStreamPort";
import { useRecordingFavorites } from "../hooks/useRecordingFavorites";
import { useAnalysisRows } from "../hooks/useAnalysisRows";
import { isPositivePauseAnalysis } from "../components/video/AnalysisPauseBadge";
import { AnalysisProgressBanner } from "../components/video/AnalysisProgressBanner";
import { EditQueueBanner } from "../components/video/editor/EditQueueBanner";
import { hasBackgroundEdit } from "../store/editSaveQueue";
import { useToast } from "../components/ui/ToastContainer";
import { canonicalizeScanPath } from "../store/pauseScanStore";
import { useViewHistory } from "../hooks/useViewHistory";

// UI
import AppHeader from "../components/layout/AppHeader";
import VideoGrid from "../components/video/VideoGrid";
import PlayerView from "../components/video/PlayerView";
import StreamStatus from "../components/video/StreamStatus";
import ChannelPage from "./ChannelPage";
import QueuePage from "./QueuePage";
import StatsPage from "./StatsPage";
import SteamStats from "./SteamStats";
import UploadDialog, {
  UploadOptions,
} from "../components/youtube/UploadDialog";
import UploadQueue, {
  QueueItem,
  startYouTubeUpload,
} from "../components/youtube/UploadQueue";

import SettingsPanel from "../components/layout/SettingsPanel";
import BulkActionBar from "../components/video/BulkActionBar";
import DevLogsPanel from "../components/youtube/DevLogsPanel";
import FolderSettingsDialog from "../components/layout/FolderSettingsDialog";
import LibrarySubHeader from "../components/video/LibrarySubHeader";
import TagManagementModal from "../components/ui/TagManagementModal";
import UploadedCleanupModal from "../components/video/UploadedCleanupModal";
import ErrorBoundary from "../components/ui/ErrorBoundary";

function requiresStartupYouTubeAuth(view: ViewMode): boolean {
  return view === "channel" || view === "stats" || view === "queue";
}

function applySortMode(videos: VideoFile[], mode: SortMode): VideoFile[] {
  const arr = [...videos];
  switch (mode) {
    case "name":
      return arr.sort((a, b) => a.name.localeCompare(b.name));
    case "size":
      return arr.sort((a, b) => b.size - a.size);
    case "duration":
      return arr.sort((a, b) => (b.durationSecs || 0) - (a.durationSecs || 0));
    case "episode":
      return arr.sort((a, b) => (b.episode || 0) - (a.episode || 0));
    case "date":
    default:
      return arr.sort((a, b) => b.modTime - a.modTime);
  }
}

export default function Dashboard() {
  // ── Global store ────────────────────────────────────────────────────────────
  const {
    queue,
    batchProgress,
    setQueue,
    addToQueue: addUploads,
    queueRunning,
    setQueueRunning,
    queueStartMode,
    setQueueStartMode,
    queueAddedAt,
    queueDoneAt,
    bumpQueueDone,
    ytAuthed,
    setYtAuthed,
    view,
    setView,
    sortMode,
    setSortMode,
    groupMode,
    setGroupMode,
    filterUploaded,
    setFilterUploaded,
    selectedIndex: storedIndex,
    setSelectedIndex,
  } = useAppStore();

  // ── Video library hook ───────────────────────────────────────────────────────
  const {
    videos,
    folders,
    activeFolders,
    scanning,
    error,
    isDraggingOver,
    exportedPendingPaths,
    handleAddFolder,
    handleRemoveFolder,
    handleRescan,
    applySavedEdit,
    toggleFolder,
  } = useVideoLibrary();

  // ── Local UI state ───────────────────────────────────────────────────────────
  const { streamPort, streamError, retryStream } = useStreamPort(
    view === "player",
  );
  const [uploadTarget, setUploadTarget] = useState<VideoFile | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const lastSelectedPath = useRef<string | null>(null);
  const [devLogsOpen, setDevLogsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [suggestionsOnly, setSuggestionsOnly] = useState(false);
  const { favorites } = useRecordingFavorites();
  const [settingsFolder, setSettingsFolder] = useState<string | null>(null);
  const [tagManagementOpen, setTagManagementOpen] = useState(false);
  const handleCloseTagManagement = useCallback(() => setTagManagementOpen(false), []);
  const [gameProfiles, setGameProfiles] = useState<Record<string, GameProfile>>(
    {},
  );
  const [tagPlaylists, setTagPlaylists] = useState<Record<string, string>>({});
  const [titleSeparator, setTitleSeparator] = useState(" — ");
  const [cleanupModalOpen, setCleanupModalOpen] = useState(false);

  const uploadedVideos = videos.filter((v) => Boolean(v.youtubeId));
  const reclaimableBytes = uploadedVideos.reduce((acc, v) => acc + v.size, 0);

  useEffect(() => {
    LoadConfig()
      .then((cfg) => {
        setGameProfiles(cfg.game_profiles || {});
        setTagPlaylists(cfg.tag_playlists || {});
        if (cfg.title_separator) setTitleSeparator(cfg.title_separator);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    GetUploadSessions()
      .then((sessions) => {
        if (!sessions || sessions.length === 0) return;
        setQueue((currQueue) => {
          const newItems: QueueItem[] = [];
          sessions.forEach((s) => {
            if (currQueue.some((q) => q.videoPath === s.videoPath)) return;
            const pct =
              s.totalBytes > 0
                ? Math.round((s.bytesUploaded / s.totalBytes) * 100)
                : 0;
            const fileName = s.videoPath.split(/[/\\]/).pop() || "Video";
            newItems.push({
              id: `session-${s.videoPath}`,
              videoPath: s.videoPath,
              videoName: fileName,
              size: s.totalBytes,
              title: s.title || fileName,
              description: s.description || "",
              privacy:
                s.privacy === "public" || s.privacy === "private"
                  ? s.privacy
                  : "unlisted",
              status: "interrupted",
              progress: pct,
              playlistId: s.playlistId,
              gameTag: s.gameTag,
              episode: s.episode,
              resumable: true,
              resumedFrom: s.bytesUploaded,
            });
          });
          return newItems.length > 0 ? [...currQueue, ...newItems] : currQueue;
        });
      })
      .catch(() => {});
  }, []);

  // ── Advanced library filters ─────────────────────────────────────────────────
  const libFilters = useAdvancedFilters();

  const restoredIndexRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const [listRoot, setListRoot] = useState<HTMLElement | null>(null);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const runningRef = useRef(queueRunning);
  runningRef.current = queueRunning;

  useEffect(() => {
    if (listRef.current) setListRoot(listRef.current);
  }, []);

  // ── Derived state ────────────────────────────────────────────────────────────
  const availableTags = useMemo(
    () => Array.from(new Set(videos.map((v) => v.game).filter(Boolean))).sort(),
    [videos],
  );

  const analysisRows = useAnalysisRows(videos);

  const suggestionPaths = useMemo(() => {
    const next = new Set<string>();
    for (const [path, row] of analysisRows) {
      if (isPositivePauseAnalysis(row)) {
        next.add(path);
      }
    }
    return next;
  }, [analysisRows]);

  const sortedVideos = useMemo(
    () => applySortMode(videos, sortMode),
    [videos, sortMode],
  );

  // A background cut can reorder the library while another recording has unsaved edits.
  const previous = useRef({ videos, sortedVideos, view, storedIndex });
  const last = previous.current;
  let selectedIndex = storedIndex;
  if (view === "player" && last.view === "player" && last.videos !== videos &&
      storedIndex === last.storedIndex && last.sortedVideos[storedIndex]) {
    const path = last.sortedVideos[storedIndex].path;
    const movedTo = sortedVideos.findIndex(video => video.path === path);
    if (movedTo >= 0) selectedIndex = movedTo;
  }
  React.useLayoutEffect(() => {
    previous.current = { videos, sortedVideos, view, storedIndex: selectedIndex };
    if (selectedIndex !== storedIndex) setSelectedIndex(selectedIndex);
  }, [videos, sortedVideos, view, selectedIndex, storedIndex, setSelectedIndex]);

  const filteredVideos = useMemo(
    () =>
      filterLibraryVideos(sortedVideos, {
        activeFolders,
        tagFilter,
        gameProfiles,
        filterUploaded,
        favoritesOnly,
        favorites,
        suggestionsOnly,
        suggestionPaths,
        searchQuery,
        dateFrom: libFilters.dateFrom,
        dateTo: libFilters.dateTo,
        excludeWords: libFilters.excludeWords,
      }),
    [
      sortedVideos,
      activeFolders,
      tagFilter,
      gameProfiles,
      filterUploaded,
      favoritesOnly,
      favorites,
      suggestionsOnly,
      suggestionPaths,
      searchQuery,
      libFilters.dateFrom,
      libFilters.dateTo,
      libFilters.excludeWords,
    ],
  );

  const queuedPathsSet = useMemo(
    () =>
      new Set(
        queue
          .filter((item) => item.status === "pending")
          .map((item) => item.videoPath),
      ),
    [queue],
  );

  const groups = useMemo(
    () => groupVideos(filteredVideos, groupMode, queuedPathsSet),
    [filteredVideos, groupMode, queuedPathsSet],
  );
  const selectedVideo = selectedIndex >= 0 ? sortedVideos[selectedIndex] : null;
  const [startupYouTubeCheckPending, setStartupYouTubeCheckPending] = useState(
    () => requiresStartupYouTubeAuth(view),
  );
  const waitingForStartupYouTubeAuth =
    startupYouTubeCheckPending && requiresStartupYouTubeAuth(view);

  useViewHistory({
    view,
    selectedVideo,
    sortedVideos,
    ytAuthed,
    waitingForStartupYouTubeAuth,
    modalOpen:
      uploadTarget !== null ||
      settingsOpen ||
      devLogsOpen ||
      settingsFolder !== null ||
      tagManagementOpen ||
      cleanupModalOpen,
    requiresYouTubeAuth: requiresStartupYouTubeAuth,
    setView,
    setSelectedIndex,
  });

  // ── Init: YouTube auth ──────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    let authCompletedByEvent = false;
    const initialView = useAppStore.getState().view;

    const unsubAuth = EventsOn("youtube:auth-complete", () => {
      authCompletedByEvent = true;
      setYtAuthed(true);
      setStartupYouTubeCheckPending(false);
    });

    (async () => {
      let authed: boolean | null = null;
      try {
        authed = await IsYouTubeAuthed();
      } catch {
        authed = null;
      }
      if (cancelled || authCompletedByEvent) return;
      if (authed !== null) {
        setYtAuthed(authed);
      }
      if (
        !authed &&
        requiresStartupYouTubeAuth(initialView) &&
        useAppStore.getState().view === initialView
      ) {
        setView("grid");
      }
      setStartupYouTubeCheckPending(false);
    })();

    return () => {
      cancelled = true;
      unsubAuth();
    };
  }, []);

  // ── Restore selectedIndex once videos are loaded (once only) ─────────────────
  useEffect(() => {
    if (videos.length === 0 || restoredIndexRef.current) return;
    restoredIndexRef.current = true;
    if (
      view === "player" &&
      selectedIndex >= 0 &&
      selectedIndex < sortedVideos.length
    ) {
      // Already restored from store — nothing to do
    } else {
      setView(
        view === "channel"
          ? "channel"
          : view === "stats"
            ? "stats"
            : view === "player"
              ? "grid"
              : view,
      );
    }
  }, [videos]);

  // ── Clear selection on view change away from library ────────────────────────
  useEffect(() => {
    if (view !== "grid" && view !== "player") {
      if (selectedPaths.length > 0) {
        setSelectedPaths([]);
        lastSelectedPath.current = null;
      }
    }
  }, [view]);

  // ── Escape key: clear selection or search ────────────────────────────────────
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (selectedPaths.length > 0) {
          setSelectedPaths([]);
          lastSelectedPath.current = null;
        } else if (searchQuery) {
          setSearchQuery("");
        }
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [selectedPaths.length, searchQuery]);

  // ── Video click and select handlers ──────────────────────────────────────────
  const togglePathSelection = (path: string) => {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
    lastSelectedPath.current = path;
  };

  const handleSelectToggle = (filteredIdx: number) => {
    const video = filteredVideos[filteredIdx];
    if (video) togglePathSelection(video.path);
  };

  const handleSelectGroup = (paths: string[], select: boolean) => {
    setSelectedPaths((prev) => {
      if (select) {
        const next = new Set(prev);
        paths.forEach((p) => next.add(p));
        return Array.from(next);
      } else {
        const toRemove = new Set(paths);
        return prev.filter((p) => !toRemove.has(p));
      }
    });
  };

  const handleVideoClick = (filteredIdx: number, e: React.MouseEvent) => {
    const video = filteredVideos[filteredIdx];
    if (!video) return;

    const sortedIdx = sortedVideos.findIndex((v) => v.path === video.path);

    let currentPaths = [...selectedPaths];
    if (
      view === "player" &&
      currentPaths.length === 0 &&
      (e.shiftKey || e.ctrlKey || e.metaKey)
    ) {
      if (selectedIndex !== -1 && sortedVideos[selectedIndex]) {
        currentPaths.push(sortedVideos[selectedIndex].path);
      }
    }

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      togglePathSelection(video.path);
      return;
    }

    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const anchorPath =
        lastSelectedPath.current ||
        (selectedIndex !== -1 ? sortedVideos[selectedIndex]?.path : null) ||
        filteredVideos[0]?.path;

      const visibleStartIdx = filteredVideos.findIndex(
        (v) => v.path === anchorPath,
      );
      const visibleEndIdx = filteredIdx;

      if (visibleStartIdx !== -1 && visibleEndIdx !== -1) {
        const start = Math.min(visibleStartIdx, visibleEndIdx);
        const end = Math.max(visibleStartIdx, visibleEndIdx);
        const next = new Set(currentPaths);
        for (let i = start; i <= end; i++) {
          next.add(filteredVideos[i].path);
        }
        setSelectedPaths(Array.from(next));
      }
      lastSelectedPath.current = video.path;
      return;
    }

    const inSelectionMode =
      view === "player" ? currentPaths.length > 1 : currentPaths.length > 0;
    if (inSelectionMode) {
      e.preventDefault();
      e.stopPropagation();
      togglePathSelection(video.path);
      return;
    }

    lastSelectedPath.current = video.path;
    setSelectedPaths([]);
    setSelectedIndex(sortedIdx);
    setView("player");
  };

  const goTo = (i: number) => {
    if (i >= 0 && i < sortedVideos.length) setSelectedIndex(i);
  };

  const handleOpenVideoByPath = useCallback(
    (targetPath: string) => {
      const targetCanon = canonicalizeScanPath(targetPath);
      const idx = sortedVideos.findIndex(
        (v) => canonicalizeScanPath(v.path) === targetCanon,
      );
      if (idx !== -1) {
        setSelectedPaths([]);
        setSelectedIndex(idx);
        setView("player");
      }
    },
    [sortedVideos, setSelectedIndex, setView],
  );

  // ── Shared queue scheduler ──────────────────────────────────────────────────
  const processQueue = (currentQueue: QueueItem[]) => {
    dispatchQueueUploads({
      queue: currentQueue,
      mode: useAppStore.getState().queueStartMode,
      running: runningRef.current,
      onUpdateQueue: (next) => setQueue(next),
      onSetRunning: setQueueRunning,
      startUpload: startYouTubeUpload,
    });
  };

  // ── Upload helpers ───────────────────────────────────────────────────────────
  const { addToast } = useToast();
  const addToQueue: typeof addUploads = (items, position) => {
    const available = items.filter(item => !hasBackgroundEdit(item.videoPath));
    if (available.length !== items.length) {
      addToast("Videos with background edits were skipped. Finish those edits before uploading.", "warning");
    }
    return available.length ? addUploads(available, position) : [];
  };

  const handleAddToQueue = (item: QueueItem): boolean => {
    const added = addToQueue(
      [item],
      item.status === "uploading" ? "prepend" : "append",
    );
    return added.length > 0;
  };

  const handleUploadNow = async (video: VideoFile, opts: UploadOptions) => {
    await SaveVideoMetadata(
      video.path,
      video.game || "",
      opts.title,
      opts.description,
      opts.privacy,
      opts.playlistId || "",
      video.episode || 0,
      video.event || "",
      video.gameMode || "",
      video.customVars || {},
    ).catch(console.error);

    const added = handleAddToQueue({
      id: crypto.randomUUID(),
      videoPath: video.path,
      videoName: video.name,
      size: video.size,
      title: opts.title,
      description: opts.description,
      privacy: opts.privacy,
      status: "uploading",
      progress: 0,
      playlistId: opts.playlistId,
      gameTag: video.game,
      episode: video.episode,
    });
    if (!added) return;

    UploadToYouTube(
      video.path,
      opts.title,
      opts.description,
      opts.privacy,
      opts.playlistId || "",
      video.game || "",
      video.episode || 0,
      "",
    ).catch(() => {});

    handleRescan();
  };

  const handleAddToQueueModal = async (
    video: VideoFile,
    opts: UploadOptions,
  ) => {
    await SaveVideoMetadata(
      video.path,
      video.game || "",
      opts.title,
      opts.description,
      opts.privacy,
      opts.playlistId || "",
      video.episode || 0,
      video.event || "",
      video.gameMode || "",
      video.customVars || {},
    ).catch(console.error);

    addToQueue([
      {
        id: crypto.randomUUID(),
        videoPath: video.path,
        videoName: video.name,
        size: video.size,
        title: opts.title,
        description: opts.description,
        privacy: opts.privacy,
        status: "pending",
        progress: 0,
        playlistId: opts.playlistId,
        gameTag: video.game,
        episode: video.episode,
      },
    ]);
    handleRescan();
  };

  const handleQuickQueue = (video: VideoFile) => {
    if (video.youtubeId) return;

    const resolvedPlaylistId =
      video.playlistId ||
      (video.game && tagPlaylists[video.game] && tagPlaylists[video.game] !== "none"
        ? tagPlaylists[video.game]
        : "");

    const item: QueueItem = {
      id: crypto.randomUUID(),
      videoPath: video.path,
      videoName: video.name,
      size: video.size,
      title: resolveDisplayTitle(video, gameProfiles, titleSeparator),
      description: video.description || "",
      privacy:
        (video.privacy as PlaylistPrivacy) ||
        useAppStore.getState().defaultVideoPrivacy,
      status: "pending",
      progress: 0,
      playlistId: resolvedPlaylistId,
      gameTag: video.game || "",
      episode: video.episode || 0,
    };

    handleAddToQueue(item);
  };

  const handleOpenInExplorer = (video: VideoFile) => {
    if (video.path) {
      OpenFolderInExplorer(video.path).catch((err) => {
        console.error("Failed to open file in explorer:", err);
      });
    }
  };

  // ── Queue stats for header ───────────────────────────────────────────────────
  const pendingCount = queue.filter((i) => i.status === "pending").length;
  const uploadingCount = queue.filter((i) => i.status === "uploading").length;
  const queueCount = pendingCount + uploadingCount;

  // Global upload progress (single byte-weighted batch snapshot from store)
  const uploadProgress: number =
    batchProgress.kind === "idle" ? 0 : batchProgress.percent;

  // ── QueuePage handlers ───────────────────────────────────────────────────────
  const handleQueueStart = () => {
    const latestQueue = useAppStore.getState().queue;
    if (!latestQueue.some((i) => i.status === "pending")) return;
    setQueueRunning(true);
    runningRef.current = true;
    processQueue(latestQueue);
  };

  const isSelecting =
    (view === "grid" || view === "player") &&
    selectedPaths.length > (view === "player" ? 1 : 0);

  const selectedVideos = useMemo(
    () =>
      selectedPaths
        .map((p) => sortedVideos.find((v) => v.path === p))
        .filter((v): v is VideoFile => v !== undefined),
    [selectedPaths, sortedVideos],
  );

  return (
    <div className="flex flex-col h-screen overflow-hidden">
      {/* Hidden logic component — drives upload events */}
      <UploadQueue
        queue={queue}
        running={queueRunning}
        queueMode={queueStartMode}
        onUpdateQueue={(q) => setQueue(q)}
        onSetRunning={setQueueRunning}
        onUploadDone={() => {
          bumpQueueDone();
          handleRescan();
          // Refresh YT data after each upload so the upload-arrow icon
          // updates to the YouTube link icon automatically in the Library
          if (ytAuthed) {
            SyncRecentVideos(5).catch(() => {});
          }
        }}
      />

      <AppHeader
        view={view as ViewMode}
        foldersCount={folders.length}
        scanning={scanning}
        queueCount={queueCount}
        uploadingCount={uploadingCount}
        uploadProgress={uploadProgress}
        queueAddedAt={queueAddedAt}
        queueDoneAt={queueDoneAt}
        ytAuthed={ytAuthed}
        reclaimableBytes={reclaimableBytes}
        onSetView={setView}
        onRescan={handleRescan}
        onOpenCleanup={() => setCleanupModalOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onAddFolder={handleAddFolder}
        onOpenDevLogs={() => setDevLogsOpen(true)}
      />

      <EditQueueBanner onSaved={applySavedEdit} />
      <AnalysisProgressBanner
        onOpenVideoByPath={handleOpenVideoByPath}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {(view === "grid" || view === "player") && (
        <LibrarySubHeader
          folders={folders}
          activeFolders={activeFolders}
          filteredVideos={filteredVideos}
          searchQuery={searchQuery}
          sortMode={sortMode}
          groupMode={groupMode}
          onSearchChange={setSearchQuery}
          onSortChange={setSortMode}
          onGroupChange={setGroupMode}
          onToggleFolder={toggleFolder}
          onOpenFolderSettings={setSettingsFolder}
          filterUploaded={filterUploaded}
          onToggleFilterUploaded={() => setFilterUploaded(!filterUploaded)}
          favoritesOnly={favoritesOnly}
          onToggleFavorites={() => setFavoritesOnly((prev) => !prev)}
          suggestionsOnly={suggestionsOnly}
          onToggleSuggestions={() => setSuggestionsOnly((prev) => !prev)}
          onOpenCleanup={() => setCleanupModalOpen(true)}
          advancedFilters={libFilters.value}
          onAdvancedFiltersChange={libFilters.onChange}
          onOpenTagManagement={() => setTagManagementOpen(true)}
          availableTags={availableTags}
          tagFilter={tagFilter}
          onTagFilterChange={setTagFilter}
        />
      )}

      {/* Bulk action bar */}
      {isSelecting && (
        <BulkActionBar
          selectedPaths={selectedPaths}
          selectedVideos={selectedVideos}
          onClearSelection={() => {
            setSelectedPaths([]);
            lastSelectedPath.current = null;
          }}
          onRescanOnly={() => handleRescan()}
          onTagsSaved={() => {
            setSelectedPaths([]);
            lastSelectedPath.current = null;
            handleRescan();
          }}
          onFilesDeleted={() => {
            setSelectedPaths([]);
            lastSelectedPath.current = null;
            setSelectedIndex(-1);
            handleRescan();
          }}
          onAddToQueue={(items) => {
            addToQueue(items);
          }}
          gameProfiles={gameProfiles}
          titleSeparator={titleSeparator}
        />
      )}

      <div className="flex-1 flex overflow-hidden relative">
        {error && (
          <div
            style={{
              padding: "16px",
              color: "#f87171",
              background: "rgba(248,113,113,0.1)",
              textAlign: "center",
            }}
          >
            {error}
          </div>
        )}

        {view === "grid" && (
          <ErrorBoundary area="Video Grid">
            <VideoGrid
              folders={folders}
              activeFolders={activeFolders}
              groups={groups}
              allVideos={sortedVideos}
              sortedVideos={filteredVideos}
              sortMode={sortMode}
              groupMode={groupMode}
              selectedPaths={selectedPaths}
              onOpenVideo={handleVideoClick}
              onSelectToggle={handleSelectToggle}
              onSelectGroup={handleSelectGroup}
              onUploadTarget={setUploadTarget}
              onQuickQueue={handleQuickQueue}
              onOpenInExplorer={handleOpenInExplorer}
              exportedPendingPaths={exportedPendingPaths}
              analysisRows={analysisRows}
              scanning={scanning}
              onAddFolder={handleAddFolder}
              onRescan={handleRescan}
              onResetFilters={() => {
                setSearchQuery("");
                setTagFilter("");
                setFilterUploaded(false);
                setFavoritesOnly(false);
                setSuggestionsOnly(false);
                libFilters.clearAll();
                new Set(activeFolders).forEach((folder) => toggleFolder(folder));
              }}
            />
          </ErrorBoundary>
        )}

        {view === "player" &&
          (streamPort > 0 ? (
            <ErrorBoundary area="Player">
              <PlayerView
                sortedVideos={filteredVideos}
                allVideos={sortedVideos}
                selectedVideo={selectedVideo}
                selectedIndex={selectedIndex}
                streamPort={streamPort}
                listRef={listRef}
                listRoot={listRoot}
                selectedPaths={selectedPaths}
                onGoTo={goTo}
                onVideoClick={handleVideoClick}
                onUploadTarget={setUploadTarget}
                onTagSaved={handleRescan}
                onFilesDeleted={() => {
                  setSelectedIndex(-1);
                  handleRescan();
                }}
                onAddToQueue={handleAddToQueue}
              />
            </ErrorBoundary>
          ) : (
            <StreamStatus
              error={streamError}
              onRetry={retryStream}
              onBackToLibrary={() => setView("grid")}
            />
          ))}

        {waitingForStartupYouTubeAuth ? (
          <div
            role="status"
            className="flex-1 flex items-center justify-center p-8 text-sm text-text-secondary"
          >
            Checking YouTube connection…
          </div>
        ) : (
          <>
            {view === "channel" && (
              <ErrorBoundary area="Channel">
                <ChannelPage />
              </ErrorBoundary>
            )}

            {view === "stats" && (
              <ErrorBoundary area="Stats">
                <StatsPage />
              </ErrorBoundary>
            )}
          </>
        )}

        {view === "steam" && (
          <ErrorBoundary area="SteamStats">
            <SteamStats />
          </ErrorBoundary>
        )}

        {!waitingForStartupYouTubeAuth && view === "queue" && (
          <ErrorBoundary area="Queue">
            <QueuePage
              queue={queue}
              batchProgress={batchProgress}
              running={queueRunning}
              mode={queueStartMode}
              onModeChange={setQueueStartMode}
              onUpdateQueue={(q) => setQueue(q)}
              onSetRunning={setQueueRunning}
              onStart={handleQueueStart}
            />
          </ErrorBoundary>
        )}

        {/* Drag & drop overlay */}
        {isDraggingOver && (
          <div
            data-testid="folder-drop-overlay"
            className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-base/80 backdrop-blur-sm pointer-events-none animate-fadeIn motion-reduce:animate-none"
          >
            <div className="flex flex-col items-center gap-3 p-10 bg-surface/95 border-2 border-dashed border-accent rounded-lg shadow-sm">
              <FolderPlus
                size={iconSizes.large}
                aria-hidden="true"
                className="text-accent shrink-0"
              />
              <p className="text-lg font-bold text-text-primary">
                Drop folder here
              </p>
              <p className="text-sm text-text-secondary">
                Release to add as a video source
              </p>
            </div>
          </div>
        )}
      </div>

      {uploadTarget && (
        <UploadDialog
          video={uploadTarget}
          queueStatus={
            queue.find((i) => i.videoPath === uploadTarget.path)?.status
          }
          gameProfiles={gameProfiles}
          onClose={() => setUploadTarget(null)}
          onUploadNow={(opts) => handleUploadNow(uploadTarget, opts)}
          onAddToQueue={(opts) => handleAddToQueueModal(uploadTarget, opts)}
        />
      )}

      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onOpenTagManagement={() => {
          setSettingsOpen(false);
          setTagManagementOpen(true);
        }}
        onOpenDevLogs={() => {
          setSettingsOpen(false);
          setDevLogsOpen(true);
        }}
      />
      <DevLogsPanel open={devLogsOpen} onClose={() => setDevLogsOpen(false)} />
      <FolderSettingsDialog
        folder={settingsFolder || ""}
        open={settingsFolder !== null}
        onClose={() => setSettingsFolder(null)}
        onSaved={() => {
          setSettingsFolder(null);
          handleRescan();
        }}
        onRemoveFolder={handleRemoveFolder}
      />
      {tagManagementOpen && (
        <TagManagementModal onClose={handleCloseTagManagement} />
      )}
      {cleanupModalOpen && (
        <UploadedCleanupModal
          open={cleanupModalOpen}
          uploadedVideos={uploadedVideos}
          onClose={() => setCleanupModalOpen(false)}
          onDeleted={() => {
            setSelectedPaths([]);
            setSelectedIndex(-1);
            handleRescan();
            setCleanupModalOpen(false);
          }}
        />
      )}
    </div>
  );
}
