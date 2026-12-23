import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import YouTubePlaylistPicker from "../YouTubePlaylistPicker";
import {
  GetChannelPlaylists,
  AddVideoToPlaylist,
  GetOrCreatePlaylist,
} from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetChannelPlaylists: vi.fn(),
  AddVideoToPlaylist: vi.fn(),
  GetOrCreatePlaylist: vi.fn(),
}));

describe("YouTubePlaylistPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(GetChannelPlaylists).mockResolvedValue([
      {
        id: "pl-1",
        title: "Control Walkthrough",
        description: "",
        videoCount: 5,
        thumbnailUrl: "",
        publishedAt: "2026-01-01T00:00:00Z",
        privacy: "public",
        duplicateCount: 0,
      },
      {
        id: "pl-2",
        title: "Hades Runs",
        description: "",
        videoCount: 12,
        thumbnailUrl: "",
        publishedAt: "2026-01-01T00:00:00Z",
        privacy: "public",
        duplicateCount: 0,
      },
    ]);
    vi.mocked(AddVideoToPlaylist).mockResolvedValue(undefined);
    vi.mocked(GetOrCreatePlaylist).mockResolvedValue("pl-new-id");
  });

  it("renders searchable combobox and displays playlists on focus", async () => {
    render(<YouTubePlaylistPicker videoId="vid-1" playlistTitle="Control Series" />);

    expect(screen.getByText(/linked: control series/i)).toBeInTheDocument();

    const input = await screen.findByPlaceholderText(/select playlist/i);
    expect(input).toBeInTheDocument();

    fireEvent.focus(input);

    await waitFor(() => {
      expect(screen.getByText("Control Walkthrough")).toBeInTheDocument();
      expect(screen.getByText("Hades Runs")).toBeInTheDocument();
    });
  });

  it("adds video to existing playlist when option is clicked", async () => {
    const onAdded = vi.fn();
    render(<YouTubePlaylistPicker videoId="vid-1" onPlaylistAdded={onAdded} />);

    const input = await screen.findByPlaceholderText(/select playlist/i);
    fireEvent.focus(input);

    await waitFor(() => {
      expect(screen.getByText("Control Walkthrough")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Control Walkthrough"));

    await waitFor(() => {
      expect(AddVideoToPlaylist).toHaveBeenCalledTimes(1);
      expect(AddVideoToPlaylist).toHaveBeenCalledWith("pl-1", "vid-1");
      expect(onAdded).toHaveBeenCalledTimes(1);
    });
  });

  it("supports keyboard selection and returns focus to the search input", async () => {
    const onAdded = vi.fn();
    render(<YouTubePlaylistPicker videoId="vid-1" onPlaylistAdded={onAdded} />);

    const input = await screen.findByPlaceholderText(/select playlist/i);
    input.focus();
    fireEvent.focus(input);

    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(AddVideoToPlaylist).toHaveBeenCalledTimes(1);
      expect(AddVideoToPlaylist).toHaveBeenCalledWith("pl-2", "vid-1");
      expect(onAdded).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(input);
    });
  });

  it("shows empty match state and allows switching to create mode", async () => {
    render(<YouTubePlaylistPicker videoId="vid-1" />);

    const input = await screen.findByPlaceholderText(/select playlist/i);
    fireEvent.focus(input);
    await waitFor(() => {
      expect(screen.getByText("Control Walkthrough")).toBeInTheDocument();
    });

    fireEvent.change(input, { target: { value: "Nonexistent" } });
    expect(screen.getByText(/no playlists match "nonexistent"/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create playlist" }));
    const createInput = screen.getByPlaceholderText<HTMLInputElement>(/playlist name/i);
    expect(createInput.value).toBe("Nonexistent");
  });

  it("clears search and keeps focus on the input", async () => {
    render(<YouTubePlaylistPicker videoId="vid-1" />);

    const input = await screen.findByPlaceholderText<HTMLInputElement>(/select playlist/i);
    fireEvent.change(input, { target: { value: "Control" } });
    const clearBtn = screen.getByRole("button", { name: /clear playlist search/i });
    fireEvent.click(clearBtn);

    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("closes dropdown on Escape key", async () => {
    render(<YouTubePlaylistPicker videoId="vid-1" />);

    const input = await screen.findByPlaceholderText(/select playlist/i);
    fireEvent.focus(input);
    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("creates new playlist and adds video", async () => {
    const onAdded = vi.fn();
    render(
      <YouTubePlaylistPicker
        videoId="vid-1"
        defaultPrivacy="unlisted"
        onPlaylistAdded={onAdded}
      />,
    );

    const newBtn = screen.getByRole("button", { name: /new playlist/i });
    fireEvent.click(newBtn);

    const input = screen.getByPlaceholderText(/playlist name/i);
    fireEvent.change(input, { target: { value: "Alan Wake 2" } });

    const createBtn = screen.getByRole("button", { name: "Create" });
    fireEvent.click(createBtn);

    await waitFor(() => {
      expect(GetOrCreatePlaylist).toHaveBeenCalledWith("Alan Wake 2", "", "unlisted");
      expect(AddVideoToPlaylist).toHaveBeenCalledWith("pl-new-id", "vid-1");
      expect(onAdded).toHaveBeenCalled();
    });
  });

  it("shows inline error when playlist creation fails", async () => {
    vi.mocked(GetOrCreatePlaylist).mockRejectedValueOnce(new Error("Quota exceeded"));
    render(<YouTubePlaylistPicker videoId="vid-1" />);

    fireEvent.click(screen.getByRole("button", { name: /new playlist/i }));
    fireEvent.change(screen.getByPlaceholderText(/playlist name/i), {
      target: { value: "Broken Playlist" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/quota exceeded/i);
    });
  });
});
