import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppHeader from "../AppHeader";
import { ViewMode } from "../../../types";

vi.mock("../../youtube/DevLogsPanel", () => ({
  QuotaBadge: () => <div data-testid="quota-badge">Quota</div>,
}));

function mockMatchMedia(reducedMotion: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" ? reducedMotion : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function renderHeader(overrides: Partial<React.ComponentProps<typeof AppHeader>> = {}) {
  const props: React.ComponentProps<typeof AppHeader> = {
    view: "grid",
    foldersCount: 2,
    scanning: false,
    queueCount: 0,
    uploadingCount: 0,
    uploadProgress: 0,
    queueAddedAt: 0,
    queueDoneAt: 0,
    ytAuthed: true,
    reclaimableBytes: 0,
    onSetView: vi.fn(),
    onRescan: vi.fn(),
    onOpenCleanup: vi.fn(),
    onOpenSettings: vi.fn(),
    onAddFolder: vi.fn(),
    onOpenDevLogs: vi.fn(),
    ...overrides,
  };

  return {
    props,
    ...render(<AppHeader {...props} />),
  };
}

describe("AppHeader", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockMatchMedia(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders signed-out tabs without YouTube-only controls", () => {
    renderHeader({ ytAuthed: false });

    expect(screen.getByRole("button", { name: "Library" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Steam" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Channel" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "YT Stats" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Queue/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId("quota-badge")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "API call logs" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  });

  it("renders connected tabs and quota badge when authenticated", () => {
    renderHeader({ ytAuthed: true });

    expect(screen.getByRole("button", { name: "Library" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Channel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "YT Stats" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Steam" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Queue/i })).toBeInTheDocument();
    expect(screen.getByTestId("quota-badge")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "API call logs" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Settings (YouTube connected)" }),
    ).toBeInTheDocument();
  });

  it.each<[ViewMode, string]>([
    ["grid", "Library"],
    ["player", "Library"],
    ["channel", "Channel"],
    ["stats", "YT Stats"],
    ["steam", "Steam"],
    ["queue", "Queue"],
  ])("aligns aria-current and active border for %s view", (view, activeName) => {
    renderHeader({ view, ytAuthed: true });

    const nav = screen.getByRole("navigation", { name: "Primary navigation" });
    const tabs = Array.from(nav.querySelectorAll("button"));
    for (const tab of tabs) {
      const isExpected = tab.textContent?.includes(activeName) ?? false;
      if (isExpected) {
        expect(tab).toHaveAttribute("aria-current", "page");
        expect(tab).toHaveClass("border-accent");
      } else {
        expect(tab).not.toHaveAttribute("aria-current");
        expect(tab).toHaveClass("border-transparent");
      }
    }
  });

  it("handles folder controls and scan feedback", () => {
    const { props, rerender } = renderHeader({
      foldersCount: 2,
      scanning: false,
      reclaimableBytes: 1024 * 1024 * 50,
    });

    fireEvent.click(screen.getByRole("button", { name: "Rescan" }));
    expect(props.onRescan).toHaveBeenCalledTimes(1);

    const cleanupBtn = screen.getByRole("button", { name: /Clean Up - /i });
    fireEvent.click(cleanupBtn);
    expect(props.onOpenCleanup).toHaveBeenCalledTimes(1);

    const addFolderBtn = screen.getByRole("button", { name: "Add Folder" });
    expect(addFolderBtn).toBeEnabled();
    fireEvent.click(addFolderBtn);
    expect(props.onAddFolder).toHaveBeenCalledTimes(1);

    rerender(<AppHeader {...props} scanning={true} />);
    expect(screen.queryByRole("button", { name: "Rescan" })).not.toBeInTheDocument();
    const scanningBtn = screen.getByRole("button", { name: "Scanning..." });
    expect(scanningBtn).toBeDisabled();
  });

  it("shows tooltips on focus and keeps icon button names independent", () => {
    renderHeader({ ytAuthed: true });

    const devLogsBtn = screen.getByRole("button", { name: "API call logs" });
    fireEvent.focus(devLogsBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Dev: API call logs");
    fireEvent.blur(devLogsBtn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    const settingsBtn = screen.getByRole("button", {
      name: "Settings (YouTube connected)",
    });
    fireEvent.focus(settingsBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Settings - YouTube connected",
    );
    fireEvent.blur(settingsBtn);
  });

  it("renders queue badge accurately at zero, one, and multiple digits with clamped progress fill", () => {
    const { props, rerender } = renderHeader({
      view: "grid",
      queueCount: 0,
      uploadingCount: 0,
      uploadProgress: 0,
    });

    expect(screen.queryByTestId("queue-count-badge")).not.toBeInTheDocument();
    expect(screen.queryByTestId("queue-progress-fill")).not.toBeInTheDocument();

    rerender(
      <AppHeader
        {...props}
        queueCount={3}
        uploadingCount={1}
        uploadProgress={45}
      />,
    );
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("3");
    expect(screen.getByTestId("queue-progress-fill")).toHaveStyle({ width: "45%" });

    rerender(
      <AppHeader
        {...props}
        queueCount={128}
        uploadingCount={2}
        uploadProgress={140}
      />,
    );
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("128");
    expect(screen.getByTestId("queue-progress-fill")).toHaveStyle({ width: "100%" });

    rerender(
      <AppHeader
        {...props}
        view="queue"
        queueCount={128}
        uploadingCount={2}
        uploadProgress={60}
      />,
    );
    expect(screen.queryByTestId("queue-progress-fill")).not.toBeInTheDocument();
  });

  it("skips queue ticker motion when prefers-reduced-motion is enabled", () => {
    mockMatchMedia(true);
    const { props, rerender } = renderHeader({
      queueCount: 1,
      queueAddedAt: 0,
      queueDoneAt: 0,
    });

    rerender(<AppHeader {...props} queueCount={4} queueAddedAt={1000} />);
    const badge = screen.getByTestId("queue-count-badge");
    expect(badge).toHaveTextContent("4");
    const innerSpan = badge.querySelector("span");
    expect(innerSpan).toHaveStyle({ animation: "none" });

    rerender(
      <AppHeader
        {...props}
        queueCount={3}
        queueAddedAt={1000}
        queueDoneAt={2000}
      />,
    );
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("3");
    expect(screen.getByTestId("queue-count-badge").querySelector("span")).toHaveStyle({
      animation: "none",
    });
  });

  it("animates queue additions and completions when motion is allowed", () => {
    mockMatchMedia(false);
    const { props, rerender } = renderHeader({
      queueCount: 1,
      queueAddedAt: 0,
      queueDoneAt: 0,
    });

    rerender(<AppHeader {...props} queueCount={3} queueAddedAt={1000} />);
    act(() => {
      vi.advanceTimersByTime(160);
    });
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("+2");

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("3");

    rerender(
      <AppHeader
        {...props}
        queueCount={2}
        queueAddedAt={1000}
        queueDoneAt={2000}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(160);
    });
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("✓");

    act(() => {
      vi.advanceTimersByTime(820);
    });
    expect(screen.getByTestId("queue-count-badge")).toHaveTextContent("2");
  });

  it("uses the shared desktop frame with shrinkable navigation and trailing actions", () => {
    renderHeader({
      ytAuthed: true,
      queueCount: 128,
      uploadingCount: 1,
      uploadProgress: 50,
      reclaimableBytes: 1024 * 1024 * 100,
    });

    const header = screen.getByRole("banner");
    expect(header).toHaveClass("desktop-frame", "justify-between", "overflow-hidden");
    expect(header).not.toHaveClass("px-4");

    const nav = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(nav).toHaveClass("min-w-0", "h-full", "overflow-x-auto", "overflow-y-hidden");

    const queueBadge = screen.getByTestId("queue-count-badge");
    expect(queueBadge).toHaveTextContent("128");
    expect(queueBadge).toHaveClass("shrink-0", "tabular-nums");

    const addFolderBtn = screen.getByRole("button", { name: "Add Folder" });
    expect(addFolderBtn.parentElement).toHaveClass("shrink-0", "justify-end");
  });
});
