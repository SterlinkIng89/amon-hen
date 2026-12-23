import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DuplicateWarningDialog from "../DuplicateWarningDialog";

describe("DuplicateWarningDialog", () => {
  it("renders nothing when closed", () => {
    render(
      <DuplicateWarningDialog
        isOpen={false}
        playlistName="Favorites"
        duplicateCount={1}
        totalCount={1}
        onAddAll={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("cancels without triggering add actions on Cancel click or Escape key", () => {
    const onAddAll = vi.fn();
    const onAddNewOnly = vi.fn();
    const onCancel = vi.fn();

    render(
      <DuplicateWarningDialog
        isOpen
        playlistName="Watch Later - Very Long Playlist Name For Wrapping Check"
        duplicateCount={2}
        totalCount={5}
        onAddAll={onAddAll}
        onAddNewOnly={onAddNewOnly}
        onCancel={onCancel}
      />,
    );

    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("Already added")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onAddAll).not.toHaveBeenCalled();
    expect(onAddNewOnly).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onAddAll).not.toHaveBeenCalled();
    expect(onAddNewOnly).not.toHaveBeenCalled();
  });

  it("distinguishes Add all and Add only new actions", () => {
    const onAddAll = vi.fn();
    const onAddNewOnly = vi.fn();
    const onCancel = vi.fn();

    render(
      <DuplicateWarningDialog
        isOpen
        playlistName="Saved"
        duplicateCount={2}
        totalCount={5}
        onAddAll={onAddAll}
        onAddNewOnly={onAddNewOnly}
        onCancel={onCancel}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add all (5)" }));
    expect(onAddAll).toHaveBeenCalledTimes(1);
    expect(onAddNewOnly).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Add only new (3)" }));
    expect(onAddNewOnly).toHaveBeenCalledTimes(1);
    expect(onAddAll).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("hides Add only new when all items are duplicates", () => {
    render(
      <DuplicateWarningDialog
        isOpen
        playlistName="Saved"
        duplicateCount={1}
        totalCount={1}
        onAddAll={vi.fn()}
        onAddNewOnly={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Add all anyway" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Add only new/ }),
    ).not.toBeInTheDocument();
  });
});
