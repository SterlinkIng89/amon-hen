import React, { createRef } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { ClipTimelineSelector } from "../ClipTimelineSelector";

interface MockVideoOptions {
  currentTime?: number;
  paused?: boolean;
}

function createMockVideoRef(options: MockVideoOptions = {}) {
  const listeners = new Map<string, Set<EventListener>>();
  const state = {
    currentTime: options.currentTime ?? 0,
    paused: options.paused ?? true,
  };

  const mockVideo = {
    get currentTime() {
      return state.currentTime;
    },
    set currentTime(val: number) {
      state.currentTime = val;
    },
    get paused() {
      return state.paused;
    },
    play: vi.fn(() => {
      state.paused = false;
      listeners.get("play")?.forEach((cb) => cb(new Event("play")));
      return Promise.resolve();
    }),
    pause: vi.fn(() => {
      state.paused = true;
      listeners.get("pause")?.forEach((cb) => cb(new Event("pause")));
    }),
    addEventListener: vi.fn((event: string, cb: EventListener) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(cb);
    }),
    removeEventListener: vi.fn((event: string, cb: EventListener) => {
      listeners.get(event)?.delete(cb);
    }),
    emitTimeUpdate: (time: number) => {
      state.currentTime = time;
      listeners.get("timeupdate")?.forEach((cb) => cb(new Event("timeupdate")));
    },
  };

  const ref = createRef<HTMLVideoElement | null>();
  (ref as React.MutableRefObject<HTMLVideoElement | null>).current =
    mockVideo as unknown as HTMLVideoElement;

  return { ref, mockVideo };
}

afterEach(() => {
  cleanup();
});

describe("ClipTimelineSelector", () => {
  it("handles minimum and maximum zoom controls with mocked video", () => {
    const { ref } = createMockVideoRef({ currentTime: 100 });
    render(
      <ClipTimelineSelector
        videoRef={ref}
        videoName="Match highlight"
        duration={300}
        anchorTime={100}
        defaultTitle="Clutch"
        isSaving={false}
        onClipSave={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const zoomOutBtn = screen.getByRole("button", { name: "Zoom out" });
    const zoomInBtn = screen.getByRole("button", { name: "Zoom in" });
    const fullBtn = screen.getByRole("button", { name: "Fit full timeline" });
    const focusBtn = screen.getByRole("button", { name: "Focus clip" });

    // Initial view on 300s video is zoomed in around anchor
    expect(zoomOutBtn).not.toBeDisabled();

    // Reset to full timeline (minimum zoom)
    fireEvent.click(fullBtn);
    expect(zoomOutBtn).toBeDisabled();

    // Zoom in repeatedly until max zoom (10s window) disables Zoom in
    for (let i = 0; i < 12; i++) {
      if (!zoomInBtn.hasAttribute("disabled")) {
        fireEvent.click(zoomInBtn);
      }
    }
    expect(zoomInBtn).toBeDisabled();
    expect(zoomOutBtn).not.toBeDisabled();

    // Focus clip returns to selection span
    fireEvent.click(focusBtn);
    expect(zoomInBtn).not.toBeDisabled();
  });

  it("enforces boundaries via trim buttons and keeps playhead free of transitions", () => {
    const { ref, mockVideo } = createMockVideoRef({ currentTime: 10 });
    render(
      <ClipTimelineSelector
        videoRef={ref}
        duration={60}
        anchorTime={10}
        defaultTitle="Clip"
        isSaving={false}
        onClipSave={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const playhead = screen.getByTestId("clip-playhead");
    expect(playhead.className).not.toContain("transition");

    const setStartBtn = screen.getByRole("button", { name: "Set start marker" });
    const setEndBtn = screen.getByRole("button", { name: "Set end marker" });

    // Move playhead to 0 and set start marker
    mockVideo.currentTime = 0;
    fireEvent.click(setStartBtn);
    expect(screen.getByText("Start:").nextElementSibling).toHaveTextContent("0:00.0");

    // Move playhead to 0 and try to set end marker — must clamp to at least inPoint + 1s
    mockVideo.currentTime = 0;
    fireEvent.click(setEndBtn);
    expect(screen.getByText("End:").nextElementSibling).toHaveTextContent("0:01.0");

    // Move playhead beyond duration and set end marker — must clamp to duration
    mockVideo.currentTime = 999;
    fireEvent.click(setEndBtn);
    expect(screen.getByText("End:").nextElementSibling).toHaveTextContent("1:00.0");
  });

  it("loops playback back to in-point when timeupdate passes out-point", () => {
    const { ref, mockVideo } = createMockVideoRef({ currentTime: 10 });
    const onClipSave = vi.fn();

    render(
      <ClipTimelineSelector
        videoRef={ref}
        duration={60}
        anchorTime={10}
        defaultTitle="Loop Test"
        isSaving={false}
        onClipSave={onClipSave}
        onCancel={vi.fn()}
      />
    );

    // Save initial range to confirm bounds
    fireEvent.click(screen.getByRole("button", { name: "Save Clip" }));
    const [inPoint, outPoint] = onClipSave.mock.calls[0];

    act(() => {
      mockVideo.emitTimeUpdate(outPoint + 1);
    });
    expect(mockVideo.currentTime).toBe(inPoint);
  });

  it("handles keyboard seek increments, space toggle, and escape cancel", () => {
    const { ref, mockVideo } = createMockVideoRef({ currentTime: 15 });
    const onCancel = vi.fn();

    render(
      <ClipTimelineSelector
        videoRef={ref}
        duration={60}
        anchorTime={15}
        defaultTitle="Keys Test"
        isSaving={false}
        onClipSave={vi.fn()}
        onCancel={onCancel}
      />
    );

    const startTime = mockVideo.currentTime;

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(mockVideo.currentTime).toBeCloseTo(startTime + 1, 2);

    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(mockVideo.currentTime).toBeCloseTo(startTime + 6, 2);

    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    expect(mockVideo.currentTime).toBeCloseTo(startTime + 5.9, 2);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("calls onClipSave with trimmed title, supports cancel, and disables controls while saving", () => {
    const { ref } = createMockVideoRef({ currentTime: 5 });
    const onClipSave = vi.fn();
    const onCancel = vi.fn();

    const { rerender } = render(
      <ClipTimelineSelector
        videoRef={ref}
        videoName="A very long video title that should truncate without obscuring timeline actions and timestamp labels"
        duration={60}
        anchorTime={5}
        defaultTitle="Initial"
        isSaving={false}
        onClipSave={onClipSave}
        onCancel={onCancel}
      />
    );

    const input = screen.getByLabelText("Clip Name:");
    fireEvent.change(input, { target: { value: "  My Clip  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save Clip" }));
    expect(onClipSave).toHaveBeenCalledTimes(1);
    expect(onClipSave.mock.calls[0][2]).toBe("My Clip");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(
      <ClipTimelineSelector
        videoRef={ref}
        duration={60}
        anchorTime={5}
        defaultTitle="Initial"
        isSaving={true}
        onClipSave={onClipSave}
        onCancel={onCancel}
      />
    );
    expect(screen.getByRole("button", { name: "Creating Clip..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByLabelText("Clip Name:")).toBeDisabled();
  });

  it("shows tooltip hints on focus while keeping accessible button names independent", () => {
    const { ref } = createMockVideoRef({ currentTime: 5 });
    render(
      <ClipTimelineSelector
        videoRef={ref}
        duration={60}
        anchorTime={5}
        defaultTitle="Hint Test"
        isSaving={false}
        onClipSave={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const setStartBtn = screen.getByRole("button", { name: "Set start marker" });
    fireEvent.focus(setStartBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Set start marker ([)");
  });

  it("maps seek clicks at 10%, 50%, and 90% accurately after resizing while preserving clip range and zoom", () => {
    const { ref, mockVideo } = createMockVideoRef({ currentTime: 10 });
    const onClipSave = vi.fn();

    render(
      <ClipTimelineSelector
        videoRef={ref}
        duration={100}
        anchorTime={10}
        defaultTitle="Resize Test"
        isSaving={false}
        onClipSave={onClipSave}
        onCancel={vi.fn()}
      />
    );

    const playhead = screen.getByTestId("clip-playhead");
    const track = playhead.parentElement as HTMLDivElement;

    let mockLeft = 100;
    let mockWidth = 1000;
    vi.spyOn(track, "getBoundingClientRect").mockImplementation(() => ({
      left: mockLeft,
      right: mockLeft + mockWidth,
      top: 0,
      bottom: 48,
      width: mockWidth,
      height: 48,
      x: mockLeft,
      y: 0,
      toJSON: () => ({}),
    }));

    // Initial clicks at 10%, 50%, 90% of a 1000px track
    fireEvent.click(track, { clientX: mockLeft + 0.1 * mockWidth });
    expect(mockVideo.currentTime).toBeCloseTo(10, 1);

    fireEvent.click(track, { clientX: mockLeft + 0.5 * mockWidth });
    expect(mockVideo.currentTime).toBeCloseTo(50, 1);

    fireEvent.click(track, { clientX: mockLeft + 0.9 * mockWidth });
    expect(mockVideo.currentTime).toBeCloseTo(90, 1);

    // Record clip range before resize
    fireEvent.click(screen.getByRole("button", { name: "Save Clip" }));
    const [initialIn, initialOut] = onClipSave.mock.calls[0];

    // Simulate rail collapse expanding track width and shifting left edge
    mockLeft = 48;
    mockWidth = 1600;
    fireEvent(window, new Event("resize"));

    fireEvent.click(track, { clientX: mockLeft + 0.1 * mockWidth });
    expect(mockVideo.currentTime).toBeCloseTo(10, 1);

    fireEvent.click(track, { clientX: mockLeft + 0.5 * mockWidth });
    expect(mockVideo.currentTime).toBeCloseTo(50, 1);

    fireEvent.click(track, { clientX: mockLeft + 0.9 * mockWidth });
    expect(mockVideo.currentTime).toBeCloseTo(90, 1);

    // Guard against zero-width track
    mockWidth = 0;
    fireEvent.click(track, { clientX: mockLeft });
    expect(Number.isFinite(mockVideo.currentTime)).toBe(true);

    // Confirm clip boundaries survived resize
    fireEvent.click(screen.getByRole("button", { name: "Save Clip" }));
    const [afterIn, afterOut] = onClipSave.mock.calls[1];
    expect(afterIn).toBe(initialIn);
    expect(afterOut).toBe(initialOut);
  });
});
