import { describe, it, expect } from "vitest";
import { HistoryState, Visit, stepHistory } from "../viewHistory";

const alwaysAvailable = () => true;

function createEmpty(): HistoryState {
  return { entries: [], index: -1 };
}

describe("viewHistory", () => {
  it("records Library to player to Steam and navigates back then forward", () => {
    let state = createEmpty();
    state = stepHistory(state, { view: "grid" }, alwaysAvailable);
    state = stepHistory(
      state,
      { view: "player", path: "/videos/a.mp4" },
      alwaysAvailable,
    );
    state = stepHistory(state, { view: "steam" }, alwaysAvailable);

    expect(state.entries).toEqual([
      { view: "grid" },
      { view: "player", path: "/videos/a.mp4" },
      { view: "steam" },
    ]);
    expect(state.index).toBe(2);

    state = stepHistory(state, "back", alwaysAvailable);
    expect(state.index).toBe(1);
    expect(state.entries[state.index]).toEqual({
      view: "player",
      path: "/videos/a.mp4",
    });

    state = stepHistory(state, "back", alwaysAvailable);
    expect(state.index).toBe(0);
    expect(state.entries[state.index]).toEqual({ view: "grid" });

    state = stepHistory(state, "forward", alwaysAvailable);
    expect(state.index).toBe(1);

    state = stepHistory(state, "forward", alwaysAvailable);
    expect(state.index).toBe(2);
    expect(state.entries[state.index]).toEqual({ view: "steam" });
  });

  it("returns unchanged state at empty, start, and end boundaries", () => {
    const empty = createEmpty();
    expect(stepHistory(empty, "back", alwaysAvailable)).toBe(empty);
    expect(stepHistory(empty, "forward", alwaysAvailable)).toBe(empty);

    const single = stepHistory(empty, { view: "grid" }, alwaysAvailable);
    expect(stepHistory(single, "back", alwaysAvailable)).toBe(single);
    expect(stepHistory(single, "forward", alwaysAvailable)).toBe(single);
  });

  it("coalesces repeated identical locations including player paths", () => {
    let state = stepHistory(createEmpty(), { view: "grid" }, alwaysAvailable);
    const sameGrid = stepHistory(state, { view: "grid" }, alwaysAvailable);
    expect(sameGrid).toBe(state);

    state = stepHistory(
      state,
      { view: "player", path: "/videos/a.mp4" },
      alwaysAvailable,
    );
    const samePlayer = stepHistory(
      state,
      { view: "player", path: "/videos/a.mp4" },
      alwaysAvailable,
    );
    expect(samePlayer).toBe(state);

    const otherPlayer = stepHistory(
      state,
      { view: "player", path: "/videos/b.mp4" },
      alwaysAvailable,
    );
    expect(otherPlayer.entries).toHaveLength(3);
    expect(otherPlayer.index).toBe(2);
  });

  it("truncates the forward branch when recording a new visit after stepping back", () => {
    let state = createEmpty();
    state = stepHistory(state, { view: "grid" }, alwaysAvailable);
    state = stepHistory(
      state,
      { view: "player", path: "/videos/a.mp4" },
      alwaysAvailable,
    );
    state = stepHistory(state, { view: "steam" }, alwaysAvailable);

    state = stepHistory(state, "back", alwaysAvailable);
    state = stepHistory(state, "back", alwaysAvailable);
    expect(state.index).toBe(0);

    state = stepHistory(state, { view: "channel" }, alwaysAvailable);
    expect(state.entries).toEqual([{ view: "grid" }, { view: "channel" }]);
    expect(state.index).toBe(1);
    expect(stepHistory(state, "forward", alwaysAvailable)).toBe(state);
  });

  it("skips unavailable destinations when stepping back or forward", () => {
    let state = createEmpty();
    state = stepHistory(state, { view: "grid" }, alwaysAvailable);
    state = stepHistory(state, { view: "channel" }, alwaysAvailable);
    state = stepHistory(
      state,
      { view: "player", path: "/videos/deleted.mp4" },
      alwaysAvailable,
    );
    state = stepHistory(state, { view: "steam" }, alwaysAvailable);

    const isAvailable = (entry: Visit) => {
      if (entry.view === "channel") return false;
      if (entry.view === "player" && entry.path === "/videos/deleted.mp4") {
        return false;
      }
      return true;
    };

    state = stepHistory(state, "back", isAvailable);
    expect(state.index).toBe(0);
    expect(state.entries[state.index]).toEqual({ view: "grid" });

    state = stepHistory(state, "forward", isAvailable);
    expect(state.index).toBe(3);
    expect(state.entries[state.index]).toEqual({ view: "steam" });
  });

  it("returns unchanged state when all targets in a direction are unavailable", () => {
    let state = createEmpty();
    state = stepHistory(state, { view: "channel" }, alwaysAvailable);
    state = stepHistory(state, { view: "steam" }, alwaysAvailable);

    const back = stepHistory(state, "back", (entry) => entry.view !== "channel");
    expect(back).toBe(state);
  });

  it("bounds history to 50 entries and drops oldest visits", () => {
    let state = createEmpty();
    for (let i = 0; i < 65; i++) {
      state = stepHistory(
        state,
        { view: "player", path: `/videos/v${i}.mp4` },
        alwaysAvailable,
      );
    }

    expect(state.entries).toHaveLength(50);
    expect(state.index).toBe(49);
    expect(state.entries[0]).toEqual({
      view: "player",
      path: "/videos/v15.mp4",
    });
    expect(state.entries[49]).toEqual({
      view: "player",
      path: "/videos/v64.mp4",
    });
  });
});
