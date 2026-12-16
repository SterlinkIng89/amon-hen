import React from "react";
import { render, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import ThumbnailCanvasToolbar from "../ThumbnailCanvasToolbar";

describe("ThumbnailCanvasToolbar", () => {
  const defaultProps = {
    hasBaseImage: true,
    canUndo: true,
    canRedo: true,
    snapEnabled: true,
    showGrid: false,
    showSafeZone: false,
    statusText: null,
    onResetFraming: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onToggleSnap: vi.fn(),
    onToggleGrid: vi.fn(),
    onToggleSafeZone: vi.fn(),
  };

  it("renders toolbar buttons and handles clicks", () => {
    const { getByRole } = render(<ThumbnailCanvasToolbar {...defaultProps} />);

    const resetBtn = getByRole("button", { name: /reset framing/i });
    fireEvent.click(resetBtn);
    expect(defaultProps.onResetFraming).toHaveBeenCalledTimes(1);

    const undoBtn = getByRole("button", { name: "Undo" });
    fireEvent.click(undoBtn);
    expect(defaultProps.onUndo).toHaveBeenCalledTimes(1);

    const redoBtn = getByRole("button", { name: "Redo" });
    fireEvent.click(redoBtn);
    expect(defaultProps.onRedo).toHaveBeenCalledTimes(1);

    const snapBtn = getByRole("button", { name: /toggle magnetic grid snap/i });
    expect(snapBtn).toHaveAttribute("aria-pressed", "true");
    expect(snapBtn).toHaveTextContent("Snap");
    fireEvent.click(snapBtn);
    expect(defaultProps.onToggleSnap).toHaveBeenCalledTimes(1);

    const gridBtn = getByRole("button", { name: /show or hide 3x3 alignment grid/i });
    expect(gridBtn).toHaveAttribute("aria-pressed", "false");
    expect(gridBtn).toHaveTextContent("Grid");
    fireEvent.click(gridBtn);
    expect(defaultProps.onToggleGrid).toHaveBeenCalledTimes(1);

    const safeZoneBtn = getByRole("button", { name: /toggle youtube timestamp safe zone overlay/i });
    expect(safeZoneBtn).toHaveAttribute("aria-pressed", "false");
    expect(safeZoneBtn).toHaveTextContent("Safe zone");
    fireEvent.click(safeZoneBtn);
    expect(defaultProps.onToggleSafeZone).toHaveBeenCalledTimes(1);
  });

  it("renders statusText in the centered toolbar status slot", () => {
    const { getByTestId } = render(
      <ThumbnailCanvasToolbar
        {...defaultProps}
        statusText="Steam logo - X 50% - Y 20% - 100%"
      />
    );

    expect(getByTestId("canvas-toolbar-status")).toHaveTextContent(
      "Steam logo - X 50% - Y 20% - 100%"
    );
  });

  it("disables actions when conditions are not met", () => {
    const { getByRole } = render(
      <ThumbnailCanvasToolbar
        {...defaultProps}
        hasBaseImage={false}
        canUndo={false}
        canRedo={false}
      />
    );

    expect(getByRole("button", { name: /reset framing/i })).toBeDisabled();
    expect(getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(getByRole("button", { name: "Redo" })).toBeDisabled();
  });
});
