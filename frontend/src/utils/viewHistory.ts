import { ViewMode } from "../types";

export type Visit =
  | { view: Exclude<ViewMode, "player"> }
  | { view: "player"; path: string };

export type HistoryState = { entries: Visit[]; index: number };

const MAX_HISTORY_ENTRIES = 50;

function isSameVisit(a: Visit, b: Visit): boolean {
  if (a.view !== b.view) return false;
  if (a.view === "player" && b.view === "player") {
    return a.path === b.path;
  }
  return true;
}

export function stepHistory(
  state: HistoryState,
  action: Visit | "back" | "forward",
  available: (entry: Visit) => boolean,
): HistoryState {
  if (action === "back") {
    if (state.entries.length === 0 || state.index <= 0) return state;
    const start = Math.min(state.index - 1, state.entries.length - 1);
    for (let i = start; i >= 0; i--) {
      if (available(state.entries[i])) {
        return { entries: state.entries, index: i };
      }
    }
    return state;
  }

  if (action === "forward") {
    if (
      state.entries.length === 0 ||
      state.index >= state.entries.length - 1
    ) {
      return state;
    }
    const start = Math.max(state.index + 1, 0);
    for (let i = start; i < state.entries.length; i++) {
      if (available(state.entries[i])) {
        return { entries: state.entries, index: i };
      }
    }
    return state;
  }

  const currentIndex =
    state.entries.length === 0
      ? -1
      : Math.min(Math.max(state.index, -1), state.entries.length - 1);

  if (currentIndex >= 0 && isSameVisit(state.entries[currentIndex], action)) {
    return state;
  }

  const base = currentIndex >= 0 ? state.entries.slice(0, currentIndex + 1) : [];
  const nextEntries = [...base, action];
  const trimmed =
    nextEntries.length > MAX_HISTORY_ENTRIES
      ? nextEntries.slice(nextEntries.length - MAX_HISTORY_ENTRIES)
      : nextEntries;

  return {
    entries: trimmed,
    index: trimmed.length - 1,
  };
}
