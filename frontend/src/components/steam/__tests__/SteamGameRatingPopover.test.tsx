import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SteamGameRatingPopover } from "../SteamGameRatingPopover";

describe("SteamGameRatingPopover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects decimal, empty, NaN, and out-of-range custom scores without calling onRate", () => {
    const onRate = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(<SteamGameRatingPopover appid={10} onRate={onRate} onClose={onClose} />);

    const input = screen.getByTestId("popover-score-input-10") as HTMLInputElement;
    const applyBtn = screen.getByTestId("popover-score-apply-10");

    for (const invalid of ["8.5", "", "abc", "0", "11"]) {
      fireEvent.change(input, { target: { value: invalid } });
      fireEvent.click(applyBtn);
      expect(onRate).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId("popover-error-10")).toBeInTheDocument();
    }
  });

  it("accepts boundary integer scores 1 and 10 and closes only after onRate resolves", async () => {
    const onRate = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const { rerender } = render(
      <SteamGameRatingPopover appid={10} initialTier="B" onRate={onRate} onClose={onClose} />,
    );

    const input = screen.getByTestId("popover-score-input-10");
    const applyBtn = screen.getByTestId("popover-score-apply-10");

    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(onRate).toHaveBeenCalledWith("B", 1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    onRate.mockClear();
    onClose.mockClear();

    rerender(<SteamGameRatingPopover key={20} appid={20} initialTier="S" onRate={onRate} onClose={onClose} />);
    fireEvent.change(screen.getByTestId("popover-score-input-20"), { target: { value: "10" } });
    fireEvent.click(screen.getByTestId("popover-score-apply-20"));

    await waitFor(() => {
      expect(onRate).toHaveBeenCalledWith("S", 10);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps popover open and preserves draft with error when onRate rejects", async () => {
    const onRate = vi.fn().mockRejectedValue(new Error("Save rating failed"));
    const onClose = vi.fn();

    render(<SteamGameRatingPopover appid={10} onRate={onRate} onClose={onClose} />);

    fireEvent.click(screen.getByTestId("popover-tier-10-A"));
    fireEvent.change(screen.getByTestId("popover-score-input-10"), { target: { value: "9" } });
    fireEvent.click(screen.getByTestId("popover-score-apply-10"));

    await waitFor(() => {
      expect(onRate).toHaveBeenCalledWith("A", 9);
      expect(screen.getByTestId("popover-error-10")).toHaveTextContent(/Save rating failed/i);
    });

    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByTestId("popover-score-input-10") as HTMLInputElement).value).toBe("9");
  });

  it("keeps popover open and shows error when onRemoveRating rejects", async () => {
    const onRate = vi.fn().mockResolvedValue(undefined);
    const onRemoveRating = vi.fn().mockRejectedValue(new Error("Remove failed"));
    const onClose = vi.fn();

    render(
      <SteamGameRatingPopover
        appid={10}
        initialTier="S"
        initialScore={10}
        onRate={onRate}
        onRemoveRating={onRemoveRating}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByTestId("popover-remove-rating-10"));

    await waitFor(() => {
      expect(onRemoveRating).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("popover-error-10")).toHaveTextContent(/Remove failed/i);
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("guards against rapid clicks and Enter key while a mutation is pending", async () => {
    let resolveRate!: () => void;
    const onRate = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRate = resolve;
        }),
    );
    const onClose = vi.fn();

    render(<SteamGameRatingPopover appid={10} onRate={onRate} onClose={onClose} />);

    const input = screen.getByTestId("popover-score-input-10");
    fireEvent.change(input, { target: { value: "8" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(screen.getByTestId("popover-score-apply-10"));
    fireEvent.click(screen.getByTestId("popover-score-10-7"));

    expect(onRate).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    resolveRate();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("exposes dialog semantics, aria-pressed tier state, and labeled exact score input", () => {
    render(
      <SteamGameRatingPopover
        appid={42}
        initialTier="S"
        initialScore={10}
        onRate={vi.fn()}
        onRemoveRating={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Personal rating" })).toBeInTheDocument();
    expect(screen.getByTestId("popover-tier-42-S")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("popover-tier-42-A")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("popover-score-42-10")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Exact score from 1 to 10")).toHaveValue(10);
  });
});
