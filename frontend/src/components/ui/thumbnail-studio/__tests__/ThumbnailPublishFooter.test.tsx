import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ThumbnailPublishFooter from "../ThumbnailPublishFooter";
import type { StudioPublishAction } from "../studioTypes";

describe("ThumbnailPublishFooter", () => {
  it("renders hint and action buttons in order and triggers onClick", () => {
    const onSave = vi.fn();
    const onPublish = vi.fn();
    const actions: readonly StudioPublishAction[] = [
      { id: "download", label: "Download PNG", variant: "secondary", onClick: onSave },
      { id: "publish", label: "Publish to YouTube", variant: "primary", onClick: onPublish },
    ];

    render(
      <ThumbnailPublishFooter
        actions={actions}
        hint="Design edits save automatically. Publishing updates YouTube."
      />
    );

    expect(
      screen.getByText("Design edits save automatically. Publishing updates YouTube.")
    ).toBeInTheDocument();

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveTextContent("Download PNG");
    expect(buttons[1]).toHaveTextContent("Publish to YouTube");

    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it("shows busyLabel, sets aria-busy, and disables button while busy", () => {
    const onPublish = vi.fn();
    const onReset = vi.fn();
    const actions: readonly StudioPublishAction[] = [
      {
        id: "publish",
        label: "Publish to YouTube",
        busyLabel: "Publishing...",
        variant: "primary",
        busy: true,
        onClick: onPublish,
      },
      {
        id: "reset",
        label: "Reset",
        variant: "secondary",
        disabled: true,
        onClick: onReset,
      },
    ];

    render(
      <ThumbnailPublishFooter
        actions={actions}
        hint="Changes save automatically."
      />
    );

    const busyBtn = screen.getByRole("button", { name: "Publishing..." });
    expect(busyBtn).toBeDisabled();
    expect(busyBtn).toHaveAttribute("aria-busy", "true");
    fireEvent.click(busyBtn);
    expect(onPublish).not.toHaveBeenCalled();

    const disabledBtn = screen.getByRole("button", { name: "Reset" });
    expect(disabledBtn).toBeDisabled();
    fireEvent.click(disabledBtn);
    expect(onReset).not.toHaveBeenCalled();
  });

  it("renders error status with role='alert' and success status with role='status'", () => {
    const { rerender } = render(
      <ThumbnailPublishFooter
        actions={[]}
        hint="Changes save automatically."
        status={{ type: "error", message: "Upload failed: quota exceeded." }}
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Upload failed: quota exceeded.");

    rerender(
      <ThumbnailPublishFooter
        actions={[]}
        hint="Changes save automatically."
        status={{ type: "success", message: "Thumbnail updated on YouTube." }}
      />
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Thumbnail updated on YouTube.");
  });

  it("uses flex-wrap and min-w-0 so content wraps on narrow widths without horizontal overflow", () => {
    const actions: readonly StudioPublishAction[] = [
      { id: "a", label: "Download cover", variant: "secondary", onClick: vi.fn() },
      { id: "b", label: "Upload to YouTube", variant: "primary", onClick: vi.fn() },
    ];

    const { container } = render(
      <ThumbnailPublishFooter
        actions={actions}
        hint="Design edits save automatically. Publishing updates YouTube."
      />
    );

    const footer = container.querySelector("footer");
    expect(footer).toHaveClass("min-w-0", "w-full");

    const row = footer?.firstElementChild;
    expect(row).toHaveClass("flex-wrap", "min-w-0");

    const buttonsGroup = row?.lastElementChild;
    expect(buttonsGroup).toHaveClass("flex-wrap", "min-w-0");
  });
});
