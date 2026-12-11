import { describe, it, expect } from "vitest";
import type { SteamGameInsight } from "../../../utils/steamInsightsUtils";
import { sortUnrankedGames } from "../steamTierBoardUtils";

function makeGame(
  overrides: Partial<SteamGameInsight> & { appid: number; name: string }
): SteamGameInsight {
  return {
    playtimeHours: 0,
    playtimeForever: 0,
    playtime2Weeks: 0,
    headerUrl: "",
    posterUrl: "",
    achievementsPct: 0,
    developers: "",
    publishers: "",
    genres: "",
    ytVideosCount: 0,
    ytRecordedHours: 0,
    ...overrides,
  };
}

describe("sortUnrankedGames", () => {
  it("sorts global games by playtimeForever descending when mode is most_played", () => {
    const games = [
      makeGame({ appid: 1, name: "Low", playtimeForever: 60, rtime_last_played: 3000 }),
      makeGame({ appid: 2, name: "High", playtimeForever: 6000, rtime_last_played: 1000 }),
      makeGame({ appid: 3, name: "Mid", playtimeForever: 600, rtime_last_played: 2000 }),
    ];

    const sorted = sortUnrankedGames(games, "most_played", false);
    expect(sorted.map((g) => g.appid)).toEqual([2, 3, 1]);
  });

  it("sorts global games by rtime_last_played descending when mode is recently_played", () => {
    const games = [
      makeGame({ appid: 1, name: "Recent", playtimeForever: 60, rtime_last_played: 3000 }),
      makeGame({ appid: 2, name: "Oldest", playtimeForever: 6000, rtime_last_played: 1000 }),
      makeGame({ appid: 3, name: "Mid", playtimeForever: 600, rtime_last_played: 2000 }),
      makeGame({ appid: 4, name: "Never", playtimeForever: 120 }),
    ];

    const sorted = sortUnrankedGames(games, "recently_played", false);
    expect(sorted.map((g) => g.appid)).toEqual([1, 3, 2, 4]);
  });

  it("sorts annual games by playedSeconds descending when mode is most_played", () => {
    const games = [
      makeGame({
        appid: 10,
        name: "Short Recent",
        playtimeForever: 99999,
        playedSeconds: 1800,
        lastPlayedAt: "2026-11-01T10:00:00Z",
      }),
      makeGame({
        appid: 20,
        name: "Long Older",
        playtimeForever: 100,
        playedSeconds: 36000,
        lastPlayedAt: "2026-02-01T10:00:00Z",
      }),
      makeGame({
        appid: 30,
        name: "Zero Seconds",
        playedSeconds: 0,
        lastPlayedAt: "2026-06-01T10:00:00Z",
      }),
    ];

    const sorted = sortUnrankedGames(games, "most_played", true);
    expect(sorted.map((g) => g.appid)).toEqual([20, 10, 30]);
  });

  it("sorts annual games by lastPlayedAt descending when mode is recently_played", () => {
    const games = [
      makeGame({
        appid: 10,
        name: "November",
        playedSeconds: 1800,
        lastPlayedAt: "2026-11-01T10:00:00Z",
      }),
      makeGame({
        appid: 20,
        name: "February",
        playedSeconds: 36000,
        lastPlayedAt: "2026-02-01T10:00:00Z",
      }),
      makeGame({
        appid: 30,
        name: "No Date",
        playedSeconds: 7200,
      }),
    ];

    const sorted = sortUnrankedGames(games, "recently_played", true);
    expect(sorted.map((g) => g.appid)).toEqual([10, 20, 30]);
  });

  it("breaks ties deterministically by name and appid without mutating input", () => {
    const games = [
      makeGame({ appid: 50, name: "Beta", playtimeForever: 100 }),
      makeGame({ appid: 40, name: "Alpha", playtimeForever: 100 }),
      makeGame({ appid: 30, name: "Alpha", playtimeForever: 100 }),
    ];

    const sorted = sortUnrankedGames(games, "most_played", false);
    expect(sorted.map((g) => g.appid)).toEqual([30, 40, 50]);
    expect(games.map((g) => g.appid)).toEqual([50, 40, 30]);
  });
});
