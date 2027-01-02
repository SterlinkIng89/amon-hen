import React, { useState, useEffect, useCallback, useRef } from "react";
import { Loader2, RotateCcw, Upload } from "lucide-react";
import {
  TagThumbnailConfig,
  EpisodeNumberPosition,
  EpisodeFormat,
} from "../../types";
import {
  GetCustomThumbnail,
  SaveCustomThumbnail,
  DeleteCustomThumbnail,
  SelectCustomThumbnailImage,
  UpdateYouTubeThumbnail,
} from "../../../wailsjs/go/backend/App";
import { useThumbnailAssets } from "../../hooks/useThumbnailAssets";
import ThumbnailCanvasEditor from "../ui/ThumbnailCanvasEditor";
import ThumbnailFramingControls from "../ui/ThumbnailFramingControls";
import ThumbnailElementControls from "../ui/ThumbnailElementControls";
import { renderTagThumbnailDataUrl } from "../../utils/thumbnailRender";
import { ThumbnailRects, ThumbnailElementId } from "../../utils/thumbnailGenerator";
import {
  notifyCustomThumbChanged,
  setCachedCustomThumb,
  subscribeCustomThumb,
} from "../../hooks/useThumbnailQueue";
import {
  THUMBNAIL_FONTS,
  getCachedThumbnailFont,
  setCachedThumbnailFont,
} from "../../utils/thumbnailFont";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

export interface YouTubeThumbnailPickerProps {
  readonly videoPath: string;
  readonly gameTag: string;
  readonly episodeNumber: number;
  readonly tagThumbnailConfig?: Partial<TagThumbnailConfig>;
  readonly onThumbnailReady?: (savedPath: string | null) => void;
  readonly onOpenTagSettings?: () => void;
  readonly youtubeId?: string;
  readonly onYouTubeUpdated?: (newThumbnailUrl: string) => void;
}

function createInitialThumbnailConfig(
  config?: Partial<TagThumbnailConfig>
): TagThumbnailConfig {
  return {
    enabled: config?.enabled ?? true,
    source_type: config?.source_type ?? "steam",
    steam_asset_type: config?.steam_asset_type || "header",
    custom_image_path: config?.custom_image_path,
    logo_source_type: config?.logo_source_type,
    logo_image_path: config?.logo_image_path,
    episode_position: config?.episode_position ?? "bottom-left",
    episode_format: config?.episode_format ?? "pad2",
    font_color: config?.font_color || "#ffffff",
    font_family: config?.font_family || getCachedThumbnailFont(),
    image_framing: config?.image_framing,
    episode_layout: config?.episode_layout,
    logo: config?.logo,
    title: config?.title,
  };
}

export default function YouTubeThumbnailPicker({
  videoPath,
  gameTag,
  episodeNumber,
  tagThumbnailConfig,
  onThumbnailReady,
  onOpenTagSettings,
  youtubeId,
  onYouTubeUpdated,
}: YouTubeThumbnailPickerProps) {
  const [customThumbUrl, setCustomThumbUrl] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [canvasRects, setCanvasRects] = useState<ThumbnailRects>({});
  const [isCustomizing, setIsCustomizing] = useState(false);

  type PushState =
    | { status: "idle" }
    | { status: "pushing" }
    | { status: "success" }
    | { status: "error"; message: string };

  const [pushState, setPushState] = useState<PushState>({ status: "idle" });
  const [actionError, setActionError] = useState("");
  const [selectedElement, setSelectedElement] = useState<ThumbnailElementId | null>(null);

  // Local overrides if user customizes specifically for this video
  const [localConfig, setLocalConfig] = useState<TagThumbnailConfig>(() =>
    createInitialThumbnailConfig(tagThumbnailConfig)
  );

  // Sync when tagThumbnailConfig changes
  useEffect(() => {
    if (tagThumbnailConfig) {
      setLocalConfig(createInitialThumbnailConfig(tagThumbnailConfig));
    }
  }, [tagThumbnailConfig]);

  const [checkedDisk, setCheckedDisk] = useState(false);
  const lastGeneratedTagRef = useRef<string | null>(null);
  const lastGeneratedEpRef = useRef<number | null>(null);
  const userResetRef = useRef(false);
  const isAutoGeneratingRef = useRef(false);

  // Check if a saved custom thumbnail already exists on disk for this video
  useEffect(() => {
    if (!videoPath) {
      setCheckedDisk(false);
      return;
    }
    setCheckedDisk(false);
    userResetRef.current = false;
    GetCustomThumbnail(videoPath)
      .then((url) => {
        if (url) {
          setCachedCustomThumb(videoPath, url);
          setCustomThumbUrl(url);
          lastGeneratedTagRef.current = gameTag;
          onThumbnailReady?.(url);
        } else {
          setCachedCustomThumb(videoPath, null);
          setCustomThumbUrl(null);
          lastGeneratedTagRef.current = null;
        }
      })
      .catch((err) => {
        console.error(err);
        setCustomThumbUrl(null);
      })
      .finally(() => {
        setCheckedDisk(true);
      });

    const unsubscribe = subscribeCustomThumb(videoPath, (newUrl) => {
      setCustomThumbUrl(newUrl);
      onThumbnailReady?.(newUrl);
    });

    return () => {
      unsubscribe();
    };
  }, [videoPath, onThumbnailReady]);

  // When gameTag changes, reset userResetRef so the new tag can auto-generate
  useEffect(() => {
    userResetRef.current = false;
  }, [gameTag]);

  const { steamAssets, baseImage, logoImage, gameTitle, loadingAssets } =
    useThumbnailAssets(gameTag, localConfig);

  const exportAndSave = useCallback(async (): Promise<string> => {
    const ep =
      typeof episodeNumber === "number" && episodeNumber > 0 ? episodeNumber : 0;
    const dataUrl = renderTagThumbnailDataUrl({
      baseImage,
      logoImage,
      gameTitle,
      episodeNumber: ep,
      config: localConfig,
    });
    const savedPath = await SaveCustomThumbnail(videoPath, dataUrl);
    setCustomThumbUrl(savedPath);
    onThumbnailReady?.(savedPath);

    try {
      const url = await GetCustomThumbnail(videoPath);
      notifyCustomThumbChanged(videoPath, url || null);
    } catch {
      notifyCustomThumbChanged(videoPath, savedPath);
    }

    return savedPath;
  }, [
    baseImage,
    logoImage,
    gameTitle,
    episodeNumber,
    localConfig,
    videoPath,
    onThumbnailReady,
  ]);

  // Automatically generate and save thumbnail when tag is assigned or changed
  useEffect(() => {
    if (!checkedDisk || !videoPath || !gameTag.trim()) return;
    if (localConfig.enabled === false) return;
    if (loadingAssets) return;
    if (userResetRef.current) return;
    if (isAutoGeneratingRef.current) return;

    const currentEp =
      typeof episodeNumber === "number" && episodeNumber > 0 ? episodeNumber : 0;
    const needsGeneration =
      !customThumbUrl ||
      lastGeneratedTagRef.current !== gameTag ||
      (currentEp > 0 &&
        lastGeneratedEpRef.current !== null &&
        lastGeneratedEpRef.current !== currentEp);

    if (needsGeneration) {
      isAutoGeneratingRef.current = true;
      lastGeneratedTagRef.current = gameTag;
      lastGeneratedEpRef.current = currentEp;
      exportAndSave()
        .catch((err) => {
          console.error("Auto-generation of tag thumbnail failed:", err);
        })
        .finally(() => {
          isAutoGeneratingRef.current = false;
        });
    }
  }, [
    checkedDisk,
    videoPath,
    gameTag,
    episodeNumber,
    localConfig.enabled,
    loadingAssets,
    customThumbUrl,
    exportAndSave,
  ]);

  const handleSaveThumbnail = async () => {
    if (!videoPath) return;
    setIsSaving(true);
    setActionError("");
    try {
      await exportAndSave();
    } catch (err) {
      console.error("Failed to save custom thumbnail", err);
      setActionError(
        err instanceof Error ? err.message : "Failed to save custom thumbnail."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handlePushToYouTube = async () => {
    if (!videoPath || !youtubeId) return;
    setPushState({ status: "pushing" });
    setActionError("");
    try {
      const savedPath = await exportAndSave();
      const updatedUrl = await UpdateYouTubeThumbnail(youtubeId, savedPath);
      setPushState({ status: "success" });
      onYouTubeUpdated?.(updatedUrl);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setPushState({ status: "error", message: msg });
    }
  };

  const handleReset = async () => {
    if (!videoPath) return;
    userResetRef.current = true;
    lastGeneratedTagRef.current = null;
    lastGeneratedEpRef.current = null;
    setActionError("");
    try {
      await DeleteCustomThumbnail(videoPath);
      setCustomThumbUrl(null);
      onThumbnailReady?.(null);
      notifyCustomThumbChanged(videoPath, null);
      setIsCustomizing(false);
      if (tagThumbnailConfig) {
        setLocalConfig(createInitialThumbnailConfig(tagThumbnailConfig));
      }
    } catch (err) {
      console.error("Failed to reset thumbnail", err);
      setActionError(
        err instanceof Error ? err.message : "Failed to reset thumbnail."
      );
    }
  };

  const handleBrowseCustomImage = async () => {
    setActionError("");
    try {
      const selected = await SelectCustomThumbnailImage();
      if (selected) {
        setLocalConfig((prev) => ({
          ...prev,
          custom_image_path: selected,
          source_type: "custom",
        }));
      }
    } catch (err) {
      console.error("Failed to browse custom thumbnail", err);
      setActionError(
        err instanceof Error ? err.message : "Failed to select custom image."
      );
    }
  };

  const positions: Array<{ id: EpisodeNumberPosition; label: string }> = [
    { id: "top-left", label: "Top Left" },
    { id: "top-right", label: "Top Right" },
    { id: "bottom-left", label: "Bottom Left" },
    { id: "bottom-right", label: "Bottom Right" },
  ];

  let generateButtonLabel = "Apply as YouTube Thumbnail";
  if (isSaving) {
    generateButtonLabel = "Regenerating...";
  } else if (customThumbUrl) {
    generateButtonLabel = "Regenerate Thumbnail";
  }

  return (
    <div className="flex flex-col gap-2.5 p-3 rounded-md bg-surface border border-border-subtle">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="text-xs font-semibold text-text-primary">
            YouTube Thumbnail
          </span>
          {tagThumbnailConfig?.enabled && (
            <span className="text-xs px-1.5 py-0.5 rounded-sm bg-success/15 text-success font-medium">
              Automated
            </span>
          )}
          {customThumbUrl && (
            <span className="text-xs px-1.5 py-0.5 rounded-sm bg-accent/15 text-accent font-medium">
              Saved
            </span>
          )}
        </div>

        {onOpenTagSettings && (
          <button
            type="button"
            className="text-xs text-accent hover:underline cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onOpenTagSettings}
          >
            Edit tag template
          </button>
        )}
      </div>

      {actionError && (
        <p
          role="alert"
          className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm px-2.5 py-1.5"
        >
          {actionError}
        </p>
      )}

      {tagThumbnailConfig?.enabled ? (
        <div className="flex flex-col gap-2.5">
          <p className="text-xs text-text-secondary tabular-nums">
            Using {gameTag} template (Episode {episodeNumber || 1}).
          </p>

          <div className="flex flex-wrap sm:flex-nowrap gap-3 items-start">
            {/* Live 16:9 Canvas Preview */}
            <div className="w-[180px] shrink-0">
              <ThumbnailCanvasEditor
                config={localConfig}
                baseImage={baseImage}
                logoImage={logoImage}
                gameTitle={gameTitle}
                episodeNumber={episodeNumber || 1}
                onConfigChange={(patch) =>
                  setLocalConfig((prev) => ({ ...prev, ...patch }))
                }
                onRenderRects={setCanvasRects}
                historyResetKey={`${gameTag}_${episodeNumber || 1}`}
                selectedElement={selectedElement}
                onSelectElement={setSelectedElement}
              />
            </div>

            {/* Quick Actions */}
            <div className="flex flex-col gap-1.5 flex-1 min-w-[160px]">
              <Tooltip label="Generate or update custom thumbnail locally">
                <button
                  type="button"
                  className="btn btn-primary btn-sm w-full gap-1.5"
                  onClick={handleSaveThumbnail}
                  disabled={isSaving}
                >
                  {isSaving && (
                    <Loader2
                      size={iconSizes.metadata}
                      className="animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{generateButtonLabel}</span>
                </button>
              </Tooltip>

              {youtubeId && (
                <Tooltip label="Save and upload thumbnail directly to YouTube">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm w-full gap-1.5 border-accent/35 text-accent hover:enabled:bg-accent/15 hover:enabled:border-accent/50"
                    onClick={handlePushToYouTube}
                    disabled={pushState.status === "pushing"}
                  >
                    {pushState.status === "pushing" ? (
                      <Loader2
                        size={iconSizes.metadata}
                        className="animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                    ) : (
                      <Upload size={iconSizes.metadata} aria-hidden="true" />
                    )}
                    <span className="truncate">
                      {pushState.status === "pushing"
                        ? "Updating on YouTube..."
                        : "Update on YouTube"}
                    </span>
                  </button>
                </Tooltip>
              )}

              {pushState.status === "error" && (
                <p
                  role="alert"
                  className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm px-2 py-1"
                >
                  {pushState.message}
                </p>
              )}

              {pushState.status === "success" && (
                <p className="text-xs text-success bg-success/10 border border-success/30 rounded-sm px-2 py-1">
                  Thumbnail updated on YouTube
                </p>
              )}

              <button
                type="button"
                className="btn btn-ghost btn-sm w-full"
                onClick={() => setIsCustomizing((prev) => !prev)}
                aria-expanded={isCustomizing}
              >
                {isCustomizing ? "Hide Adjustments" : "Adjust for this video"}
              </button>

              {customThumbUrl && (
                <Tooltip label="Delete saved thumbnail and revert to tag template">
                  <button
                    type="button"
                    className="btn btn-danger btn-sm w-full gap-1.5"
                    onClick={handleReset}
                  >
                    <RotateCcw size={iconSizes.metadata} aria-hidden="true" />
                    <span>Reset to tag template</span>
                  </button>
                </Tooltip>
              )}
            </div>
          </div>

          {/* Optional inline adjustments for single video */}
          {isCustomizing && (
            <div className="flex flex-col gap-2.5 pt-2.5 border-t border-border-subtle animate-fadeIn motion-reduce:animate-none">
              {/* Framing controls */}
              <ThumbnailFramingControls
                framing={localConfig.image_framing}
                disabled={!baseImage}
                onChange={(framing) =>
                  setLocalConfig((prev) => ({ ...prev, image_framing: framing }))
                }
              />

              {/* Title & Logo layer controls */}
              <ThumbnailElementControls
                config={localConfig}
                hasLogo={Boolean(steamAssets?.logoUrl)}
                defaultTitle={gameTitle}
                onChange={(patch) =>
                  setLocalConfig((prev) => ({ ...prev, ...patch }))
                }
                elementRects={canvasRects}
                selectedElement={selectedElement}
                onSelectElement={setSelectedElement}
              />

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-medium text-text-secondary">
                  Position
                </span>
                <div className="flex gap-1 flex-wrap">
                  {positions.map((p) => {
                    const isSelected =
                      (localConfig.episode_position || "bottom-left") === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={isSelected}
                        className={`text-xs px-2 py-1 rounded-sm border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          isSelected
                            ? "bg-accent/15 border-accent/40 text-accent font-medium"
                            : "bg-elevated border-border-subtle text-text-secondary hover:text-text-primary hover:border-border-medium"
                        }`}
                        onClick={() =>
                          setLocalConfig((prev) => ({
                            ...prev,
                            episode_position: p.id,
                          }))
                        }
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-text-secondary">
                  Format
                </span>
                <select
                  aria-label="Episode Format"
                  className="control-sm cursor-pointer"
                  value={localConfig.episode_format}
                  onChange={(e) =>
                    setLocalConfig((prev) => ({
                      ...prev,
                      episode_format: e.target.value as EpisodeFormat,
                    }))
                  }
                >
                  <option value="pad2">01</option>
                  <option value="hash">#01</option>
                  <option value="ep">EP 01</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-text-secondary">
                  Font
                </span>
                <select
                  aria-label="Episode Font"
                  className="control-sm cursor-pointer"
                  value={localConfig.font_family || getCachedThumbnailFont()}
                  onChange={(e) => {
                    const chosen = e.target.value;
                    setCachedThumbnailFont(chosen);
                    setLocalConfig((prev) => ({
                      ...prev,
                      font_family: chosen,
                    }));
                  }}
                >
                  {THUMBNAIL_FONTS.map((font) => (
                    <option key={font.id} value={font.id}>
                      {font.id}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-medium text-text-secondary">
                  Color
                </span>
                <div className="flex items-center gap-1.5">
                  {[
                    "#ffffff",
                    "#ffd600",
                    "#ff6b00",
                    "#ff1744",
                    "#00e5ff",
                    "#00e676",
                    "#111111",
                  ].map((color) => {
                    const isSelected =
                      (localConfig.font_color || "#ffffff").toLowerCase() ===
                      color.toLowerCase();
                    return (
                      <button
                        key={color}
                        type="button"
                        aria-label={`Select font color ${color}`}
                        aria-pressed={isSelected}
                        className={`w-4 h-4 rounded-full border transition-transform duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          isSelected
                            ? "border-accent scale-110"
                            : "border-border-medium hover:scale-105"
                        }`}
                        style={{ backgroundColor: color }}
                        onClick={() =>
                          setLocalConfig((prev) => ({
                            ...prev,
                            font_color: color,
                          }))
                        }
                      />
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleBrowseCustomImage}
                >
                  Choose Different Image...
                </button>
                {localConfig.custom_image_path && (
                  <span
                    className="text-xs text-text-muted truncate max-w-[160px]"
                    title={localConfig.custom_image_path}
                  >
                    {localConfig.custom_image_path}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 py-1 flex-wrap">
          <p className="text-xs text-text-secondary">
            No automated thumbnail configured for tag "{gameTag || "None"}".
          </p>
          {onOpenTagSettings && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenTagSettings}
            >
              Configure Template
            </button>
          )}
        </div>
      )}
    </div>
  );
}
