import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import ThumbnailElementControls from "../ThumbnailElementControls";
import { TagThumbnailConfig } from "../../../types";

describe("ThumbnailElementControls", () => {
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

  it("defaults to Episode Badge tab when selectedElement is null and renders Font, Format, and Color controls", () => {
    const onChange = vi.fn();
    render(
      <ThumbnailElementControls
        config={baseConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
        selectedElement={null}
      />
    );

    const episodeTab = screen.getByRole("tab", { name: /Episode Badge/i });
    expect(episodeTab).toHaveAttribute("aria-selected", "true");

    expect(screen.getByLabelText(/^Font$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Format$/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Episode Top Right/i })).toBeInTheDocument();

    const whiteSwatch = screen.getByRole("button", { name: /Number color White/i });
    expect(whiteSwatch).toHaveAttribute("aria-pressed", "true");
    expect(whiteSwatch.querySelector("div")).toBeNull();
  });

  it("updates episode_layout and syncs episode_position when choosing a corner anchor", () => {
    const onChange = vi.fn();
    render(
      <ThumbnailElementControls
        config={baseConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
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
      <ThumbnailElementControls
        config={baseConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Episode Center Both/i }));

    expect(onChange).toHaveBeenCalledWith({
      episode_layout: {
        x: 0.5,
        y: 0.5,
        scale: 1,
      },
    });
  });

  it("calls onFontChange when provided, or falls back to onChange for font_family", () => {
    const onChange = vi.fn();
    const onFontChange = vi.fn();
    const { rerender } = render(
      <ThumbnailElementControls
        config={baseConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
        onFontChange={onFontChange}
      />
    );

    fireEvent.change(screen.getByLabelText(/^Font$/i), { target: { value: "Rubik" } });
    expect(onFontChange).toHaveBeenCalledWith("Rubik");
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <ThumbnailElementControls
        config={baseConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
      />
    );

    fireEvent.change(screen.getByLabelText(/^Font$/i), { target: { value: "Impact" } });
    expect(onChange).toHaveBeenCalledWith({ font_family: "Impact" });
  });

  it("switches tabs via tab bar and calls onSelectElement", () => {
    const onSelectElement = vi.fn();
    const onChange = vi.fn();
    render(
      <ThumbnailElementControls
        config={baseConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
        onSelectElement={onSelectElement}
      />
    );

    fireEvent.click(screen.getByRole("tab", { name: /Steam Logo/i }));
    expect(onSelectElement).toHaveBeenCalledWith("logo");

    const tlBtn = screen.getByRole("button", { name: /Logo Top Left/i });
    fireEvent.click(tlBtn);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        logo: expect.objectContaining({
          x: 0.18,
          y: 0.18,
        }),
      })
    );
  });

  it("automatically activates matching tab when selectedElement changes", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ThumbnailElementControls
        config={baseConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
        selectedElement="logo"
      />
    );

    expect(screen.getByRole("tab", { name: /Steam Logo/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByRole("button", { name: /Logo Center X/i })).toBeInTheDocument();

    rerender(
      <ThumbnailElementControls
        config={baseConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
        selectedElement="title"
      />
    );

    expect(screen.getByRole("tab", { name: /Title Text/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByRole("button", { name: /Title Bottom Center/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Custom title text/i)).toBeInTheDocument();
  });

  it("shows inline prompt when logo or title layer is disabled and disables logo switch when !hasLogo", () => {
    const onChange = vi.fn();
    const disabledConfig: TagThumbnailConfig = {
      ...baseConfig,
      logo: { enabled: false, x: 0.2, y: 0.2, scale: 1 },
      title: { enabled: false, x: 0.5, y: 0.85, scale: 1, color: "#ffffff" },
    };

    const { rerender } = render(
      <ThumbnailElementControls
        config={disabledConfig}
        hasLogo={false}
        defaultTitle="Control"
        onChange={onChange}
        selectedElement="logo"
      />
    );

    const logoSwitch = screen.getByRole("switch", { name: /Toggle Steam Logo layer/i });
    expect(logoSwitch).toBeDisabled();
    expect(screen.getByText(/No Steam logo asset available/i)).toBeInTheDocument();

    rerender(
      <ThumbnailElementControls
        config={disabledConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
        selectedElement="title"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Enable Title Text/i }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.objectContaining({
          enabled: true,
        }),
      })
    );
  });

  it("resets episode_layout, logo, and title positions and scales when clicking Reset positions", () => {
    const onChange = vi.fn();
    const customConfig: TagThumbnailConfig = {
      ...baseConfig,
      episode_layout: { x: 0.4, y: 0.4, scale: 1.5 },
      logo: { enabled: true, x: 0.7, y: 0.3, scale: 1.8 },
      title: { enabled: true, x: 0.2, y: 0.2, scale: 0.7, color: "#ffffff" },
    };

    render(
      <ThumbnailElementControls
        config={customConfig}
        hasLogo={true}
        defaultTitle="Control"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Reset positions/i }));
    expect(onChange).toHaveBeenCalledWith({
      episode_layout: undefined,
      logo: { enabled: true, x: 0.2, y: 0.2, scale: 1 },
      title: { enabled: true, x: 0.5, y: 0.85, scale: 1, color: "#ffffff" },
    });
  });
});
