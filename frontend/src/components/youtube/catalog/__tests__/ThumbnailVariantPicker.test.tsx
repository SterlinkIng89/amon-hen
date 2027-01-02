import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ThumbnailVariantPicker } from "../ThumbnailVariantPicker";
import { ThumbnailVariant } from "../../../../types";

const BASE_CONFIG = {
  enabled: true,
  source_type: "steam" as const,
  steam_asset_type: "header" as const,
  episode_position: "bottom-left" as const,
  episode_format: "pad2" as const,
  font_color: "#ffffff",
};

const VARIANTS: ThumbnailVariant[] = [
  {
    id: "v-1",
    name: "Default",
    config: BASE_CONFIG,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  {
    id: "v-2",
    name: "Boss Rush",
    config: { ...BASE_CONFIG, episode_position: "top-right" },
    created_at: "2026-01-02T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
  },
];

describe("ThumbnailVariantPicker", () => {
  const onSelect = vi.fn();
  const onCreate = vi.fn();
  const onDuplicate = vi.fn();
  const onRename = vi.fn();
  const onDelete = vi.fn();
  const onRetry = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders variants with preview images and highlights the active variant", () => {
    render(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-2"
        previewUrls={{ "v-1": "data:image/jpeg;base64,aaa" }}
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    const defaultBtn = screen.getByRole("button", { name: "Select design Default" });
    const bossBtn = screen.getByRole("button", { name: "Select design Boss Rush" });

    expect(defaultBtn).toHaveAttribute("aria-pressed", "false");
    expect(bossBtn).toHaveAttribute("aria-pressed", "true");
    expect(bossBtn).toHaveTextContent("In use");
    expect(defaultBtn).not.toHaveTextContent("In use");
    expect(screen.getByRole("img", { name: "Default" })).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,aaa"
    );
    expect(screen.getByText("(2)")).toBeInTheDocument();
  });

  it("calls onSelect only when clicking an inactive variant", async () => {
    render(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-1"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Select design Default" }));
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Select design Boss Rush" }));
    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith("v-2");
    });
  });

  it("calls onCreate and onDuplicate for the active variant", async () => {
    render(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-2"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "New design" }));
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Duplicate design" }));
    await waitFor(() => {
      expect(onDuplicate).toHaveBeenCalledWith("v-2");
    });
  });

  it("supports inline rename with submit and escape cancel", async () => {
    render(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-1"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename design" }));
    const input = screen.getByRole("textbox", { name: "Design name" });
    expect(input).toHaveValue("Default");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Design name" })).not.toBeInTheDocument();
    expect(onRename).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Rename design" }));
    const reopened = screen.getByRole("textbox", { name: "Design name" });
    fireEvent.change(reopened, { target: { value: "  Hero Art  " } });
    fireEvent.submit(screen.getByRole("form", { name: "Rename design form" }));

    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith("v-1", "Hero Art");
    });
  });

  it("disables delete for the last variant and confirms deletion when multiple exist", async () => {
    const { rerender } = render(
      <ThumbnailVariantPicker
        tag="control"
        variants={[VARIANTS[0]]}
        activeVariantId="v-1"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    expect(screen.getByRole("button", { name: "Delete design" })).toBeDisabled();

    rerender(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-2"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    const deleteBtn = screen.getByRole("button", { name: "Delete design" });
    expect(deleteBtn).not.toBeDisabled();

    fireEvent.click(deleteBtn);
    const confirmRegion = screen.getByRole("region", { name: "Confirm delete design" });
    expect(confirmRegion).toHaveTextContent('Delete "Boss Rush"?');

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "Confirm delete design" })).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(deleteBtn);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith("v-2");
    });
  });

  it("renders loading, empty, and error states cleanly", () => {
    const { rerender } = render(
      <ThumbnailVariantPicker
        tag="control"
        variants={[]}
        activeVariantId={null}
        isLoading={true}
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    expect(screen.getByRole("status", { name: "Loading designs" })).toBeInTheDocument();

    rerender(
      <ThumbnailVariantPicker
        tag="control"
        variants={[]}
        activeVariantId={null}
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    expect(screen.getByText(/No saved designs yet/i)).toBeInTheDocument();

    rerender(
      <ThumbnailVariantPicker
        tag="control"
        variants={[]}
        activeVariantId={null}
        error="Failed to load designs"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
        onRetry={onRetry}
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Failed to load designs");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders strip orientation by default with horizontal scroll and Design saved status", () => {
    render(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-1"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    const section = screen.getByRole("region", { name: "Thumbnail designs" });
    expect(section).toHaveAttribute("data-orientation", "strip");
    expect(screen.getByRole("status")).toHaveTextContent("Design saved");

    const group = screen.getByRole("group", { name: "Saved thumbnail designs" });
    expect(group.className).toContain("flex-row");
    expect(group.className).toContain("overflow-x-auto");
    expect(group.className).toContain("max-w-full");

    const card = screen.getByRole("button", { name: "Select design Default" });
    expect(card.className).toContain("shrink-0");
    expect(screen.getByText("Default")).toBeInTheDocument();
    expect(screen.getByText("Boss Rush")).toBeInTheDocument();
  });

  it("renders rail orientation with vertical scroll and preserves all actions", async () => {
    render(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-1"
        orientation="rail"
        previewUrls={{ "v-2": "data:image/jpeg;base64,bbb" }}
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    const section = screen.getByRole("region", { name: "Thumbnail designs" });
    expect(section).toHaveAttribute("data-orientation", "rail");
    expect(screen.getByRole("status")).toHaveTextContent("Design saved");

    const group = screen.getByRole("group", { name: "Saved thumbnail designs" });
    expect(group.className).toContain("flex-col");
    expect(group.className).toContain("overflow-y-auto");

    const card = screen.getByRole("button", { name: "Select design Boss Rush" });
    expect(card.className).toContain("w-full");
    expect(screen.getByRole("img", { name: "Boss Rush" })).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,bbb"
    );

    fireEvent.click(card);
    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith("v-2");
    });

    fireEvent.click(screen.getByRole("button", { name: "New design" }));
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Duplicate design" }));
    await waitFor(() => {
      expect(onDuplicate).toHaveBeenCalledWith("v-1");
    });
  });

  it("hides Design saved status when loading, errored, or empty", () => {
    const { rerender } = render(
      <ThumbnailVariantPicker
        tag="control"
        variants={[]}
        activeVariantId={null}
        isLoading={true}
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );
    expect(screen.queryByText("Design saved")).not.toBeInTheDocument();

    rerender(
      <ThumbnailVariantPicker
        tag="control"
        variants={[]}
        activeVariantId={null}
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );
    expect(screen.queryByText("Design saved")).not.toBeInTheDocument();

    rerender(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-1"
        error="Save failed"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );
    expect(screen.queryByText("Design saved")).not.toBeInTheDocument();
  });

  it("toggles the preview strip open and closed in strip orientation while keeping actions accessible", () => {
    render(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-2"
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    const toggleBtn = screen.getByRole("button", { name: /Designs/i });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("group", { name: "Saved thumbnail designs" })
    ).toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(toggleBtn).toHaveTextContent("- Boss Rush");
    expect(
      screen.queryByRole("group", { name: "Saved thumbnail designs" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New design" })).toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("group", { name: "Saved thumbnail designs" })
    ).toBeInTheDocument();
  });

  it("respects defaultExpanded=false and keeps rail orientation always expanded", () => {
    const { rerender } = render(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-1"
        defaultExpanded={false}
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    expect(
      screen.queryByRole("group", { name: "Saved thumbnail designs" })
    ).not.toBeInTheDocument();

    rerender(
      <ThumbnailVariantPicker
        tag="control"
        variants={VARIANTS}
        activeVariantId="v-1"
        orientation="rail"
        defaultExpanded={false}
        onSelect={onSelect}
        onCreate={onCreate}
        onDuplicate={onDuplicate}
        onRename={onRename}
        onDelete={onDelete}
      />
    );

    expect(
      screen.queryByRole("button", { name: /Designs/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Saved thumbnail designs" })
    ).toBeInTheDocument();
  });
});
