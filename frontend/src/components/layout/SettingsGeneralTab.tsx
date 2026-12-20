import { useCallback, useEffect, useRef, useState } from "react";
import {
  SetAutoLaunch,
  SetWatchFolderEnabled,
  SetTitleSeparator,
  SetDefaultExportFolder,
  SetDefaultVideoDescription,
  SelectExportFolder,
  OpenFolderInExplorer,
  GetBackupStatus,
  SetBackupFolder,
  SelectBackupFolder,
} from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { BackupStatus, CARD_DENSITY_CLASSES, CardDensity } from "../../types";
import {
  useAppStore,
  STARTUP_PAGE_OPTIONS,
} from "../../store/useAppStore";
import { formatSize } from "../../utils/videoUtils";

export interface SettingsGeneralTabProps {
  readonly titleSeparator: string;
  readonly setTitleSeparator: (sep: string) => void;
  readonly autoLaunch: boolean;
  readonly setAutoLaunch: React.Dispatch<React.SetStateAction<boolean>>;
  readonly watchFolder: boolean;
  readonly setWatchFolder: React.Dispatch<React.SetStateAction<boolean>>;
  readonly defaultExportFolder: string;
  readonly setDefaultExportFolder: (folder: string) => void;
}

const PRESET_SEPARATORS = [" - ", " — ", " | ", " : "] as const;

function parseMinWidth(density: CardDensity): string {
  const match = CARD_DENSITY_CLASSES[density].match(/minmax\((\d+px),/);
  return match ? match[1] : "";
}

const DENSITY_OPTIONS: readonly {
  readonly value: CardDensity;
  readonly label: string;
  readonly minWidth: string;
}[] = [
  { value: "compact", label: "Compact", minWidth: parseMinWidth("compact") },
  { value: "default", label: "Comfortable", minWidth: parseMinWidth("default") },
  { value: "large", label: "Cinematic", minWidth: parseMinWidth("large") },
];

export function SettingsGeneralTab({
  titleSeparator,
  setTitleSeparator,
  autoLaunch,
  setAutoLaunch,
  watchFolder,
  setWatchFolder,
  defaultExportFolder,
  setDefaultExportFolder,
}: SettingsGeneralTabProps) {
  const {
    startupPage,
    setStartupPage,
    cardDensity,
    setCardDensity,
    defaultVideoPrivacy,
    setDefaultVideoPrivacy,
    defaultPlaylistPrivacy,
    setDefaultPlaylistPrivacy,
    defaultVideoDescription,
    setDefaultVideoDescription,
  } = useAppStore();

  const [customSepActive, setCustomSepActive] = useState(false);
  const [titleSepSaving, setTitleSepSaving] = useState(false);
  const [autoLaunchSaving, setAutoLaunchSaving] = useState(false);
  const [watchFolderSaving, setWatchFolderSaving] = useState(false);
  const [exportFolderSaving, setExportFolderSaving] = useState(false);
  const [backupFolder, setBackupFolder] = useState("");
  const [backupFolderSaving, setBackupFolderSaving] = useState(false);
  const [backupStatusState, setBackupStatusState] = useState<
    | { status: "loading" }
    | { status: "ready"; data: BackupStatus }
    | { status: "error"; message: string }
  >({ status: "loading" });
  const [descSaving, setDescSaving] = useState(false);
  const [descError, setDescError] = useState<string | null>(null);
  const descSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedDescRef = useRef<string>(defaultVideoDescription);
  const dirtyDescRef = useRef<boolean>(false);
  const latestDescRef = useRef<string>(defaultVideoDescription);

  useEffect(() => {
    latestDescRef.current = defaultVideoDescription;
    if (!dirtyDescRef.current) {
      lastSavedDescRef.current = defaultVideoDescription;
    }
  }, [defaultVideoDescription]);

  useEffect(() => {
    return () => {
      if (descSaveTimerRef.current) {
        clearTimeout(descSaveTimerRef.current);
        descSaveTimerRef.current = null;
        if (dirtyDescRef.current && latestDescRef.current !== lastSavedDescRef.current) {
          void SetDefaultVideoDescription(latestDescRef.current);
        }
      }
    };
  }, []);

  const loadBackupStatus = useCallback(async () => {
    try {
      const status = await GetBackupStatus();
      setBackupFolder(status.backupFolder ?? "");
      setBackupStatusState({ status: "ready", data: status });
    } catch (e) {
      console.error("Failed to load backup status", e);
      setBackupStatusState({
        status: "error",
        message: "Failed to load backup status",
      });
    }
  }, []);

  useEffect(() => {
    void loadBackupStatus();
    const unsub = EventsOn("backup:done", () => {
      void loadBackupStatus();
    });
    return () => {
      unsub();
    };
  }, [loadBackupStatus]);

  const persistBackupFolder = async (nextFolder: string) => {
    setBackupFolderSaving(true);
    try {
      await SetBackupFolder(nextFolder);
      await loadBackupStatus();
    } catch (e) {
      console.error("Failed to save backup folder", e);
    } finally {
      setBackupFolderSaving(false);
    }
  };

  const persistDefaultDescription = async (value: string) => {
    if (descSaveTimerRef.current) {
      clearTimeout(descSaveTimerRef.current);
      descSaveTimerRef.current = null;
    }
    if (value === lastSavedDescRef.current) {
      dirtyDescRef.current = false;
      return;
    }

    setDescSaving(true);
    setDescError(null);
    try {
      await SetDefaultVideoDescription(value);
      lastSavedDescRef.current = value;
      dirtyDescRef.current = false;
    } catch (e) {
      console.error("Failed to save default video description", e);
      setDescError("Failed to save description");
    } finally {
      setDescSaving(false);
    }
  };

  const matchedDensityIndex = DENSITY_OPTIONS.findIndex(
    (opt) => opt.value === cardDensity,
  );
  const activeDensityIndex = matchedDensityIndex >= 0 ? matchedDensityIndex : 1;
  const activeDensityOption = DENSITY_OPTIONS[activeDensityIndex];

  return (
    <>
      {/* Card 1: Appearance & Formatting */}
      <section className="bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle">
        <div className="p-3.5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <label
              htmlFor="startup-page"
              className="text-xs font-medium text-text-primary block"
            >
              Startup page
            </label>
            <p
              id="startup-page-help"
              className="text-[10px] text-text-secondary mt-0.5"
            >
              Applies the next time you open Amon Hen. If the selected page requires YouTube and your account is disconnected, Amon Hen opens Library.
            </p>
          </div>
          <select
            id="startup-page"
            aria-describedby="startup-page-help"
            value={startupPage}
            onChange={(e) => {
              const selected = STARTUP_PAGE_OPTIONS.find(
                (opt) => opt.value === e.target.value,
              );
              if (selected) {
                setStartupPage(selected.value);
              }
            }}
            className="shrink-0 bg-base border border-border-subtle rounded-md px-2.5 py-1.5 text-xs text-text-primary outline-none focus:border-accent cursor-pointer"
          >
            {STARTUP_PAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="p-3.5 flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <label
                htmlFor="card-density-slider"
                className="text-xs font-medium text-text-primary block"
              >
                Grid Card Density
              </label>
              <p
                id="card-density-help"
                className="text-xs text-text-secondary mt-0.5"
              >
                Adjust thumbnail and card size across Library and Channel views
              </p>
            </div>
            {activeDensityOption.minWidth && (
              <span
                data-testid="card-density-min-width"
                className="shrink-0 text-xs font-medium text-text-secondary tabular-nums"
              >
                Min {activeDensityOption.minWidth}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div
              role="group"
              aria-label="Grid card density presets"
              className="grid grid-cols-3 bg-base border border-border-subtle rounded-lg p-0.5 gap-0.5"
            >
              {DENSITY_OPTIONS.map((opt) => {
                const isActive = activeDensityOption.value === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setCardDensity(opt.value)}
                    className={`min-w-0 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                      isActive
                        ? "bg-accent text-accent-foreground shadow-xs"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    <span className="block truncate">{opt.label}</span>
                    {opt.minWidth && (
                      <span
                        className={`block text-xs font-normal tabular-nums ${
                          isActive
                            ? "text-accent-foreground/85"
                            : "text-text-muted"
                        }`}
                      >
                        {opt.minWidth}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 px-0.5">
              <input
                id="card-density-slider"
                type="range"
                min={0}
                max={DENSITY_OPTIONS.length - 1}
                step={1}
                value={activeDensityIndex}
                aria-describedby="card-density-help"
                aria-valuetext={activeDensityOption.label}
                onChange={(e) => {
                  const next = DENSITY_OPTIONS[Number(e.target.value)];
                  if (next) {
                    setCardDensity(next.value);
                  }
                }}
                className="w-full h-1.5 rounded-lg appearance-none bg-base border border-border-subtle accent-accent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-elevated"
              />
            </div>
          </div>
        </div>

        <div className="p-3.5 flex flex-col gap-2">
          <p className="text-xs font-medium text-text-primary">
            Title Separator
          </p>
          <p className="text-[10px] text-text-secondary">
            Used between segments in auto-generated titles
          </p>
          <div className="bg-base border border-border-subtle rounded px-2.5 py-1.5 text-[11px] font-mono text-text-muted truncate">
            Battlefield 6{titleSeparator}Conquest{titleSeparator}2026-10-23
          </div>
          <div className="flex flex-wrap gap-1.5 mt-1 items-center">
            {PRESET_SEPARATORS.map((preset) => (
              <button
                key={preset}
                type="button"
                title={`Use "${preset}" as separator`}
                onClick={async () => {
                  setCustomSepActive(false);
                  setTitleSepSaving(true);
                  try {
                    await SetTitleSeparator(preset);
                    setTitleSeparator(preset);
                  } catch (e) {
                    console.error(e);
                  } finally {
                    setTitleSepSaving(false);
                  }
                }}
                disabled={titleSepSaving}
                className={`px-2.5 py-1 rounded text-xs font-mono border transition-colors cursor-pointer ${
                  titleSeparator === preset && !customSepActive
                    ? "bg-accent text-white border-accent"
                    : "bg-surface border-border-subtle text-text-secondary hover:text-text-primary hover:border-border-medium"
                }`}
              >
                {`"${preset}"`}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCustomSepActive(true)}
              className={`px-2.5 py-1 rounded text-xs border transition-colors cursor-pointer ${
                customSepActive || !PRESET_SEPARATORS.includes(titleSeparator as any)
                  ? "bg-accent text-white border-accent"
                  : "bg-surface border-border-subtle text-text-secondary hover:text-text-primary hover:border-border-medium"
              }`}
            >
              Custom
            </button>
          </div>
          {(customSepActive || !PRESET_SEPARATORS.includes(titleSeparator as any)) && (
            <input
              type="text"
              value={titleSeparator}
              onChange={(e) => setTitleSeparator(e.target.value)}
              onBlur={async () => {
                setTitleSepSaving(true);
                try {
                  await SetTitleSeparator(titleSeparator);
                } catch (e) {
                  console.error(e);
                } finally {
                  setTitleSepSaving(false);
                }
              }}
              placeholder=" - "
              className="mt-1 w-full bg-base border border-border-subtle rounded px-2.5 py-1.5 text-xs font-mono text-text-primary outline-none focus:border-accent"
            />
          )}
        </div>
      </section>

      {/* Card 2: Default Privacy */}
      <section className="bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle">
        <div className="p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-text-primary">
              Default Video Privacy
            </p>
            <span className="text-[10px] text-text-muted capitalize">
              {defaultVideoPrivacy}
            </span>
          </div>
          <p className="text-[10px] text-text-secondary">
            Fallback privacy applied when adding or uploading new videos
          </p>
          <div className="flex items-center bg-base border border-border-subtle rounded-lg p-0.5 gap-0.5 mt-1">
            {(["public", "unlisted", "private"] as const).map((p) => (
              <button
                key={p}
                type="button"
                data-testid={`video-privacy-${p}`}
                onClick={() => setDefaultVideoPrivacy(p)}
                className={`flex-1 py-1 rounded-md text-xs font-semibold capitalize transition-all cursor-pointer ${
                  defaultVideoPrivacy === p
                    ? "bg-accent text-white shadow-xs"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-text-primary">
              Default Playlist Privacy
            </p>
            <span className="text-[10px] text-text-muted capitalize">
              {defaultPlaylistPrivacy}
            </span>
          </div>
          <p className="text-[10px] text-text-secondary">
            Default privacy used when creating new YouTube playlists
          </p>
          <div className="flex items-center bg-base border border-border-subtle rounded-lg p-0.5 gap-0.5 mt-1">
            {(["public", "unlisted", "private"] as const).map((p) => (
              <button
                key={p}
                type="button"
                data-testid={`playlist-privacy-${p}`}
                onClick={() => setDefaultPlaylistPrivacy(p)}
                className={`flex-1 py-1 rounded-md text-xs font-semibold capitalize transition-all cursor-pointer ${
                  defaultPlaylistPrivacy === p
                    ? "bg-accent text-white shadow-xs"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="default-video-description"
              className="text-xs font-medium text-text-primary"
            >
              Default Video Description
            </label>
            <div className="flex items-center gap-2">
              {descSaving && (
                <span className="text-[10px] text-text-muted">Saving...</span>
              )}
              <span className="text-[10px] text-text-muted tabular-nums">
                {defaultVideoDescription.length} characters
              </span>
            </div>
          </div>
          <p className="text-[10px] text-text-secondary">
            Template applied to uploaded videos when no custom description is set. Great for search keywords, specs, or social links.
          </p>
          <textarea
            id="default-video-description"
            data-testid="default-video-description-input"
            value={defaultVideoDescription}
            onChange={(e) => {
              const nextValue = e.target.value;
              dirtyDescRef.current = true;
              latestDescRef.current = nextValue;
              setDefaultVideoDescription(nextValue);
              if (descSaveTimerRef.current) {
                clearTimeout(descSaveTimerRef.current);
              }
              descSaveTimerRef.current = setTimeout(() => {
                void persistDefaultDescription(nextValue);
              }, 500);
            }}
            onBlur={() => {
              void persistDefaultDescription(defaultVideoDescription);
            }}
            placeholder="e.g. Gameplay ultrawide 3440x1440p&#10;PC Specs: ...&#10;Socials & Links..."
            rows={3}
            className="mt-1 w-full bg-base border border-border-subtle rounded px-2.5 py-1.5 text-xs text-text-primary outline-none transition-colors hover:border-border-medium focus:border-accent resize-y min-h-[72px]"
          />
          {descError && (
            <p className="text-[10px] text-red-400" role="alert">
              {descError}
            </p>
          )}
        </div>
      </section>

      {/* Card 3: Library & Export */}
      <section className="bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle">
        <div className="p-3.5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-text-primary">
              Launch on Windows startup
            </p>
            <p className="text-[10px] text-text-secondary mt-0.5">
              Start Amon-Hen automatically when you log in
            </p>
          </div>
          <button
            role="switch"
            aria-checked={autoLaunch}
            disabled={autoLaunchSaving}
            onClick={async () => {
              setAutoLaunchSaving(true);
              try {
                await SetAutoLaunch(!autoLaunch);
                setAutoLaunch((v) => !v);
              } catch (e) {
                console.error("Failed to set auto-launch:", e);
              } finally {
                setAutoLaunchSaving(false);
              }
            }}
            className={`relative w-10 h-5 rounded-full transition-colors duration-200 border flex-shrink-0 cursor-pointer ${
              autoLaunch
                ? "bg-accent border-accent/60"
                : "bg-surface border-border-medium"
            } ${autoLaunchSaving ? "opacity-50 cursor-wait" : ""}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                autoLaunch ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="p-3.5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-text-primary">
              Watch folders for new videos
            </p>
            <p className="text-[10px] text-text-secondary mt-0.5">
              Auto-refresh library when new video files are detected
            </p>
          </div>
          <button
            role="switch"
            aria-checked={watchFolder}
            disabled={watchFolderSaving}
            onClick={async () => {
              setWatchFolderSaving(true);
              try {
                await SetWatchFolderEnabled(!watchFolder);
                setWatchFolder((v) => !v);
              } catch (e) {
                console.error("Failed to set watch folder:", e);
              } finally {
                setWatchFolderSaving(false);
              }
            }}
            className={`relative w-10 h-5 rounded-full transition-colors duration-200 border flex-shrink-0 cursor-pointer ${
              watchFolder
                ? "bg-accent border-accent/60"
                : "bg-surface border-border-medium"
            } ${watchFolderSaving ? "opacity-50 cursor-wait" : ""}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                watchFolder ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="p-3.5 flex flex-col gap-2">
          <p className="text-xs font-medium text-text-primary">
            Default Export Destination
          </p>
          <p className="text-[10px] text-text-secondary">
            Default folder used when bulk exporting videos with renamed titles
          </p>
          <div className="flex gap-2 items-center mt-1">
            <input
              type="text"
              value={defaultExportFolder}
              onChange={(e) => setDefaultExportFolder(e.target.value)}
              onBlur={async () => {
                setExportFolderSaving(true);
                try {
                  await SetDefaultExportFolder(defaultExportFolder);
                } catch (e) {
                  console.error("Failed to save default export folder", e);
                } finally {
                  setExportFolderSaving(false);
                }
              }}
              placeholder="e.g. C:\Users\...\Videos\AmonHen"
              className="flex-1 min-w-0 bg-base border border-border-subtle rounded px-2.5 py-1.5 text-xs text-text-primary outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  const dir = await SelectExportFolder();
                  if (dir) {
                    setDefaultExportFolder(dir);
                    await SetDefaultExportFolder(dir);
                  }
                } catch (e) {
                  console.error("Failed to select export folder", e);
                }
              }}
              disabled={exportFolderSaving}
              className="px-2.5 py-1.5 rounded text-xs bg-surface border border-border-subtle text-text-secondary hover:border-border-medium hover:text-text-primary transition-colors cursor-pointer shrink-0"
            >
              Browse...
            </button>
            <button
              type="button"
              onClick={() => {
                if (defaultExportFolder) {
                  OpenFolderInExplorer(defaultExportFolder);
                }
              }}
              disabled={!defaultExportFolder}
              className="px-2.5 py-1.5 rounded text-xs bg-surface border border-border-subtle text-text-secondary hover:border-border-medium hover:text-text-primary transition-colors cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Open Folder
            </button>
          </div>
        </div>
      </section>

      {/* Card 4: Local Backup */}
      <section className="bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle">
        <div className="p-3.5 flex flex-col gap-2">
          <p className="text-xs font-medium text-text-primary">
            Local Backup
          </p>
          <p className="text-[10px] text-text-secondary">
            Global destination folder for non-destructive backups. Enable Auto-backup per folder in Folder Settings.
          </p>
          <div className="flex gap-2 items-center mt-1">
            <input
              type="text"
              data-testid="backup-folder-input"
              value={backupFolder}
              onChange={(e) => setBackupFolder(e.target.value)}
              onBlur={() => {
                void persistBackupFolder(backupFolder);
              }}
              placeholder="e.g. D:\Backups\AmonHen"
              className="flex-1 min-w-0 bg-base border border-border-subtle rounded px-2.5 py-1.5 text-xs text-text-primary outline-none focus:border-accent"
            />
            <button
              type="button"
              data-testid="backup-browse-btn"
              onClick={async () => {
                try {
                  const dir = await SelectBackupFolder();
                  if (dir) {
                    setBackupFolder(dir);
                    await persistBackupFolder(dir);
                  }
                } catch (e) {
                  console.error("Failed to select backup folder", e);
                }
              }}
              disabled={backupFolderSaving}
              className="px-2.5 py-1.5 rounded text-xs bg-surface border border-border-subtle text-text-secondary hover:border-border-medium hover:text-text-primary transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            >
              Browse...
            </button>
            <button
              type="button"
              aria-label="Open backup folder"
              data-testid="backup-open-folder-btn"
              onClick={() => {
                if (backupFolder) {
                  OpenFolderInExplorer(backupFolder);
                }
              }}
              disabled={!backupFolder}
              className="px-2.5 py-1.5 rounded text-xs bg-surface border border-border-subtle text-text-secondary hover:border-border-medium hover:text-text-primary transition-colors cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Open Folder
            </button>
          </div>
          <div
            data-testid="backup-status-summary"
            className="mt-1 flex flex-wrap items-center justify-between gap-2 bg-base border border-border-subtle rounded px-2.5 py-2 text-[11px] text-text-secondary"
          >
            {backupStatusState.status === "loading" && (
              <span>Loading backup status...</span>
            )}
            {backupStatusState.status === "error" && (
              <span className="text-red-400" role="alert">
                {backupStatusState.message}
              </span>
            )}
            {backupStatusState.status === "ready" && (
              <>
                <span className="tabular-nums">
                  {backupStatusState.data.totalBackedUp}{" "}
                  {backupStatusState.data.totalBackedUp === 1 ? "video" : "videos"} backed up (
                  {formatSize(backupStatusState.data.totalBytes)})
                </span>
                <span className="text-text-muted tabular-nums">
                  Last backup:{" "}
                  {backupStatusState.data.lastBackupAt > 0
                    ? new Date(backupStatusState.data.lastBackupAt * 1000).toLocaleString()
                    : "Never"}
                </span>
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
