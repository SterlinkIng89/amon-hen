import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SteamFamilyCatalog } from "../SteamFamilyCatalog";
import type { backend } from "../../../../wailsjs/go/models";

function makeItem(
  appid: number,
  name: string,
  overrides: Omit<Partial<backend.SteamTierCatalogItem>, "ownedByMe"> & {
    ownedByMe?: boolean | null;
  } = {},
): backend.SteamTierCatalogItem {
  return {
    game: {
      appid,
      name,
      playtimeHours: 0,
      playtimeForever: 0,
      playtime2weeks: 0,
      headerUrl: "",
      posterUrl: "",
      achievementsPct: 0,
      developers: "",
      publishers: "",
      genres: "",
      isUtility: false,
      ytVideosCount: 0,
      ytRecordedHours: 0,
      backlogStatus: "",
      backlogRank: 0,
      backlogNotes: "",
      personalTier: "",
      personalScore: 0,
      personalNotes: "",
    },
    owners: [],
    personalPlaytimeKnown: false,
    manuallyAdded: false,
    archived: false,
    ownedByMe: null,
    detectedCopyCount: 0,
    ownershipCoverage: "complete",
    ...overrides,
  } as backend.SteamTierCatalogItem;
}

describe("SteamFamilyCatalog", () => {
  const onAddToBacklog = vi.fn().mockResolvedValue(undefined);
  const onAddToYear = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows duplicate badges only above 1, deduplicates owners, and matches expanded owner list", () => {
    const catalog = [
      // Self + Ana + Luis (with duplicate Ana row) => ×3
      makeItem(100, "Trio Game", {
        ownedByMe: true,
        detectedCopyCount: 3,
        ownershipCoverage: "complete",
        owners: [
          { steamId: "self", alias: "Me", stale: false, isSelf: true },
          { steamId: "ana", alias: "Ana", stale: false, isSelf: false },
          { steamId: "ana", alias: "Ana", stale: false, isSelf: false },
          { steamId: "luis", alias: "Luis", stale: false, isSelf: false },
        ],
      }),
      // Ana only => no quantity badge
      makeItem(200, "Ana Only", {
        ownedByMe: false,
        detectedCopyCount: 1,
        ownershipCoverage: "complete",
        owners: [{ steamId: "ana", alias: "Ana", stale: false, isSelf: false }],
      }),
      // Ana + Luis => ×2
      makeItem(300, "Duo Game", {
        ownedByMe: false,
        detectedCopyCount: 2,
        ownershipCoverage: "complete",
        owners: [
          { steamId: "ana", alias: "Ana", stale: false, isSelf: false },
          { steamId: "luis", alias: "Luis", stale: false, isSelf: false },
        ],
      }),
      // Manual / unknown => no quantity badge
      makeItem(400, "Manual Game", {
        ownedByMe: false,
        manuallyAdded: true,
        detectedCopyCount: 0,
        ownershipCoverage: "complete",
        owners: [],
      }),
    ];

    render(
      <SteamFamilyCatalog
        catalog={catalog}
        onAddToBacklog={onAddToBacklog}
        onAddToYear={onAddToYear}
      />,
    );

    expect(screen.getByTestId("duplicate-badge-100")).toHaveTextContent("×3");
    expect(screen.queryByTestId("duplicate-badge-200")).not.toBeInTheDocument();
    expect(screen.getByTestId("duplicate-badge-300")).toHaveTextContent("×2");
    expect(screen.queryByTestId("duplicate-badge-400")).not.toBeInTheDocument();

    // Expanded owner list agrees with deduplicated count (3 owners, not 4)
    fireEvent.click(screen.getByTestId("toggle-owners-100"));
    const ownerList = screen.getByTestId("owners-list-100");
    expect(ownerList.querySelectorAll("li")).toHaveLength(3);
    expect(ownerList).toHaveTextContent("Me (You)");
    expect(ownerList).toHaveTextContent("Ana");
    expect(ownerList).toHaveTextContent("Luis");
  });

  it("excludes ownedByMe=null from Family additions and differentiates by-member vs unique", () => {
    const catalog = [
      makeItem(100, "Unknown Self Family Game", {
        ownedByMe: null,
        detectedCopyCount: 1,
        ownershipCoverage: "partial",
        owners: [{ steamId: "ana", alias: "Ana", stale: false, isSelf: false }],
      }),
      makeItem(200, "Confirmed Family Addition", {
        ownedByMe: false,
        detectedCopyCount: 2,
        ownershipCoverage: "partial",
        owners: [
          { steamId: "ana", alias: "Ana", stale: false, isSelf: false },
          { steamId: "luis", alias: "Luis", stale: false, isSelf: false },
        ],
      }),
      makeItem(300, "My Game", {
        ownedByMe: true,
        detectedCopyCount: 1,
        ownershipCoverage: "partial",
        owners: [{ steamId: "self", alias: "Me", stale: false, isSelf: true }],
      }),
    ];

    render(
      <SteamFamilyCatalog
        catalog={catalog}
        onAddToBacklog={onAddToBacklog}
        onAddToYear={onAddToYear}
      />,
    );

    expect(screen.getByTestId("family-coverage-banner")).toHaveTextContent(
      "Partial ownership coverage",
    );

    // Family additions excludes ownedByMe === null
    fireEvent.click(screen.getByTestId("family-filter-family_additions"));
    expect(screen.queryByTestId("family-catalog-item-100")).not.toBeInTheDocument();
    expect(screen.getByTestId("family-catalog-item-200")).toBeInTheDocument();
    expect(screen.getByTestId("family-additions-unknown-self-note")).toBeInTheDocument();

    // Unique contributions shows only copyCount === 1 (100 and 300)
    fireEvent.click(screen.getByTestId("family-filter-unique"));
    expect(screen.getByTestId("family-catalog-item-100")).toBeInTheDocument();
    expect(screen.queryByTestId("family-catalog-item-200")).not.toBeInTheDocument();
    expect(screen.getByTestId("family-catalog-item-300")).toBeInTheDocument();

    // Multiple copies shows only copyCount > 1 (200)
    fireEvent.click(screen.getByTestId("family-filter-duplicates"));
    expect(screen.getByTestId("family-catalog-item-200")).toBeInTheDocument();
    expect(screen.queryByTestId("family-catalog-item-100")).not.toBeInTheDocument();

    // By member filter (Ana) + All tab shows 100 and 200
    fireEvent.click(screen.getByTestId("family-filter-all"));
    fireEvent.change(screen.getByTestId("family-catalog-member-filter"), {
      target: { value: "ana" },
    });
    expect(screen.getByTestId("family-catalog-item-100")).toBeInTheDocument();
    expect(screen.getByTestId("family-catalog-item-200")).toBeInTheDocument();
    expect(screen.queryByTestId("family-catalog-item-300")).not.toBeInTheDocument();
  });

  it("labels stale counts as recorded/outdated and invokes backlog/year callbacks", async () => {
    const catalog = [
      makeItem(500, "Stale Shared Game", {
        ownedByMe: null,
        detectedCopyCount: 2,
        ownershipCoverage: "stale",
        owners: [
          { steamId: "ana", alias: "Ana", stale: true, isSelf: false },
          { steamId: "luis", alias: "Luis", stale: false, isSelf: false },
        ],
      }),
    ];

    render(
      <SteamFamilyCatalog
        catalog={catalog}
        onAddToBacklog={onAddToBacklog}
        onAddToYear={onAddToYear}
      />,
    );

    expect(screen.getByTestId("family-coverage-banner")).toHaveTextContent(
      "Recorded / outdated ownership data",
    );
    expect(screen.getByTestId("duplicate-badge-500")).toHaveTextContent("×2 (Recorded)");

    fireEvent.click(screen.getByTestId("add-backlog-500"));
    await waitFor(() => {
      expect(onAddToBacklog).toHaveBeenCalledWith(500);
    });

    fireEvent.click(screen.getByTestId("add-year-500"));
    await waitFor(() => {
      expect(onAddToYear).toHaveBeenCalledWith(500);
    });
  });

  it("renders artwork fallback, handles missing owner aliases, and resets empty filtered results", () => {
    const longGameName = "ExtremelyLongGameTitleWithoutSpacesToVerifyNoActionOverlap1234567890";
    const catalog = [
      makeItem(600, longGameName, {
        ownedByMe: false,
        ownershipCoverage: "unknown",
        owners: [{ steamId: "76561198000000123", alias: "", stale: false, isSelf: false }],
      }),
    ];

    render(
      <SteamFamilyCatalog
        catalog={catalog}
        onAddToBacklog={onAddToBacklog}
        onAddToYear={onAddToYear}
      />,
    );

    expect(screen.getByTestId("artwork-fallback-600")).toBeInTheDocument();
    expect(screen.getByText(longGameName)).toBeInTheDocument();
    expect(screen.getByTestId("add-backlog-600")).toBeEnabled();
    expect(screen.getByTestId("add-year-600")).toBeEnabled();

    fireEvent.click(screen.getByTestId("toggle-owners-600"));
    expect(screen.getByTestId("owners-list-600")).toHaveTextContent("76561198000000123");
    expect(screen.getByTestId("owners-list-600")).toHaveTextContent("Fresh");

    // Non-matching search shows empty state with Reset filters
    fireEvent.change(screen.getByTestId("family-catalog-search"), {
      target: { value: "does-not-exist" },
    });
    expect(screen.getByTestId("family-catalog-empty")).toBeInTheDocument();
    expect(screen.getByTestId("family-catalog-count")).toHaveTextContent("0 games");

    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(screen.getByTestId("family-catalog-item-600")).toBeInTheDocument();
    expect(screen.getByTestId("family-catalog-count")).toHaveTextContent("1 game");
  });
});
