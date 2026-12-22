import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast, type ToastType } from "../ToastContainer";

function ToastTrigger() {
  const { addToast } = useToast();
  const types: ToastType[] = ["info", "success", "warning", "error"];
  return (
    <div>
      {types.map((type) => (
        <button key={type} type="button" onClick={() => addToast(`${type} message`, type)}>
          Trigger {type}
        </button>
      ))}
      <button
        type="button"
        onClick={() =>
          addToast(
            "A very long notification message that should wrap cleanly inside the toast container without hiding or crowding the dismiss button action control.",
            "warning",
          )
        }
      >
        Trigger long
      </button>
    </div>
  );
}

describe("ToastContainer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders all four semantic toast types with accessible roles", () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Trigger info" }));
    fireEvent.click(screen.getByRole("button", { name: "Trigger success" }));
    fireEvent.click(screen.getByRole("button", { name: "Trigger warning" }));
    fireEvent.click(screen.getByRole("button", { name: "Trigger error" }));

    const statuses = screen.getAllByRole("status");
    const alerts = screen.getAllByRole("alert");

    expect(statuses).toHaveLength(2);
    expect(alerts).toHaveLength(2);

    expect(statuses[0]).toHaveAttribute("data-toast-type", "info");
    expect(statuses[0]).toHaveAttribute("aria-live", "polite");
    expect(statuses[1]).toHaveAttribute("data-toast-type", "success");
    expect(statuses[1]).toHaveAttribute("aria-live", "polite");

    expect(alerts[0]).toHaveAttribute("data-toast-type", "warning");
    expect(alerts[0]).toHaveAttribute("aria-live", "assertive");
    expect(alerts[1]).toHaveAttribute("data-toast-type", "error");
    expect(alerts[1]).toHaveAttribute("aria-live", "assertive");
  });

  it("handles concurrent manual dismissals and preserves 6000ms auto-dismiss", () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Trigger info" }));
    fireEvent.click(screen.getByRole("button", { name: "Trigger error" }));

    const dismissButtons = screen.getAllByRole("button", {
      name: "Dismiss notification",
    });
    expect(dismissButtons).toHaveLength(2);

    // Dismiss the first toast manually; the second remains visible
    fireEvent.click(dismissButtons[0]);
    expect(screen.queryByText("info message")).not.toBeInTheDocument();
    expect(screen.getByText("error message")).toBeInTheDocument();

    // Before 6000ms the second toast is still mounted
    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(screen.getByText("error message")).toBeInTheDocument();

    // At 6000ms it auto-dismisses
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText("error message")).not.toBeInTheDocument();
  });

  it("keeps the dismiss button accessible on long messages and shows tooltip on focus", () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Trigger long" }));

    const dismissBtn = screen.getByRole("button", {
      name: "Dismiss notification",
    });
    expect(dismissBtn).toBeInTheDocument();
    expect(
      screen.getByText(/A very long notification message/),
    ).toHaveClass("break-words");

    fireEvent.focus(dismissBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Dismiss notification");
    fireEvent.blur(dismissBtn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("keeps stacked notifications bounded to the active client area after resize", () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    const infoBtn = screen.getByRole("button", { name: "Trigger info" });
    for (let i = 0; i < 8; i += 1) {
      fireEvent.click(infoBtn);
    }

    const region = screen.getByLabelText("Notifications");
    expect(region).toHaveClass("fixed", "overflow-y-auto");
    expect(region.className).toContain("top-[var(--desktop-gutter)]");
    expect(region.className).toContain("right-[var(--desktop-gutter)]");
    expect(region.className).not.toContain("100vw");

    fireEvent(window, new Event("resize"));
    expect(screen.getAllByRole("status")).toHaveLength(8);
  });
});
