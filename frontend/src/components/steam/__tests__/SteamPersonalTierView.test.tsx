import React from "react";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { SteamPersonalTierView } from "../SteamPersonalTierView";
import { SteamGameInsight } from "../../../utils/steamInsightsUtils";

describe("SteamPersonalTierView", () => {
  const sampleGames: readonly SteamGameInsight[] = [
    {
      appid: 105600,
      name: "Terraria",
      playtimeHours: 250.0,
      playtimeForever: 15000,
      playtime2Weeks: 120,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/105600/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/105600/library_600x900_2x.jpg",
      achievementsPct: 85,
      developers: "Re-Logic",
      publishers: "Re-Logic",
      genres: "Action, Adventure, Sandbox",
      ytVideosCount: 5,
      ytRecordedHours: 12.5,
      personalTier: "S",
      personalScore: 10,
      personalNotes: "Absolute masterpiece sandbox",
    },
    {
      appid: 292030,
      name: "The Witcher 3: Wild Hunt",
      playtimeHours: 120.0,
      playtimeForever: 7200,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/292030/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/292030/library_600x900_2x.jpg",
      achievementsPct: 70,
      developers: "CD PROJEKT RED",
      publishers: "CD PROJEKT RED",
      genres: "RPG, Open World",
      ytVideosCount: 2,
      ytRecordedHours: 4.0,
      personalTier: "S",
      personalScore: 9,
      personalNotes: "Incredible storytelling and DLCs",
    },
    {
      appid: 550,
      name: "Left 4 Dead 2",
      playtimeHours: 60.0,
      playtimeForever: 3600,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/550/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/550/library_600x900_2x.jpg",
      achievementsPct: 45,
      developers: "Valve",
      publishers: "Valve",
      genres: "Action, Co-op",
      ytVideosCount: 0,
      ytRecordedHours: 0,
      personalTier: "A",
      personalScore: 8,
      personalNotes: "Great co-op fun with friends",
    },
    {
      appid: 620,
      name: "Portal 2",
      playtimeHours: 30.0,
      playtimeForever: 1800,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/620/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/620/library_600x900_2x.jpg",
      achievementsPct: 90,
      developers: "Valve",
      publishers: "Valve",
      genres: "Puzzle, Sci-Fi",
      ytVideosCount: 1,
      ytRecordedHours: 1.5,
      personalTier: "B",
      personalScore: 7,
      personalNotes: "Clever puzzles and writing",
    },
    {
      appid: 730,
      name: "Counter-Strike 2",
      playtimeHours: 200.0,
      playtimeForever: 12000,
      playtime2Weeks: 10,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/730/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/730/library_600x900_2x.jpg",
      achievementsPct: 5,
      developers: "Valve",
      publishers: "Valve",
      genres: "Action, FPS",
      ytVideosCount: 0,
      ytRecordedHours: 0,
      personalTier: "C",
      personalScore: 5,
    },
    {
      appid: 400,
      name: "Portal",
      playtimeHours: 15.0,
      playtimeForever: 900,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/400/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/400/library_600x900_2x.jpg",
      achievementsPct: 100,
      developers: "Valve",
      publishers: "Valve",
      genres: "Puzzle",
      ytVideosCount: 0,
      ytRecordedHours: 0,
      // Unrated played game
    },
    {
      appid: 1145360,
      name: "Hades",
      playtimeHours: 80.0,
      playtimeForever: 4800,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/1145360/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/1145360/library_600x900_2x.jpg",
      achievementsPct: 60,
      developers: "Supergiant Games",
      publishers: "Supergiant Games",
      genres: "Action, Roguelike",
      ytVideosCount: 0,
      ytRecordedHours: 0,
      // Unrated played game with high playtime
    },
    {
      appid: 367520,
      name: "Hollow Knight",
      playtimeHours: 50.0,
      playtimeForever: 3000,
      playtime2Weeks: 0,
      headerUrl: "https://cdn.akamai.steamstatic.com/steam/apps/367520/header.jpg",
      posterUrl: "https://cdn.akamai.steamstatic.com/steam/apps/367520/library_600x900_2x.jpg",
      achievementsPct: 55,
      developers: "Team Cherry",
      publishers: "Team Cherry",
      genres: "Metroidvania, Difficult",
      ytVideosCount: 0,
      ytRecordedHours: 0,
      // Unrated played game
    },
  ];

  it("renders 5 tier rows with accurate counts and sorted rated games", () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Verify all 5 tier rows exist
    expect(screen.getByTestId("tier-row-S")).toBeInTheDocument();
    expect(screen.getByTestId("tier-row-A")).toBeInTheDocument();
    expect(screen.getByTestId("tier-row-B")).toBeInTheDocument();
    expect(screen.getByTestId("tier-row-C")).toBeInTheDocument();
    expect(screen.getByTestId("tier-row-D")).toBeInTheDocument();

    // S row has Terraria (10/10) and Witcher 3 (9/10)
    const sRow = screen.getByTestId("tier-row-S");
    expect(sRow).toHaveTextContent("Terraria");
    expect(sRow).toHaveTextContent("The Witcher 3: Wild Hunt");
    expect(sRow).toHaveTextContent("10/10");
    expect(sRow).toHaveTextContent("9/10");

    // Tier D is empty
    const dRow = screen.getByTestId("tier-row-D");
    expect(dRow).toHaveTextContent("No games rated in Tier D yet");
  });

  it("opens inline editor when clicking a rated game card and allows saving updates", async () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Click Terraria's card to open editor
    const terrariaCard = screen.getByTestId("tier-card-105600");
    fireEvent.click(terrariaCard);

    // Editor panel is visible
    expect(screen.getByTestId("tier-editor-panel")).toBeInTheDocument();
    const notesInput = screen.getByTestId("tier-editor-notes") as HTMLTextAreaElement;
    expect(notesInput.value).toBe("Absolute masterpiece sandbox");

    // Change note and score
    fireEvent.change(notesInput, {
      target: { value: "Updated: Best sandbox ever" },
    });
    const scoreSelect = screen.getByTestId("tier-editor-score") as HTMLSelectElement;
    fireEvent.change(scoreSelect, { target: { value: "10" } });

    // Save changes
    const saveBtn = screen.getByTestId("tier-editor-save");
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(handleSave).toHaveBeenCalledWith(
      105600,
      "S",
      10,
      "Updated: Best sandbox ever"
    );
  });

  it("removes a rating from the inline editor", async () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Select Portal 2 in Tier B
    const portal2Card = screen.getByTestId("tier-card-620");
    fireEvent.click(portal2Card);

    // Click remove button
    const removeBtn = screen.getByTestId("tier-remove-620");
    await act(async () => {
      fireEvent.click(removeBtn);
    });

    expect(handleRemove).toHaveBeenCalledWith(620);
  });

  it("allows switching tier inside the editor panel", async () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Select Left 4 Dead 2 in Tier A
    fireEvent.click(screen.getByTestId("tier-card-550"));

    // Switch tier to S
    const tierSBtn = screen.getByTestId("tier-select-btn-S");
    fireEvent.click(tierSBtn);

    // Save
    await act(async () => {
      fireEvent.click(screen.getByTestId("tier-editor-save"));
    });

    expect(handleSave).toHaveBeenCalledWith(
      550,
      "S",
      8,
      "Great co-op fun with friends"
    );
  });

  it("renders unrated played games and allows quick rating", async () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Hades is the highest played unrated game (4800 min), followed by Hollow Knight (3000 min)
    expect(screen.getByTestId("unrated-row-1145360")).toBeInTheDocument();
    expect(screen.getByTestId("unrated-row-367520")).toBeInTheDocument();

    // Select score 9 for Hades and click Tier S
    const scoreSelect = screen.getByTestId("unrated-score-1145360");
    fireEvent.change(scoreSelect, { target: { value: "9" } });

    const rateSBtn = screen.getByTestId("rate-btn-1145360-S");
    await act(async () => {
      fireEvent.click(rateSBtn);
    });

    expect(handleSave).toHaveBeenCalledWith(1145360, "S", 9, "");
  });

  it("filters unrated games when typing in the search input", () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    const searchInput = screen.getByTestId("tier-rate-search");
    fireEvent.change(searchInput, { target: { value: "Hollow" } });

    // Hollow Knight is visible, Hades is filtered out
    expect(screen.getByTestId("unrated-row-367520")).toBeInTheDocument();
    expect(screen.queryByTestId("unrated-row-1145360")).not.toBeInTheDocument();
  });

  it("closes the editor panel when clicking cancel", () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Open editor for Terraria
    fireEvent.click(screen.getByTestId("tier-card-105600"));
    expect(screen.getByTestId("tier-editor-panel")).toBeInTheDocument();

    // Click Cancel
    fireEvent.click(screen.getByTestId("tier-editor-cancel"));
    expect(screen.queryByTestId("tier-editor-panel")).not.toBeInTheDocument();
  });

  it("renders personal ranking KPI strip with accurate metrics", () => {
    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
      />
    );

    expect(screen.getByTestId("ranking-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("kpi-rated-count")).toHaveTextContent("5");
    expect(screen.getByTestId("kpi-avg-score")).toHaveTextContent("7.8/10");
    expect(screen.getByTestId("kpi-top-studio")).toHaveTextContent("Re-Logic (10.0/10)");
    expect(screen.getByTestId("kpi-top-masterpiece")).toHaveTextContent("Terraria (250h)");
  });

  it("immediately removes rating when clicking quick remove on poster card without opening inline editor", async () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    const removeBtn = screen.getByTestId("tier-card-remove-105600");
    await act(async () => {
      fireEvent.click(removeBtn);
    });

    expect(handleRemove).toHaveBeenCalledWith(105600);
    expect(screen.queryByTestId("tier-editor-panel")).not.toBeInTheDocument();
  });

  it("immediately updates score when changing score select on poster card", async () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    const scoreSelect = screen.getByTestId("tier-card-score-292030");
    await act(async () => {
      fireEvent.change(scoreSelect, { target: { value: "10" } });
    });

    expect(handleSave).toHaveBeenCalledWith(
      292030,
      "S",
      10,
      "Incredible storytelling and DLCs"
    );
    expect(screen.queryByTestId("tier-editor-panel")).not.toBeInTheDocument();
  });

  it("filters unrated games by category tab and supports 1-click auto-tier rating", async () => {
    const handleSave = vi.fn();
    const handleRemove = vi.fn();

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Default tab is "top_played": shows Hades (4800m), Hollow Knight (3000m), Portal (900m)
    expect(screen.getByTestId("unrated-row-1145360")).toBeInTheDocument();
    expect(screen.getByTestId("unrated-row-367520")).toBeInTheDocument();
    expect(screen.getByTestId("unrated-row-400")).toBeInTheDocument();

    // Switch to "unrated_20h": playtimeForever >= 1200 (Hades: 4800m = 80h, Hollow Knight: 3000m = 50h, Portal: 900m = 15h is excluded)
    const tab20h = screen.getByTestId("unrated-filter-unrated_20h");
    fireEvent.click(tab20h);

    expect(screen.getByTestId("unrated-row-1145360")).toBeInTheDocument();
    expect(screen.getByTestId("unrated-row-367520")).toBeInTheDocument();
    expect(screen.queryByTestId("unrated-row-400")).not.toBeInTheDocument();

    // Switch to "perfect": achievementsPct >= 100 (Portal: 100%, Hades: 60%, Hollow Knight: 55%)
    const tabPerfect = screen.getByTestId("unrated-filter-perfect");
    fireEvent.click(tabPerfect);

    expect(screen.getByTestId("unrated-row-400")).toBeInTheDocument();
    expect(screen.queryByTestId("unrated-row-1145360")).not.toBeInTheDocument();
    expect(screen.queryByTestId("unrated-row-367520")).not.toBeInTheDocument();

    // Switch back to "top_played"
    fireEvent.click(screen.getByTestId("unrated-filter-top_played"));

    // Change score for Hades to 7 and use 1-click auto-tier button
    const scoreSelect = screen.getByTestId("unrated-score-1145360");
    fireEvent.change(scoreSelect, { target: { value: "7" } });

    // scoreToDefaultTier(7) is "B"
    const autoRateBtn = screen.getByTestId("rate-auto-btn-1145360");
    expect(autoRateBtn).toHaveTextContent("Auto B (7/10)");

    await act(async () => {
      fireEvent.click(autoRateBtn);
    });

    expect(handleSave).toHaveBeenCalledWith(1145360, "B", 7, "");
  });

  it("supports pagination on the all tab when unrated games exceed page size", () => {
    // Create a list with 21 unrated games (3 from sampleGames + 18 generated)
    const manyUnratedGames: SteamGameInsight[] = [
      ...sampleGames,
      ...Array.from({ length: 18 }, (_, i) => ({
        appid: 200000 + i,
        name: `Unrated Game ${i + 1}`,
        playtimeHours: 2.0,
        playtimeForever: 120,
        playtime2Weeks: 0,
        headerUrl: "",
        posterUrl: "",
        achievementsPct: 10,
        developers: "Indie Dev",
        publishers: "Indie Pub",
        genres: "Action",
        ytVideosCount: 0,
        ytRecordedHours: 0,
      })),
    ];

    render(
      <SteamPersonalTierView
        allGames={manyUnratedGames}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
      />
    );

    // Switch to "all" tab
    fireEvent.click(screen.getByTestId("unrated-filter-all"));

    // Load more button should be present since total unrated = 3 + 18 = 21 > 15
    const loadMoreBtn = screen.getByTestId("unrated-load-more");
    expect(loadMoreBtn).toBeInTheDocument();

    fireEvent.click(loadMoreBtn);
    // Now all 21 are rendered and load more button disappears
    expect(screen.queryByTestId("unrated-load-more")).not.toBeInTheDocument();
  });

  it("keeps editor open and preserves draft with error when save or remove rejects", async () => {
    const handleSave = vi.fn().mockRejectedValue(new Error("Save failed"));
    const handleRemove = vi.fn().mockRejectedValue(new Error("Remove failed"));

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Open editor for Terraria (105600)
    fireEvent.click(screen.getByTestId("tier-card-105600"));
    const notesInput = screen.getByTestId("tier-editor-notes") as HTMLTextAreaElement;
    fireEvent.change(notesInput, { target: { value: "Draft note preserved" } });

    fireEvent.click(screen.getByTestId("tier-editor-save"));

    await waitFor(() => {
      expect(screen.getByTestId("tier-mutation-error")).toHaveTextContent(/Save failed/i);
    });
    expect(screen.getByTestId("tier-editor-panel")).toBeInTheDocument();
    expect((screen.getByTestId("tier-editor-notes") as HTMLTextAreaElement).value).toBe("Draft note preserved");

    // Try remove and verify rejection keeps editor open and shows error
    fireEvent.click(screen.getByTestId("tier-remove-105600"));
    await waitFor(() => {
      expect(screen.getByTestId("tier-mutation-error")).toHaveTextContent(/Remove failed/i);
    });
    expect(screen.getByTestId("tier-editor-panel")).toBeInTheDocument();
  });

  it("catches quick remove and unrated save rejections without closing editor or crashing", async () => {
    const handleSave = vi.fn().mockRejectedValue(new Error("Unrated save failed"));
    const handleRemove = vi.fn().mockRejectedValue(new Error("Quick remove failed"));

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={handleRemove}
      />
    );

    // Open editor for Terraria (105600)
    fireEvent.click(screen.getByTestId("tier-card-105600"));
    expect(screen.getByTestId("tier-editor-panel")).toBeInTheDocument();

    // Trigger quick remove on Terraria (105600)
    fireEvent.click(screen.getByTestId("tier-card-remove-105600"));
    await waitFor(() => {
      expect(screen.getByTestId("tier-mutation-error")).toHaveTextContent(/Quick remove failed/i);
    });
    // Editor must NOT have been closed prematurely
    expect(screen.getByTestId("tier-editor-panel")).toBeInTheDocument();

    // Trigger unrated save on Hades (1145360)
    fireEvent.click(screen.getByTestId("rate-btn-1145360-S"));
    await waitFor(() => {
      expect(screen.getByTestId("tier-mutation-error")).toHaveTextContent(/Unrated save failed/i);
    });
  });

  it("prevents duplicate clicks and conflicting quick edits while pending, and only closes matching editor", async () => {
    let resolveSave!: () => void;
    const handleSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        onSaveRating={handleSave}
        onRemoveRating={vi.fn()}
      />
    );

    // Open editor for Terraria (105600) and click Save twice
    fireEvent.click(screen.getByTestId("tier-card-105600"));
    fireEvent.click(screen.getByTestId("tier-editor-save"));
    fireEvent.click(screen.getByTestId("tier-editor-save"));

    // Conflicting quick score edit on same game while pending is ignored
    const scoreSelect = screen.getByTestId("tier-card-score-105600");
    fireEvent.change(scoreSelect, { target: { value: "5" } });

    expect(handleSave).toHaveBeenCalledTimes(1);

    // Switch selection to Left 4 Dead 2 (550) while Terraria save is still pending
    fireEvent.click(screen.getByTestId("tier-card-550"));
    expect(screen.getByTestId("tier-editor-panel")).toHaveTextContent("Left 4 Dead 2");

    // Resolve Terraria's save -> must NOT close Left 4 Dead 2's editor!
    await act(async () => {
      resolveSave();
    });

    expect(screen.getByTestId("tier-editor-panel")).toHaveTextContent("Left 4 Dead 2");
  });

  it("orders rated cards by persisted positions over score and preserves order on score edits", () => {
    // Witcher 3 (292030, score 9) has position 0; Terraria (105600, score 10) has position 1
    const { rerender } = render(
      <SteamPersonalTierView
        allGames={sampleGames}
        positions={{ 292030: 0, 105600: 1 }}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const sRow = screen.getByTestId("tier-row-S");
    const cardsBefore = Array.from(
      sRow.querySelectorAll('[data-testid^="tier-card-105600"], [data-testid^="tier-card-292030"]')
    )
      .filter((el) => el.getAttribute("data-testid") === "tier-card-105600" || el.getAttribute("data-testid") === "tier-card-292030")
      .map((el) => el.getAttribute("data-testid"));
    expect(cardsBefore).toEqual(["tier-card-292030", "tier-card-105600"]);

    // Updating Witcher 3's score to 7 while keeping its persisted position does not resort S tier
    const updatedGames = sampleGames.map((g) =>
      g.appid === 292030 ? { ...g, personalScore: 7 } : g
    );
    rerender(
      <SteamPersonalTierView
        allGames={updatedGames}
        positions={{ 292030: 0, 105600: 1 }}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const cardsAfter = Array.from(
      screen.getByTestId("tier-row-S").querySelectorAll('[data-testid="tier-card-105600"], [data-testid="tier-card-292030"]')
    ).map((el) => el.getAttribute("data-testid"));
    expect(cardsAfter).toEqual(["tier-card-292030", "tier-card-105600"]);
  });

  it("supports same-tier before-card drop, empty-tier drop, and ignores invalid payloads", async () => {
    const onMoveGame = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        positions={{ 105600: 0, 292030: 1 }}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={onMoveGame}
      />
    );

    // Same-tier drop: drag Witcher 3 (292030) onto Terraria (105600)
    await act(async () => {
      fireEvent.drop(screen.getByTestId("tier-card-105600"), {
        dataTransfer: { getData: () => "292030" },
      });
    });
    expect(onMoveGame).toHaveBeenCalledWith(292030, "S", 105600);

    // Empty-tier drop: drag Portal 2 (620) onto empty Tier D row
    await act(async () => {
      fireEvent.drop(screen.getByTestId("tier-row-D"), {
        dataTransfer: { getData: () => "620" },
      });
    });
    expect(onMoveGame).toHaveBeenCalledWith(620, "D", 0);

    // Invalid payload (not on rated board) is ignored
    onMoveGame.mockClear();
    await act(async () => {
      fireEvent.drop(screen.getByTestId("tier-row-D"), {
        dataTransfer: { getData: () => "9999999" },
      });
    });
    expect(onMoveGame).not.toHaveBeenCalled();
  });

  it("filters rated cards without losing full-board anchors for keyboard moves", async () => {
    const onMoveGame = vi.fn().mockResolvedValue(undefined);

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        positions={{ 105600: 0, 292030: 1 }}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={onMoveGame}
      />
    );

    // Search for Witcher 3 -> hides Terraria (105600) in S tier
    fireEvent.change(screen.getByTestId("tier-board-search"), {
      target: { value: "Witcher" },
    });
    expect(screen.queryByTestId("tier-card-105600")).not.toBeInTheDocument();
    expect(screen.getByTestId("tier-card-292030")).toBeInTheDocument();

    // Moving Witcher 3 left still targets hidden Terraria (105600) from full board
    await act(async () => {
      fireEvent.click(screen.getByTestId("tier-card-move-left-292030"));
    });
    expect(onMoveGame).toHaveBeenCalledWith(292030, "S", 105600);
  });

  it("restores authoritative order on move failure and supports retry", async () => {
    const onMoveGame = vi
      .fn()
      .mockRejectedValueOnce(new Error("Move failed on server"))
      .mockResolvedValueOnce(undefined);

    render(
      <SteamPersonalTierView
        allGames={sampleGames}
        positions={{ 105600: 0, 292030: 1 }}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
        onMoveGame={onMoveGame}
      />
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("tier-card-move-left-292030"));
    });

    // Authoritative order preserved (Terraria still before Witcher 3)
    const cardsAfterFail = Array.from(
      screen.getByTestId("tier-row-S").querySelectorAll('[data-testid="tier-card-105600"], [data-testid="tier-card-292030"]')
    ).map((el) => el.getAttribute("data-testid"));
    expect(cardsAfterFail).toEqual(["tier-card-105600", "tier-card-292030"]);

    expect(screen.getByTestId("tier-mutation-error")).toHaveTextContent(
      "Move failed on server"
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("tier-move-retry"));
    });
    expect(onMoveGame).toHaveBeenCalledTimes(2);
    expect(onMoveGame).toHaveBeenLastCalledWith(292030, "S", 105600);
  });

  it("includes zero-hour eligible games and shows unknown hours when personalPlaytimeKnown is false", () => {
    const zeroHourFamilyGame: SteamGameInsight = {
      appid: 888001,
      name: "Family Zero Hour Game",
      playtimeHours: 0,
      playtimeForever: 0,
      playtime2Weeks: 0,
      headerUrl: "",
      posterUrl: "",
      achievementsPct: 0,
      developers: "Indie",
      publishers: "Indie",
      genres: "RPG",
      ytVideosCount: 0,
      ytRecordedHours: 0,
    };

    render(
      <SteamPersonalTierView
        allGames={[...sampleGames, zeroHourFamilyGame]}
        eligibleAppIds={new Set([888001, 105600])}
        personalPlaytimeKnown={{ 888001: false, 105600: true }}
        onSaveRating={vi.fn()}
        onRemoveRating={vi.fn()}
      />
    );

    // Zero-hour eligible game appears in unrated shelf with "Unknown hours"
    const row = screen.getByTestId("unrated-row-888001");
    expect(row).toHaveTextContent("Family Zero Hour Game");
    expect(row).toHaveTextContent("Unknown hours");

    // Legacy caller without onMoveGame disables drag/move controls on rated cards
    expect(screen.getByTestId("tier-card-105600")).toHaveAttribute(
      "draggable",
      "false"
    );
    expect(screen.getByTestId("tier-card-move-105600")).toBeDisabled();
  });
});
