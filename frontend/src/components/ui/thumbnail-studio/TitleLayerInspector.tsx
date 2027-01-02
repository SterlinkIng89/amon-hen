import { useId } from "react";
import type { TagThumbnailConfig, TitleLayer } from "../../../types";
import { getElementHalfDimensions } from "../../../utils/thumbnailSnap";
import { THUMBNAIL_FONTS } from "../../../utils/thumbnailFont";
import { ThumbnailPlacementPad } from "../ThumbnailPlacementPad";

export interface TitleLayerInspectorProps {
  readonly config: TagThumbnailConfig;
  readonly onChange: (patch: Partial<TagThumbnailConfig>) => void;
  readonly fontFamily: string;
  readonly onFontChange: (font: string) => void;
}

const DEFAULT_TITLE_LAYOUT: TitleLayer = {
  enabled: true,
  x: 0.5,
  y: 0.85,
  scale: 1,
  color: "#ffffff",
};

const DARK_SELECT_CLASS =
  "h-8 w-full bg-base border border-border-medium rounded px-2 text-xs text-text-primary outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-zinc-500 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring cursor-pointer [color-scheme:dark]";
const DARK_OPTION_CLASS = "bg-elevated text-text-primary";

export default function TitleLayerInspector({
  config,
  onChange,
  fontFamily,
  onFontChange,
}: TitleLayerInspectorProps) {
  const titleInputId = useId();
  const fontSelectId = useId();

  const title = config.title ?? DEFAULT_TITLE_LAYOUT;
  const titleSize = getElementHalfDimensions("title", config);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ThumbnailPlacementPad
        label="Title"
        x={title.x}
        y={title.y}
        scale={title.scale}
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

      <div className="flex flex-col gap-2.5 pt-2 border-t border-border-subtle">
        <div className="flex flex-col gap-1 min-w-0">
          <label
            htmlFor={titleInputId}
            className="text-xs font-medium text-text-secondary"
          >
            Custom title text
          </label>
          <input
            id={titleInputId}
            type="text"
            placeholder="Game title"
            value={title.text_override || ""}
            onChange={(e) =>
              onChange({
                title: { ...title, text_override: e.target.value },
              })
            }
            className="h-8 w-full bg-base border border-border-medium rounded px-2 text-xs text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-zinc-500 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>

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
      </div>
    </div>
  );
}
