import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Gamepad2,
  Loader2,
} from "lucide-react";
import {
  GetChannelPlaylists,
  GetOrCreatePlaylist,
  SetTagPlaylist,
  SetTagPlaylistConfig,
  SetTagThumbnailConfig,
  LoadConfig,
  BackfillGameTagsFromPlaylists,
} from "../../../wailsjs/go/backend/App";
import { backend } from "../../../wailsjs/go/models";
import {
  YTPlaylist,
  PlaylistPrivacy,
  TagThumbnailConfig,
  GameArtworkConfig,
} from "../../types";
import { useAppStore } from "../../store/useAppStore";
import { parseTagPlaylistConfig } from "../../utils/tagConfigParser";
import { useThumbnailAssets } from "../../hooks/useThumbnailAssets";
import { useSteamAppBinding } from "../../hooks/useSteamAppBinding";
import { generateAndUploadPlaylistCover } from "../../utils/playlistCover";
import { Tooltip } from "./Tooltip";
import { TagPlaylistSlotCard } from "./TagPlaylistSlotCard";
import TagThumbnailConfigSection from "./TagThumbnailConfigSection";
import { TagGameArtworkDisclosure } from "./TagGameArtworkDisclosure";
import { SteamMatchBadge } from "./SteamMatchBadge";
import { SteamGameSelectorModal } from "../youtube/catalog/SteamGameSelectorModal";

export interface TagPlaylistEditorProps {
  readonly tag: string;
  readonly onSaved: () => void;
  readonly onCancel?: () => void;
  readonly showCancel?: boolean;
}

const createLocalPlaylistItem = (
  id: string,
  title: string,
  privacy: PlaylistPrivacy,
): YTPlaylist => ({
  id,
  title,
  description: "",
  videoCount: 0,
  thumbnailUrl: "",
  publishedAt: new Date().toISOString(),
  privacy,
  duplicateCount: 0,
});

export default function TagPlaylistEditor({
  tag,
  onSaved,
  onCancel,
  showCancel = false,
}: TagPlaylistEditorProps) {
  // Playlist State
  const [vodPlaylistId, setVodPlaylistId] = useState("");
  const [clipPlaylistId, setClipPlaylistId] = useState("");
  const [thumbConfig, setThumbConfig] = useState<
    TagThumbnailConfig | undefined
  >(undefined);
  const [artworkConfig, setArtworkConfig] = useState<
    GameArtworkConfig | undefined
  >(undefined);
  const [isBackfilling, setIsBackfilling] = useState(false);
  const [playlists, setPlaylists] = useState<YTPlaylist[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");
  const [thumbnailSaved, setThumbnailSaved] = useState(false);
  const thumbnailSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // VOD playlist section state
  const [selectedVodId, setSelectedVodId] = useState("");
  const [vodSearchQuery, setVodSearchQuery] = useState("");
  const [newVodTitle, setNewVodTitle] = useState(tag);
  const [vodPrivacy, setVodPrivacy] = useState<PlaylistPrivacy>("public");

  // Clip playlist section state
  const [selectedClipId, setSelectedClipId] = useState("");
  const [clipSearchQuery, setClipSearchQuery] = useState("");
  const [newClipTitle, setNewClipTitle] = useState(`${tag} Clips`);
  const [clipPrivacy, setClipPrivacy] = useState<PlaylistPrivacy>("public");

  // Cover generation & upload state
  const [applyCoverOnCreateVod, setApplyCoverOnCreateVod] = useState(true);
  const [applyCoverOnCreateClip, setApplyCoverOnCreateClip] = useState(true);
  const [updatingCoverType, setUpdatingCoverType] = useState<"vod" | "clip" | null>(null);
  const [coverMessage, setCoverMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [showSteamSelector, setShowSteamSelector] = useState(false);
  const {
    appId: steamAppId,
    isLoading: isSteamBindingLoading,
    setBound: setSteamAppBound,
  } = useSteamAppBinding(tag);
  const thumbnailAssets = useThumbnailAssets(
    tag,
    thumbConfig,
    isSteamBindingLoading ? undefined : steamAppId,
  );
  const { baseImage, logoImage, gameTitle } = thumbnailAssets;

  useEffect(() => {
    setNewVodTitle(tag);
    setNewClipTitle(`${tag} Clips`);
    setVodPrivacy("public");
    setClipPrivacy("public");
    setError("");
    setThumbnailSaved(false);
    if (thumbnailSavedTimerRef.current) {
      clearTimeout(thumbnailSavedTimerRef.current);
      thumbnailSavedTimerRef.current = null;
    }

    LoadConfig()
      .then((cfg) => {
        const parsed = parseTagPlaylistConfig(
          cfg.tag_playlist_configs?.[tag],
          cfg.tag_playlists?.[tag],
        );
        setVodPlaylistId(parsed.vod_playlist_id);
        setSelectedVodId(parsed.vod_playlist_id);
        setClipPlaylistId(parsed.clip_playlist_id);
        setSelectedClipId(parsed.clip_playlist_id);
        setThumbConfig(parsed.thumbnail_config);
        setArtworkConfig(parsed.artwork);
      })
      .catch(console.error);

    GetChannelPlaylists("recent")
      .then((res) => {
        setPlaylists(res || []);
        setIsLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setIsLoading(false);
      });
  }, [tag]);

  useEffect(() => {
    setThumbnailSaved(false);
  }, [thumbConfig]);

  useEffect(() => {
    return () => {
      if (thumbnailSavedTimerRef.current) {
        clearTimeout(thumbnailSavedTimerRef.current);
      }
    };
  }, []);

  const sortedPlaylists = useMemo(() => {
    return [...playlists].sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true }),
    );
  }, [playlists]);

  const filteredVodPlaylists = useMemo(() => {
    const query = vodSearchQuery.trim().toLowerCase();
    if (!query) return sortedPlaylists;
    return sortedPlaylists.filter((p) => p.title.toLowerCase().includes(query));
  }, [sortedPlaylists, vodSearchQuery]);

  const filteredClipPlaylists = useMemo(() => {
    const query = clipSearchQuery.trim().toLowerCase();
    if (!query) return sortedPlaylists;
    return sortedPlaylists.filter((p) => p.title.toLowerCase().includes(query));
  }, [sortedPlaylists, clipSearchQuery]);

  const currentVodPlaylist = playlists.find((p) => p.id === vodPlaylistId);
  const currentClipPlaylist = playlists.find((p) => p.id === clipPlaylistId);

  // Link / Create VOD Handlers
  const handleLinkVod = async () => {
    if (!selectedVodId) return;
    setIsCreating(true);
    setError("");
    try {
      setVodPlaylistId(selectedVodId);
      await SetTagPlaylistConfig(tag, selectedVodId, clipPlaylistId);
      await SetTagPlaylist(tag, selectedVodId);
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCreating(false);
    }
  };

  const uploadPlaylistCoverImage = async (targetId: string) => {
    const newThumbUrl = await generateAndUploadPlaylistCover({
      playlistId: targetId,
      baseImage,
      logoImage,
      gameTitle,
      config: thumbConfig,
    });
    setPlaylists((prev) =>
      prev.map((p) => (p.id === targetId ? { ...p, thumbnailUrl: newThumbUrl } : p))
    );
    return newThumbUrl;
  };

  const handleCreateAndLinkVod = async () => {
    if (!newVodTitle.trim()) return;
    setIsCreating(true);
    setError("");
    setCoverMessage(null);
    try {
      useAppStore.setState({ defaultPlaylistPrivacy: vodPrivacy });
      const id = await GetOrCreatePlaylist(newVodTitle.trim(), "", vodPrivacy);
      setPlaylists((prev) =>
        prev.some((p) => p.id === id)
          ? prev
          : [...prev, createLocalPlaylistItem(id, newVodTitle.trim(), vodPrivacy)],
      );
      setVodPlaylistId(id);
      setSelectedVodId(id);
      await SetTagPlaylistConfig(tag, id, clipPlaylistId);
      await SetTagPlaylist(tag, id);

      if (applyCoverOnCreateVod) {
        try {
          await uploadPlaylistCoverImage(id);
        } catch (coverErr) {
          console.error("Failed to auto-apply cover thumbnail to VOD playlist:", coverErr);
        }
      }

      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCreating(false);
    }
  };

  const handleUnlinkVod = async () => {
    setIsCreating(true);
    setError("");
    try {
      setVodPlaylistId("");
      setSelectedVodId("");
      await SetTagPlaylistConfig(tag, "", clipPlaylistId);
      await SetTagPlaylist(tag, "");
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCreating(false);
    }
  };

  // Link / Create Clip Handlers
  const handleLinkClip = async () => {
    if (!selectedClipId) return;
    setIsCreating(true);
    setError("");
    try {
      setClipPlaylistId(selectedClipId);
      await SetTagPlaylistConfig(tag, vodPlaylistId, selectedClipId);
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCreating(false);
    }
  };

  const handleCreateAndLinkClip = async () => {
    if (!newClipTitle.trim()) return;
    setIsCreating(true);
    setError("");
    setCoverMessage(null);
    try {
      useAppStore.setState({ defaultPlaylistPrivacy: clipPrivacy });
      const id = await GetOrCreatePlaylist(
        newClipTitle.trim(),
        "",
        clipPrivacy,
      );
      setPlaylists((prev) =>
        prev.some((p) => p.id === id)
          ? prev
          : [...prev, createLocalPlaylistItem(id, newClipTitle.trim(), clipPrivacy)],
      );
      setClipPlaylistId(id);
      setSelectedClipId(id);
      await SetTagPlaylistConfig(tag, vodPlaylistId, id);

      if (applyCoverOnCreateClip) {
        try {
          await uploadPlaylistCoverImage(id);
        } catch (coverErr) {
          console.error("Failed to auto-apply cover thumbnail to clip playlist:", coverErr);
        }
      }

      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCreating(false);
    }
  };

  const handleApplyCoverToLinked = async (type: "vod" | "clip", targetId: string) => {
    if (!targetId || updatingCoverType) return;
    setUpdatingCoverType(type);
    setCoverMessage(null);
    try {
      await uploadPlaylistCoverImage(targetId);
      setCoverMessage({
        type: "success",
        text: `Cover artwork uploaded to ${type === "vod" ? "VOD" : "Clips"} playlist!`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setCoverMessage({
        type: "error",
        text: msg.replace(/^Error:\s*/, ""),
      });
    } finally {
      setUpdatingCoverType(null);
    }
  };

  const handleUnlinkClip = async () => {
    setIsCreating(true);
    setError("");
    try {
      setClipPlaylistId("");
      setSelectedClipId("");
      await SetTagPlaylistConfig(tag, vodPlaylistId, "");
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCreating(false);
    }
  };

  // Thumbnail handler
  const handleSaveThumbnail = async () => {
    setIsCreating(true);
    setError("");
    try {
      if (thumbConfig) {
        await SetTagThumbnailConfig(
          tag,
          backend.TagThumbnailConfig.createFrom(thumbConfig),
        );
      }
      setThumbnailSaved(true);
      if (thumbnailSavedTimerRef.current) {
        clearTimeout(thumbnailSavedTimerRef.current);
      }
      thumbnailSavedTimerRef.current = setTimeout(() => {
        setThumbnailSaved(false);
      }, 2000);
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCreating(false);
    }
  };

  const handleSkip = async () => {
    try {
      await SetTagPlaylistConfig(tag, "none", "none");
      await SetTagPlaylist(tag, "none");
    } catch (e) {
      console.error(e);
    }
    onSaved();
    onCancel?.();
  };

  const handleBackfillTags = async () => {
    if (isBackfilling || typeof BackfillGameTagsFromPlaylists !== "function") return;
    setIsBackfilling(true);
    setCoverMessage(null);
    try {
      const updated = await BackfillGameTagsFromPlaylists();
      setCoverMessage({
        type: "success",
        text:
          updated > 0
            ? `Backfilled game tags on ${updated} video${updated === 1 ? "" : "s"} from linked playlists.`
            : "All videos already have matching game tags.",
      });
    } catch (err: unknown) {
      setCoverMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsBackfilling(false);
    }
  };

  const handleConfirm = async () => {
    setIsCreating(true);
    setError("");
    try {
      if (thumbConfig) {
        await SetTagThumbnailConfig(
          tag,
          backend.TagThumbnailConfig.createFrom(thumbConfig),
        );
      }
      onSaved();
      onCancel?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div
      className="w-full max-w-[1920px] mx-auto min-w-0 flex flex-col gap-6"
      aria-busy={isCreating || isBackfilling || isLoading}
    >
      {/* Top Tag Header & Skip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border-subtle">
        <div className="flex items-center gap-2 min-w-0">
          <Gamepad2 className="w-5 h-5 text-accent shrink-0" aria-hidden="true" />
          <h2 className="text-base font-bold text-text-primary m-0 flex items-center gap-1.5 min-w-0 truncate">
            <span className="shrink-0">Settings for</span>
            <span data-testid="editor-tag-name" className="text-accent truncate">
              "{tag}"
            </span>
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Tooltip label="Infer missing game tags on videos from linked playlists">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleBackfillTags}
              disabled={isCreating || isBackfilling}
            >
              {isBackfilling && (
                <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              )}
              <span>{isBackfilling ? "Backfilling..." : "Backfill Tags"}</span>
            </button>
          </Tooltip>
          <Tooltip label="Mark tag as having no playlist">
            <button
              type="button"
              className="btn btn-secondary btn-sm shrink-0 max-w-full"
              onClick={handleSkip}
              disabled={isCreating}
            >
              <Ban className="w-3.5 h-3.5 shrink-0 text-text-muted" aria-hidden="true" />
              <span className="truncate">No playlist for "{tag}" — don't ask again</span>
            </button>
          </Tooltip>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {coverMessage && (
        <div
          role={coverMessage.type === "error" ? "alert" : "status"}
          className={`flex items-start gap-2 text-xs px-3 py-2 rounded-md border ${
            coverMessage.type === "success"
              ? "bg-success/10 border-success/30 text-success"
              : "bg-destructive/10 border-destructive/30 text-destructive"
          }`}
        >
          {coverMessage.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span className="min-w-0 break-words">{coverMessage.text}</span>
        </div>
      )}

      {/* Grid: VOD Playlist & Clip Playlist in one screen */}
      <div className="grid grid-cols-1 lg:grid-cols-2 ultra:grid-cols-[repeat(2,minmax(0,720px))] gap-4 w-full">
        <TagPlaylistSlotCard
          title="VOD Playlist"
          variant="vod"
          linkedPlaylist={currentVodPlaylist}
          emptyMessage="No VOD playlist linked currently."
          searchInputId="vod-playlist-search-input"
          searchAriaLabel="Search playlists"
          selectAriaLabel="Select playlist"
          linkButtonLabel="Link Selected"
          createSectionLabel="Create New VOD Playlist"
          createInputId="vod-new-playlist-input"
          createPlaceholder="Playlist name..."
          applyCoverCheckboxId="vod-apply-cover-checkbox"
          applyCoverAriaLabel="Apply cover artwork automatically to VOD playlist"
          searchQuery={vodSearchQuery}
          onSearchQueryChange={setVodSearchQuery}
          selectedPlaylistId={selectedVodId}
          onSelectedPlaylistIdChange={setSelectedVodId}
          filteredPlaylists={filteredVodPlaylists}
          newTitle={newVodTitle}
          onNewTitleChange={setNewVodTitle}
          privacy={vodPrivacy}
          onPrivacyChange={(p) => {
            setVodPrivacy(p);
            useAppStore.setState({ defaultPlaylistPrivacy: p });
          }}
          applyCover={applyCoverOnCreateVod}
          onApplyCoverChange={setApplyCoverOnCreateVod}
          isLoading={isLoading}
          isCreating={isCreating}
          canUpdateCover={Boolean(thumbConfig?.enabled)}
          isUpdatingCover={updatingCoverType === "vod"}
          disableUpdateCover={updatingCoverType !== null}
          onLink={handleLinkVod}
          onCreateAndLink={handleCreateAndLinkVod}
          onUnlink={handleUnlinkVod}
          onUpdateCover={() => {
            if (currentVodPlaylist) {
              void handleApplyCoverToLinked("vod", currentVodPlaylist.id);
            }
          }}
        />

        <TagPlaylistSlotCard
          title="Clip Playlist"
          variant="clip"
          linkedPlaylist={currentClipPlaylist}
          emptyMessage="No Clip playlist linked currently."
          searchInputId="clip-playlist-search-input"
          searchAriaLabel="Search clip playlists"
          selectAriaLabel="Select clip playlist"
          linkButtonLabel="Link Clip"
          createSectionLabel="Create New Clip Playlist"
          createInputId="clip-new-playlist-input"
          createPlaceholder="Clip playlist name..."
          applyCoverCheckboxId="clip-apply-cover-checkbox"
          applyCoverAriaLabel="Apply cover artwork automatically to clip playlist"
          searchQuery={clipSearchQuery}
          onSearchQueryChange={setClipSearchQuery}
          selectedPlaylistId={selectedClipId}
          onSelectedPlaylistIdChange={setSelectedClipId}
          filteredPlaylists={filteredClipPlaylists}
          newTitle={newClipTitle}
          onNewTitleChange={setNewClipTitle}
          privacy={clipPrivacy}
          onPrivacyChange={(p) => {
            setClipPrivacy(p);
            useAppStore.setState({ defaultPlaylistPrivacy: p });
          }}
          applyCover={applyCoverOnCreateClip}
          onApplyCoverChange={setApplyCoverOnCreateClip}
          isLoading={isLoading}
          isCreating={isCreating}
          canUpdateCover={Boolean(thumbConfig?.enabled)}
          isUpdatingCover={updatingCoverType === "clip"}
          disableUpdateCover={updatingCoverType !== null}
          onLink={handleLinkClip}
          onCreateAndLink={handleCreateAndLinkClip}
          onUnlink={handleUnlinkClip}
          onUpdateCover={() => {
            if (currentClipPlaylist) {
              void handleApplyCoverToLinked("clip", currentClipPlaylist.id);
            }
          }}
        />
      </div>

      {/* Thumbnail Automation Section */}
      <div className="flex flex-col gap-3 p-4 border border-border-subtle rounded-lg bg-elevated/40">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border-subtle">
          <h3 className="text-xs font-semibold text-text-primary m-0">
            Thumbnail Template
          </h3>
          <button
            type="button"
            className={`btn btn-sm px-4 font-semibold ${
              thumbnailSaved ? "btn-success" : "btn-primary"
            }`}
            onClick={handleSaveThumbnail}
            disabled={isCreating}
          >
            {isCreating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                <span>Saving...</span>
              </>
            ) : thumbnailSaved ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Saved!</span>
              </>
            ) : (
              "Save Thumbnail Template"
            )}
          </button>
        </div>

        <SteamMatchBadge
          appId={steamAppId}
          gameTitle={steamAppId ? gameTitle : undefined}
          isLoading={isSteamBindingLoading}
          onOpenSelector={() => setShowSteamSelector(true)}
        />

        <TagThumbnailConfigSection
          tag={tag}
          value={thumbConfig}
          onChange={setThumbConfig}
          vodPlaylistId={vodPlaylistId}
          clipPlaylistId={clipPlaylistId}
          steamAppId={isSteamBindingLoading ? undefined : steamAppId}
          thumbnailAssets={thumbnailAssets}
          onPlaylistCoverUpdated={(plId, newThumbUrl) => {
            setPlaylists((prev) =>
              prev.map((p) => (p.id === plId ? { ...p, thumbnailUrl: newThumbUrl } : p))
            );
          }}
        />

        <TagGameArtworkDisclosure
          tag={tag}
          artwork={artworkConfig}
          onArtworkChange={(next) => {
            setArtworkConfig(next);
            onSaved();
          }}
        />
      </div>

      {showCancel && onCancel && (
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border-subtle">
          <button
            type="button"
            className="btn btn-ghost btn-sm text-text-muted hover:text-text-primary"
            onClick={onCancel}
            disabled={isCreating}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm px-4 text-xs font-semibold"
            onClick={handleConfirm}
            disabled={isCreating}
          >
            {isCreating ? "Saving..." : "Confirm"}
          </button>
        </div>
      )}

      <SteamGameSelectorModal
        isOpen={showSteamSelector}
        tag={tag}
        currentAppId={steamAppId}
        currentGameTitle={steamAppId ? gameTitle : undefined}
        onSelectAppId={setSteamAppBound}
        onClose={() => setShowSteamSelector(false)}
      />
    </div>
  );
}
