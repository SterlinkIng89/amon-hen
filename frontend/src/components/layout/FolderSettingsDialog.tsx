import { useState, useEffect } from "react";
import {
  AlertCircle,
  Check,
  Folder,
  HardDriveDownload,
  Trash2,
  X,
} from "lucide-react";
import {
  GetBackupFolder,
  GetFolderSettings,
  RunFolderBackup,
  SaveFolderSettings,
} from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { backend } from "../../../wailsjs/go/models";
import { BackupRunResult } from "../../types";
import { Tooltip } from "../ui/Tooltip";

interface BackupProgressPayload {
  readonly current: number;
  readonly total: number;
  readonly copied: number;
  readonly skipped: number;
  readonly failed: number;
}

type BackupRunState =
  | { status: "idle" }
  | { status: "running"; progress: BackupProgressPayload | null }
  | { status: "done"; result: BackupRunResult }
  | { status: "error"; message: string };

function parseBackupProgress(payload: unknown): BackupProgressPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.current !== "number" || typeof record.total !== "number") {
    return null;
  }
  return {
    current: record.current,
    total: record.total,
    copied: typeof record.copied === "number" ? record.copied : 0,
    skipped: typeof record.skipped === "number" ? record.skipped : 0,
    failed: typeof record.failed === "number" ? record.failed : 0,
  };
}

function isBackupRunResult(payload: unknown): payload is BackupRunResult {
  if (!payload || typeof payload !== "object") return false;
  const record = payload as Record<string, unknown>;
  return (
    typeof record.copiedCount === "number" &&
    typeof record.skippedCount === "number" &&
    typeof record.failedCount === "number"
  );
}

interface FolderSettingsProps {
  folder: string;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  onSave?: (folder: string, settings: backend.FolderConfig) => void;
  onRemoveFolder?: (folder: string) => void;
}

export default function FolderSettingsDialog({
  folder,
  open,
  onClose,
  onSaved,
  onRemoveFolder,
}: FolderSettingsProps) {
  const [recursive, setRecursive] = useState(false);
  const [maxDur, setMaxDur] = useState<number | "">("");
  const [autoBackup, setAutoBackup] = useState(false);
  const [backupFolderConfigured, setBackupFolderConfigured] = useState(false);
  const [backupRunState, setBackupRunState] = useState<BackupRunState>({ status: "idle" });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmDelete(false);
      setBackupRunState({ status: "idle" });
      return;
    }
    let cancelled = false;
    Promise.all([GetFolderSettings(folder), GetBackupFolder()])
      .then(([cfg, dir]) => {
        if (cancelled) return;
        setRecursive(cfg.recursive || false);
        setMaxDur(cfg.max_duration_secs > 0 ? cfg.max_duration_secs : "");
        setAutoBackup(Boolean(cfg.auto_backup));
        setBackupFolderConfigured(Boolean(dir && dir.trim().length > 0));
      })
      .catch(console.error);

    return () => {
      cancelled = true;
    };
  }, [open, folder]);

  useEffect(() => {
    if (!open) return;
    const unsubProgress = EventsOn("backup:progress", (payload: unknown) => {
      const progress = parseBackupProgress(payload);
      if (!progress) return;
      setBackupRunState((prev) =>
        prev.status === "running" ? { status: "running", progress } : prev
      );
    });
    const unsubDone = EventsOn("backup:done", (payload: unknown) => {
      if (!isBackupRunResult(payload)) return;
      setBackupRunState((prev) =>
        prev.status === "running" ? { status: "done", result: payload } : prev
      );
    });
    return () => {
      unsubProgress();
      unsubDone();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const isMaxDurInvalid = typeof maxDur === "number" && maxDur < 0;

  const handleSave = async () => {
    if (isMaxDurInvalid) return;
    setSaving(true);
    try {
      const dur = typeof maxDur === "number" ? maxDur : 0;
      await SaveFolderSettings(
        folder,
        backend.FolderConfig.createFrom({
          recursive,
          max_duration_secs: dur,
          auto_backup: autoBackup,
        })
      );
      onSaved();
    } catch (e) {
      console.error(e);
    } finally {
      setSaving(false);
      onClose();
    }
  };

  const handleBackupNow = async () => {
    if (!backupFolderConfigured || backupRunState.status === "running") return;
    setBackupRunState({ status: "running", progress: null });
    try {
      const result = await RunFolderBackup(folder);
      setBackupRunState({ status: "done", result });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Backup failed";
      setBackupRunState({ status: "error", message });
    }
  };

  // Convert seconds to mm:ss for display
  const formatSecs = (s: number) => {
    if (s <= 0) return "No limit";
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 animate-fadeIn motion-reduce:animate-none">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="folder-settings-title"
        className="bg-surface border border-border-subtle rounded-xl shadow-sm w-full max-w-md max-h-full flex flex-col overflow-hidden animate-slideUp motion-reduce:animate-none"
      >
        {/* Header */}
        <header className="px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-3 bg-elevated shrink-0">
          <h2
            id="folder-settings-title"
            className="text-sm font-semibold text-text-primary leading-tight"
          >
            Folder Settings
          </h2>
          <Tooltip label="Close folder settings">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close folder settings"
              className="btn btn-ghost btn-sm !w-8 !h-8 !p-0"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </Tooltip>
        </header>

        {/* Content */}
        <div
          tabIndex={0}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-5 flex flex-col gap-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div
            className="flex items-center gap-2 text-xs text-text-secondary bg-base px-3 py-2 rounded-md font-mono border border-border-subtle min-w-0"
            title={folder}
          >
            <Folder
              size={14}
              aria-hidden="true"
              className="text-text-secondary shrink-0"
            />
            <span className="truncate">{folder}</span>
          </div>

          <label className="flex items-start gap-3 cursor-pointer group">
            <div className="relative flex items-center justify-center mt-0.5 shrink-0">
              <input
                type="checkbox"
                className="peer sr-only"
                checked={recursive}
                onChange={(e) => setRecursive(e.target.checked)}
              />
              <div className="w-4 h-4 border border-border-medium rounded bg-elevated peer-checked:bg-accent peer-checked:border-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-surface transition-colors duration-150 motion-reduce:transition-none" />
              <Check
                size={12}
                strokeWidth={3}
                aria-hidden="true"
                className="absolute text-accent-foreground pointer-events-none opacity-0 peer-checked:opacity-100 transition-opacity duration-150 motion-reduce:transition-none"
              />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-medium text-text-primary group-hover:text-accent transition-colors duration-150 motion-reduce:transition-none">
                Include Subfolders (Recursive)
              </span>
              <span className="text-xs text-text-secondary mt-0.5">
                Scan all directories inside this folder
              </span>
            </div>
          </label>

          <div className="flex flex-col gap-2">
            <label
              htmlFor="folder-max-duration"
              className="text-xs font-medium text-text-primary flex flex-col"
            >
              Max video duration (seconds)
              <span
                id="folder-max-duration-help"
                className="text-xs text-text-secondary font-normal mt-0.5"
              >
                Leave blank or 0 for no limit. Useful for "Clips" folders.
              </span>
            </label>
            <div className="flex items-center gap-2">
              <input
                id="folder-max-duration"
                type="number"
                min="0"
                aria-describedby="folder-max-duration-help"
                aria-invalid={isMaxDurInvalid || undefined}
                value={maxDur}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "") {
                    setMaxDur("");
                    return;
                  }
                  const parsed = parseInt(raw, 10);
                  setMaxDur(Number.isNaN(parsed) ? "" : parsed);
                }}
                placeholder="e.g. 90 for 1m30s"
                className="control flex-1 min-w-0 tabular-nums"
              />
              <div className="h-8 inline-flex items-center justify-center text-xs font-mono tabular-nums text-accent bg-accent/15 px-2.5 rounded-md border border-border-accent min-w-[72px] shrink-0">
                {formatSecs(typeof maxDur === "number" ? maxDur : 0)}
              </div>
            </div>
            {isMaxDurInvalid && (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-xs text-destructive"
              >
                <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
                <span>Duration must be 0 or greater.</span>
              </p>
            )}
          </div>

          <div className="border-t border-border-subtle pt-4 flex flex-col gap-3">
            <label
              className={`flex items-start gap-3 group ${
                backupFolderConfigured ? "cursor-pointer" : "cursor-not-allowed opacity-60"
              }`}
            >
              <div className="relative flex items-center justify-center mt-0.5 shrink-0">
                <input
                  type="checkbox"
                  data-testid="folder-auto-backup-toggle"
                  className="peer sr-only"
                  checked={autoBackup}
                  disabled={!backupFolderConfigured}
                  onChange={(e) => setAutoBackup(e.target.checked)}
                />
                <div className="w-4 h-4 border border-border-medium rounded bg-elevated peer-checked:bg-accent peer-checked:border-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-surface transition-colors duration-150 motion-reduce:transition-none" />
                <Check
                  size={12}
                  strokeWidth={3}
                  aria-hidden="true"
                  className="absolute text-accent-foreground pointer-events-none opacity-0 peer-checked:opacity-100 transition-opacity duration-150 motion-reduce:transition-none"
                />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-medium text-text-primary group-hover:text-accent transition-colors duration-150 motion-reduce:transition-none">
                  Auto-backup this folder
                </span>
                <span className="text-xs text-text-secondary mt-0.5 leading-relaxed">
                  {backupFolderConfigured
                    ? "Only videos in this selected folder are backed up; other folders are untouched."
                    : "Configure a global backup destination folder in General Settings first."}
                </span>
              </div>
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                data-testid="folder-backup-now-btn"
                onClick={() => void handleBackupNow()}
                disabled={!backupFolderConfigured || backupRunState.status === "running"}
                className="btn btn-secondary btn-sm"
              >
                <HardDriveDownload size={14} aria-hidden="true" />
                <span>
                  {backupRunState.status === "running" ? "Backing up..." : "Back up now"}
                </span>
              </button>
              {backupRunState.status === "running" && backupRunState.progress && (
                <span
                  data-testid="folder-backup-progress"
                  className="text-xs text-text-secondary tabular-nums"
                >
                  {backupRunState.progress.current}/{backupRunState.progress.total} files
                </span>
              )}
              {backupRunState.status === "done" && (
                <span
                  data-testid="folder-backup-result"
                  className="text-xs text-success tabular-nums"
                >
                  Copied {backupRunState.result.copiedCount}, skipped{" "}
                  {backupRunState.result.skippedCount}
                  {backupRunState.result.failedCount > 0
                    ? `, failed ${backupRunState.result.failedCount}`
                    : ""}
                </span>
              )}
              {backupRunState.status === "error" && (
                <span
                  data-testid="folder-backup-error"
                  role="alert"
                  className="inline-flex items-center gap-1.5 text-xs text-destructive min-w-0"
                >
                  <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
                  <span className="min-w-0 break-words">{backupRunState.message}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="px-5 py-3.5 bg-elevated border-t border-border-subtle flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center">
            {onRemoveFolder &&
              (confirmDelete ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-destructive">
                    Are you sure?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onRemoveFolder(folder);
                      onClose();
                    }}
                    className="btn btn-danger btn-sm"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="btn btn-ghost btn-sm"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="btn btn-danger btn-sm"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>Remove Folder</span>
                </button>
              ))}
          </div>
          <div className="flex items-center justify-end gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="btn btn-ghost"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || isMaxDurInvalid}
              className="btn btn-primary min-w-[76px]"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
