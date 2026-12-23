import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  YTVideo,
  YTPlaylist,
  VideoGroupYT,
  CARD_DENSITY_CLASSES,
  ChannelGroupMode,
  MatchedExportItem,
} from "../types";
import { useAppStore } from "../store/useAppStore";
import {
  SyncRecentVideos,
  SyncChannelData,
  GetSyncStatus,
  IsYouTubeAuthed,
  GetPlaylistVideos,
  AddVideoToPlaylist,
  PurgePlaylistDuplicates,
  UpdatePlaylistsVisibility,
  GetOrCreatePlaylist,
  UpdateYouTubeVideoMetadata,
  RemoveVideosFromPlaylist,
  GetMatchedExports,
} from "../../wailsjs/go/backend/App";
import { EventsOn, EventsOff } from "../../wailsjs/runtime/runtime";
import { groupByDayYT, groupVideosYT } from "../utils/videoUtils";

import VideoPill from "../components/video/VideoPill";
import PlaylistCard from "../components/youtube/PlaylistCard";
import YouTubeInlinePlayer from "../components/youtube/YouTubeInlinePlayer";
import ErrorBoundary from "../components/ui/ErrorBoundary";
import { useChannelData } from "../hooks/useChannelData";
import ChannelAnalytics from "../components/youtube/ChannelAnalytics";
import AdvancedFilters, {
  ActiveFilterChips,
  useAdvancedFilters,
} from "../components/ui/AdvancedFilters";
import ChannelBulkActionBar from "../components/youtube/ChannelBulkActionBar";
import PlaylistBulkActionBar from "../components/youtube/PlaylistBulkActionBar";
import DuplicateWarningDialog from "../components/ui/DuplicateWarningDialog";
import DeleteVideoModal from "../components/youtube/DeleteVideoModal";
import EditYouTubeVideoModal from "../components/youtube/EditYouTubeVideoModal";
import EditPlaylistModal from "../components/youtube/EditPlaylistModal";
import ChannelBulkEditModal from "../components/youtube/ChannelBulkEditModal";
import ExportSyncModal from "../components/youtube/ExportSyncModal";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  ChevronDown,
  History,
  LayoutGrid,
  List,
  ListVideo,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { PlaylistCatalogPanel } from "../components/youtube/catalog/PlaylistCatalogPanel";
import ChannelGroupHeader from "../components/youtube/ChannelGroupHeader";
import { Tooltip } from "../components/ui/Tooltip";

const STORAGE_CHANNEL_LIST_COLLAPSED_KEY = "channel_player_list_collapsed";

export default function ChannelPage() {
  const { cardDensity } = useAppStore();
  const [isPlayerListCollapsed, setIsPlayerListCollapsed] = useState<boolean>(
    () => localStorage.getItem(STORAGE_CHANNEL_LIST_COLLAPSED_KEY) === "true",
  );

  useEffect(() => {
    localStorage.setItem(
      STORAGE_CHANNEL_LIST_COLLAPSED_KEY,
      String(isPlayerListCollapsed),
    );
  }, [isPlayerListCollapsed]);
  const [activeTab, setActiveTab] = useState<"videos" | "playlists" | "catalog">("videos");
  const [playlistSort, setPlaylistSort] = useState<
    "recent" | "title" | "videos" | "updated"
  >(() => (localStorage.getItem("ch:playlistSort_v2") as any) || "updated");
  const [videoSort, setVideoSort] = useState<
    "recent" | "title" | "views" | "title_date"
  >(() => (localStorage.getItem("ch:videoSort") as any) || "recent");
  const [channelGroupMode, setChannelGroupMode] = useState<ChannelGroupMode>(
    () => (localStorage.getItem("ch:groupMode") as ChannelGroupMode) || "date",
  );
  const [privacyFilter, setPrivacyFilter] = useState<
    "" | "public" | "unlisted" | "private"
  >("");
  const [statusFilter, setStatusFilter] = useState<
    "" | "monetized" | "limited" | "demonetized"
  >("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [selectedPlaylist, setSelectedPlaylist] = useState<YTPlaylist | null>(
    null,
  );
  const [selectedVideo, setSelectedVideo] = useState<YTVideo | null>(null);
  const [selectedVideoIds, setSelectedVideoIds] = useState<Set<string>>(
    new Set(),
  );
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<Set<string>>(
    new Set(),
  );
  const [duplicateWarning, setDuplicateWarning] = useState<{
    isOpen: boolean;
    playlistId: string;
    playlistName: string;
    duplicates: string[];
    targetVideoIds: string[];
  } | null>(null);
  const [deleteTargets, setDeleteTargets] = useState<YTVideo[] | null>(null);
  const [editingVideo, setEditingVideo] = useState<YTVideo | null>(null);
  const [editingPlaylist, setEditingPlaylist] = useState<YTPlaylist | null>(null);
  const [bulkAdding, setBulkAdding] = useState(false);
  const [bulkUpdatingPlaylists, setBulkUpdatingPlaylists] = useState(false);
  const [bulkUpdatingVideos, setBulkUpdatingVideos] = useState(false);
  const [bulkEditModalOpen, setBulkEditModalOpen] = useState(false);
  const [matchedExports, setMatchedExports] = useState<MatchedExportItem[]>([]);
  const [exportSyncModalOpen, setExportSyncModalOpen] = useState(false);
  const [purgingDuplicates, setPurgingDuplicates] = useState(false);
  const lastSelectedId = useRef<string | null>(null);
  const lastSelectedPlaylistId = useRef<string | null>(null);
  const [viewType, setViewType] = useState<"grid" | "player">("grid");
  const [playerNormalizerOpen, setPlayerNormalizerOpen] = useState(false);
  const [playerPlaylistId, setPlayerPlaylistId] = useState<string | undefined>(undefined);
  const [catalogRefreshTrigger, setCatalogRefreshTrigger] = useState(0);
  const prevViewTypeRef = useRef<"grid" | "player">("grid");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [autoplay, setAutoplay] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [activeSyncType, setActiveSyncType] = useState<"light" | "full" | null>(
    null,
  );
  const [syncStatus, setSyncStatus] = useState("");
  const [syncTone, setSyncTone] = useState<"idle" | "syncing" | "success" | "error">("idle");
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [analyticsRefreshKey, setAnalyticsRefreshKey] = useState(0);
  const [showSyncMenu, setShowSyncMenu] = useState(false);
  const syncMenuRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);

  // ── Matched exports refresh ───────────────────────────────────────────────
  const refreshMatchedExports = useCallback(async () => {
    try {
      const items = await GetMatchedExports();
      setMatchedExports(Array.isArray(items) ? items : []);
    } catch {
      // Non-blocking: keep existing state if query fails
    }
  }, []);

  useEffect(() => {
    void refreshMatchedExports();
  }, [refreshMatchedExports]);

  // ── Advanced filters ───────────────────────────────────────────────────────
  const filters = useAdvancedFilters();
  const [analyticsDate, setAnalyticsDate] = useState("");

  const allActiveCount =
    filters.activeCount +
    (analyticsDate ? 1 : 0) +
    (privacyFilter ? 1 : 0) +
    (statusFilter ? 1 : 0);

  const handleClearAllFilters = () => {
    filters.clearAll();
    setAnalyticsDate("");
    setPrivacyFilter("");
    setStatusFilter("");
    setSearchQuery("");
  };

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    localStorage.setItem("ch:playlistSort_v2", playlistSort);
  }, [playlistSort]);
  useEffect(() => {
    localStorage.setItem("ch:videoSort", videoSort);
  }, [videoSort]);
  useEffect(() => {
    localStorage.setItem("ch:groupMode", channelGroupMode);
  }, [channelGroupMode]);

  // Refresh catalog normalizer drafts and clear temporary playlist selection when returning from player
  useEffect(() => {
    const prev = prevViewTypeRef.current;
    prevViewTypeRef.current = viewType;
    if (prev === "player" && viewType === "grid" && activeTab === "catalog") {
      setSelectedPlaylist(null);
      setPlayerNormalizerOpen(false);
      setPlayerPlaylistId(undefined);
      setCatalogRefreshTrigger((count) => count + 1);
    }
  }, [viewType, activeTab]);

  // Reset state when tab changes
  useEffect(() => {
    setSelectedPlaylist(null);
    setSelectedVideo(null);
    setSelectedVideoIds(new Set());
    setSelectedPlaylistIds(new Set());
    lastSelectedId.current = null;
    lastSelectedPlaylistId.current = null;
    setViewType("grid");
    filters.clearAll();
    setAnalyticsDate("");
    setPrivacyFilter("");
    setStatusFilter("");
    setSearchQuery("");
  }, [activeTab]);

  // Reset filters when playlist changes
  useEffect(() => {
    setSelectedVideoIds(new Set());
    setSelectedPlaylistIds(new Set());
    lastSelectedId.current = null;
    lastSelectedPlaylistId.current = null;
    filters.clearAll();
    setAnalyticsDate("");
    setPrivacyFilter("");
    setStatusFilter("");
    setSearchQuery("");
  }, [selectedPlaylist]);

  // ── Escape key: close sync menu, clear selection or search ───────────────────
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showSyncMenu) {
          setShowSyncMenu(false);
        } else if (selectedPlaylistIds.size > 0) {
          setSelectedPlaylistIds(new Set());
          lastSelectedPlaylistId.current = null;
        } else if (selectedVideoIds.size > 0) {
          setSelectedVideoIds(new Set());
          lastSelectedId.current = null;
        } else if (searchQuery) {
          setSearchQuery("");
        }
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [showSyncMenu, selectedPlaylistIds.size, selectedVideoIds.size, searchQuery]);

  const {
    videos,
    playlists,
    playlistVideos,
    filteredVideos,
    loading,
    loadingMore,
    loadMoreRef,
    loadData,
  } = useChannelData({
    activeTab: activeTab === "catalog" ? "playlists" : activeTab,
    videoSort,
    playlistSort,
    debouncedSearch,
    selectedPlaylist,
    dateFilter: analyticsDate,
    dateFrom: analyticsDate ? undefined : filters.dateFrom,
    dateTo: analyticsDate ? undefined : filters.dateTo,
    excludeWords: filters.excludeWords,
  });

  const displayedVideos = useMemo(() => {
    return filteredVideos.filter((v) => {
      if (
        privacyFilter &&
        (v.privacy || "public").toLowerCase() !== privacyFilter.toLowerCase()
      ) {
        return false;
      }
      if (
        statusFilter &&
        (v.monetizationStatus || "monetized").toLowerCase() !==
          statusFilter.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [filteredVideos, privacyFilter, statusFilter]);

  const playlistVideoCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!selectedPlaylist) return counts;
    for (const v of playlistVideos) {
      if (!v.id) continue;
      counts.set(v.id, (counts.get(v.id) || 0) + 1);
    }
    return counts;
  }, [selectedPlaylist, playlistVideos]);

  const duplicateEntriesCount = useMemo(() => {
    let excess = 0;
    for (const count of playlistVideoCounts.values()) {
      if (count > 1) {
        excess += count - 1;
      }
    }
    return excess;
  }, [playlistVideoCounts]);

  // Sync events
  useEffect(() => {
    const unsub1 = EventsOn(
      "youtube:sync-progress",
      (
        data:
          | string
          | {
              count?: number;
              total?: number;
              stage?: string;
              message?: string;
            },
      ) => {
        setIsSyncing(true);
        setSyncTone("syncing");
        if (typeof data === "string") {
          setSyncStatus(data);
        } else if (data && typeof data === "object") {
          if (
            data.stage &&
            data.count !== undefined &&
            data.total !== undefined
          ) {
            setSyncStatus(
              `Syncing: ${data.stage} (${data.count}/${data.total})`,
            );
          } else if (data.stage) {
            setSyncStatus(data.stage);
          } else if (data.message) {
            setSyncStatus(data.message);
          } else {
            setSyncStatus("Syncing...");
          }
        }
      },
    );
    const unsub2 = EventsOn("youtube:sync-done", () => {
      setIsSyncing(false);
      setActiveSyncType(null);
      setSyncTone("success");
      setSyncStatus("Sync complete!");
      setTimeout(() => {
        setSyncStatus("");
        setSyncTone("idle");
      }, 3000);
      loadData(true);
      void refreshMatchedExports();
      setAnalyticsRefreshKey((k) => k + 1);
    });
    const unsub3 = EventsOn("youtube:done", () => {
      setIsSyncing(false);
      setActiveSyncType(null);
      loadData(true);
      void refreshMatchedExports();
      setAnalyticsRefreshKey((k) => k + 1);
    });
    const unsub4 = EventsOn("export-sync:matched", () => {
      void refreshMatchedExports();
    });
    return () => {
      unsub1();
      unsub2();
      unsub3();
      unsub4();
    };
  }, [loadData, refreshMatchedExports]);

  // Auto-sync on first visit
  useEffect(() => {
    const checkAndAutoSync = async () => {
      try {
        const authed = await IsYouTubeAuthed();
        if (!authed) return;
        const status: any = await GetSyncStatus();
        if ((status?.count ?? 0) === 0) {
          setIsSyncing(true);
          setActiveSyncType("full");
          setSyncStatus("First sync — fetching all channel data...");
          await SyncChannelData();
        }
      } catch (e) {
        console.error("Auto-sync check failed:", e);
      } finally {
        setIsSyncing(false);
        setActiveSyncType(null);
      }
    };
    checkAndAutoSync();
  }, []);

  // Close sync dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        syncMenuRef.current &&
        !syncMenuRef.current.contains(e.target as Node)
      )
        setShowSyncMenu(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const runSync = async (
    type: "light" | "full",
    statusLabel: string,
    syncFn: () => Promise<unknown>,
    errorLabel: string,
  ) => {
    if (isSyncing) return;
    setShowSyncMenu(false);
    setIsSyncing(true);
    setActiveSyncType(type);
    setSyncTone("syncing");
    setSyncStatus(statusLabel);
    try {
      await syncFn();
    } catch (e) {
      console.error(errorLabel, e);
      setSyncTone("error");
      setSyncStatus("Sync failed");
      setTimeout(() => {
        setSyncStatus("");
        setSyncTone("idle");
      }, 3000);
    } finally {
      setIsSyncing(false);
      setActiveSyncType(null);
    }
  };

  const handleSyncLight = () =>
    runSync(
      "light",
      "Quick sync — last 20 videos...",
      () => SyncRecentVideos(20),
      "Light sync failed:",
    );

  const handleSyncFull = () =>
    runSync(
      "full",
      "Full sync — fetching entire channel...",
      () => SyncChannelData(),
      "Full sync failed:",
    );

  // Scroll sidebar to selected video
  useEffect(() => {
    if (viewType === "player" && selectedVideo && sidebarRef.current) {
      setTimeout(() => {
        const el = sidebarRef.current?.querySelector('[data-selected="true"]');
        if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 100);
    }
  }, [selectedVideo, viewType]);

  const playerVideos = sidebarSearch
    ? displayedVideos.filter((v) =>
        v.title.toLowerCase().includes(sidebarSearch.toLowerCase()),
      )
    : displayedVideos;

  const handleOpenVideoInPlayerFromCatalog = (
    playlistId: string,
    video: YTVideo,
    _gameTag: string,
  ) => {
    const targetPlaylist: YTPlaylist = playlists.find((p) => p.id === playlistId) ?? {
      id: playlistId,
      title: "",
      description: "",
      thumbnailUrl: "",
      videoCount: 0,
      publishedAt: "",
    };
    setSelectedPlaylist(targetPlaylist);
    setSelectedVideo(video);
    setPlayerNormalizerOpen(true);
    setPlayerPlaylistId(playlistId);
    setViewType("player");
  };

  const handleNext = () => {
    if (!selectedVideo) return;
    const idx = playerVideos.findIndex((v) => v.id === selectedVideo.id);
    if (idx !== -1 && idx < playerVideos.length - 1)
      setSelectedVideo(playerVideos[idx + 1]);
  };

  const handlePrev = () => {
    if (!selectedVideo) return;
    const idx = playerVideos.findIndex((v) => v.id === selectedVideo.id);
    if (idx > 0) setSelectedVideo(playerVideos[idx - 1]);
  };

  const handleVideoClick = (video: YTVideo, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      const next = new Set(selectedVideoIds);
      if (next.has(video.id)) next.delete(video.id);
      else next.add(video.id);
      setSelectedVideoIds(next);
      lastSelectedId.current = video.id;
      return;
    }

    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const anchorId = lastSelectedId.current || displayedVideos[0]?.id;
      const currentIndex = displayedVideos.findIndex((v) => v.id === video.id);
      const lastIndex = displayedVideos.findIndex((v) => v.id === anchorId);

      if (currentIndex !== -1 && lastIndex !== -1) {
        const start = Math.min(currentIndex, lastIndex);
        const end = Math.max(currentIndex, lastIndex);
        const next = new Set(selectedVideoIds);
        for (let i = start; i <= end; i++) {
          next.add(displayedVideos[i].id);
        }
        setSelectedVideoIds(next);
      }
      return;
    }

    // Normal click
    if (selectedVideoIds.size > 0) {
      // If we are in selection mode, a normal click selects/deselects
      e.preventDefault();
      e.stopPropagation();
      const next = new Set(selectedVideoIds);
      if (next.has(video.id)) next.delete(video.id);
      else next.add(video.id);
      setSelectedVideoIds(next);
      lastSelectedId.current = video.id;
      return;
    }

    lastSelectedId.current = video.id;
    setSelectedVideo(video);
    setPlayerNormalizerOpen(false);
    setPlayerPlaylistId(selectedPlaylist?.id);
    setViewType("player");
  };

  const handleSelectToggle = (video: YTVideo) => {
    const next = new Set(selectedVideoIds);
    if (next.has(video.id)) next.delete(video.id);
    else next.add(video.id);
    setSelectedVideoIds(next);
    lastSelectedId.current = video.id;
  };

  const handleToggleCollapseGroup = (dateKey: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [dateKey]: !prev[dateKey],
    }));
  };

  const handleSelectGroup = (videoIds: string[], select: boolean) => {
    setSelectedVideoIds((prev) => {
      const next = new Set(prev);
      if (select) {
        videoIds.forEach((id) => next.add(id));
      } else {
        videoIds.forEach((id) => next.delete(id));
      }
      return next;
    });
  };

  const handleAddToPlaylist = async (playlistId: string) => {
    if (selectedVideoIds.size === 0) return;
    const targetVideoIds = Array.from(selectedVideoIds);
    setBulkAdding(true);
    try {
      const existingVideos = await GetPlaylistVideos(playlistId);
      const existingIds = new Set(existingVideos.map((v) => v.id));
      const duplicates = targetVideoIds.filter((id) => existingIds.has(id));

      if (duplicates.length > 0) {
        const p = playlists.find((p) => p.id === playlistId);
        setDuplicateWarning({
          isOpen: true,
          playlistId,
          playlistName: p?.title || "Unknown Playlist",
          duplicates,
          targetVideoIds,
        });
        setBulkAdding(false);
        return;
      }

      await processAddVideos(playlistId, targetVideoIds, []);
    } catch (e) {
      console.error("Error checking playlist:", e);
      setBulkAdding(false);
    }
  };

  const handleCreateAndAddToPlaylist = async (title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      const privacy = useAppStore.getState().defaultPlaylistPrivacy || "unlisted";
      const newPlaylistId = await GetOrCreatePlaylist(trimmed, "", privacy);
      if (newPlaylistId) {
        await loadData(true);
        await handleAddToPlaylist(newPlaylistId);
      }
    } catch (err) {
      console.error("Failed to create and add to playlist:", err);
    }
  };

  const handleBulkUpdatePrivacy = async (
    privacy: "public" | "unlisted" | "private",
  ) => {
    if (selectedVideoIds.size === 0) return;
    const targetVideos = (selectedPlaylist ? playlistVideos : videos).filter((v) =>
      selectedVideoIds.has(v.id),
    );
    setBulkUpdatingVideos(true);
    try {
      for (const v of targetVideos) {
        await UpdateYouTubeVideoMetadata(v.id, v.title, v.description, privacy);
      }
      await loadData(true);
    } catch (err) {
      console.error("Bulk privacy update failed:", err);
    } finally {
      setBulkUpdatingVideos(false);
    }
  };

  const handleRemoveFromPlaylist = async () => {
    if (!selectedPlaylist || selectedVideoIds.size === 0) return;
    const count = selectedVideoIds.size;
    const confirmed = window.confirm(
      `Remove ${count} video${count === 1 ? "" : "s"} from playlist "${selectedPlaylist.title}"?\n\nThe videos will remain on your YouTube channel.`,
    );
    if (!confirmed) return;

    setBulkUpdatingVideos(true);
    try {
      const targetIds = Array.from(selectedVideoIds);
      await RemoveVideosFromPlaylist(selectedPlaylist.id, targetIds);
      setSelectedVideoIds(new Set());
      lastSelectedId.current = null;
      await loadData(true);
    } catch (err) {
      console.error("Failed to remove videos from playlist:", err);
    } finally {
      setBulkUpdatingVideos(false);
    }
  };

  const handleTriggerBulkDelete = () => {
    if (selectedVideoIds.size === 0) return;
    const targets = (selectedPlaylist ? playlistVideos : videos).filter((v) =>
      selectedVideoIds.has(v.id),
    );
    if (targets.length > 0) {
      setDeleteTargets(targets);
    }
  };

  const handleDeletedVideos = (deletedIds: string[]) => {
    const deletedSet = new Set(deletedIds);
    // Clear deleted items from selection
    setSelectedVideoIds((prev) => {
      const next = new Set(prev);
      deletedIds.forEach((id) => next.delete(id));
      return next;
    });

    // If currently viewing a deleted video in player, advance or close
    if (selectedVideo && deletedSet.has(selectedVideo.id)) {
      const remaining = playerVideos.filter((v) => !deletedSet.has(v.id));
      if (remaining.length > 0) {
        const currentIndex = playerVideos.findIndex(
          (v) => v.id === selectedVideo.id,
        );
        const nextVideo =
          remaining[Math.min(currentIndex, remaining.length - 1)];
        setSelectedVideo(nextVideo);
      } else {
        setSelectedVideo(null);
        setViewType("grid");
      }
    }

    loadData(true);
  };

  const processAddVideos = async (
    playlistId: string,
    allTargets: string[],
    skipDuplicates: string[],
  ) => {
    const toAdd = allTargets.filter((id) => !skipDuplicates.includes(id));
    if (toAdd.length === 0) {
      // Nothing to add
      setSelectedVideoIds(new Set());
      setDuplicateWarning(null);
      setBulkAdding(false);
      return;
    }

    setBulkAdding(true);
    setSyncStatus(`Adding ${toAdd.length} video(s) to playlist...`);
    try {
      for (const id of toAdd) {
        await AddVideoToPlaylist(playlistId, id);
      }
      setSyncStatus("Added successfully!");
      setSelectedVideoIds(new Set());
      setDuplicateWarning(null);
      setTimeout(() => setSyncStatus(""), 3000);
      loadData(true);
    } catch (e) {
      console.error("Failed to add videos to playlist", e);
      setSyncStatus("Failed to add videos.");
      setTimeout(() => setSyncStatus(""), 3000);
    } finally {
      setBulkAdding(false);
    }
  };

  const handlePurgeDuplicates = async () => {
    if (!selectedPlaylist || purgingDuplicates) return;
    setPurgingDuplicates(true);
    setSyncStatus("Scanning for duplicates...");
    try {
      const removed = await PurgePlaylistDuplicates(selectedPlaylist.id);
      if (removed === 0) {
        setSyncStatus("No duplicates found ✓");
      } else {
        setSyncStatus(
          `Removed ${removed} duplicate${removed !== 1 ? "s" : ""} ✓`,
        );
        loadData(true);
      }
      setTimeout(() => setSyncStatus(""), 4000);
    } catch (e: any) {
      setSyncStatus("Failed to purge duplicates");
      setTimeout(() => setSyncStatus(""), 4000);
    } finally {
      setPurgingDuplicates(false);
    }
  };

  const handlePlaylistClick = (playlist: YTPlaylist, e: React.MouseEvent) => {
    const visiblePlaylists = playlists.filter((p) =>
      p.title.toLowerCase().includes(searchQuery.toLowerCase()),
    );

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      const next = new Set(selectedPlaylistIds);
      if (next.has(playlist.id)) next.delete(playlist.id);
      else next.add(playlist.id);
      setSelectedPlaylistIds(next);
      lastSelectedPlaylistId.current = playlist.id;
      return;
    }

    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const anchorId =
        lastSelectedPlaylistId.current || visiblePlaylists[0]?.id;
      const currentIndex = visiblePlaylists.findIndex(
        (p) => p.id === playlist.id,
      );
      const lastIndex = visiblePlaylists.findIndex((p) => p.id === anchorId);

      if (currentIndex !== -1 && lastIndex !== -1) {
        const start = Math.min(currentIndex, lastIndex);
        const end = Math.max(currentIndex, lastIndex);
        const next = new Set(selectedPlaylistIds);
        for (let i = start; i <= end; i++) {
          next.add(visiblePlaylists[i].id);
        }
        setSelectedPlaylistIds(next);
      }
      return;
    }

    // If already in multi-selection mode, normal click toggles selection
    if (selectedPlaylistIds.size > 0) {
      e.preventDefault();
      e.stopPropagation();
      const next = new Set(selectedPlaylistIds);
      if (next.has(playlist.id)) next.delete(playlist.id);
      else next.add(playlist.id);
      setSelectedPlaylistIds(next);
      lastSelectedPlaylistId.current = playlist.id;
      return;
    }

    // Normal click opens the playlist
    lastSelectedPlaylistId.current = playlist.id;
    setSelectedPlaylist(playlist);
    setTimeout(() => loadData(true), 50);
  };

  const handlePlaylistSelectToggle = (playlist: YTPlaylist) => {
    const next = new Set(selectedPlaylistIds);
    if (next.has(playlist.id)) next.delete(playlist.id);
    else next.add(playlist.id);
    setSelectedPlaylistIds(next);
    lastSelectedPlaylistId.current = playlist.id;
  };

  const handleUpdatePlaylistsVisibility = async (
    privacy: "public" | "unlisted" | "private",
  ) => {
    if (selectedPlaylistIds.size === 0) return;
    const targetIds = Array.from(selectedPlaylistIds);
    setBulkUpdatingPlaylists(true);
    const privacyLabel = privacy.charAt(0).toUpperCase() + privacy.slice(1);
    setSyncStatus(
      `Updating ${targetIds.length} playlist${targetIds.length !== 1 ? "s" : ""} to ${privacyLabel}...`,
    );

    try {
      await UpdatePlaylistsVisibility(targetIds, privacy);
      setSyncStatus(
        `Updated ${targetIds.length} playlist${targetIds.length !== 1 ? "s" : ""} to ${privacyLabel} ✓`,
      );
      setSelectedPlaylistIds(new Set());
      lastSelectedPlaylistId.current = null;
      setTimeout(() => setSyncStatus(""), 4000);
      loadData(true);
    } catch (err: unknown) {
      console.error("Failed to update playlist visibility:", err);
      setSyncStatus("Failed to update visibility");
      setTimeout(() => setSyncStatus(""), 4000);
    } finally {
      setBulkUpdatingPlaylists(false);
    }
  };

  const ytGroups = useMemo(() => {
    if (activeTab !== "videos" && !selectedPlaylist) return [];
    return groupVideosYT(displayedVideos, channelGroupMode, videoSort);
  }, [
    activeTab,
    selectedPlaylist,
    displayedVideos,
    channelGroupMode,
    videoSort,
  ]);

  const filteredPlaylists = useMemo(
    () =>
      playlists.filter((p) =>
        p.title.toLowerCase().includes(searchQuery.toLowerCase()),
      ),
    [playlists, searchQuery],
  );

  const hasActiveFilter = allActiveCount > 0 || searchQuery.trim().length > 0;
  const hasVideoSourceContent = selectedPlaylist
    ? playlistVideos.length > 0
    : videos.length > 0;
  const gridDensityClass = `grid min-w-0 ${CARD_DENSITY_CLASSES[cardDensity] ?? CARD_DENSITY_CLASSES.default}`;
  const hasActiveSelection =
    selectedVideoIds.size > 0 || selectedPlaylistIds.size > 0;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-base">
      {/* ── Sticky sub-header ─────────────────────────────────────────────────── */}
      <div className="flex flex-col border-b border-border-subtle bg-surface/50 backdrop-blur-md sticky top-0 z-20 shrink-0">
        <div className="desktop-frame flex items-center gap-x-3 gap-y-2 min-h-14 py-2 shrink-0 flex-wrap">
          {/* Breadcrumb / title */}
          {selectedPlaylist ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <Tooltip label="Back to playlists">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlaylist(null);
                    setViewType("grid");
                  }}
                  aria-label="Back to playlists"
                  className="btn btn-sm btn-ghost w-7 px-0 rounded-full text-accent border-accent/30 bg-accent/10 hover:enabled:bg-accent/20"
                >
                  <ArrowLeft size={16} aria-hidden="true" />
                </button>
              </Tooltip>
              <button
                type="button"
                onClick={() => setViewType("grid")}
                className="flex flex-col text-left cursor-pointer group min-w-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="text-xs font-medium text-accent leading-none mb-0.5 group-hover:text-accent-hover transition-colors duration-150 motion-reduce:transition-none">
                  Playlist
                </span>
                <h1 className="text-sm font-semibold text-text-primary leading-tight truncate max-w-[260px] group-hover:text-accent transition-colors duration-150 motion-reduce:transition-none">
                  {selectedPlaylist.title}
                </h1>
              </button>

              <Tooltip label="Edit playlist">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost w-7 px-0"
                  onClick={() => setEditingPlaylist(selectedPlaylist)}
                  aria-label="Edit playlist"
                >
                  <Pencil size={14} aria-hidden="true" />
                </button>
              </Tooltip>

              {/* Duplicate warning banner */}
              {duplicateEntriesCount > 0 && (
                <div className="flex items-center gap-1.5 h-7 px-2.5 rounded-[6px] bg-warning/15 border border-warning/30 text-warning text-xs font-medium shrink-0">
                  <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />
                  <span className="tabular-nums">
                    {duplicateEntriesCount} duplicate video
                    {duplicateEntriesCount !== 1 ? "s" : ""} detected
                  </span>
                </div>
              )}

              {/* Purge duplicates button */}
              <Tooltip label="Remove duplicate videos from this playlist on YouTube">
                <button
                  type="button"
                  onClick={handlePurgeDuplicates}
                  disabled={purgingDuplicates}
                  className={`btn btn-sm shrink-0 ${
                    purgingDuplicates
                      ? "bg-accent/15 border-accent/40 text-accent cursor-wait"
                      : duplicateEntriesCount > 0
                        ? "bg-warning/15 border-warning/40 text-warning hover:enabled:bg-warning/25"
                        : "btn-secondary"
                  }`}
                >
                  {purgingDuplicates ? (
                    <>
                      <RefreshCw
                        size={14}
                        aria-hidden="true"
                        className="animate-spin motion-reduce:animate-none shrink-0"
                      />
                      <span>Purging...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 size={14} aria-hidden="true" className="shrink-0" />
                      <span className="tabular-nums">
                        Purge Duplicates{" "}
                        {duplicateEntriesCount > 0
                          ? `(${duplicateEntriesCount})`
                          : ""}
                      </span>
                    </>
                  )}
                </button>
              </Tooltip>
            </div>
          ) : viewType === "player" ? (
            <button
              type="button"
              className="flex items-center gap-2 shrink-0 cursor-pointer group rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setViewType("grid")}
              aria-label="Back to channel grid"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="text-accent shrink-0"
                aria-hidden="true"
              >
                <path d="M21.58 7.19c-.23-.86-.91-1.54-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42c-.86.23-1.54.91-1.77 1.77C2 8.75 2 12 2 12s0 3.25.42 4.81c.23.86.91 1.54 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42c.86-.23 1.54-.91 1.77-1.77C22 15.25 22 12 22 12s0-3.25-.42-4.81zM10 15V9l5.2 3-5.2 3z" />
              </svg>
              <h1 className="text-sm font-semibold text-text-primary group-hover:text-accent transition-colors duration-150 motion-reduce:transition-none">
                Channel
              </h1>
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="text-accent shrink-0"
                aria-hidden="true"
              >
                <path d="M21.58 7.19c-.23-.86-.91-1.54-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42c-.86.23-1.54.91-1.77 1.77C2 8.75 2 12 2 12s0 3.25.42 4.81c.23.86.91 1.54 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42c.86-.23 1.54-.91 1.77-1.77C22 15.25 22 12 22 12s0-3.25-.42-4.81zM10 15V9l5.2 3-5.2 3z" />
              </svg>
              <h1 className="text-sm font-semibold text-text-primary">
                Channel
              </h1>
            </div>
          )}

          {/* Tab switcher */}
          {!selectedPlaylist && (
            <div
              role="group"
              aria-label="Channel views"
              className="flex items-center h-7 bg-elevated border border-border-subtle rounded-[6px] p-0.5 gap-0.5 shrink-0"
            >
              {(["videos", "playlists", "catalog"] as const).map((tab) => {
                const isSelected = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setActiveTab(tab);
                      setSelectedPlaylist(null);
                      setSelectedVideo(null);
                      setViewType("grid");
                    }}
                    className={`px-2.5 h-full rounded-[4px] text-xs font-medium border transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isSelected
                        ? "bg-accent/15 text-accent border-accent/40"
                        : "bg-transparent border-transparent text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    {tab.charAt(0).toUpperCase() + tab.slice(1)}
                  </button>
                );
              })}
            </div>
          )}

          {/* Search & Filters (hidden in catalog mode which has its own playlist sidebar) */}
          {activeTab !== "catalog" && (
            <>
              {/* Search */}
              <div className="relative group flex-1 min-w-[160px] max-w-[300px]">
                <Search
                  size={14}
                  aria-hidden="true"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted group-focus-within:text-accent transition-colors duration-150 motion-reduce:transition-none pointer-events-none"
                />
                <input
                  type="text"
                  aria-label={`Search ${selectedPlaylist ? "in playlist" : activeTab}`}
                  placeholder={`Search ${selectedPlaylist ? "in playlist" : activeTab}…`}
                  className="control-sm w-full pl-8 pr-8"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <Tooltip label="Clear search">
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-1 top-1/2 -translate-y-1/2 p-1 rounded-sm text-text-muted hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </Tooltip>
                )}
              </div>

              {/* ── Advanced Filters component ── */}
              <AdvancedFilters
                value={filters.value}
                onChange={filters.onChange}
                analyticsDate={analyticsDate}
                onClearAnalyticsDate={() => setAnalyticsDate("")}
                align="right"
              />

              {/* Active chips (shown when panel is closed) */}
              <ActiveFilterChips
                value={filters.value}
                analyticsDate={analyticsDate}
                onClearDateRange={() =>
                  filters.onChange({ ...filters.value, dateFrom: "", dateTo: "" })
                }
                onClearAnalyticsDate={() => setAnalyticsDate("")}
                onClearExcludeWords={() =>
                  filters.onChange({ ...filters.value, excludeWords: [] })
                }
              />
            </>
          )}

          {/* Right controls */}
          <div className="flex items-center gap-2 ml-auto shrink-0 flex-wrap min-w-0 max-w-full">
            {activeTab !== "catalog" && (
              <>
                {/* Analytics toggle */}
                <Tooltip
                  label={
                    showAnalytics ? "Hide analytics" : "Show channel analytics"
                  }
                >
                  <button
                    type="button"
                    aria-pressed={showAnalytics}
                    onClick={() => setShowAnalytics((v) => !v)}
                    className={`btn btn-sm ${
                      showAnalytics
                        ? "bg-accent/15 border-accent/40 text-accent hover:enabled:bg-accent/20 aria-pressed:bg-accent/15 aria-pressed:border-accent/40"
                        : "btn-secondary"
                    }`}
                  >
                    <BarChart3 size={14} aria-hidden="true" className="shrink-0" />
                    <span>Analytics</span>
                  </button>
                </Tooltip>

                <div className="w-px h-4 bg-border-subtle hidden sm:block" />

                {/* Grid / List toggle */}
                <div
                  role="group"
                  aria-label="View mode"
                  className="flex items-center h-7 bg-elevated border border-border-subtle rounded-[6px] p-0.5 gap-0.5"
                >
                  <Tooltip label="Grid view">
                    <button
                      type="button"
                      aria-label="Grid view"
                      aria-pressed={viewMode === "grid"}
                      onClick={() => setViewMode("grid")}
                      className={`h-full px-1.5 rounded-[4px] border flex items-center justify-center transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        viewMode === "grid"
                          ? "bg-accent/15 text-accent border-accent/40"
                          : "bg-transparent border-transparent text-text-muted hover:text-text-primary"
                      }`}
                    >
                      <LayoutGrid size={14} aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip label="List view">
                    <button
                      type="button"
                      aria-label="List view"
                      aria-pressed={viewMode === "list"}
                      onClick={() => setViewMode("list")}
                      className={`h-full px-1.5 rounded-[4px] border flex items-center justify-center transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        viewMode === "list"
                          ? "bg-accent/15 text-accent border-accent/40"
                          : "bg-transparent border-transparent text-text-muted hover:text-text-primary"
                      }`}
                    >
                      <List size={14} aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>

                <div className="w-px h-4 bg-border-subtle hidden sm:block" />

                {/* Privacy, Status, and Group filters */}
                {(activeTab === "videos" || selectedPlaylist !== null) && (
                  <>
                    <select
                      aria-label="Filter by privacy"
                      className="control-sm cursor-pointer"
                      value={privacyFilter}
                      onChange={(e) =>
                        setPrivacyFilter(
                          e.target.value as
                            | ""
                            | "public"
                            | "unlisted"
                            | "private",
                        )
                      }
                    >
                      <option value="">All Privacy</option>
                      <option value="public">Public</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="private">Private</option>
                    </select>

                    <select
                      aria-label="Filter by status"
                      className="control-sm cursor-pointer"
                      value={statusFilter}
                      onChange={(e) =>
                        setStatusFilter(
                          e.target.value as
                            | ""
                            | "monetized"
                            | "limited"
                            | "demonetized",
                        )
                      }
                    >
                      <option value="">All Status</option>
                      <option value="monetized">Monetized</option>
                      <option value="limited">Limited</option>
                      <option value="demonetized">Demonetized</option>
                    </select>

                    <select
                      aria-label="Group videos by"
                      className="control-sm cursor-pointer"
                      value={channelGroupMode}
                      onChange={(e) =>
                        setChannelGroupMode(e.target.value as ChannelGroupMode)
                      }
                    >
                      <option value="date">Group: Date</option>
                      <option value="playlist">Group: Playlist</option>
                      <option value="game">Group: Game</option>
                      <option value="privacy">Group: Privacy</option>
                      <option value="status">Group: Status</option>
                      <option value="none">Group: None</option>
                    </select>

                    <div className="w-px h-4 bg-border-subtle hidden sm:block" />
                  </>
                )}

                {/* Sort */}
                <select
                  aria-label="Sort items"
                  className="control-sm cursor-pointer"
                  value={
                    activeTab === "videos" || selectedPlaylist
                      ? videoSort
                      : playlistSort
                  }
                  onChange={(e) => {
                    if (activeTab === "videos" || selectedPlaylist) {
                      setVideoSort(e.target.value as typeof videoSort);
                    } else {
                      setPlaylistSort(e.target.value as typeof playlistSort);
                    }
                  }}
                >
                  {activeTab === "videos" || selectedPlaylist ? (
                    <>
                      <option value="recent">Most recent</option>
                      <option value="title_date">Date in title</option>
                      <option value="views">Most viewed</option>
                      <option value="title">A-Z title</option>
                    </>
                  ) : (
                    <>
                      <option value="recent">Recently created</option>
                      <option value="updated">Recently updated</option>
                      <option value="title">A-Z title</option>
                      <option value="videos">Most videos</option>
                    </>
                  )}
                </select>

                <div className="w-px h-4 bg-border-subtle hidden sm:block" />

                {/* Autoplay toggle */}
                <div className="flex items-center gap-2 h-7 px-2.5 bg-elevated border border-border-subtle rounded-[6px]">
                  <span className="text-xs font-medium text-text-secondary">
                    Autoplay
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoplay}
                    aria-label="Toggle autoplay"
                    onClick={() => setAutoplay(!autoplay)}
                    className={`w-7 h-4 rounded-full border transition-[background-color,border-color] duration-150 motion-reduce:transition-none relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                      autoplay
                        ? "bg-accent border-accent"
                        : "bg-surface border-border-subtle"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`block absolute top-[2px] w-2.5 h-2.5 rounded-full transition-all duration-150 motion-reduce:transition-none ${
                        autoplay
                          ? "right-[2px] bg-accent-foreground"
                          : "left-[2px] bg-text-muted"
                      }`}
                    />
                  </button>
                </div>

                <div className="w-px h-4 bg-border-subtle hidden sm:block" />
              </>
            )}

            {/* Sync */}
            <div className="flex items-center gap-2 shrink-0">
              {syncStatus && (
                <span
                  role={syncTone === "error" ? "alert" : "status"}
                  aria-live="polite"
                  className={`text-xs font-medium tabular-nums max-w-[200px] truncate ${
                    syncTone === "syncing"
                      ? "text-accent"
                      : syncTone === "error"
                        ? "text-destructive"
                        : "text-success"
                  }`}
                >
                  {syncStatus}
                </span>
              )}
              <div ref={syncMenuRef} className="relative flex items-center">
                <Tooltip
                  label={
                    isSyncing
                      ? activeSyncType === "full"
                        ? "Full sync in progress..."
                        : "Light sync in progress..."
                      : "Light sync - fetch recent 20 videos"
                  }
                >
                  <button
                    type="button"
                    onClick={handleSyncLight}
                    disabled={loading || isSyncing}
                    className={`btn btn-sm rounded-r-none border-r-0 ${
                      isSyncing
                        ? "bg-accent/15 border-accent/40 text-accent"
                        : "btn-secondary"
                    }`}
                  >
                    <RefreshCw
                      size={14}
                      aria-hidden="true"
                      className={
                        isSyncing
                          ? "animate-spin motion-reduce:animate-none"
                          : undefined
                      }
                    />
                    <span>
                      {isSyncing && activeSyncType === "full" ? "Full" : "Light"}
                    </span>
                  </button>
                </Tooltip>
                <Tooltip label="More sync options">
                  <button
                    type="button"
                    onClick={() => setShowSyncMenu((v) => !v)}
                    disabled={loading || isSyncing}
                    aria-label="More sync options"
                    aria-haspopup="menu"
                    aria-expanded={showSyncMenu}
                    className={`btn btn-sm rounded-l-none px-1.5 ${
                      isSyncing
                        ? "bg-accent/15 border-accent/40 text-accent"
                        : "btn-secondary"
                    }`}
                  >
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                </Tooltip>
                {showSyncMenu && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full mt-1.5 z-50 min-w-[210px] bg-surface border border-border-subtle rounded-lg shadow-sm overflow-hidden"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleSyncLight}
                      className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-elevated transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:bg-elevated focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <div className="w-7 h-7 rounded-[6px] bg-accent/15 text-accent flex items-center justify-center shrink-0">
                        <RefreshCw size={16} aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-text-primary leading-tight">
                          Light Sync
                        </p>
                        <p className="text-xs text-text-muted leading-tight mt-0.5">
                          Fetch last 20 videos only
                        </p>
                      </div>
                    </button>
                    <div className="h-px bg-border-subtle" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleSyncFull}
                      className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-elevated transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:bg-elevated focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <div className="w-7 h-7 rounded-[6px] bg-info/15 text-info flex items-center justify-center shrink-0">
                        <History size={16} aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-text-primary leading-tight">
                          Full Sync
                        </p>
                        <p className="text-xs text-text-muted leading-tight mt-0.5">
                          Fetch entire channel history
                        </p>
                      </div>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Matched exports review banner ────────────────────────────────────────── */}
      {matchedExports.length > 0 && (
        <div className="border-b border-border-subtle bg-accent/10 shrink-0">
          <div className="desktop-frame py-2.5 flex items-center justify-between gap-3 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-accent shrink-0"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <p className="text-xs font-medium text-text-primary truncate">
              <span className="tabular-nums font-semibold">
                {matchedExports.length}
              </span>{" "}
              uploaded {matchedExports.length === 1 ? "clip" : "clips"} matched
              from your exports — ready to rename &amp; apply metadata
            </p>
          </div>
          <button
            type="button"
            onClick={() => setExportSyncModalOpen(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent text-white hover:bg-accent/90 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Review &amp; Apply
          </button>
          </div>
        </div>
      )}

      {/* ── Analytics panel ─────────────────────────────────────────────────────── */}
      {showAnalytics && (
        <div
          data-testid="channel-analytics-panel"
          className="border-b border-border-subtle bg-base overflow-y-auto overflow-x-hidden max-h-[clamp(240px,44vh,640px)] custom-scrollbar shrink-0 animate-slideDown"
        >
          <div className="desktop-frame">
            <ErrorBoundary area="Channel Analytics">
              <ChannelAnalytics
                refreshKey={analyticsRefreshKey}
                excludeWords={filters.excludeWords}
                onDateFilter={(date) => {
                  setAnalyticsDate(date);
                  filters.onChange({
                    dateFrom: "",
                    dateTo: "",
                    excludeWords: filters.excludeWords,
                  });
                  setSearchQuery("");
                }}
              />
            </ErrorBoundary>
          </div>
        </div>
      )}

      {/* ── Content area ────────────────────────────────────────────────────────── */}
      {viewType === "player" && selectedVideo ? (
        <div className="flex-1 flex overflow-hidden min-w-0">
          <aside
            aria-label="Video list"
            className={`${
              isPlayerListCollapsed
                ? "w-12 items-center py-3"
                : "w-[clamp(240px,20%,360px)]"
            } flex flex-col border-r border-border-subtle bg-surface shrink-0 min-w-0 overflow-hidden z-10 transition-[width] duration-200 motion-reduce:transition-none`}
          >
            {isPlayerListCollapsed ? (
              <div className="flex flex-col items-center gap-2">
                <Tooltip label="Back to Grid">
                  <button
                    type="button"
                    onClick={() => setViewType("grid")}
                    className="btn btn-sm btn-ghost w-8 h-8 px-0"
                    aria-label="Back to Grid"
                  >
                    <ArrowLeft size={16} aria-hidden="true" />
                  </button>
                </Tooltip>
                <Tooltip label="Expand video list">
                  <button
                    type="button"
                    onClick={() => setIsPlayerListCollapsed(false)}
                    className="btn btn-sm btn-ghost w-8 h-8 px-0"
                    aria-label="Expand video list"
                  >
                    <PanelLeftOpen size={16} aria-hidden="true" />
                  </button>
                </Tooltip>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewType("grid")}
                    className="btn btn-sm btn-ghost"
                    aria-label="Back to Grid"
                  >
                    <ArrowLeft size={14} aria-hidden="true" />
                    <span>Back to Grid</span>
                  </button>
                  <Tooltip label="Collapse video list">
                    <button
                      type="button"
                      onClick={() => setIsPlayerListCollapsed(true)}
                      className="btn btn-sm btn-ghost w-7 px-0"
                      aria-label="Collapse video list"
                    >
                      <PanelLeftClose size={16} aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
                <div className="px-2 pt-2 pb-1 shrink-0">
                  <div className="relative group">
                    <Search
                      size={14}
                      aria-hidden="true"
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted group-focus-within:text-accent transition-colors duration-150 motion-reduce:transition-none pointer-events-none"
                    />
                    <input
                      type="text"
                      aria-label="Search videos"
                      placeholder="Search videos…"
                      className="control-sm w-full pl-8 pr-8"
                      value={sidebarSearch}
                      onChange={(e) => setSidebarSearch(e.target.value)}
                    />
                    {sidebarSearch && (
                      <Tooltip label="Clear search">
                        <button
                          type="button"
                          aria-label="Clear search"
                          onClick={() => setSidebarSearch("")}
                          className="absolute right-1 top-1/2 -translate-y-1/2 p-1 rounded-sm text-text-muted hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </div>
                <div
                  ref={sidebarRef}
                  className="flex-1 overflow-y-auto overflow-x-hidden p-2 flex flex-col gap-2 custom-scrollbar"
                >
                  {loading ? (
                    <div className="flex items-center justify-center py-8">
                      <div className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin motion-reduce:animate-none" />
                    </div>
                  ) : playerVideos.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center px-3">
                      <Search
                        size={20}
                        aria-hidden="true"
                        className="mb-2 text-text-muted opacity-60"
                      />
                      <p className="text-xs font-medium text-text-secondary">
                        No videos match
                      </p>
                      {sidebarSearch && (
                        <button
                          type="button"
                          onClick={() => setSidebarSearch("")}
                          className="btn btn-sm btn-secondary mt-3"
                        >
                          Clear search
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      {playerVideos.map((v, idx) => (
                        <div
                          key={`${v.id}-${idx}`}
                          data-selected={selectedVideo?.id === v.id}
                        >
                          <VideoPill
                            video={v}
                            selected={selectedVideo?.id === v.id}
                            onUpdate={() => loadData(true)}
                            viewMode="list"
                            compact={true}
                            onClick={() => setSelectedVideo(v)}
                            duplicateCount={
                              selectedPlaylist
                                ? playlistVideoCounts.get(v.id)
                                : undefined
                            }
                            onDelete={() => setDeleteTargets([v])}
                            onEdit={() => setEditingVideo(v)}
                          />
                        </div>
                      ))}
                      <div
                        ref={loadMoreRef}
                        className="h-8 flex items-center justify-center shrink-0"
                      >
                        {loadingMore && (
                          <div className="w-4 h-4 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                        )}
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </aside>
          <main className="flex-1 flex flex-col bg-base overflow-hidden relative min-w-0">
            <ErrorBoundary area="YouTube Player">
              <YouTubeInlinePlayer
                video={selectedVideo}
                onUpdate={() => loadData(true)}
                onNext={handleNext}
                onPrev={handlePrev}
                onRequestDelete={(v) => setDeleteTargets([v])}
                initialNormalizerOpen={playerNormalizerOpen}
                playlistId={playerPlaylistId ?? selectedPlaylist?.id}
                onEnded={() => {
                  if (autoplay) handleNext();
                }}
              />
            </ErrorBoundary>
          </main>
        </div>
      ) : null}
      {activeTab === "catalog" && (
        <div
          className={
            viewType === "player" && selectedVideo
              ? "hidden"
              : "flex-1 flex overflow-hidden"
          }
        >
          <PlaylistCatalogPanel
            onOpenVideoInPlayer={handleOpenVideoInPlayerFromCatalog}
            refreshTrigger={catalogRefreshTrigger}
          />
        </div>
      )}
      {!(viewType === "player" && selectedVideo) && activeTab !== "catalog" && (
        <div
          data-results-pane="channel"
          className="relative flex-1 flex flex-col overflow-hidden min-w-0"
        >
        <div
          style={{ scrollbarGutter: "stable" }}
          className={`desktop-frame flex-1 overflow-y-auto overflow-x-hidden pt-5 custom-scrollbar ${
            hasActiveSelection ? "pb-24" : "pb-10"
          }`}
        >
          {loading ? (
            <div className="flex items-center justify-center h-full">
              <div className="w-8 h-8 border-4 border-accent border-t-transparent rounded-full animate-spin" />
            </div>
          ) : selectedPlaylist || activeTab === "videos" ? (
            displayedVideos.length === 0 ? (
              !hasVideoSourceContent && !hasActiveFilter ? (
                <div className="flex flex-col items-center justify-center text-center mt-20 px-4">
                  <div className="w-12 h-12 rounded-lg bg-elevated border border-border-subtle flex items-center justify-center mb-4 text-text-muted">
                    <ListVideo size={24} aria-hidden="true" />
                  </div>
                  <h2 className="text-sm font-semibold text-text-primary">
                    {selectedPlaylist
                      ? "This playlist has no synced videos yet"
                      : "No videos synced yet"}
                  </h2>
                  <p className="text-xs text-text-secondary mt-1 max-w-sm">
                    {selectedPlaylist
                      ? "Return to playlists or run a sync to refresh your channel data."
                      : "Sync your YouTube channel to load videos here."}
                  </p>
                  <div className="flex items-center gap-2 mt-4 flex-wrap justify-center">
                    {selectedPlaylist ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPlaylist(null);
                          setViewType("grid");
                        }}
                        className="btn btn-sm btn-secondary"
                      >
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to playlists
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleSyncLight}
                          disabled={loading || isSyncing}
                          className="btn btn-sm btn-primary"
                        >
                          <RefreshCw
                            size={14}
                            aria-hidden="true"
                            className={
                              isSyncing
                                ? "animate-spin motion-reduce:animate-none"
                                : undefined
                            }
                          />
                          Light sync
                        </button>
                        <button
                          type="button"
                          onClick={handleSyncFull}
                          disabled={loading || isSyncing}
                          className="btn btn-sm btn-secondary"
                        >
                          <History size={14} aria-hidden="true" />
                          Full sync
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center mt-20 px-4">
                  <div className="w-12 h-12 rounded-lg bg-elevated border border-border-subtle flex items-center justify-center mb-4 text-text-muted">
                    <Search size={24} aria-hidden="true" />
                  </div>
                  <h2 className="text-sm font-semibold text-text-primary">
                    {selectedPlaylist
                      ? "No videos match your search."
                      : "No videos match your filter."}
                  </h2>
                  <p className="text-xs text-text-secondary mt-1 max-w-sm">
                    Try adjusting your search query or clearing active filters.
                  </p>
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={handleClearAllFilters}
                      className="btn btn-sm btn-secondary mt-4"
                    >
                      Clear all filters
                    </button>
                  )}
                </div>
              )
            ) : (
              <div className="flex flex-col">
                {viewMode === "grid" && ytGroups.length > 0 ? (
                  ytGroups.map((group) => {
                    const groupVideoIds = group.videos.map((v) => v.id);
                    const selectedCount = group.videos.reduce(
                      (count, v) =>
                        selectedVideoIds.has(v.id) ? count + 1 : count,
                      0,
                    );
                    const allSelected =
                      group.videos.length > 0 &&
                      selectedCount === group.videos.length;
                    const partiallySelected =
                      selectedCount > 0 &&
                      selectedCount < group.videos.length;
                    const collapsed = Boolean(collapsedGroups[group.dateKey]);

                    return (
                      <section key={group.dateKey} className="mb-8 last:mb-0">
                        <ChannelGroupHeader
                          group={group}
                          allSelected={allSelected}
                          partiallySelected={partiallySelected}
                          collapsed={collapsed}
                          onToggleSelectGroup={() =>
                            handleSelectGroup(groupVideoIds, !allSelected)
                          }
                          onToggleCollapse={() =>
                            handleToggleCollapseGroup(group.dateKey)
                          }
                        />
                        {!collapsed && (
                          <div className={gridDensityClass}>
                            {group.videos.map((v, idx) => (
                              <div
                                key={`${v.id}-${idx}`}
                                className="min-w-0"
                                onClick={(e) => handleVideoClick(v, e)}
                              >
                                <VideoPill
                                  video={v}
                                  multiSelected={selectedVideoIds.has(v.id)}
                                  onUpdate={() => loadData(true)}
                                  viewMode={viewMode}
                                  onSelectToggle={() => handleSelectToggle(v)}
                                  duplicateCount={
                                    selectedPlaylist
                                      ? playlistVideoCounts.get(v.id)
                                      : undefined
                                  }
                                  onDelete={() => setDeleteTargets([v])}
                                  onEdit={() => setEditingVideo(v)}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </section>
                    );
                  })
                ) : (
                  <div
                    className={
                      viewMode === "grid"
                        ? gridDensityClass
                        : "flex flex-col gap-2 min-w-0"
                    }
                  >
                    {displayedVideos.map((v, idx) => (
                      <div
                        key={`${v.id}-${idx}`}
                        className="min-w-0"
                        onClick={(e) => handleVideoClick(v, e)}
                      >
                        <VideoPill
                          video={v}
                          multiSelected={selectedVideoIds.has(v.id)}
                          onUpdate={() => loadData(true)}
                          viewMode={viewMode}
                          onSelectToggle={() => handleSelectToggle(v)}
                          duplicateCount={
                            selectedPlaylist
                              ? playlistVideoCounts.get(v.id)
                              : undefined
                          }
                          onDelete={() => setDeleteTargets([v])}
                          onEdit={() => setEditingVideo(v)}
                        />
                      </div>
                    ))}
                  </div>
                )}
                {!selectedPlaylist && (
                  <div
                    ref={loadMoreRef}
                    className="col-span-full h-12 flex items-center justify-center shrink-0 mt-4"
                  >
                    {loadingMore && (
                      <div className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                    )}
                  </div>
                )}
              </div>
            )
          ) : playlists.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center mt-20 px-4">
              <div className="w-12 h-12 rounded-lg bg-elevated border border-border-subtle flex items-center justify-center mb-4 text-text-muted">
                <ListVideo size={24} aria-hidden="true" />
              </div>
              <h2 className="text-sm font-semibold text-text-primary">
                No playlists synced yet
              </h2>
              <p className="text-xs text-text-secondary mt-1 max-w-sm">
                Run a full sync to fetch playlists from your YouTube channel.
              </p>
              <button
                type="button"
                onClick={handleSyncFull}
                disabled={loading || isSyncing}
                className="btn btn-sm btn-primary mt-4"
              >
                <RefreshCw
                  size={14}
                  aria-hidden="true"
                  className={
                    isSyncing
                      ? "animate-spin motion-reduce:animate-none"
                      : undefined
                  }
                />
                Sync playlists
              </button>
            </div>
          ) : filteredPlaylists.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center mt-20 px-4">
              <div className="w-12 h-12 rounded-lg bg-elevated border border-border-subtle flex items-center justify-center mb-4 text-text-muted">
                <Search size={24} aria-hidden="true" />
              </div>
              <h2 className="text-sm font-semibold text-text-primary">
                No playlists match your search.
              </h2>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="btn btn-sm btn-secondary mt-4"
              >
                Clear search
              </button>
            </div>
          ) : (
            <div
              className={
                viewMode === "grid"
                  ? gridDensityClass
                  : "flex flex-col gap-2 min-w-0"
              }
            >
              {filteredPlaylists.map((p) => (
                <PlaylistCard
                  key={p.id}
                  playlist={p}
                  viewMode={viewMode}
                  multiSelected={selectedPlaylistIds.has(p.id)}
                  onClick={(e) => handlePlaylistClick(p, e)}
                  onSelectToggle={() => handlePlaylistSelectToggle(p)}
                  onDeleted={() => loadData(true)}
                  onEdit={() => setEditingPlaylist(p)}
                />
              ))}
            </div>
          )}
        </div>
      {/* Video Bulk Action Bar */}
      {(activeTab === "videos" || selectedPlaylist) && (
        <ChannelBulkActionBar
          selectedCount={selectedVideoIds.size}
          playlists={playlists}
          isInsidePlaylist={selectedPlaylist !== null}
          isUpdating={bulkUpdatingVideos}
          onClearSelection={() => {
            setSelectedVideoIds(new Set());
            lastSelectedId.current = null;
          }}
          onAddToPlaylist={handleAddToPlaylist}
          onCreateAndAddToPlaylist={handleCreateAndAddToPlaylist}
          onBulkUpdatePrivacy={handleBulkUpdatePrivacy}
          onOpenBulkEditModal={() => setBulkEditModalOpen(true)}
          onRemoveFromPlaylist={handleRemoveFromPlaylist}
          onDeleteFromYouTube={handleTriggerBulkDelete}
        />
      )}

      {/* Playlist Bulk Action Bar */}
      {activeTab === "playlists" && !selectedPlaylist && (
        <PlaylistBulkActionBar
          selectedCount={selectedPlaylistIds.size}
          isUpdating={bulkUpdatingPlaylists}
          onClearSelection={() => {
            setSelectedPlaylistIds(new Set());
            lastSelectedPlaylistId.current = null;
          }}
          onUpdateVisibility={handleUpdatePlaylistsVisibility}
        />
      )}
        </div>
      )}

      {/* Duplicate Warning Dialog */}
      {duplicateWarning && (
        <DuplicateWarningDialog
          isOpen={duplicateWarning.isOpen}
          playlistName={duplicateWarning.playlistName}
          duplicateCount={duplicateWarning.duplicates.length}
          totalCount={duplicateWarning.targetVideoIds.length}
          onAddAll={() => {
            processAddVideos(
              duplicateWarning.playlistId,
              duplicateWarning.targetVideoIds,
              [],
            );
          }}
          onAddNewOnly={() => {
            processAddVideos(
              duplicateWarning.playlistId,
              duplicateWarning.targetVideoIds,
              duplicateWarning.duplicates,
            );
          }}
          onCancel={() => {
            setDuplicateWarning(null);
            setBulkAdding(false);
          }}
        />
      )}

      {/* Delete Video Modal */}
      {deleteTargets && deleteTargets.length > 0 && (
        <DeleteVideoModal
          videos={deleteTargets}
          onClose={() => setDeleteTargets(null)}
          onDeleted={handleDeletedVideos}
        />
      )}

      {/* Edit YouTube Video Modal */}
      {editingVideo && (
        <EditYouTubeVideoModal
          video={editingVideo}
          playlists={playlists}
          onClose={() => setEditingVideo(null)}
          onSaved={() => loadData(true)}
        />
      )}

      {/* Edit YouTube Playlist Modal */}
      {editingPlaylist && (
        <EditPlaylistModal
          playlist={editingPlaylist}
          onClose={() => setEditingPlaylist(null)}
          onSaved={(updated) => {
            if (selectedPlaylist?.id === updated.id) {
              setSelectedPlaylist(updated);
            }
            loadData(true);
          }}
        />
      )}

      {/* Bulk Edit YouTube Videos Modal */}
      {bulkEditModalOpen && (
        <ChannelBulkEditModal
          open={bulkEditModalOpen}
          selectedVideos={(selectedPlaylist ? playlistVideos : videos).filter((v) =>
            selectedVideoIds.has(v.id),
          )}
          onClose={() => setBulkEditModalOpen(false)}
          onCompleted={async () => {
            setBulkEditModalOpen(false);
            setSelectedVideoIds(new Set());
            lastSelectedId.current = null;
            await loadData(true);
          }}
        />
      )}

      {/* Export Sync Review & Batch Apply Modal */}
      {exportSyncModalOpen && (
        <ExportSyncModal
          open={exportSyncModalOpen}
          onClose={() => setExportSyncModalOpen(false)}
          onChanged={() => {
            void refreshMatchedExports();
            void loadData(true);
          }}
        />
      )}
    </div>
  );
}
