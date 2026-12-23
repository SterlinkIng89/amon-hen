import { describe, it, expect } from "vitest";
import {
  filterLibraryVideos,
  type LibraryFilterCriteria,
} from "../filterLibraryVideos";
import type { VideoFile } from "../../types";

function makeVideo(
  name: string,
  overrides: Partial<VideoFile> = {},
): VideoFile {
  return {
    name,
    path: `C:\\Videos\\${name}`,
    folder: "C:\\Videos",
    size: 1000,
    modTime: 1700000000,
    durationSecs: 60,
    game: "Elden Ring",
    event: "",
    gameMode: "",
    customVars: {},
    youtubeId: "",
    youtubeTitle: "",
    remoteYouTubeTitle: "",
    contentType: "recording",
    ...overrides,
  };
}

function baseCriteria(
  overrides: Partial<LibraryFilterCriteria> = {},
): LibraryFilterCriteria {
  return {
    activeFolders: [],
    tagFilter: "",
    gameProfiles: {},
    filterUploaded: false,
    favoritesOnly: false,
    favorites: new Set<string>(),
    searchQuery: "",
    dateFrom: "",
    dateTo: "",
    excludeWords: [],
    ...overrides,
  };
}

describe("filterLibraryVideos suggestionsOnly", () => {
  it("keeps all videos in original order when suggestionsOnly is disabled or omitted", () => {
    const videos = [makeVideo("b.mp4"), makeVideo("a.mp4"), makeVideo("c.mp4")];
    const result = filterLibraryVideos(videos, baseCriteria());
    expect(result.map((v) => v.name)).toEqual(["b.mp4", "a.mp4", "c.mp4"]);

    const resultExplicit = filterLibraryVideos(
      videos,
      baseCriteria({
        suggestionsOnly: false,
        suggestionPaths: new Set([videos[1].path]),
      }),
    );
    expect(resultExplicit.map((v) => v.name)).toEqual([
      "b.mp4",
      "a.mp4",
      "c.mp4",
    ]);
  });

  it("filters to only paths present in suggestionPaths while preserving order", () => {
    const videos = [makeVideo("first.mp4"), makeVideo("second.mp4"), makeVideo("third.mp4")];
    const result = filterLibraryVideos(
      videos,
      baseCriteria({
        suggestionsOnly: true,
        suggestionPaths: new Set([videos[2].path, videos[0].path]),
      }),
    );
    expect(result.map((v) => v.name)).toEqual(["first.mp4", "third.mp4"]);
  });

  it("returns empty when suggestionsOnly is true and suggestionPaths is missing or empty", () => {
    const videos = [makeVideo("a.mp4"), makeVideo("b.mp4")];
    expect(
      filterLibraryVideos(videos, baseCriteria({ suggestionsOnly: true })),
    ).toEqual([]);
    expect(
      filterLibraryVideos(
        videos,
        baseCriteria({ suggestionsOnly: true, suggestionPaths: new Set() }),
      ),
    ).toEqual([]);
  });

  it("conjoins suggestionsOnly with favorites, search, tag, folder, and date filters", () => {
    const v1 = makeVideo("boss-fight.mp4", {
      game: "Elden Ring",
      folder: "C:\\A",
      modTime: Date.parse("2026-01-10T12:00:00Z") / 1000,
    });
    const v2 = makeVideo("boss-intro.mp4", {
      game: "Elden Ring",
      folder: "C:\\A",
      modTime: Date.parse("2026-01-10T12:00:00Z") / 1000,
    });
    const v3 = makeVideo("boss-other.mp4", {
      game: "Hades",
      folder: "C:\\B",
      modTime: Date.parse("2026-01-05T12:00:00Z") / 1000,
    });

    const result = filterLibraryVideos(
      [v1, v2, v3],
      baseCriteria({
        suggestionsOnly: true,
        suggestionPaths: new Set([v1.path, v3.path]),
        favoritesOnly: true,
        favorites: new Set([v1.path, v2.path]),
        searchQuery: "boss",
        tagFilter: "Elden Ring",
        activeFolders: ["C:\\A"],
        dateFrom: "2026-01-09",
        dateTo: "2026-01-11",
      }),
    );

    expect(result.map((v) => v.name)).toEqual(["boss-fight.mp4"]);
  });

  it("handles empty video arrays safely", () => {
    expect(
      filterLibraryVideos(
        [],
        baseCriteria({
          suggestionsOnly: true,
          suggestionPaths: new Set(["C:\\Videos\\a.mp4"]),
        }),
      ),
    ).toEqual([]);
  });
});
