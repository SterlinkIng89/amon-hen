import { describe, it, expect, beforeEach, vi } from "vitest";

const PREFS_KEY = "amon-hen-prefs";

async function loadFreshStore() {
  vi.resetModules();
  return import("../useAppStore");
}

describe("useAppStore startupPage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to startupPage 'last' and view 'grid' on fresh storage", async () => {
    const { useAppStore } = await loadFreshStore();
    const state = useAppStore.getState();

    expect(state.startupPage).toBe("last");
    expect(state.view).toBe("grid");
  });

  it("restores legacy saved view when startupPage is absent", async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ view: "steam" }));
    const { useAppStore } = await loadFreshStore();
    const state = useAppStore.getState();

    expect(state.startupPage).toBe("last");
    expect(state.view).toBe("steam");
  });

  it("preserves valid legacy player restoration state in 'last' mode", async () => {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ view: "player", selectedIndex: 2 }),
    );
    const { useAppStore } = await loadFreshStore();
    const state = useAppStore.getState();

    expect(state.startupPage).toBe("last");
    expect(state.view).toBe("player");
    expect(state.selectedIndex).toBe(2);
  });

  it("falls back safely for invalid startupPage or view values", async () => {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ startupPage: "player", view: "bogus" }),
    );
    const { useAppStore } = await loadFreshStore();
    expect(useAppStore.getState().startupPage).toBe("last");
    expect(useAppStore.getState().view).toBe("grid");

    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ startupPage: "unknown", view: "channel" }),
    );
    const { useAppStore: store2 } = await loadFreshStore();
    expect(store2.getState().startupPage).toBe("last");
    expect(store2.getState().view).toBe("channel");
  });

  it("handles malformed JSON, JSON null, and non-object values as empty prefs", async () => {
    for (const raw of ["{bad json", "null", "[]", '"hello"', "42"]) {
      localStorage.setItem(PREFS_KEY, raw);
      const { useAppStore } = await loadFreshStore();
      expect(useAppStore.getState().startupPage).toBe("last");
      expect(useAppStore.getState().view).toBe("grid");
    }
  });

  it.each(["grid", "channel", "stats", "steam", "queue"] as const)(
    "initializes view to fixed startupPage '%s' overriding a different saved view",
    async (dest) => {
      const differentSavedView = dest === "grid" ? "steam" : "grid";
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ startupPage: dest, view: differentSavedView }),
      );

      const { useAppStore } = await loadFreshStore();
      const state = useAppStore.getState();

      expect(state.startupPage).toBe(dest);
      expect(state.view).toBe(dest);
    },
  );

  it("updates startupPage without changing live view and persists across reloads", async () => {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ view: "grid", cardDensity: "compact" }),
    );
    const { useAppStore } = await loadFreshStore();

    useAppStore.getState().setStartupPage("steam");
    expect(useAppStore.getState().startupPage).toBe("steam");
    expect(useAppStore.getState().view).toBe("grid");
    expect(useAppStore.getState().cardDensity).toBe("compact");

    // Navigating later changes saved view, but next launch still opens fixed startupPage
    useAppStore.getState().setView("channel");
    const { useAppStore: reopened } = await loadFreshStore();
    expect(reopened.getState().startupPage).toBe("steam");
    expect(reopened.getState().view).toBe("steam");

    // Switching back to 'last' makes the next launch follow the saved view
    reopened.getState().setStartupPage("last");
    reopened.getState().setView("queue");
    const { useAppStore: reopenedLast } = await loadFreshStore();
    expect(reopenedLast.getState().startupPage).toBe("last");
    expect(reopenedLast.getState().view).toBe("queue");
  });
});
