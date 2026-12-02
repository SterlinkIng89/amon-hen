import React, { useState, useEffect, useCallback, useId } from "react";
import { backend } from "../../../wailsjs/go/models";
import {
  GetSteamFamilyMembers,
  UpsertSteamFamilyMember,
  RemoveSteamFamilyMember,
  SyncSteamFamilyMember,
  GetSteamOwnCatalogState,
  SyncSteamOwnCatalog,
} from "../../../wailsjs/go/backend/App";

export interface SteamFamilyPanelProps {
  readonly onCatalogChanged: () => Promise<void>;
}

type LoadState =
  | { status: "loading"; members: readonly backend.SteamFamilyMember[]; error: null }
  | { status: "ready"; members: readonly backend.SteamFamilyMember[]; error: string | null }
  | { status: "error"; members: readonly backend.SteamFamilyMember[]; error: string };

function formatLastSync(timestampSec: number): string {
  if (!timestampSec || timestampSec <= 0) {
    return "Never synced";
  }
  const date = new Date(timestampSec * 1000);
  if (Number.isNaN(date.getTime())) {
    return "Never synced";
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getStatusBadgeProps(syncStatus: string): { label: string; className: string } {
  switch (syncStatus) {
    case "ok":
      return {
        label: "Synced",
        className: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      };
    case "unavailable":
      return {
        label: "Private or unavailable",
        className: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      };
    case "error":
      return {
        label: "Sync failed",
        className: "bg-red-500/15 text-red-300 border-red-500/30",
      };
    default:
      return {
        label: "Not synced",
        className: "bg-surface text-text-muted border-border-subtle",
      };
  }
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return fallback;
}

export function SteamFamilyPanel({ onCatalogChanged }: SteamFamilyPanelProps): React.JSX.Element {
  const [loadState, setLoadState] = useState<LoadState>({
    status: "loading",
    members: [],
    error: null,
  });

  const [steamIdInput, setSteamIdInput] = useState("");
  const [aliasInput, setAliasInput] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [editingSteamId, setEditingSteamId] = useState<string | null>(null);
  const [editAliasDraft, setEditAliasDraft] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const [activeMemberOp, setActiveMemberOp] = useState<{
    steamId: string;
    kind: "sync" | "remove" | "rename";
  } | null>(null);
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncErrors, setSyncErrors] = useState<Record<string, string>>({});

  const [selfState, setSelfState] = useState<backend.SteamOwnCatalogState | null>(null);
  const [isSyncingSelf, setIsSyncingSelf] = useState(false);
  const [selfSyncError, setSelfSyncError] = useState<string | null>(null);

  const steamIdFieldId = useId();
  const aliasFieldId = useId();

  const loadMembers = useCallback(async () => {
    setLoadState((prev) => ({
      status: "loading",
      members: prev.members,
      error: null,
    }));
    try {
      const [items, ownState] = await Promise.all([
        GetSteamFamilyMembers(),
        GetSteamOwnCatalogState().catch(() => null),
      ]);
      setSelfState(ownState);
      setLoadState({
        status: "ready",
        members: items ?? [],
        error: null,
      });
    } catch (err) {
      setLoadState({
        status: "error",
        members: [],
        error: getErrorMessage(err, "Failed to load family profiles."),
      });
    }
  }, []);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const isBusy = isSubmitting || isSyncingAll || isSyncingSelf || activeMemberOp !== null;

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    const trimmedId = steamIdInput.trim();
    const trimmedAlias = aliasInput.trim();
    if (!trimmedId || !trimmedAlias) {
      setFormError("SteamID (or profile URL) and display name are required.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    try {
      await UpsertSteamFamilyMember(trimmedId, trimmedAlias);
      setSteamIdInput("");
      setAliasInput("");
      await loadMembers();
      await onCatalogChanged();
    } catch (err) {
      setFormError(getErrorMessage(err, "Failed to add family profile."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const startEditing = (member: backend.SteamFamilyMember) => {
    if (isBusy) return;
    setEditingSteamId(member.steamId);
    setEditAliasDraft(member.alias);
    setEditError(null);
  };

  const cancelEditing = () => {
    if (activeMemberOp?.kind === "rename") return;
    setEditingSteamId(null);
    setEditAliasDraft("");
    setEditError(null);
  };

  const handleSaveRename = async (steamId: string) => {
    if (isBusy) return;
    const trimmedAlias = editAliasDraft.trim();
    if (!trimmedAlias) {
      setEditError("Display name cannot be empty.");
      return;
    }

    setActiveMemberOp({ steamId, kind: "rename" });
    setEditError(null);
    try {
      await UpsertSteamFamilyMember(steamId, trimmedAlias);
      setEditingSteamId(null);
      setEditAliasDraft("");
      await loadMembers();
      await onCatalogChanged();
    } catch (err) {
      setEditError(getErrorMessage(err, "Failed to rename family profile."));
    } finally {
      setActiveMemberOp(null);
    }
  };

  const handleRemoveMember = async (steamId: string) => {
    if (isBusy) return;
    setActiveMemberOp({ steamId, kind: "remove" });
    setLoadState((prev) =>
      prev.status === "ready" ? { ...prev, error: null } : prev,
    );
    try {
      await RemoveSteamFamilyMember(steamId);
      setSyncErrors((prev) => {
        const next = { ...prev };
        delete next[steamId];
        return next;
      });
      if (editingSteamId === steamId) {
        setEditingSteamId(null);
        setEditAliasDraft("");
        setEditError(null);
      }
      await loadMembers();
      await onCatalogChanged();
    } catch (err) {
      setLoadState((prev) =>
        prev.status === "ready"
          ? { ...prev, error: getErrorMessage(err, "Failed to remove family profile.") }
          : prev,
      );
    } finally {
      setActiveMemberOp(null);
    }
  };

  const applySyncedMember = (updated: backend.SteamFamilyMember) => {
    setLoadState((prev) => {
      if (prev.status !== "ready") return prev;
      return {
        ...prev,
        members: prev.members.map((m) => (m.steamId === updated.steamId ? updated : m)),
      };
    });
  };

  const syncMemberAndUpdate = async (steamId: string): Promise<boolean> => {
    setActiveMemberOp({ steamId, kind: "sync" });
    setSyncErrors((prev) => {
      const next = { ...prev };
      delete next[steamId];
      return next;
    });
    try {
      const updated = await SyncSteamFamilyMember(steamId);
      applySyncedMember(updated);
      return updated.syncStatus === "ok";
    } catch (err) {
      setSyncErrors((prev) => ({
        ...prev,
        [steamId]: getErrorMessage(err, "Sync failed."),
      }));
      return false;
    }
  };

  const handleSyncOne = async (steamId: string) => {
    if (isBusy) return;
    try {
      const ok = await syncMemberAndUpdate(steamId);
      if (ok) {
        await onCatalogChanged();
      }
    } finally {
      setActiveMemberOp(null);
    }
  };

  const syncSelfAndUpdate = async (): Promise<boolean> => {
    setIsSyncingSelf(true);
    setSelfSyncError(null);
    let ok = false;
    try {
      await SyncSteamOwnCatalog();
      ok = true;
    } catch (err) {
      setSelfSyncError(getErrorMessage(err, "Self ownership sync failed."));
    } finally {
      const updated = await GetSteamOwnCatalogState().catch(() => null);
      if (updated) {
        setSelfState(updated);
      }
      setIsSyncingSelf(false);
    }
    return ok;
  };

  const handleSyncSelf = async () => {
    if (isBusy) return;
    const ok = await syncSelfAndUpdate();
    if (ok) {
      await onCatalogChanged();
    }
  };

  const handleSyncAll = async () => {
    if (isBusy || loadState.status !== "ready") {
      return;
    }
    if (loadState.members.length === 0 && !selfState?.steamId) {
      return;
    }

    const targets = [...loadState.members];
    setIsSyncingAll(true);
    setSyncErrors({});

    let anyCatalogUpdate = false;
    try {
      const selfOk = await syncSelfAndUpdate();
      if (selfOk) {
        anyCatalogUpdate = true;
      }

      for (const member of targets) {
        const ok = await syncMemberAndUpdate(member.steamId);
        if (ok) {
          anyCatalogUpdate = true;
        }
      }
    } finally {
      setActiveMemberOp(null);
      setIsSyncingAll(false);
    }

    if (anyCatalogUpdate) {
      await onCatalogChanged();
    }
  };

  const hasAnySyncedSource =
    selfState?.syncStatus === "ok" ||
    loadState.members.some((m) => m.syncStatus === "ok");
  const hasAnyUnsyncedOrFailedSource =
    (selfState !== null && selfState.syncStatus !== "ok") ||
    loadState.members.some((m) => m.syncStatus !== "ok");
  const showPartialCoverage = hasAnySyncedSource && hasAnyUnsyncedOrFailedSource;
  const selfBadge = selfState ? getStatusBadgeProps(selfState.syncStatus) : null;

  return (
    <section
      aria-label="Family Steam profiles"
      className="rounded-xl border border-border-subtle bg-surface p-4 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-text-primary">
            Family Library Profiles
          </h3>
          <p className="text-xs text-text-muted mt-0.5 leading-relaxed">
            Register public Steam profiles to include shared family games in your catalog.
            Only public library data is fetched; your Steam Family group is not modified.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSyncAll}
          disabled={
            isBusy ||
            loadState.status !== "ready" ||
            (loadState.members.length === 0 && !selfState?.steamId)
          }
          data-testid="family-sync-all-btn"
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-elevated text-text-primary border border-border-subtle hover:bg-surface transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:pointer-events-none"
        >
          {isSyncingAll ? "Syncing all..." : "Sync all"}
        </button>
      </div>

      {showPartialCoverage && (
        <div
          data-testid="family-partial-coverage-notice"
          className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
        >
          Partial ownership coverage: some profiles succeeded while others are pending or failed.
        </div>
      )}

      {selfState && (
        <div
          data-testid="family-self-ownership-card"
          className="rounded-lg border border-border-subtle bg-elevated/30 p-3 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-text-primary">
                  Your Steam ownership (Self)
                </span>
                {selfBadge && (
                  <span
                    data-testid="family-self-status"
                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border ${selfBadge.className}`}
                  >
                    {selfBadge.label}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-text-muted tabular-nums">
                <span className="font-mono">
                  {selfState.steamId || "SteamID not configured"}
                </span>
                <span>Last sync: {formatLastSync(selfState.lastSuccessAt)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleSyncSelf()}
              disabled={isBusy}
              data-testid="family-self-sync-btn"
              className="px-2.5 py-1 rounded text-[11px] font-medium bg-surface text-text-primary border border-border-subtle hover:bg-elevated transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
            >
              {isSyncingSelf
                ? "Syncing..."
                : selfState.syncStatus === "error" || selfState.syncStatus === "unavailable"
                  ? "Retry"
                  : "Sync"}
            </button>
          </div>

          {(selfSyncError || selfState.lastError) && (
            <p
              role="alert"
              data-testid="family-self-error"
              className="text-[11px] text-red-400 bg-red-500/10 border border-red-500/20 rounded px-2 py-1"
            >
              {selfSyncError || selfState.lastError}
            </p>
          )}
        </div>
      )}

      {/* Add profile form */}
      <form
        onSubmit={handleAddMember}
        className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end p-3 rounded-lg bg-elevated/40 border border-border-subtle"
      >
        <div className="sm:col-span-5 space-y-1">
          <label
            htmlFor={steamIdFieldId}
            className="block text-[11px] font-medium text-text-secondary"
          >
            SteamID64 or profile URL
          </label>
          <input
            id={steamIdFieldId}
            type="text"
            value={steamIdInput}
            onChange={(e) => setSteamIdInput(e.target.value)}
            disabled={isBusy}
            placeholder="76561198... or steamcommunity.com/profiles/..."
            data-testid="family-steamid-input"
            className="w-full rounded-lg bg-surface border border-border-subtle px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          />
        </div>

        <div className="sm:col-span-4 space-y-1">
          <label
            htmlFor={aliasFieldId}
            className="block text-[11px] font-medium text-text-secondary"
          >
            Display name
          </label>
          <input
            id={aliasFieldId}
            type="text"
            value={aliasInput}
            onChange={(e) => setAliasInput(e.target.value)}
            disabled={isBusy}
            placeholder="e.g. Brother"
            data-testid="family-alias-input"
            className="w-full rounded-lg bg-surface border border-border-subtle px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          />
        </div>

        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={isBusy}
            data-testid="family-add-btn"
            className="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:opacity-90 transition-opacity cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:pointer-events-none"
          >
            {isSubmitting ? "Adding..." : "Add profile"}
          </button>
        </div>

        {formError && (
          <div
            role="alert"
            data-testid="family-form-error"
            className="sm:col-span-12 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-2.5 py-1.5"
          >
            {formError}
          </div>
        )}
      </form>

      {/* Member list states */}
      {loadState.status === "loading" && loadState.members.length === 0 && (
        <div className="space-y-2" aria-label="Loading family profiles">
          {[0, 1].map((row) => (
            <div
              key={row}
              className="h-14 rounded-lg bg-elevated/50 border border-border-subtle animate-pulse"
            />
          ))}
        </div>
      )}

      {loadState.status === "error" && (
        <div
          role="alert"
          data-testid="family-load-error"
          className="flex items-center justify-between gap-3 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300"
        >
          <span>{loadState.error}</span>
          <button
            type="button"
            onClick={() => void loadMembers()}
            className="px-2.5 py-1 rounded border border-red-500/30 hover:bg-red-500/15 transition-colors cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loadState.status === "ready" && loadState.error && (
        <div
          role="alert"
          data-testid="family-action-error"
          className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300"
        >
          {loadState.error}
        </div>
      )}

      {loadState.status === "ready" && loadState.members.length === 0 && (
        <div
          data-testid="family-empty-state"
          className="p-6 text-center rounded-lg border border-dashed border-border-subtle bg-elevated/20 space-y-1"
        >
          <p className="text-xs font-medium text-text-secondary">
            No family profiles configured yet
          </p>
          <p className="text-[11px] text-text-muted">
            Add up to 5 public Steam profiles above to include their games when rating or building tier lists.
          </p>
        </div>
      )}

      {loadState.members.length > 0 && (
        <ul className="space-y-2">
          {loadState.members.map((member) => {
            const isEditing = editingSteamId === member.steamId;
            const isRowSyncing =
              activeMemberOp?.steamId === member.steamId && activeMemberOp.kind === "sync";
            const isRowRemoving =
              activeMemberOp?.steamId === member.steamId && activeMemberOp.kind === "remove";
            const isRowRenaming =
              activeMemberOp?.steamId === member.steamId && activeMemberOp.kind === "rename";

            const badge = getStatusBadgeProps(member.syncStatus);
            const rowError = syncErrors[member.steamId] || member.lastError;

            return (
              <li
                key={member.steamId}
                data-testid={`family-member-${member.steamId}`}
                className="rounded-lg border border-border-subtle bg-elevated/30 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editAliasDraft}
                          onChange={(e) => setEditAliasDraft(e.target.value)}
                          disabled={isRowRenaming}
                          aria-label={`Rename ${member.alias}`}
                          data-testid={`family-edit-input-${member.steamId}`}
                          className="rounded bg-surface border border-border-subtle px-2 py-1 text-xs text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveRename(member.steamId)}
                          disabled={isRowRenaming}
                          data-testid={`family-edit-save-${member.steamId}`}
                          className="px-2 py-1 rounded text-[11px] font-medium bg-accent text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          {isRowRenaming ? "Saving..." : "Save"}
                        </button>
                        <button
                          type="button"
                          onClick={cancelEditing}
                          disabled={isRowRenaming}
                          data-testid={`family-edit-cancel-${member.steamId}`}
                          className="px-2 py-1 rounded text-[11px] font-medium border border-border-subtle text-text-secondary hover:bg-surface disabled:opacity-50 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-text-primary truncate">
                          {member.alias}
                        </span>
                        <span
                          data-testid={`family-status-${member.steamId}`}
                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-text-muted tabular-nums">
                      <span className="font-mono">{member.steamId}</span>
                      <span>Last sync: {formatLastSync(member.lastSuccessAt)}</span>
                    </div>
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleSyncOne(member.steamId)}
                        disabled={isBusy}
                        data-testid={`family-sync-${member.steamId}`}
                        className="px-2.5 py-1 rounded text-[11px] font-medium bg-surface text-text-primary border border-border-subtle hover:bg-elevated transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
                      >
                        {isRowSyncing ? "Syncing..." : "Sync"}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditing(member)}
                        disabled={isBusy}
                        data-testid={`family-rename-${member.steamId}`}
                        className="px-2.5 py-1 rounded text-[11px] font-medium text-text-secondary border border-border-subtle hover:bg-surface transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveMember(member.steamId)}
                        disabled={isBusy}
                        data-testid={`family-remove-${member.steamId}`}
                        className="px-2.5 py-1 rounded text-[11px] font-medium text-red-400 border border-red-500/20 hover:bg-red-500/10 transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
                      >
                        {isRowRemoving ? "Removing..." : "Remove"}
                      </button>
                    </div>
                  )}
                </div>

                {isEditing && editError && (
                  <div
                    role="alert"
                    data-testid={`family-edit-error-${member.steamId}`}
                    className="text-[11px] text-red-400 bg-red-500/10 border border-red-500/20 rounded px-2 py-1"
                  >
                    {editError}
                  </div>
                )}

                {member.syncStatus === "unavailable" && (
                  <p
                    data-testid={`family-private-msg-${member.steamId}`}
                    className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1"
                  >
                    Library is private or unavailable via Steam Web API. Any previously synced games remain preserved.
                    {rowError ? ` (${rowError})` : ""}
                  </p>
                )}

                {member.syncStatus !== "unavailable" && rowError && (
                  <p
                    role="alert"
                    data-testid={`family-member-error-${member.steamId}`}
                    className="text-[11px] text-red-400 bg-red-500/10 border border-red-500/20 rounded px-2 py-1"
                  >
                    {rowError}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
