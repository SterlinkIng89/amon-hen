import { FC, useState, useMemo, useEffect, useRef } from "react";
import { AlertCircle, ListVideo, Search, X } from "lucide-react";
import { Tooltip } from "../../ui/Tooltip";
import { usePlaylistCatalog, compareVideoChronology } from "../../../hooks/usePlaylistCatalog";
import {
  useBatchThumbnailUpdate,
  BatchThumbnailInputItem,
} from "../../../hooks/useBatchThumbnailUpdate";
import { useThumbnailAssets } from "../../../hooks/useThumbnailAssets";
import { useThumbnailAutosave } from "../../../hooks/useThumbnailAutosave";
import { useThumbnailVariants } from "../../../hooks/useThumbnailVariants";
import { PlaylistCatalogRow } from "./PlaylistCatalogRow";
import { useAppStore } from "../../../store/useAppStore";
import {
  getPlaylistBatchStatus,
  summarizeThumbnailBatchItems,
} from "../../../utils/batchStatus";
import { PlaylistEpisodeTable } from "./PlaylistEpisodeTable";
import { PlaylistNormalizerTable } from "./PlaylistNormalizerTable";
import { DuplicateEpisodeDialog } from "./DuplicateEpisodeDialog";
import { YouTubeTitleUpdateModal } from "./YouTubeTitleUpdateModal";
import { BatchThumbnailProgress } from "./BatchThumbnailProgress";
import { BatchDescriptionProgress } from "./BatchDescriptionProgress";
import { SteamGameSelectorModal } from "./SteamGameSelectorModal";
import { ThumbnailVariantPicker } from "./ThumbnailVariantPicker";
import {
  GetAllGameTags,
  GetCustomThumbnail,
  GetSteamAppID,
  LoadConfig,
  SaveCustomThumbnail,
} from "../../../../wailsjs/go/backend/App";
import { backend } from "../../../../wailsjs/go/models";
import { BatchItem, GameProfile, TagThumbnailConfig, YTVideo } from "../../../types";
import {
  getTagTemplatePreviewKey,
  getTagTemplateVariantPreviewKey,
} from "../../../utils/tagConfigParser";
import { renderTagThumbnailDataUrl } from "../../../utils/thumbnailRender";
import TagThumbnailConfigSection, {
  SgdbPreviewAssets,
} from "../../ui/TagThumbnailConfigSection";
import ThumbnailCanvasEditor from "../../ui/ThumbnailCanvasEditor";
import { ThumbnailRects, ThumbnailElementId } from "../../../utils/thumbnailGenerator";
import { getTagBadgeStyle } from "../../../utils/tagColors";

const DEFAULT_TAG_THUMB_CONFIG: TagThumbnailConfig = {
  enabled: true,
  source_type: "steam",
  steam_asset_type: "header",
  episode_position: "bottom-left",
  episode_format: "pad2",
  font_color: "#ffffff",
};

export interface PlaylistCatalogPanelProps {
  readonly onOpenVideoInPlayer?: (
    playlistId: string,
    video: YTVideo,
    gameTag: string,
  ) => void;
  readonly refreshTrigger?: number;
}

export const PlaylistCatalogPanel: FC<PlaylistCatalogPanelProps> = ({
  onOpenVideoInPlayer,
  refreshTrigger = 0,
}) => {
  const {
    playlists,
    isLoadingPlaylists,
    loadError,
    loadPlaylists,
    selectedPlaylistId,
    draft,
    isLoadingDraft,
    draftError,
    selectPlaylist,
    reloadDraft,
    updateVideoThumbnail,
    updateVideoDescription,
    updatePlaylistTemplatePreview,
    editedTag,
    setEditedTag,
    editedKind,
    setEditedKind,
    isClipPlaylist,
    editedEpisodes,
    setEpisode,
    reorderDuplicate,
    hasConflicts,
    canApply,
    isApplying,
    applyError,
    applySuccess,
    applyCatalog,
    syncVideoFromTitle,
    syncAllFromTitle,
    mismatchCount,
    chronologyIssueIds,
    autoNumberByDate,
    isUpdatingTitles,
    titleUpdateError,
    previewTitleUpdates,
    applyTitleUpdates,
    applySingleTitleUpdate,
  } = usePlaylistCatalog();

  const [searchQuery, setSearchQuery] = useState("");
  const [filterUnlinkedOnly, setFilterUnlinkedOnly] = useState(false);
  const [updateLocal, setUpdateLocal] = useState(true);
  const [matchedSteamAppId, setMatchedSteamAppId] = useState<string | null>(null);
  const [showSteamSelector, setShowSteamSelector] = useState(false);
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const [selectedVideoIds, setSelectedVideoIds] = useState<Set<string>>(new Set());
  const [previewVideoId, setPreviewVideoId] = useState<string | null>(null);
  const [resolvingEpisode, setResolvingEpisode] = useState<number | null>(null);
  const [catalogMode, setCatalogMode] = useState<"episodes" | "normalize">("episodes");
  const [gameProfiles, setGameProfiles] = useState<Record<string, GameProfile>>({});
  const [recentFieldValues, setRecentFieldValues] = useState<Record<string, string[]>>({});

  const duplicateEpisodes = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const ep of Object.values(editedEpisodes)) {
      if (ep > 0) {
        counts[ep] = (counts[ep] || 0) + 1;
      }
    }
    return Object.keys(counts)
      .map(Number)
      .filter((ep) => counts[ep] > 1)
      .sort((a, b) => a - b);
  }, [editedEpisodes]);

  const firstDuplicateEpisode = duplicateEpisodes[0] ?? null;

  const resolvingVideos = useMemo(() => {
    if (resolvingEpisode === null || !draft?.videos) return [];
    return draft.videos
      .filter((v) => (editedEpisodes[v.videoId] ?? (v.episode > 0 ? v.episode : 0)) === resolvingEpisode)
      .sort(compareVideoChronology);
  }, [resolvingEpisode, draft?.videos, editedEpisodes]);

  const resolvingShiftedCount = useMemo(() => {
    if (resolvingEpisode === null || !draft?.videos) return 0;
    return draft.videos.filter(
      (v) => (editedEpisodes[v.videoId] ?? (v.episode > 0 ? v.episode : 0)) > resolvingEpisode
    ).length;
  }, [resolvingEpisode, draft?.videos, editedEpisodes]);

  const [isTitleModalOpen, setIsTitleModalOpen] = useState(false);
  const [titleChanges, setTitleChanges] = useState<backend.CatalogTitleChange[]>([]);
  const [isLoadingTitlePreview, setIsLoadingTitlePreview] = useState(false);
  const [titleUpdateResult, setTitleUpdateResult] = useState<backend.CatalogTitleUpdateResult | null>(null);
  const [singleTitleTarget, setSingleTitleTarget] = useState<{ videoId: string; newTitle: string } | null>(null);

  const handleOpenTitleModal = async () => {
    setSingleTitleTarget(null);
    setIsTitleModalOpen(true);
    setIsLoadingTitlePreview(true);
    setTitleUpdateResult(null);
    const changes = await previewTitleUpdates();
    setTitleChanges(changes);
    setIsLoadingTitlePreview(false);
  };

  const handleFixTitleMismatch = (vid: backend.CatalogVideoDraft) => {
    if (!vid.localTitle) return;
    const change = backend.CatalogTitleChange.createFrom({
      videoId: vid.videoId,
      oldTitle: vid.title,
      newTitle: vid.localTitle,
      oldEpisode: vid.titleEpisode || 0,
      newEpisode: vid.episode || 0,
    });
    setSingleTitleTarget({ videoId: vid.videoId, newTitle: vid.localTitle });
    setTitleChanges([change]);
    setTitleUpdateResult(null);
    setIsLoadingTitlePreview(false);
    setIsTitleModalOpen(true);
  };

  const handleConfirmTitleUpdates = async () => {
    if (singleTitleTarget) {
      const res = await applySingleTitleUpdate(
        singleTitleTarget.videoId,
        singleTitleTarget.newTitle
      );
      if (res) {
        setTitleUpdateResult(res);
      }
      return;
    }
    const res = await applyTitleUpdates();
    if (res) {
      setTitleUpdateResult(res);
    }
  };

  // Reset video selection, preview, resolving modal, and title modal when selected playlist changes
  useEffect(() => {
    setSelectedVideoIds(new Set());
    setPreviewVideoId(null);
    setResolvingEpisode(null);
    setIsTitleModalOpen(false);
    setTitleUpdateResult(null);
    setSingleTitleTarget(null);
  }, [selectedPlaylistId]);

  // Fetch known game tags and normalizer config
  useEffect(() => {
    let active = true;
    void GetAllGameTags()
      .then((tags) => {
        if (active && Array.isArray(tags)) {
          setKnownTags(tags);
        }
      })
      .catch(() => {
        if (active) setKnownTags([]);
      });
    void LoadConfig()
      .then((cfg) => {
        if (!active || !cfg) return;
        if (cfg.game_profiles) {
          setGameProfiles(cfg.game_profiles);
        }
        if (cfg.recent_field_values) {
          setRecentFieldValues(cfg.recent_field_values);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Tag thumbnail configuration state
  const [thumbConfig, setThumbConfig] = useState<TagThumbnailConfig>(
    DEFAULT_TAG_THUMB_CONFIG
  );
  const [showTemplateEditor, setShowTemplateEditor] = useState(true);
  const [editorRects, setEditorRects] = useState<ThumbnailRects>({});
  const [studioSelectedElement, setStudioSelectedElement] = useState<ThumbnailElementId | null>(null);
  const [sgdbPreviewAssets, setSgdbPreviewAssets] = useState<SgdbPreviewAssets | null>(null);

  // Check Steam App ID when editedTag changes
  useEffect(() => {
    let active = true;
    if (!editedTag.trim()) {
      setMatchedSteamAppId(null);
      return;
    }
    void Promise.resolve(GetSteamAppID(editedTag.trim()))
      .then((appId) => {
        if (active) {
          setMatchedSteamAppId(appId && appId !== "NOT_FOUND" && appId !== "0" && appId !== "" ? appId : null);
        }
      })
      .catch(() => {
        if (active) setMatchedSteamAppId(null);
      });
    return () => {
      active = false;
    };
  }, [editedTag]);

  // Load thumbnail variants for the edited tag
  const trimmedEditedTag = editedTag.trim();
  const {
    variants,
    activeVariant,
    activeVariantId,
    loadedTag: loadedVariantsTag,
    isLoading: isLoadingVariants,
    error: variantsError,
    reload: reloadVariants,
    createVariant,
    saveVariant,
    duplicateVariant,
    renameVariant,
    deleteVariant,
    activateVariant,
  } = useThumbnailVariants(trimmedEditedTag);

  const [variantPreviewUrls, setVariantPreviewUrls] = useState<Record<string, string>>({});
  const variantPreviewTagRef = useRef<string>("");
  const loadedPreviewIdsRef = useRef<Set<string>>(new Set());

  const activeVariantIdRef = useRef<string | null>(activeVariantId);
  activeVariantIdRef.current = activeVariantId;
  const hydratedRef = useRef<{ tag: string; variantId: string | null } | null>(null);
  const [loadedThumbScope, setLoadedThumbScope] = useState<string | null>(null);
  const currentThumbScope = trimmedEditedTag
    ? `${trimmedEditedTag}::${activeVariantId ?? ""}`
    : "";

  // Load uncached preview thumbnails for variants of the current tag
  useEffect(() => {
    if (!trimmedEditedTag || loadedVariantsTag !== trimmedEditedTag) {
      variantPreviewTagRef.current = "";
      loadedPreviewIdsRef.current.clear();
      setVariantPreviewUrls({});
      return;
    }

    const isTagSwitch = variantPreviewTagRef.current !== trimmedEditedTag;
    if (isTagSwitch) {
      variantPreviewTagRef.current = trimmedEditedTag;
      loadedPreviewIdsRef.current.clear();
      setVariantPreviewUrls({});
    }

    const missingVariants = variants.filter(
      (variant) => !loadedPreviewIdsRef.current.has(variant.id)
    );
    if (missingVariants.length === 0) return;

    for (const variant of missingVariants) {
      loadedPreviewIdsRef.current.add(variant.id);
    }

    let cancelled = false;
    void Promise.all(
      missingVariants.map(async (variant) => {
        try {
          const url = await GetCustomThumbnail(
            getTagTemplateVariantPreviewKey(trimmedEditedTag, variant.id)
          );
          return [variant.id, typeof url === "string" ? url : ""] as const;
        } catch {
          return [variant.id, ""] as const;
        }
      })
    ).then((entries) => {
      if (cancelled || variantPreviewTagRef.current !== trimmedEditedTag) return;
      const updates: Record<string, string> = {};
      for (const [id, url] of entries) {
        if (url) {
          updates[id] = url;
        }
      }
      if (Object.keys(updates).length > 0) {
        setVariantPreviewUrls((prev) => (isTagSwitch ? updates : { ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [trimmedEditedTag, loadedVariantsTag, variants]);

  // Hydrate studio config from the active variant when tag or active variant changes
  useEffect(() => {
    if (!trimmedEditedTag || loadedVariantsTag !== trimmedEditedTag) {
      hydratedRef.current = null;
      setLoadedThumbScope(null);
      setThumbConfig(DEFAULT_TAG_THUMB_CONFIG);
      return;
    }

    const nextScope = `${trimmedEditedTag}::${activeVariantId ?? ""}`;
    const prev = hydratedRef.current;
    hydratedRef.current = { tag: trimmedEditedTag, variantId: activeVariantId };

    // Avoid overwriting in-flight edits when the first autosave assigns a variant ID.
    if (prev && prev.tag === trimmedEditedTag && !prev.variantId && activeVariantId) {
      setLoadedThumbScope(nextScope);
      return;
    }

    if (activeVariant) {
      setThumbConfig({
        ...activeVariant.config,
        enabled: true,
      });
    } else {
      setThumbConfig(DEFAULT_TAG_THUMB_CONFIG);
    }
    setLoadedThumbScope(nextScope);
  }, [trimmedEditedTag, loadedVariantsTag, activeVariantId, activeVariant]);

  const templateAssetsByTagRef = useRef<
    Map<
      string,
      {
        readonly baseImage: HTMLImageElement;
        readonly logoImage: HTMLImageElement | null;
        readonly gameTitle: string;
        readonly episodeNumber: number;
      }
    >
  >(new Map());

  const syncActiveTagPreview = async (
    targetTag: string,
    previewDataUrl: string
  ): Promise<void> => {
    if (previewDataUrl) {
      try {
        await SaveCustomThumbnail(getTagTemplatePreviewKey(targetTag), previewDataUrl);
      } catch (previewErr: unknown) {
        console.warn("[PlaylistCatalogPanel] Failed to save active tag template preview:", previewErr);
      }
    }
    updatePlaylistTemplatePreview(targetTag, previewDataUrl);
    void loadPlaylists();
  };

  const cacheVariantPreview = async (
    targetTag: string,
    variantId: string,
    targetConfig: TagThumbnailConfig,
    isActiveForTag: boolean,
    explicitPreviewUrl?: string
  ): Promise<void> => {
    let previewDataUrl = explicitPreviewUrl ?? "";
    if (!previewDataUrl) {
      const assets = templateAssetsByTagRef.current.get(targetTag);
      if (assets?.baseImage) {
        try {
          previewDataUrl = renderTagThumbnailDataUrl({
            baseImage: assets.baseImage,
            logoImage: assets.logoImage,
            gameTitle: assets.gameTitle,
            episodeNumber: assets.episodeNumber,
            config: targetConfig,
          });
        } catch (renderErr: unknown) {
          console.warn("[PlaylistCatalogPanel] Failed to render tag template preview:", renderErr);
        }
      }
    }

    if (previewDataUrl) {
      try {
        await SaveCustomThumbnail(
          getTagTemplateVariantPreviewKey(targetTag, variantId),
          previewDataUrl
        );
      } catch (renderErr: unknown) {
        console.warn("[PlaylistCatalogPanel] Failed to save variant template preview:", renderErr);
      }
      if (variantPreviewTagRef.current === targetTag) {
        loadedPreviewIdsRef.current.add(variantId);
        setVariantPreviewUrls((prev) => ({ ...prev, [variantId]: previewDataUrl }));
      }
    }

    if (isActiveForTag) {
      await syncActiveTagPreview(targetTag, previewDataUrl);
    }
  };

  const saveThumbnailTemplate = async (
    targetTag: string,
    targetConfig: TagThumbnailConfig,
    targetVariantId?: string | null
  ): Promise<void> => {
    const saved = await saveVariant(targetVariantId ?? "", targetConfig, targetTag);
    const isActiveForTag =
      targetTag !== trimmedEditedTag ||
      !activeVariantIdRef.current ||
      !targetVariantId ||
      saved.id === activeVariantIdRef.current;

    await cacheVariantPreview(targetTag, saved.id, targetConfig, isActiveForTag);
  };

  const handleSelectVariant = async (variantId: string): Promise<void> => {
    if (!trimmedEditedTag || variantId === activeVariantId) return;
    const activated = await activateVariant(variantId);
    const cachedUrl = variantPreviewUrls[variantId];
    if (cachedUrl) {
      await syncActiveTagPreview(trimmedEditedTag, cachedUrl);
      return;
    }
    await cacheVariantPreview(trimmedEditedTag, activated.id, activated.config, true);
  };

  const handleCreateVariant = async (): Promise<void> => {
    if (!trimmedEditedTag) return;
    const created = await createVariant({ ...thumbConfig, enabled: true });
    await cacheVariantPreview(trimmedEditedTag, created.id, created.config, true);
  };

  const handleDuplicateVariant = async (variantId: string): Promise<void> => {
    if (!trimmedEditedTag) return;
    const dup = await duplicateVariant(variantId);
    await activateVariant(dup.id);
    await cacheVariantPreview(
      trimmedEditedTag,
      dup.id,
      dup.config,
      true,
      variantPreviewUrls[variantId]
    );
  };

  const handleDeleteVariant = async (variantId: string): Promise<void> => {
    await deleteVariant(variantId);
    loadedPreviewIdsRef.current.delete(variantId);
    setVariantPreviewUrls((prev) => {
      if (!(variantId in prev)) return prev;
      const next = { ...prev };
      delete next[variantId];
      return next;
    });
  };

  const { status: autosaveStatus, retry: retryAutosave } = useThumbnailAutosave({
    tag: trimmedEditedTag,
    variantId: activeVariantId,
    config: thumbConfig,
    enabled:
      Boolean(trimmedEditedTag) &&
      loadedVariantsTag === trimmedEditedTag &&
      loadedThumbScope === currentThumbScope,
    onSave: saveThumbnailTemplate,
  });

  // Sample episode for thumbnail preview (previewVideoId or defaults to first video's episode or 1)
  const sampleEpisode = useMemo(() => {
    if (!draft?.videos || draft.videos.length === 0) return 1;
    if (previewVideoId) {
      const previewVid = draft.videos.find((v) => v.videoId === previewVideoId);
      if (previewVid) {
        return editedEpisodes[previewVid.videoId] ?? previewVid.episode ?? 1;
      }
    }
    const firstVid = draft.videos[0];
    return editedEpisodes[firstVid.videoId] ?? firstVid.episode ?? 1;
  }, [draft?.videos, editedEpisodes, previewVideoId]);

  // Load preview assets for the current tag and thumbnail configuration
  const {
    baseImage,
    logoImage,
    gameTitle,
    steamAssets,
    loadingAssets: isLoadingAssets,
    customImageError,
  } = useThumbnailAssets(trimmedEditedTag, thumbConfig, matchedSteamAppId);

  useEffect(() => {
    if (trimmedEditedTag && !isLoadingAssets && baseImage) {
      templateAssetsByTagRef.current.set(trimmedEditedTag, {
        baseImage,
        logoImage,
        gameTitle,
        episodeNumber: sampleEpisode,
      });
    }
  }, [trimmedEditedTag, isLoadingAssets, baseImage, logoImage, gameTitle, sampleEpisode]);

  // Filtered playlists
  const filteredPlaylists = useMemo(() => {
    return playlists.filter((pl) => {
      if (filterUnlinkedOnly && pl.linked) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return pl.title.toLowerCase().includes(q) || pl.tag.toLowerCase().includes(q);
      }
      return true;
    });
  }, [playlists, filterUnlinkedOnly, searchQuery]);

  // Prepare batch items for thumbnail updates with localFile and thumbnailUpdatedAt
  const batchItems: BatchThumbnailInputItem[] = useMemo(() => {
    if (!draft?.videos) return [];
    return draft.videos.map((vid) => {
      const ep = editedEpisodes[vid.videoId] ?? (vid.episode > 0 ? vid.episode : 0);
      return {
        videoId: vid.videoId,
        episode: ep,
        cacheKey: `${vid.videoId}_${ep}`,
        localFile: vid.localFile,
        thumbnailUpdatedAt: vid.thumbnailUpdatedAt,
        thumbnailEpisode: vid.thumbnailEpisode,
      };
    });
  }, [draft?.videos, editedEpisodes]);

  const { thumbnailBatches, descriptionBatches } = useAppStore();
  const isMountedRef = useRef(true);
  const selectedPlaylistIdRef = useRef(selectedPlaylistId);
  selectedPlaylistIdRef.current = selectedPlaylistId;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const activeBatchPlaylistId = selectedPlaylistId ?? "";

  const {
    items: currentBatchItems,
    running: isBatchProcessing,
    isAssetsReady,
    start: startBatch,
    startSelected,
    startUnsynced,
    updateSingle,
    cancel: cancelBatch,
    retryFailed,
    estimatedQuota,
  } = useBatchThumbnailUpdate({
    playlistId: activeBatchPlaylistId,
    tag: editedTag.trim(),
    config: thumbConfig,
    items: batchItems,
    onVideoUpdated: (videoId, newThumbUrl, episode) => {
      if (isMountedRef.current && selectedPlaylistIdRef.current === activeBatchPlaylistId) {
        updateVideoThumbnail(videoId, newThumbUrl, undefined, episode);
      }
    },
    onCompleted: () => {
      if (isMountedRef.current) {
        void loadPlaylists();
        if (selectedPlaylistIdRef.current === activeBatchPlaylistId) {
          void reloadDraft();
        }
      }
    },
  });

  const isBatchDone = useMemo(() => {
    return (
      !isBatchProcessing &&
      currentBatchItems.length > 0 &&
      currentBatchItems.some((i) => Boolean(i?.status && i.status !== "pending"))
    );
  }, [isBatchProcessing, currentBatchItems]);

  const batchProgress = useMemo(
    () => summarizeThumbnailBatchItems(currentBatchItems),
    [currentBatchItems]
  );

  // Resolve VOD and Clip playlist IDs for 1:1 playlist cover generator
  const isCurrentVod = editedKind === "vod";
  const isCurrentClip = editedKind === "clip";
  const tagVodPlaylist = playlists.find(
    (p) => p.tag === editedTag.trim() && p.kind === "vod"
  );
  const tagClipPlaylist = playlists.find(
    (p) => p.tag === editedTag.trim() && p.kind === "clip"
  );
  const vodPlaylistId = isCurrentVod ? draft?.playlistId : tagVodPlaylist?.playlistId;
  const clipPlaylistId = isCurrentClip ? draft?.playlistId : tagClipPlaylist?.playlistId;

  const isTagDivergent = Boolean(
    draft &&
    editedTag.trim() &&
    (draft.tag ? draft.tag.toLowerCase() !== editedTag.trim().toLowerCase() : true) &&
    !draft.title.toLowerCase().includes(editedTag.trim().toLowerCase())
  );

  const saveDisabledReason = useMemo(() => {
    if (isApplying) return "Saving changes...";
    if (!editedTag.trim()) return "Enter a game tag to save";
    if (hasConflicts) return "Resolve duplicate or invalid episode numbers to save";
    if (chronologyIssueIds.size > 0) return "Resolve chronological order violations to save";
    if ((draft?.videos?.length ?? 0) === 0) return "No videos to save";
    return null;
  }, [isApplying, editedTag, hasConflicts, chronologyIssueIds.size, draft?.videos?.length]);

  return (
    <div className="flex h-full w-full min-w-0 bg-base overflow-hidden">
      {/* Master List Pane (Sidebar) */}
      <aside
        aria-label="Playlist catalog"
        className="w-[300px] xl:w-[320px] 2xl:w-[350px] shrink-0 border-r border-border-subtle flex flex-col bg-surface z-10"
      >
        <div className="p-3 border-b border-border-subtle bg-surface space-y-2.5">
          <div className="relative group">
            <Search
              size={14}
              aria-hidden="true"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-secondary group-focus-within:text-accent transition-colors duration-150 motion-reduce:transition-none pointer-events-none"
            />
            <input
              type="text"
              aria-label="Search playlists"
              placeholder="Search playlists..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-8 bg-elevated border border-border-subtle rounded-[6px] pl-8 pr-8 text-xs text-text-primary placeholder:text-text-muted outline-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring transition-[color,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none"
            />
            {searchQuery && (
              <Tooltip label="Clear search">
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-[4px] text-text-secondary hover:text-text-primary hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-150 motion-reduce:transition-none cursor-pointer"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </Tooltip>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-pressed={filterUnlinkedOnly}
              onClick={() => setFilterUnlinkedOnly(!filterUnlinkedOnly)}
              className={`btn btn-sm ${
                filterUnlinkedOnly
                  ? "bg-accent/15 text-accent border-accent/40 hover:bg-accent/20"
                  : "btn-secondary text-text-secondary"
              }`}
            >
              Unlinked only
            </button>
            <span
              aria-live="polite"
              className="text-text-secondary text-xs font-mono tabular-nums whitespace-nowrap"
            >
              {filteredPlaylists.length} of {playlists.length}
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5 custom-scrollbar">
          {isLoadingPlaylists && playlists.length === 0 && (
            <div role="status" aria-label="Loading playlists" className="space-y-1.5 p-0.5">
              <span className="sr-only">Loading playlists...</span>
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-3 p-2.5 rounded-lg border border-border-subtle bg-elevated/40 animate-pulse motion-reduce:animate-none"
                >
                  <div className="w-14 aspect-video rounded-md bg-card shrink-0" />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="h-3 w-3/4 rounded bg-card" />
                    <div className="h-3 w-1/3 rounded bg-card" />
                  </div>
                </div>
              ))}
            </div>
          )}
          {loadError && (
            <div
              role="alert"
              className="m-1 p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive space-y-2.5"
            >
              <div className="flex items-start gap-2">
                <AlertCircle size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
                <span className="break-words leading-relaxed">{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadPlaylists()}
                className="btn btn-sm btn-secondary w-full"
              >
                Retry
              </button>
            </div>
          )}
          {!isLoadingPlaylists && !loadError && playlists.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 px-4 text-center text-text-secondary space-y-2">
              <ListVideo size={20} aria-hidden="true" className="text-text-secondary" />
              <p className="text-xs font-medium text-text-primary">No playlists found.</p>
              <p className="text-xs text-text-secondary">
                Sync your YouTube channel to populate the catalog.
              </p>
            </div>
          )}
          {!isLoadingPlaylists &&
            !loadError &&
            playlists.length > 0 &&
            filteredPlaylists.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center text-text-secondary space-y-2.5">
                <Search size={20} aria-hidden="true" className="text-text-secondary" />
                <p className="text-xs font-medium text-text-primary">
                  No playlists match the current filters.
                </p>
                <p className="text-xs text-text-secondary">
                  {filterUnlinkedOnly && searchQuery.trim()
                    ? "Try adjusting your search or showing linked playlists."
                    : filterUnlinkedOnly
                      ? "All playlists are currently linked."
                      : `No results for "${searchQuery.trim()}".`}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setFilterUnlinkedOnly(false);
                  }}
                  className="btn btn-sm btn-secondary"
                >
                  Clear filters
                </button>
              </div>
            )}
          {filteredPlaylists.map((pl, idx) => {
            const pId = pl.playlistId || `pl-${idx}`;
            return (
              <PlaylistCatalogRow
                key={pId}
                playlist={pl}
                isSelected={selectedPlaylistId === pId}
                batchStatus={getPlaylistBatchStatus(thumbnailBatches[pId], descriptionBatches[pId])}
                onSelect={() => {
                  void selectPlaylist(pId);
                }}
              />
            );
          })}
        </div>
      </aside>

      {/* Detail Pane */}
      <div className="flex-1 min-w-0 flex flex-col overflow-y-auto overflow-x-hidden bg-base custom-scrollbar">
        {!selectedPlaylistId && (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-text-muted">
            <div className="w-12 h-12 rounded-full bg-elevated/50 flex items-center justify-center mb-3 text-text-muted">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
            </div>
            <p className="font-semibold text-text-primary text-sm">Select a playlist to map game tag and episodes</p>
            <p className="text-xs text-text-secondary mt-1 max-w-sm">
              Link YouTube playlists with game artwork from Steam and maintain consistent episode numbering between YouTube and your local library.
            </p>
          </div>
        )}

        {selectedPlaylistId && isLoadingDraft && (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="w-6 h-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {selectedPlaylistId && draftError && (
          <div className="flex-1 flex items-center justify-center p-8 text-xs text-red-400">
            {draftError}
          </div>
        )}

        {selectedPlaylistId && !isLoadingDraft && draft && (
          <div className="desktop-frame py-5 min-w-0 w-full space-y-5">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-subtle pb-4 min-w-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-text-primary break-words">{draft.title}</h3>
                <p className="text-xs text-text-secondary mt-0.5 tabular-nums">
                  {draft.videoCount} {draft.videoCount === 1 ? "video" : "videos"} in playlist
                </p>
              </div>
              <div className="flex items-center gap-3 flex-wrap shrink-0">
                <div className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-elevated/60 p-0.5">
                  <button
                    type="button"
                    aria-pressed={catalogMode === "episodes"}
                    onClick={() => setCatalogMode("episodes")}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      catalogMode === "episodes"
                        ? "bg-surface text-text-primary shadow-xs"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    Episodes &amp; Thumbnails
                  </button>
                  <button
                    type="button"
                    aria-pressed={catalogMode === "normalize"}
                    onClick={() => setCatalogMode("normalize")}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      catalogMode === "normalize"
                        ? "bg-surface text-text-primary shadow-xs"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    Normalize Titles
                  </button>
                </div>
                {draft.linked ? (
                  <span
                    className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium border"
                    style={getTagBadgeStyle(draft.tag)}
                  >
                    Linked to {draft.tag}
                  </span>
                ) : (
                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-surface text-text-muted border border-border-subtle">
                    Unlinked
                  </span>
                )}
              </div>
            </div>

            {catalogMode === "normalize" ? (
              <PlaylistNormalizerTable
                playlistId={selectedPlaylistId}
                defaultGameTag={editedTag}
                gameProfiles={gameProfiles}
                recentFieldValues={recentFieldValues}
                refreshTrigger={refreshTrigger}
                onWatchVideo={(video, gameTag) => {
                  onOpenVideoInPlayer?.(selectedPlaylistId, video, gameTag);
                }}
              />
            ) : (
            <div
              data-testid="catalog-split-layout"
              className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_clamp(480px,32vw,680px)] ultra:grid-cols-[minmax(0,1fr)_clamp(640px,32vw,1040px)] gap-6 items-start min-w-0"
            >
              {/* Left Column: Metadata & Episode Mapping */}
              <div
                data-testid="catalog-table-pane"
                className="min-w-0 space-y-4"
              >
                {/* Game Tag Mapping */}
                <div className="bg-surface border border-border-subtle rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-text-primary">Game Tag Mapping</h4>
                    <div className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-elevated/60 p-0.5" role="group" aria-label="Playlist Type">
                      <button
                        type="button"
                        aria-pressed={editedKind === "vod"}
                        onClick={() => setEditedKind("vod")}
                        disabled={isBatchProcessing}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          editedKind === "vod"
                            ? "bg-surface text-text-primary shadow-xs"
                            : "text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        VODs (Numbered)
                      </button>
                      <button
                        type="button"
                        aria-pressed={editedKind === "clip"}
                        onClick={() => setEditedKind("clip")}
                        disabled={isBatchProcessing}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          editedKind === "clip"
                            ? "bg-surface text-text-primary shadow-xs"
                            : "text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        Clips (No numbering)
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                    <div className="w-full sm:w-72">
                      <input
                        type="text"
                        list="catalog-known-tags"
                        value={editedTag}
                        onChange={(e) => setEditedTag(e.target.value)}
                        placeholder="Enter game tag (e.g. control)"
                        className="w-full bg-elevated/60 border border-border-subtle rounded-lg px-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors font-mono"
                      />
                      <datalist id="catalog-known-tags">
                        {knownTags.map((tag) => (
                          <option key={tag} value={tag} />
                        ))}
                      </datalist>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {matchedSteamAppId ? (
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-500/10 text-blue-400 border border-blue-500/20 max-w-xs sm:max-w-md truncate">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" className="shrink-0">
                            <path d="M12 2a10 10 0 0 0-10 10c0 4.42 2.87 8.17 6.84 9.5l2.6-3.77A3.48 3.48 0 0 1 11 16.5c0-.98.4-1.87 1.05-2.51L10.3 11.2A5.5 5.5 0 0 1 12 11c3.04 0 5.5 2.46 5.5 5.5 0 2.22-1.32 4.13-3.21 4.97l2.67 3.87A10 10 0 0 0 22 12a10 10 0 0 0-10-10z" />
                          </svg>
                          <span className="truncate">
                            Steam matched: {steamAssets?.title ? `${steamAssets.title} (AppID ${matchedSteamAppId})` : `AppID ${matchedSteamAppId}`}
                          </span>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-elevated/50 text-text-secondary border border-border-subtle">
                          No Steam match found
                        </span>
                      )}
                      {editedTag.trim() && (
                        <button
                          type="button"
                          onClick={() => setShowSteamSelector(true)}
                          className="px-2.5 py-1 rounded-lg text-xs font-medium bg-elevated/60 text-text-secondary hover:text-text-primary hover:bg-elevated border border-border-subtle transition-colors cursor-pointer flex items-center gap-1"
                          title="Search or change Steam game binding"
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                          </svg>
                          <span>Change</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {isTagDivergent && (
                    <div className="flex items-center gap-2 p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-300">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                        <circle cx="12" cy="12" r="10" />
                        <line x1="12" y1="8" x2="12" y2="12" />
                        <line x1="12" y1="16" x2="12.01" y2="16" />
                      </svg>
                      <span>
                        Note: You are editing the tag for playlist &quot;{draft?.title}&quot;. Videos in the table below belong to &quot;{draft?.title}&quot;.
                      </span>
                    </div>
                  )}
                </div>

                {/* Episode Mapping Table */}
                <div className="space-y-3">
                  <div>
                    <h4 className="text-xs font-semibold text-text-primary">
                      {isClipPlaylist ? "Playlist Videos" : "Episode Mapping"}
                    </h4>
                    <p className="text-[11px] text-text-secondary mt-0.5">
                      {isClipPlaylist
                        ? "Select rows for thumbnail updates or preview in the template studio."
                        : "Verify episode numbering, select rows for thumbnail updates, or preview in the template studio."}
                    </p>
                  </div>

                  {!isClipPlaylist && hasConflicts && (
                    <div className="p-3 text-xs bg-fire-dim text-red-400 border border-border-fire rounded-xl flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                          <circle cx="12" cy="12" r="10" />
                          <line x1="12" y1="8" x2="12" y2="12" />
                          <line x1="12" y1="16" x2="12.01" y2="16" />
                        </svg>
                        <span>
                          Please resolve duplicate or invalid episode numbers before saving to database.
                        </span>
                      </div>
                      {firstDuplicateEpisode !== null && (
                        <button
                          type="button"
                          onClick={() => setResolvingEpisode(firstDuplicateEpisode)}
                          disabled={isBatchProcessing}
                          className="px-2.5 py-1 rounded bg-fire-dim hover:bg-fire/20 border border-border-fire text-[11px] font-semibold text-red-300 transition-colors cursor-pointer"
                        >
                          Resolve duplicates (Ep {firstDuplicateEpisode})
                        </button>
                      )}
                    </div>
                  )}

                  {!isClipPlaylist && !hasConflicts && chronologyIssueIds.size > 0 && (
                    <div className="p-3 text-xs bg-amber-500/10 text-amber-300 border border-amber-500/20 rounded-xl flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-amber-400">
                          <circle cx="12" cy="12" r="10" />
                          <line x1="12" y1="8" x2="12" y2="12" />
                          <line x1="12" y1="16" x2="12.01" y2="16" />
                        </svg>
                        <span>
                          Chronological order violations detected ({chronologyIssueIds.size} videos out of order). Episodes must strictly increase with release date.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={autoNumberByDate}
                        disabled={isBatchProcessing}
                        className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-[11px] font-semibold text-amber-200 transition-colors cursor-pointer"
                      >
                        Auto-number by date
                      </button>
                    </div>
                  )}

                  <PlaylistEpisodeTable
                    videos={draft.videos || []}
                    episodes={editedEpisodes}
                    onEpisodeChange={setEpisode}
                    batchItems={currentBatchItems}
                    selectedVideoIds={selectedVideoIds}
                    onSelectionChange={setSelectedVideoIds}
                    previewVideoId={previewVideoId}
                    onSelectPreviewVideo={setPreviewVideoId}
                    onUpdateSingleVideo={updateSingle}
                    isBatchRunning={isBatchProcessing}
                    isAssetsReady={isAssetsReady}
                    onSyncVideoFromTitle={syncVideoFromTitle}
                    onSyncAllFromTitle={syncAllFromTitle}
                    chronologyIssueIds={chronologyIssueIds}
                    isClipPlaylist={isClipPlaylist}
                    onResolveDuplicate={setResolvingEpisode}
                    onFixTitleMismatch={handleFixTitleMismatch}
                  />

                  {resolvingEpisode !== null && (
                    <DuplicateEpisodeDialog
                      episode={resolvingEpisode}
                      videos={resolvingVideos}
                      shiftedCount={resolvingShiftedCount}
                      onConfirm={(orderedVideoIds) => {
                        reorderDuplicate(resolvingEpisode, orderedVideoIds);
                        setResolvingEpisode(null);
                      }}
                      onCancel={() => setResolvingEpisode(null)}
                    />
                  )}
                </div>

                {/* Save Actions */}
                <div className="bg-surface border border-border-subtle rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <label htmlFor="update-local-checkbox" className="flex items-center gap-2 text-xs text-text-secondary hover:text-text-primary cursor-pointer">
                    <input
                      type="checkbox"
                      id="update-local-checkbox"
                      checked={updateLocal}
                      onChange={(e) => setUpdateLocal(e.target.checked)}
                      className="rounded border-border-subtle text-accent focus:ring-accent bg-elevated"
                    />
                    {isClipPlaylist
                      ? "Sync game tag to matched local library videos"
                      : "Sync game tag and episode numbers to matched local library videos"}
                  </label>

                  <div className="flex flex-wrap items-center justify-end gap-3">
                    {applyError && (
                      <span className="text-xs text-red-400 font-medium">
                        {applyError}
                      </span>
                    )}
                    {applySuccess && (
                      <span className="text-xs text-emerald-400 font-medium">
                        Playlist saved &amp; linked!
                      </span>
                    )}
                    {saveDisabledReason && !applyError && !applySuccess && (
                      <span className="text-[11px] text-text-muted">
                        {saveDisabledReason}
                      </span>
                    )}

                    {mismatchCount > 0 && !hasConflicts && (
                      <button
                        type="button"
                        onClick={() => void handleOpenTitleModal()}
                        disabled={isApplying || isBatchProcessing || isUpdatingTitles}
                        title="Update video titles on YouTube to match assigned episodes (50 quota units per video)"
                        className="px-3 py-2 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 text-xs font-semibold text-blue-300 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {isUpdatingTitles ? "Updating titles..." : `Update YouTube titles (${mismatchCount})`}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void applyCatalog(updateLocal)}
                      disabled={!canApply || isApplying}
                      title={
                        saveDisabledReason ||
                        "Save game tag and episode numbers to database (does not upload thumbnails)"
                      }
                      className="btn btn-primary btn-sm px-4 py-2 font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {isApplying ? "Saving..." : "Save & link playlist"}
                    </button>
                  </div>
                </div>

                <YouTubeTitleUpdateModal
                  isOpen={isTitleModalOpen}
                  changes={titleChanges}
                  isLoadingPreview={isLoadingTitlePreview}
                  isApplying={isUpdatingTitles}
                  result={titleUpdateResult}
                  error={titleUpdateError}
                  title={singleTitleTarget ? "Correct video title" : undefined}
                  description={
                    singleTitleTarget
                      ? "Update video title on YouTube to match local recording date."
                      : undefined
                  }
                  confirmLabel={singleTitleTarget ? "Apply corrected title" : undefined}
                  onConfirm={() => void handleConfirmTitleUpdates()}
                  onClose={() => {
                    setIsTitleModalOpen(false);
                    setTitleUpdateResult(null);
                    setSingleTitleTarget(null);
                  }}
                />
              </div>

              {/* Right Column: Thumbnail Studio & Batch Execution */}
              <div
                data-testid="catalog-editor-pane"
                className="min-w-0 w-full 2xl:max-w-[680px] ultra:max-w-[1040px] space-y-4 2xl:sticky 2xl:top-4 2xl:max-h-[calc(100dvh-7rem)] 2xl:overflow-y-auto custom-scrollbar"
              >
                {/* Template Preview Card */}
                <div className="bg-surface border border-border-subtle rounded-xl p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <span className="text-xs font-semibold text-text-primary whitespace-nowrap">
                      Thumbnail Studio
                    </span>

                    <div className="flex flex-wrap items-center justify-end gap-2 min-w-0 ml-auto">
                      {autosaveStatus.state === "saving" && (
                        <span
                          role="status"
                          aria-live="polite"
                          className="text-xs text-text-secondary font-medium whitespace-nowrap"
                        >
                          Saving...
                        </span>
                      )}
                      {autosaveStatus.state === "saved" && (
                        <span
                          role="status"
                          aria-live="polite"
                          className="text-xs text-emerald-400 font-medium whitespace-nowrap"
                        >
                          Saved
                        </span>
                      )}
                      {autosaveStatus.state === "error" && (
                        <div
                          role="alert"
                          className="flex items-center gap-2 min-w-0 max-w-full"
                        >
                          <span
                            className="text-xs text-red-400 font-medium truncate"
                            title={autosaveStatus.message}
                          >
                            {autosaveStatus.message}
                          </span>
                          <button
                            type="button"
                            onClick={retryAutosave}
                            className="text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Retry
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowTemplateEditor((prev) => !prev)}
                        className="h-7 px-2.5 rounded border border-border-medium bg-card text-xs font-medium text-text-primary hover:bg-card-hover transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className={`transition-transform duration-200 ${showTemplateEditor ? "rotate-180" : ""}`}
                        >
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                        {showTemplateEditor ? "Hide editor" : "Customize"}
                      </button>
                    </div>
                  </div>

                  <ThumbnailCanvasEditor
                    config={thumbConfig}
                    baseImage={sgdbPreviewAssets?.baseImage ?? baseImage}
                    logoImage={sgdbPreviewAssets?.logoImage ?? logoImage}
                    gameTitle={gameTitle}
                    episodeNumber={sampleEpisode}
                    isLoading={isLoadingAssets}
                    emptyMessage={
                      thumbConfig.source_type === "custom" && customImageError
                        ? customImageError
                        : "No artwork loaded"
                    }
                    onConfigChange={(patch) =>
                      setThumbConfig((prev) => ({ ...prev, ...patch, enabled: true }))
                    }
                    onRenderRects={setEditorRects}
                    historyResetKey={editedTag.trim()}
                    selectedElement={studioSelectedElement}
                    onSelectElement={setStudioSelectedElement}
                  />

                  {/* Collapsible Template Editor */}
                  {showTemplateEditor && (
                    <div className="border-t border-border-subtle pt-4">
                      <TagThumbnailConfigSection
                        tag={editedTag.trim()}
                        value={thumbConfig}
                        onChange={setThumbConfig}
                        vodPlaylistId={vodPlaylistId}
                        clipPlaylistId={clipPlaylistId}
                        onPlaylistCoverUpdated={() => {
                          void loadPlaylists();
                        }}
                        hidePreviewCanvas={true}
                        elementRects={editorRects}
                        selectedElement={studioSelectedElement}
                        onSelectElement={setStudioSelectedElement}
                        steamAppId={matchedSteamAppId}
                        onPreviewAssetsChange={setSgdbPreviewAssets}
                        thumbnailAssets={{
                          steamAssets,
                          loadingAssets: isLoadingAssets,
                          baseImage,
                          logoImage,
                          gameTitle,
                          customImageError,
                        }}
                      />
                    </div>
                  )}

                  <div className="border-t border-border-subtle pt-4">
                    <ThumbnailVariantPicker
                      tag={trimmedEditedTag}
                      variants={variants}
                      activeVariantId={activeVariantId}
                      previewUrls={variantPreviewUrls}
                      isLoading={isLoadingVariants}
                      error={variantsError}
                      disabled={isBatchProcessing}
                      onSelect={handleSelectVariant}
                      onCreate={handleCreateVariant}
                      onDuplicate={handleDuplicateVariant}
                      onRename={renameVariant}
                      onDelete={handleDeleteVariant}
                      onRetry={() => void reloadVariants()}
                    />
                  </div>
                </div>

                {/* Batch Thumbnail Execution Progress */}
                <BatchThumbnailProgress
                  isProcessing={isBatchProcessing}
                  isDone={isBatchDone}
                  isAssetsReady={isAssetsReady}
                  items={currentBatchItems}
                  selectedVideoIds={selectedVideoIds}
                  progress={batchProgress}
                  quotaEstimate={estimatedQuota}
                  onStart={() => void startBatch()}
                  onStartSelected={() => void startSelected(Array.from(selectedVideoIds))}
                  onStartUnsynced={(max) => void startUnsynced(max)}
                  onCancel={cancelBatch}
                  onRetryFailed={() => void retryFailed()}
                />

                <BatchDescriptionProgress
                  playlistId={selectedPlaylistId ?? undefined}
                  videos={draft.videos}
                  selectedVideoIds={selectedVideoIds}
                  onVideoUpdated={updateVideoDescription}
                />
              </div>
            </div>
            )}
          </div>
        )}
      </div>

      <SteamGameSelectorModal
        isOpen={showSteamSelector}
        tag={editedTag.trim()}
        currentAppId={matchedSteamAppId}
        currentGameTitle={steamAssets?.title}
        onSelectAppId={(newAppId) => {
          setMatchedSteamAppId(newAppId);
        }}
        onClose={() => setShowSteamSelector(false)}
      />
    </div>
  );
};
