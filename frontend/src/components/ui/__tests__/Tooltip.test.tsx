import React, { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tooltip } from "../Tooltip";

describe("Tooltip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows after 350ms hover delay and hides on pointer exit", () => {
    render(
      <Tooltip label="Delete item">
        <button type="button" aria-label="Delete">
          X
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole("button", { name: "Delete" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.pointerEnter(trigger);
    act(() => {
      vi.advanceTimersByTime(349);
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Delete item");
    expect(trigger.getAttribute("aria-describedby")).toBe(tooltip.id);

    fireEvent.pointerLeave(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("shows immediately on focus and hides on blur", () => {
    render(
      <Tooltip label="Save changes">
        <button type="button" aria-label="Save">
          S
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole("button", { name: "Save" });
    fireEvent.focus(trigger);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Save changes");
    expect(trigger.getAttribute("aria-describedby")).toBe(tooltip.id);

    fireEvent.blur(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("hides on Escape when focused or hovered", () => {
    render(
      <Tooltip label="Refresh list">
        <button type="button" aria-label="Refresh">
          R
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole("button", { name: "Refresh" });
    fireEvent.focus(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.pointerEnter(trigger);
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("cleans up pending hover timer on unmount", () => {
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
    const { unmount } = render(
      <Tooltip label="Open menu">
        <button type="button" aria-label="Menu">
          M
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole("button", { name: "Menu" });
    fireEvent.pointerEnter(trigger);
    unmount();

    expect(clearTimeoutSpy).toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("assigns two distinct tooltip IDs for separate triggers", () => {
    render(
      <>
        <Tooltip label="Edit item">
          <button type="button" aria-label="Edit">
            E
          </button>
        </Tooltip>
        <Tooltip label="Copy item">
          <button type="button" aria-label="Copy">
            C
          </button>
        </Tooltip>
      </>,
    );

    const editButton = screen.getByRole("button", { name: "Edit" });
    const copyButton = screen.getByRole("button", { name: "Copy" });

    fireEvent.pointerEnter(editButton);
    fireEvent.pointerEnter(copyButton);
    act(() => {
      vi.advanceTimersByTime(350);
    });

    const tooltips = screen.getAllByRole("tooltip");
    expect(tooltips).toHaveLength(2);
    expect(tooltips[0].id).not.toBe("");
    expect(tooltips[1].id).not.toBe("");
    expect(tooltips[0].id).not.toBe(tooltips[1].id);
    expect(editButton.getAttribute("aria-describedby")).toBe(tooltips[0].id);
    expect(copyButton.getAttribute("aria-describedby")).toBe(tooltips[1].id);
  });

  it("strips duplicate native title, calls click once, and preserves accessible name", () => {
    const handleClick = vi.fn();
    render(
      <Tooltip label="Archive clip">
        <button
          type="button"
          aria-label="Archive"
          title="Archive clip"
          onClick={handleClick}
        >
          A
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole("button", { name: "Archive" });
    expect(trigger).not.toHaveAttribute("title");
    expect(trigger).toHaveAccessibleName("Archive");

    fireEvent.click(trigger);
    expect(handleClick).toHaveBeenCalledTimes(1);
  });

  it("preserves trigger ref, existing handlers, and existing aria-describedby", () => {
    const ref = createRef<HTMLButtonElement>();
    const onFocus = vi.fn();
    const onBlur = vi.fn();
    const onPointerEnter = vi.fn();
    const onPointerLeave = vi.fn();
    const onKeyDown = vi.fn();

    render(
      <>
        <span id="existing-desc">Extra context</span>
        <Tooltip label="Pin item">
          <button
            ref={ref}
            type="button"
            aria-label="Pin"
            aria-describedby="existing-desc"
            onFocus={onFocus}
            onBlur={onBlur}
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
            onKeyDown={onKeyDown}
          >
            P
          </button>
        </Tooltip>
      </>,
    );

    const trigger = screen.getByRole("button", { name: "Pin" });
    expect(ref.current).toBe(trigger);

    fireEvent.focus(trigger);
    const tooltip = screen.getByRole("tooltip");
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(trigger.getAttribute("aria-describedby")).toBe(
      `existing-desc ${tooltip.id}`,
    );

    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);

    fireEvent.blur(trigger);
    expect(onBlur).toHaveBeenCalledTimes(1);
    expect(trigger.getAttribute("aria-describedby")).toBe("existing-desc");

    fireEvent.pointerEnter(trigger);
    expect(onPointerEnter).toHaveBeenCalledTimes(1);

    fireEvent.pointerLeave(trigger);
    expect(onPointerLeave).toHaveBeenCalledTimes(1);
  });

  it("portals to document.body outside overflow-hidden containers and adds no tab stops", () => {
    const { container } = render(
      <div className="overflow-hidden" data-testid="clipped-parent">
        <Tooltip label="Export report">
          <button type="button" aria-label="Export">
            Ex
          </button>
        </Tooltip>
      </div>,
    );

    const clippedParent = screen.getByTestId("clipped-parent");
    const trigger = screen.getByRole("button", { name: "Export" });
    fireEvent.focus(trigger);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.parentElement).toBe(document.body);
    expect(clippedParent.contains(tooltip)).toBe(false);
    expect(container.querySelectorAll("[tabindex]")).toHaveLength(0);
    expect(tooltip).not.toHaveAttribute("tabindex");
    expect(tooltip.className).toContain("motion-reduce:transition-none");
  });

  it("clamps tooltip position within viewport edges", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(200);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(100);

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("role") === "tooltip") {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 120,
            bottom: 30,
            width: 120,
            height: 30,
            toJSON: () => {},
          };
        }
        return {
          x: 185,
          y: 2,
          top: 2,
          left: 185,
          right: 199,
          bottom: 20,
          width: 14,
          height: 18,
          toJSON: () => {},
        };
      },
    );

    render(
      <Tooltip label="Very right-edge action">
        <button type="button" aria-label="Action">
          +
        </button>
      </Tooltip>,
    );

    fireEvent.focus(screen.getByRole("button", { name: "Action" }));
    const tooltip = screen.getByRole("tooltip");

    expect(tooltip.style.left).toBe("72px");
    expect(tooltip.style.top).toBe("28px");
  });

  it("repositions on resize, scroll, visualViewport zoom, and ResizeObserver updates", () => {
    let triggerRect = {
      x: 100,
      y: 120,
      top: 120,
      left: 100,
      right: 132,
      bottom: 148,
      width: 32,
      height: 28,
      toJSON: () => {},
    };
    const visualListeners = new Map<string, Set<() => void>>();
    const mockVisualViewport = {
      width: 1920,
      height: 1080,
      offsetLeft: 0,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (!visualListeners.has(type)) visualListeners.set(type, new Set());
        visualListeners.get(type)?.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        visualListeners.get(type)?.delete(cb);
      }),
    };
    const originalVisualViewport = window.visualViewport;
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: mockVisualViewport,
    });

    let resizeCallback: (() => void) | null = null;
    const originalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
    }
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: MockResizeObserver,
    });

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("role") === "tooltip") {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 120,
            bottom: 30,
            width: 120,
            height: 30,
            toJSON: () => {},
          };
        }
        return triggerRect;
      },
    );

    try {
      render(
        <Tooltip label="Ultrawide action">
          <button type="button" aria-label="Ultrawide">
            U
          </button>
        </Tooltip>,
      );

      fireEvent.focus(screen.getByRole("button", { name: "Ultrawide" }));
      const tooltip = screen.getByRole("tooltip");
      // Initial: centered above trigger (100 + (32-120)/2 = 56, 120 - 30 - 8 = 82)
      expect(tooltip.style.left).toBe("56px");
      expect(tooltip.style.top).toBe("82px");

      // Scroll inside translated scroll layer moves trigger near top-left
      triggerRect = {
        ...triggerRect,
        x: 4,
        y: 6,
        top: 6,
        left: 4,
        right: 36,
        bottom: 34,
      };
      fireEvent.scroll(document.body);
      expect(tooltip.style.left).toBe("8px");
      expect(tooltip.style.top).toBe("42px");

      // Shrink viewport (e.g. moving to smaller monitor / 1536x864 scaled)
      triggerRect = {
        ...triggerRect,
        x: 1500,
        y: 820,
        top: 820,
        left: 1500,
        right: 1532,
        bottom: 848,
      };
      mockVisualViewport.width = 1536;
      mockVisualViewport.height = 864;
      act(() => {
        visualListeners.get("resize")?.forEach((cb) => cb());
      });
      expect(tooltip.style.left).toBe("1408px");
      expect(tooltip.style.top).toBe("782px");

      // Trigger resize observer recomputes cleanly
      triggerRect = {
        ...triggerRect,
        x: 600,
        y: 400,
        top: 400,
        left: 600,
        right: 660,
        bottom: 428,
        width: 60,
      };
      act(() => {
        resizeCallback?.();
      });
      expect(tooltip.style.left).toBe("570px");
      expect(tooltip.style.top).toBe("362px");
    } finally {
      Object.defineProperty(window, "visualViewport", {
        configurable: true,
        value: originalVisualViewport,
      });
      Object.defineProperty(globalThis, "ResizeObserver", {
        configurable: true,
        value: originalResizeObserver,
      });
    }
  });
});
