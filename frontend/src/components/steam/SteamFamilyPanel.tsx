import React, { useState, useEffect, useCallback, useId } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Pencil,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { backend } from "../../../wailsjs/go/models";
import {
  GetSteamFamilyMembers,
  UpsertSteamFamilyMember,
  RemoveSteamFamilyMember,
  SyncSteamFamilyMember,
  GetSteamOwnCatalogState,
  SyncSteamOwnCatalog,
} from "../../../wailsjs/go/backend/App";
import { Tooltip } from "../ui/Tooltip";

export interface SteamFamilyPanelProps {
  readonly onCatalogChanged: () => Promise<void>;
}

type LoadState =
  | { status: "loading"; members: readonly backend.SteamFamilyMember[]; error: null }
  | { status: "ready"; members: readonly backend.SteamFamilyMember[]; error: string | null }
  | { status: "error"; members: readonly backend.SteamFamilyMember[]; error: string };

interface StatusBadgeInfo {
  readonly label: string;
  readonly className: string;
  readonly Icon: typeof CheckCircle2;
}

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

function getStatusBadgeProps(syncStatus: string): StatusBadgeInfo {
  switch (syncStatus) {
    case "ok":
      return {
        label: "Synced",
        className: "bg-success/15 text-success border-success/30",
        Icon: CheckCircle2,
      };
    case "unavailable":
      return {
        label: "Private or unavailable",
        className: "bg-warning/15 text-warning border-warning/30",
        Icon: ShieldAlert,
      };
    case "error":
      return {
        label: "Sync failed",
        className: "bg-destructive/15 text-destructive border-destructive/30",
        Icon: AlertCircle,
      };
    default:
      return {
        label: "Not synced",
        className: "bg-elevated text-text-muted border-border-subtle",
        Icon: Clock,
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
      className="rounded-lg border border-border-subtle bg-surface p-4 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold tracking-tight text-text-primary">
            Family Library Profiles
          </h3>
          <p className="text-xs text-text-muted mt-0.5 leading-relaxed">
            Register public Steam profiles to include shared family games in your catalog.
            Only public library data is fetched; your Steam Family group is not modified.
          </p>
        </div>

        <Tooltip label="Sync your own ownership and all configured family profiles">
          <button
            type="button"
            onClick={handleSyncAll}
            disabled={
              isBusy ||
              loadState.status !== "ready" ||
              (loadState.members.length === 0 && !selfState?.steamId)
            }
            data-testid="family-sync-all-btn"
            className="btn btn-secondary btn-sm shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 shrink-0 ${isSyncingAll ? "animate-spin motion-reduce:animate-none" : ""}`}
              aria-hidden="true"
            />
            <span>{isSyncingAll ? "Syncing all..." : "Sync all"}</span>
          </button>
        </Tooltip>
      </div>

      {showPartialCoverage && (
        <div
          data-testid="family-partial-coverage-notice"
          className="flex items-start gap-2 rounded-sm border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="leading-relaxed">
            Partial ownership coverage: some profiles succeeded while others are pending or failed.
          </span>
        </div>
      )}

      {selfState && selfBadge && (
        <div
          data-testid="family-self-ownership-card"
          className="rounded-md border border-border-subtle bg-elevated/40 p-3 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-text-primary">
                  Your Steam ownership (Self)
                </span>
                <span
                  data-testid="family-self-status"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs font-medium border ${selfBadge.className}`}
                >
                  <selfBadge.Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{selfBadge.label}</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-text-muted tabular-nums">
                <span className="font-mono break-all">
                  {selfState.steamId || "SteamID not configured"}
                </span>
                <span aria-hidden="true">-</span>
                <span>Last sync: {formatLastSync(selfState.lastSuccessAt)}</span>
              </div>
            </div>

            <Tooltip label="Refresh your own Steam ownership snapshot">
              <button
                type="button"
                onClick={() => void handleSyncSelf()}
                disabled={isBusy}
                data-testid="family-self-sync-btn"
                className="btn btn-secondary btn-sm shrink-0"
              >
                <RefreshCw
                  className={`h-4 w-4 shrink-0 ${isSyncingSelf ? "animate-spin motion-reduce:animate-none" : ""}`}
                  aria-hidden="true"
                />
                <span>
                  {isSyncingSelf
                    ? "Syncing..."
                    : selfState.syncStatus === "error" || selfState.syncStatus === "unavailable"
                      ? "Retry"
                      : "Sync"}
                </span>
              </button>
            </Tooltip>
          </div>

          {(selfSyncError || selfState.lastError) && (
            <p
              role="alert"
              data-testid="family-self-error"
              className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm px-2.5 py-1.5"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="min-w-0 break-words">{selfSyncError || selfState.lastError}</span>
            </p>
          )}
        </div>
      )}

      {/* Add profile form */}
      <form
        onSubmit={handleAddMember}
        className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end p-3 rounded-md bg-elevated/40 border border-border-subtle"
      >
        <div className="sm:col-span-5 space-y-1 min-w-0">
          <label
            htmlFor={steamIdFieldId}
            className="block text-xs font-medium text-text-secondary"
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
            className="control w-full"
          />
        </div>

        <div className="sm:col-span-4 space-y-1 min-w-0">
          <label
            htmlFor={aliasFieldId}
            className="block text-xs font-medium text-text-secondary"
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
            className="control w-full"
          />
        </div>

        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={isBusy}
            data-testid="family-add-btn"
            className="btn btn-primary w-full"
          >
            <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isSubmitting ? "Adding..." : "Add profile"}</span>
          </button>
        </div>

        {formError && (
          <div
            role="alert"
            data-testid="family-form-error"
            className="sm:col-span-12 flex items-start gap-2 text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm px-2.5 py-1.5"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="min-w-0 break-words">{formError}</span>
          </div>
        )}
      </form>

      {/* Member list states */}
      {loadState.status === "loading" && loadState.members.length === 0 && (
        <div className="space-y-2" aria-label="Loading family profiles">
          {[0, 1].map((row) => (
            <div
              key={row}
              className="flex items-center justify-between gap-3 rounded-md bg-elevated/40 border border-border-subtle p-3 animate-pulse motion-reduce:animate-none"
            >
              <div className="space-y-2 flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <div className="h-3.5 w-28 rounded-sm bg-card" />
                  <div className="h-5 w-20 rounded-sm bg-card" />
                </div>
                <div className="h-3 w-48 max-w-full rounded-sm bg-card" />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="h-7 w-16 rounded-sm bg-card" />
                <div className="h-7 w-20 rounded-sm bg-card" />
                <div className="h-7 w-20 rounded-sm bg-card" />
              </div>
            </div>
          ))}
        </div>
      )}

      {loadState.status === "error" && (
        <div
          role="alert"
          data-testid="family-load-error"
          className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-md bg-destructive/10 border border-destructive/30 text-xs text-destructive"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="break-words">{loadState.error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadMembers()}
            className="btn btn-danger btn-sm shrink-0"
          >
            <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {loadState.status === "ready" && loadState.error && (
        <div
          role="alert"
          data-testid="family-action-error"
          className="flex items-start gap-2 p-2.5 rounded-sm bg-destructive/10 border border-destructive/30 text-xs text-destructive"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="min-w-0 break-words">{loadState.error}</span>
        </div>
      )}

      {loadState.status === "ready" && loadState.members.length === 0 && (
        <div
          data-testid="family-empty-state"
          className="flex flex-col items-center justify-center p-6 text-center rounded-md border border-dashed border-border-subtle bg-elevated/30 space-y-1.5"
        >
          <Users className="h-6 w-6 text-text-muted" aria-hidden="true" />
          <p className="text-xs font-medium text-text-primary">
            No family profiles configured yet
          </p>
          <p className="text-xs text-text-muted max-w-md leading-relaxed">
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
            const displayLabel = member.alias.trim() || member.steamId || "Unnamed profile";

            return (
              <li
                key={member.steamId}
                data-testid={`family-member-${member.steamId}`}
                className="rounded-md border border-border-subtle bg-elevated/40 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editAliasDraft}
                          onChange={(e) => setEditAliasDraft(e.target.value)}
                          disabled={isRowRenaming}
                          aria-label={`Rename ${displayLabel}`}
                          data-testid={`family-edit-input-${member.steamId}`}
                          className="control-sm min-w-0 flex-1 sm:flex-none sm:w-56"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveRename(member.steamId)}
                          disabled={isRowRenaming}
                          data-testid={`family-edit-save-${member.steamId}`}
                          className="btn btn-primary btn-sm shrink-0"
                        >
                          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{isRowRenaming ? "Saving..." : "Save"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={cancelEditing}
                          disabled={isRowRenaming}
                          data-testid={`family-edit-cancel-${member.steamId}`}
                          className="btn btn-ghost btn-sm shrink-0"
                        >
                          <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className="text-xs font-semibold text-text-primary truncate max-w-full"
                          title={displayLabel}
                        >
                          {displayLabel}
                        </span>
                        <span
                          data-testid={`family-status-${member.steamId}`}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs font-medium border shrink-0 ${badge.className}`}
                        >
                          <badge.Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{badge.label}</span>
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-text-muted tabular-nums">
                      <span className="font-mono break-all">{member.steamId}</span>
                      <span aria-hidden="true">-</span>
                      <span>Last sync: {formatLastSync(member.lastSuccessAt)}</span>
                    </div>
                  </div>

                  {!isEditing && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <Tooltip label={`Sync games for ${displayLabel}`}>
                        <button
                          type="button"
                          onClick={() => void handleSyncOne(member.steamId)}
                          disabled={isBusy}
                          data-testid={`family-sync-${member.steamId}`}
                          className="btn btn-secondary btn-sm"
                        >
                          <RefreshCw
                            className={`h-4 w-4 shrink-0 ${isRowSyncing ? "animate-spin motion-reduce:animate-none" : ""}`}
                            aria-hidden="true"
                          />
                          <span>{isRowSyncing ? "Syncing..." : "Sync"}</span>
                        </button>
                      </Tooltip>
                      <Tooltip label={`Edit display name for ${displayLabel}`}>
                        <button
                          type="button"
                          onClick={() => startEditing(member)}
                          disabled={isBusy}
                          data-testid={`family-rename-${member.steamId}`}
                          className="btn btn-ghost btn-sm"
                        >
                          <Pencil className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Rename</span>
                        </button>
                      </Tooltip>
                      <Tooltip label={`Remove ${displayLabel} from family profiles`}>
                        <button
                          type="button"
                          onClick={() => void handleRemoveMember(member.steamId)}
                          disabled={isBusy}
                          data-testid={`family-remove-${member.steamId}`}
                          className="btn btn-danger btn-sm"
                        >
                          <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{isRowRemoving ? "Removing..." : "Remove"}</span>
                        </button>
                      </Tooltip>
                    </div>
                  )}
                </div>

                {isEditing && editError && (
                  <div
                    role="alert"
                    data-testid={`family-edit-error-${member.steamId}`}
                    className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm px-2.5 py-1.5"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="min-w-0 break-words">{editError}</span>
                  </div>
                )}

                {member.syncStatus === "unavailable" && (
                  <p
                    data-testid={`family-private-msg-${member.steamId}`}
                    className="flex items-start gap-2 text-xs text-warning bg-warning/10 border border-warning/30 rounded-sm px-2.5 py-1.5"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="min-w-0 break-words leading-relaxed">
                      Library is private or unavailable via Steam Web API. Any previously synced games remain preserved.
                      {rowError ? ` (${rowError})` : ""}
                    </span>
                  </p>
                )}

                {member.syncStatus !== "unavailable" && rowError && (
                  <p
                    role="alert"
                    data-testid={`family-member-error-${member.steamId}`}
                    className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm px-2.5 py-1.5"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="min-w-0 break-words">{rowError}</span>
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
