import { useState } from "react";
import {
  AlertCircle,
  Gamepad2,
  Loader2,
  Pencil,
  Plus,
  Tag,
  Trash2,
} from "lucide-react";
import {
  SaveGameProfile,
  DeleteGameProfile,
} from "../../../wailsjs/go/backend/App";
import { GameProfile } from "../../types";
import { generateYouTubeTitle } from "../../utils/videoUtils";
import { Tooltip } from "../ui/Tooltip";

export interface SettingsGamesTabProps {
  readonly gameProfiles: Record<string, GameProfile>;
  readonly setGameProfiles: React.Dispatch<
    React.SetStateAction<Record<string, GameProfile>>
  >;
  readonly titleSeparator: string;
  readonly onOpenTagManagement?: () => void;
  readonly allTags?: string[];
  readonly recentTagSuggestions?: string[];
}

const TEMPLATE_VARIABLE_CHIPS = [
  "{game}",
  "{event}",
  "{gamemode}",
  "{date}",
  "{episode}",
] as const;

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function InlineError({ message }: { readonly message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      <AlertCircle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words">{message}</span>
    </div>
  );
}

export function SettingsGamesTab({
  gameProfiles,
  setGameProfiles,
  titleSeparator,
  onOpenTagManagement,
  allTags,
  recentTagSuggestions,
}: SettingsGamesTabProps) {
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{
    tag: string;
    profile: GameProfile;
    modesStr?: string;
  }>({ tag: "", profile: { type: "singleplayer", titleTemplate: "" } });
  const [savingProfile, setSavingProfile] = useState(false);
  const [deletingTag, setDeletingTag] = useState<string | null>(null);
  const [deleteConfirmTag, setDeleteConfirmTag] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [listError, setListError] = useState("");

  const tagSuggestions = Array.from(
    new Set([...(recentTagSuggestions || []), ...(allTags || [])]),
  ).filter((tag) => Boolean(tag) && !gameProfiles[tag]);

  const trimmedTag = editForm.tag.trim();

  return (
    <>
      {/* Tag & Playlist Studio Launcher */}
      {onOpenTagManagement && (
        <div className="bg-elevated border border-border-subtle rounded-lg p-3.5 flex flex-col gap-3">
          <div>
            <p className="text-xs font-semibold text-text-primary">
              Tag & Playlist Studio
            </p>
            <p className="text-xs text-text-secondary mt-0.5 leading-relaxed">
              Configure Steam tags, playlists, and custom artwork in the dedicated Tag Studio.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm w-full"
            onClick={onOpenTagManagement}
          >
            <Tag size={14} aria-hidden="true" className="shrink-0" />
            <span>Open Full Tag & Playlist Studio</span>
          </button>
        </div>
      )}

      {/* Game Profiles section */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-text-primary min-w-0">
            <Gamepad2
              size={16}
              aria-hidden="true"
              className="text-text-muted shrink-0"
            />
            <span>Game Profiles</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setFormError("");
              setListError("");
              setEditingTag("");
              setEditForm({
                tag: "",
                profile: {
                  type: "multiplayer",
                  titleTemplate: "{event} - {gamemode} - {date}",
                },
                modesStr: "",
              });
            }}
          >
            <Plus size={14} aria-hidden="true" className="shrink-0" />
            <span>Add Profile</span>
          </button>
        </div>

        {editingTag !== null && (
          <div className="bg-elevated border border-border-accent rounded-lg p-3.5 flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="game-profile-tag-input"
                className="text-xs font-medium text-text-primary"
              >
                Game Tag
              </label>
              <input
                id="game-profile-tag-input"
                type="text"
                list="game-tag-suggestions"
                placeholder="Game Tag (e.g. League of Legends)"
                className="control w-full min-w-0"
                value={editForm.tag}
                onChange={(e) => {
                  setFormError("");
                  setEditForm((prev) => ({ ...prev, tag: e.target.value }));
                }}
                disabled={editingTag !== ""}
              />
              {editingTag === "" && !trimmedTag && (
                <p className="text-xs text-text-secondary">
                  Enter a game tag to enable saving.
                </p>
              )}
              {editingTag === "" && tagSuggestions.length > 0 && (
                <datalist id="game-tag-suggestions">
                  {tagSuggestions.map((tag) => (
                    <option key={tag} value={tag} />
                  ))}
                </datalist>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="game-profile-type-select"
                className="text-xs font-medium text-text-primary"
              >
                Profile Type
              </label>
              <select
                id="game-profile-type-select"
                className="control w-full min-w-0 cursor-pointer"
                value={editForm.profile.type}
                onChange={(e) =>
                  setEditForm((prev) => ({
                    ...prev,
                    profile: { ...prev.profile, type: e.target.value },
                  }))
                }
              >
                <option value="singleplayer">
                  Singleplayer (Episode counter)
                </option>
                <option value="multiplayer">
                  Multiplayer (Custom template)
                </option>
              </select>
            </div>

            {editForm.profile.type === "multiplayer" && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-text-secondary">
                    Template Variables (click to insert)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {TEMPLATE_VARIABLE_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="btn btn-ghost btn-sm font-mono"
                        onClick={() => {
                          setEditForm((prev) => {
                            const current = prev.profile.titleTemplate || "";
                            const needsSpace =
                              current.length > 0 &&
                              !current.endsWith(" ") &&
                              !current.endsWith("-");
                            return {
                              ...prev,
                              profile: {
                                ...prev.profile,
                                titleTemplate:
                                  current + (needsSpace ? " " : "") + chip,
                              },
                            };
                          });
                        }}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="game-profile-template-input"
                    className="text-xs font-medium text-text-primary"
                  >
                    Title Template
                  </label>
                  <input
                    id="game-profile-template-input"
                    type="text"
                    placeholder="e.g. {event} - {gamemode} - {date}"
                    className="control w-full min-w-0 font-mono"
                    value={editForm.profile.titleTemplate}
                    onChange={(e) =>
                      setEditForm((prev) => ({
                        ...prev,
                        profile: {
                          ...prev.profile,
                          titleTemplate: e.target.value,
                        },
                      }))
                    }
                  />
                </div>

                <div
                  data-testid="profile-title-preview"
                  className="bg-base border border-border-subtle rounded-md px-3 py-2 text-xs flex flex-col gap-1"
                >
                  <span className="text-xs text-text-secondary">
                    Live Title Preview
                  </span>
                  <span className="font-mono text-text-primary text-xs break-words">
                    {generateYouTubeTitle(
                      "2026-10-24.mp4",
                      editForm.tag || "Game Title",
                      1,
                      editForm.profile,
                      "Tournament",
                      editForm.modesStr?.split(",")[0]?.trim() || "Solo",
                      undefined,
                      undefined,
                      titleSeparator,
                    )}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="game-profile-modes-input"
                    className="text-xs font-medium text-text-primary"
                  >
                    Game Modes (comma separated)
                  </label>
                  <input
                    id="game-profile-modes-input"
                    type="text"
                    placeholder="e.g. Aram, Ranked, Normal"
                    className="control w-full min-w-0"
                    value={editForm.modesStr || ""}
                    onChange={(e) =>
                      setEditForm((prev) => ({
                        ...prev,
                        modesStr: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>
            )}

            <InlineError message={formError} />

            <div className="flex flex-wrap gap-2 justify-end pt-1">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setFormError("");
                  setEditingTag(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!trimmedTag || savingProfile}
                onClick={async () => {
                  if (!trimmedTag) {
                    setFormError("Game tag is required.");
                    return;
                  }
                  setSavingProfile(true);
                  setFormError("");
                  try {
                    const finalProfile = {
                      ...editForm.profile,
                      modes:
                        editForm.modesStr
                          ?.split(",")
                          .map((m) => m.trim())
                          .filter(Boolean) || [],
                    };
                    await SaveGameProfile(trimmedTag, finalProfile);
                    setGameProfiles((prev) => ({
                      ...prev,
                      [trimmedTag]: finalProfile,
                    }));
                    setEditingTag(null);
                  } catch (e: unknown) {
                    setFormError(toErrorMessage(e));
                  } finally {
                    setSavingProfile(false);
                  }
                }}
              >
                {savingProfile && (
                  <Loader2
                    size={14}
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none shrink-0"
                  />
                )}
                <span>{savingProfile ? "Saving..." : "Save"}</span>
              </button>
            </div>
          </div>
        )}

        <InlineError message={listError} />

        <div className="flex flex-col gap-2">
          {Object.entries(gameProfiles).length === 0 ? (
            <div className="bg-elevated border border-border-subtle rounded-lg px-4 py-5 text-center">
              <p className="text-xs text-text-secondary leading-relaxed">
                No custom profiles. Games default to Singleplayer.
              </p>
            </div>
          ) : (
            Object.entries(gameProfiles).map(([tag, prof]) => (
              <div
                key={tag}
                className="flex flex-wrap items-start justify-between p-3 bg-elevated border border-border-subtle rounded-lg gap-3"
              >
                <div className="flex flex-col min-w-[min(100%,180px)] flex-1 gap-1">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold text-text-primary [overflow-wrap:anywhere]">
                      {tag}
                    </span>
                    <span
                      className={`shrink-0 text-xs font-medium px-2 py-0.5 rounded-sm border ${
                        prof.type === "multiplayer"
                          ? "bg-accent/15 text-accent border-border-accent"
                          : "bg-info/15 text-info border-info/30"
                      }`}
                    >
                      {prof.type === "multiplayer"
                        ? "Multiplayer"
                        : "Singleplayer"}
                    </span>
                  </div>
                  <span className="text-xs text-text-secondary [overflow-wrap:anywhere] font-mono">
                    {prof.type === "multiplayer"
                      ? `Template: ${prof.titleTemplate}`
                      : "Singleplayer Mode"}
                  </span>
                  {prof.modes && prof.modes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span className="text-xs text-text-muted">Modes:</span>
                      {prof.modes.map((mode) => (
                        <span
                          key={mode}
                          className="text-xs px-2 py-0.5 rounded-sm bg-base border border-border-subtle text-text-secondary break-words"
                        >
                          {mode}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {deleteConfirmTag === tag ? (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="text-xs text-destructive font-medium">
                      Delete?
                    </span>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={deletingTag === tag}
                      onClick={async () => {
                        setDeletingTag(tag);
                        setListError("");
                        try {
                          await DeleteGameProfile(tag);
                          setGameProfiles((prev) => {
                            const next = { ...prev };
                            delete next[tag];
                            return next;
                          });
                          setDeleteConfirmTag(null);
                        } catch (e: unknown) {
                          setListError(toErrorMessage(e));
                        } finally {
                          setDeletingTag(null);
                        }
                      }}
                    >
                      {deletingTag === tag && (
                        <Loader2
                          size={14}
                          aria-hidden="true"
                          className="animate-spin motion-reduce:animate-none shrink-0"
                        />
                      )}
                      <span>Confirm</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={deletingTag === tag}
                      onClick={() => setDeleteConfirmTag(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 shrink-0">
                    <Tooltip label={`Edit ${tag}`}>
                      <button
                        type="button"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md text-text-muted hover:bg-card hover:text-text-primary cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={`Edit profile for ${tag}`}
                        onClick={() => {
                          setFormError("");
                          setListError("");
                          setEditingTag(tag);
                          setEditForm({
                            tag,
                            profile: prof,
                            modesStr: prof.modes?.join(", ") || "",
                          });
                        }}
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                    </Tooltip>
                    <Tooltip label={`Delete ${tag}`}>
                      <button
                        type="button"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md text-text-muted hover:bg-destructive/15 hover:text-destructive cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={`Delete profile for ${tag}`}
                        onClick={() => {
                          setListError("");
                          setDeleteConfirmTag(tag);
                        }}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </Tooltip>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </>
  );
}
