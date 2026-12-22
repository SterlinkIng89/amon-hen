import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { SteamGameInspectorGrid } from "../SteamGameInspectorGrid";
import { SteamGameInsight } from "../../../utils/steamInsightsUtils";

describe("SteamGameInspectorGrid", () => {
  const sampleGames: readonly SteamGameInsight[] = [
    {
      appid: 105600,
      name: "Terraria",
      playtimeHours: 150.5,
      playtimeForever: 9030,
      playtime2Weeks: 120,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/105600/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/105600/library_600x900_2x.jpg",
      achievementsPct: 80,
      developers: "Re-Logic",
      publishers: "Re-Logic",
      genres: "Action, Adventure",
      ytVideosCount: 5,
      ytRecordedHours: 12.5,
    },
    {
      appid: 292030,
      name: "The Witcher 3: Wild Hunt",
      playtimeHours: 85.0,
      playtimeForever: 5100,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/292030/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/292030/library_600x900_2x.jpg",
      achievementsPct: 65,
      developers: "CD PROJEKT RED",
      publishers: "CD PROJEKT RED",
      genres: "RPG",
      ytVideosCount: 0,
      ytRecordedHours: 0,
      backlogStatus: "up_next",
      personalTier: "S",
      personalScore: 10,
    },
    {
      appid: 550,
      name: "Left 4 Dead 2",
      playtimeHours: 25.0,
      playtimeForever: 1500,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/550/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/550/library_600x900_2x.jpg",
      achievementsPct: 40,
      developers: "Valve",
      publishers: "Valve",
      genres: "Action",
      ytVideosCount: 0,
      ytRecordedHours: 0,
    },
    {
      appid: 730,
      name: "Counter-Strike 2",
      playtimeHours: 5.0,
      playtimeForever: 300,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/730/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/730/library_600x900_2x.jpg",
      achievementsPct: 10,
      developers: "Valve",
      publishers: "Valve",
      genres: "Action",
      ytVideosCount: 0,
      ytRecordedHours: 0,
    },
  ];

  it("renders header bar with title, game count, and search input", () => {
    const onSearchChange = vi.fn();
    const onClearFilters = vi.fn();

    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={true}
        searchQuery=""
        onSearchChange={onSearchChange}
        onClearFilters={onClearFilters}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
      />
    );

    expect(screen.getByText("All games")).toBeDefined();
    expect(screen.getByText("4 games")).toBeDefined();

    const clearBtn = screen.getByTestId("inspector-clear-filter");
    expect(clearBtn).toBeDefined();
    fireEvent.click(clearBtn);
    expect(onClearFilters).toHaveBeenCalledTimes(1);

    const searchInput = screen.getByTestId("inspector-game-search");
    fireEvent.change(searchInput, { target: { value: "witcher" } });
    expect(onSearchChange).toHaveBeenCalledWith("witcher");
  });

  it("renders clean empty state when games list is empty", () => {
    const onClearFilters = vi.fn();
    render(
      <SteamGameInspectorGrid
        games={[]}
        activeFilterTitle="Genre: Simulation"
        hasActiveFilter={true}
        searchQuery="NonExistent"
        onSearchChange={vi.fn()}
        onClearFilters={onClearFilters}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
      />
    );

    expect(screen.getByText(/no matching games found/i)).toBeDefined();
    const resetBtn = screen.getByTestId("empty-reset-filters");
    fireEvent.click(resetBtn);
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("renders spotlight card for games[0] by default and switches when clicking another card", () => {
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
      />
    );

    const spotlight = screen.getByTestId("inspector-spotlight-card");
    expect(spotlight.textContent).toContain("Terraria");
    expect(spotlight.textContent).toContain("150.5h");
    expect(spotlight.textContent).toContain("Top played");

    const witcherCard = screen.getByTestId("game-card-292030");
    fireEvent.click(witcherCard);

    expect(spotlight.textContent).toContain("The Witcher 3: Wild Hunt");
    expect(spotlight.textContent).toContain("85h");
    expect(spotlight.textContent).toContain("#2 selected");
  });

  it("renders YouTube bridge badge or unrecorded gem badge accurately", () => {
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
      />
    );

    const ytBadge = screen.getByTestId("yt-badge-105600");
    expect(ytBadge.textContent).toContain("5 YT vids");

    const gemBadge = screen.getByTestId("unrecorded-gem-550");
    expect(gemBadge.textContent).toContain("Unrecorded gem");

    expect(screen.queryByTestId("yt-badge-730")).toBeNull();
    expect(screen.queryByTestId("unrecorded-gem-730")).toBeNull();
  });

  it("handles quick queue button clicks without triggering card selection", () => {
    const onQuickQueue = vi.fn();
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={onQuickQueue}
        onQuickRate={vi.fn()}
      />
    );

    const queueBtn = screen.getByTestId("quick-queue-105600");
    expect(queueBtn.textContent).toContain("Up next");
    fireEvent.click(queueBtn);
    expect(onQuickQueue).toHaveBeenCalledWith(105600, "up_next");

    const queuedBadge = screen.getByTestId("quick-queue-292030");
    expect(queuedBadge.textContent).toContain("Up next");
  });

  it("handles quick rating tier buttons and displays rated tier pill", () => {
    const onQuickRate = vi.fn();
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={onQuickRate}
      />
    );

    const rateContainer = screen.getByTestId("quick-rate-105600");
    const sBtn = rateContainer.querySelector('[data-tier="S"]')!;
    expect(sBtn).toBeDefined();

    fireEvent.click(sBtn);
    expect(onQuickRate).toHaveBeenCalledWith(105600, "S", 10);

    const ratedPill = screen.getByTestId("quick-rate-292030");
    expect(ratedPill.textContent).toContain("Tier S");
  });

  it("limits visible items to 24 and supports load more pagination", () => {
    const manyGames: SteamGameInsight[] = Array.from({ length: 30 }, (_, i) => ({
      appid: 1000 + i,
      name: `Game ${i + 1}`,
      playtimeHours: 100 - i,
      playtimeForever: (100 - i) * 60,
      playtime2Weeks: 0,
      headerUrl: "",
      posterUrl: "",
      achievementsPct: 50,
      developers: "Studio",
      publishers: "Publisher",
      genres: "Genre",
      ytVideosCount: 0,
      ytRecordedHours: 0,
    }));

    render(
      <SteamGameInspectorGrid
        games={manyGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
      />
    );

    expect(screen.getByTestId("game-card-1000")).toBeDefined();
    expect(screen.getByTestId("game-card-1023")).toBeDefined();
    expect(screen.queryByTestId("game-card-1024")).toBeNull();

    const loadMoreBtn = screen.getByTestId("inspector-load-more");
    fireEvent.click(loadMoreBtn);

    expect(screen.getByTestId("game-card-1024")).toBeDefined();
    expect(screen.getByTestId("game-card-1029")).toBeDefined();
    expect(screen.queryByTestId("inspector-load-more")).toBeNull();
  });

  it("opens inline 1-10 popover on unrated game and allows selecting concrete score", async () => {
    const onQuickRate = vi.fn().mockResolvedValue(undefined);
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={onQuickRate}
      />
    );

    const openPopoverBtn = screen.getByTestId("quick-score-open-105600");
    expect(openPopoverBtn).toBeDefined();

    // Click trigger to open popover
    fireEvent.click(openPopoverBtn);
    expect(screen.getByTestId("quick-rate-popover-105600")).toBeDefined();

    // Select score 9 -> maps to tier S by default
    const score9Btn = screen.getByTestId("popover-score-105600-9");
    fireEvent.click(score9Btn);
    expect(onQuickRate).toHaveBeenCalledWith(105600, "S", 9);
    await waitFor(() => {
      expect(screen.queryByTestId("quick-rate-popover-105600")).toBeNull();
    });

    // Open again and select score 7 -> maps to tier B by default
    fireEvent.click(openPopoverBtn);
    const score7Btn = screen.getByTestId("popover-score-105600-7");
    fireEvent.click(score7Btn);
    expect(onQuickRate).toHaveBeenCalledWith(105600, "B", 7);
    await waitFor(() => {
      expect(screen.queryByTestId("quick-rate-popover-105600")).toBeNull();
    });
  });

  it("renders rated game with edit badge, popover selection, and 1-click remove rating", async () => {
    const onQuickRate = vi.fn().mockResolvedValue(undefined);
    const onRemoveRating = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={onQuickRate}
        onRemoveRating={onRemoveRating}
      />
    );

    // Rated badge displays tier and score
    const editBtn = screen.getByTestId("quick-rate-edit-292030");
    expect(editBtn.textContent).toContain("Tier S");
    expect(editBtn.textContent).toContain("10/10");

    // Open popover from rated badge and change score to 9
    fireEvent.click(editBtn);
    expect(screen.getByTestId("quick-rate-popover-292030")).toBeDefined();
    const score9Btn = screen.getByTestId("popover-score-292030-9");
    fireEvent.click(score9Btn);
    expect(onQuickRate).toHaveBeenCalledWith(292030, "S", 9);
    await waitFor(() => {
      expect(screen.queryByTestId("quick-rate-popover-292030")).toBeNull();
    });

    // 1-click remove button calls onRemoveRating
    const clearBtn = screen.getByTestId("quick-rate-clear-292030");
    fireEvent.click(clearBtn);
    await waitFor(() => {
      expect(onRemoveRating).toHaveBeenCalledWith(292030);
    });

    // Also verify popover remove button
    fireEvent.click(editBtn);
    const popoverRemoveBtn = screen.getByTestId("popover-remove-rating-292030");
    fireEvent.click(popoverRemoveBtn);
    await waitFor(() => {
      expect(onRemoveRating).toHaveBeenCalledTimes(2);
    });
  });

  it("handles backlog status selection dropdown and 1-click dequeue button", () => {
    const onQuickQueue = vi.fn();
    const onRemoveBacklog = vi.fn();

    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={onQuickQueue}
        onQuickRate={vi.fn()}
        onRemoveBacklog={onRemoveBacklog}
      />
    );

    // Quick queue container preserves readable text label
    const queueContainer = screen.getByTestId("quick-queue-292030");
    expect(queueContainer.textContent).toContain("Up next");

    // Select element allows changing status
    const selectElem = screen.getByTestId("quick-queue-select-292030");
    fireEvent.change(selectElem, { target: { value: "playing" } });
    expect(onQuickQueue).toHaveBeenCalledWith(292030, "playing");

    // 1-click dequeue button calls onRemoveBacklog
    const dequeueBtn = screen.getByTestId("quick-queue-clear-292030");
    fireEvent.click(dequeueBtn);
    expect(onRemoveBacklog).toHaveBeenCalledWith(292030);
  });

  it("supports sorting games via inspector-sort-select in both controlled and uncontrolled modes", () => {
    const onSortChange = vi.fn();

    const { rerender } = render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
        sortBy="hours"
        onSortChange={onSortChange}
      />
    );

    const sortSelect = screen.getByTestId("inspector-sort-select");
    expect(sortSelect).toBeDefined();

    // Controlled mode: fires onSortChange
    fireEvent.change(sortSelect, { target: { value: "score" } });
    expect(onSortChange).toHaveBeenCalledWith("score");

    // Re-render with sortBy="score"
    rerender(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
        sortBy="score"
        onSortChange={onSortChange}
      />
    );

    // Highest rated game (The Witcher 3: Wild Hunt, score 10) is spotlighted
    const spotlight = screen.getByTestId("inspector-spotlight-card");
    expect(spotlight.textContent).toContain("The Witcher 3: Wild Hunt");
  });

  it("renders enriched spotlight card with rating badge, 2-week playtime, and personal notes", () => {
    const enrichedGames: SteamGameInsight[] = [
      {
        appid: 292030,
        name: "The Witcher 3: Wild Hunt",
        playtimeHours: 85.0,
        playtimeForever: 5100,
        playtime2Weeks: 120, // 2 hours
        headerUrl: "",
        posterUrl: "",
        achievementsPct: 65,
        developers: "CD PROJEKT RED",
        publishers: "CD PROJEKT RED",
        genres: "RPG",
        ytVideosCount: 2,
        ytRecordedHours: 4,
        personalTier: "S",
        personalScore: 10,
        personalNotes: "Masterpiece open world RPG",
      },
    ];

    render(
      <SteamGameInspectorGrid
        games={enrichedGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
      />
    );

    const spotlight = screen.getByTestId("inspector-spotlight-card");
    expect(spotlight.textContent).toContain("Tier S · 10/10");
    expect(spotlight.textContent).toContain("2h last 2w");
    expect(spotlight.textContent).toContain("Masterpiece open world RPG");
  });

  it("rejects decimal scores and accepts integer scores via score input in popover", async () => {
    const onQuickRate = vi.fn().mockResolvedValue(undefined);
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={onQuickRate}
      />
    );

    // Open popover on unrated game
    const openBtn = screen.getByTestId("quick-score-open-105600");
    fireEvent.click(openBtn);

    // Decimal score 8.5 is rejected without calling onQuickRate
    const scoreInput = screen.getByTestId("popover-score-input-105600");
    fireEvent.change(scoreInput, { target: { value: "8.5" } });
    const applyBtn = screen.getByTestId("popover-score-apply-105600");
    fireEvent.click(applyBtn);

    expect(onQuickRate).not.toHaveBeenCalled();
    expect(screen.getByTestId("quick-rate-popover-105600")).toBeDefined();

    // Integer score 8 succeeds and closes popover
    fireEvent.change(scoreInput, { target: { value: "8" } });
    fireEvent.click(applyBtn);

    expect(onQuickRate).toHaveBeenCalledWith(105600, "A", 8);
    await waitFor(() => {
      expect(screen.queryByTestId("quick-rate-popover-105600")).toBeNull();
    });
  });

  it("keeps popover open when onQuickRate rejects and catches direct quick-button failures", async () => {
    const onQuickRate = vi.fn().mockRejectedValue(new Error("Rate failed"));
    const onRemoveRating = vi.fn().mockRejectedValue(new Error("Remove failed"));
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={onQuickRate}
        onRemoveRating={onRemoveRating}
      />
    );

    // Direct quick-rate button catches rejection and displays error
    const quickRate = screen.getByTestId("quick-rate-105600");
    const sBtn = quickRate.querySelector('button[data-tier="S"]') as HTMLButtonElement;
    fireEvent.click(sBtn);

    await waitFor(() => {
      expect(screen.getByTestId("quick-rate-error-105600")).toBeDefined();
    });

    // Direct 1-click remove catches rejection and displays error
    fireEvent.click(screen.getByTestId("quick-rate-clear-292030"));
    await waitFor(() => {
      expect(screen.getByTestId("quick-rate-error-292030")).toBeDefined();
    });

    // Popover stays open and editable when onQuickRate rejects
    fireEvent.click(screen.getByTestId("quick-score-open-105600"));
    fireEvent.click(screen.getByTestId("popover-score-105600-9"));

    await waitFor(() => {
      expect(screen.getByTestId("popover-error-105600")).toBeDefined();
    });
    expect(screen.getByTestId("quick-rate-popover-105600")).toBeDefined();
  });

  it("guards direct quick-rate buttons against duplicate clicks while pending", async () => {
    let resolveRate!: () => void;
    const onQuickRate = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRate = resolve;
        }),
    );
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={onQuickRate}
      />
    );

    const quickRate = screen.getByTestId("quick-rate-105600");
    const sBtn = quickRate.querySelector('button[data-tier="S"]') as HTMLButtonElement;
    const aBtn = quickRate.querySelector('button[data-tier="A"]') as HTMLButtonElement;
    fireEvent.click(sBtn);
    fireEvent.click(aBtn);

    expect(onQuickRate).toHaveBeenCalledTimes(1);

    resolveRate();
    await waitFor(() => {
      expect(sBtn.disabled).toBe(false);
    });
  });

  it("opens More filters popover and updates bucket, achievement, and rating filters", () => {
    const onBucketChange = vi.fn();
    const onAchievementFilterChange = vi.fn();
    const onRatingFilterChange = vi.fn();

    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
        activeBucket="all"
        onBucketChange={onBucketChange}
        activeAchievementFilter="all"
        onAchievementFilterChange={onAchievementFilterChange}
        activeRatingFilter="all"
        onRatingFilterChange={onRatingFilterChange}
      />
    );

    expect(screen.queryByTestId("insights-more-filters-popover")).toBeNull();
    fireEvent.click(screen.getByTestId("insights-more-filters-btn"));
    expect(screen.getByTestId("insights-more-filters-popover")).toBeDefined();

    fireEvent.click(screen.getByTestId("filter-bucket-obsession"));
    expect(onBucketChange).toHaveBeenCalledWith("obsession");

    fireEvent.click(screen.getByTestId("filter-achievement-perfect"));
    expect(onAchievementFilterChange).toHaveBeenCalledWith("perfect");

    fireEvent.click(screen.getByTestId("filter-rating-rated"));
    expect(onRatingFilterChange).toHaveBeenCalledWith("rated");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("insights-more-filters-popover")).toBeNull();
  });

  it("renders active filter chips, removes them individually, and clears all", () => {
    const onSearchChange = vi.fn();
    const onBucketChange = vi.fn();
    const onAchievementFilterChange = vi.fn();
    const onRatingFilterChange = vi.fn();
    const onClearGroup = vi.fn();
    const onClearFilters = vi.fn();

    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="Valve"
        hasActiveFilter={true}
        searchQuery="portal"
        onSearchChange={onSearchChange}
        onClearFilters={onClearFilters}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
        activeBucket="played"
        onBucketChange={onBucketChange}
        activeAchievementFilter="almost_there"
        onAchievementFilterChange={onAchievementFilterChange}
        activeRatingFilter="queued"
        onRatingFilterChange={onRatingFilterChange}
        selectedGroup={{ type: "developers", name: "Valve" }}
        onClearGroup={onClearGroup}
      />
    );

    const chipsBar = screen.getByTestId("insights-active-filter-chips");
    expect(chipsBar.textContent).toContain('Search: "portal"');
    expect(chipsBar.textContent).toContain("Playtime: Played (2-50h)");
    expect(chipsBar.textContent).toContain("Achievements: Almost there (75-99%)");
    expect(chipsBar.textContent).toContain("Status: Queued");
    expect(chipsBar.textContent).toContain("Developer: Valve");
    expect(screen.getByTestId("insights-more-filters-count").textContent).toBe("3");

    fireEvent.click(screen.getByTestId("filter-chip-remove-search"));
    expect(onSearchChange).toHaveBeenCalledWith("");

    fireEvent.click(screen.getByTestId("filter-chip-remove-bucket"));
    expect(onBucketChange).toHaveBeenCalledWith("all");

    fireEvent.click(screen.getByTestId("filter-chip-remove-achievement"));
    expect(onAchievementFilterChange).toHaveBeenCalledWith("all");

    fireEvent.click(screen.getByTestId("filter-chip-remove-rating"));
    expect(onRatingFilterChange).toHaveBeenCalledWith("all");

    fireEvent.click(screen.getByTestId("filter-chip-remove-group"));
    expect(onClearGroup).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("inspector-clear-filter"));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("rounds achievement badge percentages and omits duplicate 100% badge in game list rows", () => {
    const gamesWithFloats = [
      { ...sampleGames[0], appid: 1001, name: "Float Ach Game", achievementsPct: 84.6, ytVideosCount: 1 },
      { ...sampleGames[1], appid: 1002, name: "Perfect Ach Game", achievementsPct: 100, ytVideosCount: 1 },
    ];

    render(
      <SteamGameInspectorGrid
        games={gamesWithFloats}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
      />
    );

    const floatCard = screen.getByTestId("game-card-1001");
    expect(floatCard.textContent).toContain("85%");
    expect(floatCard.textContent).not.toContain("84.6%");

    const perfectCard = screen.getByTestId("game-card-1002");
    expect(perfectCard.querySelector('[data-testid="perfect-game-badge"]')).toBeNull();
    expect(perfectCard.textContent).toContain("★");
  });

  it("supports keyboard selection and falls back to title placeholder on missing or broken artwork", () => {
    const missingArtGames: SteamGameInsight[] = [
      {
        ...sampleGames[0],
        appid: 9001,
        name: "   ",
        headerUrl: "https://example.invalid/broken-header.jpg",
        posterUrl: "",
      },
      {
        ...sampleGames[1],
        appid: 9002,
        name: "Fallback Title Game",
        headerUrl: "",
        posterUrl: "",
      },
    ];

    const onSelectGame = vi.fn();
    render(
      <SteamGameInspectorGrid
        games={missingArtGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
        onSelectGame={onSelectGame}
      />,
    );

    const card1 = screen.getByTestId("game-card-9001");
    expect(card1.textContent).toContain("Untitled game");
    const headerImg = card1.querySelector("img");
    expect(headerImg).not.toBeNull();
    fireEvent.error(headerImg!);
    expect(card1.querySelector("img")).toBeNull();
    expect(card1.textContent).toContain("#1");

    const card2 = screen.getByTestId("game-card-9002");
    expect(card2).toHaveAttribute("aria-pressed", "false");
    fireEvent.keyDown(card2, { key: "Enter" });
    expect(onSelectGame).toHaveBeenCalledWith(9002);
    expect(card2).toHaveAttribute("aria-pressed", "true");
  });

  it("shows accessible tooltip label on focus for icon-only remove buttons", async () => {
    render(
      <SteamGameInspectorGrid
        games={sampleGames}
        activeFilterTitle="All games"
        hasActiveFilter={false}
        searchQuery=""
        onSearchChange={vi.fn()}
        onClearFilters={vi.fn()}
        onQuickQueue={vi.fn()}
        onQuickRate={vi.fn()}
        onRemoveBacklog={vi.fn()}
        onRemoveRating={vi.fn()}
      />,
    );

    const clearQueueBtn = screen.getByTestId("quick-queue-clear-292030");
    expect(clearQueueBtn).toHaveAttribute("aria-label", "Remove The Witcher 3: Wild Hunt from queue");
    fireEvent.focus(clearQueueBtn);
    await waitFor(() => {
      expect(screen.getByRole("tooltip")).toHaveTextContent("Remove from queue");
    });

    fireEvent.blur(clearQueueBtn);
    const clearRateBtn = screen.getByTestId("quick-rate-clear-292030");
    expect(clearRateBtn).toHaveAttribute("aria-label", "Remove rating for The Witcher 3: Wild Hunt");
    fireEvent.focus(clearRateBtn);
    await waitFor(() => {
      expect(screen.getByRole("tooltip")).toHaveTextContent("Remove rating");
    });
  });

  it("uses aligned metadata columns on wide panes and omits spotlight on ultrawide", () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        this.callback(
          [
            {
              target,
              contentRect: { width: 960 } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      render(
        <SteamGameInspectorGrid
          games={sampleGames}
          activeFilterTitle="All games"
          hasActiveFilter={false}
          searchQuery=""
          onSearchChange={vi.fn()}
          onClearFilters={vi.fn()}
          onQuickQueue={vi.fn()}
          onQuickRate={vi.fn()}
          isUltrawide={true}
        />,
      );

      expect(screen.queryByTestId("inspector-spotlight-card")).toBeNull();
      const listContainer = screen.getByTestId("inspector-game-list");
      expect(listContainer).toHaveAttribute("data-list-density", "columns");
      const firstCard = screen.getByTestId("game-card-105600");
      expect(firstCard.className).toContain("grid");
      expect(firstCard.innerHTML).toContain("max-w-[44ch]");
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });
});

