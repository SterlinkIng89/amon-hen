import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, FolderOpen, FolderSearch, Loader2 } from "lucide-react";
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
  GetEditScratchFolder,
  SetEditScratchFolder,
  SelectEditScratchFolder,
} from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { BackupStatus, CARD_DENSITY_CLASSES, CardDensity } from "../../types";
import {
  useAppStore,
  STARTUP_PAGE_OPTIONS,
} from "../../store/useAppStore";
import { formatSize } from "../../utils/videoUtils";
import { Tooltip } from "../ui/Tooltip";
import { AnalysisSettingsSection } from "./AnalysisSettingsSection";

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

function isPresetSeparator(
  value: string,
): value is (typeof PRESET_SEPARATORS)[number] {
  return (PRESET_SEPARATORS as readonly string[]).includes(value);
}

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
  const [editScratchFolder, setEditScratchFolder] = useState("");
  const [editScratchFolderSaving, setEditScratchFolderSaving] = useState(false);
  const [editScratchFolderError, setEditScratchFolderError] = useState<string | null>(null);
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

  useEffect(() => {
    let cancelled = false;
    void GetEditScratchFolder()
      .then((folder) => {
        if (!cancelled) {
          setEditScratchFolder(folder ?? "");
        }
      })
      .catch((e) => {
        console.error("Failed to load edit scratch folder", e);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  const persistEditScratchFolder = async (nextFolder: string) => {
    setEditScratchFolderSaving(true);
    setEditScratchFolderError(null);
    try {
      await SetEditScratchFolder(nextFolder);
    } catch (e) {
      const message =
        e instanceof Error && e.message.trim()
          ? e.message
          : typeof e === "string" && e.trim()
            ? e
            : "Failed to save scratch folder";
      setEditScratchFolderError(message);
    } finally {
      setEditScratchFolderSaving(false);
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
        <div className="p-3.5 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="startup-page"
              className="text-xs font-medium text-text-primary"
            >
              Startup page
            </label>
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
              className="control shrink-0 max-w-full cursor-pointer"
            >
              {STARTUP_PAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <p
            id="startup-page-help"
            className="text-xs text-text-secondary leading-relaxed"
          >
            Applies the next time you open Amon Hen. If the selected page requires YouTube and your account is disconnected, Amon Hen opens Library.
          </p>
        </div>

        <div className="p-3.5 flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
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
          <p className="text-xs text-text-secondary">
            Used between segments in auto-generated titles
          </p>
          <div
            className="bg-base border border-border-subtle rounded-md px-2.5 py-2 text-xs font-mono text-text-secondary truncate"
            title={`Battlefield 6${titleSeparator}Conquest${titleSeparator}2026-10-23`}
          >
            Battlefield 6{titleSeparator}Conquest{titleSeparator}2026-10-23
          </div>
          <div className="flex flex-wrap gap-1.5 mt-0.5 items-center">
            {PRESET_SEPARATORS.map((preset) => {
              const isSelected = titleSeparator === preset && !customSepActive;
              return (
                <Tooltip key={preset} label={`Use "${preset}" as separator`}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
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
                    className={`btn btn-sm font-mono ${
                      isSelected
                        ? "bg-accent/15 text-accent border-border-accent"
                        : "btn-ghost"
                    }`}
                  >
                    {`"${preset}"`}
                  </button>
                </Tooltip>
              );
            })}
            <button
              type="button"
              aria-pressed={customSepActive || !isPresetSeparator(titleSeparator)}
              onClick={() => setCustomSepActive(true)}
              className={`btn btn-sm ${
                customSepActive || !isPresetSeparator(titleSeparator)
                  ? "bg-accent/15 text-accent border-border-accent"
                  : "btn-ghost"
              }`}
            >
              Custom
            </button>
          </div>
          {(customSepActive || !isPresetSeparator(titleSeparator)) && (
            <input
              type="text"
              aria-label="Custom title separator"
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
              className="control mt-0.5 w-full min-w-0 font-mono"
            />
          )}
        </div>
      </section>

      {/* Card 2: Default Privacy */}
      <section className="bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle">
        <div className="p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-text-primary">
              Default Video Privacy
            </p>
            <span className="text-xs text-text-secondary capitalize">
              {defaultVideoPrivacy}
            </span>
          </div>
          <p className="text-xs text-text-secondary">
            Fallback privacy applied when adding or uploading new videos
          </p>
          <div
            role="group"
            aria-label="Default video privacy"
            className="flex items-center bg-base border border-border-subtle rounded-md p-0.5 gap-0.5 mt-0.5"
          >
            {(["public", "unlisted", "private"] as const).map((p) => {
              const isSelected = defaultVideoPrivacy === p;
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={isSelected}
                  data-testid={`video-privacy-${p}`}
                  onClick={() => setDefaultVideoPrivacy(p)}
                  className={`flex-1 h-7 rounded-sm text-xs font-semibold capitalize transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                    isSelected
                      ? "bg-accent/15 text-accent border border-border-accent"
                      : "text-text-secondary border border-transparent hover:text-text-primary"
                  }`}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-text-primary">
              Default Playlist Privacy
            </p>
            <span className="text-xs text-text-secondary capitalize">
              {defaultPlaylistPrivacy}
            </span>
          </div>
          <p className="text-xs text-text-secondary">
            Default privacy used when creating new YouTube playlists
          </p>
          <div
            role="group"
            aria-label="Default playlist privacy"
            className="flex items-center bg-base border border-border-subtle rounded-md p-0.5 gap-0.5 mt-0.5"
          >
            {(["public", "unlisted", "private"] as const).map((p) => {
              const isSelected = defaultPlaylistPrivacy === p;
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={isSelected}
                  data-testid={`playlist-privacy-${p}`}
                  onClick={() => setDefaultPlaylistPrivacy(p)}
                  className={`flex-1 h-7 rounded-sm text-xs font-semibold capitalize transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
                    isSelected
                      ? "bg-accent/15 text-accent border border-border-accent"
                      : "text-text-secondary border border-transparent hover:text-text-primary"
                  }`}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-3.5 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="default-video-description"
              className="text-xs font-medium text-text-primary"
            >
              Default Video Description
            </label>
            <div className="flex items-center gap-2">
              {descSaving && (
                <span className="text-xs text-text-secondary">Saving...</span>
              )}
              <span className="text-xs text-text-secondary tabular-nums">
                {defaultVideoDescription.length} characters
              </span>
            </div>
          </div>
          <p className="text-xs text-text-secondary leading-relaxed">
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
            className="mt-0.5 w-full bg-base border border-border-subtle rounded-md px-3 py-2 text-xs text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none hover:border-border-medium focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring resize-y min-h-[72px]"
          />
          {descError && (
            <p
              className="flex items-center gap-1.5 text-xs text-destructive"
              role="alert"
            >
              <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
              <span>{descError}</span>
            </p>
          )}
        </div>
      </section>

      {/* Card 3: Library & Export */}
      <section className="bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle">
        <div className="p-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p
              id="auto-launch-label"
              className="text-xs font-medium text-text-primary"
            >
              Launch on Windows startup
            </p>
            <p className="text-xs text-text-secondary mt-0.5">
              Start Amon-Hen automatically when you log in
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoLaunch}
            aria-labelledby="auto-launch-label"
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
            className={`relative w-10 h-5 rounded-full transition-colors duration-150 motion-reduce:transition-none border shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated ${
              autoLaunch
                ? "bg-accent border-accent/60"
                : "bg-surface border-border-medium"
            } ${autoLaunchSaving ? "opacity-50 cursor-wait" : ""}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none ${
                autoLaunch ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="p-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p
              id="watch-folder-label"
              className="text-xs font-medium text-text-primary"
            >
              Watch folders for new videos
            </p>
            <p className="text-xs text-text-secondary mt-0.5">
              Auto-refresh library when new video files are detected
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={watchFolder}
            aria-labelledby="watch-folder-label"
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
            className={`relative w-10 h-5 rounded-full transition-colors duration-150 motion-reduce:transition-none border shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated ${
              watchFolder
                ? "bg-accent border-accent/60"
                : "bg-surface border-border-medium"
            } ${watchFolderSaving ? "opacity-50 cursor-wait" : ""}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none ${
                watchFolder ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="p-3.5 flex flex-col gap-2">
          <label
            htmlFor="default-export-folder"
            className="text-xs font-medium text-text-primary"
          >
            Default Export Destination
          </label>
          <p className="text-xs text-text-secondary">
            Default folder used when bulk exporting videos with renamed titles
          </p>
          <div className="flex flex-col gap-2 mt-0.5">
            <input
              id="default-export-folder"
              type="text"
              value={defaultExportFolder}
              title={defaultExportFolder || undefined}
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
              className="control w-full min-w-0 font-mono"
            />
            <div className="flex flex-wrap gap-2 items-center">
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
                className="btn btn-secondary btn-sm"
              >
                <FolderSearch size={14} aria-hidden="true" />
                <span>Browse...</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (defaultExportFolder) {
                    OpenFolderInExplorer(defaultExportFolder);
                  }
                }}
                disabled={!defaultExportFolder}
                className="btn btn-ghost btn-sm"
              >
                <FolderOpen size={14} aria-hidden="true" />
                <span>Open Folder</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Card 4: Local Backup */}
      <section className="bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle">
        <div className="p-3.5 flex flex-col gap-2">
          <label
            htmlFor="backup-folder-input"
            className="text-xs font-medium text-text-primary"
          >
            Local Backup
          </label>
          <p className="text-xs text-text-secondary leading-relaxed">
            Global destination folder for non-destructive backups. Enable Auto-backup per folder in Folder Settings.
          </p>
          <div className="flex flex-col gap-2 mt-0.5">
            <input
              id="backup-folder-input"
              type="text"
              data-testid="backup-folder-input"
              value={backupFolder}
              title={backupFolder || undefined}
              onChange={(e) => setBackupFolder(e.target.value)}
              onBlur={() => {
                void persistBackupFolder(backupFolder);
              }}
              placeholder="e.g. D:\Backups\AmonHen"
              className="control w-full min-w-0 font-mono"
            />
            <div className="flex flex-wrap gap-2 items-center">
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
                className="btn btn-secondary btn-sm"
              >
                <FolderSearch size={14} aria-hidden="true" />
                <span>Browse...</span>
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
                className="btn btn-ghost btn-sm"
              >
                <FolderOpen size={14} aria-hidden="true" />
                <span>Open Folder</span>
              </button>
            </div>
          </div>
          <div
            data-testid="backup-status-summary"
            className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-base border border-border-subtle rounded-md px-3 py-2 text-xs text-text-secondary"
          >
            {backupStatusState.status === "loading" && (
              <span className="inline-flex items-center gap-1.5 text-text-secondary">
                <Loader2
                  size={14}
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none shrink-0"
                />
                <span>Loading backup status...</span>
              </span>
            )}
            {backupStatusState.status === "error" && (
              <span
                className="inline-flex items-center gap-1.5 text-destructive"
                role="alert"
              >
                <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
                <span>{backupStatusState.message}</span>
              </span>
            )}
            {backupStatusState.status === "ready" && (
              <>
                <span className="text-text-primary tabular-nums">
                  {backupStatusState.data.totalBackedUp}{" "}
                  {backupStatusState.data.totalBackedUp === 1 ? "video" : "videos"} backed up (
                  {formatSize(backupStatusState.data.totalBytes)})
                </span>
                <span className="text-text-secondary tabular-nums">
                  Last backup:{" "}
                  {backupStatusState.data.lastBackupAt > 0
                    ? new Date(backupStatusState.data.lastBackupAt * 1000).toLocaleString()
                    : "Never"}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="p-3.5 flex flex-col gap-2">
          <label
            htmlFor="edit-scratch-folder-input"
            className="text-xs font-medium text-text-primary"
          >
            Video editor scratch folder
          </label>
          <p
            id="edit-scratch-folder-help"
            className="text-xs text-text-secondary leading-relaxed"
          >
            Optional SSD folder for temporary video renders. Leave empty to use the same drive as each video.
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <input
              id="edit-scratch-folder-input"
              type="text"
              data-testid="edit-scratch-folder-input"
              aria-describedby="edit-scratch-folder-help"
              value={editScratchFolder}
              title={editScratchFolder || undefined}
              onChange={(e) => {
                setEditScratchFolder(e.target.value);
                if (editScratchFolderError) {
                  setEditScratchFolderError(null);
                }
              }}
              onBlur={() => {
                void persistEditScratchFolder(editScratchFolder);
              }}
              placeholder="Same drive as source video (default)"
              className="control min-w-0 flex-1 font-mono"
            />
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="edit-scratch-browse-btn"
                onClick={async () => {
                  try {
                    const dir = await SelectEditScratchFolder();
                    if (dir) {
                      setEditScratchFolder(dir);
                      await persistEditScratchFolder(dir);
                    }
                  } catch (e) {
                    console.error("Failed to select edit scratch folder", e);
                  }
                }}
                disabled={editScratchFolderSaving}
                className="btn btn-secondary btn-sm shrink-0"
              >
                <FolderSearch size={14} aria-hidden="true" />
                <span>Browse</span>
              </button>
              <button
                type="button"
                data-testid="edit-scratch-clear-btn"
                onClick={() => {
                  setEditScratchFolder("");
                  void persistEditScratchFolder("");
                }}
                disabled={!editScratchFolder || editScratchFolderSaving}
                className="btn btn-ghost btn-sm shrink-0"
              >
                <span>Clear</span>
              </button>
              <button
                type="button"
                aria-label="Open video editor scratch folder"
                data-testid="edit-scratch-open-folder-btn"
                onClick={() => {
                  if (editScratchFolder) {
                    OpenFolderInExplorer(editScratchFolder);
                  }
                }}
                disabled={!editScratchFolder}
                className="btn btn-ghost btn-sm shrink-0"
              >
                <FolderOpen size={14} aria-hidden="true" />
                <span>Open folder</span>
              </button>
            </div>
          </div>
          {editScratchFolderError && (
            <p
              data-testid="edit-scratch-folder-error"
              className="flex items-center gap-1.5 text-xs text-destructive"
              role="alert"
            >
              <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
              <span>{editScratchFolderError}</span>
            </p>
          )}
        </div>
      </section>

      <AnalysisSettingsSection />
    </>
  );
}
