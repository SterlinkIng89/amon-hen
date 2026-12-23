import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdvancedFilters, {
  ActiveFilterChips,
  AdvancedFiltersValue,
} from "../AdvancedFilters";

const EMPTY_VALUE: AdvancedFiltersValue = {
  dateFrom: "",
  dateTo: "",
  excludeWords: [],
};

describe("AdvancedFilters", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("opens the panel from the trigger and returns focus on Escape and Close", () => {
    render(<AdvancedFilters value={EMPTY_VALUE} onChange={vi.fn()} />);

    const trigger = screen.getByRole("button", { name: /Filters/i });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("dialog", { name: "Advanced filters" }),
    ).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "Advanced filters" }),
    ).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    const closeButton = screen.getByRole("button", { name: "Close filters" });
    fireEvent.click(closeButton);
    expect(
      screen.queryByRole("dialog", { name: "Advanced filters" }),
    ).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("adds and clears individual exclude words and clears the section", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <AdvancedFilters value={EMPTY_VALUE} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Filters/i }));
    const input = screen.getByRole("textbox", { name: "Exclude Words" });

    fireEvent.change(input, { target: { value: "short" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith({
      dateFrom: "",
      dateTo: "",
      excludeWords: ["short"],
    });

    rerender(
      <AdvancedFilters
        value={{ dateFrom: "", dateTo: "", excludeWords: ["short", "clip"] }}
        onChange={onChange}
      />,
    );

    const activeTrigger = screen.getByRole("button", { name: /^Filters/i });
    expect(activeTrigger).toHaveAttribute("aria-pressed", "true");
    expect(activeTrigger).toHaveAccessibleName("Filters 2 active filters");

    fireEvent.click(
      screen.getByRole("button", { name: "Remove excluded word short" }),
    );
    expect(onChange).toHaveBeenLastCalledWith({
      dateFrom: "",
      dateTo: "",
      excludeWords: ["clip"],
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Clear exclude words" }),
    );
    expect(onChange).toHaveBeenLastCalledWith({
      dateFrom: "",
      dateTo: "",
      excludeWords: [],
    });
  });

  it("applies date range inputs and marks the active date preset without relying on color", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));

    const onChange = vi.fn();
    const { rerender } = render(
      <AdvancedFilters value={EMPTY_VALUE} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Filters/i }));

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-12-01" },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      dateFrom: "2026-12-01",
      dateTo: "",
      excludeWords: [],
    });

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-12-15" },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      dateFrom: "",
      dateTo: "2026-12-15",
      excludeWords: [],
    });

    const last7Button = screen.getByRole("button", { name: "Last 7 days" });
    expect(last7Button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(last7Button);
    expect(onChange).toHaveBeenLastCalledWith({
      dateFrom: "2026-12-13",
      dateTo: "2026-12-20",
      excludeWords: [],
    });

    rerender(
      <AdvancedFilters
        value={{
          dateFrom: "2026-12-13",
          dateTo: "2026-12-20",
          excludeWords: [],
        }}
        onChange={onChange}
      />,
    );

    const activePreset = screen.getByRole("button", { name: "Last 7 days" });
    expect(activePreset).toHaveAttribute("aria-pressed", "true");
    expect(activePreset.querySelector("svg")).not.toBeNull();
  });

  it("resets all criteria including analytics date via Clear all", () => {
    const onChange = vi.fn();
    const onClearAnalyticsDate = vi.fn();

    render(
      <AdvancedFilters
        value={{
          dateFrom: "2026-01-01",
          dateTo: "2026-01-31",
          excludeWords: ["spoiler"],
        }}
        analyticsDate="2026-01-15"
        onChange={onChange}
        onClearAnalyticsDate={onClearAnalyticsDate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Filters/i }));
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));

    expect(onChange).toHaveBeenCalledWith(EMPTY_VALUE);
    expect(onClearAnalyticsDate).toHaveBeenCalledTimes(1);
  });

  it("keeps long excluded word chips wrapped without shrinking the remove button", () => {
    const longWord =
      "supercalifragilisticexpialidocious-extremely-long-filter-token";
    render(
      <AdvancedFilters
        value={{ dateFrom: "", dateTo: "", excludeWords: [longWord] }}
        onChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Filters/i }));

    const label = screen.getByText(longWord);
    expect(label).toHaveClass("break-all", "min-w-0");

    const removeButton = screen.getByRole("button", {
      name: `Remove excluded word ${longWord}`,
    });
    expect(removeButton).toHaveClass("shrink-0");
  });
});

describe("ActiveFilterChips", () => {
  it("renders accessible removal controls for date range and excluded words", () => {
    const onClearDateRange = vi.fn();
    const onClearExcludeWords = vi.fn();

    render(
      <ActiveFilterChips
        value={{
          dateFrom: "2026-05-01",
          dateTo: "2026-05-31",
          excludeWords: ["short", "test"],
        }}
        onClearDateRange={onClearDateRange}
        onClearExcludeWords={onClearExcludeWords}
      />,
    );

    expect(screen.getByText("2026-05-01 - 2026-05-31")).toBeInTheDocument();
    expect(screen.getByText("2 excluded words")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove date range filter" }),
    );
    expect(onClearDateRange).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Remove excluded words filter" }),
    );
    expect(onClearExcludeWords).toHaveBeenCalledTimes(1);
  });

  it("renders analytics date chip and calls onClearAnalyticsDate", () => {
    const onClearAnalyticsDate = vi.fn();

    render(
      <ActiveFilterChips
        value={{
          dateFrom: "2026-05-01",
          dateTo: "2026-05-31",
          excludeWords: [],
        }}
        analyticsDate="2026-05-10"
        onClearDateRange={vi.fn()}
        onClearAnalyticsDate={onClearAnalyticsDate}
        onClearExcludeWords={vi.fn()}
      />,
    );

    expect(screen.getByText("2026-05-10")).toBeInTheDocument();
    expect(
      screen.queryByText("2026-05-01 - 2026-05-31"),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove analytics date 2026-05-10" }),
    );
    expect(onClearAnalyticsDate).toHaveBeenCalledTimes(1);
  });

  it("clamps filter popover within the desktop frame and preserves direction, focus, and selections across resize", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(2200);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(1152);

    let frameRect = {
      x: 32,
      y: 0,
      top: 0,
      left: 32,
      right: 2168,
      bottom: 64,
      width: 2136,
      height: 64,
      toJSON: () => {},
    };
    let triggerContainerRect = {
      x: 40,
      y: 12,
      top: 12,
      left: 40,
      right: 120,
      bottom: 40,
      width: 80,
      height: 28,
      toJSON: () => {},
    };

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains("desktop-frame")) {
          return frameRect;
        }
        return triggerContainerRect;
      },
    );

    const onChange = vi.fn();
    render(
      <div className="desktop-frame">
        <AdvancedFilters
          value={{ dateFrom: "2026-10-01", dateTo: "2026-10-10", excludeWords: ["clip"] }}
          onChange={onChange}
          align="right"
        />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Filters/i }));
    const dialog = screen.getByRole("dialog", { name: "Advanced filters" });
    expect(dialog.className).toContain("right-0");

    const excludeInput = screen.getByRole("textbox", { name: "Exclude Words" });
    excludeInput.focus();
    expect(document.activeElement).toBe(excludeInput);

    // Resize across 2200px -> 1280px while open; right-aligned panel near left edge shifts right to stay inside frame
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(720);
    frameRect = { ...frameRect, left: 24, right: 1256, width: 1232 };
    triggerContainerRect = { ...triggerContainerRect, left: 32, right: 112 };
    fireEvent(window, new Event("resize"));

    expect(dialog.className).toContain("right-0");
    expect(dialog.style.right).toBe("-260px");
    expect(dialog.style.maxWidth).toBe("1216px");
    expect(document.activeElement).toBe(excludeInput);
    expect(screen.getByText("clip")).toBeInTheDocument();
  });
});
