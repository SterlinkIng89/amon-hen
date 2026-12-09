import React, { useEffect, useRef, useState } from "react";
import type { backend } from "../../../wailsjs/go/models";
import type { PlayNotesLoadState } from "../../hooks/useSteamPlayNotes";
import { getPlayLogErrorMessage } from "./steamPlayLogUtils";

export interface PlayNoteTimelineProps {
  readonly appId: number;
  readonly notes: readonly backend.SteamPlayNote[];
  readonly loadState: PlayNotesLoadState;
  readonly mutating: boolean;
  readonly selectedRecording?: backend.SteamGameRecording | null;
  readonly recordingTitleByRef?: ReadonlyMap<string, string>;
  readonly onClearSelectedRecording?: () => void;
  readonly onRetryLoad: () => void;
  readonly onAddNote: (body: string, videoRef?: string) => Promise<unknown>;
  readonly onUpdateNote: (id: number, body: string) => Promise<void>;
  readonly onDeleteNote: (id: number) => Promise<void>;
}

function isSubmitShortcut(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    (event.key === "Enter" || event.key.toLowerCase() === "s")
  );
}

function formatPlayNoteTimestamp(createdAtSec: number): string {
  if (!createdAtSec || createdAtSec <= 0) {
    return "Just now";
  }
  const date = new Date(createdAtSec * 1000);
  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function PlayNoteTimeline({
  appId,
  notes,
  loadState,
  mutating,
  selectedRecording,
  recordingTitleByRef,
  onClearSelectedRecording,
  onRetryLoad,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
}: PlayNoteTimelineProps): React.JSX.Element {
  const [draftBody, setDraftBody] = useState<string>("");
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editBody, setEditBody] = useState<string>("");
  const [mutationError, setMutationError] = useState<string>("");
  const addInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDraftBody("");
    setEditingNoteId(null);
    setEditBody("");
    setMutationError("");
  }, [appId]);

  useEffect(() => {
    if (selectedRecording) {
      addInputRef.current?.focus();
    }
  }, [selectedRecording]);

  const trimmedDraft = draftBody.trim();
  const trimmedEdit = editBody.trim();

  const handleAddSubmit = async (): Promise<void> => {
    if (!trimmedDraft || mutating) {
      return;
    }
    setMutationError("");
    try {
      await onAddNote(trimmedDraft, selectedRecording?.ref);
      setDraftBody("");
      onClearSelectedRecording?.();
    } catch (err: unknown) {
      setMutationError(getPlayLogErrorMessage(err));
    }
  };

  const handleStartEdit = (note: backend.SteamPlayNote): void => {
    setEditingNoteId(note.id);
    setEditBody(note.body);
    setMutationError("");
  };

  const handleCancelEdit = (): void => {
    setEditingNoteId(null);
    setEditBody("");
    setMutationError("");
  };

  const handleSaveEdit = async (id: number): Promise<void> => {
    if (!trimmedEdit || mutating) {
      return;
    }
    setMutationError("");
    try {
      await onUpdateNote(id, trimmedEdit);
      setEditingNoteId(null);
      setEditBody("");
    } catch (err: unknown) {
      setMutationError(getPlayLogErrorMessage(err));
    }
  };

  const handleDelete = async (id: number): Promise<void> => {
    if (mutating) {
      return;
    }
    setMutationError("");
    try {
      await onDeleteNote(id);
      if (editingNoteId === id) {
        setEditingNoteId(null);
        setEditBody("");
      }
    } catch (err: unknown) {
      setMutationError(getPlayLogErrorMessage(err));
    }
  };

  const handleAddKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (isSubmitShortcut(event)) {
      event.preventDefault();
      void handleAddSubmit();
    }
  };

  const handleEditKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    noteId: number,
  ): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      handleCancelEdit();
      return;
    }
    if (isSubmitShortcut(event)) {
      event.preventDefault();
      void handleSaveEdit(noteId);
    }
  };

  return (
    <div className="flex-1 flex flex-col gap-3 min-h-0">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={`playnote-add-input-${appId}`}
          className="text-xs font-semibold text-foreground"
        >
          Session notes
        </label>
        <span className="text-[11px] text-foreground-muted tabular-nums">
          {notes.length} {notes.length === 1 ? "entry" : "entries"}
        </span>
      </div>

      <div className="flex flex-col gap-2">
        {selectedRecording && (
          <div
            data-testid={`playnote-linked-recording-${appId}`}
            className="flex items-center justify-between gap-2 rounded-md border border-accent/30 bg-accent/10 px-2.5 py-1.5 text-xs"
          >
            <span className="truncate text-foreground">
              Linking recording:{" "}
              <strong className="font-medium">
                {selectedRecording.title.trim() || selectedRecording.ref}
              </strong>
            </span>
            {onClearSelectedRecording && (
              <button
                type="button"
                data-testid={`playnote-clear-recording-${appId}`}
                onClick={onClearSelectedRecording}
                aria-label="Unlink recording"
                className="text-[11px] font-medium text-foreground-muted hover:text-foreground shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded px-1"
              >
                Remove
              </button>
            )}
          </div>
        )}

        <textarea
          ref={addInputRef}
          id={`playnote-add-input-${appId}`}
          data-testid={`playnote-add-input-${appId}`}
          rows={3}
          value={draftBody}
          onChange={(e) => {
            setDraftBody(e.target.value);
            if (mutationError) {
              setMutationError("");
            }
          }}
          onKeyDown={handleAddKeyDown}
          placeholder="Add a dated session note, boss progress, or recording highlight..."
          className="w-full text-sm leading-relaxed p-3 rounded-lg bg-base/70 border border-border-subtle text-foreground placeholder:text-foreground-muted/60 focus:outline-none focus:border-accent resize-none custom-scrollbar"
        />

        <div className="flex items-center justify-between gap-3">
          <span className="text-[11px] text-foreground-muted">
            Tip: Press Ctrl+Enter to add entry
          </span>
          <button
            type="button"
            data-testid={`playnote-add-btn-${appId}`}
            disabled={mutating || trimmedDraft.length === 0}
            onClick={() => void handleAddSubmit()}
            className="text-xs px-3.5 py-1.5 rounded-lg font-medium bg-accent text-accent-foreground hover:opacity-90 disabled:opacity-40 disabled:pointer-events-none transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {mutating ? "Saving..." : "Add entry"}
          </button>
        </div>
      </div>

      {mutationError && (
        <p
          role="alert"
          data-testid={`playnote-error-${appId}`}
          className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-md px-3 py-2"
        >
          {mutationError}
        </p>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-0.5 flex flex-col gap-2.5">
        {loadState.status === "loading" && (
          <div
            data-testid={`playnote-loading-${appId}`}
            aria-label="Loading session notes"
            className="flex flex-col gap-2.5"
          >
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="rounded-lg border border-border-subtle bg-base/50 p-3 flex flex-col gap-2 animate-pulse"
              >
                <div className="h-3 w-32 rounded bg-elevated" />
                <div className="h-3.5 w-full rounded bg-elevated" />
                <div className="h-3.5 w-3/4 rounded bg-elevated" />
              </div>
            ))}
          </div>
        )}

        {loadState.status === "error" && (
          <div
            role="alert"
            data-testid={`playnote-load-error-${appId}`}
            className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 flex items-center justify-between gap-3"
          >
            <span className="text-xs text-red-400">{loadState.message}</span>
            <button
              type="button"
              data-testid={`playnote-retry-${appId}`}
              onClick={onRetryLoad}
              className="text-xs px-2.5 py-1 rounded-md font-medium bg-surface border border-border-subtle text-foreground hover:bg-elevated transition-colors shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {loadState.status === "ready" && notes.length === 0 && (
          <div
            data-testid={`playnote-empty-${appId}`}
            className="flex-1 flex flex-col items-center justify-center text-center px-4 py-8 rounded-lg border border-dashed border-border-subtle bg-base/30 gap-1.5"
          >
            <p className="text-sm font-medium text-foreground">
              No session entries yet
            </p>
            <p className="text-xs text-foreground-muted max-w-xs leading-relaxed">
              Write a note in the box above and click Add entry to start a dated timeline for this game.
            </p>
          </div>
        )}

        {loadState.status === "ready" &&
          notes.map((note) => {
            const isEditing = editingNoteId === note.id;
            const videoLabel = note.videoRef
              ? (recordingTitleByRef?.get(note.videoRef) ?? note.videoRef)
              : null;
            return (
              <article
                key={note.id}
                data-testid={`playnote-entry-${note.id}`}
                className="rounded-lg border border-border-subtle bg-base/60 p-3 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <time
                      dateTime={
                        note.createdAt > 0
                          ? new Date(note.createdAt * 1000).toISOString()
                          : undefined
                      }
                      className="text-[11px] font-medium text-foreground-muted tabular-nums"
                    >
                      {formatPlayNoteTimestamp(note.createdAt)}
                    </time>
                    {videoLabel && (
                      <span
                        data-testid={`playnote-video-ref-${note.id}`}
                        title={videoLabel}
                        className="text-[11px] px-1.5 py-0.5 rounded border border-border-subtle bg-elevated text-foreground-muted truncate max-w-[220px]"
                      >
                        {videoLabel}
                      </span>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid={`playnote-edit-${note.id}`}
                        disabled={mutating}
                        onClick={() => handleStartEdit(note)}
                        aria-label="Edit note entry"
                        className="text-[11px] px-2 py-0.5 rounded font-medium text-foreground-muted hover:text-foreground hover:bg-elevated disabled:opacity-40 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        data-testid={`playnote-delete-${note.id}`}
                        disabled={mutating}
                        onClick={() => void handleDelete(note.id)}
                        aria-label="Delete note entry"
                        className="text-[11px] px-2 py-0.5 rounded font-medium text-foreground-muted hover:text-red-400 hover:bg-elevated disabled:opacity-40 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <div className="flex flex-col gap-2">
                    <textarea
                      data-testid={`playnote-edit-input-${note.id}`}
                      rows={3}
                      value={editBody}
                      onChange={(e) => {
                        setEditBody(e.target.value);
                        if (mutationError) {
                          setMutationError("");
                        }
                      }}
                      onKeyDown={(e) => handleEditKeyDown(e, note.id)}
                      aria-label="Edit note entry body"
                      className="w-full text-sm leading-relaxed p-2.5 rounded-md bg-surface border border-border-subtle text-foreground focus:outline-none focus:border-accent resize-none custom-scrollbar"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        data-testid={`playnote-edit-cancel-${note.id}`}
                        disabled={mutating}
                        onClick={handleCancelEdit}
                        className="text-xs px-2.5 py-1 rounded-md font-medium bg-elevated border border-border-subtle text-foreground-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        data-testid={`playnote-edit-save-${note.id}`}
                        disabled={mutating || trimmedEdit.length === 0}
                        onClick={() => void handleSaveEdit(note.id)}
                        className="text-xs px-3 py-1 rounded-md font-medium bg-accent text-accent-foreground hover:opacity-90 disabled:opacity-40 disabled:pointer-events-none transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-foreground/95 leading-relaxed whitespace-pre-wrap break-words">
                    {note.body}
                  </p>
                )}
              </article>
            );
          })}
      </div>
    </div>
  );
}
