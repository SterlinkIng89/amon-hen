import React, { useEffect, useId, useState } from "react";
import { Plus } from "lucide-react";
import {
  EpisodeFormat,
  EpisodeNumberPosition,
  TagThumbnailConfig,
} from "../../types";
import {
  ANCHOR_PRESETS,
  AnchorPresetId,
  detectActiveAnchorPreset,
  ElementHalfDimensions,
  getElementHalfDimensions,
  getPresetCoordinates,
} from "../../utils/thumbnailSnap";
import {
  clampFraming,
  DEFAULT_FRAMING,
  ThumbnailElementId,
  ThumbnailRects,
} from "../../utils/thumbnailGenerator";
import ThumbnailFramingControls from "./ThumbnailFramingControls";
import {
  getCachedThumbnailFont,
  setCachedThumbnailFont,
  THUMBNAIL_FONTS,
} from "../../utils/thumbnailFont";
import {
  AlignmentGlyph,
  ThumbnailPlacementPad,
} from "./ThumbnailPlacementPad";
import { Tooltip } from "./Tooltip";

export interface ThumbnailElementControlsProps {
  readonly config: TagThumbnailConfig;
  readonly hasLogo: boolean;
  readonly defaultTitle: string;
  readonly onChange: (patch: Partial<TagThumbnailConfig>) => void;
  readonly elementRects?: ThumbnailRects;
  readonly selectedElement?: ThumbnailElementId | null;
  readonly onSelectElement?: (element: ThumbnailElementId | null) => void;
  readonly onFontChange?: (fontFamily: string) => void;
  readonly hasBaseImage?: boolean;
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

const DEFAULT_LOGO_LAYOUT = { x: 0.2, y: 0.2, scale: 1 } as const;
const DEFAULT_TITLE_LAYOUT = { x: 0.5, y: 0.85, scale: 1 } as const;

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

type InspectorTabId = ThumbnailElementId | "background";

interface LayerTabItem {
  readonly id: InspectorTabId;
  readonly label: string;
  readonly enabled: boolean;
  readonly disabled?: boolean;
  readonly disabledHint?: string;
  readonly onToggle?: () => void;
}

interface LayerToggleSwitchProps {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onToggle: () => void;
}

const DARK_SELECT_CLASS =
  "h-8 w-full bg-base border border-border-medium rounded px-2 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-zinc-500 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring cursor-pointer [color-scheme:dark]";
const DARK_OPTION_CLASS = "bg-elevated text-text-primary";

function LayerToggleSwitch({
  label,
  checked,
  disabled = false,
  title,
  onToggle,
}: LayerToggleSwitchProps) {
  const stateClass = disabled
    ? "cursor-not-allowed border-border-subtle bg-surface opacity-40"
    : checked
      ? "cursor-pointer border-accent bg-accent"
      : "cursor-pointer border-border-medium bg-base hover:border-zinc-500";

  const switchButton = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={`Toggle ${label} layer`}
      disabled={disabled}
      onClick={onToggle}
      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${stateClass}`}
    >
      <span
        className={`pointer-events-none inline-block h-2.5 w-2.5 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none ${
          checked ? "translate-x-3.5" : "translate-x-0.5"
        }`}
      />
    </button>
  );

  return title ? <Tooltip label={title}>{switchButton}</Tooltip> : switchButton;
}

interface EpisodeInspectorPanelProps {
  readonly config: TagThumbnailConfig;
  readonly episodeSize: ElementHalfDimensions;
  readonly onChange: (patch: Partial<TagThumbnailConfig>) => void;
  readonly onFontChange?: (fontFamily: string) => void;
}

function EpisodeInspectorPanel({
  config,
  episodeSize,
  onChange,
  onFontChange,
}: EpisodeInspectorPanelProps) {
  const fontSelectId = useId();
  const formatSelectId = useId();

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

  const handleFontSelect = (newFont: string) => {
    if (onFontChange) {
      onFontChange(newFont);
      return;
    }
    setCachedThumbnailFont(newFont);
    onChange({ font_family: newFont });
  };

  const activeColor = (config.font_color || "#ffffff").toLowerCase();

  return (
    <div className="flex flex-col gap-3">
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
            value={config.font_family || getCachedThumbnailFont()}
            onChange={(e) => handleFontSelect(e.target.value)}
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
            <option value="pad2" className={DARK_OPTION_CLASS}>01 (Double digit)</option>
            <option value="hash" className={DARK_OPTION_CLASS}>#01</option>
            <option value="ep" className={DARK_OPTION_CLASS}>EP 01</option>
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

interface DisabledLayerPromptProps {
  readonly message: string;
  readonly actionLabel?: string;
  readonly onEnable?: () => void;
}

function DisabledLayerPrompt({
  message,
  actionLabel,
  onEnable,
}: DisabledLayerPromptProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-border-medium bg-base/80 px-3 py-2.5">
      <span className="text-xs text-text-secondary">{message}</span>
      {actionLabel && onEnable && (
        <button
          type="button"
          onClick={onEnable}
          className="btn btn-sm border-accent bg-accent/20 text-accent hover:enabled:bg-accent/30"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

const BACKGROUND_ANCHORS: ReadonlyArray<{
  readonly id: AnchorPresetId;
  readonly offset_x: number;
  readonly offset_y: number;
}> = [
  { id: "top-left", offset_x: 0, offset_y: 0 },
  { id: "top-center", offset_x: 0.5, offset_y: 0 },
  { id: "top-right", offset_x: 1, offset_y: 0 },
  { id: "center-left", offset_x: 0, offset_y: 0.5 },
  { id: "center", offset_x: 0.5, offset_y: 0.5 },
  { id: "center-right", offset_x: 1, offset_y: 0.5 },
  { id: "bottom-left", offset_x: 0, offset_y: 1 },
  { id: "bottom-center", offset_x: 0.5, offset_y: 1 },
  { id: "bottom-right", offset_x: 1, offset_y: 1 },
];

interface BackgroundInspectorPanelProps {
  readonly framing: ReturnType<typeof clampFraming>;
  readonly hasBaseImage: boolean;
  readonly onChange: (patch: Partial<TagThumbnailConfig>) => void;
}

function BackgroundInspectorPanel({
  framing,
  hasBaseImage,
  onChange,
}: BackgroundInspectorPanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-text-secondary font-medium">Focus</span>
        <span className="text-text-primary font-mono text-xs tabular-nums">
          X: {Math.round(framing.offset_x * 100)}% - Y: {Math.round(framing.offset_y * 100)}%
        </span>
      </div>

      <div className="flex items-center gap-4">
        <div
          role="group"
          aria-label="Background focus grid"
          className="grid grid-cols-3 gap-1 p-1 bg-base border border-border-medium rounded shrink-0"
        >
          {BACKGROUND_ANCHORS.map((anchor) => {
            const label = ANCHOR_PRESETS[anchor.id].label;
            const isActive =
              Math.abs(framing.offset_x - anchor.offset_x) < 0.05 &&
              Math.abs(framing.offset_y - anchor.offset_y) < 0.05;
            return (
              <Tooltip key={anchor.id} label={`Background ${label}`}>
                <button
                  type="button"
                  aria-label={`Background ${label}`}
                  aria-pressed={isActive}
                  onClick={() =>
                    onChange({
                      image_framing: clampFraming({
                        ...framing,
                        offset_x: anchor.offset_x,
                        offset_y: anchor.offset_y,
                      }),
                    })
                  }
                  className={`w-7 h-7 rounded border transition-colors duration-150 motion-reduce:transition-none flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isActive
                      ? "bg-accent/20 border-accent text-accent"
                      : "bg-card border-border-subtle text-text-secondary hover:bg-card-hover hover:border-border-medium hover:text-text-primary"
                  }`}
                >
                  <AlignmentGlyph presetId={anchor.id} />
                </button>
              </Tooltip>
            );
          })}
        </div>

        <div className="flex-1 min-w-0 flex flex-col gap-2">
          <ThumbnailFramingControls
            framing={framing}
            disabled={!hasBaseImage}
            onChange={(next) => onChange({ image_framing: next })}
          />
          <div>
            <button
              type="button"
              onClick={() =>
                onChange({ image_framing: clampFraming({ ...DEFAULT_FRAMING }) })
              }
              className="btn btn-sm btn-secondary"
            >
              Reset framing
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ThumbnailElementControls({
  config,
  hasLogo,
  defaultTitle,
  onChange,
  elementRects,
  selectedElement,
  onSelectElement,
  onFontChange,
  hasBaseImage = true,
}: ThumbnailElementControlsProps) {
  const [internalTab, setInternalTab] = useState<InspectorTabId>(
    selectedElement ?? "episode"
  );

  useEffect(() => {
    if (selectedElement) {
      setInternalTab(selectedElement);
    }
  }, [selectedElement]);

  const activeTab: InspectorTabId = internalTab;

  const logo = config.logo;
  const title = config.title;
  const framing = clampFraming(config.image_framing ?? DEFAULT_FRAMING);

  const logoSize = getElementHalfDimensions("logo", config, elementRects?.logo);
  const titleSize = getElementHalfDimensions(
    "title",
    config,
    elementRects?.title,
    defaultTitle
  );
  const episodeSize = getElementHalfDimensions(
    "episode",
    config,
    elementRects?.episode
  );

  const handleSelectTab = (tabId: InspectorTabId) => {
    setInternalTab(tabId);
    onSelectElement?.(tabId === "background" ? null : tabId);
  };

  const toggleLogo = () => {
    if (!hasLogo && !logo?.enabled) return;
    onChange({
      logo: logo?.enabled
        ? { ...logo, enabled: false }
        : {
            x: logo?.x ?? DEFAULT_LOGO_LAYOUT.x,
            y: logo?.y ?? DEFAULT_LOGO_LAYOUT.y,
            scale: logo?.scale ?? DEFAULT_LOGO_LAYOUT.scale,
            enabled: true,
          },
    });
  };

  const toggleTitle = () => {
    onChange({
      title: title?.enabled
        ? { ...title, enabled: false }
        : {
            x: title?.x ?? DEFAULT_TITLE_LAYOUT.x,
            y: title?.y ?? DEFAULT_TITLE_LAYOUT.y,
            scale: title?.scale ?? DEFAULT_TITLE_LAYOUT.scale,
            color: title?.color ?? "#ffffff",
            text_override: title?.text_override,
            enabled: true,
          },
    });
  };

  const handleResetPositions = () => {
    onChange({
      episode_layout: undefined,
      logo: logo ? { ...logo, ...DEFAULT_LOGO_LAYOUT } : undefined,
      title: title ? { ...title, ...DEFAULT_TITLE_LAYOUT } : undefined,
    });
  };

  const tabs: readonly LayerTabItem[] = [
    {
      id: "background",
      label: "Background",
      enabled: true,
    },
    {
      id: "episode",
      label: "Episode Badge",
      enabled: true,
    },
    {
      id: "logo",
      label: "Logo",
      enabled: Boolean(logo?.enabled),
      disabled: !hasLogo,
      disabledHint: !hasLogo ? "No logo asset available" : undefined,
      onToggle: toggleLogo,
    },
    {
      id: "title",
      label: "Title Text",
      enabled: Boolean(title?.enabled),
      onToggle: toggleTitle,
    },
  ];

  return (
    <div className="h-full flex flex-col gap-3 rounded-md border border-border-medium bg-elevated p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-text-primary min-w-0 truncate">
          Elements &amp; Placement
        </span>
        <button
          type="button"
          onClick={handleResetPositions}
          className="btn btn-sm btn-secondary"
        >
          Reset positions
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Thumbnail layers"
        className="grid grid-cols-2 gap-1 rounded border border-border-medium bg-base p-1"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <div
              key={tab.id}
              className={`flex items-center justify-between gap-1 min-w-0 rounded border px-2 py-1.5 transition-colors duration-150 motion-reduce:transition-none ${
                isActive
                  ? "border-accent bg-accent/20 text-accent"
                  : "border-border-subtle bg-card text-text-primary hover:bg-card-hover hover:border-border-medium"
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectTab(tab.id)}
                className="flex-1 min-w-0 text-left text-xs font-medium truncate cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
              >
                {tab.label}
              </button>
              {tab.onToggle && (
                <LayerToggleSwitch
                  label={tab.label}
                  checked={tab.enabled}
                  disabled={tab.disabled}
                  title={tab.disabledHint}
                  onToggle={tab.onToggle}
                />
              )}
            </div>
          );
        })}
      </div>

      <div role="tabpanel" aria-label={`${activeTab} inspector`}>
        {activeTab === "background" && (
          <BackgroundInspectorPanel
            framing={framing}
            hasBaseImage={hasBaseImage}
            onChange={onChange}
          />
        )}

        {activeTab === "episode" && (
          <EpisodeInspectorPanel
            config={config}
            episodeSize={episodeSize}
            onChange={onChange}
            onFontChange={onFontChange}
          />
        )}

        {activeTab === "logo" &&
          (logo?.enabled ? (
            <ThumbnailPlacementPad
              label="Logo"
              x={logo.x ?? DEFAULT_LOGO_LAYOUT.x}
              y={logo.y ?? DEFAULT_LOGO_LAYOUT.y}
              scale={logo.scale ?? DEFAULT_LOGO_LAYOUT.scale}
              minScale={0.4}
              maxScale={2.5}
              elementSize={logoSize}
              onChangeCoord={(newX, newY) =>
                onChange({ logo: { ...logo, x: newX, y: newY } })
              }
              onChangeScale={(newScale) =>
                onChange({ logo: { ...logo, scale: newScale } })
              }
            />
          ) : (
            <DisabledLayerPrompt
              message={
                hasLogo
                  ? "Logo layer is currently disabled."
                  : "No logo asset available for this game."
              }
              actionLabel={hasLogo ? "Enable Logo" : undefined}
              onEnable={hasLogo ? toggleLogo : undefined}
            />
          ))}

        {activeTab === "title" &&
          (title?.enabled ? (
            <div className="flex flex-col gap-3">
              <ThumbnailPlacementPad
                label="Title"
                x={title.x ?? DEFAULT_TITLE_LAYOUT.x}
                y={title.y ?? DEFAULT_TITLE_LAYOUT.y}
                scale={title.scale ?? DEFAULT_TITLE_LAYOUT.scale}
                minScale={0.4}
                maxScale={2.5}
                elementSize={titleSize}
                onChangeCoord={(newX, newY) =>
                  onChange({ title: { ...title, x: newX, y: newY } })
                }
                onChangeScale={(newScale) =>
                  onChange({ title: { ...title, scale: newScale } })
                }
              />

              <div className="flex flex-col gap-1 pt-2 border-t border-border-subtle">
                <label
                  htmlFor="thumbnail-title-override-input"
                  className="text-xs font-medium text-text-secondary"
                >
                  Custom title text
                </label>
                <input
                  id="thumbnail-title-override-input"
                  type="text"
                  placeholder={defaultTitle || "Game title"}
                  value={title.text_override || ""}
                  onChange={(e) =>
                    onChange({
                      title: { ...title, text_override: e.target.value },
                    })
                  }
                  className="h-8 bg-base border border-border-medium rounded px-2 text-xs text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-zinc-500 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
          ) : (
            <DisabledLayerPrompt
              message="Title Text layer is currently disabled."
              actionLabel="Enable Title Text"
              onEnable={toggleTitle}
            />
          ))}
      </div>
    </div>
  );
}
