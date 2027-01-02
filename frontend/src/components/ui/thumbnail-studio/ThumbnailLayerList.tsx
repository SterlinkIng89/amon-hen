import { useRef } from "react";
import type { KeyboardEvent } from "react";
import { Eye, EyeOff, Hash, Image as ImageIcon, Sparkles, Type } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { iconSizes } from "../iconSizes";
import type { StudioLayerId } from "./studioTypes";

export interface StudioLayerRow {
  readonly id: StudioLayerId;
  readonly label: string;
  readonly sourceSummary: string;
  readonly previewUrl?: string;
  readonly visible?: boolean;
}

export interface ThumbnailLayerListProps {
  readonly layers: readonly StudioLayerRow[];
  readonly selected: StudioLayerId | null;
  readonly orientation: "vertical" | "horizontal";
  readonly onSelect: (id: StudioLayerId) => void;
  readonly onToggleVisible: (id: StudioLayerId, visible: boolean) => void;
}

const SEGMENT_BUTTON_BASE =
  "min-h-8 flex items-center rounded border transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base disabled:opacity-40 disabled:cursor-not-allowed";
const SEGMENT_BUTTON_ACTIVE = "bg-accent/15 border-accent text-accent";
const SEGMENT_BUTTON_IDLE =
  "bg-card border-border-subtle text-text-secondary hover:bg-card-hover hover:border-border-medium hover:text-text-primary";

const LAYER_ICONS: Record<StudioLayerId, LucideIcon> = {
  background: ImageIcon,
  logo: Sparkles,
  badge: Hash,
  title: Type,
};

export default function ThumbnailLayerList({
  layers,
  selected,
  orientation,
  onSelect,
  onToggleVisible,
}: ThumbnailLayerListProps) {
  const buttonRefs = useRef<Partial<Record<StudioLayerId, HTMLButtonElement | null>>>({});

  if (layers.length === 0) {
    return (
      <div className="rounded border border-border-subtle bg-card px-3 py-2 text-xs text-text-secondary">
        No layers available.
      </div>
    );
  }

  const moveSelection = (currentIndex: number, delta: 1 | -1) => {
    const nextIndex = (currentIndex + delta + layers.length) % layers.length;
    const nextLayer = layers[nextIndex];
    onSelect(nextLayer.id);
    buttonRefs.current[nextLayer.id]?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      moveSelection(index, 1);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      moveSelection(index, -1);
    }
  };

  const isHorizontal = orientation === "horizontal";

  return (
    <div
      role="group"
      aria-label="Thumbnail layers"
      className={
        isHorizontal
          ? "flex flex-row gap-2 w-full min-w-0 max-w-full overflow-x-auto pb-1"
          : "flex flex-col gap-1.5 w-full min-w-0"
      }
    >
      {layers.map((layer, index) => {
        const isSelected = selected === layer.id;
        const isToggleable = layer.visible !== undefined;
        const isHidden = layer.visible === false;
        const FallbackIcon = LAYER_ICONS[layer.id];

        return (
          <div
            key={layer.id}
            className={`flex items-stretch gap-1 min-w-0 ${isHorizontal ? "shrink-0" : "w-full"}`}
          >
            <button
              ref={(el) => {
                buttonRefs.current[layer.id] = el;
              }}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(layer.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={`${SEGMENT_BUTTON_BASE} ${
                isSelected ? SEGMENT_BUTTON_ACTIVE : SEGMENT_BUTTON_IDLE
              } flex-1 min-w-0 justify-start text-left gap-2 px-2 py-1.5 ${
                isHidden ? "opacity-60" : ""
              }`}
            >
              <span className="h-7 w-10 shrink-0 rounded-sm border border-border-subtle bg-base overflow-hidden flex items-center justify-center">
                {layer.previewUrl ? (
                  <img
                    src={layer.previewUrl}
                    alt=""
                    aria-hidden="true"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <FallbackIcon
                    size={iconSizes.metadata}
                    className="shrink-0"
                    aria-hidden="true"
                  />
                )}
              </span>

              <span className="min-w-0 flex-1 flex flex-col">
                <span className="text-xs font-medium leading-tight truncate">
                  {layer.label}
                </span>
                <span className="text-[11px] leading-tight text-text-secondary truncate">
                  {layer.sourceSummary}
                </span>
              </span>
            </button>

            {isToggleable && (
              <button
                type="button"
                aria-label={layer.visible ? `Hide ${layer.label}` : `Show ${layer.label}`}
                aria-pressed={layer.visible}
                onClick={() => onToggleVisible(layer.id, !layer.visible)}
                className={`${SEGMENT_BUTTON_BASE} ${SEGMENT_BUTTON_IDLE} ${
                  layer.visible ? "" : "opacity-70 hover:opacity-100"
                } w-8 shrink-0 justify-center`}
              >
                {layer.visible ? (
                  <Eye size={iconSizes.metadata} aria-hidden="true" />
                ) : (
                  <EyeOff size={iconSizes.metadata} aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
