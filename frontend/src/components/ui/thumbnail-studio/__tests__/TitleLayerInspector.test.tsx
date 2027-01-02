import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom";
import type { TagThumbnailConfig } from "../../../../types";
import TitleLayerInspector from "../TitleLayerInspector";

const baseConfig: TagThumbnailConfig = {
  enabled: true,
  source_type: "steam",
  steam_asset_type: "hero",
  episode_position: "bottom-right",
  episode_format: "pad2",
  font_color: "#ffffff",
  font_family: "Montserrat",
  title: {
    enabled: true,
    x: 0.5,
    y: 0.85,
    scale: 1,
    color: "#ffffff",
  },
};

describe("TitleLayerInspector", () => {
  it("renders placement pad, custom title input, and font selector", () => {
    render(
      <TitleLayerInspector
        config={baseConfig}
        onChange={vi.fn()}
        fontFamily="Montserrat"
        onFontChange={vi.fn()}
      />
    );

    expect(
      screen.getByRole("button", { name: /Title Bottom Center/i })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Custom title text/i)).toHaveValue("");
    expect(screen.getByLabelText(/^Font$/i)).toHaveValue("Montserrat");
  });

  it("updates title placement and scale while preserving existing title fields", () => {
    const onChange = vi.fn();
    render(
      <TitleLayerInspector
        config={baseConfig}
        onChange={onChange}
        fontFamily="Montserrat"
        onFontChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /^Title Center$/i }));
    expect(onChange).toHaveBeenCalledWith({
      title: {
        enabled: true,
        x: 0.5,
        y: 0.5,
        scale: 1,
        color: "#ffffff",
      },
    });

    fireEvent.change(screen.getByRole("slider", { name: "Title Size" }), {
      target: { value: "1.4" },
    });
    expect(onChange).toHaveBeenCalledWith({
      title: {
        enabled: true,
        x: 0.5,
        y: 0.85,
        scale: 1.4,
        color: "#ffffff",
      },
    });
  });

  it("updates title text_override and calls onFontChange", () => {
    const onChange = vi.fn();
    const onFontChange = vi.fn();
    render(
      <TitleLayerInspector
        config={baseConfig}
        onChange={onChange}
        fontFamily="Montserrat"
        onFontChange={onFontChange}
      />
    );

    fireEvent.change(screen.getByLabelText(/Custom title text/i), {
      target: { value: "My Custom Title" },
    });
    expect(onChange).toHaveBeenCalledWith({
      title: {
        enabled: true,
        x: 0.5,
        y: 0.85,
        scale: 1,
        color: "#ffffff",
        text_override: "My Custom Title",
      },
    });

    fireEvent.change(screen.getByLabelText(/^Font$/i), {
      target: { value: "Rubik" },
    });
    expect(onFontChange).toHaveBeenCalledWith("Rubik");
  });

  it("uses default title layout when config.title is undefined", () => {
    const onChange = vi.fn();
    const configWithoutTitle: TagThumbnailConfig = {
      ...baseConfig,
      title: undefined,
    };

    render(
      <TitleLayerInspector
        config={configWithoutTitle}
        onChange={onChange}
        fontFamily="Montserrat"
        onFontChange={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/Custom title text/i), {
      target: { value: "Fallback Title" },
    });
    expect(onChange).toHaveBeenCalledWith({
      title: {
        enabled: true,
        x: 0.5,
        y: 0.85,
        scale: 1,
        color: "#ffffff",
        text_override: "Fallback Title",
      },
    });
  });
});
