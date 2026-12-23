import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import EditPlaylistModal from "../EditPlaylistModal";
import { YTPlaylist } from "../../../types";
import { UpdatePlaylistMetadata } from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  UpdatePlaylistMetadata: vi.fn(),
}));

const mockPlaylist: YTPlaylist = {
  id: "pl-test-123",
  title: "Original Playlist Title",
  description: "Original description for playlist",
  thumbnailUrl: "https://example.com/thumb.jpg",
  videoCount: 15,
  privacy: "public",
  publishedAt: "2026-01-01T00:00:00Z",
};

describe("EditPlaylistModal", () => {
  const onClose = vi.fn();
  const onSaved = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders with initial playlist data pre-populated", () => {
    render(
      <EditPlaylistModal
        playlist={mockPlaylist}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    expect(
      screen.getByDisplayValue("Original Playlist Title"),
    ).toBeInTheDocument();
    expect(
      screen.getByDisplayValue("Original description for playlist"),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue("Public")).toBeInTheDocument();
  });

  it("submits updated metadata and triggers onSaved and onClose", async () => {
    vi.mocked(UpdatePlaylistMetadata).mockResolvedValueOnce(undefined);

    render(
      <EditPlaylistModal
        playlist={mockPlaylist}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    const titleInput = screen.getByLabelText(/Title/i);
    const descInput = screen.getByLabelText(/Description/i);
    const privacySelect = screen.getByLabelText(/Privacy/i);

    fireEvent.change(titleInput, { target: { value: "   Updated Title   " } });
    fireEvent.change(descInput, { target: { value: "New Description" } });
    fireEvent.change(privacySelect, { target: { value: "unlisted" } });

    const saveButton = screen.getByRole("button", { name: "Save Changes" });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(UpdatePlaylistMetadata).toHaveBeenCalledTimes(1);
      expect(UpdatePlaylistMetadata).toHaveBeenCalledWith(
        "pl-test-123",
        "Updated Title",
        "New Description",
        "unlisted",
      );
      expect(onSaved).toHaveBeenCalledWith({
        ...mockPlaylist,
        title: "Updated Title",
        description: "New Description",
        privacy: "unlisted",
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("disables save button and shows inline validation when title is blank", () => {
    render(
      <EditPlaylistModal
        playlist={mockPlaylist}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    const titleInput = screen.getByLabelText(/Title/i);
    fireEvent.change(titleInput, { target: { value: "   " } });

    const saveButton = screen.getByRole("button", { name: "Save Changes" });
    expect(saveButton).toBeDisabled();
    expect(titleInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Playlist title is required.")).toBeInTheDocument();
  });

  it("calls onClose once when Cancel is clicked without saving", () => {
    render(
      <EditPlaylistModal
        playlist={mockPlaylist}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(UpdatePlaylistMetadata).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("displays error message when UpdatePlaylistMetadata fails", async () => {
    vi.mocked(UpdatePlaylistMetadata).mockRejectedValueOnce(
      new Error("Error: YouTube quota exceeded"),
    );

    render(
      <EditPlaylistModal
        playlist={mockPlaylist}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    const saveButton = screen.getByRole("button", { name: "Save Changes" });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(screen.getByText("YouTube quota exceeded")).toBeInTheDocument();
    });

    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows remote saving label and disables Cancel while save is in flight", async () => {
    let resolveSave!: () => void;
    const pendingSave = new Promise<void>((resolve) => {
      resolveSave = resolve;
    });
    vi.mocked(UpdatePlaylistMetadata).mockReturnValueOnce(pendingSave);

    render(
      <EditPlaylistModal
        playlist={mockPlaylist}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(
      await screen.findByRole("button", { name: /Saving to YouTube/i }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    // Escape should not close while saving
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    resolveSave();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("handles keyboard shortcuts (Escape and Ctrl+S)", async () => {
    vi.mocked(UpdatePlaylistMetadata).mockResolvedValueOnce(undefined);

    render(
      <EditPlaylistModal
        playlist={mockPlaylist}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => {
      expect(UpdatePlaylistMetadata).toHaveBeenCalledWith(
        "pl-test-123",
        "Original Playlist Title",
        "Original description for playlist",
        "public",
      );
    });
  });
});
