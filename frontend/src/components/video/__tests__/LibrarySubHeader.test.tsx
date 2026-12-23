import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import LibrarySubHeader from "../LibrarySubHeader";
import { VideoFile } from "../../../types";

describe("LibrarySubHeader", () => {
  const dummyProps = {
    folders: ["C:\\videos"],
    activeFolders: [],
    filteredVideos: [],
    searchQuery: "",
    sortMode: "date" as const,
    groupMode: "date" as const,
    onSearchChange: vi.fn(),
    onSortChange: vi.fn(),
    onGroupChange: vi.fn(),
    onToggleFolder: vi.fn(),
    onOpenFolderSettings: vi.fn(),
    filterUploaded: false,
    onToggleFilterUploaded: vi.fn(),
    advancedFilters: { dateFrom: "", dateTo: "", excludeWords: [] },
    onAdvancedFiltersChange: vi.fn(),
    onOpenTagManagement: vi.fn(),
    availableTags: ["Elden Ring", "Hollow Knight"],
    tagFilter: "",
    onTagFilterChange: vi.fn(),
  };

  it("renders a responsive subheader without fixed height h-14", () => {
    const { container } = render(<LibrarySubHeader {...dummyProps} />);
    const stickyHeaderInner = container.querySelector(
      ".sticky.top-0 > div:first-child",
    );

    expect(stickyHeaderInner).toBeInTheDocument();
    expect(stickyHeaderInner).not.toHaveClass("h-14");
    expect(stickyHeaderInner).toHaveClass("min-h-14");
    expect(stickyHeaderInner).toHaveClass("py-2");
  });

  it("renders tag filter dropdown with default and available tag options and triggers onTagFilterChange", () => {
    const onTagFilterChange = vi.fn();
    render(
      <LibrarySubHeader
        {...dummyProps}
        availableTags={["Elden Ring", "Hollow Knight"]}
        tagFilter=""
        onTagFilterChange={onTagFilterChange}
      />,
    );

    const select = screen.getByRole("combobox", { name: "Filter by tag" });
    expect(select).toBeInTheDocument();

    const options = screen.getAllByRole("option");
    const optionValues = options.map((opt) => (opt as HTMLOptionElement).value);

    expect(optionValues).toContain("");
    expect(optionValues).toContain("__untagged__");
    expect(optionValues).toContain("__placeholders__");
    expect(optionValues).toContain("Elden Ring");
    expect(optionValues).toContain("Hollow Knight");

    fireEvent.change(select, { target: { value: "__untagged__" } });
    expect(onTagFilterChange).toHaveBeenCalledWith("__untagged__");

    fireEvent.change(select, { target: { value: "Elden Ring" } });
    expect(onTagFilterChange).toHaveBeenCalledWith("Elden Ring");
  });

  it("renders Duration and Episode sort buttons and triggers onSortChange", () => {
    const onSortChange = vi.fn();
    render(
      <LibrarySubHeader
        {...dummyProps}
        sortMode="date"
        onSortChange={onSortChange}
      />,
    );

    const durationBtn = screen.getByRole("button", { name: "Duration" });
    const episodeBtn = screen.getByRole("button", { name: "Episode" });

    expect(durationBtn).toBeInTheDocument();
    expect(episodeBtn).toBeInTheDocument();

    fireEvent.click(durationBtn);
    expect(onSortChange).toHaveBeenCalledWith("duration");

    fireEvent.click(episodeBtn);
    expect(onSortChange).toHaveBeenCalledWith("episode");
  });

  it("renders Group control buttons and triggers onGroupChange", () => {
    const onGroupChange = vi.fn();
    render(
      <LibrarySubHeader
        {...dummyProps}
        groupMode="date"
        onGroupChange={onGroupChange}
      />,
    );

    const gameBtn = screen.getByRole("button", { name: "Game" });
    const statusBtn = screen.getByRole("button", { name: "Status" });
    const folderBtn = screen.getByRole("button", { name: "Folder" });
    const noneBtn = screen.getByRole("button", { name: "None" });

    expect(gameBtn).toBeInTheDocument();
    expect(statusBtn).toBeInTheDocument();
    expect(folderBtn).toBeInTheDocument();
    expect(noneBtn).toBeInTheDocument();

    fireEvent.click(gameBtn);
    expect(onGroupChange).toHaveBeenCalledWith("game");

    fireEvent.click(statusBtn);
    expect(onGroupChange).toHaveBeenCalledWith("status");

    fireEvent.click(folderBtn);
    expect(onGroupChange).toHaveBeenCalledWith("folder");

    fireEvent.click(noneBtn);
    expect(onGroupChange).toHaveBeenCalledWith("none");
  });

  it("passes onToggleFilterUploaded to StatsBar and triggers toggle when clicked", () => {
    const onToggleFilterUploaded = vi.fn();
    const mockVideos: VideoFile[] = [
      {
        name: "vid1.mp4",
        path: "C:\\videos\\vid1.mp4",
        size: 1000,
        modTime: 1234567,
        folder: "C:\\videos",
        game: "Elden Ring",
      },
      {
        name: "vid2.mp4",
        path: "C:\\videos\\vid2.mp4",
        size: 2000,
        modTime: 1234568,
        folder: "C:\\videos",
        game: "Elden Ring",
        youtubeId: "yt123",
      },
    ];

    render(
      <LibrarySubHeader
        {...dummyProps}
        filteredVideos={mockVideos}
        onToggleFilterUploaded={onToggleFilterUploaded}
      />,
    );

    const pendingBtn = screen.getByRole("button", {
      name: /pending upload/i,
    });
    expect(pendingBtn).toBeInTheDocument();

    fireEvent.click(pendingBtn);
    expect(onToggleFilterUploaded).toHaveBeenCalledTimes(1);
  });

  it("handles long folder paths, folder settings, and active folder removal", () => {
    const longFolder =
      "C:\\Users\\Streamer\\Videos\\Recordings\\2026\\ExtremelyLongFolderNameForTestingTruncation";
    const onToggleFolder = vi.fn();
    const onOpenFolderSettings = vi.fn();

    render(
      <LibrarySubHeader
        {...dummyProps}
        folders={[longFolder]}
        activeFolders={[longFolder]}
        onToggleFolder={onToggleFolder}
        onOpenFolderSettings={onOpenFolderSettings}
      />,
    );

    const folderBtn = screen.getByRole("button", {
      name: "ExtremelyLongFolderNameForTestingTruncation",
    });
    expect(folderBtn).toHaveAttribute("aria-pressed", "true");

    const settingsBtn = screen.getByRole("button", {
      name: /Folder settings for ExtremelyLongFolderNameForTestingTruncation/i,
    });
    const removeBtn = screen.getByRole("button", {
      name: /Remove ExtremelyLongFolderNameForTestingTruncation filter/i,
    });

    fireEvent.click(settingsBtn);
    expect(onOpenFolderSettings).toHaveBeenCalledTimes(1);
    expect(onOpenFolderSettings).toHaveBeenCalledWith(longFolder);
    expect(onToggleFolder).not.toHaveBeenCalled();

    fireEvent.click(removeBtn);
    expect(onToggleFolder).toHaveBeenCalledTimes(1);
    expect(onToggleFolder).toHaveBeenCalledWith(longFolder);
  });

  it("supports empty tags list and unfilled variables filter option", () => {
    const onTagFilterChange = vi.fn();

    render(
      <LibrarySubHeader
        {...dummyProps}
        availableTags={[]}
        tagFilter=""
        onTagFilterChange={onTagFilterChange}
      />,
    );

    const select = screen.getByRole("combobox", { name: "Filter by tag" });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(3);

    fireEvent.change(select, { target: { value: "__placeholders__" } });
    expect(onTagFilterChange).toHaveBeenCalledTimes(1);
    expect(onTagFilterChange).toHaveBeenCalledWith("__placeholders__");
  });

  it("clears search query when clear button is clicked", () => {
    const onSearchChange = vi.fn();

    render(
      <LibrarySubHeader
        {...dummyProps}
        searchQuery="elden"
        onSearchChange={onSearchChange}
      />,
    );

    const clearBtn = screen.getByRole("button", { name: "Clear search" });
    fireEvent.click(clearBtn);
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith("");
  });

  it("hides Favorites only toggle when onToggleFavorites is not provided", () => {
    render(<LibrarySubHeader {...dummyProps} />);
    expect(
      screen.queryByRole("button", { name: "Favorites only" }),
    ).not.toBeInTheDocument();
  });

  it("renders Favorites only toggle with aria-pressed and matching active treatment", () => {
    const onToggleFavorites = vi.fn();
    const { rerender } = render(
      <LibrarySubHeader
        {...dummyProps}
        favoritesOnly={false}
        onToggleFavorites={onToggleFavorites}
      />,
    );

    const btn = screen.getByRole("button", { name: "Favorites only" });
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveAttribute("aria-pressed", "false");
    expect(btn).toHaveClass("btn", "btn-sm", "btn-secondary");

    fireEvent.click(btn);
    expect(onToggleFavorites).toHaveBeenCalledTimes(1);

    rerender(
      <LibrarySubHeader
        {...dummyProps}
        favoritesOnly={true}
        onToggleFavorites={onToggleFavorites}
      />,
    );

    const activeBtn = screen.getByRole("button", { name: "Favorites only" });
    expect(activeBtn).toHaveAttribute("aria-pressed", "true");
    expect(activeBtn).toHaveClass("bg-accent/15", "text-accent", "border-accent/50");
  });

  it("uses the shared desktop frame, bounded flexible search, and wrapping groups", () => {
    const { container } = render(
      <LibrarySubHeader
        {...dummyProps}
        advancedFilters={{
          dateFrom: "2026-01-01",
          dateTo: "2026-12-31",
          excludeWords: ["draft"],
        }}
      />,
    );

    const topRow = container.querySelector(".sticky.top-0 > div:first-child");
    expect(topRow).toHaveClass("desktop-frame", "justify-between", "flex-wrap");
    expect(topRow).not.toHaveClass("px-4");

    const searchInput = screen.getByRole("textbox", { name: "Search videos" });
    expect(searchInput).toHaveClass("control-sm", "w-full");
    expect(searchInput.parentElement).toHaveClass(
      "flex-1",
      "min-w-[180px]",
      "max-w-[360px]",
    );

    const groupControl = screen.getByRole("group", { name: "Group videos" });
    const sortControl = screen.getByRole("group", { name: "Sort videos" });
    expect(groupControl.closest(".max-w-full")).toBe(sortControl.closest(".max-w-full"));
    expect(groupControl.closest(".max-w-full")).toHaveClass("flex-wrap", "shrink-0");
  });

  it("renders the Has pause suggestions toggle only when callback is provided and supports aria-pressed state", () => {
    const onToggleSuggestions = vi.fn();
    const { rerender } = render(<LibrarySubHeader {...dummyProps} />);

    expect(
      screen.queryByRole("button", { name: "Has pause suggestions" }),
    ).not.toBeInTheDocument();

    rerender(
      <LibrarySubHeader
        {...dummyProps}
        suggestionsOnly={false}
        onToggleSuggestions={onToggleSuggestions}
      />,
    );

    const btn = screen.getByRole("button", { name: "Has pause suggestions" });
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveAttribute("aria-pressed", "false");
    expect(btn).toHaveClass("btn", "btn-sm", "btn-secondary");

    fireEvent.click(btn);
    expect(onToggleSuggestions).toHaveBeenCalledTimes(1);

    rerender(
      <LibrarySubHeader
        {...dummyProps}
        suggestionsOnly={true}
        onToggleSuggestions={onToggleSuggestions}
      />,
    );

    const activeBtn = screen.getByRole("button", {
      name: "Has pause suggestions",
    });
    expect(activeBtn).toHaveAttribute("aria-pressed", "true");
    expect(activeBtn).toHaveClass(
      "bg-accent/15",
      "text-accent",
      "border-accent/50",
    );
  });
});

