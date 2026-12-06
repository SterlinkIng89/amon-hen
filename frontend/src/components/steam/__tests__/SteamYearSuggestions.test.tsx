import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SteamYearSuggestions } from "../SteamYearSuggestions";
import type { backend } from "../../../../wailsjs/go/models";
import {
  GetSteamYearSuggestions,
  GetSteamSuggestionTags,
  GetSteamTierCatalog,
  ConfirmSteamYearSuggestion,
  DismissSteamYearSuggestion,
} from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetSteamYearSuggestions: vi.fn(),
  GetSteamSuggestionTags: vi.fn(),
  GetSteamTierCatalog: vi.fn(),
  ConfirmSteamYearSuggestion: vi.fn(),
  DismissSteamYearSuggestion: vi.fn(),
  SearchSteamGames: vi.fn(),
  AddSteamTierGame: vi.fn(),
}));

const mockGetSuggestions = vi.mocked(GetSteamYearSuggestions);
const mockGetTags = vi.mocked(GetSteamSuggestionTags);
const mockGetCatalog = vi.mocked(GetSteamTierCatalog);
const mockConfirm = vi.mocked(ConfirmSteamYearSuggestion);
const mockDismiss = vi.mocked(DismissSteamYearSuggestion);

function makeCatalogItem(appid: number, name: string): backend.SteamTierCatalogItem {
  return {
    game: {
      appid,
      name,
      headerUrl: `https://example.com/${appid}.jpg`,
      playtimeForever: 120,
      playtimeHours: 2,
      personalTier: "",
      personalScore: 0,
      personalNotes: "",
      isUtility: false,
    },
    owners: [],
    personalPlaytimeKnown: true,
    manuallyAdded: false,
    archived: false,
    ownedByMe: true,
    detectedCopyCount: 1,
    ownershipCoverage: "complete",
  } as unknown as backend.SteamTierCatalogItem;
}

function makeSuggestion(
  videoId: string,
  overrides: Partial<backend.SteamYearSuggestion> = {},
): backend.SteamYearSuggestion {
  return {
    sourceKey: `youtube:${videoId}`,
    videoId,
    tag: "Elden Ring",
    tagOrigin: "video_tag",
    appid: 1245620,
    gameName: "Elden Ring",
    title: `Elden Ring Part ${videoId}`,
    publishedAt: "2025-05-02T12:00:00Z",
    suggestedYear: 2025,
    evidenceDate: "2025-05-01",
    dateBasis: "title",
    reviewReasons: [],
    fingerprint: `fp-${videoId}`,
    ...overrides,
  } as unknown as backend.SteamYearSuggestion;
}

describe("SteamYearSuggestions", () => {
  const onChanged = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTags.mockResolvedValue(["Elden Ring", "Hades"]);
    mockGetCatalog.mockResolvedValue([
      makeCatalogItem(1245620, "Elden Ring"),
      makeCatalogItem(1145360, "Hades"),
    ]);
    mockConfirm.mockResolvedValue(undefined);
    mockDismiss.mockResolvedValue(undefined);
  });

  it("groups multiple videos for the same game/year and defaults to no preselected items", async () => {
    mockGetSuggestions.mockResolvedValue([
      makeSuggestion("v1"),
      makeSuggestion("v2"),
    ]);

    render(
      <SteamYearSuggestions
        year={2025}
        timezone="America/Mexico_City"
        onChanged={onChanged}
      />,
    );

    expect(await screen.findByText("2 videos")).toBeInTheDocument();
    const checkbox = screen.getByLabelText("Select Elden Ring") as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(screen.getByRole("button", { name: "Add selected (0)" })).toBeDisabled();
  });

  it("blocks confirmation until tag, catalog AppID, and valid year are selected", async () => {
    mockGetSuggestions.mockResolvedValue([
      makeSuggestion("v_unresolved", {
        tag: "",
        tagOrigin: "unresolved",
        appid: undefined,
        gameName: "",
        suggestedYear: undefined,
        evidenceDate: "",
        dateBasis: "unknown",
        reviewReasons: ["missing_tag", "missing_date"],
      }),
    ]);

    render(
      <SteamYearSuggestions
        year={2025}
        timezone="America/Mexico_City"
        onChanged={onChanged}
      />,
    );

    const checkbox = (await screen.findByLabelText("Select Unresolved game")) as HTMLInputElement;
    expect(checkbox).toBeDisabled();

    fireEvent.change(screen.getByDisplayValue("Select existing tag..."), {
      target: { value: "Hades" },
    });
    expect(checkbox).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Select catalog game..." }));
    const hadesMatches = await screen.findAllByText("Hades");
    const pickerHades = hadesMatches.find((el) => el.tagName !== "OPTION");
    expect(pickerHades).toBeDefined();
    fireEvent.click(pickerHades!);
    expect(checkbox).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("YYYY"), {
      target: { value: "2025" },
    });
    expect(checkbox).not.toBeDisabled();
  });

  it("supports partial batch confirmation and retrying only failed sources", async () => {
    mockGetSuggestions.mockResolvedValue([
      makeSuggestion("v1"),
      makeSuggestion("v2"),
    ]);
    mockConfirm
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Source changed; refresh suggestions"))
      .mockResolvedValueOnce(undefined);

    render(
      <SteamYearSuggestions
        year={2025}
        timezone="America/Mexico_City"
        onChanged={onChanged}
      />,
    );

    const checkbox = await screen.findByLabelText("Select Elden Ring");
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "Add selected (1)" }));

    await waitFor(() => {
      expect(screen.getByText(/Added 1 source\(s\); 1 failed/i)).toBeInTheDocument();
    });
    expect(onChanged).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry failed" }));
    await waitFor(() => {
      expect(mockConfirm).toHaveBeenCalledTimes(3);
      expect(mockConfirm).toHaveBeenLastCalledWith(
        "youtube:v2",
        "fp-v2",
        "Elden Ring",
        1245620,
        2025,
      );
    });
  });

  it("paginates groups at 50 with Load more and ignores stale year-switch responses", async () => {
    const many = Array.from({ length: 55 }, (_, i) =>
      makeSuggestion(`vid-${i}`, {
        appid: 1000 + i,
        gameName: `Game ${i}`,
      }),
    );
    mockGetCatalog.mockResolvedValue(
      Array.from({ length: 55 }, (_, i) => makeCatalogItem(1000 + i, `Game ${i}`)),
    );

    let resolve2024: (val: backend.SteamYearSuggestion[]) => void = () => {};
    mockGetSuggestions
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolve2024 = resolve;
          }),
      )
      .mockResolvedValueOnce(many);

    const { rerender } = render(
      <SteamYearSuggestions
        year={2024}
        timezone="America/Mexico_City"
        onChanged={onChanged}
      />,
    );

    rerender(
      <SteamYearSuggestions
        year={2025}
        timezone="America/Mexico_City"
        onChanged={onChanged}
      />,
    );

    expect(await screen.findByText("Load more (5 remaining)")).toBeInTheDocument();
    expect(screen.queryByText("Game 54")).not.toBeInTheDocument();

    // Resolve stale 2024 request; must not overwrite 2025 scope.
    resolve2024([makeSuggestion("stale", { gameName: "Stale Game" })]);
    await waitFor(() => {
      expect(screen.queryByText("Stale Game")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Load more (5 remaining)" }));
    expect(screen.getByText("Game 54")).toBeInTheDocument();
  });

  it("dismisses a group of suggestions for the current year", async () => {
    mockGetSuggestions
      .mockResolvedValueOnce([makeSuggestion("v1")])
      .mockResolvedValueOnce([]);

    render(
      <SteamYearSuggestions
        year={2025}
        timezone="America/Mexico_City"
        onChanged={onChanged}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(mockDismiss).toHaveBeenCalledWith("youtube:v1", 2025);
      expect(screen.getByText("No pending YouTube suggestions for 2025.")).toBeInTheDocument();
    });
  });
});
