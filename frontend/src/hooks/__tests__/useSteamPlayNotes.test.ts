import { renderHook, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useSteamPlayNotes } from "../useSteamPlayNotes";
import { backend } from "../../../wailsjs/go/models";
import {
  AddSteamPlayNote,
  DeleteSteamPlayNote,
  ListSteamPlayNotes,
  UpdateSteamPlayNote,
} from "../../../wailsjs/go/backend/App";

vi.mock("../../../wailsjs/go/backend/App", () => ({
  ListSteamPlayNotes: vi.fn(),
  AddSteamPlayNote: vi.fn(),
  UpdateSteamPlayNote: vi.fn(),
  DeleteSteamPlayNote: vi.fn(),
}));

const mockedList = vi.mocked(ListSteamPlayNotes);
const mockedAdd = vi.mocked(AddSteamPlayNote);
const mockedUpdate = vi.mocked(UpdateSteamPlayNote);
const mockedDelete = vi.mocked(DeleteSteamPlayNote);

function makeNote(
  id: number,
  appid: number,
  createdAt: number,
  body: string,
  videoRef = "",
): backend.SteamPlayNote {
  return new backend.SteamPlayNote({ id, appid, createdAt, body, videoRef });
}

describe("useSteamPlayNotes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads notes newest first and supports add, update, and delete", async () => {
    mockedList.mockResolvedValue([
      makeNote(1, 105600, 1000, "Older note"),
      makeNote(2, 105600, 2000, "Newer note"),
    ]);

    const { result } = renderHook(() => useSteamPlayNotes(105600));

    expect(result.current.loadState.status).toBe("loading");
    await waitFor(() => {
      expect(result.current.loadState.status).toBe("ready");
    });

    expect(result.current.notes.map((n) => n.id)).toEqual([2, 1]);

    const created = makeNote(3, 105600, 3000, "Newest note");
    mockedAdd.mockResolvedValue(created);

    await act(async () => {
      await result.current.addNote("  Newest note  ");
    });

    expect(mockedAdd).toHaveBeenCalledWith(105600, "  Newest note  ", "");
    expect(result.current.notes.map((n) => n.id)).toEqual([3, 2, 1]);

    mockedUpdate.mockResolvedValue(undefined);
    await act(async () => {
      await result.current.updateNote(2, "  Edited note  ");
    });

    expect(mockedUpdate).toHaveBeenCalledWith(2, "  Edited note  ");
    expect(result.current.notes.find((n) => n.id === 2)?.body).toBe("Edited note");

    mockedDelete.mockResolvedValue(undefined);
    await act(async () => {
      await result.current.deleteNote(1);
    });

    expect(mockedDelete).toHaveBeenCalledWith(1);
    expect(result.current.notes.map((n) => n.id)).toEqual([3, 2]);
  });

  it("ignores stale responses when appId changes", async () => {
    let resolveFirst!: (notes: backend.SteamPlayNote[]) => void;
    mockedList
      .mockImplementationOnce(
        () =>
          new Promise<backend.SteamPlayNote[]>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce([makeNote(10, 292030, 5000, "Witcher note")]);

    const { result, rerender } = renderHook(({ appId }) => useSteamPlayNotes(appId), {
      initialProps: { appId: 105600 },
    });

    rerender({ appId: 292030 });

    await waitFor(() => {
      expect(result.current.loadState.status).toBe("ready");
    });
    expect(result.current.notes).toHaveLength(1);
    expect(result.current.notes[0].body).toBe("Witcher note");

    await act(async () => {
      resolveFirst([makeNote(1, 105600, 1000, "Stale Terraria note")]);
    });

    expect(result.current.notes).toHaveLength(1);
    expect(result.current.notes[0].body).toBe("Witcher note");
  });

  it("surfaces load errors and supports reload", async () => {
    mockedList
      .mockRejectedValueOnce(new Error("SQLite locked"))
      .mockResolvedValueOnce([makeNote(5, 550, 2000, "Recovered")]);

    const { result } = renderHook(() => useSteamPlayNotes(550));

    await waitFor(() => {
      expect(result.current.loadState.status).toBe("error");
    });
    expect(result.current.loadState).toEqual({
      status: "error",
      message: "SQLite locked",
    });

    await act(async () => {
      await result.current.reload();
    });

    expect(result.current.loadState.status).toBe("ready");
    expect(result.current.notes[0].body).toBe("Recovered");
  });
});
