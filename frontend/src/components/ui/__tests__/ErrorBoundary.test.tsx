import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ErrorBoundary from "../ErrorBoundary";

function ProblemChild({ state }: { readonly state: { shouldThrow: boolean } }) {
  if (state.shouldThrow) {
    throw new Error("Unexpected panel failure with a long diagnostic message");
  }
  return <div>Healthy content</div>;
}

describe("ErrorBoundary", () => {
  const originalError = console.error;

  beforeEach(() => {
    console.error = vi.fn();
  });

  afterEach(() => {
    console.error = originalError;
  });

  it("renders area error copy and recovers when Retry is clicked", () => {
    const childState = { shouldThrow: true };

    render(
      <ErrorBoundary area="Analytics panel">
        <ProblemChild state={childState} />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText("Analytics panel encountered an error"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Unexpected panel failure with a long diagnostic message"),
    ).toBeInTheDocument();

    childState.shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(screen.getByText("Healthy content")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders default copy when area is omitted", () => {
    render(
      <ErrorBoundary>
        <ProblemChild state={{ shouldThrow: true }} />
      </ErrorBoundary>,
    );

    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
  });

  it("renders custom fallback when provided", () => {
    render(
      <ErrorBoundary fallback={<div>Custom recovery view</div>}>
        <ProblemChild state={{ shouldThrow: true }} />
      </ErrorBoundary>,
    );

    expect(screen.getByText("Custom recovery view")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});
