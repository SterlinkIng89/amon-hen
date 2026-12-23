import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import PlaylistCard from "../PlaylistCard";
import { YTPlaylist } from "../../../types";
import * as appBackend from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  DeletePlaylist: vi.fn().mockResolvedValue(undefined),
}));

const mockPlaylist: YTPlaylist = {
  id: "pl-test-1",
  title: "Valorant Ranked Highlights",
  description: "Best clips from ranked matches",
  thumbnailUrl: "https://example.com/thumb.jpg",
  videoCount: 12,
  privacy: "public",
  publishedAt: "2026-01-01T00:00:00Z",
};

describe("PlaylistCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders public visibility badge directly below title in grid mode", () => {
    render(<PlaylistCard playlist={mockPlaylist} viewMode="grid" />);

    expect(screen.getByText("Valorant Ranked Highlights")).toBeInTheDocument();
    const badge = screen.getByText("Public").closest("span");
    expect(badge).toBeInTheDocument();
    expect(screen.getByText("12 videos")).toBeInTheDocument();

    const titleGroup = screen.getByTestId("playlist-card-header");
    expect(titleGroup).toContainElement(badge);

    const footer = screen.getByTestId("playlist-card-footer");
    expect(footer).toContainElement(screen.getByText("12 videos"));
    expect(footer).not.toContainElement(badge);
  });

  it("renders unlisted visibility badge directly below title in list mode", () => {
    const unlistedPlaylist: YTPlaylist = {
      ...mockPlaylist,
      privacy: "unlisted",
    };

    render(<PlaylistCard playlist={unlistedPlaylist} viewMode="list" />);

    expect(screen.getByText("Valorant Ranked Highlights")).toBeInTheDocument();
    const badge = screen.getByText("Unlisted").closest("span");
    expect(badge).toBeInTheDocument();

    const titleGroup = screen.getByTestId("playlist-card-header");
    expect(titleGroup).toContainElement(badge);

    const footer = screen.getByTestId("playlist-card-footer");
    expect(footer).toContainElement(screen.getByText("12 videos"));
    expect(footer).not.toContainElement(badge);
  });

  it("renders private visibility badge directly below title", () => {
    const privatePlaylist: YTPlaylist = {
      ...mockPlaylist,
      privacy: "private",
    };

    render(<PlaylistCard playlist={privatePlaylist} />);

    expect(screen.getByText("Private")).toBeInTheDocument();
    const badge = screen.getByText("Private").closest("span");
    const titleGroup = screen.getByTestId("playlist-card-header");
    expect(titleGroup).toContainElement(badge);
  });

  it("falls back to Public when privacy is undefined or empty", () => {
    const noPrivacyPlaylist: YTPlaylist = {
      ...mockPlaylist,
      privacy: "",
    };

    render(<PlaylistCard playlist={noPrivacyPlaylist} />);

    expect(screen.getByText("Public")).toBeInTheDocument();
  });

  it("handles missing cover thumbnail and empty playlists cleanly", () => {
    const emptyPlaylist: YTPlaylist = {
      ...mockPlaylist,
      thumbnailUrl: "",
      videoCount: 0,
    };

    render(<PlaylistCard playlist={emptyPlaylist} viewMode="grid" />);

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("0 videos")).toBeInTheDocument();
  });

  it("handles selection toggle and card click without cross-firing", () => {
    const onClick = vi.fn();
    const onSelectToggle = vi.fn();

    render(
      <PlaylistCard
        playlist={mockPlaylist}
        onClick={onClick}
        onSelectToggle={onSelectToggle}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: `Open playlist ${mockPlaylist.title}` }),
    );
    expect(onClick).toHaveBeenCalledTimes(1);

    const selectBtn = screen.getByRole("button", {
      name: `Select ${mockPlaylist.title}`,
    });
    expect(selectBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(selectBtn);
    expect(onSelectToggle).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("reflects multi-selected state and supports keyboard open", () => {
    const onClick = vi.fn();
    const onSelectToggle = vi.fn();

    render(
      <PlaylistCard
        playlist={mockPlaylist}
        multiSelected
        onClick={onClick}
        onSelectToggle={onSelectToggle}
      />,
    );

    const selectBtn = screen.getByRole("button", {
      name: `Deselect ${mockPlaylist.title}`,
    });
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");

    const card = screen.getByRole("button", {
      name: `Open playlist ${mockPlaylist.title}`,
    });
    fireEvent.click(card);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("calls onEdit when edit button is clicked without triggering card onClick", () => {
    const onClick = vi.fn();
    const onEdit = vi.fn();

    render(
      <PlaylistCard
        playlist={mockPlaylist}
        onClick={onClick}
        onEdit={onEdit}
      />,
    );

    const editBtn = screen.getByRole("button", { name: "Edit playlist" });
    expect(editBtn).toBeInTheDocument();

    fireEvent.click(editBtn);

    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("handles deletion confirmation, cancel, and calling DeletePlaylist", async () => {
    const onClick = vi.fn();
    const onDeleted = vi.fn();
    render(
      <PlaylistCard
        playlist={mockPlaylist}
        onClick={onClick}
        onDeleted={onDeleted}
      />,
    );

    const deleteBtn = screen.getByRole("button", {
      name: "Delete playlist from YouTube",
    });
    fireEvent.click(deleteBtn);
    expect(screen.getByText("Delete from YouTube?")).toBeInTheDocument();

    // Cancel returns to normal card without calling DeletePlaylist or onClick
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Delete from YouTube?")).not.toBeInTheDocument();
    expect(appBackend.DeletePlaylist).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();

    // Confirm calls DeletePlaylist once with the original target id
    fireEvent.click(
      screen.getByRole("button", { name: "Delete playlist from YouTube" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(appBackend.DeletePlaylist).toHaveBeenCalledTimes(1);
      expect(appBackend.DeletePlaylist).toHaveBeenCalledWith("pl-test-1");
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });
  });

  it("renders duplicate warning badge when duplicateCount > 0 in grid view", () => {
    const playlistWithDups: YTPlaylist = {
      ...mockPlaylist,
      duplicateCount: 1,
    };

    render(<PlaylistCard playlist={playlistWithDups} viewMode="grid" />);

    const badge = screen.getByTestId("duplicate-badge");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent("1 duplicate");

    const header = screen.getByTestId("playlist-card-header");
    expect(header).toContainElement(badge);
  });

  it("renders duplicate warning badge with correct pluralization in list view", () => {
    const playlistWithMultipleDups: YTPlaylist = {
      ...mockPlaylist,
      duplicateCount: 3,
    };

    render(
      <PlaylistCard playlist={playlistWithMultipleDups} viewMode="list" />,
    );

    const badge = screen.getByTestId("duplicate-badge");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent("3 duplicates");

    const header = screen.getByTestId("playlist-card-header");
    expect(header).toContainElement(badge);
  });

  it("does not render duplicate badge when duplicateCount is 0 or undefined", () => {
    const { rerender } = render(
      <PlaylistCard playlist={mockPlaylist} viewMode="grid" />,
    );
    expect(screen.queryByTestId("duplicate-badge")).not.toBeInTheDocument();

    const playlistZeroDups: YTPlaylist = {
      ...mockPlaylist,
      duplicateCount: 0,
    };
    rerender(<PlaylistCard playlist={playlistZeroDups} viewMode="grid" />);
    expect(screen.queryByTestId("duplicate-badge")).not.toBeInTheDocument();
  });

  it("wraps long titles without obscuring action buttons", () => {
    const longTitlePlaylist: YTPlaylist = {
      ...mockPlaylist,
      title:
        "Extremely Long Playlist Title That Should Wrap Cleanly And Never Obscure Edit Or Delete Controls Across Viewports",
    };

    render(
      <PlaylistCard
        playlist={longTitlePlaylist}
        onClick={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: longTitlePlaylist.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit playlist" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Delete playlist from YouTube" }),
    ).toBeInTheDocument();
  });

  it("keeps 16:9 aspect-video cover ratio in list mode and stable footer row", () => {
    const emptyLongPlaylist: YTPlaylist = {
      ...mockPlaylist,
      title:
        "Very Long Playlist Title With Zero Videos To Verify Ratio And Stable Footer Row",
      thumbnailUrl: "",
      videoCount: 0,
    };

    const { container } = render(
      <PlaylistCard playlist={emptyLongPlaylist} viewMode="list" />,
    );

    const thumbContainer = container.querySelector(".aspect-video");
    expect(thumbContainer).toBeInTheDocument();
    expect(thumbContainer).not.toHaveClass("h-full");

    const footer = screen.getByTestId("playlist-card-footer");
    expect(footer).toHaveClass("mt-auto", "min-h-5", "shrink-0");
    expect(footer).toHaveTextContent("0 videos");
  });
});
