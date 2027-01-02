import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import {
  EditSaveProgressDialog,
  formatStageLabel,
} from "../EditSaveProgressDialog";

afterEach(() => {
  cleanup();
});

describe("EditSaveProgressDialog", () => {
  it("renders formatted ETA beside the stage label", () => {
    render(
      <EditSaveProgressDialog
        mode="precise"
        stage="render"
        percent={42}
        etaSeconds={80}
        cancellable={true}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent(
      "Rendering - Precise mode - ~1m 20s left",
    );
    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent("42%");
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "42",
    );
  });

  it("shows Estimating... during warm-up when etaSeconds is missing", () => {
    render(
      <EditSaveProgressDialog
        mode="fast"
        stage="render"
        percent={5}
        etaSeconds={null}
        cancellable={true}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent(
      "Rendering - Fast mode - Estimating...",
    );
  });

  it("renders transfer stage label and keeps it cancellable", () => {
    const onCancel = vi.fn();
    expect(formatStageLabel("transfer")).toBe("Transferring to library drive");

    render(
      <EditSaveProgressDialog
        mode="precise"
        stage="transfer"
        percent={80}
        etaSeconds={25}
        cancellable={true}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByTestId("edit-save-progress")).toHaveTextContent(
      "Transferring to library drive - Precise mode - ~25s left",
    );
    const cancelBtn = screen.getByRole("button", { name: /Cancel save/i });
    expect(cancelBtn).toBeInTheDocument();
    fireEvent.click(cancelBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("keeps Continue in background enabled even during commit while hiding Cancel", () => {
    const onBackground = vi.fn();
    const onCancel = vi.fn();

    render(
      <EditSaveProgressDialog
        mode="precise"
        stage="commit"
        percent={95}
        etaSeconds={null}
        cancellable={false}
        onCancel={onCancel}
        onBackground={onBackground}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /Cancel save/i }),
    ).not.toBeInTheDocument();
    const bgBtn = screen.getByRole("button", {
      name: "Continue in background",
    });
    expect(bgBtn).toBeEnabled();
    fireEvent.click(bgBtn);
    expect(onBackground).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("calls onBackground and onCancel independently when both are visible", () => {
    const onBackground = vi.fn();
    const onCancel = vi.fn();

    render(
      <EditSaveProgressDialog
        mode="precise"
        stage="render"
        percent={30}
        etaSeconds={45}
        cancellable={true}
        onCancel={onCancel}
        onBackground={onBackground}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Continue in background" }),
    );
    expect(onBackground).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });
});
