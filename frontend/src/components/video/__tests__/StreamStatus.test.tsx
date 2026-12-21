import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import StreamStatus from "../StreamStatus";

describe("StreamStatus", () => {
  it("renders accessible loading status when error is null", () => {
    render(
      <StreamStatus
        error={null}
        onRetry={vi.fn()}
        onBackToLibrary={vi.fn()}
      />,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(
      screen.getByText("Connecting to video stream server..."),
    ).toBeInTheDocument();
  });

  it("renders error alert with Retry and Back to library actions", () => {
    const onRetry = vi.fn();
    const onBackToLibrary = vi.fn();

    render(
      <StreamStatus
        error="Stream server timed out while binding local port 54321"
        onRetry={onRetry}
        onBackToLibrary={onBackToLibrary}
      />,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText("Unable to connect to stream server"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Stream server timed out while binding local port 54321"),
    ).toHaveClass("break-words");

    const retryBtn = screen.getByRole("button", { name: "Retry connection" });
    const backBtn = screen.getByRole("button", { name: "Back to library" });

    retryBtn.focus();
    expect(retryBtn).toHaveFocus();
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onBackToLibrary).not.toHaveBeenCalled();

    backBtn.focus();
    expect(backBtn).toHaveFocus();
    fireEvent.click(backBtn);
    expect(onBackToLibrary).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
