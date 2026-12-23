import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Link2, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import type { backend } from "../../../wailsjs/go/models";
import type { PlayNotesLoadState } from "../../hooks/useSteamPlayNotes";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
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
    <div className="flex-1 flex flex-col gap-3 min-w-0 min-h-0">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <label
          htmlFor={`playnote-add-input-${appId}`}
          className="text-xs font-semibold text-foreground"
        >
          Session notes
        </label>
        <span className="text-xs text-text-muted tabular-nums shrink-0">
          {notes.length} {notes.length === 1 ? "entry" : "entries"}
        </span>
      </div>

      <div className="flex flex-col gap-2 w-full max-w-[85ch] shrink-0">
        {selectedRecording && (
          <div
            data-testid={`playnote-linked-recording-${appId}`}
            className="flex items-center justify-between gap-2 rounded-md border border-border-accent bg-accent-dim px-2.5 py-1.5 text-xs"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 text-foreground">
              <Link2 size={iconSizes.metadata} className="text-accent shrink-0" aria-hidden="true" />
              <span className="truncate">
                Linking recording:{" "}
                <strong className="font-medium">
                  {selectedRecording.title.trim() || selectedRecording.ref}
                </strong>
              </span>
            </span>
            {onClearSelectedRecording && (
              <Tooltip label="Unlink recording">
                <button
                  type="button"
                  data-testid={`playnote-clear-recording-${appId}`}
                  onClick={onClearSelectedRecording}
                  aria-label="Unlink recording"
                  className="inline-flex items-center gap-1 text-xs font-medium text-text-muted hover:text-foreground shrink-0 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-1.5 py-0.5"
                >
                  <X size={iconSizes.metadata} aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </Tooltip>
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
          className="w-full text-sm leading-relaxed p-3 rounded-lg bg-base/70 border border-border-subtle text-foreground placeholder:text-text-muted/70 transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring resize-y custom-scrollbar"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-text-muted">
            Tip: Press Ctrl+Enter to add entry
          </span>
          <button
            type="button"
            data-testid={`playnote-add-btn-${appId}`}
            disabled={mutating || trimmedDraft.length === 0}
            onClick={() => void handleAddSubmit()}
            className="btn btn-sm btn-primary motion-reduce:transition-none"
          >
            {mutating ? "Saving..." : "Add entry"}
          </button>
        </div>
      </div>

      {mutationError && (
        <p
          role="alert"
          data-testid={`playnote-error-${appId}`}
          className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2"
        >
          <AlertCircle size={iconSizes.metadata} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span className="min-w-0 break-words">{mutationError}</span>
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
                className="rounded-lg border border-border-subtle bg-base/50 p-3 flex flex-col gap-2 animate-pulse motion-reduce:animate-none"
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
            className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 flex items-center justify-between gap-3"
          >
            <span className="flex items-start gap-2 text-xs text-destructive min-w-0 break-words">
              <AlertCircle size={iconSizes.metadata} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{loadState.message}</span>
            </span>
            <button
              type="button"
              data-testid={`playnote-retry-${appId}`}
              onClick={onRetryLoad}
              className="btn btn-sm btn-secondary motion-reduce:transition-none"
            >
              <RefreshCw size={iconSizes.metadata} aria-hidden="true" />
              <span>Retry</span>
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
            <p className="text-xs text-text-muted max-w-xs leading-relaxed">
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
                className="rounded-lg border border-border-subtle bg-base/60 p-3 flex flex-col gap-2 min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                    <time
                      dateTime={
                        note.createdAt > 0
                          ? new Date(note.createdAt * 1000).toISOString()
                          : undefined
                      }
                      className="text-xs font-medium text-text-muted tabular-nums shrink-0 whitespace-nowrap"
                    >
                      {formatPlayNoteTimestamp(note.createdAt)}
                    </time>
                    {videoLabel && (
                      <Tooltip label={videoLabel}>
                        <span
                          data-testid={`playnote-video-ref-${note.id}`}
                          className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border border-border-subtle bg-elevated text-text-muted truncate max-w-full sm:max-w-[220px] xl:max-w-[260px]"
                        >
                          <Link2 size={iconSizes.metadata} className="shrink-0" aria-hidden="true" />
                          <span className="truncate">{videoLabel}</span>
                        </span>
                      </Tooltip>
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
                        className="btn btn-sm btn-ghost border-transparent bg-transparent text-text-muted hover:enabled:text-foreground hover:enabled:bg-elevated hover:enabled:border-border-subtle motion-reduce:transition-none"
                      >
                        <Pencil size={iconSizes.metadata} aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`playnote-delete-${note.id}`}
                        disabled={mutating}
                        onClick={() => void handleDelete(note.id)}
                        aria-label="Delete note entry"
                        className="btn btn-sm btn-ghost border-transparent bg-transparent text-text-muted hover:enabled:text-destructive hover:enabled:bg-destructive/10 hover:enabled:border-destructive/30 motion-reduce:transition-none"
                      >
                        <Trash2 size={iconSizes.metadata} aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <div className="flex flex-col gap-2 w-full max-w-[85ch]">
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
                      className="w-full text-sm leading-relaxed p-2.5 rounded-md bg-surface border border-border-subtle text-foreground transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring resize-y custom-scrollbar"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        data-testid={`playnote-edit-cancel-${note.id}`}
                        disabled={mutating}
                        onClick={handleCancelEdit}
                        className="btn btn-sm btn-secondary motion-reduce:transition-none"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        data-testid={`playnote-edit-save-${note.id}`}
                        disabled={mutating || trimmedEdit.length === 0}
                        onClick={() => void handleSaveEdit(note.id)}
                        className="btn btn-sm btn-primary motion-reduce:transition-none"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-w-[85ch]">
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
