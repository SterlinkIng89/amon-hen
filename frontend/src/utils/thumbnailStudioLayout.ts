export type StudioLayoutMode = "compact" | "medium" | "wide" | "ultra";

export const STUDIO_LAYOUT_BREAKPOINTS = {
  medium: 760,
  wide: 1080,
  ultra: 1560,
} as const;

/**
 * Resolves the Thumbnail Studio layout mode from its container width in pixels.
 */
export function resolveStudioLayoutMode(width: number): StudioLayoutMode {
  if (width >= STUDIO_LAYOUT_BREAKPOINTS.ultra) {
    return "ultra";
  }
  if (width >= STUDIO_LAYOUT_BREAKPOINTS.wide) {
    return "wide";
  }
  if (width >= STUDIO_LAYOUT_BREAKPOINTS.medium) {
    return "medium";
  }
  return "compact";
}
