import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "../../wailsjs/go/models";
import {
  AddSteamPlayNote,
  DeleteSteamPlayNote,
  ListSteamPlayNotes,
  UpdateSteamPlayNote,
} from "../../wailsjs/go/backend/App";
import { getPlayLogErrorMessage } from "../components/steam/steamPlayLogUtils";

export type PlayNotesLoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready" }
  | { readonly status: "error"; readonly message: string };

export interface UseSteamPlayNotesResult {
  readonly notes: readonly backend.SteamPlayNote[];
  readonly loadState: PlayNotesLoadState;
  readonly mutating: boolean;
  reload(): Promise<void>;
  addNote(body: string, videoRef?: string): Promise<backend.SteamPlayNote>;
  updateNote(id: number, body: string): Promise<void>;
  deleteNote(id: number): Promise<void>;
}

function sortNotesNewestFirst(
  items: readonly backend.SteamPlayNote[],
): backend.SteamPlayNote[] {
  return items.slice().sort((a, b) => {
    if (b.createdAt !== a.createdAt) {
      return b.createdAt - a.createdAt;
    }
    return b.id - a.id;
  });
}

/**
 * Loads and mutates dated play session notes for a single Steam appID.
 * Guards against stale async responses when switching between games.
 */
export function useSteamPlayNotes(appId: number): UseSteamPlayNotesResult {
  const [notes, setNotes] = useState<readonly backend.SteamPlayNote[]>([]);
  const [loadState, setLoadState] = useState<PlayNotesLoadState>({ status: "loading" });
  const [mutating, setMutating] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(true);
  const activeAppIdRef = useRef<number>(appId);
  activeAppIdRef.current = appId;
  const requestSeqRef = useRef<number>(0);
  const mutatingCountRef = useRef<number>(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchNotes = useCallback(async (targetAppId: number): Promise<void> => {
    const seq = ++requestSeqRef.current;
    const isCurrent = (): boolean =>
      mountedRef.current &&
      requestSeqRef.current === seq &&
      activeAppIdRef.current === targetAppId;

    if (isCurrent()) {
      setLoadState({ status: "loading" });
    }

    try {
      const result = await ListSteamPlayNotes(targetAppId);
      if (!isCurrent()) {
        return;
      }
      setNotes(sortNotesNewestFirst(result ?? []));
      setLoadState({ status: "ready" });
    } catch (err: unknown) {
      if (!isCurrent()) {
        return;
      }
      setLoadState({ status: "error", message: getPlayLogErrorMessage(err) });
    }
  }, []);

  useEffect(() => {
    setNotes([]);
    void fetchNotes(appId);
  }, [appId, fetchNotes]);

  const beginMutation = (): void => {
    mutatingCountRef.current += 1;
    if (mountedRef.current) {
      setMutating(true);
    }
  };

  const endMutation = (): void => {
    mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
    if (mountedRef.current && mutatingCountRef.current === 0) {
      setMutating(false);
    }
  };

  const reload = useCallback(async (): Promise<void> => {
    await fetchNotes(activeAppIdRef.current);
  }, [fetchNotes]);

  const addNote = useCallback(
    async (body: string, videoRef = ""): Promise<backend.SteamPlayNote> => {
      const targetAppId = activeAppIdRef.current;
      beginMutation();
      try {
        const created = await AddSteamPlayNote(targetAppId, body, videoRef);
        if (mountedRef.current && activeAppIdRef.current === targetAppId) {
          setNotes((prev) => sortNotesNewestFirst([created, ...prev]));
          setLoadState({ status: "ready" });
        }
        return created;
      } finally {
        endMutation();
      }
    },
    [],
  );

  const updateNote = useCallback(async (id: number, body: string): Promise<void> => {
    const targetAppId = activeAppIdRef.current;
    beginMutation();
    try {
      await UpdateSteamPlayNote(id, body);
      const trimmed = body.trim();
      if (mountedRef.current && activeAppIdRef.current === targetAppId) {
        setNotes((prev) =>
          prev.map((note) => (note.id === id ? { ...note, body: trimmed } : note)),
        );
      }
    } finally {
      endMutation();
    }
  }, []);

  const deleteNote = useCallback(async (id: number): Promise<void> => {
    const targetAppId = activeAppIdRef.current;
    beginMutation();
    try {
      await DeleteSteamPlayNote(id);
      if (mountedRef.current && activeAppIdRef.current === targetAppId) {
        setNotes((prev) => prev.filter((note) => note.id !== id));
      }
    } finally {
      endMutation();
    }
  }, []);

  return {
    notes,
    loadState,
    mutating,
    reload,
    addNote,
    updateNote,
    deleteNote,
  };
}
