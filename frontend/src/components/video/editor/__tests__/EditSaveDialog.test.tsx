import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { EditSaveDialog } from "../EditSaveDialog";
import type { EditPlan } from "../../../../utils/videoEdits";

const TWO_HOURS_MS = 7_200_000;
const FORTY_FIVE_MIN_MS = 45 * 60 * 1000;
const SEVENTY_FIVE_MIN_MS = 75 * 60 * 1000;

const samplePlan: EditPlan = {
  durationMs: TWO_HOURS_MS,
  splits: [FORTY_FIVE_MIN_MS, SEVENTY_FIVE_MIN_MS],
  removed: [{ startMs: FORTY_FIVE_MIN_MS, endMs: SEVENTY_FIVE_MIN_MS }],
};

afterEach(() => {
  cleanup();
});

describe("EditSaveDialog", () => {
  it("shows filename, removed interval, durations, pending kept notice, backup policy, and local-only YouTube disclaimer", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <EditSaveDialog
        plan={samplePlan}
        pendingCount={1}
        path="C:\\Videos\\session-01.mp4"
        hasOriginal={false}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /save edited video/i });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("session-01.mp4");

    // Removed interval and duration summary (2:00:00 original - 30:00 removed = 1:30:00 final)
    expect(screen.getByTestId("save-dialog-original")).toHaveTextContent("2:00:00");
    expect(screen.getByTestId("save-dialog-removed")).toHaveTextContent("30:00");
    expect(screen.getByTestId("save-dialog-final")).toHaveTextContent("1:30:00");
    expect(screen.getByTestId("save-dialog-removed-list")).toHaveTextContent("45:00");
    expect(screen.getByTestId("save-dialog-removed-list")).toHaveTextContent("1:15:00");

    // Pending suggestion kept notice (never implies deletion)
    expect(dialog).toHaveTextContent(/1 pending suggestion/i);
    expect(dialog).toHaveTextContent(/kept/i);

    // Backup location policy and local-only YouTube disclaimer
    expect(dialog).toHaveTextContent(/original/i);
    expect(dialog).toHaveTextContent(/backup/i);
    expect(dialog).toHaveTextContent(/local/i);
    expect(dialog).toHaveTextContent(/youtube/i);
  });

  it("defaults to Precise mode, explains Fast compatibility, and passes selected mode on confirm", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <EditSaveDialog
        plan={samplePlan}
        pendingCount={0}
        path="/recordings/match.mp4"
        hasOriginal={true}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const preciseRadio = screen.getByRole("radio", { name: /precise/i });
    const fastRadio = screen.getByRole("radio", { name: /fast/i });
    expect(preciseRadio).toBeChecked();
    expect(fastRadio).not.toBeChecked();
    expect(screen.getByRole("dialog")).toHaveTextContent(/keyframe|compatibility/i);
    expect(screen.getByRole("dialog")).toHaveTextContent(/existing original backup/i);

    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("precise");

    fireEvent.click(fastRadio);
    expect(fastRadio).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save edited video" }));
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onConfirm).toHaveBeenLastCalledWith("fast");
  });

  it("cancels without confirming via Cancel button or Escape key", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <EditSaveDialog
        plan={samplePlan}
        pendingCount={2}
        path="C:/videos/test.mp4"
        hasOriginal={false}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("keeps long paths inspectable, pins totals/backup/actions outside scrollable intervals, and focuses Cancel", () => {
    const longPath =
      "C:\\Users\\Developer\\Videos\\Recordings\\2026\\Ultrawide_Capture\\very-long-session-filename-with-extra-metadata-and-segments-final-v2.mp4";
    const manyCuts = Array.from({ length: 18 }, (_, i) => ({
      startMs: i * 60_000,
      endMs: i * 60_000 + 20_000,
    }));
    const manyCutsPlan: EditPlan = {
      durationMs: TWO_HOURS_MS,
      splits: manyCuts.flatMap((c) => [c.startMs, c.endMs]),
      removed: manyCuts,
    };

    render(
      <EditSaveDialog
        plan={manyCutsPlan}
        pendingCount={3}
        path={longPath}
        hasOriginal={true}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /save edited video/i });
    const shell = dialog.firstElementChild;
    expect(shell).not.toBeNull();
    expect(shell?.className).toContain("max-w-lg");
    expect(shell?.className).toContain("overflow-hidden");

    const pathEl = screen.getByTestId("save-dialog-path");
    expect(pathEl).toHaveTextContent(longPath);
    expect(pathEl).toHaveAttribute("title", longPath);
    expect(pathEl.className).toContain("break-all");

    const listEl = screen.getByTestId("save-dialog-removed-list");
    expect(listEl.className).toContain("overflow-y-auto");
    expect(listEl.querySelectorAll("li")).toHaveLength(18);

    const backupEl = screen.getByTestId("save-dialog-backup-policy");
    expect(listEl.contains(backupEl)).toBe(false);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(listEl.contains(screen.getByRole("button", { name: "Cancel" }))).toBe(false);
    expect(listEl.contains(screen.getByRole("button", { name: "Save edited video" }))).toBe(false);
  });
});
