import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import PlaylistBulkActionBar from "../PlaylistBulkActionBar";

describe("PlaylistBulkActionBar", () => {
  const onClearSelection = vi.fn();
  const onUpdateVisibility = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when selectedCount is 0", () => {
    const { container } = render(
      <PlaylistBulkActionBar
        selectedCount={0}
        onClearSelection={onClearSelection}
        onUpdateVisibility={onUpdateVisibility}
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  it("renders singular and plural selection counts", () => {
    const { rerender } = render(
      <PlaylistBulkActionBar
        selectedCount={1}
        onClearSelection={onClearSelection}
        onUpdateVisibility={onUpdateVisibility}
      />,
    );

    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("playlist selected")).toBeInTheDocument();

    rerender(
      <PlaylistBulkActionBar
        selectedCount={4}
        onClearSelection={onClearSelection}
        onUpdateVisibility={onUpdateVisibility}
      />,
    );

    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("playlists selected")).toBeInTheDocument();
  });

  it("opens visibility menu, dispatches selected option once, and closes", () => {
    render(
      <PlaylistBulkActionBar
        selectedCount={3}
        onClearSelection={onClearSelection}
        onUpdateVisibility={onUpdateVisibility}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Set Visibility" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: /Unlisted/i }));

    expect(onUpdateVisibility).toHaveBeenCalledTimes(1);
    expect(onUpdateVisibility).toHaveBeenCalledWith("unlisted");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes visibility menu on Escape key", () => {
    render(
      <PlaylistBulkActionBar
        selectedCount={2}
        onClearSelection={onClearSelection}
        onUpdateVisibility={onUpdateVisibility}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Set Visibility" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("calls onClearSelection once when clear button is clicked", () => {
    render(
      <PlaylistBulkActionBar
        selectedCount={2}
        onClearSelection={onClearSelection}
        onUpdateVisibility={onUpdateVisibility}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it("disables controls and shows Updating state while isUpdating is true", () => {
    render(
      <PlaylistBulkActionBar
        selectedCount={2}
        isUpdating
        onClearSelection={onClearSelection}
        onUpdateVisibility={onUpdateVisibility}
      />,
    );

    const updateBtn = screen.getByRole("button", { name: /Updating/i });
    const clearBtn = screen.getByRole("button", { name: "Clear selection" });

    expect(updateBtn).toBeDisabled();
    expect(clearBtn).toBeDisabled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
