import { ElementLayout, TagThumbnailConfig } from "../types";
import { ResizeHandleId, ThumbnailElementId } from "./thumbnailGenerator";

const ELEMENT_STATUS_LABELS: Record<ThumbnailElementId, string> = {
  logo: "Steam logo",
  title: "Title overlay",
  episode: "Episode badge",
};

export function formatCanvasStatusLabel(label: string | null): string | null {
  return label ? label.replace(/\s*•\s*/g, " - ") : null;
}

export function buildSelectionStatusText(
  selectedElement: ThumbnailElementId | null,
  config: Partial<TagThumbnailConfig>
): string | null {
  if (!selectedElement) return null;
  const layout: ElementLayout | undefined =
    selectedElement === "logo"
      ? config.logo
      : selectedElement === "title"
        ? config.title
        : config.episode_layout ?? { x: 0.85, y: 0.85, scale: 1 };
  if (!layout) return null;
  return `${ELEMENT_STATUS_LABELS[selectedElement]} - X ${Math.round(layout.x * 100)}% - Y ${Math.round(layout.y * 100)}% - ${Math.round((layout.scale ?? 1) * 100)}%`;
}

export interface CanvasCursorState {
  readonly activeResizeHandle: ResizeHandleId | null;
  readonly isDragging: boolean;
  readonly hoveredHandle: ResizeHandleId | null;
  readonly hoveredElement: ThumbnailElementId | null;
  readonly hasBaseImage: boolean;
}

export function getCanvasCursorClass({
  activeResizeHandle,
  isDragging,
  hoveredHandle,
  hoveredElement,
  hasBaseImage,
}: CanvasCursorState): string {
  if (activeResizeHandle) {
    return activeResizeHandle === "nw" || activeResizeHandle === "se"
      ? "cursor-nwse-resize"
      : "cursor-nesw-resize";
  }
  if (isDragging) {
    return "cursor-grabbing";
  }
  if (hoveredHandle) {
    return hoveredHandle === "nw" || hoveredHandle === "se"
      ? "cursor-nwse-resize"
      : "cursor-nesw-resize";
  }
  if (hoveredElement) {
    return "cursor-grab";
  }
  return hasBaseImage ? "cursor-grab" : "cursor-default";
}
