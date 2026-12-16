import React, { useState, useMemo, useCallback } from "react";
import { TagThumbnailConfig } from "../../types";
import { SelectCustomThumbnailImage } from "../../../wailsjs/go/backend/App";
import { parseTagThumbnailConfig } from "../../utils/tagConfigParser";
import { useThumbnailAssets, ThumbnailAssetsResult } from "../../hooks/useThumbnailAssets";
import { generateAndUploadPlaylistCover } from "../../utils/playlistCover";
import ThumbnailCanvasEditor from "./ThumbnailCanvasEditor";
import ThumbnailFramingControls from "./ThumbnailFramingControls";
import ThumbnailElementControls from "./ThumbnailElementControls";
import { ThumbnailRects, ThumbnailElementId } from "../../utils/thumbnailGenerator";
import {
  getCachedThumbnailFont,
  setCachedThumbnailFont,
} from "../../utils/thumbnailFont";

export interface TagThumbnailConfigSectionProps {
  readonly tag: string;
  readonly value?: Partial<TagThumbnailConfig>;
  readonly onChange: (config: TagThumbnailConfig) => void;
  readonly vodPlaylistId?: string;
  readonly clipPlaylistId?: string;
  readonly onPlaylistCoverUpdated?: (playlistId: string, thumbUrl: string) => void;
  readonly hidePreviewCanvas?: boolean;
  readonly elementRects?: ThumbnailRects;
  readonly selectedElement?: ThumbnailElementId | null;
  readonly onSelectElement?: (element: ThumbnailElementId | null) => void;
  readonly steamAppId?: string | null;
  readonly thumbnailAssets?: ThumbnailAssetsResult;
  readonly episodeNumber?: number;
}

const DEFAULT_CONFIG: TagThumbnailConfig = {
  enabled: false,
  source_type: "steam",
  steam_asset_type: "header",
  episode_position: "bottom-left",
  episode_format: "pad2",
  font_color: "#ffffff",
  font_family: getCachedThumbnailFont(),
};

type SteamAssetOptionId = NonNullable<TagThumbnailConfig["steam_asset_type"]>;
type SourceOptionId = NonNullable<TagThumbnailConfig["source_type"]>;

const ARTWORK_SOURCE_OPTIONS: ReadonlyArray<{ readonly id: SourceOptionId; readonly label: string }> = [
  { id: "steam", label: "Steam Artwork" },
  { id: "custom", label: "Custom Image" },
];

const STEAM_ASSET_OPTIONS: ReadonlyArray<{ readonly id: SteamAssetOptionId; readonly label: string }> = [
  { id: "header", label: "Header Capsule" },
  { id: "hero", label: "Hero (16:9)" },
  { id: "poster", label: "Cover Poster" },
];

const SEGMENT_BUTTON_BASE =
  "h-8 flex items-center justify-center text-center rounded border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const SEGMENT_BUTTON_ACTIVE = "bg-accent/20 border-accent text-accent";
const SEGMENT_BUTTON_IDLE =
  "bg-card border-border-subtle text-zinc-200 hover:bg-card-hover hover:border-border-medium hover:text-text-primary";

export default function TagThumbnailConfigSection({
  tag,
  value,
  onChange,
  vodPlaylistId,
  clipPlaylistId,
  onPlaylistCoverUpdated,
  hidePreviewCanvas = false,
  elementRects,
  selectedElement: propsSelectedElement,
  onSelectElement,
  steamAppId,
  thumbnailAssets: providedAssets,
  episodeNumber = 1,
}: TagThumbnailConfigSectionProps) {
  const [localRects, setLocalRects] = useState<ThumbnailRects>({});
  const [internalSelectedElement, setInternalSelectedElement] = useState<ThumbnailElementId | null>(null);
  const activeSelectedElement = propsSelectedElement !== undefined ? propsSelectedElement : internalSelectedElement;
  const handleSelectElement = (element: ThumbnailElementId | null) => {
    setInternalSelectedElement(element);
    onSelectElement?.(element);
  };
  const config = useMemo<TagThumbnailConfig>(() => {
    const parsed = parseTagThumbnailConfig(value);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      enabled: value?.enabled !== undefined ? value.enabled : Boolean(parsed?.enabled),
      font_color: value?.font_color || parsed?.font_color || DEFAULT_CONFIG.font_color,
      font_family: value?.font_family || parsed?.font_family || getCachedThumbnailFont(),
    };
  }, [value]);

  const hookAssets = useThumbnailAssets(tag, config, steamAppId, {
    skip: Boolean(providedAssets),
  });
  const { steamAssets, loadingAssets, baseImage, logoImage, gameTitle, customImageError } =
    providedAssets ?? hookAssets;
  const [pickerError, setPickerError] = useState<string | null>(null);

  const update = useCallback(
    (patch: Partial<TagThumbnailConfig>) => {
      onChange({
        ...DEFAULT_CONFIG,
        ...config,
        ...patch,
      });
    },
    [config, onChange]
  );

  const handleFontChange = (newFont: string) => {
    setCachedThumbnailFont(newFont);
    update({ font_family: newFont });
  };

  const [uploadingPlaylist, setUploadingPlaylist] = useState<"vod" | "clip" | null>(null);
  const [coverStatus, setCoverStatus] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const handleUploadCover = async (target: "vod" | "clip", targetId: string) => {
    if (!targetId || uploadingPlaylist) return;
    setUploadingPlaylist(target);
    setCoverStatus(null);
    try {
      const newThumbUrl = await generateAndUploadPlaylistCover({
        playlistId: targetId,
        baseImage,
        logoImage,
        gameTitle,
        config,
      });
      setCoverStatus({
        type: "success",
        message: `Cover updated for ${target === "vod" ? "VOD" : "Clips"} playlist!`,
      });
      onPlaylistCoverUpdated?.(targetId, newThumbUrl);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setCoverStatus({
        type: "error",
        message: msg.replace(/^Error:\s*/, ""),
      });
    } finally {
      setUploadingPlaylist(null);
    }
  };

  const handleBrowseCustomImage = async () => {
    setPickerError(null);
    try {
      const selected = await SelectCustomThumbnailImage();
      if (selected) {
        update({ custom_image_path: selected, source_type: "custom", enabled: true });
      }
    } catch (err) {
      console.error("Failed to browse custom thumbnail image", err);
      const msg = err instanceof Error ? err.message : String(err);
      setPickerError(msg.replace(/^Error:\s*/i, "").trim() || "Failed to open image picker.");
    }
  };

  return (
    <div className="flex flex-col gap-3 pt-1">
      {/* Enable toggle */}
      <div className="flex items-center justify-between pb-1">
        <label className="text-xs font-semibold text-text-primary flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            className="checkbox checkbox-xs rounded border-border-subtle"
            checked={config.enabled}
            onChange={(e) => {
              const isEnabled = e.target.checked;
              if (isEnabled) {
                update({
                  enabled: true,
                  source_type: config.source_type || "steam",
                  steam_asset_type: config.steam_asset_type || "header",
                  episode_position: config.episode_position || "bottom-left",
                  episode_format: config.episode_format || "pad2",
                  font_color: config.font_color || "#ffffff",
                });
              } else {
                update({ enabled: false });
              }
            }}
          />
          <span>Automate YouTube thumbnail for this tag</span>
        </label>
      </div>

      {config.enabled && (
        <div className="flex flex-col gap-4 pt-2 border-t border-border-subtle animate-fadeIn">
          {/* Full-width 16:9 Preview Canvas */}
          {!hidePreviewCanvas && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-text-secondary">
                Thumbnail Preview
              </span>
              <ThumbnailCanvasEditor
                config={config}
                baseImage={baseImage}
                logoImage={logoImage}
                gameTitle={gameTitle}
                episodeNumber={episodeNumber}
                onConfigChange={update}
                onRenderRects={setLocalRects}
                historyResetKey={tag}
                selectedElement={activeSelectedElement}
                onSelectElement={handleSelectElement}
              />
            </div>
          )}

          {/* Responsive 2-column control deck */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {/* Left Card: Artwork & Framing */}
            <div className="h-full flex flex-col gap-3 rounded-md border border-border-medium bg-elevated p-3">
              <span className="text-xs font-semibold text-text-primary">
                Artwork &amp; Framing
              </span>

              {/* Unified flat segmented selector for Artwork Source */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-zinc-400">
                  Artwork Source
                </span>
                <div
                  role="group"
                  aria-label="Artwork Source"
                  className="grid grid-cols-2 gap-1 rounded border border-border-medium bg-base p-1"
                >
                  {ARTWORK_SOURCE_OPTIONS.map((opt) => {
                    const isSelected = config.source_type === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isSelected}
                        className={`${SEGMENT_BUTTON_BASE} text-xs font-medium ${
                          isSelected ? SEGMENT_BUTTON_ACTIVE : SEGMENT_BUTTON_IDLE
                        }`}
                        onClick={() => update({ source_type: opt.id })}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Steam Asset 3-segment selector */}
              {config.source_type === "steam" && (
                <div className="min-h-[42px] flex flex-col justify-center gap-1.5">
                  {loadingAssets && !steamAssets ? (
                    <span className="text-[11px] text-zinc-400">
                      Searching Steam artwork for "{tag}"...
                    </span>
                  ) : steamAssets ? (
                    <div
                      role="group"
                      aria-label="Steam Asset Type"
                      className="grid grid-cols-3 gap-1 rounded border border-border-medium bg-base p-1"
                    >
                      {STEAM_ASSET_OPTIONS.map((opt) => {
                        const isSelected = (config.steam_asset_type || "header") === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={isSelected}
                            className={`${SEGMENT_BUTTON_BASE} px-1.5 text-[11px] font-medium leading-tight ${
                              isSelected ? SEGMENT_BUTTON_ACTIVE : SEGMENT_BUTTON_IDLE
                            }`}
                            onClick={() => update({ steam_asset_type: opt.id })}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-[11px] text-zinc-300 bg-base rounded p-2 border border-border-medium">
                      No Steam artwork found for "{tag}". You can choose "Custom Image" to upload your own artwork.
                    </div>
                  )}
                </div>
              )}

              {/* Custom Image File picker */}
              {config.source_type === "custom" && (
                <div className="min-h-[42px] flex flex-col justify-center gap-1.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="h-8 btn btn-secondary btn-xs text-xs px-2.5 flex items-center justify-center cursor-pointer"
                      onClick={handleBrowseCustomImage}
                    >
                      Choose Image File...
                    </button>
                    <span className="text-[11px] text-zinc-400 truncate flex-1">
                      {config.custom_image_path || "No file selected"}
                    </span>
                  </div>
                  {(customImageError || pickerError) && (
                    <p role="alert" className="text-[11px] text-red-400 leading-snug">
                      {customImageError || pickerError}
                    </p>
                  )}
                </div>
              )}

              {/* Framing Zoom Slider */}
              <div className="pt-1 border-t border-border-subtle">
                <ThumbnailFramingControls
                  framing={config.image_framing}
                  disabled={!baseImage}
                  onChange={(framing) => update({ image_framing: framing })}
                />
              </div>

              {/* Compact Playlist Cover Footer Row */}
              {(vodPlaylistId || clipPlaylistId) && (
                <div className="mt-auto flex flex-col gap-2 pt-2 border-t border-border-subtle">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-300">
                      Playlist Cover
                    </span>
                    <span className="text-[10px] text-zinc-400">
                      No episode badges
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    {[
                      vodPlaylistId
                        ? { target: "vod" as const, id: vodPlaylistId, label: "Upload to VOD Playlist", btnClass: "btn-primary" }
                        : null,
                      clipPlaylistId
                        ? { target: "clip" as const, id: clipPlaylistId, label: "Upload to Clips Playlist", btnClass: "btn-secondary" }
                        : null,
                    ]
                      .filter((item): item is NonNullable<typeof item> => item !== null)
                      .map((item) => (
                        <button
                          key={item.target}
                          type="button"
                          className={`h-8 btn ${item.btnClass} btn-xs text-xs font-medium px-3 flex items-center gap-1.5 cursor-pointer`}
                          onClick={() => void handleUploadCover(item.target, item.id)}
                          disabled={uploadingPlaylist !== null || (loadingAssets && !baseImage)}
                        >
                          {uploadingPlaylist === item.target ? (
                            <>
                              <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <span>{item.label}</span>
                          )}
                        </button>
                      ))}
                  </div>
                  {coverStatus && (
                    <div
                      className={`text-xs px-2.5 py-1.5 rounded border ${
                        coverStatus.type === "success"
                          ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                          : "bg-red-500/10 border-red-500/30 text-red-400"
                      }`}
                    >
                      {coverStatus.message}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Card: Elements & Placement */}
            <ThumbnailElementControls
              config={config}
              hasLogo={Boolean(steamAssets?.logoUrl)}
              defaultTitle={gameTitle}
              onChange={update}
              elementRects={elementRects ?? localRects}
              selectedElement={activeSelectedElement}
              onSelectElement={handleSelectElement}
              onFontChange={handleFontChange}
            />
          </div>
        </div>
      )}
    </div>
  );
}
