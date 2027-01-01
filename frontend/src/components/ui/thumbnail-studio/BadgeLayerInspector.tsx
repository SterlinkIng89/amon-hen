import { useId } from "react";
import { Plus } from "lucide-react";
import type {
  EpisodeFormat,
  EpisodeNumberPosition,
  TagThumbnailConfig,
} from "../../../types";
import {
  type AnchorPresetId,
  detectActiveAnchorPreset,
  getElementHalfDimensions,
  getPresetCoordinates,
} from "../../../utils/thumbnailSnap";
import { THUMBNAIL_FONTS } from "../../../utils/thumbnailFont";
import { ThumbnailPlacementPad } from "../ThumbnailPlacementPad";
import { Tooltip } from "../Tooltip";

export interface BadgeLayerInspectorProps {
  readonly config: TagThumbnailConfig;
  readonly onChange: (patch: Partial<TagThumbnailConfig>) => void;
  readonly fontFamily: string;
  readonly onFontChange: (font: string) => void;
}

const FONT_COLORS = [
  { label: "White", value: "#ffffff" },
  { label: "Yellow", value: "#ffd600" },
  { label: "Orange", value: "#ff6b00" },
  { label: "Red", value: "#ff1744" },
  { label: "Cyan", value: "#00e5ff" },
  { label: "Green", value: "#00e676" },
  { label: "Black", value: "#111111" },
] as const;

const DARK_SELECT_CLASS =
  "h-8 w-full bg-base border border-border-medium rounded px-2 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-zinc-500 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring cursor-pointer [color-scheme:dark]";
const DARK_OPTION_CLASS = "bg-elevated text-text-primary";

function isCornerPosition(
  preset: AnchorPresetId | null
): preset is EpisodeNumberPosition {
  return (
    preset === "top-left" ||
    preset === "top-right" ||
    preset === "bottom-left" ||
    preset === "bottom-right"
  );
}

export default function BadgeLayerInspector({
  config,
  onChange,
  fontFamily,
  onFontChange,
}: BadgeLayerInspectorProps) {
  const fontSelectId = useId();
  const formatSelectId = useId();

  const episodeSize = getElementHalfDimensions("episode", config);
  const defaultCoords = getPresetCoordinates(
    config.episode_position || "bottom-left",
    episodeSize
  );
  const epX = config.episode_layout?.x ?? defaultCoords.x;
  const epY = config.episode_layout?.y ?? defaultCoords.y;
  const epScale = config.episode_layout?.scale ?? 1;

  const handleEpisodeCoordChange = (newX: number, newY: number) => {
    const matchedPreset = detectActiveAnchorPreset(
      { x: newX, y: newY },
      episodeSize
    );
    const patch: Partial<TagThumbnailConfig> = {
      episode_layout: {
        x: newX,
        y: newY,
        scale: epScale,
      },
    };
    if (isCornerPosition(matchedPreset)) {
      patch.episode_position = matchedPreset;
    }
    onChange(patch);
  };

  const activeColor = (config.font_color || "#ffffff").toLowerCase();

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ThumbnailPlacementPad
        label="Episode"
        x={epX}
        y={epY}
        scale={epScale}
        minScale={0.5}
        maxScale={2}
        elementSize={episodeSize}
        onChangeCoord={handleEpisodeCoordChange}
        onChangeScale={(newScale) =>
          onChange({
            episode_layout: {
              x: epX,
              y: epY,
              scale: newScale,
            },
          })
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-border-subtle">
        <div className="flex flex-col gap-1 min-w-0">
          <label
            htmlFor={fontSelectId}
            className="text-xs font-medium text-text-secondary"
          >
            Font
          </label>
          <select
            id={fontSelectId}
            value={fontFamily}
            onChange={(e) => onFontChange(e.target.value)}
            className={DARK_SELECT_CLASS}
          >
            {THUMBNAIL_FONTS.map((font) => (
              <option key={font.id} value={font.id} className={DARK_OPTION_CLASS}>
                {font.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <label
            htmlFor={formatSelectId}
            className="text-xs font-medium text-text-secondary"
          >
            Format
          </label>
          <select
            id={formatSelectId}
            value={config.episode_format}
            onChange={(e) =>
              onChange({ episode_format: e.target.value as EpisodeFormat })
            }
            className={DARK_SELECT_CLASS}
          >
            <option value="pad2" className={DARK_OPTION_CLASS}>
              01 (Double digit)
            </option>
            <option value="hash" className={DARK_OPTION_CLASS}>
              #01
            </option>
            <option value="ep" className={DARK_OPTION_CLASS}>
              EP 01
            </option>
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-text-secondary">
          Number Color
        </span>
        <div className="flex items-center gap-1.5 flex-wrap">
          {FONT_COLORS.map((c) => {
            const isSelected = activeColor === c.value.toLowerCase();
            return (
              <Tooltip key={c.value} label={c.label}>
                <button
                  type="button"
                  aria-label={`Number color ${c.label}`}
                  aria-pressed={isSelected}
                  onClick={() => onChange({ font_color: c.value })}
                  className={`w-6 h-6 rounded-full border-2 transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isSelected
                      ? "border-accent ring-2 ring-accent ring-offset-1 ring-offset-surface"
                      : "border-border-subtle hover:border-white/50"
                  }`}
                  style={{ backgroundColor: c.value }}
                />
              </Tooltip>
            );
          })}
          <Tooltip label="Custom Color">
            <label className="w-6 h-6 rounded-full border border-border-medium hover:border-white/50 flex items-center justify-center cursor-pointer relative overflow-hidden bg-base shrink-0 transition-colors duration-150 motion-reduce:transition-none focus-within:ring-2 focus-within:ring-ring">
              <input
                type="color"
                aria-label="Custom number color"
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                value={config.font_color || "#ffffff"}
                onChange={(e) => onChange({ font_color: e.target.value })}
              />
              <Plus size={14} aria-hidden="true" className="text-text-secondary" />
            </label>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
