import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import ThumbnailPlacementPad from "../ThumbnailPlacementPad";
import {
  ANCHOR_PRESETS,
  AnchorPresetId,
  getPresetCoordinates,
} from "../../../utils/thumbnailSnap";

describe("ThumbnailPlacementPad", () => {
  const defaultProps = {
    label: "Logo",
    x: 0.25,
    y: 0.3,
    scale: 1,
    minScale: 0.4,
    maxScale: 2.5,
    onChangeCoord: vi.fn(),
    onChangeScale: vi.fn(),
  };

  it("renders all 9 anchor buttons with accessible aria-labels and inline SVG glyphs", () => {
    render(<ThumbnailPlacementPad {...defaultProps} />);

    const presetIds = Object.keys(ANCHOR_PRESETS) as AnchorPresetId[];
    expect(presetIds).toHaveLength(9);

    for (const id of presetIds) {
      const presetInfo = ANCHOR_PRESETS[id];
      const button = screen.getByRole("button", {
        name: `Logo ${presetInfo.label}`,
      });
      expect(button).toBeInTheDocument();
      expect(button.querySelector("svg")).toBeInTheDocument();
    }

    expect(screen.queryByText("TL")).not.toBeInTheDocument();
    expect(screen.queryByText("TC")).not.toBeInTheDocument();
    expect(screen.queryByText("TR")).not.toBeInTheDocument();
    expect(screen.queryByText("BR")).not.toBeInTheDocument();
  });

  it("calls onChangeCoord with getPresetCoordinates for each of the 9 anchor buttons", () => {
    const onChangeCoord = vi.fn();
    const elementSize = { halfW: 0.1, halfH: 0.08 };

    render(
      <ThumbnailPlacementPad
        {...defaultProps}
        elementSize={elementSize}
        onChangeCoord={onChangeCoord}
      />
    );

    const presetIds = Object.keys(ANCHOR_PRESETS) as AnchorPresetId[];
    for (const id of presetIds) {
      const presetInfo = ANCHOR_PRESETS[id];
      const expected = getPresetCoordinates(id, elementSize);
      const button = screen.getByRole("button", {
        name: `Logo ${presetInfo.label}`,
      });

      fireEvent.click(button);
      expect(onChangeCoord).toHaveBeenLastCalledWith(expected.x, expected.y);
    }

    expect(onChangeCoord).toHaveBeenCalledTimes(9);
  });

  it("highlights active anchor preset button based on current coordinates", () => {
    render(
      <ThumbnailPlacementPad
        {...defaultProps}
        x={0.95}
        y={0.05}
      />
    );

    const topRightBtn = screen.getByRole("button", { name: "Logo Top Right" });
    const topLeftBtn = screen.getByRole("button", { name: "Logo Top Left" });

    expect(topRightBtn).toHaveAttribute("aria-pressed", "true");
    expect(topRightBtn.className).toContain("border-accent");
    expect(topLeftBtn).toHaveAttribute("aria-pressed", "false");
  });

  it("calls onChangeCoord for Center X, Center Y, and Center Both buttons", () => {
    const onChangeCoord = vi.fn();
    render(
      <ThumbnailPlacementPad
        {...defaultProps}
        x={0.22}
        y={0.78}
        onChangeCoord={onChangeCoord}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Logo Center X" }));
    expect(onChangeCoord).toHaveBeenNthCalledWith(1, 0.5, 0.78);

    fireEvent.click(screen.getByRole("button", { name: "Logo Center Y" }));
    expect(onChangeCoord).toHaveBeenNthCalledWith(2, 0.22, 0.5);

    fireEvent.click(screen.getByRole("button", { name: "Logo Center Both" }));
    expect(onChangeCoord).toHaveBeenNthCalledWith(3, 0.5, 0.5);
  });

  it("displays percentage readout with tabular-nums and calls onChangeScale when moving Size slider", () => {
    const onChangeScale = vi.fn();
    render(
      <ThumbnailPlacementPad
        {...defaultProps}
        scale={1.25}
        onChangeScale={onChangeScale}
      />
    );

    const readout = screen.getByText("125%");
    expect(readout).toBeInTheDocument();
    expect(readout.className).toContain("tabular-nums");

    const slider = screen.getByRole("slider", { name: "Logo Size" });
    expect(slider).toHaveAttribute("min", "0.4");
    expect(slider).toHaveAttribute("max", "2.5");

    fireEvent.change(slider, { target: { value: "1.65" } });
    expect(onChangeScale).toHaveBeenCalledWith(1.65);
  });
});
