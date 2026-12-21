import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SteamFamilyPanel } from "../SteamFamilyPanel";
import type { backend } from "../../../../wailsjs/go/models";
import {
  GetSteamFamilyMembers,
  UpsertSteamFamilyMember,
  RemoveSteamFamilyMember,
  SyncSteamFamilyMember,
  GetSteamOwnCatalogState,
  SyncSteamOwnCatalog,
} from "../../../../wailsjs/go/backend/App";

vi.mock("../../../../wailsjs/go/backend/App", () => ({
  GetSteamFamilyMembers: vi.fn(),
  UpsertSteamFamilyMember: vi.fn(),
  RemoveSteamFamilyMember: vi.fn(),
  SyncSteamFamilyMember: vi.fn(),
  GetSteamOwnCatalogState: vi.fn(),
  SyncSteamOwnCatalog: vi.fn(),
}));

const mockGet = vi.mocked(GetSteamFamilyMembers);
const mockUpsert = vi.mocked(UpsertSteamFamilyMember);
const mockRemove = vi.mocked(RemoveSteamFamilyMember);
const mockSync = vi.mocked(SyncSteamFamilyMember);
const mockGetOwnState = vi.mocked(GetSteamOwnCatalogState);
const mockSyncOwn = vi.mocked(SyncSteamOwnCatalog);

function makeOwnState(
  overrides: Partial<backend.SteamOwnCatalogState> = {},
): backend.SteamOwnCatalogState {
  return {
    steamId: "76561198000000099",
    syncStatus: "never",
    lastSuccessAt: 0,
    lastError: "",
    ...overrides,
  } as backend.SteamOwnCatalogState;
}

function makeMember(
  overrides: Partial<backend.SteamFamilyMember> & { steamId: string; alias: string },
): backend.SteamFamilyMember {
  return {
    syncStatus: "never",
    lastSuccessAt: 0,
    lastError: "",
    ...overrides,
  } as backend.SteamFamilyMember;
}

describe("SteamFamilyPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOwnState.mockResolvedValue(makeOwnState());
    mockSyncOwn.mockResolvedValue(undefined);
  });

  it("shows empty state and retries on initial load failure", async () => {
    mockGet.mockRejectedValueOnce(new Error("DB offline")).mockResolvedValueOnce([]);
    const onCatalogChanged = vi.fn().mockResolvedValue(undefined);

    render(<SteamFamilyPanel onCatalogChanged={onCatalogChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("family-load-error")).toHaveTextContent("DB offline");
    });

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByTestId("family-empty-state")).toBeInTheDocument();
    });
  });

  it("adds, renames (retaining draft on error), and removes a family profile", async () => {
    const member = makeMember({ steamId: "76561198000000001", alias: "Brother" });
    const renamed = makeMember({ steamId: "76561198000000001", alias: "Bro" });

    mockGet
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([member])
      .mockResolvedValueOnce([renamed])
      .mockResolvedValueOnce([]);

    mockUpsert
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Rename rejected"))
      .mockResolvedValueOnce(undefined);
    mockRemove.mockResolvedValueOnce(undefined);

    const onCatalogChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamFamilyPanel onCatalogChanged={onCatalogChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("family-empty-state")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId("family-steamid-input"), {
      target: { value: "76561198000000001" },
    });
    fireEvent.change(screen.getByTestId("family-alias-input"), {
      target: { value: "Brother" },
    });
    fireEvent.click(screen.getByTestId("family-add-btn"));

    await waitFor(() => {
      expect(mockUpsert).toHaveBeenCalledWith("76561198000000001", "Brother");
      expect(screen.getByTestId("family-member-76561198000000001")).toBeInTheDocument();
      expect(onCatalogChanged).toHaveBeenCalledTimes(1);
    });

    // Rename fails first -> keeps draft and error
    fireEvent.click(screen.getByTestId("family-rename-76561198000000001"));
    const editInput = screen.getByTestId("family-edit-input-76561198000000001") as HTMLInputElement;
    fireEvent.change(editInput, { target: { value: "Bro" } });
    fireEvent.click(screen.getByTestId("family-edit-save-76561198000000001"));

    await waitFor(() => {
      expect(screen.getByTestId("family-edit-error-76561198000000001")).toHaveTextContent(
        "Rename rejected",
      );
    });
    expect(editInput.value).toBe("Bro");

    // Retry rename succeeds
    fireEvent.click(screen.getByTestId("family-edit-save-76561198000000001"));
    await waitFor(() => {
      expect(screen.getByText("Bro")).toBeInTheDocument();
      expect(onCatalogChanged).toHaveBeenCalledTimes(2);
    });

    // Remove succeeds
    fireEvent.click(screen.getByTestId("family-remove-76561198000000001"));
    await waitFor(() => {
      expect(mockRemove).toHaveBeenCalledWith("76561198000000001");
      expect(screen.getByTestId("family-empty-state")).toBeInTheDocument();
      expect(onCatalogChanged).toHaveBeenCalledTimes(3);
    });
  });

  it("syncs four members sequentially with mixed success/private/failure without discarding successes", async () => {
    const members = [
      makeMember({ steamId: "76561198000000001", alias: "Alice" }),
      makeMember({ steamId: "76561198000000002", alias: "Bob" }),
      makeMember({ steamId: "76561198000000003", alias: "Carol" }),
      makeMember({ steamId: "76561198000000004", alias: "Dave" }),
    ];

    mockGet.mockResolvedValueOnce(members);

    const callOrder: string[] = [];
    mockSync.mockImplementation(async (id: string) => {
      callOrder.push(id);
      if (id === "76561198000000001") {
        return makeMember({
          steamId: id,
          alias: "Alice",
          syncStatus: "ok",
          lastSuccessAt: 1700000000,
        });
      }
      if (id === "76561198000000002") {
        return makeMember({
          steamId: id,
          alias: "Bob",
          syncStatus: "unavailable",
          lastError: "403 private",
        });
      }
      if (id === "76561198000000003") {
        throw new Error("Timeout contacting Steam");
      }
      return makeMember({
        steamId: id,
        alias: "Dave",
        syncStatus: "ok",
        lastSuccessAt: 1700000100,
      });
    });

    const onCatalogChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamFamilyPanel onCatalogChanged={onCatalogChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("family-member-76561198000000004")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("family-sync-all-btn"));

    await waitFor(() => {
      expect(mockSync).toHaveBeenCalledTimes(4);
      expect(onCatalogChanged).toHaveBeenCalledTimes(1);
    });

    expect(callOrder).toEqual([
      "76561198000000001",
      "76561198000000002",
      "76561198000000003",
      "76561198000000004",
    ]);

    expect(screen.getByTestId("family-status-76561198000000001")).toHaveTextContent("Synced");
    expect(screen.getByTestId("family-status-76561198000000002")).toHaveTextContent(
      "Private or unavailable",
    );
    expect(screen.getByTestId("family-private-msg-76561198000000002")).toHaveTextContent(
      /private or unavailable/i,
    );
    expect(screen.getByTestId("family-member-error-76561198000000003")).toHaveTextContent(
      "Timeout contacting Steam",
    );
    expect(screen.getByTestId("family-status-76561198000000004")).toHaveTextContent("Synced");
    expect(screen.getByTestId("family-partial-coverage-notice")).toBeInTheDocument();
  });

  it("syncs self first then members sequentially on Sync all, continues after self error, and supports individual self retry", async () => {
    const members = [makeMember({ steamId: "76561198000000001", alias: "Alice" })];
    mockGet.mockResolvedValueOnce(members);

    const sequence: string[] = [];
    mockGetOwnState
      .mockResolvedValueOnce(makeOwnState({ syncStatus: "never" }))
      .mockResolvedValueOnce(makeOwnState({ syncStatus: "error", lastError: "Self API error" }))
      .mockResolvedValueOnce(makeOwnState({ syncStatus: "ok", lastSuccessAt: 1700000500 }));

    mockSyncOwn
      .mockImplementationOnce(async () => {
        sequence.push("self");
        throw new Error("Self API error");
      })
      .mockImplementationOnce(async () => {
        sequence.push("self-retry");
      });

    mockSync.mockImplementationOnce(async (id: string) => {
      sequence.push(id);
      return makeMember({
        steamId: id,
        alias: "Alice",
        syncStatus: "ok",
        lastSuccessAt: 1700000200,
      });
    });

    const onCatalogChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamFamilyPanel onCatalogChanged={onCatalogChanged} />);

    await waitFor(() => {
      expect(screen.getByTestId("family-self-ownership-card")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("family-sync-all-btn"));

    await waitFor(() => {
      expect(mockSyncOwn).toHaveBeenCalledTimes(1);
      expect(mockSync).toHaveBeenCalledTimes(1);
      expect(onCatalogChanged).toHaveBeenCalledTimes(1);
    });

    expect(sequence).toEqual(["self", "76561198000000001"]);
    expect(screen.getByTestId("family-self-error")).toHaveTextContent("Self API error");
    expect(screen.getByTestId("family-status-76561198000000001")).toHaveTextContent("Synced");
    expect(screen.getByTestId("family-partial-coverage-notice")).toBeInTheDocument();

    // Individual self retry succeeds
    fireEvent.click(screen.getByTestId("family-self-sync-btn"));
    await waitFor(() => {
      expect(mockSyncOwn).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("family-self-status")).toHaveTextContent("Synced");
      expect(onCatalogChanged).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByTestId("family-partial-coverage-notice")).not.toBeInTheDocument();
  });

  it("shows loading skeletons while fetching and falls back cleanly for missing alias", async () => {
    let resolveMembers: (value: backend.SteamFamilyMember[]) => void = () => {};
    mockGet.mockReturnValueOnce(
      new Promise<backend.SteamFamilyMember[]>((resolve) => {
        resolveMembers = resolve;
      }),
    );

    const onCatalogChanged = vi.fn().mockResolvedValue(undefined);
    render(<SteamFamilyPanel onCatalogChanged={onCatalogChanged} />);

    expect(screen.getByLabelText("Loading family profiles")).toBeInTheDocument();

    const longAlias = "VeryLongFamilyMemberDisplayNameWithoutBreaksForOverflowCheck1234567890";
    resolveMembers([
      makeMember({ steamId: "76561198000000010", alias: "   " }),
      makeMember({ steamId: "76561198000000011", alias: longAlias }),
    ]);

    await waitFor(() => {
      expect(screen.getByTestId("family-member-76561198000000010")).toBeInTheDocument();
      expect(screen.getByTestId("family-member-76561198000000011")).toBeInTheDocument();
    });

    expect(screen.queryByLabelText("Loading family profiles")).not.toBeInTheDocument();
    expect(screen.getByTestId("family-rename-76561198000000010")).toBeInTheDocument();
    expect(screen.getByTestId("family-member-76561198000000010")).toHaveTextContent(
      "76561198000000010",
    );
    expect(screen.getByText(longAlias)).toBeInTheDocument();
    expect(screen.getByTestId("family-remove-76561198000000011")).toBeEnabled();
  });
});
