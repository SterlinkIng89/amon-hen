import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { BatchDescriptionConfirmModal } from "../BatchDescriptionConfirmModal";

describe("BatchDescriptionConfirmModal", () => {
  it("renders nothing when isOpen is false", () => {
    const { container } = render(
      <BatchDescriptionConfirmModal
        isOpen={false}
        targetCount={5}
        quotaUnits={250}
        descriptionPreview="Some description"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders video count, quota units, and description preview when open", () => {
    render(
      <BatchDescriptionConfirmModal
        isOpen={true}
        targetCount={5}
        quotaUnits={250}
        descriptionPreview="Detailed description preview\nLine 2"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText(/Confirm Description Update/i)).toBeInTheDocument();
    expect(screen.getByText(/5 videos/i)).toBeInTheDocument();
    expect(screen.getByText(/250 units/i)).toBeInTheDocument();
    expect(screen.getByText(/Detailed description preview/i)).toBeInTheDocument();
    expect(screen.getByText(/Line 2/i)).toBeInTheDocument();
  });

  it("calls onConfirm when confirm button is clicked", () => {
    const onConfirm = vi.fn();
    render(
      <BatchDescriptionConfirmModal
        isOpen={true}
        targetCount={2}
        quotaUnits={100}
        descriptionPreview="My preview"
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />
    );

    const confirmBtn = screen.getByRole("button", { name: /Apply & update YouTube/i });
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when cancel button is clicked", () => {
    const onClose = vi.fn();
    render(
      <BatchDescriptionConfirmModal
        isOpen={true}
        targetCount={2}
        quotaUnits={100}
        descriptionPreview="My preview"
        onConfirm={vi.fn()}
        onClose={onClose}
      />
    );

    const cancelBtn = screen.getByRole("button", { name: /Cancel/i });
    fireEvent.click(cancelBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape key press", () => {
    const onClose = vi.fn();
    render(
      <BatchDescriptionConfirmModal
        isOpen={true}
        targetCount={2}
        quotaUnits={100}
        descriptionPreview="My preview"
        onConfirm={vi.fn()}
        onClose={onClose}
      />
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores Escape and disables actions while isUpdating is true", () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(
      <BatchDescriptionConfirmModal
        isOpen={true}
        targetCount={2}
        quotaUnits={100}
        descriptionPreview="My preview"
        onConfirm={onConfirm}
        onClose={onClose}
        isUpdating={true}
      />
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Close dialog/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Cancel/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Apply & update YouTube/i })).toBeDisabled();
  });

  it("disables confirmation when description preview is blank or target count is zero", () => {
    const { rerender } = render(
      <BatchDescriptionConfirmModal
        isOpen={true}
        targetCount={0}
        quotaUnits={0}
        descriptionPreview="Valid preview"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: /Apply & update YouTube/i })).toBeDisabled();

    rerender(
      <BatchDescriptionConfirmModal
        isOpen={true}
        targetCount={2}
        quotaUnits={100}
        descriptionPreview="   "
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: /Apply & update YouTube/i })).toBeDisabled();
  });

  it("renders accessible dialog metadata and operation summary", () => {
    render(
      <BatchDescriptionConfirmModal
        isOpen={true}
        targetCount={1}
        quotaUnits={50}
        descriptionPreview="Preview text"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-labelledby", "batch-desc-confirm-title");
    expect(dialog).toHaveAttribute("aria-describedby", "batch-desc-confirm-summary");
    expect(screen.getByText(/1 video/i)).toBeInTheDocument();
    expect(screen.getByText(/Replace/i, { selector: "span" })).toBeInTheDocument();
  });
});
