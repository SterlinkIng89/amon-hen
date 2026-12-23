import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import TagInput from "../TagInput";

vi.mock("../../../hooks/useRecentTags", () => ({
  useRecentTags: () => ({
    suggestions: ["Hollow Knight", "Elden Ring", "Valorant"],
  }),
}));

describe("TagInput", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("supports keyboard navigation and selection with ArrowDown, Enter, and Escape", () => {
    const onChange = vi.fn();
    const onEnter = vi.fn();

    render(<TagInput value="" onChange={onChange} onEnter={onEnter} />);

    const input = screen.getByRole("combobox");
    fireEvent.focus(input);

    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: "Elden Ring" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("Elden Ring");
    expect(onEnter).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("calls onEnter when Enter is pressed with no active suggestion", () => {
    const onEnter = vi.fn();
    render(<TagInput value="Custom" onChange={vi.fn()} onEnter={onEnter} />);

    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it("marks exact matching value as selected in dropdown", () => {
    render(<TagInput value="Valorant" onChange={vi.fn()} />);

    const input = screen.getByRole("combobox");
    fireEvent.focus(input);

    expect(screen.getByRole("option", { name: "Valorant" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
