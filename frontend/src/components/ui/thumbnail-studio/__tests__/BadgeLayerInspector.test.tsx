import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom";
import type { TagThumbnailConfig } from "../../../../types";
import BadgeLayerInspector from "../BadgeLayerInspector";

const baseConfig: TagThumbnailConfig = {
  enabled: true,
  source_type: "steam",
  steam_asset_type: "hero",
  episode_position: "bottom-right",
  episode_format: "pad2",
  font_color: "#ffffff",
  font_family: "Montserrat",
  logo: {
    enabled: true,
    x: 0.2,
    y: 0.2,
    scale: 1,
  },
  title: {
    enabled: true,
    x: 0.5,
    y: 0.85,
    scale: 1,
    color: "#ffffff",
  },
};

describe("BadgeLayerInspector", () => {
  it("renders Font, Format, placement pad, and Color controls", () => {
    render(
      <BadgeLayerInspector
        config={baseConfig}
        onChange={vi.fn()}
        fontFamily="Montserrat"
        onFontChange={vi.fn()}
      />
    );

    expect(screen.getByLabelText(/^Font$/i)).toHaveValue("Montserrat");
    expect(screen.getByLabelText(/^Format$/i)).toHaveValue("pad2");
    expect(
      screen.getByRole("button", { name: /Episode Top Right/i })
    ).toBeInTheDocument();

    const whiteSwatch = screen.getByRole("button", {
      name: /Number color White/i,
    });
    expect(whiteSwatch).toHaveAttribute("aria-pressed", "true");
    expect(whiteSwatch.querySelector("div")).toBeNull();
  });

  it("updates episode_layout and syncs episode_position when choosing a corner anchor", () => {
    const onChange = vi.fn();
    render(
      <BadgeLayerInspector
        config={baseConfig}
        onChange={onChange}
        fontFamily="Montserrat"
        onFontChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Episode Top Right/i }));

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        episode_position: "top-right",
        episode_layout: expect.objectContaining({
          x: 0.82,
          y: 0.18,
          scale: 1,
        }),
      })
    );
  });

  it("updates episode_layout without changing episode_position for non-corner anchors", () => {
    const onChange = vi.fn();
    render(
      <BadgeLayerInspector
        config={baseConfig}
        onChange={onChange}
        fontFamily="Montserrat"
        onFontChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /^Episode Center$/i }));

    expect(onChange).toHaveBeenCalledWith({
      episode_layout: {
        x: 0.5,
        y: 0.5,
        scale: 1,
      },
    });
  });

  it("calls onFontChange when selecting a font", () => {
    const onChange = vi.fn();
    const onFontChange = vi.fn();
    render(
      <BadgeLayerInspector
        config={baseConfig}
        onChange={onChange}
        fontFamily="Montserrat"
        onFontChange={onFontChange}
      />
    );

    fireEvent.change(screen.getByLabelText(/^Font$/i), {
      target: { value: "Rubik" },
    });
    expect(onFontChange).toHaveBeenCalledWith("Rubik");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("updates episode_format, font_color, custom color, and episode scale", () => {
    const onChange = vi.fn();
    render(
      <BadgeLayerInspector
        config={baseConfig}
        onChange={onChange}
        fontFamily="Montserrat"
        onFontChange={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/^Format$/i), {
      target: { value: "ep" },
    });
    expect(onChange).toHaveBeenCalledWith({ episode_format: "ep" });

    fireEvent.click(screen.getByRole("button", { name: /Number color Cyan/i }));
    expect(onChange).toHaveBeenCalledWith({ font_color: "#00e5ff" });

    fireEvent.change(screen.getByLabelText(/Custom number color/i), {
      target: { value: "#123456" },
    });
    expect(onChange).toHaveBeenCalledWith({ font_color: "#123456" });

    fireEvent.change(screen.getByRole("slider", { name: "Episode Size" }), {
      target: { value: "1.5" },
    });
    expect(onChange).toHaveBeenCalledWith({
      episode_layout: expect.objectContaining({
        scale: 1.5,
      }),
    });
  });
});
