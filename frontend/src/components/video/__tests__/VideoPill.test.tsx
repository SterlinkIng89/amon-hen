import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import VideoPill, { areVideoPillPropsEqual } from "../VideoPill";
import { YTVideo, VideoFile } from "../../../types";
import { backend } from "../../../../wailsjs/go/models";
import { useAppStore } from "../../../store/useAppStore";
import {
  PLAYBACK_PROGRESS_STORAGE_KEY,
  saveProgress,
} from "../../../utils/playbackProgress";
import { generateYouTubeTitle } from "../../../utils/videoUtils";

// Mock Wails backend App calls
vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetThumbnail: vi.fn().mockResolvedValue(""),
  GetVideoPreview: vi.fn().mockResolvedValue(""),
  GetVideoDuration: vi.fn().mockResolvedValue(0),
  GetCustomThumbnail: vi.fn().mockResolvedValue(""),
}));

vi.mock("../../../../wailsjs/runtime/runtime", () => ({
  BrowserOpenURL: vi.fn(),
  EventsOn: vi.fn(),
  EventsOff: vi.fn(),
}));

vi.mock("../../../hooks/useInView", () => ({
  useInView: vi.fn().mockReturnValue(true),
}));

const mockVideo: YTVideo = {
  id: "test-vid-1",
  title: "Episode 10 - Boss Fight",
  description: "Test description",
  publishedAt: "2026-01-01T00:00:00Z",
  thumbnailUrl: "https://example.com/thumb.jpg",
  viewCount: 1500,
  likeCount: 120,
  duration: "PT10M15S",
  privacy: "public",
  localFile: "",
};

describe("VideoPill Duplicate Indicator", () => {
  it("renders duplicate badge when duplicateCount > 1 in grid view", () => {
    render(<VideoPill video={mockVideo} duplicateCount={2} viewMode="grid" />);

    const badge = screen.getByText("Duplicate (2x)");
    expect(badge).toBeInTheDocument();
  });

  it("renders duplicate badge when duplicateCount > 1 in list view", () => {
    render(<VideoPill video={mockVideo} duplicateCount={3} viewMode="list" />);

    const badge = screen.getByText("Duplicate (3x)");
    expect(badge).toBeInTheDocument();
  });

  it("does not render duplicate badge when duplicateCount is undefined or <= 1", () => {
    const { rerender } = render(
      <VideoPill video={mockVideo} viewMode="grid" />,
    );
    expect(screen.queryByText(/Duplicate/i)).not.toBeInTheDocument();

    rerender(
      <VideoPill video={mockVideo} duplicateCount={1} viewMode="grid" />,
    );
    expect(screen.queryByText(/Duplicate/i)).not.toBeInTheDocument();
  });
});

describe("VideoPill Monetization and Status Indicator", () => {
  it("does not render status indicator for healthy monetized YT video with no issues", () => {
    const monetizedVid: YTVideo = {
      ...mockVideo,
      monetizationStatus: "monetized",
    };
    render(<VideoPill video={monetizedVid} viewMode="grid" />);
    expect(screen.queryByTestId("video-status-badge")).not.toBeInTheDocument();
  });

  it("renders demonetized / issue indicator when video has copyright issues", () => {
    const copyrightVid: YTVideo = {
      ...mockVideo,
      monetizationStatus: "demonetized",
      rejectionReason: "copyright",
      statusIssues: ["rejected", "copyright"],
    };
    render(<VideoPill video={copyrightVid} viewMode="list" />);
    const badge = screen.getByTestId("video-status-badge");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveAttribute("title", "Demonetized • Copyright claim");
    expect(badge.className).toContain("text-rose-500");
  });
});

describe("VideoPill Title Placeholder Highlighting", () => {
  const localVideo = {
    name: "2026-08-26 14-30-00.mp4",
    path: "/videos/2026-08-26 14-30-00.mp4",
    size: 104857600,
    modTime: 1787754600000,
    folder: "/videos",
    game: "Overwatch 2",
  };

  const gameProfiles = {
    "Overwatch 2": {
      type: "multiplayer",
      titleTemplate: "{game} - {event} - {gamemode} - {date}",
      modes: ["Quick Play", "Competitive"],
    },
  };

  it("highlights unfilled 'Title' and 'Mode' placeholders with amber badge style", () => {
    const unfilledVideo = {
      ...localVideo,
      event: "",
      gameMode: "",
    };

    render(
      <VideoPill
        video={unfilledVideo}
        gameProfiles={gameProfiles}
        viewMode="grid"
      />,
    );

    const titlePlaceholder = screen.getByText("Title");
    const modePlaceholder = screen.getByText("Mode");

    expect(titlePlaceholder).toBeInTheDocument();
    expect(titlePlaceholder.className).toContain("text-amber-400");
    expect(modePlaceholder).toBeInTheDocument();
    expect(modePlaceholder.className).toContain("text-amber-400");
  });

  it("highlights only unfilled placeholders when some fields are filled", () => {
    const partiallyFilledVideo = {
      ...localVideo,
      event: "Grand Finals",
      gameMode: "",
    };

    render(
      <VideoPill
        video={partiallyFilledVideo}
        gameProfiles={gameProfiles}
        viewMode="list"
      />,
    );

    const eventText = screen.getByText("Grand Finals");
    const modePlaceholder = screen.getByText("Mode");

    expect(eventText).toBeInTheDocument();
    expect(eventText.className).not.toContain("text-amber-400");
    expect(modePlaceholder).toBeInTheDocument();
    expect(modePlaceholder.className).toContain("text-amber-400");
  });

  it("does not highlight when all variables are filled", () => {
    const filledVideo = {
      ...localVideo,
      event: "Grand Finals",
      gameMode: "Competitive",
    };

    render(
      <VideoPill
        video={filledVideo}
        gameProfiles={gameProfiles}
        viewMode="grid"
      />,
    );

    expect(screen.getByText("Grand Finals")).toBeInTheDocument();
    expect(screen.getByText("Competitive")).toBeInTheDocument();
    expect(screen.queryByText("Title")).not.toBeInTheDocument();
    expect(screen.queryByText("Mode")).not.toBeInTheDocument();
  });
});

describe("VideoPill Context Menu & Delete Action", () => {
  it("keeps selection button in top overlay and removes direct trash shortcut", () => {
    const onDelete = vi.fn();
    const onSelectToggle = vi.fn();
    render(
      <VideoPill
        video={mockVideo}
        onDelete={onDelete}
        onSelectToggle={onSelectToggle}
        viewMode="grid"
      />,
    );

    expect(
      screen.queryByRole("button", { name: /delete/i }),
    ).not.toBeInTheDocument();

    const selectBtn = screen.getByRole("button", { name: /select video/i });
    expect(selectBtn).toBeInTheDocument();
    expect(selectBtn.className).toContain("w-5");
    expect(selectBtn.className).toContain("h-5");
    expect(selectBtn.className).toContain("rounded");

    const moreBtn = screen.getByRole("button", { name: "More actions" });
    expect(moreBtn).toHaveAttribute("aria-haspopup", "menu");
    expect(moreBtn).toHaveAttribute("aria-expanded", "false");
  });

  it("opens menu from More actions button and invokes Delete from YouTube once without card click or selection toggle", () => {
    const onDelete = vi.fn();
    const onSelectToggle = vi.fn();
    const onClick = vi.fn();
    render(
      <VideoPill
        video={mockVideo}
        multiSelected={true}
        onDelete={onDelete}
        onSelectToggle={onSelectToggle}
        onClick={onClick}
        viewMode="grid"
      />,
    );

    const moreBtn = screen.getByRole("button", { name: "More actions" });
    fireEvent.click(moreBtn);

    expect(onClick).not.toHaveBeenCalled();
    expect(onSelectToggle).not.toHaveBeenCalled();
    expect(moreBtn).toHaveAttribute("aria-expanded", "true");

    const menu = screen.getByRole("menu", { name: "Video actions" });
    expect(menu).toBeInTheDocument();
    expect(screen.getByRole("separator")).toBeInTheDocument();

    const items = screen.getAllByRole("menuitem");
    expect(items[items.length - 1]).toHaveTextContent("Delete from YouTube");

    fireEvent.click(screen.getByRole("menuitem", { name: "Delete from YouTube" }));

    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSelectToggle).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens menu via right click and Shift+F10 without playing or selecting the video", () => {
    const onClick = vi.fn();
    const onSelectToggle = vi.fn();
    const onEdit = vi.fn();
    const { container } = render(
      <VideoPill
        video={mockVideo}
        onEdit={onEdit}
        onClick={onClick}
        onSelectToggle={onSelectToggle}
        viewMode="grid"
      />,
    );

    const card = container.firstChild as HTMLElement;
    fireEvent.contextMenu(card, { clientX: 120, clientY: 80 });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(onClick).not.toHaveBeenCalled();
    expect(onSelectToggle).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    const moreBtn = screen.getByRole("button", { name: "More actions" });
    moreBtn.focus();
    fireEvent.keyDown(moreBtn, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(onClick).not.toHaveBeenCalled();
    expect(onSelectToggle).not.toHaveBeenCalled();
  });

  it("supports ArrowDown, ArrowUp, Home, End navigation, Escape focus return, and outside click dismissal", () => {
    const onClick = vi.fn();
    render(
      <VideoPill
        video={mockVideo}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onClick={onClick}
        viewMode="grid"
      />,
    );

    const moreBtn = screen.getByRole("button", { name: "More actions" });
    fireEvent.click(moreBtn);

    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(3);
    expect(document.activeElement).toBe(items[0]);

    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);

    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(items[2]);

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[2]);

    fireEvent.keyDown(menu, { key: "Home" });
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(moreBtn);

    fireEvent.click(moreBtn);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("exposes no menu when readOnlyThumbnail is true or when no actions exist on local video", () => {
    const localVideo: VideoFile = {
      name: "ReadOnly_01.mp4",
      path: "C:\\Videos\\ReadOnly_01.mp4",
      size: 10485760,
      modTime: 1787754600000,
      folder: "C:\\Videos",
      game: "Valorant",
    };

    const { container, rerender } = render(
      <VideoPill
        video={localVideo}
        onOpenInExplorer={vi.fn()}
        onDelete={vi.fn()}
        readOnlyThumbnail={true}
        viewMode="grid"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "More actions" }),
    ).not.toBeInTheDocument();
    fireEvent.contextMenu(container.firstChild as HTMLElement);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    rerender(<VideoPill video={localVideo} viewMode="grid" />);
    expect(
      screen.queryByRole("button", { name: "More actions" }),
    ).not.toBeInTheDocument();
    fireEvent.contextMenu(container.firstChild as HTMLElement);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("VideoPill Custom Thumbnail Integration", () => {
  const localVideo: VideoFile = {
    name: "Episode_01.mp4",
    path: "/videos/game/Episode_01.mp4",
    size: 1048576,
    modTime: 1700000000,
    folder: "game",
    game: "Elden Ring",
    durationSecs: 3600,
  };

  it("displays custom thumbnail when GetCustomThumbnail returns a valid URL", async () => {
    const { GetCustomThumbnail } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    vi.mocked(GetCustomThumbnail).mockResolvedValueOnce(
      "/cache/yt_thumbs/custom_1.jpg",
    );

    render(
      <VideoPill
        video={{ ...localVideo, path: "/videos/game/custom_thumb_1.mp4" }}
        viewMode="grid"
      />,
    );

    await vi.waitFor(() => {
      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "/cache/yt_thumbs/custom_1.jpg");
    });
  });

  it("falls back to extracted video frame thumbnail when no custom thumbnail is present", async () => {
    const { GetCustomThumbnail, GetThumbnail } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    vi.mocked(GetCustomThumbnail).mockResolvedValueOnce("");
    vi.mocked(GetThumbnail).mockResolvedValueOnce("/cache/thumbs/extracted_1.jpg");

    render(
      <VideoPill
        video={{ ...localVideo, path: "/videos/game/fallback.mp4" }}
        viewMode="grid"
      />,
    );

    await vi.waitFor(() => {
      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "/cache/thumbs/extracted_1.jpg");
    });
  });

  it("preserves hover frame scrubbing sprite when custom thumbnail is active", async () => {
    const { GetCustomThumbnail, GetVideoPreview } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    vi.mocked(GetCustomThumbnail).mockResolvedValueOnce(
      "/cache/yt_thumbs/custom_sprite.jpg",
    );
    vi.mocked(GetVideoPreview).mockResolvedValueOnce(
      "/cache/previews/sprite_1.jpg",
    );

    const { container } = render(
      <VideoPill
        video={{ ...localVideo, path: "/videos/game/sprite_test.mp4" }}
        viewMode="grid"
      />,
    );

    const card = container.firstChild as HTMLElement;
    fireEvent.mouseEnter(card);

    // Hover triggers preview sprite loading and renders sprite div
    await vi.waitFor(() => {
      const spriteDiv = container.querySelector(
        'div[style*="background-image"]',
      );
      expect(spriteDiv).not.toBeNull();
      expect(spriteDiv?.getAttribute("style")).toContain(
        "/cache/previews/sprite_1.jpg",
      );
    });

    // Moving mouse across thumbnail container recalculates sprite background position
    const thumbArea = container.querySelector(
      ".relative.bg-black",
    ) as HTMLElement;
    expect(thumbArea).not.toBeNull();

    // Mock getBoundingClientRect for width 200
    vi.spyOn(thumbArea, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 112,
      bottom: 112,
      right: 200,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    fireEvent.mouseMove(thumbArea, { clientX: 100 });
    const spriteDiv = container.querySelector(
      'div[style*="background-image"]',
    ) as HTMLElement;
    expect(spriteDiv.style.backgroundPosition).not.toBe("0% 0%");
  });

  it("updates instantly when notifyCustomThumbChanged is broadcasted", async () => {
    const { GetCustomThumbnail } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    vi.mocked(GetCustomThumbnail).mockResolvedValueOnce("");

    const videoToUpdate = { ...localVideo, path: "/videos/game/notify_test.mp4" };
    render(<VideoPill video={videoToUpdate} viewMode="grid" />);

    const { notifyCustomThumbChanged } = await import(
      "../../../hooks/useThumbnailQueue"
    );
    notifyCustomThumbChanged(
      videoToUpdate.path,
      "/cache/yt_thumbs/updated_notify.jpg",
    );

    await vi.waitFor(() => {
      const img = screen.getByRole("img");
      expect(img.getAttribute("src")).toContain(
        "/cache/yt_thumbs/updated_notify.jpg?v=",
      );
    });
  });

  it("reverts back to extracted thumbnail when custom thumbnail is deleted (null notified)", async () => {
    const { GetCustomThumbnail, GetThumbnail } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    vi.mocked(GetCustomThumbnail).mockResolvedValueOnce(
      "/cache/yt_thumbs/to_delete.jpg",
    );
    vi.mocked(GetThumbnail).mockResolvedValueOnce("/cache/thumbs/extracted_orig.jpg");

    const videoToDelete = { ...localVideo, path: "/videos/game/delete_test.mp4" };
    render(<VideoPill video={videoToDelete} viewMode="grid" />);

    await vi.waitFor(() => {
      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "/cache/yt_thumbs/to_delete.jpg");
    });

    const { notifyCustomThumbChanged } = await import(
      "../../../hooks/useThumbnailQueue"
    );
    notifyCustomThumbChanged(videoToDelete.path, null);

    await vi.waitFor(() => {
      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "/cache/thumbs/extracted_orig.jpg");
    });
  });

  it("does not call GetCustomThumbnail for YouTube videos", async () => {
    const { GetCustomThumbnail } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    vi.mocked(GetCustomThumbnail).mockClear();

    render(<VideoPill video={mockVideo} viewMode="grid" />);

    const img = await screen.findByRole("img");
    expect(img).toHaveAttribute("src", mockVideo.thumbnailUrl);
    expect(GetCustomThumbnail).not.toHaveBeenCalled();
  });

  it("falls back to youtubeId_episode thumbnail when localPath has no custom thumbnail", async () => {
    const { GetCustomThumbnail } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    const videoWithYtId: VideoFile = {
      ...localVideo,
      path: "/videos/game/bulk_thumb_video.mp4",
      youtubeId: "yt123456",
      episode: 3,
    };

    vi.mocked(GetCustomThumbnail).mockImplementation(async (key: string) => {
      if (key === videoWithYtId.path) return "";
      if (key === "yt123456_3") return "/cache/yt_thumbs/bulk_rendered.jpg";
      return "";
    });

    render(<VideoPill video={videoWithYtId} viewMode="grid" />);

    await vi.waitFor(() => {
      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "/cache/yt_thumbs/bulk_rendered.jpg");
    });
  });
});

describe("VideoPill Content Type Thumbnail Badge", () => {
  const clipVideo: VideoFile = {
    name: "clip-sample.mp4",
    path: "/videos/clip-sample.mp4",
    size: 5242880,
    modTime: 1787754600000,
    folder: "/videos",
    game: "Test Game",
    durationSecs: 45,
    contentType: "clip",
  };

  const vodVideo: VideoFile = {
    name: "vod-sample.mp4",
    path: "/videos/vod-sample.mp4",
    size: 524288000,
    modTime: 1787754600000,
    folder: "/videos",
    game: "Test Game",
    durationSecs: 3600,
    contentType: "vod",
  };

  it("does not render Clip or VOD badge on thumbnail in grid mode", () => {
    const { rerender } = render(
      <VideoPill video={clipVideo} viewMode="grid" />
    );
    expect(screen.queryByText(/^Clip$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^VOD$/i)).not.toBeInTheDocument();

    rerender(<VideoPill video={vodVideo} viewMode="grid" />);
    expect(screen.queryByText(/^Clip$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^VOD$/i)).not.toBeInTheDocument();
  });

  it("does not render Clip or VOD badge on thumbnail in list mode", () => {
    const { rerender } = render(
      <VideoPill video={clipVideo} viewMode="list" compact />
    );
    expect(screen.queryByText(/^Clip$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^VOD$/i)).not.toBeInTheDocument();

    rerender(<VideoPill video={vodVideo} viewMode="list" compact />);
    expect(screen.queryByText(/^Clip$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^VOD$/i)).not.toBeInTheDocument();
  });
});

describe("VideoPill Upload Queue Status Indicator", () => {
  const queueTestVideo: VideoFile = {
    name: "queue_sample.mp4",
    path: "/videos/queue_sample.mp4",
    size: 104857600,
    modTime: 1700000000,
    folder: "videos",
    game: "Test Game",
  };

  it("renders queued indicator in top-right thumbnail overlay when isQueued is true on local video", () => {
    const { container } = render(
      <VideoPill video={queueTestVideo} isQueued={true} viewMode="grid" />,
    );

    const queuedBadge = screen.getByTitle("Pending in upload queue");
    expect(queuedBadge).toBeInTheDocument();
    expect(screen.getByText("Queued")).toBeInTheDocument();

    const thumbContainer = container.querySelector(".relative.bg-black");
    expect(thumbContainer?.textContent).toContain("Queued");
  });

  it("does not render queued indicator when video has youtubeId", () => {
    const uploadedVideo: VideoFile = {
      ...queueTestVideo,
      youtubeId: "yt-already-uploaded",
    };
    render(
      <VideoPill video={uploadedVideo} isQueued={true} viewMode="grid" />,
    );

    expect(
      screen.queryByTitle("Pending in upload queue"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();
  });

  it("does not render queued indicator when uploadProgress is active", () => {
    render(
      <VideoPill
        video={queueTestVideo}
        isQueued={true}
        uploadProgress={45}
        viewMode="grid"
      />,
    );

    expect(
      screen.queryByTitle("Pending in upload queue"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();
  });

  it("does not render queued indicator when isQueued is false or omitted", () => {
    const { rerender } = render(
      <VideoPill video={queueTestVideo} viewMode="grid" />,
    );
    expect(
      screen.queryByTitle("Pending in upload queue"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();

    rerender(
      <VideoPill video={queueTestVideo} isQueued={false} viewMode="grid" />,
    );
    expect(
      screen.queryByTitle("Pending in upload queue"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();
  });

  it("re-renders VideoPill when isQueued prop changes", () => {
    const { rerender } = render(
      <VideoPill video={queueTestVideo} isQueued={false} viewMode="grid" />,
    );
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();

    rerender(
      <VideoPill video={queueTestVideo} isQueued={true} viewMode="grid" />,
    );
    expect(screen.getByText("Queued")).toBeInTheDocument();
  });
});

describe("VideoPill Quick Actions (Show in Explorer, Quick Queue)", () => {
  const localVideo: VideoFile = {
    name: "Gameplay_01.mp4",
    path: "C:\\Videos\\Gameplay_01.mp4",
    size: 52428800,
    modTime: 1787754600000,
    folder: "C:\\Videos",
    game: "Valorant",
  };

  it("exposes Show in Explorer inside the More actions menu and fires onOpenInExplorer once without card click", () => {
    const onOpenInExplorer = vi.fn();
    const onClick = vi.fn();

    render(
      <VideoPill
        video={localVideo}
        onOpenInExplorer={onOpenInExplorer}
        onClick={onClick}
        viewMode="grid"
      />,
    );

    const moreBtn = screen.getByRole("button", { name: "More actions" });
    fireEvent.focus(moreBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent("More actions");
    fireEvent.blur(moreBtn);

    fireEvent.click(moreBtn);
    const explorerItem = screen.getByRole("menuitem", {
      name: "Show in Explorer",
    });
    expect(explorerItem).toBeInTheDocument();

    fireEvent.click(explorerItem);

    expect(onOpenInExplorer).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("renders Quick Queue button and fires onQuickQueue on click with stopped propagation", () => {
    const onQuickQueue = vi.fn();
    const onClick = vi.fn();

    render(
      <VideoPill
        video={localVideo}
        onQuickQueue={onQuickQueue}
        onClick={onClick}
        viewMode="grid"
      />,
    );

    const queueBtn = screen.getByRole("button", {
      name: /add to upload queue/i,
    });
    expect(queueBtn).toBeInTheDocument();

    fireEvent.focus(queueBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Add to upload queue");
    fireEvent.blur(queueBtn);

    fireEvent.click(queueBtn);

    expect(onQuickQueue).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("does not render Quick Queue button when video already has youtubeId", () => {
    const uploadedVideo: VideoFile = {
      ...localVideo,
      youtubeId: "yt-12345",
    };
    render(
      <VideoPill
        video={uploadedVideo}
        onQuickQueue={vi.fn()}
        viewMode="grid"
      />,
    );

    expect(
      screen.queryByRole("button", { name: /add to upload queue/i }),
    ).not.toBeInTheDocument();
  });

  it("does not render Quick Queue button when video is queued or uploading", () => {
    const { rerender } = render(
      <VideoPill
        video={localVideo}
        onQuickQueue={vi.fn()}
        isQueued={true}
        viewMode="grid"
      />,
    );

    expect(
      screen.queryByRole("button", { name: /add to upload queue/i }),
    ).not.toBeInTheDocument();

    rerender(
      <VideoPill
        video={localVideo}
        onQuickQueue={vi.fn()}
        uploadProgress={50}
        viewMode="grid"
      />,
    );

    expect(
      screen.queryByRole("button", { name: /add to upload queue/i }),
    ).not.toBeInTheDocument();
  });
});

describe("VideoPill Delete Menu Label Discrimination", () => {
  const localVideo: VideoFile = {
    name: "Clip_01.mp4",
    path: "C:\\Videos\\Clip_01.mp4",
    size: 10485760,
    modTime: 1787754600000,
    folder: "C:\\Videos",
    game: "Valorant",
  };

  it("renders 'Delete local file' menu item after a separator for VideoFile", () => {
    const onDelete = vi.fn();
    render(
      <VideoPill
        video={localVideo}
        onOpenInExplorer={vi.fn()}
        onDelete={onDelete}
        viewMode="grid"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("separator")).toBeInTheDocument();
    const deleteItem = screen.getByRole("menuitem", {
      name: "Delete local file",
    });
    expect(deleteItem).toBeInTheDocument();
    fireEvent.click(deleteItem);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("renders 'Delete from YouTube' menu item after a separator for YTVideo", () => {
    const onDelete = vi.fn();
    render(
      <VideoPill
        video={mockVideo}
        onDelete={onDelete}
        viewMode="grid"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("separator")).toBeInTheDocument();
    const deleteItem = screen.getByRole("menuitem", {
      name: "Delete from YouTube",
    });
    expect(deleteItem).toBeInTheDocument();
    fireEvent.click(deleteItem);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});

describe("VideoPill Privacy Indicator", () => {
  it("renders 'Private' indicator for private YTVideo", () => {
    const privateVideo: YTVideo = {
      ...mockVideo,
      privacy: "private",
    };

    render(<VideoPill video={privateVideo} viewMode="grid" />);

    const indicator = screen.getByTitle("Private video");
    expect(indicator).toBeInTheDocument();
    expect(indicator).toHaveTextContent("Private");
    expect(indicator).toHaveClass("text-amber-400", "font-semibold");
  });

  it("renders 'Unlisted' indicator for unlisted YTVideo", () => {
    const unlistedVideo: YTVideo = {
      ...mockVideo,
      privacy: "unlisted",
    };

    render(<VideoPill video={unlistedVideo} viewMode="grid" />);

    const indicator = screen.getByTitle("Unlisted video");
    expect(indicator).toBeInTheDocument();
    expect(indicator).toHaveTextContent("Unlisted");
    expect(indicator).toHaveClass("text-sky-400", "font-semibold");
  });

  it("does not render privacy indicator for public YTVideo", () => {
    const publicVideo: YTVideo = {
      ...mockVideo,
      privacy: "public",
    };

    render(<VideoPill video={publicVideo} viewMode="grid" />);

    expect(screen.queryByTitle("Private video")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Unlisted video")).not.toBeInTheDocument();
  });

  it("does not render privacy indicator for local VideoFile", () => {
    const localVideo: VideoFile = {
      name: "Clip_01.mp4",
      path: "C:\\Videos\\Clip_01.mp4",
      size: 10485760,
      modTime: 1787754600000,
      folder: "C:\\Videos",
      game: "Valorant",
    };

    render(<VideoPill video={localVideo} viewMode="grid" />);

    expect(screen.queryByTitle("Private video")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Unlisted video")).not.toBeInTheDocument();
  });
});

describe("VideoPill YouTube Menu Actions (Edit Metadata, Open in Browser)", () => {
  it("renders 'Edit video metadata' menu item when onEdit is provided for YTVideo and triggers onEdit without clicking card", () => {
    const handleEdit = vi.fn();
    const handleCardClick = vi.fn();

    render(
      <VideoPill
        video={mockVideo}
        viewMode="grid"
        onEdit={handleEdit}
        onClick={handleCardClick}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const editItem = screen.getByRole("menuitem", { name: "Edit video metadata" });
    expect(editItem).toBeInTheDocument();

    fireEvent.click(editItem);

    expect(handleEdit).toHaveBeenCalledTimes(1);
    expect(handleCardClick).not.toHaveBeenCalled();
  });

  it("does not render 'Edit video metadata' menu item when onEdit is not provided for YTVideo", () => {
    render(<VideoPill video={mockVideo} viewMode="grid" />);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      screen.queryByRole("menuitem", { name: "Edit video metadata" }),
    ).not.toBeInTheDocument();
  });

  it("renders 'Open on YouTube' menu item for YTVideo and calls BrowserOpenURL without clicking card", async () => {
    const { BrowserOpenURL } = await import(
      "../../../../wailsjs/runtime/runtime"
    );
    const handleCardClick = vi.fn();

    render(
      <VideoPill
        video={mockVideo}
        viewMode="grid"
        onClick={handleCardClick}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const openItem = screen.getByRole("menuitem", { name: "Open on YouTube" });
    expect(openItem).toBeInTheDocument();

    fireEvent.click(openItem);

    expect(BrowserOpenURL).toHaveBeenCalledWith(
      `https://www.youtube.com/watch?v=${mockVideo.id}`,
    );
    expect(handleCardClick).not.toHaveBeenCalled();
  });

  it("does not expose YouTube edit or open-on-youtube actions for local VideoFile", () => {
    const localVideo: VideoFile = {
      name: "Clip_01.mp4",
      path: "C:\\Videos\\Clip_01.mp4",
      size: 10485760,
      modTime: 1787754600000,
      folder: "C:\\Videos",
      game: "Valorant",
    };

    render(
      <VideoPill
        video={localVideo}
        viewMode="grid"
        onEdit={vi.fn()}
        onOpenInExplorer={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      screen.queryByRole("menuitem", { name: "Edit video metadata" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Open on YouTube" }),
    ).not.toBeInTheDocument();
  });
});

describe("VideoPill YTVideo Memoization & areVideoPillPropsEqual", () => {
  it("returns false when thumbnailUrl changes on YTVideo", () => {
    const prevProps = { video: mockVideo, viewMode: "grid" as const };
    const nextProps = {
      video: { ...mockVideo, thumbnailUrl: "https://example.com/new_thumb.jpg" },
      viewMode: "grid" as const,
    };

    expect(areVideoPillPropsEqual(prevProps, nextProps)).toBe(false);
  });

  it("returns false when gameTag changes on YTVideo", () => {
    const prevProps = {
      video: { ...mockVideo, gameTag: "GameAlpha" },
      viewMode: "grid" as const,
    };
    const nextProps = {
      video: { ...mockVideo, gameTag: "GameBeta" },
      viewMode: "grid" as const,
    };

    expect(areVideoPillPropsEqual(prevProps, nextProps)).toBe(false);
  });

  it("returns false when episode changes on YTVideo", () => {
    const prevProps = {
      video: { ...mockVideo, episode: 1 },
      viewMode: "grid" as const,
    };
    const nextProps = {
      video: { ...mockVideo, episode: 2 },
      viewMode: "grid" as const,
    };

    expect(areVideoPillPropsEqual(prevProps, nextProps)).toBe(false);
  });

  it("returns true when YTVideo properties match", () => {
    const prevProps = {
      video: { ...mockVideo, gameTag: "GameTag", episode: 10 },
      viewMode: "grid" as const,
    };
    const nextProps = {
      video: { ...mockVideo, gameTag: "GameTag", episode: 10 },
      viewMode: "grid" as const,
    };

    expect(areVideoPillPropsEqual(prevProps, nextProps)).toBe(true);
  });

  it("re-renders when thumbnailUrl changes on YTVideo via rerender", async () => {
    const { rerender } = render(
      <VideoPill video={mockVideo} viewMode="grid" />,
    );

    const initialImg = await screen.findByRole("img");
    expect(initialImg).toHaveAttribute("src", mockVideo.thumbnailUrl);

    const updatedVideo: YTVideo = {
      ...mockVideo,
      thumbnailUrl: "https://example.com/updated_thumb.jpg",
    };

    rerender(<VideoPill video={updatedVideo} viewMode="grid" />);

    const updatedImg = screen.getByRole("img");
    expect(updatedImg).toHaveAttribute("src", "https://example.com/updated_thumb.jpg");
  });
});

describe("VideoPill Title Mismatch Indicator", () => {
  const localVideoWithMismatch: VideoFile = {
    name: "League of Legends 2026.08.04 - 15.30.00.01.DVR.mp4",
    path: "/videos/lol1.mp4",
    size: 1048576,
    modTime: 1785800000000,
    folder: "/videos",
    game: "League of Legends",
    youtubeId: "yt-123",
    remoteYouTubeTitle: "League of Legends — 2/11/26 — ARAM",
    episode: 1,
  };

  it("renders mismatch button when remote YouTube title differs from local expected title", () => {
    const onFixTitleMismatch = vi.fn();
    render(
      <VideoPill
        video={localVideoWithMismatch}
        viewMode="list"
        onFixTitleMismatch={onFixTitleMismatch}
      />
    );

    const mismatchBtn = screen.getByRole("button", {
      name: /Fix title mismatch for/i,
    });
    expect(mismatchBtn).toBeInTheDocument();
    fireEvent.click(mismatchBtn);
    expect(onFixTitleMismatch).toHaveBeenCalledWith(localVideoWithMismatch);
  });

  it("does not render mismatch button when titles match", () => {
    const matchingTitle = generateYouTubeTitle(
      localVideoWithMismatch.name,
      localVideoWithMismatch.game,
      localVideoWithMismatch.episode,
      undefined,
      localVideoWithMismatch.event,
      localVideoWithMismatch.gameMode,
      localVideoWithMismatch.customVars,
      localVideoWithMismatch.modTime
    );
    const localVideoMatching: VideoFile = {
      ...localVideoWithMismatch,
      remoteYouTubeTitle: matchingTitle,
    };

    render(
      <VideoPill
        video={localVideoMatching}
        viewMode="list"
        onFixTitleMismatch={vi.fn()}
      />
    );

    expect(
      screen.queryByRole("button", { name: /Fix title mismatch for/i })
    ).not.toBeInTheDocument();
  });
});

describe("VideoPill Hierarchy, Metadata Positions & Selection States", () => {
  const baseLocal: VideoFile = {
    name: "2026-08-26 14-30-00.mp4",
    path: "/videos/2026-08-26 14-30-00.mp4",
    size: 104857600,
    modTime: 1787754600000,
    folder: "/videos",
    game: "Elden Ring",
    episode: 4,
  };

  it("hides duplicate game row when title already contains game tag and keeps episode badge and date - size footer", () => {
    render(<VideoPill video={baseLocal} viewMode="grid" />);

    expect(screen.queryByTitle("Elden Ring")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      "Elden Ring",
    );
    expect(screen.getByText("Ep 4")).toBeInTheDocument();
    expect(screen.getByText(/26\/08\/26 - 100\.00 MB/)).toBeInTheDocument();
  });

  it("hides episode badge on local video when a custom thumbnail is present", async () => {
    const { GetCustomThumbnail } = await import(
      "../../../../wailsjs/go/backend/App"
    );
    vi.mocked(GetCustomThumbnail).mockResolvedValueOnce(
      "/cache/yt_thumbs/custom_ep_hide.jpg",
    );

    render(
      <VideoPill
        video={{ ...baseLocal, path: "/videos/custom_ep_hide.mp4", episode: 9 }}
        viewMode="grid"
      />,
    );

    await vi.waitFor(() => {
      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "/cache/yt_thumbs/custom_ep_hide.jpg");
    });

    expect(screen.queryByText("Ep 9")).not.toBeInTheDocument();
  });

  it("omits episode badge on YouTube videos while keeping duration badge right-aligned", () => {
    const ytWithEpisode: YTVideo = {
      ...mockVideo,
      id: "yt-ep-hide",
      title: "Hades Run",
      duration: "PT15M30S",
      episode: 12,
    };

    render(<VideoPill video={ytWithEpisode} viewMode="grid" />);

    expect(screen.queryByText("Ep 12")).not.toBeInTheDocument();
    const durationBadge = screen.getByText("15:30");
    expect(durationBadge).toBeInTheDocument();
    expect(durationBadge.parentElement?.parentElement).toHaveClass(
      "justify-end",
    );
  });

  it("renders Untagged label and omits episode badge when local video is untagged without episode", () => {
    const untaggedVideo: VideoFile = {
      ...baseLocal,
      game: "",
      episode: undefined,
    };
    render(<VideoPill video={untaggedVideo} viewMode="grid" />);

    expect(screen.getByText("Untagged")).toBeInTheDocument();
    expect(screen.queryByText(/^Ep /)).not.toBeInTheDocument();
  });

  it("renders uploading progress badge and bottom track when uploadProgress is set", () => {
    const { container } = render(
      <VideoPill
        video={baseLocal}
        uploadProgress={62}
        uploadSpeed={2097152}
        viewMode="grid"
      />,
    );

    expect(screen.getByLabelText("Uploading 62%")).toBeInTheDocument();
    expect(screen.getByText("62%")).toBeInTheDocument();
    expect(screen.getByText("2.00 MB/s")).toBeInTheDocument();
    const progressBar = container.querySelector('div[style*="width: 62%"]');
    expect(progressBar).toBeInTheDocument();
  });

  it("renders a compact icon-only uploaded indicator in top-right when local video has youtubeId", () => {
    const uploaded: VideoFile = { ...baseLocal, youtubeId: "yt-uploaded-1" };
    const { container } = render(<VideoPill video={uploaded} viewMode="grid" />);

    const badge = screen.getByLabelText("Uploaded to YouTube");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveAttribute("title", "Uploaded to YouTube");
    expect(badge).toHaveClass("bg-black/55", "text-success/85");
    expect(badge).not.toHaveClass("border-success/40");
    expect(screen.getByText("Uploaded")).toHaveClass("sr-only");
    const thumbContainer = container.querySelector(".relative.bg-black");
    expect(thumbContainer?.contains(badge)).toBe(true);
  });

  it("keeps selection checkbox visible without hover when selected or multiSelected and passes Ctrl/Shift modifiers", () => {
    const onClick = vi.fn();
    const onSelectToggle = vi.fn();
    const { rerender } = render(
      <VideoPill
        video={baseLocal}
        selected={true}
        onClick={onClick}
        onSelectToggle={onSelectToggle}
        viewMode="grid"
      />,
    );

    const checkbox = screen.getByRole("button", { name: "Select video" });
    expect(checkbox.className).toContain("opacity-100");

    fireEvent.click(checkbox.closest("div.group") as HTMLElement, {
      ctrlKey: true,
      shiftKey: true,
    });
    expect(onClick).toHaveBeenCalledTimes(1);
    const eventArg = onClick.mock.calls[0][0] as React.MouseEvent;
    expect(eventArg.ctrlKey).toBe(true);
    expect(eventArg.shiftKey).toBe(true);

    rerender(
      <VideoPill
        video={baseLocal}
        multiSelected={true}
        onClick={onClick}
        onSelectToggle={onSelectToggle}
        viewMode="grid"
      />,
    );
    const selectedCheckbox = screen.getByRole("button", {
      name: "Deselect video",
    });
    expect(selectedCheckbox).toHaveAttribute("aria-pressed", "true");
    expect(selectedCheckbox.className).toContain("opacity-100");
  });

  it("truncates long titles with full value exposed via title attribute", () => {
    const longName =
      "Very Long Boss Fight Recording Session Part Ten With Extra Words.mp4";
    const longVideo: VideoFile = {
      ...baseLocal,
      name: longName,
    };
    render(<VideoPill video={longVideo} viewMode="grid" />);

    const heading = screen.getByRole("heading", { level: 3 });
    expect(heading.className).toContain("line-clamp-2");
    expect(heading).toHaveAttribute("title");
    expect(heading.getAttribute("title")?.length).toBeGreaterThan(20);
  });

  it("does not trigger hover overlay when readOnlyThumbnail is true", () => {
    const { container } = render(
      <VideoPill video={baseLocal} readOnlyThumbnail={true} viewMode="grid" />,
    );
    const card = container.firstChild as HTMLElement;
    fireEvent.mouseEnter(card);

    const playOverlay = container.querySelector(".pointer-events-none.opacity-100");
    expect(playOverlay).toBeNull();
  });
});

describe("VideoPill Exported Pending Badge", () => {
  const unlinkedVideo: VideoFile = {
    name: "clip_pending.mp4",
    path: "/videos/clip_pending.mp4",
    size: 1048576,
    modTime: 1785800000000,
    folder: "/videos",
    game: "TestGame",
  };

  it("renders flat Exported (Pending YT) badge when isExportedPending is true and video has no youtubeId", () => {
    render(
      <VideoPill
        video={unlinkedVideo}
        viewMode="grid"
        isExportedPending={true}
      />,
    );

    const badge = screen.getByText("Exported (Pending YT)");
    expect(badge).toBeInTheDocument();
    expect(badge.className).not.toContain("uppercase");
    expect(badge.querySelector(".rounded-full")).toBeNull();
  });

  it("does not render Exported (Pending YT) badge once youtubeId is linked", () => {
    render(
      <VideoPill
        video={{ ...unlinkedVideo, youtubeId: "yt-999" }}
        viewMode="grid"
        isExportedPending={true}
      />,
    );

    expect(screen.queryByText("Exported (Pending YT)")).not.toBeInTheDocument();
  });

  it("does not render Exported (Pending YT) badge when isExportedPending is false", () => {
    render(
      <VideoPill
        video={unlinkedVideo}
        viewMode="grid"
        isExportedPending={false}
      />,
    );

    expect(screen.queryByText("Exported (Pending YT)")).not.toBeInTheDocument();
  });

  it("returns false from areVideoPillPropsEqual when isExportedPending changes", () => {
    expect(
      areVideoPillPropsEqual(
        { video: unlinkedVideo, isExportedPending: false },
        { video: unlinkedVideo, isExportedPending: true },
      ),
    ).toBe(false);
  });
});

describe("VideoPill Grid Card Density Presentation", () => {
  const densityLocalVideo: VideoFile = {
    name: "2026-08-26 14-30-00.mp4",
    path: "/videos/density_sample.mp4",
    size: 104857600,
    modTime: 1787754600000,
    folder: "/videos",
    game: "TestGame",
  };

  afterEach(() => {
    useAppStore.setState({ cardDensity: "default" });
  });

  it("omits secondary footer details in compact grid while keeping actions and duration", () => {
    useAppStore.setState({ cardDensity: "compact" });

    const { rerender } = render(
      <VideoPill
        video={mockVideo}
        viewMode="grid"
        onSelectToggle={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.queryByText(/views/i)).not.toBeInTheDocument();
    expect(screen.getByText("10:15")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select video" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toBeInTheDocument();

    rerender(
      <VideoPill
        video={densityLocalVideo}
        viewMode="grid"
        onQuickQueue={vi.fn()}
        onUpload={vi.fn()}
      />,
    );

    expect(screen.queryByText(/100\.00 MB/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to upload queue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload to YouTube" })).toBeInTheDocument();
  });

  it("keeps metadata in comfortable grid and emphasizes two-line title in cinematic grid", () => {
    useAppStore.setState({ cardDensity: "default" });
    const { rerender } = render(<VideoPill video={mockVideo} viewMode="grid" />);
    expect(screen.getByText(/views/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3 }).className).toContain("line-clamp-2");
    expect(screen.getByRole("heading", { level: 3 }).className).toContain("text-[13px]");

    useAppStore.setState({ cardDensity: "large" });
    rerender(<VideoPill video={mockVideo} viewMode="grid" />);
    expect(screen.getByText(/views/i)).toBeInTheDocument();
    const heading = screen.getByRole("heading", { level: 3 });
    expect(heading.className).toContain("line-clamp-2");
    expect(heading.className).toContain("text-sm");
  });

  it("preserves list layout and compact player rows when cardDensity is compact", () => {
    useAppStore.setState({ cardDensity: "compact" });

    render(<VideoPill video={mockVideo} viewMode="list" compact={true} />);
    expect(screen.getByText(/views/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3 }).className).toContain("line-clamp-1");
  });
});

describe("VideoPill Watched Playback Progress", () => {
  const localProgressVideo: VideoFile = {
    name: "2026-09-01 20-00-00.mp4",
    path: "C:\\Videos\\watched_progress_sample.mp4",
    size: 104857600,
    modTime: 1787754600000,
    folder: "C:\\Videos",
    game: "TestGame",
    episode: 2,
    durationSecs: 120,
  };

  afterEach(() => {
    localStorage.removeItem(PLAYBACK_PROGRESS_STORAGE_KEY);
  });

  it("shows no watched track for missing, zero, invalid data, or YouTube-only cards", () => {
    const { rerender } = render(
      <VideoPill video={localProgressVideo} viewMode="grid" />,
    );
    expect(
      screen.queryByRole("progressbar", { name: "Watched progress" }),
    ).not.toBeInTheDocument();

    localStorage.setItem(PLAYBACK_PROGRESS_STORAGE_KEY, "{broken-json");
    rerender(
      <VideoPill
        video={{ ...localProgressVideo, path: "C:\\Videos\\invalid.mp4" }}
        viewMode="grid"
      />,
    );
    expect(
      screen.queryByRole("progressbar", { name: "Watched progress" }),
    ).not.toBeInTheDocument();

    localStorage.removeItem(PLAYBACK_PROGRESS_STORAGE_KEY);
    saveProgress(localProgressVideo.path, {
      seconds: 0,
      duration: 120,
      completed: false,
    });
    rerender(<VideoPill video={localProgressVideo} viewMode="grid" />);
    expect(
      screen.queryByRole("progressbar", { name: "Watched progress" }),
    ).not.toBeInTheDocument();

    rerender(<VideoPill video={mockVideo} viewMode="grid" />);
    expect(
      screen.queryByRole("progressbar", { name: "Watched progress" }),
    ).not.toBeInTheDocument();
  });

  it("renders partial watched progress with info color and does not imply upload status", () => {
    saveProgress(localProgressVideo.path, {
      seconds: 30,
      duration: 120,
      completed: false,
    });

    render(<VideoPill video={localProgressVideo} viewMode="grid" />);

    const bar = screen.getByRole("progressbar", { name: "Watched progress" });
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    expect(bar).toHaveAttribute("aria-valuenow", "25");
    expect(bar.firstElementChild).toHaveStyle({ width: "25%" });
    expect(bar.firstElementChild?.className).toContain("bg-info");
    expect(bar.firstElementChild?.className).not.toContain("bg-accent");
    expect(
      screen.queryByLabelText("Uploaded to YouTube"),
    ).not.toBeInTheDocument();
  });

  it("renders completed recordings at 100%", () => {
    saveProgress(localProgressVideo.path, {
      seconds: 0,
      duration: 120,
      completed: true,
    });

    render(<VideoPill video={localProgressVideo} viewMode="grid" />);

    const bar = screen.getByRole("progressbar", { name: "Watched progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(bar.firstElementChild).toHaveStyle({ width: "100%" });
  });

  it("keeps watched progress and upload progress independent when both are active", () => {
    saveProgress(localProgressVideo.path, {
      seconds: 40,
      duration: 100,
      completed: false,
    });

    const { container } = render(
      <VideoPill
        video={localProgressVideo}
        uploadProgress={62}
        viewMode="grid"
      />,
    );

    const watchedBar = screen.getByRole("progressbar", {
      name: "Watched progress",
    });
    expect(watchedBar).toHaveAttribute("aria-valuenow", "40");
    expect(watchedBar.className).toContain("bottom-0");

    expect(screen.getByLabelText("Uploading 62%")).toBeInTheDocument();
    const uploadFill = container.querySelector('div[style*="width: 62%"]');
    expect(uploadFill).toBeInTheDocument();
    expect(uploadFill?.parentElement?.className).toContain("bottom-[3px]");
  });

  it("refreshes a memoized card when progress is saved without prop changes or polling", () => {
    const otherPath = "C:\\Videos\\other_recording.mp4";
    const { rerender } = render(
      <VideoPill video={localProgressVideo} viewMode="grid" />,
    );
    expect(
      screen.queryByRole("progressbar", { name: "Watched progress" }),
    ).not.toBeInTheDocument();

    act(() => {
      saveProgress(otherPath, {
        seconds: 50,
        duration: 100,
        completed: false,
      });
    });
    expect(
      screen.queryByRole("progressbar", { name: "Watched progress" }),
    ).not.toBeInTheDocument();

    act(() => {
      saveProgress(localProgressVideo.path, {
        seconds: 90,
        duration: 120,
        completed: false,
      });
    });
    const bar = screen.getByRole("progressbar", { name: "Watched progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "75");

    rerender(<VideoPill video={localProgressVideo} viewMode="grid" />);
    expect(
      screen.getByRole("progressbar", { name: "Watched progress" }),
    ).toHaveAttribute("aria-valuenow", "75");

    act(() => {
      saveProgress(localProgressVideo.path, {
        seconds: 0,
        duration: 120,
        completed: true,
      });
    });
    expect(
      screen.getByRole("progressbar", { name: "Watched progress" }),
    ).toHaveAttribute("aria-valuenow", "100");
  });
});

describe("VideoPill Recording Favorites Toggle", () => {
  const FAVORITES_STORAGE_KEY = "amon-hen-recording-favorites:v1";

  const makeLocalVideo = (path: string, name = "clip.mp4"): VideoFile => ({
    name,
    path,
    size: 52428800,
    modTime: 1787754600000,
    folder: "C:\\Videos",
    game: "Valorant",
  });

  afterEach(() => {
    localStorage.clear();
    window.dispatchEvent(
      new StorageEvent("storage", { key: FAVORITES_STORAGE_KEY }),
    );
  });

  it("keeps two cards for the same path in sync and distinct paths with identical names independent", () => {
    const sharedPath = "C:\\Videos\\FolderA\\clip.mp4";
    const otherPath = "C:\\Videos\\FolderB\\clip.mp4";

    render(
      <>
        <VideoPill video={makeLocalVideo(sharedPath, "clip.mp4")} viewMode="grid" />
        <VideoPill video={makeLocalVideo(sharedPath, "clip.mp4")} viewMode="grid" />
        <VideoPill video={makeLocalVideo(otherPath, "clip.mp4")} viewMode="grid" />
      </>,
    );

    const buttons = screen.getAllByRole("button", {
      name: "Add recording to favorites",
    });
    expect(buttons).toHaveLength(3);
    buttons.forEach((btn) => {
      expect(btn).toHaveAttribute("aria-pressed", "false");
    });

    fireEvent.click(buttons[0]);

    const activeButtons = screen.getAllByRole("button", {
      name: "Remove recording from favorites",
    });
    expect(activeButtons).toHaveLength(2);
    activeButtons.forEach((btn) => {
      expect(btn).toHaveAttribute("aria-pressed", "true");
      expect(btn.className).toContain("text-amber-400");
    });

    const inactiveButtons = screen.getAllByRole("button", {
      name: "Add recording to favorites",
    });
    expect(inactiveButtons).toHaveLength(1);
    expect(inactiveButtons[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("does not trigger card click, select, delete, or upload on mouse or keyboard activation", () => {
    const onClick = vi.fn();
    const onSelectToggle = vi.fn();
    const onDelete = vi.fn();
    const onUpload = vi.fn();
    const video = makeLocalVideo("C:\\Videos\\isolated.mp4");

    render(
      <VideoPill
        video={video}
        viewMode="grid"
        onClick={onClick}
        onSelectToggle={onSelectToggle}
        onDelete={onDelete}
        onUpload={onUpload}
      />,
    );

    const favBtn = screen.getByRole("button", {
      name: "Add recording to favorites",
    });

    fireEvent.focus(favBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Add to favorites");
    fireEvent.blur(favBtn);

    fireEvent.keyDown(favBtn, { key: "Enter" });
    fireEvent.click(favBtn);
    expect(
      screen.getByRole("button", { name: "Remove recording from favorites" }),
    ).toHaveAttribute("aria-pressed", "true");

    expect(onClick).not.toHaveBeenCalled();
    expect(onSelectToggle).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    expect(onUpload).not.toHaveBeenCalled();

    const moreBtn = screen.getByRole("button", { name: "More actions" });
    fireEvent.click(moreBtn);
    expect(
      screen.queryByRole("menuitem", { name: /favorite/i }),
    ).not.toBeInTheDocument();
  });

  it("does not render the footer favorite toggle on YouTube videos or list view", () => {
    const localVideo = makeLocalVideo("C:\\Videos\\list_only.mp4");
    const { rerender } = render(<VideoPill video={mockVideo} viewMode="grid" />);
    expect(
      screen.queryByRole("button", { name: /favorites/i }),
    ).not.toBeInTheDocument();

    rerender(<VideoPill video={localVideo} viewMode="list" />);
    expect(
      screen.queryByRole("button", { name: /favorites/i }),
    ).not.toBeInTheDocument();
  });
});

describe("VideoPill Edited Video Invalidation", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  const makeLocalVideo = (path: string): VideoFile => ({
    name: path.split(/[/\\]/).pop() || "clip.mp4",
    path,
    size: 1024 * 1024,
    modTime: 1700000000,
    folder: "C:\\Videos",
    game: "Hades",
  });

  it("refreshes duration, generated thumb, and preview sprite for a memoized card while retaining custom artwork", async () => {
    const {
      GetThumbnail,
      GetVideoDuration,
      GetVideoPreview,
      GetCustomThumbnail,
    } = await import("../../../../wailsjs/go/backend/App");
    const { invalidateEditedVideo } = await import(
      "../../../hooks/useThumbnailQueue"
    );

    const path = "/videos/edited_refresh.mp4";
    const video = makeLocalVideo(path);

    vi.mocked(GetCustomThumbnail).mockResolvedValue("/cache/yt_thumbs/keep_custom.jpg");
    vi.mocked(GetThumbnail)
      .mockResolvedValueOnce("/cache/thumbs/old_thumb.jpg")
      .mockResolvedValueOnce("/cache/thumbs/new_thumb.jpg");
    vi.mocked(GetVideoDuration)
      .mockResolvedValueOnce(180)
      .mockResolvedValueOnce(90);
    vi.mocked(GetVideoPreview)
      .mockResolvedValueOnce("/cache/previews/old_sprite.jpg")
      .mockResolvedValueOnce("/cache/previews/new_sprite.jpg");

    const { container } = render(<VideoPill video={video} viewMode="grid" />);

    await vi.waitFor(() => {
      expect(screen.getByText("3:00")).toBeInTheDocument();
      expect(screen.getByRole("img")).toHaveAttribute(
        "src",
        "/cache/yt_thumbs/keep_custom.jpg",
      );
    });

    const card = container.firstChild as HTMLElement;
    fireEvent.mouseEnter(card);

    await vi.waitFor(() => {
      const spriteDiv = container.querySelector('div[style*="background-image"]');
      expect(spriteDiv?.getAttribute("style")).toContain("/cache/previews/old_sprite.jpg");
    });

    act(() => {
      invalidateEditedVideo(path);
    });

    await vi.waitFor(() => {
      expect(screen.getByText("1:30")).toBeInTheDocument();
      const spriteDiv = container.querySelector('div[style*="background-image"]');
      expect(spriteDiv?.getAttribute("style")).toContain("/cache/previews/new_sprite.jpg");
    });

    fireEvent.mouseLeave(card);
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      "/cache/yt_thumbs/keep_custom.jpg",
    );
  });

  it("discards delayed stale preview and duration completions from before invalidation", async () => {
    const {
      GetThumbnail,
      GetVideoDuration,
      GetVideoPreview,
      GetCustomThumbnail,
    } = await import("../../../../wailsjs/go/backend/App");
    const { invalidateEditedVideo, getCachedPreview, getCachedDuration } =
      await import("../../../hooks/useThumbnailQueue");

    const path = "/videos/edited_stale_async.mp4";
    const video = makeLocalVideo(path);

    let resolveOldDuration!: (value: number) => void;
    let resolveOldPreview!: (value: string) => void;

    vi.mocked(GetCustomThumbnail).mockResolvedValue("");
    vi.mocked(GetThumbnail)
      .mockResolvedValueOnce("/cache/thumbs/gen0.jpg")
      .mockResolvedValueOnce("/cache/thumbs/gen1.jpg");
    vi.mocked(GetVideoDuration)
      .mockImplementationOnce(
        () => new Promise<number>((resolve) => { resolveOldDuration = resolve; }),
      )
      .mockResolvedValueOnce(65);
    vi.mocked(GetVideoPreview)
      .mockImplementationOnce(
        () => new Promise<string>((resolve) => { resolveOldPreview = resolve; }),
      )
      .mockResolvedValueOnce("/cache/previews/gen1_sprite.jpg");

    const { container } = render(<VideoPill video={video} viewMode="grid" />);
    const card = container.firstChild as HTMLElement;
    fireEvent.mouseEnter(card);

    act(() => {
      invalidateEditedVideo(path);
    });

    await vi.waitFor(() => {
      expect(screen.getByText("1:05")).toBeInTheDocument();
      const spriteDiv = container.querySelector('div[style*="background-image"]');
      expect(spriteDiv?.getAttribute("style")).toContain("/cache/previews/gen1_sprite.jpg");
    });

    // Resolve old queued requests late — they must not overwrite gen1 state or cache.
    await act(async () => {
      resolveOldDuration(999);
      resolveOldPreview("/cache/previews/stale_old_sprite.jpg");
      await Promise.resolve();
    });

    expect(screen.getByText("1:05")).toBeInTheDocument();
    expect(screen.queryByText("16:39")).not.toBeInTheDocument();
    expect(getCachedDuration(path)).toBe(65);
    expect(getCachedPreview(path)).toBe("/cache/previews/gen1_sprite.jpg");
    const spriteDiv = container.querySelector('div[style*="background-image"]');
    expect(spriteDiv?.getAttribute("style")).toContain("/cache/previews/gen1_sprite.jpg");
  });

  it("does not touch watch history for other paths when invalidated", async () => {
    const { invalidateEditedVideo } = await import(
      "../../../hooks/useThumbnailQueue"
    );

    const editedPath = "/videos/edited_one.mp4";
    const otherPath = "/videos/other_one.mp4";
    saveProgress(otherPath, { seconds: 120, duration: 300, completed: false });

    const beforeRaw = localStorage.getItem(PLAYBACK_PROGRESS_STORAGE_KEY);
    act(() => {
      invalidateEditedVideo(editedPath);
    });
    const afterRaw = localStorage.getItem(PLAYBACK_PROGRESS_STORAGE_KEY);

    expect(afterRaw).toBe(beforeRaw);
  });
});

describe("VideoPill Ultrawide Grid Geometry & Stability (#393)", () => {
  afterEach(() => {
    localStorage.clear();
    useAppStore.setState({ cardDensity: "default" });
  });

  it("keeps 16:9 thumbnail slot, min-w-0 card root, natural title height, and tight footer spacing", () => {
    const localVideo: VideoFile = {
      name: "2026-10-19 18-00-00.mp4",
      path: "/videos/long-title-test.mp4",
      size: 2048 * 1024 * 1024,
      modTime: 1729350000000,
      folder: "/videos",
      game: "Overwatch 2",
      youtubeTitle:
        "ExtremelyLongUnbrokenTitleSegmentForUltrawideGridTruncationCheckWithoutDisplacingBadgesOrControls",
    };

    const { container } = render(
      <VideoPill video={localVideo} viewMode="grid" />,
    );

    const card = container.firstChild as HTMLElement;
    expect(card).toHaveClass("min-w-0", "self-start");
    expect(card).not.toHaveClass("h-full");

    const thumbSlot = card.firstChild as HTMLElement;
    expect(thumbSlot).toHaveClass("aspect-video", "w-full");

    const heading = screen.getByRole("heading", { level: 3 });
    expect(heading).toHaveClass("line-clamp-2");
    expect(heading).not.toHaveClass("min-h-[2.75em]");

    const footerMeta = screen.getByText(/2\.00 GB/);
    const footerRow = footerMeta.parentElement?.parentElement;
    expect(footerRow).toHaveClass("min-h-6", "pt-0.5");
    expect(footerRow).not.toHaveClass("mt-auto");
  });

  it("keeps watched and upload progress indicators separate when both are present", () => {
    const path = "/videos/watched-and-uploading.mp4";
    saveProgress(path, { seconds: 150, duration: 300, completed: false });

    const localVideo: VideoFile = {
      name: "2026-10-19 18-30-00.mp4",
      path,
      size: 512 * 1024 * 1024,
      modTime: 1729351800000,
      folder: "/videos",
      game: "TestGame",
    };

    const { container } = render(
      <VideoPill
        video={localVideo}
        viewMode="grid"
        uploadProgress={45}
      />,
    );

    const watchedBar = screen.getByRole("progressbar", {
      name: "Watched progress",
    });
    expect(watchedBar).toHaveClass("bottom-0", "h-[3px]");
    expect(watchedBar).toHaveAttribute("aria-valuenow", "50");

    const uploadTrack = container.querySelector(".bg-white\\/10");
    expect(uploadTrack).toBeInTheDocument();
    expect(uploadTrack).toHaveClass("bottom-[3px]", "h-[3px]");
  });
});

describe("VideoPill Ultrawide Overlay Positioning (#396)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("flips and clamps More actions menu at bottom-right and repositions with translated scroll layers without firing actions", () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(720);

    let triggerRect = {
      x: 1240,
      y: 690,
      top: 690,
      left: 1240,
      right: 1272,
      bottom: 714,
      width: 32,
      height: 24,
      toJSON: () => {},
    };

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("role") === "menu") {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 200,
            bottom: 120,
            width: 200,
            height: 120,
            toJSON: () => {},
          };
        }
        return triggerRect;
      },
    );

    render(
      <div data-scroll-layer>
        <VideoPill
          video={mockVideo}
          onEdit={onEdit}
          onDelete={onDelete}
          viewMode="grid"
        />
      </div>,
    );

    const moreBtn = screen.getByRole("button", { name: "More actions" });
    fireEvent.click(moreBtn);
    const menu = screen.getByRole("menu", { name: "Video actions" });

    // Bottom-right corner flips above trigger (690 - 120 - 4 = 566) and clamps right (1272 - 200 = 1072)
    expect(menu.style.left).toBe("1072px");
    expect(menu.style.top).toBe("566px");

    // Simulate scrolling / resizing so trigger moves to top-left corner
    triggerRect = {
      ...triggerRect,
      x: 8,
      y: 12,
      top: 12,
      left: 8,
      right: 40,
      bottom: 36,
    };
    fireEvent.scroll(document.body);
    expect(menu.style.left).toBe("8px");
    expect(menu.style.top).toBe("40px");

    // No menu action fired during reposition
    expect(onEdit).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();

    // Escape closes menu and returns focus to opener
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(moreBtn);
  });

  it("tracks context-click menu across translated scroll layer updates and closes safely if trigger is removed", () => {
    const onDelete = vi.fn();
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1920);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(1080);

    let cardRect = {
      x: 400,
      y: 300,
      top: 300,
      left: 400,
      right: 700,
      bottom: 500,
      width: 300,
      height: 200,
      toJSON: () => {},
    };

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("role") === "menu") {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 180,
            bottom: 90,
            width: 180,
            height: 90,
            toJSON: () => {},
          };
        }
        return cardRect;
      },
    );

    const { container, rerender } = render(
      <div data-scroll-layer>
        <VideoPill video={mockVideo} onDelete={onDelete} viewMode="grid" />
      </div>,
    );

    const card = container.querySelector(".group") as HTMLElement;
    fireEvent.contextMenu(card, { clientX: 450, clientY: 360 });
    const menu = screen.getByRole("menu", { name: "Video actions" });
    expect(menu.style.left).toBe("450px");
    expect(menu.style.top).toBe("360px");

    // Translate/scroll card down by 100px horizontally and 50px vertically
    cardRect = {
      ...cardRect,
      x: 500,
      y: 350,
      left: 500,
      top: 350,
      right: 800,
      bottom: 550,
    };
    fireEvent.scroll(document.body);
    expect(menu.style.left).toBe("550px");
    expect(menu.style.top).toBe("410px");
    expect(onDelete).not.toHaveBeenCalled();

    // Remove card safely without throwing
    rerender(<div data-scroll-layer />);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("VideoPill Analysis Pause Badge", () => {
  const localVideo: VideoFile = {
    name: "recording.mp4",
    path: "C:\\Videos\\recording.mp4",
    folder: "C:\\Videos",
    size: 4096,
    modTime: 1700000000,
    durationSecs: 180,
    game: "Hades",
    event: "",
    gameMode: "",
    customVars: {},
    youtubeId: "",
    youtubeTitle: "",
    remoteYouTubeTitle: "",
    contentType: "recording",
  };

  function makeAnalysisRow(
    overrides: Partial<backend.AnalysisRow> = {},
  ): backend.AnalysisRow {
    return backend.AnalysisRow.createFrom({
      path: localVideo.path,
      revision: "rev-1",
      state: "ready",
      pauseCount: 2,
      pauseMs: 15000,
      hasWaveform: true,
      hasPauses: true,
      ...overrides,
    });
  }

  it("renders count and summed duration for positive local rows and propagates clicks", () => {
    const onClick = vi.fn();
    render(
      <VideoPill
        video={localVideo}
        analysis={makeAnalysisRow({ pauseCount: 2, pauseMs: 15000 })}
        onClick={onClick}
        viewMode="grid"
      />,
    );

    const badge = screen.getByTestId("analysis-pause-badge");
    expect(badge).toHaveTextContent("2 pauses - 0:15");
    expect(badge).toHaveAttribute(
      "aria-label",
      "2 pause suggestions totaling 0:15",
    );

    fireEvent.click(badge);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("uses singular grammar for a single pause suggestion", () => {
    render(
      <VideoPill
        video={localVideo}
        analysis={makeAnalysisRow({ pauseCount: 1, pauseMs: 8000 })}
        viewMode="grid"
      />,
    );

    const badge = screen.getByTestId("analysis-pause-badge");
    expect(badge).toHaveTextContent("1 pause - 0:08");
    expect(badge).toHaveAttribute(
      "aria-label",
      "1 pause suggestion totaling 0:08",
    );
  });

  it("renders distinguishable accessible text for non-positive known states", () => {
    const cases: Array<[Partial<backend.AnalysisRow>, string]> = [
      [{ state: "ready", hasPauses: false, hasWaveform: false, pauseCount: 0, pauseMs: 0 }, "No pause suggestions"],
      [{ state: "ready", hasPauses: false, hasWaveform: true, pauseCount: 0, pauseMs: 0 }, "Pause analysis not run"],
      [{ state: "queued", hasPauses: false, pauseCount: 0, pauseMs: 0 }, "Pause analysis queued"],
      [{ state: "running", hasPauses: false, pauseCount: 0, pauseMs: 0 }, "Pause analysis in progress"],
      [{ state: "failed", hasPauses: false, pauseCount: 0, pauseMs: 0 }, "Pause analysis failed"],
      [{ state: "skipped", hasPauses: false, pauseCount: 0, pauseMs: 0 }, "Pause analysis skipped"],
      [{ state: "missing", hasPauses: false, pauseCount: 0, pauseMs: 0 }, "Pause analysis unavailable"],
    ];

    for (const [overrides, expected] of cases) {
      const { unmount } = render(
        <VideoPill
          video={localVideo}
          analysis={makeAnalysisRow(overrides)}
          viewMode="grid"
        />,
      );
      expect(screen.queryByTestId("analysis-pause-badge")).not.toBeInTheDocument();
      expect(screen.getByTestId("analysis-status-label")).toHaveTextContent(expected);
      unmount();
    }
  });

  it("does not render analysis badge or status label for remote YouTube cards", () => {
    render(
      <VideoPill
        video={mockVideo}
        analysis={makeAnalysisRow({ pauseCount: 3, pauseMs: 25000 })}
        viewMode="grid"
      />,
    );

    expect(screen.queryByTestId("analysis-pause-badge")).not.toBeInTheDocument();
    expect(screen.queryByTestId("analysis-status-label")).not.toBeInTheDocument();
  });

  it("compares displayed analysis fields in areVideoPillPropsEqual", () => {
    const baseRow = makeAnalysisRow({ pauseCount: 2, pauseMs: 15000, state: "ready" });
    const sameRow = makeAnalysisRow({ pauseCount: 2, pauseMs: 15000, state: "ready" });
    const changedCount = makeAnalysisRow({ pauseCount: 3, pauseMs: 15000, state: "ready" });
    const changedMs = makeAnalysisRow({ pauseCount: 2, pauseMs: 22000, state: "ready" });
    const changedState = makeAnalysisRow({ pauseCount: 0, pauseMs: 0, hasPauses: false, state: "failed" });

    expect(
      areVideoPillPropsEqual(
        { video: localVideo, analysis: baseRow },
        { video: localVideo, analysis: sameRow },
      ),
    ).toBe(true);
    expect(
      areVideoPillPropsEqual(
        { video: localVideo, analysis: baseRow },
        { video: localVideo, analysis: changedCount },
      ),
    ).toBe(false);
    expect(
      areVideoPillPropsEqual(
        { video: localVideo, analysis: baseRow },
        { video: localVideo, analysis: changedMs },
      ),
    ).toBe(false);
    expect(
      areVideoPillPropsEqual(
        { video: localVideo, analysis: baseRow },
        { video: localVideo, analysis: changedState },
      ),
    ).toBe(false);
    expect(
      areVideoPillPropsEqual(
        { video: localVideo, analysis: baseRow },
        { video: localVideo, analysis: undefined },
      ),
    ).toBe(false);
  });
});





