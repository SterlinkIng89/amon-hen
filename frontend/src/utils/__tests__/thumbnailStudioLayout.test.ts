import { describe, it, expect } from "vitest";
import {
  STUDIO_LAYOUT_BREAKPOINTS,
  resolveStudioLayoutMode,
} from "../thumbnailStudioLayout";

describe("resolveStudioLayoutMode", () => {
  it("exposes the expected container width breakpoints", () => {
    expect(STUDIO_LAYOUT_BREAKPOINTS).toEqual({
      medium: 760,
      wide: 1080,
      ultra: 1560,
    });
  });

  it("maps boundary widths to the matching layout mode", () => {
    expect(resolveStudioLayoutMode(0)).toBe("compact");
    expect(resolveStudioLayoutMode(759)).toBe("compact");
    expect(resolveStudioLayoutMode(760)).toBe("medium");
    expect(resolveStudioLayoutMode(1079)).toBe("medium");
    expect(resolveStudioLayoutMode(1080)).toBe("wide");
    expect(resolveStudioLayoutMode(1559)).toBe("wide");
    expect(resolveStudioLayoutMode(1560)).toBe("ultra");
    expect(resolveStudioLayoutMode(2400)).toBe("ultra");
  });

  it("falls back to compact for negative or non-finite widths", () => {
    expect(resolveStudioLayoutMode(-100)).toBe("compact");
    expect(resolveStudioLayoutMode(Number.NaN)).toBe("compact");
  });
});
