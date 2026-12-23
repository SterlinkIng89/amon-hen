import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { AnalysisSettingsSection } from "../AnalysisSettingsSection";
import { useAnalysisStatus } from "../../../hooks/useAnalysisStatus";
import { backend } from "../../../../wailsjs/go/models";

vi.mock("../../../hooks/useAnalysisStatus", () => ({
  useAnalysisStatus: vi.fn(),
}));

function makeStatus(
  overrides: Partial<backend.AnalysisStatus> = {},
): backend.AnalysisStatus {
  return backend.AnalysisStatus.createFrom({
    settings: {
      waveform: false,
      pauses: false,
      paused: false,
      ...(overrides.settings ?? {}),
    },
    sequence: 1,
    state: "disabled",
    currentPath: "",
    message: "",
    total: 0,
    completed: 0,
    failed: 0,
    percent: 0,
    ...overrides,
  });
}

describe("AnalysisSettingsSection", () => {
  const mockRefresh = vi.fn().mockResolvedValue(undefined);
  const mockSave = vi.fn().mockResolvedValue(undefined);
  const mockCommand = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus(),
      busy: false,
      error: null,
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });
  });

  it("renders both toggles off for fresh settings and persists them independently", () => {
    render(<AnalysisSettingsSection />);

    const waveformToggle = screen.getByRole("switch", {
      name: /automatic audio waveforms/i,
    });
    const pausesToggle = screen.getByRole("switch", {
      name: /automatic visual pause analysis/i,
    });

    expect(waveformToggle).toHaveAttribute("aria-checked", "false");
    expect(pausesToggle).toHaveAttribute("aria-checked", "false");

    fireEvent.click(waveformToggle);
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        waveform: true,
        pauses: false,
        paused: false,
      }),
    );

    fireEvent.click(pausesToggle);
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        waveform: false,
        pauses: true,
        paused: false,
      }),
    );

    // Clear analysis cache must stay disabled when queue is not paused
    expect(
      screen.getByRole("button", { name: /clear analysis cache/i }),
    ).toBeDisabled();
  });

  it("shows explanatory copy for untouched recordings, first track, low-motion pauses, and restarts", () => {
    render(<AnalysisSettingsSection />);

    expect(screen.getByText(/no recording is modified/i)).toBeInTheDocument();
    expect(screen.getByText(/first audio track/i)).toBeInTheDocument();
    expect(screen.getByText(/two minutes of low motion/i)).toBeInTheDocument();
    expect(screen.getByText(/first scan/i)).toBeInTheDocument();
    expect(screen.getByText(/restart/i)).toBeInTheDocument();
  });

  it("shows running state with progress, basename, percent, and disables clearing", () => {
    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus({
        settings: { waveform: true, pauses: true, paused: false },
        state: "running",
        currentPath:
          "C:\\Recordings\\VeryLongFolderName\\super-long-gameplay-recording-file-2026-12-22.mp4",
        completed: 2,
        total: 5,
        failed: 1,
        percent: 42,
      }),
      busy: false,
      error: null,
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });

    render(<AnalysisSettingsSection />);

    expect(screen.getByText("Running")).toBeInTheDocument();
    const progress = screen.getByRole("progressbar");
    expect(progress).toHaveAttribute("value", "42");
    expect(screen.getByText("2/5")).toBeInTheDocument();
    expect(screen.getByText("42%", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText(/1 failed/i)).toBeInTheDocument();

    const currentFile = screen.getByText(
      "super-long-gameplay-recording-file-2026-12-22.mp4",
    );
    expect(currentFile).toHaveAttribute(
      "title",
      "C:\\Recordings\\VeryLongFolderName\\super-long-gameplay-recording-file-2026-12-22.mp4",
    );

    expect(
      screen.getByRole("button", { name: /clear analysis cache/i }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /^pause$/i }));
    expect(mockCommand).toHaveBeenCalledWith("pause");

    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(mockCommand).toHaveBeenCalledWith("cancel");

    fireEvent.click(screen.getByRole("button", { name: /retry failures/i }));
    expect(mockCommand).toHaveBeenCalledWith("retry-failed");
  });

  it("distinguishes waiting, idle, failed, and paused states", () => {
    const { rerender } = render(<AnalysisSettingsSection />);
    expect(screen.getByText("Disabled")).toBeInTheDocument();

    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus({
        settings: { waveform: true, pauses: false, paused: false },
        state: "waiting",
        message: "Waiting for foreground activity to finish",
        total: 3,
        completed: 1,
      }),
      busy: false,
      error: null,
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });
    rerender(<AnalysisSettingsSection />);
    expect(screen.getByText("Waiting")).toBeInTheDocument();
    expect(
      screen.getByText("Waiting for foreground activity to finish"),
    ).toBeInTheDocument();

    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus({
        settings: { waveform: true, pauses: false, paused: false },
        state: "idle",
        total: 3,
        completed: 3,
      }),
      busy: false,
      error: null,
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });
    rerender(<AnalysisSettingsSection />);
    expect(screen.getByText("Idle")).toBeInTheDocument();

    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus({
        settings: { waveform: true, pauses: false, paused: false },
        state: "failed",
        message: "ffmpeg exited with error",
        total: 2,
        completed: 1,
        failed: 1,
      }),
      busy: false,
      error: null,
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });
    rerender(<AnalysisSettingsSection />);
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("ffmpeg exited with error")).toBeInTheDocument();
  });

  it("requires explicit confirmation before clearing cache when paused and idle", async () => {
    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus({
        settings: { waveform: false, pauses: false, paused: true },
        state: "paused",
        total: 4,
        completed: 2,
      }),
      busy: false,
      error: null,
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });

    render(<AnalysisSettingsSection />);

    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.getByText(/stays paused after cancel/i)).toBeInTheDocument();

    const clearBtn = screen.getByRole("button", {
      name: /clear analysis cache/i,
    });
    expect(clearBtn).toBeEnabled();

    fireEvent.click(clearBtn);

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toBeInTheDocument();
    expect(mockCommand).not.toHaveBeenCalledWith("clear-cache");

    // Cancel confirmation closes dialog without clearing
    fireEvent.click(screen.getByRole("button", { name: /^keep cache$/i }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockCommand).not.toHaveBeenCalledWith("clear-cache");

    // Reopen and confirm
    fireEvent.click(clearBtn);
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: /^clear cache$/i }));

    await waitFor(() => {
      expect(mockCommand).toHaveBeenCalledWith("clear-cache");
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("disables clearing while clearing is in progress or when busy", () => {
    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus({
        settings: { waveform: false, pauses: false, paused: true },
        state: "paused",
        message: "Clearing analysis cache",
      }),
      busy: true,
      error: null,
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });

    render(<AnalysisSettingsSection />);

    expect(
      screen.getByRole("button", { name: /clear analysis cache/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /analyze missing/i }),
    ).toBeDisabled();
  });

  it("renders a retryable error alert when read or write fails", () => {
    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus(),
      busy: false,
      error: "Failed to load analysis status",
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });

    render(<AnalysisSettingsSection />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to load analysis status",
    );

    fireEvent.click(screen.getByRole("button", { name: /^retry$/i }));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("dispatches analyze-missing and resume commands", () => {
    vi.mocked(useAnalysisStatus).mockReturnValue({
      status: makeStatus({
        settings: { waveform: false, pauses: false, paused: true },
        state: "paused",
      }),
      busy: false,
      error: null,
      refresh: mockRefresh,
      save: mockSave,
      command: mockCommand,
    });

    render(<AnalysisSettingsSection />);

    fireEvent.click(screen.getByRole("button", { name: /analyze missing/i }));
    expect(mockCommand).toHaveBeenCalledWith("analyze-missing");

    fireEvent.click(screen.getByRole("button", { name: /^resume$/i }));
    expect(mockCommand).toHaveBeenCalledWith("resume");
  });
});
