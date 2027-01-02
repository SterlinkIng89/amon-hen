import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Gamepad2,
  Keyboard,
  ListVideo,
  Minus,
  Play,
  Plus,
  Repeat,
  Scissors,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { VideoFile, YTPlaylist, TagPlaylistConfig, GameProfile } from "../../types";
import { parseTagPlaylistConfigs } from "../../utils/tagConfigParser";
import {
  formatSize,
  formatDuration,
  generateYouTubeTitle,
  extractCustomVars,
  extractOrderedInputVars,
  resolveVideoContentType,
  resolveVideoEpisode,
  extractEpisodeFromTitle,
  computeDefaultClipTitle,
} from "../../utils/videoUtils";
import {
  UploadToYouTube,
  SaveVideoMetadata,
  DeleteFiles,
  GetChannelPlaylists,
  GetOrCreatePlaylist,
  UpdateYouTubeVideoMetadata,
  LoadConfig,
  LogFrontendEvent,
  SetVideoContentType,
  CreateVideoClip,
  GetVideosFromFolders,
  OpenFolderInExplorer,
  SaveCustomThumbnail,
} from "../../../wailsjs/go/backend/App";
import { EventsEmit } from "../../../wailsjs/runtime/runtime";
import { ClipTimelineSelector } from "./ClipTimelineSelector";
import { VideoEditPanel } from "./editor/VideoEditPanel";
import { LocalVideoPlayer } from "./LocalVideoPlayer";
import { QueueItem } from "../youtube/UploadQueue";
import YouTubeThumbnailPicker from "../youtube/YouTubeThumbnailPicker";
import { generateAndSaveTagThumbnail } from "../../utils/generateTagThumbnail";
import {
  invalidateEditedVideo,
  notifyCustomThumbChanged,
} from "../../hooks/useThumbnailQueue";
import { clearProgress } from "../../utils/playbackProgress";
import { captureVideoFrameDataUrl } from "../../utils/captureVideoFrame";
import { useRecentTags } from "../../hooks/useRecentTags";
import { useRecentFieldValues } from "../../hooks/useRecentFieldValues";
import TagInput from "../ui/TagInput";
import TagPlaylistModal from "../ui/TagPlaylistModal";
import FieldInput from "../ui/FieldInput";
import { ContentTypeToggle } from "./ContentTypeToggle";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import {
  useAppStore,
  hasActiveOrCompletedQueueEntry,
  isQueueBlockedStatus,
} from "../../store/useAppStore";
import { PlaylistPrivacy } from "../../types";
import {
  resolvePlayerKeyAction,
  clampSeek,
  isTypingTarget,
  PLAYBACK_SPEEDS,
  PlaybackSpeed,
  stepPlaybackSpeed,
  cyclePlaybackSpeed,
} from "../../utils/playerKeys";

interface InlinePlayerProps {
  video: VideoFile;
  streamPort: number;
  selectedPaths?: string[];
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onAddToQueue: (item: QueueItem) => void;
  onTagSaved?: () => void;
  onDelete?: () => void;
  readonly onFixTitleMismatch?: () => void;
  readonly gameProfiles?: Record<string, GameProfile>;
}

const ANALYSIS_PLAYBACK_EVENT = "analysis:playback";
const ANALYSIS_PLAYBACK_HEARTBEAT_MS = 5000;
let playbackLeaseSeq = 0;

function createPlaybackLeaseId(): string {
  playbackLeaseSeq += 1;
  return `lp-${playbackLeaseSeq}`;
}

function emitPlaybackActivity(id: string, active: boolean): void {
  try {
    EventsEmit(ANALYSIS_PLAYBACK_EVENT, id, active);
  } catch {
    // Ignore when desktop runtime bridge is unavailable.
  }
}

export default function InlinePlayer({
  video,
  streamPort,
  selectedPaths = [],
  onPrev,
  onNext,
  onAddToQueue,
  onTagSaved,
  onDelete,
  onFixTitleMismatch,
  gameProfiles: initialGameProfiles,
}: InlinePlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mediaState, setMediaState] = useState(() => ({
    path: video.path,
    revision: "",
    reloadToken: 0,
    released: false,
  }));
  const mediaPathRef = useRef(video.path);
  mediaPathRef.current = video.path;

  const activeMedia =
    mediaState.path === video.path
      ? mediaState
      : { path: video.path, revision: "", reloadToken: 0, released: false };

  const baseSrc = `http://127.0.0.1:${streamPort}/stream?path=${encodeURIComponent(video.path)}`;
  const src = activeMedia.released
    ? ""
    : activeMedia.revision
      ? `${baseSrc}&rev=${encodeURIComponent(activeMedia.revision)}`
      : baseSrc;
  const videoKey = activeMedia.revision
    ? `${video.path}::${activeMedia.revision}::${activeMedia.reloadToken}`
    : activeMedia.reloadToken > 0
      ? `${video.path}::reload-${activeMedia.reloadToken}`
      : video.path;

  const handleReleaseMedia = useCallback(() => {
    const el = videoRef.current;
    if (el) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    const activePath = mediaPathRef.current;
    setMediaState((prev) =>
      prev.path === activePath
        ? { ...prev, released: true }
        : { path: activePath, revision: "", reloadToken: 0, released: true },
    );
  }, []);

  const handleReloadMedia = useCallback(
    (revision: string, changed: boolean) => {
      const activePath = mediaPathRef.current;
      setMediaState((prev) => {
        const base =
          prev.path === activePath
            ? prev
            : { path: activePath, revision: "", reloadToken: 0, released: false };
        return {
          path: activePath,
          revision: changed && revision ? revision : base.revision,
          reloadToken: base.reloadToken + 1,
          released: false,
        };
      });

      if (changed) {
        invalidateEditedVideo(activePath);
        clearProgress(activePath);
        onTagSaved?.();
      }
    },
    [onTagSaved],
  );

  const STORAGE_AUTOPLAY_KEY = "player_autoplay";
  const STORAGE_AUTOREPEAT_KEY = "player_autorepeat";
  const STORAGE_PLAYBACK_RATE_KEY = "player_playback_rate";

  const [playbackRate, setPlaybackRate] = useState<PlaybackSpeed>(() => {
    const saved = parseFloat(localStorage.getItem(STORAGE_PLAYBACK_RATE_KEY) || "1");
    return (PLAYBACK_SPEEDS as readonly number[]).includes(saved)
      ? (saved as PlaybackSpeed)
      : 1;
  });
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;

  const applyPlaybackRate = (newRate: PlaybackSpeed) => {
    setPlaybackRate(newRate);
    if (videoRef.current) {
      videoRef.current.playbackRate = newRate;
      videoRef.current.defaultPlaybackRate = newRate;
    }
    localStorage.setItem(STORAGE_PLAYBACK_RATE_KEY, String(newRate));
  };

  const [autoPlayEnabled, setAutoPlayEnabled] = useState(
    () => localStorage.getItem(STORAGE_AUTOPLAY_KEY) === "true",
  );
  const [autoRepeatEnabled, setAutoRepeatEnabled] = useState(
    () => localStorage.getItem(STORAGE_AUTOREPEAT_KEY) === "true",
  );

  useEffect(() => {
    localStorage.setItem(STORAGE_AUTOPLAY_KEY, String(autoPlayEnabled));
  }, [autoPlayEnabled]);

  useEffect(() => {
    localStorage.setItem(STORAGE_AUTOREPEAT_KEY, String(autoRepeatEnabled));
  }, [autoRepeatEnabled]);

  const [clipMode, setClipMode] = useState(false);
  const [editMode, setEditMode] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !src) return;

    const leaseId = createPlaybackLeaseId();
    let active = false;
    let heartbeatId: ReturnType<typeof setInterval> | null = null;

    const clearHeartbeat = () => {
      if (heartbeatId !== null) {
        clearInterval(heartbeatId);
        heartbeatId = null;
      }
    };

    const startLease = () => {
      if (!active) {
        active = true;
        emitPlaybackActivity(leaseId, true);
      }
      if (heartbeatId === null) {
        heartbeatId = setInterval(() => {
          emitPlaybackActivity(leaseId, true);
        }, ANALYSIS_PLAYBACK_HEARTBEAT_MS);
      }
    };

    const stopLease = () => {
      clearHeartbeat();
      if (active) {
        active = false;
        emitPlaybackActivity(leaseId, false);
      }
    };

    el.addEventListener("playing", startLease);
    el.addEventListener("pause", stopLease);
    el.addEventListener("ended", stopLease);
    el.addEventListener("emptied", stopLease);
    el.addEventListener("error", stopLease);

    return () => {
      el.removeEventListener("playing", startLease);
      el.removeEventListener("pause", stopLease);
      el.removeEventListener("ended", stopLease);
      el.removeEventListener("emptied", stopLease);
      el.removeEventListener("error", stopLease);
      stopLease();
    };
  }, [videoKey, src, clipMode, editMode]);
  const editModeRef = useRef(editMode);
  editModeRef.current = editMode;
  const editDirtyRef = useRef(false);
  const handleEditDirtyChange = useCallback((dirty: boolean) => {
    editDirtyRef.current = dirty;
  }, []);
  const [clipSaving, setClipSaving] = useState(false);
  const [clipSaveError, setClipSaveError] = useState<string | null>(null);
  const [clipSaveSuccess, setClipSaveSuccess] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState(0);
  const [clipAnchorTime, setClipAnchorTime] = useState(0);
  const [prevInfoExpanded, setPrevInfoExpanded] = useState<boolean | null>(null);

  const [isInfoExpanded, setIsInfoExpanded] = useState(() => {
    return localStorage.getItem("player_info_expanded") !== "false";
  });
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [capturedFramePreview, setCapturedFramePreview] = useState<string | null>(null);
  const [isCapturingFrame, setIsCapturingFrame] = useState(false);

  const knownDurationSec =
    (Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : 0) ||
    (video.durationSecs && video.durationSecs > 0 ? video.durationSecs : 0);

  const enterClipMode = () => {
    const current = videoRef.current?.currentTime ?? 0;
    setClipAnchorTime(current);
    if (videoRef.current && videoRef.current.duration) {
      setVideoDuration(videoRef.current.duration);
    }
    setEditMode(false);
    editDirtyRef.current = false;
    setPrevInfoExpanded(isInfoExpanded);
    setIsInfoExpanded(false);
    setClipMode(true);
    setClipSaveError(null);
  };

  const exitClipMode = () => {
    setClipMode(false);
    if (prevInfoExpanded !== null) {
      setIsInfoExpanded(prevInfoExpanded);
      setPrevInfoExpanded(null);
    }
  };

  const enterEditMode = () => {
    const resolvedDuration =
      (videoRef.current?.duration && Number.isFinite(videoRef.current.duration)
        ? videoRef.current.duration
        : 0) || knownDurationSec;
    if (resolvedDuration <= 0) return;
    setVideoDuration(resolvedDuration);
    setClipMode(false);
    setClipSaveError(null);
    setPrevInfoExpanded(isInfoExpanded);
    setIsInfoExpanded(false);
    editDirtyRef.current = false;
    setEditMode(true);
  };

  const exitEditMode = () => {
    setEditMode(false);
    editDirtyRef.current = false;
    if (prevInfoExpanded !== null) {
      setIsInfoExpanded(prevInfoExpanded);
      setPrevInfoExpanded(null);
    }
  };

  const handleOpenFolder = () => {
    const target = video.folder || video.path;
    if (target) {
      OpenFolderInExplorer(target).catch(console.error);
    }
  };

  useEffect(() => {
    localStorage.setItem("player_info_expanded", String(isInfoExpanded));
  }, [isInfoExpanded]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Do not fire shortcuts when user is typing in form controls
      if (isTypingTarget(document.activeElement)) {
        return;
      }
      if (clipMode || editMode) {
        return; // ClipTimelineSelector and VideoEditPanel handle their own keyboard shortcuts
      }

      const action = resolvePlayerKeyAction(e);
      if (!action) return;

      const el = videoRef.current;

      // Native <video controls> already handles plain ArrowLeft/ArrowRight seek (5s) and Space play/pause when focused
      if (document.activeElement === el) {
        if (
          (action.type === "seek" && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.altKey) ||
          action.type === "toggle-play"
        ) {
          return;
        }
      }

      if (action.type === "seek") {
        e.preventDefault();
        if (el) {
          el.currentTime = clampSeek(el.currentTime, action.delta, el.duration);
        }
        return;
      }

      if (action.type === "nav") {
        if (action.dir === "prev" && onPrev) {
          e.preventDefault();
          onPrev();
        } else if (action.dir === "next" && onNext) {
          e.preventDefault();
          onNext();
        }
        return;
      }

      if (action.type === "toggle-play") {
        e.preventDefault();
        if (!el) return;
        if (el.paused) el.play().catch(() => {});
        else el.pause();
        return;
      }

      if (action.type === "toggle-mute") {
        e.preventDefault();
        if (!el) return;
        el.muted = !el.muted;
        return;
      }

      if (action.type === "speed") {
        e.preventDefault();
        applyPlaybackRate(stepPlaybackSpeed(playbackRateRef.current, action.dir));
        return;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onPrev, onNext, clipMode, editMode]);

  const handleVideoEnded = () => {
    if (editMode) return;
    // If auto-repeat is enabled, the `loop` attribute handles looping.
    // If auto-repeat is disabled and auto-play is enabled, go to the next video.
    if (!autoRepeatEnabled && autoPlayEnabled && onNext) {
      onNext();
    }
  };

  // Info panel state
  const [ytTitle, setYtTitle] = useState(() => {
    const initialProfile = initialGameProfiles?.[video.game || ""];
    const initialContentType = resolveVideoContentType(
      video.durationSecs,
      video.contentType,
    );
    const initialGeneratedTitle = generateYouTubeTitle(
      video.name,
      video.game,
      video.episode,
      initialProfile,
      video.event,
      video.gameMode,
      video.customVars,
      video.modTime,
      undefined,
      initialContentType,
    );
    return video.youtubeTitle || initialGeneratedTitle;
  });
  const [tagInput, setTagInput] = useState(video.game || "");
  const [episodeInput, setEpisodeInput] = useState<number | "">(
    video.episode || "",
  );
  const [eventInput, setEventInput] = useState(video.event || "");
  const [gameModeInput, setGameModeInput] = useState(video.gameMode || "");
  const [customVarsInput, setCustomVarsInput] = useState<
    Record<string, string>
  >(video.customVars || {});
  const { defaultVideoDescription, queue } = useAppStore();
  const existingQueueStatus = queue.find(
    (item) => item.videoPath === video.path,
  )?.status;
  const isQueueLocked = existingQueueStatus
    ? isQueueBlockedStatus(existingQueueStatus)
    : false;
  const addToQueueLabel =
    existingQueueStatus === "uploading" || existingQueueStatus === "processing"
      ? "Uploading..."
      : existingQueueStatus === "pending"
        ? "In Queue"
        : "Add to Queue";
  const [description, setDescription] = useState(
    video.description || (video.youtubeId ? "" : defaultVideoDescription) || "",
  );
  const [hasExplicitDescriptionOverride, setHasExplicitDescriptionOverride] =
    useState<boolean>(() => Boolean(video.description));
  const [privacy, setPrivacy] = useState<PlaylistPrivacy>(
    (video.privacy as PlaylistPrivacy) ||
      useAppStore.getState().defaultVideoPrivacy,
  );
  const [hasExplicitPrivacyOverride, setHasExplicitPrivacyOverride] =
    useState<boolean>(() => Boolean(video.privacy));
  const [playlistId, setPlaylistId] = useState(video.playlistId || "");
  const [playlists, setPlaylists] = useState<YTPlaylist[]>([]);
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [playlistSearch, setPlaylistSearch] = useState(
    video.playlistTitle || "",
  );
  const [isPlaylistDropdownOpen, setIsPlaylistDropdownOpen] = useState(false);
  const [isCreatingPlaylistLoading, setIsCreatingPlaylistLoading] =
    useState(false);
  const [playlistCreateError, setPlaylistCreateError] = useState("");
  const [gameProfiles, setGameProfiles] = useState<Record<string, GameProfile>>(
    initialGameProfiles || {},
  );
  const [tagPlaylists, setTagPlaylists] = useState<Record<string, string>>({});
  const [tagPlaylistConfigs, setTagPlaylistConfigs] = useState<
    Record<string, TagPlaylistConfig>
  >({});
  const [pendingTagForModal, setPendingTagForModal] = useState<string | null>(
    null,
  );
  const [customThumbnailPath, setCustomThumbnailPath] = useState<string | null>(
    null,
  );
  const pendingSaveAfterTagModalRef = useRef(false);
  const tagSavedDuringModalRef = useRef(false);

  const effectiveDuration = video.durationSecs || 0;
  const autoResolvedType: "vod" | "clip" =
    resolveVideoContentType(effectiveDuration) || "vod";

  const [selectedContentType, setSelectedContentType] = useState<
    "" | "vod" | "clip"
  >((video.contentType as "" | "vod" | "clip") || "");
  const effectiveContentType: "vod" | "clip" =
    selectedContentType || autoResolvedType;

  useEffect(() => {
    LoadConfig()
      .then((cfg) => {
        if (cfg.game_profiles) {
          setGameProfiles(cfg.game_profiles);
        }
        setTagPlaylists(cfg.tag_playlists || {});
        setTagPlaylistConfigs(
          parseTagPlaylistConfigs(cfg.tag_playlist_configs, cfg.tag_playlists),
        );
      })
      .catch(() => {});
  }, []);

  const activeProfile = gameProfiles[tagInput];

  const handleContentTypeToggle = (newType: "" | "vod" | "clip") => {
    setSelectedContentType(newType);
    const resolved = newType || autoResolvedType;
    setYtTitle(
      generateYouTubeTitle(
        video.name,
        tagInput,
        episodeInput !== "" ? Number(episodeInput) : video.episode,
        activeProfile,
        eventInput,
        gameModeInput,
        customVarsInput,
        video.modTime,
        undefined,
        resolved,
      ),
    );

    if (tagInput) {
      const tagCfg = tagPlaylistConfigs[tagInput];
      if (
        resolved === "clip" &&
        tagCfg?.clip_playlist_id &&
        tagCfg.clip_playlist_id !== "none"
      ) {
        setPlaylistId(tagCfg.clip_playlist_id);
        const match = playlists.find((p) => p.id === tagCfg.clip_playlist_id);
        if (match) setPlaylistSearch(match.title);
      } else if (resolved === "vod") {
        const vodId = tagCfg?.vod_playlist_id || tagPlaylists[tagInput];
        if (vodId && vodId !== "none") {
          setPlaylistId(vodId);
          const match = playlists.find((p) => p.id === vodId);
          if (match) setPlaylistSearch(match.title);
        }
      }
    }
  };

  // Sync form state whenever the video prop itself changes (e.g. after a rescan or
  // when the user navigates to a different video with arrow keys).
  // Without this, ytTitle/tagInput etc. would stay stale from the previous mount.
  useEffect(() => {
    const profile = gameProfiles[video.game || ""];
    const resolvedType =
      resolveVideoContentType(video.durationSecs, video.contentType) || "vod";
    setYtTitle(
      video.youtubeTitle ||
        generateYouTubeTitle(
          video.name,
          video.game,
          video.episode,
          profile,
          video.event,
          video.gameMode,
          video.customVars,
          video.modTime,
          undefined,
          resolvedType,
        ),
    );
    setSelectedContentType(
      (video.contentType as "" | "vod" | "clip") || "",
    );
    setTagInput(video.game || "");
    setEpisodeInput(video.episode || "");
    setEventInput(video.event || "");
    setGameModeInput(video.gameMode || "");
    setCustomVarsInput(video.customVars || {});
    setDescription(
      video.description || (video.youtubeId ? "" : defaultVideoDescription) || "",
    );
    setHasExplicitDescriptionOverride(Boolean(video.description));
    setPrivacy(
      (video.privacy as PlaylistPrivacy) ||
        useAppStore.getState().defaultVideoPrivacy,
    );
    setHasExplicitPrivacyOverride(Boolean(video.privacy));
    setPlaylistId(video.playlistId || "");
    setPlaylistSearch(video.playlistTitle || "");
    setInfoSaved(false);
    setConfirmDelete(false);
    setDeleting(false);
    setClipMode(false);
    setClipSaveError(null);
    setClipSaveSuccess(null);
    setCustomThumbnailPath(null);
    setCapturedFramePreview(null);
    setIsCapturingFrame(false);
  }, [
    video.path,
    video.youtubeTitle,
    video.game,
    video.name,
    video.description,
    video.privacy,
    video.playlistId,
    video.episode,
    video.event,
    video.gameMode,
    video.contentType,
    video.durationSecs,
    gameProfiles,
  ]);

  useEffect(() => {
    if (playlistId && playlists.length > 0) {
      const p = playlists.find((p) => p.id === playlistId);
      if (p) setPlaylistSearch(p.title);
    }
  }, [playlists, playlistId]);

  const refreshPlaylists = () => {
    GetChannelPlaylists("recent")
      .then(setPlaylists)
      .catch(() => {});
  };

  useEffect(() => {
    refreshPlaylists();
  }, []);

  const handleCreatePlaylist = async () => {
    if (!newPlaylistTitle.trim()) return;
    setIsCreatingPlaylistLoading(true);
    setPlaylistCreateError("");
    try {
      const id = await GetOrCreatePlaylist(
        newPlaylistTitle.trim(),
        "",
        privacy,
      );
      setNewPlaylistTitle("");
      setIsCreatingPlaylist(false);
      setPlaylistId(id);
      setPlaylistSearch(newPlaylistTitle.trim());
      refreshPlaylists();
    } catch (e: unknown) {
      setPlaylistCreateError(
        e instanceof Error ? e.message : String(e ?? "Failed to get or create playlist"),
      );
    } finally {
      setIsCreatingPlaylistLoading(false);
    }
  };
  const [savingInfo, setSavingInfo] = useState(false);
  const [infoSaved, setInfoSaved] = useState(false);
  const [ytUpdateError, setYtUpdateError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [windowWidth, setWindowWidth] = useState<number>(() => window.innerWidth);

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isWide = windowWidth >= 1280;
  const isSidebarLayout = isWide;

  const { addRecentTag } = useRecentTags();
  const { getRecentValues, addRecentValue } = useRecentFieldValues();

  // --- Auto-save on navigation ---
  // formSnapshotRef is updated inline on EVERY render. When video.path changes
  // the component re-renders with old state (not yet reset), so the snapshot
  // still holds the previous video's form values at the time the effect cleanup runs.
  const formSnapshotRef = useRef({
    tagInput,
    ytTitle,
    episodeInput,
    eventInput,
    gameModeInput,
    customVarsInput,
    description,
    privacy,
    playlistId,
    selectedContentType,
    hasExplicitPrivacyOverride,
    hasExplicitDescriptionOverride,
    youtubeId: video.youtubeId,
  });
  formSnapshotRef.current = {
    tagInput,
    ytTitle,
    episodeInput,
    eventInput,
    gameModeInput,
    customVarsInput,
    description,
    privacy,
    playlistId,
    selectedContentType,
    hasExplicitPrivacyOverride,
    hasExplicitDescriptionOverride,
    youtubeId: video.youtubeId,
  };

  // Tracks the path this snapshot belongs to. Effect body runs AFTER cleanup,
  // so cleanup always reads the OLD path.
  const autoSavePathRef = useRef(video.path);
  const prevVideoPathRef = useRef(video.path);
  useEffect(() => {
    if (prevVideoPathRef.current === video.path) return;
    prevVideoPathRef.current = video.path;
    if (editModeRef.current) {
      if (editDirtyRef.current) {
        window.confirm(
          "Discard unsaved edits for the previous recording before switching?",
        );
      }
      setEditMode(false);
      editDirtyRef.current = false;
    }
  }, [video.path]);

  useEffect(() => {
    autoSavePathRef.current = video.path;
    return () => {
      if (editModeRef.current) {
        return;
      }
      const path = autoSavePathRef.current;
      const s = formSnapshotRef.current;
      let ep = s.episodeInput !== "" ? Number(s.episodeInput) : 0;
      if (!ep && !(gameProfiles[s.tagInput]?.type === "multiplayer")) {
        ep = extractEpisodeFromTitle(s.ytTitle);
      }
      const privacyToSave =
        s.youtubeId || s.hasExplicitPrivacyOverride ? s.privacy : "";
      const descriptionToSave =
        s.youtubeId || s.hasExplicitDescriptionOverride ? s.description : "";
      SaveVideoMetadata(
        path,
        s.tagInput,
        s.ytTitle,
        descriptionToSave,
        privacyToSave,
        s.playlistId,
        ep,
        s.eventInput,
        s.gameModeInput,
        s.customVarsInput,
      )
        .then(() => SetVideoContentType(path, s.selectedContentType))
        .then(() => onTagSaved?.())
        .catch(console.error);
    };
  }, [video.path]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-update YT title when tag changes (if they haven't manually saved a different title yet)
  const handleTagChange = (val: string) => {
    const currentEp =
      episodeInput !== "" ? Number(episodeInput) : video.episode;
    const oldGenerated = generateYouTubeTitle(
      video.name,
      tagInput,
      currentEp,
      gameProfiles[tagInput],
      eventInput,
      gameModeInput,
      customVarsInput,
      video.modTime,
    );
    setTagInput(val);

    if (
      ytTitle === oldGenerated ||
      ytTitle === (video.youtubeTitle || "") ||
      !ytTitle
    ) {
      setYtTitle(
        generateYouTubeTitle(
          video.name,
          val,
          currentEp,
          gameProfiles[val],
          eventInput,
          gameModeInput,
          customVarsInput,
          video.modTime,
        ),
      );
    }
  };

  // Auto-update YT title when episode number changes.
  // Instead of regenerating the full title (which would wipe any custom suffix
  // the user added after the episode number, e.g. "— Campaign End"), we
  // surgically replace only the "— N" part inside the current title.
  const handleEpisodeChange = (val: string) => {
    const num = val === "" ? "" : parseInt(val, 10);
    if (val !== "" && isNaN(num as number)) return; // ignore non-numeric input
    setEpisodeInput(num);
    const currentEp = num !== "" ? Number(num) : 0;

    // Episode suffix pattern: " — <digits>" or " - <digits>" NOT followed by a date
    // separator (/ or -), to avoid confusing the date segment "— 28/07/26" with an episode.
    // We look for " — N" where N is pure digits and is NOT followed by "/" (date separator).
    const epRe = /( [—\-] )(\d+)(?![\d/])(.*)?$/;

    if (ytTitle) {
      const m = ytTitle.match(epRe);
      if (m) {
        // Title already has an episode number — replace it, keep anything after it.
        const customSuffix = m[3] ?? "";
        const separator = m[1];
        setYtTitle(
          ytTitle.slice(0, m.index!) +
            (currentEp > 0
              ? `${separator}${currentEp}${customSuffix}`
              : customSuffix),
        );
        return;
      }
    }

    // No episode number in the current title yet — fall back to full regeneration
    // only if the title is still the auto-generated one (user hasn't customised it).
    const oldGenerated = generateYouTubeTitle(
      video.name,
      tagInput,
      video.episode,
      activeProfile,
      eventInput,
      gameModeInput,
      customVarsInput,
      video.modTime,
    );
    if (
      ytTitle === oldGenerated ||
      ytTitle === (video.youtubeTitle || "") ||
      !ytTitle
    ) {
      setYtTitle(
        generateYouTubeTitle(
          video.name,
          tagInput,
          currentEp,
          activeProfile,
          eventInput,
          gameModeInput,
          customVarsInput,
          video.modTime,
        ),
      );
    }
  };

  const currentEpisodeNum = episodeInput !== "" ? Number(episodeInput) : 0;
  const handleStepEpisode = (delta: -1 | 1) => {
    const next = Math.max(1, currentEpisodeNum + delta);
    handleEpisodeChange(String(next));
  };

  const handleEventChange = (val: string) => {
    setEventInput(val);
    const currentEp =
      episodeInput !== "" ? Number(episodeInput) : video.episode;
    const oldGenerated = generateYouTubeTitle(
      video.name,
      tagInput,
      currentEp,
      activeProfile,
      eventInput,
      gameModeInput,
      customVarsInput,
      video.modTime,
    );
    if (
      ytTitle === oldGenerated ||
      ytTitle === (video.youtubeTitle || "") ||
      !ytTitle
    ) {
      setYtTitle(
        generateYouTubeTitle(
          video.name,
          tagInput,
          currentEp,
          activeProfile,
          val,
          gameModeInput,
          customVarsInput,
          video.modTime,
        ),
      );
    }
  };

  const handleGameModeChange = (val: string) => {
    setGameModeInput(val);
    const currentEp =
      episodeInput !== "" ? Number(episodeInput) : video.episode;
    const oldGenerated = generateYouTubeTitle(
      video.name,
      tagInput,
      currentEp,
      activeProfile,
      eventInput,
      gameModeInput,
      customVarsInput,
      video.modTime,
    );
    if (
      ytTitle === oldGenerated ||
      ytTitle === (video.youtubeTitle || "") ||
      !ytTitle
    ) {
      setYtTitle(
        generateYouTubeTitle(
          video.name,
          tagInput,
          currentEp,
          activeProfile,
          eventInput,
          val,
          customVarsInput,
          video.modTime,
        ),
      );
    }
  };

  const handleCustomVarChange = (key: string, val: string) => {
    const newVars = { ...customVarsInput, [key]: val };
    setCustomVarsInput(newVars);
    const currentEp =
      episodeInput !== "" ? Number(episodeInput) : video.episode;
    const oldGenerated = generateYouTubeTitle(
      video.name,
      tagInput,
      currentEp,
      activeProfile,
      eventInput,
      gameModeInput,
      customVarsInput,
      video.modTime,
    );
    if (
      ytTitle === oldGenerated ||
      ytTitle === (video.youtubeTitle || "") ||
      !ytTitle
    ) {
      setYtTitle(
        generateYouTubeTitle(
          video.name,
          tagInput,
          currentEp,
          activeProfile,
          eventInput,
          gameModeInput,
          newVars,
          video.modTime,
        ),
      );
    }
  };

  const handleSaveInfo = async () => {
    setSavingInfo(true);
    setYtUpdateError(null);

    const tagChanged = tagInput !== (video.game || "");

    // If tag changed and it's not in our tag_playlists map, ask the user to link it first
    if (tagChanged && tagInput && tagPlaylists[tagInput] === undefined) {
      setSavingInfo(false);
      pendingSaveAfterTagModalRef.current = true;
      tagSavedDuringModalRef.current = false;
      setPendingTagForModal(tagInput);
      return;
    }

    await performSaveInfo(tagChanged);
  };

  const performSaveInfo = async (tagChanged: boolean, overrideTag?: string) => {
    const effectiveTag = overrideTag !== undefined ? overrideTag : tagInput;
    const resolvedEpisode = resolveVideoEpisode(
      episodeInput,
      video.episode,
      ytTitle,
    );

    // Blank persisted title when tag changes so scanner recalculates episode & title.
    const isClearingTag = tagChanged && !effectiveTag.trim();
    const currentTitle = ytTitle;
    const titleToSave = tagChanged ? "" : ytTitle;
    const episodeToSave = isClearingTag ? 0 : resolvedEpisode;
    const eventToSave = isClearingTag ? "" : eventInput;
    const gameModeToSave = isClearingTag ? "" : gameModeInput;
    const customVarsToSave = isClearingTag ? {} : customVarsInput;
    const playlistIdToSave = isClearingTag && !video.youtubeId ? "" : playlistId;

    if (overrideTag !== undefined) {
      setTagInput(overrideTag);
    }
    if (tagChanged) {
      setYtTitle("");
    }
    if (isClearingTag) {
      setEpisodeInput("");
      setEventInput("");
      setGameModeInput("");
      setCustomVarsInput({});
      setCustomThumbnailPath("");
      if (!video.youtubeId) {
        setPlaylistId("");
        setPlaylistSearch("");
      }
    }

    setSavingInfo(true);
    try {
      // 1. Always save to local config / DB first
      const pathsToSave =
        selectedPaths.length > 1 && selectedPaths.includes(video.path)
          ? selectedPaths
          : [video.path];

      const privacyToSave =
        video.youtubeId || hasExplicitPrivacyOverride ? privacy : "";
      const descriptionToSave =
        video.youtubeId || hasExplicitDescriptionOverride
          ? description
          : (video.description || "");
      for (const p of pathsToSave) {
        await SaveVideoMetadata(
          p,
          effectiveTag,
          titleToSave,
          descriptionToSave,
          privacyToSave,
          playlistIdToSave,
          episodeToSave,
          eventToSave,
          gameModeToSave,
          customVarsToSave,
        );
        await SetVideoContentType(p, selectedContentType);
      }

      const cfg = await LoadConfig();
      setTagPlaylists(cfg.tag_playlists || {});
      const freshVideos = await GetVideosFromFolders(cfg.folders || []);

      const pathsSet = new Set(pathsToSave);
      const freshByPath = new Map(freshVideos.map((v) => [v.path, v]));
      useAppStore.getState().setQueue((prevQueue) => {
        let changed = false;
        const nextQueue = prevQueue.map((item) => {
          if (item.status !== "pending" || !pathsSet.has(item.videoPath)) {
            return item;
          }
          const freshVid = freshByPath.get(item.videoPath);
          const nextTitle =
            (tagChanged ? freshVid?.youtubeTitle : titleToSave) ||
            freshVid?.youtubeTitle ||
            item.title;
          const nextDescription =
            descriptionToSave || freshVid?.description || item.description;
          const nextPrivacy =
            video.youtubeId || hasExplicitPrivacyOverride
              ? privacy
              : item.privacy;
          const nextPlaylistId = isClearingTag
            ? playlistIdToSave
            : playlistIdToSave || freshVid?.playlistId || item.playlistId;
          const nextGameTag = effectiveTag;
          const nextEpisode = isClearingTag
            ? 0
            : resolvedEpisode || freshVid?.episode || item.episode;

          if (
            item.title === nextTitle &&
            item.description === nextDescription &&
            item.privacy === nextPrivacy &&
            item.playlistId === nextPlaylistId &&
            item.gameTag === nextGameTag &&
            item.episode === nextEpisode
          ) {
            return item;
          }
          changed = true;
          return {
            ...item,
            title: nextTitle,
            description: nextDescription,
            privacy: nextPrivacy,
            playlistId: nextPlaylistId,
            gameTag: nextGameTag,
            episode: nextEpisode,
          };
        });
        return changed ? nextQueue : prevQueue;
      });

      if (effectiveTag.trim()) {
        await Promise.allSettled(
          pathsToSave.map((p) => {
            const freshVid = freshVideos.find((v) => v.path === p);
            const ep = resolveVideoEpisode(
              resolvedEpisode,
              freshVid?.episode,
              freshVid?.youtubeTitle,
            );
            return generateAndSaveTagThumbnail({
              videoPath: p,
              tag: effectiveTag,
              episodeNumber: ep,
              config: tagPlaylistConfigs[effectiveTag]?.thumbnail_config,
              overwrite: tagChanged,
            });
          }),
        );
      }

      if (effectiveTag) addRecentTag(effectiveTag);
      if (!isClearingTag && eventInput) addRecentValue("event", eventInput);
      if (!isClearingTag && customVarsInput) {
        Object.entries(customVarsInput).forEach(([k, v]) => {
          if (v) addRecentValue(k, v);
        });
      }



      // 2. If video is already on YouTube, push the metadata update to the API
      if (video.youtubeId) {
        try {
          await UpdateYouTubeVideoMetadata(
            video.youtubeId,
            currentTitle,
            description,
            privacy,
          );
        } catch (ytErr: unknown) {
          // Don't block local save — just surface the error
          setYtUpdateError(
            ytErr instanceof Error ? ytErr.message : String(ytErr ?? "Failed to update on YouTube"),
          );
        }
      }

      setInfoSaved(true);
      onTagSaved?.();
      setTimeout(() => setInfoSaved(false), 2500);
    } catch (e) {
      console.error(e);
    } finally {
      setSavingInfo(false);
    }
  };

  const handleClearTag = async () => {
    if (savingInfo) return;
    setYtUpdateError(null);
    await performSaveInfo(Boolean((video.game || "").trim()), "");
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    try {
      await DeleteFiles([video.path]);
      onDelete?.();
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e ?? "Failed to delete file"));
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleUploadNow = async () => {
    if (hasActiveOrCompletedQueueEntry(useAppStore.getState().queue, video.path)) {
      return;
    }
    if (tagInput) addRecentTag(tagInput);
    if (eventInput) addRecentValue("event", eventInput);
    if (customVarsInput) {
      Object.entries(customVarsInput).forEach(([k, v]) => {
        if (v) addRecentValue(k, v);
      });
    }
    setUploading(true);

    // Save metadata to local database first
    await SaveVideoMetadata(
      video.path,
      tagInput,
      ytTitle,
      description,
      privacy,
      playlistId,
      episodeInput !== "" ? Number(episodeInput) : video.episode || 0,
      eventInput,
      gameModeInput,
      customVarsInput,
    ).catch(console.error);
    await SetVideoContentType(video.path, selectedContentType).catch(console.error);
    onTagSaved?.();

    const item: QueueItem = {
      id: crypto.randomUUID(),
      videoPath: video.path,
      videoName: video.name,
      size: video.size,
      title: ytTitle,
      description,
      privacy,
      status: "uploading",
      progress: 0,
      playlistId,
      gameTag: tagInput,
      episode: episodeInput !== "" ? Number(episodeInput) : video.episode,
      thumbnailPath: customThumbnailPath || "",
    };
    onAddToQueue(item);
    UploadToYouTube(
      video.path,
      ytTitle,
      description,
      privacy,
      playlistId || "",
      tagInput,
      episodeInput !== "" ? Number(episodeInput) : video.episode || 0,
      customThumbnailPath || "",
    ).catch(() => {});
    setTimeout(() => setUploading(false), 1000);
  };

  const handleAddToQueue = async () => {
    if (hasActiveOrCompletedQueueEntry(useAppStore.getState().queue, video.path)) {
      return;
    }
    if (tagInput) addRecentTag(tagInput);
    if (eventInput) addRecentValue("event", eventInput);
    if (customVarsInput) {
      Object.entries(customVarsInput).forEach(([k, v]) => {
        if (v) addRecentValue(k, v);
      });
    }

    // Save metadata to local database first
    await SaveVideoMetadata(
      video.path,
      tagInput,
      ytTitle,
      description,
      privacy,
      playlistId,
      episodeInput !== "" ? Number(episodeInput) : video.episode || 0,
      eventInput,
      gameModeInput,
      customVarsInput,
    ).catch(console.error);
    await SetVideoContentType(video.path, selectedContentType).catch(console.error);
    onTagSaved?.(); // Refresh UI in dashboard

    const item: QueueItem = {
      id: crypto.randomUUID(),
      videoPath: video.path,
      videoName: video.name,
      size: video.size,
      title: ytTitle,
      description,
      privacy,
      status: "pending",
      progress: 0,
      playlistId,
      gameTag: tagInput,
      episode: episodeInput !== "" ? Number(episodeInput) : video.episode,
      thumbnailPath: customThumbnailPath || "",
    };
    onAddToQueue(item);
  };

  const handleClipSave = async (
    startSec: number,
    endSec: number,
    clipTitle: string,
  ) => {
    setClipSaving(true);
    setClipSaveError(null);
    setClipSaveSuccess(null);
    try {
      const createdPath = await CreateVideoClip(
        video.path,
        startSec,
        endSec,
        clipTitle,
      );
      const fileName = createdPath.split(/[\\/]/).pop() || "Clip";
      setClipSaveSuccess(`Created: ${fileName}`);
      exitClipMode();
      if (onTagSaved) {
        onTagSaved();
      }
      setTimeout(() => setClipSaveSuccess(null), 5000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setClipSaveError(msg || "Failed to create clip");
    } finally {
      setClipSaving(false);
    }
  };

  const handleCaptureFrame = async () => {
    if (!videoRef.current || isCapturingFrame) return;
    const dataUrl = captureVideoFrameDataUrl(videoRef.current);
    if (!dataUrl) return;

    setIsCapturingFrame(true);
    try {
      const savedPath = await SaveCustomThumbnail(video.path, dataUrl);
      setCustomThumbnailPath(savedPath);
      notifyCustomThumbChanged(video.path, savedPath);
      setCapturedFramePreview(dataUrl);
      setTimeout(() => {
        setCapturedFramePreview((current) =>
          current === dataUrl ? null : current,
        );
      }, 3000);
    } catch (err: unknown) {
      console.error("Failed to capture frame as thumbnail:", err);
    } finally {
      setIsCapturingFrame(false);
    }
  };

  const isDirty =
    selectedContentType !== (video.contentType || "") ||
    tagInput !== (video.game || "") ||
    ytTitle !==
      (video.youtubeTitle ||
        generateYouTubeTitle(
          video.name,
          video.game,
          video.episode,
          gameProfiles[video.game || ""],
          video.event,
          video.gameMode,
          video.customVars,
          video.modTime,
          undefined,
          effectiveContentType,
        )) ||
    (Boolean(video.youtubeId)
      ? description !== (video.description || "")
      : hasExplicitDescriptionOverride
        ? description !== (video.description || "")
        : false) ||
    (Boolean(video.youtubeId)
      ? privacy !== (video.privacy || useAppStore.getState().defaultVideoPrivacy)
      : hasExplicitPrivacyOverride
        ? privacy !== (video.privacy || "")
        : false) ||
    (episodeInput !== "" && Number(episodeInput) !== (video.episode || 0));

  const expectedTitle = generateYouTubeTitle(
    video.name,
    tagInput,
    episodeInput !== "" ? Number(episodeInput) : video.episode,
    activeProfile,
    eventInput,
    gameModeInput,
    customVarsInput,
    video.modTime,
    undefined,
    selectedContentType || autoResolvedType,
  );
  const isTitleMismatch = Boolean(
    video.youtubeId &&
      video.remoteYouTubeTitle &&
      expectedTitle &&
      video.remoteYouTubeTitle !== expectedTitle,
  );

  const renderMetadataForm = () => (
    <>
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1.5 flex-1 min-w-[140px]">
          <label className="text-xs font-medium text-text-primary">
            Game Profile
          </label>
          <select
            className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] px-3 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring appearance-none cursor-pointer"
            value={
              Object.keys(gameProfiles).includes(tagInput)
                ? tagInput
                : ""
            }
            onChange={(e) => {
              const tag = e.target.value;
              if (tag) handleTagChange(tag);
              else handleTagChange("");
            }}
            disabled={savingInfo}
          >
            <option value="">Singleplayer</option>
            {Object.keys(gameProfiles).map((pTag) => (
              <option key={pTag} value={pTag}>
                {pTag}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5 flex-1 min-w-[140px]">
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary">
              <Gamepad2
                size={iconSizes.metadata}
                className="text-text-secondary shrink-0"
                aria-hidden="true"
              />
              <span>Game Tag</span>
            </label>
            {Boolean(video.game?.trim()) && (
              <Tooltip label="Remove game tag from this video">
                <button
                  type="button"
                  onClick={handleClearTag}
                  disabled={savingInfo}
                  className="text-xs text-text-secondary hover:text-destructive transition-colors duration-150 motion-reduce:transition-none cursor-pointer disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                >
                  Remove tag
                </button>
              </Tooltip>
            )}
          </div>
          <div
            className={`flex-1 ${Object.keys(gameProfiles).includes(tagInput) ? "opacity-50 pointer-events-none" : ""}`}
          >
            <TagInput
              value={tagInput}
              onChange={handleTagChange}
              onEnter={handleSaveInfo}
              disabled={Object.keys(gameProfiles).includes(tagInput)}
            />
          </div>
        </div>
        {activeProfile?.type === "multiplayer" ? (
          <>
            {extractOrderedInputVars(activeProfile.titleTemplate).map(
              (cv) => {
                if (cv === "event") {
                  return (
                    <div
                      key="event"
                      className="flex flex-col gap-1.5 flex-1 min-w-[140px]"
                    >
                      <label className="text-xs font-medium text-text-primary">
                        Title
                      </label>
                      <FieldInput
                        fieldKey="event"
                        className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] px-3 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                        value={eventInput}
                        onChange={handleEventChange}
                        onEnter={handleSaveInfo}
                        placeholder="Highlight..."
                      />
                    </div>
                  );
                } else if (cv === "gamemode") {
                  return (
                    <div
                      key="gamemode"
                      className="flex flex-col gap-1.5 flex-1 min-w-[140px]"
                    >
                      <label className="text-xs font-medium text-text-primary">
                        Game Mode
                      </label>
                      {activeProfile.modes &&
                      activeProfile.modes.length > 0 ? (
                        <select
                          className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] px-3 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring appearance-none cursor-pointer"
                          value={gameModeInput}
                          onChange={(e) =>
                            handleGameModeChange(e.target.value)
                          }
                        >
                          <option value="">Mode...</option>
                          {activeProfile.modes.map((m: string) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] px-3 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                          value={gameModeInput}
                          onChange={(e) =>
                            handleGameModeChange(e.target.value)
                          }
                          placeholder="Mode..."
                        />
                      )}
                    </div>
                  );
                } else {
                  return (
                    <div
                      key={cv}
                      className="flex flex-col gap-1.5 flex-1 min-w-[140px]"
                    >
                      <label className="text-xs font-medium text-text-primary capitalize">
                        {cv}
                      </label>
                      <FieldInput
                        fieldKey={cv}
                        className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] px-3 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                        value={customVarsInput[cv] || ""}
                        onChange={(val) =>
                          handleCustomVarChange(cv, val)
                        }
                        onEnter={handleSaveInfo}
                        placeholder={`${cv.charAt(0).toUpperCase() + cv.slice(1)}...`}
                      />
                    </div>
                  );
                }
              },
            )}
          </>
        ) : (
          effectiveContentType === "clip" ? (
            <div className="flex flex-col gap-1.5 flex-1 min-w-[140px]">
              <label className="text-xs font-medium text-text-primary">
                Clip Title
              </label>
              <FieldInput
                fieldKey="event"
                className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] px-3 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                value={eventInput}
                onChange={handleEventChange}
                onEnter={handleSaveInfo}
                placeholder="Clip name..."
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 w-32 shrink-0">
              <label className="text-xs font-medium text-text-primary">
                Episode #
              </label>
              <div className="flex items-center">
                <button
                  type="button"
                  aria-label="Decrease episode"
                  disabled={currentEpisodeNum <= 1}
                  onClick={() => handleStepEpisode(-1)}
                  className="h-9 px-2.5 bg-elevated border border-r-0 border-border-subtle rounded-l-[6px] text-text-primary hover:bg-card hover:border-border-medium disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-elevated transition-colors duration-150 motion-reduce:transition-none flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:z-10 select-none"
                >
                  <Minus size={iconSizes.metadata} aria-hidden="true" />
                </button>
                <input
                  type="number"
                  min={1}
                  className="w-full min-w-0 h-9 bg-elevated border border-border-subtle rounded-none px-1 text-sm tabular-nums text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus:z-10 focus-visible:ring-2 focus-visible:ring-ring text-center"
                  value={episodeInput}
                  onChange={(e) => handleEpisodeChange(e.target.value)}
                  placeholder="—"
                />
                <button
                  type="button"
                  aria-label="Increase episode"
                  onClick={() => handleStepEpisode(1)}
                  className="h-9 px-2.5 bg-elevated border border-l-0 border-border-subtle rounded-r-[6px] text-text-primary hover:bg-card hover:border-border-medium transition-colors duration-150 motion-reduce:transition-none flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:z-10 select-none"
                >
                  <Plus size={iconSizes.metadata} aria-hidden="true" />
                </button>
              </div>
            </div>
          )
        )}

        <ContentTypeToggle
          selectedContentType={selectedContentType}
          autoResolvedType={autoResolvedType}
          onChange={handleContentTypeToggle}
        />
      </div>

      <div className="flex gap-3">
        <div className="flex flex-col gap-1.5 flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <label className="text-xs font-medium text-text-primary">
                YouTube Title
              </label>
              {isTitleMismatch && onFixTitleMismatch && (
                <Tooltip
                  label={`Remote YouTube title differs: "${video.remoteYouTubeTitle}". Click to review and update.`}
                >
                  <button
                    type="button"
                    onClick={onFixTitleMismatch}
                    aria-label="Fix title mismatch"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-xs font-medium bg-warning/15 text-warning hover:bg-warning/20 border border-warning/30 hover:border-warning/50 transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <AlertCircle size={iconSizes.metadata} aria-hidden="true" />
                    <span>Mismatch</span>
                  </button>
                </Tooltip>
              )}
            </div>
            <span
              className={`text-xs tabular-nums transition-colors duration-150 motion-reduce:transition-none shrink-0 ${
                (ytTitle || "").length >= 100
                  ? "text-accent font-medium"
                  : "text-text-muted"
              }`}
            >
              {(ytTitle || "").length}/100
            </span>
          </div>
          <input
            type="text"
            className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] px-3 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring"
            value={ytTitle}
            onChange={(e) => {
              const val = e.target.value;
              setYtTitle(val);
              // Auto-sync Episode # when user types "— N" at end of title
              const epMatch = extractEpisodeFromTitle(val);
              if (epMatch > 0 && !(activeProfile?.type === "multiplayer"))
                setEpisodeInput(epMatch);
            }}
            maxLength={100}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-medium text-text-primary">
            Description
          </label>
          {defaultVideoDescription && !video.youtubeId && (
            <button
              type="button"
              onClick={() => {
                setDescription(defaultVideoDescription);
                setHasExplicitDescriptionOverride(true);
              }}
              className="text-xs font-medium text-accent hover:text-accent-hover transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
            >
              Apply default
            </button>
          )}
        </div>
        <textarea
          className="w-full bg-elevated border border-border-subtle rounded-[6px] px-3 py-2 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring resize-y min-h-[68px]"
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            setHasExplicitDescriptionOverride(true);
          }}
          placeholder={
            defaultVideoDescription
              ? "Enter description or apply default template..."
              : "Optional description..."
          }
          rows={2}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-text-primary">
          Privacy
        </label>
        <div className="flex gap-2">
          {(["public", "unlisted", "private"] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={privacy === p}
              className={`flex-1 h-9 rounded-[6px] text-xs font-medium transition-colors duration-150 motion-reduce:transition-none border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                privacy === p
                  ? "bg-accent/15 border-accent text-accent"
                  : "bg-elevated border-border-subtle text-text-primary hover:border-border-medium hover:bg-card"
              }`}
              onClick={() => {
                setPrivacy(p);
                setHasExplicitPrivacyOverride(true);
              }}
            >
              {p.charAt(0).toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5 relative">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <label className="text-xs font-medium text-text-primary">
              Playlist
            </label>
            {video.playlistTitle && (
              <span className="inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-[5px] text-xs font-medium bg-info/15 text-info border border-info/30">
                <ListVideo
                  size={iconSizes.metadata}
                  className="shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">Linked: {video.playlistTitle}</span>
              </span>
            )}
          </div>
          <button
            type="button"
            className="text-xs font-medium text-info hover:text-info/80 transition-colors duration-150 motion-reduce:transition-none bg-transparent border-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm shrink-0"
            onClick={() => {
              setIsCreatingPlaylist(!isCreatingPlaylist);
              setPlaylistCreateError("");
            }}
          >
            {isCreatingPlaylist ? "Cancel" : "New Playlist"}
          </button>
        </div>

        {isCreatingPlaylist ? (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <input
                className="flex-1 h-9 bg-elevated border border-border-subtle rounded-[6px] px-3 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                type="text"
                value={newPlaylistTitle}
                onChange={(e) => setNewPlaylistTitle(e.target.value)}
                placeholder="Playlist name..."
                autoFocus
                disabled={isCreatingPlaylistLoading}
                onKeyDown={(e) =>
                  e.key === "Enter" && handleCreatePlaylist()
                }
              />
              <button
                type="button"
                className="btn btn-primary h-9 px-4 motion-reduce:transition-none"
                onClick={handleCreatePlaylist}
                disabled={
                  !newPlaylistTitle.trim() ||
                  isCreatingPlaylistLoading
                }
              >
                {isCreatingPlaylistLoading ? (
                  <div className="w-4 h-4 border-2 border-accent-foreground/30 border-t-accent-foreground rounded-full animate-spin" />
                ) : (
                  "Create"
                )}
              </button>
            </div>
            <span className="text-xs text-text-secondary">
              Existing playlist with same name will be reused.
            </span>
            {playlistCreateError && (
              <span className="text-xs text-destructive">
                {playlistCreateError}
              </span>
            )}
          </div>
        ) : (
          <div className="relative">
            <input
              className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] pl-9 pr-9 text-sm text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus:border-accent focus:bg-card focus-visible:ring-2 focus-visible:ring-ring"
              type="text"
              value={playlistSearch}
              onChange={(e) => {
                setPlaylistSearch(e.target.value);
                setIsPlaylistDropdownOpen(true);
                if (!e.target.value) setPlaylistId("");
              }}
              onFocus={() => setIsPlaylistDropdownOpen(true)}
              placeholder={
                playlistId
                  ? playlists.find((p) => p.id === playlistId)?.title
                  : "Select playlist..."
              }
            />
            <div className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none">
              <Search size={iconSizes.action} aria-hidden="true" />
            </div>
            {playlistId && (
              <Tooltip label="Clear playlist">
                <button
                  type="button"
                  aria-label="Clear playlist"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-[5px] text-text-secondary hover:bg-card hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setPlaylistId("");
                    setPlaylistSearch("");
                  }}
                >
                  <X size={iconSizes.metadata} aria-hidden="true" />
                </button>
              </Tooltip>
            )}

            {isPlaylistDropdownOpen && (
              <div className="absolute left-0 right-0 bottom-full mb-2 bg-elevated border border-border-subtle rounded-md shadow-sm z-50 max-h-60 overflow-y-auto custom-scrollbar">
                {playlists
                  .filter((p) =>
                    p.title
                      .toLowerCase()
                      .includes(playlistSearch.toLowerCase()),
                  )
                  .map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      className={`w-full text-left px-3 py-2.5 transition-colors duration-150 motion-reduce:transition-none flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:bg-card ${
                        playlistId === p.id
                          ? "bg-accent/15 text-text-primary"
                          : "text-text-primary hover:bg-card"
                      }`}
                      onClick={() => {
                        setPlaylistId(p.id);
                        setPlaylistSearch(p.title);
                        setIsPlaylistDropdownOpen(false);
                      }}
                    >
                      <span className="text-xs font-medium truncate flex-1">
                        {p.title}
                      </span>
                      {playlistId === p.id && (
                        <Check
                          size={iconSizes.metadata}
                          className="text-accent shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  ))}
              </div>
            )}
            {isPlaylistDropdownOpen && (
              <div
                className="fixed inset-0 z-40"
                onClick={() => setIsPlaylistDropdownOpen(false)}
              />
            )}
          </div>
        )}
      </div>

      <YouTubeThumbnailPicker
        videoPath={video.path}
        gameTag={tagInput}
        episodeNumber={resolveVideoEpisode(
          episodeInput,
          video.episode,
          ytTitle,
        )}
        tagThumbnailConfig={tagPlaylistConfigs[tagInput]?.thumbnail_config}
        onThumbnailReady={(path) => setCustomThumbnailPath(path)}
        youtubeId={video.youtubeId}
        onYouTubeUpdated={() => onTagSaved?.()}
        onOpenTagSettings={() => {
          pendingSaveAfterTagModalRef.current = false;
          tagSavedDuringModalRef.current = false;
          setPendingTagForModal(tagInput);
        }}
      />
    </>
  );

  const renderStatusFeedback = () => (
    <>
      {ytUpdateError && (
        <div
          role="alert"
          className="flex items-start gap-2 p-2.5 bg-destructive/15 border border-destructive/30 rounded-[6px]"
        >
          <AlertCircle
            size={iconSizes.action}
            className="text-destructive shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span
            className="text-xs text-destructive leading-snug flex-1 break-words"
            title={ytUpdateError}
          >
            Saved locally. YouTube update failed:{" "}
            {ytUpdateError.replace(/^Error: /, "")}
          </span>
          <Tooltip label="Dismiss error">
            <button
              type="button"
              aria-label="Dismiss YouTube error"
              className="text-destructive/80 hover:text-destructive shrink-0 p-0.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setYtUpdateError(null)}
            >
              <X size={iconSizes.metadata} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      )}
      {infoSaved && !ytUpdateError && (
        <div
          role="status"
          className="flex items-center gap-2 p-2.5 bg-success/15 border border-success/30 rounded-[6px]"
        >
          <Check
            size={iconSizes.action}
            className="text-success shrink-0"
            aria-hidden="true"
          />
          <span className="text-xs text-success font-medium">
            {video.youtubeId
              ? "Saved locally and updated on YouTube"
              : "Saved locally"}
          </span>
        </div>
      )}
    </>
  );

  const renderDeleteControl = (compact: boolean) =>
    confirmDelete ? (
      <div
        role="alertdialog"
        aria-label="Confirm local file deletion"
        className={`flex flex-col gap-2 p-2.5 bg-destructive/10 border border-destructive/30 rounded-[6px] ${
          compact ? "w-full sm:w-auto sm:max-w-md" : "w-full"
        }`}
      >
        <div className="flex items-start gap-2 text-xs text-text-primary">
          <AlertCircle
            size={iconSizes.metadata}
            className="text-destructive shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="min-w-0 flex flex-col gap-0.5">
            <span className="font-medium break-all">
              Delete local file: {video.name}
            </span>
            <span className="text-text-secondary">
              Local file only. Any uploaded YouTube video is not affected.
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-secondary btn-sm flex-1 motion-reduce:transition-none"
            onClick={() => setConfirmDelete(false)}
            disabled={deleting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-sm flex-1 bg-destructive text-base hover:bg-destructive/90 border-destructive motion-reduce:transition-none"
            onClick={handleDelete}
            disabled={deleting}
          >
            <Trash2 size={iconSizes.metadata} aria-hidden="true" />
            <span>{deleting ? "Deleting..." : "Confirm Delete"}</span>
          </button>
        </div>
      </div>
    ) : (
      <button
        type="button"
        className={`btn btn-danger motion-reduce:transition-none ${compact ? "h-9 px-4" : "w-full h-9"}`}
        onClick={handleDelete}
        disabled={deleting}
      >
        <Trash2 size={iconSizes.action} aria-hidden="true" />
        <span>Delete local file</span>
      </button>
    );

  const mediaContent = (
    <>
      {!deleting ? (
        <LocalVideoPlayer
          videoRef={videoRef}
          src={src}
          videoKey={videoKey}
          progressKey={video.path}
          title={video.name}
          playbackRate={playbackRate}
          loop={autoRepeatEnabled}
          clipMode={clipMode || editMode}
          isWide={isWide}
          onEnded={handleVideoEnded}
          onDurationChange={setVideoDuration}
          onLog={LogFrontendEvent}
        />
      ) : (
        <div className="text-sm text-text-secondary">Deleting...</div>
      )}
      {capturedFramePreview && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-black/80 z-30 animate-fadeIn"
          onClick={() => setCapturedFramePreview(null)}
          title="Click anywhere to dismiss"
        >
          <div
            className="flex flex-col items-center gap-2 p-3 bg-elevated border border-border-subtle rounded-md max-w-xs text-center shadow-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={capturedFramePreview}
              alt="Captured frame thumbnail"
              className="max-h-[160px] w-auto rounded-sm border border-border-subtle"
            />
            <span className="text-xs text-success font-medium">
              Frame captured as thumbnail
            </span>
            <button
              type="button"
              onClick={() => setCapturedFramePreview(null)}
              className="text-xs text-text-secondary hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm px-2 py-0.5"
            >
              Click to dismiss
            </button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <div
      className={`flex h-full w-full min-w-0 overflow-hidden bg-base ${isWide ? "flex-row" : "flex-col"}`}
    >
      {editMode ? (
        <VideoEditPanel
          path={video.path}
          durationMs={Math.round(knownDurationSec * 1000)}
          videoRef={videoRef}
          onClose={exitEditMode}
          onDirtyChange={handleEditDirtyChange}
          onReleaseMedia={handleReleaseMedia}
          onReloadMedia={handleReloadMedia}
          mediaSlot={mediaContent}
        />
      ) : (
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Video */}
        <div className="flex-1 relative bg-black flex items-center justify-center overflow-hidden min-h-[200px] min-w-0 w-full">
          {mediaContent}
        </div>

        {/* Clip notification / error banners */}
        {clipSaveSuccess && (
          <div
            role="status"
            className="bg-success/15 border-b border-success/30 px-4 py-2 text-xs text-success flex items-center justify-between gap-2 animate-fadeIn shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Check size={iconSizes.action} className="shrink-0" aria-hidden="true" />
              <span className="truncate">Clip created successfully! ({clipSaveSuccess})</span>
            </div>
            <Tooltip label="Dismiss message">
              <button
                type="button"
                aria-label="Dismiss clip success message"
                onClick={() => setClipSaveSuccess(null)}
                className="text-success/80 hover:text-success p-0.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
              >
                <X size={iconSizes.metadata} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        )}
        {clipSaveError && (
          <div
            role="alert"
            className="bg-destructive/15 border-b border-destructive/30 px-4 py-2 text-xs text-destructive flex items-center justify-between gap-2 animate-fadeIn shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle size={iconSizes.action} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{clipSaveError}</span>
            </div>
            <Tooltip label="Dismiss error">
              <button
                type="button"
                aria-label="Dismiss clip error message"
                onClick={() => setClipSaveError(null)}
                className="text-destructive/80 hover:text-destructive p-0.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
              >
                <X size={iconSizes.metadata} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        )}

        {/* Clip Timeline Selector or Navigation Bar */}
        {clipMode ? (
          <ClipTimelineSelector
            videoRef={videoRef}
            videoName={video.name}
            duration={videoDuration}
            anchorTime={clipAnchorTime}
            defaultTitle={computeDefaultClipTitle(video.name, tagInput.trim() || video.game?.trim())}
            isSaving={clipSaving}
            onClipSave={handleClipSave}
            onCancel={exitClipMode}
          />
        ) : (
          /* Nav */
          <div
            className={`flex items-center gap-3 px-4 py-2.5 bg-base border-t border-border-subtle shrink-0 z-10 relative w-full min-w-0 max-w-full ${
              isWide ? "justify-center" : "justify-between"
            }`}
          >
          {/* Left: File Info (Only for standard mode) */}
          {!isWide && (
            <div className="flex-1 flex items-center gap-2 min-w-0 overflow-hidden">
              <span
                className="font-medium text-xs text-text-primary truncate"
                title={video.path}
              >
                {video.name}
              </span>
              <span className="text-text-secondary shrink-0 text-xs" aria-hidden="true">-</span>
              <span className="text-text-secondary text-xs tabular-nums shrink-0">
                {formatSize(video.size)}
              </span>
              <Tooltip label="Open file folder">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm h-7 w-7 p-0 shrink-0 motion-reduce:transition-none"
                  onClick={handleOpenFolder}
                  aria-label="Open file folder"
                >
                  <FolderOpen size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          )}

          {/* Center: Controls */}
          <div className="flex items-center gap-1.5 flex-wrap justify-center min-w-0 max-w-full">
            {/* Keyboard Shortcuts Help */}
            <div
              className="relative"
              onMouseEnter={() => setShowShortcutsHelp(true)}
              onMouseLeave={() => setShowShortcutsHelp(false)}
            >
              <button
                type="button"
                className={`btn btn-sm h-8 w-8 p-0 motion-reduce:transition-none ${
                  showShortcutsHelp
                    ? "bg-card border-border-medium text-text-primary"
                    : "btn-ghost text-text-secondary hover:text-text-primary"
                }`}
                onClick={() => setShowShortcutsHelp((v) => !v)}
                aria-label="Keyboard shortcuts"
                aria-expanded={showShortcutsHelp}
              >
                <Keyboard size={iconSizes.navigation} aria-hidden="true" />
              </button>

              {showShortcutsHelp && (
                <div
                  className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 w-72 rounded-md bg-elevated border border-border-subtle shadow-sm p-3 text-text-primary z-50 pointer-events-auto"
                  role="tooltip"
                >
                  <div className="font-medium text-xs text-text-primary pb-2 mb-2 border-b border-border-subtle">
                    Keyboard shortcuts
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-text-secondary">Seek</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">←</kbd>
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">→</kbd>
                        <span className="text-text-secondary text-xs tabular-nums">5s</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-text-secondary">Fine seek</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">Alt</kbd>
                        <span className="text-text-secondary">+</span>
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">← / →</kbd>
                        <span className="text-text-secondary text-xs tabular-nums">1s</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-text-secondary">Seek 10s</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">J</kbd>
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">L</kbd>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-text-secondary">Next / Previous</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">Shift</kbd>
                        <span className="text-text-secondary">+</span>
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">← / →</kbd>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-text-secondary">Next / Previous</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">[</kbd>
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">]</kbd>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-text-secondary">Play / Pause</span>
                      <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">Space</kbd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-text-secondary">Mute / Unmute</span>
                      <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">M</kbd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-text-secondary">Playback speed</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">&lt;</kbd>
                        <span className="text-text-secondary">/</span>
                        <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">&gt;</kbd>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <Tooltip label="Playback speed (< / >)">
              <button
                type="button"
                aria-label="Playback speed"
                className={`btn btn-sm h-8 px-2.5 tabular-nums motion-reduce:transition-none ${
                  playbackRate !== 1
                    ? "bg-info/15 text-info border-info/30 hover:bg-info/25"
                    : "btn-ghost text-text-secondary hover:text-text-primary"
                }`}
                onClick={() => applyPlaybackRate(cyclePlaybackSpeed(playbackRate))}
              >
                {playbackRate}x
              </button>
            </Tooltip>

            <Tooltip label={autoRepeatEnabled ? "Auto-repeat is on" : "Turn on auto-repeat"}>
              <button
                type="button"
                aria-label="Auto-repeat"
                aria-pressed={autoRepeatEnabled}
                className={`btn btn-sm h-8 w-8 p-0 motion-reduce:transition-none ${
                  autoRepeatEnabled
                    ? "bg-info/15 text-info border-info/30 hover:bg-info/25"
                    : "btn-ghost text-text-secondary hover:text-text-primary"
                }`}
                onClick={() => {
                  setAutoRepeatEnabled(!autoRepeatEnabled);
                  if (!autoRepeatEnabled) setAutoPlayEnabled(false); // mutually exclusive
                }}
              >
                <Repeat size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip label="Previous (Shift+←)">
              <button
                type="button"
                className="btn btn-ghost btn-sm h-8 px-3 gap-1.5 motion-reduce:transition-none"
                onClick={onPrev ?? undefined}
                disabled={!onPrev}
              >
                <SkipBack size={iconSizes.navigation} aria-hidden="true" />
                <span>Previous</span>
              </button>
            </Tooltip>
            <Tooltip label="Next (Shift+→)">
              <button
                type="button"
                className="btn btn-ghost btn-sm h-8 px-3 gap-1.5 motion-reduce:transition-none"
                onClick={onNext ?? undefined}
                disabled={!onNext}
              >
                <span>Next</span>
                <SkipForward size={iconSizes.navigation} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip label={autoPlayEnabled ? "Autoplay is on" : "Autoplay is off"}>
              <button
                type="button"
                role="switch"
                aria-checked={autoPlayEnabled}
                aria-label="Autoplay"
                className={`relative flex items-center h-[26px] w-[46px] rounded-full border transition-colors duration-150 motion-reduce:transition-none ml-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                  autoPlayEnabled
                    ? "bg-accent border-accent"
                    : "bg-elevated border-border-subtle hover:border-border-medium"
                }`}
                onClick={() => {
                  setAutoPlayEnabled(!autoPlayEnabled);
                  if (!autoPlayEnabled) setAutoRepeatEnabled(false);
                }}
              >
                <span
                  className={`absolute w-[18px] h-[18px] rounded-full flex items-center justify-center transition-transform duration-150 motion-reduce:transition-none ${
                    autoPlayEnabled
                      ? "translate-x-[23px] bg-base text-text-primary"
                      : "translate-x-[3px] bg-card text-text-secondary"
                  }`}
                >
                  <Play size={10} className="ml-[1px]" aria-hidden="true" />
                </span>
              </button>
            </Tooltip>
            <Tooltip label="Create a clip">
              <button
                type="button"
                className="btn btn-ghost btn-sm h-8 px-3 gap-1.5 ml-1 motion-reduce:transition-none"
                onClick={enterClipMode}
              >
                <Scissors size={iconSizes.action} aria-hidden="true" />
                <span>Clip</span>
              </button>
            </Tooltip>
            {knownDurationSec > 0 && (
              <Tooltip label="Edit recording timeline">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm h-8 px-3 gap-1.5 motion-reduce:transition-none"
                  onClick={enterEditMode}
                >
                  <SlidersHorizontal size={iconSizes.action} aria-hidden="true" />
                  <span>Edit</span>
                </button>
              </Tooltip>
            )}
            <Tooltip label="Capture current frame as thumbnail">
              <button
                type="button"
                className="btn btn-ghost btn-sm h-8 px-3 gap-1.5 motion-reduce:transition-none"
                onClick={handleCaptureFrame}
                disabled={isCapturingFrame}
                aria-label="Capture frame as thumbnail"
              >
                {isCapturingFrame ? (
                  <div className="w-4 h-4 border-2 border-text-secondary/30 border-t-text-primary rounded-full animate-spin" />
                ) : (
                  <Camera size={iconSizes.action} aria-hidden="true" />
                )}
                <span>Capture Frame</span>
              </button>
            </Tooltip>
          </div>

          {/* Right: Toggle (Only for standard mode) */}
          {!isWide && (
            <div className="flex-1 flex justify-end ml-2 shrink-0">
              <button
                type="button"
                className="btn btn-ghost btn-sm h-8 gap-1.5 motion-reduce:transition-none"
                onClick={() => setIsInfoExpanded(!isInfoExpanded)}
              >
                <span>{isInfoExpanded ? "Hide Details" : "Show Details"}</span>
                <ChevronDown
                  size={iconSizes.action}
                  className={`transition-transform duration-200 motion-reduce:transition-none ${
                    isInfoExpanded ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>
          )}
        </div>
      )}
      </div>
      )}

      {/* Info & Edit panel (hidden during Edit mode to avoid competing side inspectors) */}
      {!editMode && (isWide ? (
        <aside
          aria-label="Video metadata inspector"
          className={`bg-surface border-l border-border-subtle shrink-0 min-w-0 max-h-full overflow-hidden transition-[width] duration-200 motion-reduce:transition-none flex flex-col ${
            isInfoExpanded && !clipMode && !editMode
              ? "w-[clamp(300px,32%,460px)]"
              : "w-12 items-center py-3"
          }`}
        >
          {isInfoExpanded && !clipMode && !editMode ? (
            <div className="flex flex-col h-full w-full p-5 gap-5 text-text-primary min-w-0">
              {/* Panel Header (Sidebar mode) */}
              <div className="flex items-center gap-3 pb-3.5 border-b border-border-subtle shrink-0 min-w-0">
                <Tooltip label="Hide Details">
                  <button
                    type="button"
                    aria-label="Hide Details"
                    className="btn btn-ghost btn-sm h-8 w-8 p-0 shrink-0 motion-reduce:transition-none"
                    onClick={() => setIsInfoExpanded(false)}
                  >
                    <ChevronRight size={iconSizes.navigation} aria-hidden="true" />
                  </button>
                </Tooltip>
                <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                  <span
                    className="font-medium text-sm text-text-primary truncate"
                    title={video.path}
                  >
                    {video.name}
                  </span>
                  <span className="text-text-secondary shrink-0 text-xs" aria-hidden="true">-</span>
                  <span className="text-text-secondary text-xs tabular-nums shrink-0">
                    {formatSize(video.size)}
                  </span>
                  <Tooltip label="Open file folder">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm h-7 w-7 p-0 shrink-0 motion-reduce:transition-none"
                      onClick={handleOpenFolder}
                      aria-label="Open file folder"
                    >
                      <FolderOpen size={iconSizes.metadata} aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              </div>

              {/* Form Content - Scrollable Middle */}
              <div className="flex-1 flex flex-col gap-5 overflow-y-auto min-h-0 pr-1.5 custom-scrollbar">
                {renderMetadataForm()}
              </div>

              {/* Upload & Save actions - Fixed Bottom */}
              <div className="flex flex-col items-stretch gap-3 shrink-0 pt-3.5 border-t border-border-subtle">
                {renderDeleteControl(false)}

                <div className="flex flex-col gap-2.5">
                  {renderStatusFeedback()}

                  <button
                    type="button"
                    className={`btn w-full h-9 motion-reduce:transition-none ${
                      infoSaved
                        ? "btn-success"
                        : isDirty
                          ? "btn-primary"
                          : "btn-secondary"
                    }`}
                    onClick={handleSaveInfo}
                    disabled={savingInfo || (!isDirty && !infoSaved)}
                  >
                    {infoSaved
                      ? video.youtubeId
                        ? "Updated!"
                        : "Saved!"
                      : savingInfo
                        ? video.youtubeId
                          ? "Updating..."
                          : "Saving..."
                        : "Save Info"}
                  </button>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-secondary flex-1 h-9 min-w-[110px] motion-reduce:transition-none"
                      onClick={handleAddToQueue}
                      disabled={isQueueLocked}
                    >
                      {addToQueueLabel}
                    </button>
                    {video.youtubeId && (
                      <a
                        href={`https://youtu.be/${video.youtubeId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-ghost h-9 px-3 gap-1.5 shrink-0 motion-reduce:transition-none"
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <path d="M21.58 7.19c-.23-.86-.91-1.54-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42c-.86.23-1.54.91-1.77 1.77C2 8.75 2 12 2 12s0 3.25.42 4.81c.23.86.91 1.54 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42c.86-.23 1.54-.91 1.77-1.77C22 15.25 22 12 22 12s0-3.25-.42-4.81zM10 15V9l5.2 3-5.2 3z" />
                        </svg>
                        <span>View on YT</span>
                      </a>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary flex-1 h-9 min-w-[110px] motion-reduce:transition-none"
                      onClick={handleUploadNow}
                      disabled={uploading || isQueueLocked || !ytTitle.trim()}
                    >
                      {video.youtubeId ? "Re-upload" : "Upload Now"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <Tooltip label="Show Details">
              <button
                type="button"
                aria-label="Show Details"
                className="btn btn-ghost btn-sm h-8 w-8 p-0 motion-reduce:transition-none"
                onClick={() => setIsInfoExpanded(true)}
              >
                <ChevronLeft size={iconSizes.navigation} aria-hidden="true" />
              </button>
            </Tooltip>
          )}
        </aside>
      ) : (
        // Standard View Bottom Panel (< 1280px)
        isInfoExpanded && !clipMode && !editMode && (
          <aside
            aria-label="Video metadata inspector"
            className="bg-surface border-t border-border-subtle p-5 overflow-y-auto max-h-[42vh] shrink-0 flex flex-col gap-5 text-text-primary custom-scrollbar"
          >
            <div className="flex flex-col gap-4">
              {renderMetadataForm()}
            </div>

            {renderStatusFeedback()}

            <div className="h-px bg-border-subtle w-full" />

            <div className="flex flex-wrap items-center justify-between gap-3">
              {renderDeleteControl(true)}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={`btn h-9 px-4 motion-reduce:transition-none ${
                    infoSaved
                      ? "btn-success"
                      : isDirty
                        ? "btn-primary"
                        : "btn-secondary"
                  }`}
                  onClick={handleSaveInfo}
                  disabled={savingInfo || (!isDirty && !infoSaved)}
                >
                  {infoSaved
                    ? video.youtubeId
                      ? "Updated!"
                      : "Saved!"
                    : savingInfo
                      ? video.youtubeId
                        ? "Updating..."
                        : "Saving..."
                      : "Save Info"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary h-9 px-4 motion-reduce:transition-none"
                  onClick={handleAddToQueue}
                  disabled={isQueueLocked}
                >
                  {addToQueueLabel}
                </button>
                {video.youtubeId && (
                  <a
                    href={`https://youtu.be/${video.youtubeId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-ghost h-9 px-4 gap-1.5 motion-reduce:transition-none"
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M21.58 7.19c-.23-.86-.91-1.54-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42c-.86.23-1.54.91-1.77 1.77C2 8.75 2 12 2 12s0 3.25.42 4.81c.23.86.91 1.54 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42c.86-.23 1.54-.91 1.77-1.77C22 15.25 22 12 22 12s0-3.25-.42-4.81zM10 15V9l5.2 3-5.2 3z" />
                    </svg>
                    <span>View on YT</span>
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-primary h-9 px-4 motion-reduce:transition-none"
                  onClick={handleUploadNow}
                  disabled={uploading || isQueueLocked || !ytTitle.trim()}
                >
                  {video.youtubeId ? "Re-upload" : "Upload Now"}
                </button>
              </div>
            </div>
          </aside>
        )
      ))}

      {pendingTagForModal && (
        <TagPlaylistModal
          tag={pendingTagForModal}
          onClose={() => {
            setPendingTagForModal(null);
            if (pendingSaveAfterTagModalRef.current) {
              const shouldSave = tagSavedDuringModalRef.current;
              pendingSaveAfterTagModalRef.current = false;
              tagSavedDuringModalRef.current = false;
              if (shouldSave) {
                performSaveInfo(true);
              }
            }
          }}
          onSaved={() => {
            tagSavedDuringModalRef.current = true;
            LoadConfig()
              .then((cfg) => {
                setGameProfiles(cfg.game_profiles || {});
                setTagPlaylists(cfg.tag_playlists || {});
                setTagPlaylistConfigs(
                  parseTagPlaylistConfigs(
                    cfg.tag_playlist_configs,
                    cfg.tag_playlists,
                  ),
                );
              })
              .catch(() => {});
          }}
        />
      )}
    </div>
  );
}
