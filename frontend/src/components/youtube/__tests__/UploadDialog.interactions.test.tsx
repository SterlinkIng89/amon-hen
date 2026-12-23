import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import UploadDialog from "../UploadDialog";
import { VideoFile, GameProfile } from "../../../types";
import { useAppStore } from "../../../store/useAppStore";
import { GetChannelPlaylists } from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetChannelPlaylists: vi.fn(),
  GetOrCreatePlaylist: vi.fn().mockResolvedValue("new-playlist-id"),
  LoadConfig: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../../hooks/useQuotaStatus", () => ({
  useQuotaStatus: () => ({
    status: { used: 0, limit: 10000, remaining: 10000, resetsAt: 0 },
    msUntilReset: 0,
    refresh: vi.fn(),
  }),
}));

const baseVideo: VideoFile = {
  name: "elden_boss.mp4",
  path: "/videos/elden_boss.mp4",
  size: 1024 * 1024 * 100,
  modTime: Date.now(),
  folder: "/videos",
  game: "Elden Ring",
  youtubeTitle: "Elden Ring - Malenia",
  description: "No summons run",
  privacy: "private",
};

describe("UploadDialog Interactions (#331)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.setState({
      defaultVideoDescription: "",
      defaultPlaylistPrivacy: "unlisted",
      defaultVideoPrivacy: "unlisted",
    });
    vi.mocked(GetChannelPlaylists).mockResolvedValue([
      {
        id: "pl-1",
        title: "Elden Ring Bosses",
        description: "",
        videoCount: 4,
        thumbnailUrl: "",
        publishedAt: "2026-01-01T00:00:00Z",
        privacy: "private",
        duplicateCount: 0,
      },
      {
        id: "pl-2",
        title: "Soulslike Highlights",
        description: "",
        videoCount: 9,
        thumbnailUrl: "",
        publishedAt: "2026-01-01T00:00:00Z",
        privacy: "unlisted",
        duplicateCount: 0,
      },
    ]);
  });

  it("shows empty match message when no playlists match search", async () => {
    render(
      <UploadDialog
        video={baseVideo}
        onClose={vi.fn()}
        onUploadNow={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText(/search or select playlist/i);
    fireEvent.focus(input);
    await waitFor(() => {
      expect(screen.getByText("Elden Ring Bosses")).toBeInTheDocument();
    });

    fireEvent.change(input, { target: { value: "Missing List" } });
    expect(screen.getByText(/no playlists match "missing list"/i)).toBeInTheDocument();
  });

  it("shows inline warning when title has unfilled placeholder variables", () => {
    const profile: GameProfile = {
      type: "multiplayer",
      titleTemplate: "{game} - {mode}",
      modes: ["Ranked"],
    };

    render(
      <UploadDialog
        video={{ ...baseVideo, youtubeTitle: "" }}
        gameProfiles={{ "Elden Ring": profile }}
        onClose={vi.fn()}
        onUploadNow={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/unfilled placeholder variables/i),
    ).toBeInTheDocument();
  });

  it("selects playlist with keyboard and dispatches Upload Now once with original metadata", async () => {
    const onUploadNow = vi.fn();
    const onClose = vi.fn();

    render(
      <UploadDialog
        video={baseVideo}
        onClose={onClose}
        onUploadNow={onUploadNow}
        onAddToQueue={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText(/search or select playlist/i);
    fireEvent.focus(input);
    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    const uploadBtn = screen.getByRole("button", { name: /upload now/i });
    fireEvent.click(uploadBtn);
    fireEvent.click(uploadBtn);

    expect(onUploadNow).toHaveBeenCalledTimes(1);
    expect(onUploadNow).toHaveBeenCalledWith({
      title: "Elden Ring - Malenia",
      description: "No summons run",
      privacy: "private",
      playlistId: "pl-2",
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("dispatches Add to Queue once with original metadata when no playlist is selected", () => {
    const onAddToQueue = vi.fn();
    const onClose = vi.fn();

    render(
      <UploadDialog
        video={baseVideo}
        onClose={onClose}
        onUploadNow={vi.fn()}
        onAddToQueue={onAddToQueue}
      />,
    );

    const queueBtn = screen.getByRole("button", { name: /add to queue/i });
    fireEvent.click(queueBtn);
    fireEvent.click(queueBtn);

    expect(onAddToQueue).toHaveBeenCalledTimes(1);
    expect(onAddToQueue).toHaveBeenCalledWith({
      title: "Elden Ring - Malenia",
      description: "No summons run",
      privacy: "private",
      playlistId: "",
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes playlist dropdown before dialog on Escape", async () => {
    const onClose = vi.fn();

    render(
      <UploadDialog
        video={baseVideo}
        onClose={onClose}
        onUploadNow={vi.fn()}
        onAddToQueue={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText(/search or select playlist/i);
    fireEvent.focus(input);
    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("bounds dialog height and preserves draft and focus across viewport resizes", async () => {
    const onClose = vi.fn();
    const onUploadNow = vi.fn();
    const onAddToQueue = vi.fn();

    render(
      <UploadDialog
        video={baseVideo}
        onClose={onClose}
        onUploadNow={onUploadNow}
        onAddToQueue={onAddToQueue}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("max-h-full", "max-w-[540px]", "overflow-hidden");

    const titleInput = screen.getByLabelText(/title/i);
    titleInput.focus();
    fireEvent.change(titleInput, { target: { value: "Draft Title Across Resize" } });

    fireEvent(window, new Event("resize"));
    expect(titleInput).toHaveFocus();
    expect(titleInput).toHaveValue("Draft Title Across Resize");
    expect(onClose).not.toHaveBeenCalled();
    expect(onUploadNow).not.toHaveBeenCalled();
    expect(onAddToQueue).not.toHaveBeenCalled();

    const playlistInput = screen.getByPlaceholderText(/search or select playlist/i);
    playlistInput.focus();
    const listbox = await screen.findByRole("listbox");
    expect(listbox).toHaveClass("overflow-y-auto");
    fireEvent(window, new Event("resize"));
    expect(playlistInput).toHaveFocus();
    expect(listbox).toBeInTheDocument();
  });
});
