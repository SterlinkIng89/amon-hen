import React, { useState, useEffect, useId } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileVideo,
  FolderOpen,
  Info,
  Loader2,
  X,
} from "lucide-react";
import {
  GetDefaultExportFolder,
  SetDefaultExportFolder,
  SelectExportFolder,
  ExportVideos,
  OpenFolderInExplorer,
} from "../../../wailsjs/go/backend/App";
import { VideoFile, GameProfile, ExportItem, ExportResult } from "../../types";
import {
  resolveDisplayTitle,
  sanitizeExportFilename,
} from "../../utils/videoUtils";
import { useAppStore } from "../../store/useAppStore";
import { EXPORTS_UPDATED_EVENT } from "../../hooks/useVideoLibrary";
import { Tooltip } from "../ui/Tooltip";

export interface ExportModalProps {
  readonly open: boolean;
  readonly selectedVideos: VideoFile[];
  readonly profiles: Record<string, GameProfile>;
  readonly titleSeparator?: string;
  readonly onClose: () => void;
  readonly onExportComplete?: (result: ExportResult) => void;
}

function getExportOutcomeStyle(result: ExportResult): {
  readonly containerClass: string;
  readonly headingClass: string;
  readonly heading: string;
  readonly Icon: typeof CheckCircle2;
} {
  if (result.failedCount > 0 && result.successCount === 0) {
    return {
      containerClass: "bg-destructive/10 border-destructive/30",
      headingClass: "text-red-300",
      heading: "Export Failed",
      Icon: AlertCircle,
    };
  }
  if (result.failedCount > 0) {
    return {
      containerClass: "bg-warning/10 border-warning/30",
      headingClass: "text-amber-300",
      heading: "Export Finished with Warnings",
      Icon: AlertTriangle,
    };
  }
  return {
    containerClass: "bg-success/10 border-success/30",
    headingClass: "text-emerald-300",
    heading: "Export Finished",
    Icon: CheckCircle2,
  };
}

export default function ExportModal({
  open,
  selectedVideos,
  profiles,
  titleSeparator,
  onClose,
  onExportComplete,
}: ExportModalProps) {
  const destinationInputId = useId();
  const [destinationFolder, setDestinationFolder] = useState<string>("");
  const [loadingFolder, setLoadingFolder] = useState<boolean>(true);
  const [saveAsDefault, setSaveAsDefault] = useState<boolean>(false);
  const [writeMetadata, setWriteMetadata] = useState<boolean>(true);
  const [useTrackingId, setUseTrackingId] = useState<boolean>(true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoadingFolder(true);
    setErrorMsg(null);
    setExportResult(null);

    GetDefaultExportFolder()
      .then((folder) => {
        setDestinationFolder(folder || "");
      })
      .catch((err) => {
        console.error("Failed to fetch default export folder:", err);
      })
      .finally(() => {
        setLoadingFolder(false);
      });
  }, [open]);

  if (!open) return null;

  const hasEligibleVideos = selectedVideos.length > 0;
  const outcomeStyle = exportResult ? getExportOutcomeStyle(exportResult) : null;

  const handleBrowseFolder = async () => {
    try {
      const selected = await SelectExportFolder();
      if (selected) {
        setDestinationFolder(selected);
      }
    } catch (err) {
      console.error("Failed to select destination folder:", err);
    }
  };

  const handleOpenFolder = async (folderPath: string) => {
    try {
      await OpenFolderInExplorer(folderPath);
    } catch (err) {
      console.error("Failed to open folder in explorer:", err);
    }
  };

  const handleStartExport = async () => {
    if (!hasEligibleVideos) {
      setErrorMsg("No videos selected to export.");
      return;
    }
    if (!destinationFolder.trim()) {
      setErrorMsg("Please select a destination folder.");
      return;
    }

    setIsExporting(true);
    setErrorMsg(null);

    try {
      if (saveAsDefault) {
        await SetDefaultExportFolder(destinationFolder);
      }

      const { defaultVideoDescription, defaultVideoPrivacy } =
        useAppStore.getState();

      const items: ExportItem[] = selectedVideos.map((v) => {
        const title = resolveDisplayTitle(v, profiles, titleSeparator);
        const playlistId =
          v.playlistId && v.playlistId !== "none" ? v.playlistId : "";
        return {
          sourcePath: v.path,
          targetTitle: title,
          description: v.description?.trim()
            ? v.description
            : defaultVideoDescription || "",
          game: v.game || "",
          playlistId,
          playlistTitle: playlistId ? v.playlistTitle || "" : "",
          episode: v.episode || 0,
          contentType: v.contentType || "",
          privacy: v.privacy || defaultVideoPrivacy,
          tags: v.game ? [v.game] : [],
        };
      });

      const res = await ExportVideos(
        items,
        destinationFolder,
        writeMetadata,
        useTrackingId,
      );
      setExportResult(res);
      if (res.successCount > 0) {
        window.dispatchEvent(new CustomEvent(EXPORTS_UPDATED_EVENT));
      }
      onExportComplete?.(res);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 animate-fadeIn motion-reduce:animate-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="bg-elevated border border-border-medium rounded-xl w-full max-w-2xl min-w-0 max-h-[min(90vh,calc(100vh-2rem))] flex flex-col overflow-hidden shadow-sm">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-border-subtle bg-surface/50 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="export-modal-title"
              className="text-base font-semibold text-text-primary leading-tight tracking-tight m-0"
            >
              Export Videos
            </h2>
            <p className="text-xs text-text-muted mt-0.5 m-0 tabular-nums">
              Export {selectedVideos.length} selected video
              {selectedVideos.length === 1 ? "" : "s"} with resolved application
              titles for YouTube
            </p>
          </div>
          <Tooltip label="Close">
            <button
              type="button"
              className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-card border border-transparent bg-transparent cursor-pointer transition-colors duration-150 motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 disabled:pointer-events-none"
              onClick={onClose}
              disabled={isExporting}
              aria-label="Close export dialog"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto overflow-x-hidden space-y-5 flex-1 min-h-0 min-w-0 custom-scrollbar">
          {errorMsg && (
            <div
              role="alert"
              className="p-3 bg-destructive/10 border border-destructive/30 rounded-lg text-xs text-red-300 flex items-start gap-2"
            >
              <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span className="min-w-0 break-words">{errorMsg}</span>
            </div>
          )}

          {isExporting && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-lg border border-accent/35 bg-accent/10 p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-3 text-xs font-medium text-text-primary">
                <span className="flex items-center gap-2 min-w-0 truncate">
                  <Loader2
                    size={14}
                    className="shrink-0 text-accent animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Exporting videos...</span>
                </span>
                <span className="tabular-nums shrink-0 text-text-secondary">
                  {selectedVideos.length} {selectedVideos.length === 1 ? "file" : "files"}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-surface overflow-hidden border border-border-subtle">
                <div className="h-full w-1/3 bg-accent animate-progress-slide motion-reduce:animate-none motion-reduce:w-full" />
              </div>
            </div>
          )}

          {exportResult && outcomeStyle ? (
            <div className="space-y-4">
              <div
                role="status"
                aria-live="polite"
                className={`p-4 border rounded-lg space-y-2.5 ${outcomeStyle.containerClass}`}
              >
                <div className="flex items-start gap-2">
                  <outcomeStyle.Icon
                    size={16}
                    className={`shrink-0 mt-0.5 ${outcomeStyle.headingClass}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className={`text-sm font-semibold m-0 ${outcomeStyle.headingClass}`}>
                      {outcomeStyle.heading}
                    </h3>
                    <p className="text-xs text-text-secondary m-0 tabular-nums">
                      Exported {exportResult.successCount} of{" "}
                      {selectedVideos.length} video
                      {selectedVideos.length === 1 ? "" : "s"} to:
                    </p>
                  </div>
                </div>

                <Tooltip label="Open destination folder in File Explorer">
                  <button
                    type="button"
                    onClick={() => handleOpenFolder(destinationFolder)}
                    className="group flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-surface hover:bg-card border border-border-subtle hover:border-border-medium text-xs font-mono text-text-primary cursor-pointer transition-colors duration-150 motion-reduce:transition-none text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FolderOpen
                        size={16}
                        className="shrink-0 text-accent"
                        aria-hidden="true"
                      />
                      <span
                        className="truncate font-medium min-w-0"
                        title={destinationFolder}
                      >
                        {destinationFolder}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-accent font-sans font-medium shrink-0">
                      Open folder
                      <ExternalLink size={14} aria-hidden="true" />
                    </span>
                  </button>
                </Tooltip>

                {exportResult.failedCount > 0 && (
                  <div className="pt-1 text-xs text-red-300 space-y-1">
                    <p className="font-medium m-0 tabular-nums">
                      {exportResult.failedCount}{" "}
                      {exportResult.failedCount === 1 ? "file" : "files"} failed to copy:
                    </p>
                    <ul className="list-disc list-inside m-0 space-y-0.5 break-words">
                      {exportResult.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {exportResult.exportedPaths.length > 0 && (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-text-secondary">
                      Exported Files
                    </span>
                    <span className="text-xs text-text-muted tabular-nums">
                      {exportResult.exportedPaths.length}{" "}
                      {exportResult.exportedPaths.length === 1 ? "file" : "files"}
                    </span>
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-border-subtle bg-surface/60 p-2 space-y-1 custom-scrollbar">
                    {exportResult.exportedPaths.map((p, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleOpenFolder(destinationFolder)}
                        className="w-full text-left text-xs text-text-secondary font-mono hover:text-text-primary cursor-pointer transition-colors duration-150 motion-reduce:transition-none flex items-center gap-2 px-2 py-1 rounded hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={p}
                      >
                        <FileVideo
                          size={14}
                          className="shrink-0 text-text-muted"
                          aria-hidden="true"
                        />
                        <span className="truncate min-w-0">{p}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {useTrackingId && exportResult.successCount > 0 && (
                <div className="p-3 bg-info/10 border border-info/30 rounded-lg text-xs text-text-secondary flex items-start gap-2">
                  <Info
                    size={14}
                    className="shrink-0 mt-0.5 text-info"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold text-blue-300 m-0">
                      Next step: YouTube Studio sync
                    </p>
                    <p className="text-text-secondary m-0 leading-relaxed">
                      Drag and drop the exported files into YouTube Studio, then
                      click Sync in the Channel view to automatically detect and
                      apply the real titles and playlists.
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Destination folder section */}
              <div>
                <label
                  htmlFor={destinationInputId}
                  className="block text-xs font-semibold text-text-secondary mb-1.5"
                >
                  Destination Folder
                </label>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
                  <input
                    id={destinationInputId}
                    type="text"
                    className="control flex-1 min-w-0 font-mono text-xs"
                    value={destinationFolder}
                    onChange={(e) => setDestinationFolder(e.target.value)}
                    placeholder={
                      loadingFolder
                        ? "Loading default folder..."
                        : "Select destination folder..."
                    }
                    disabled={isExporting}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm shrink-0"
                    onClick={handleBrowseFolder}
                    disabled={isExporting}
                  >
                    <FolderOpen size={16} aria-hidden="true" />
                    Browse...
                  </button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-text-muted cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveAsDefault}
                      onChange={(e) => setSaveAsDefault(e.target.checked)}
                      disabled={isExporting}
                      className="h-4 w-4 rounded border-border-medium bg-surface accent-accent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <span>Remember as default export destination</span>
                  </label>
                </div>
              </div>

              {/* Options */}
              <div className="pt-3 border-t border-border-subtle space-y-2.5">
                <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={useTrackingId}
                    onChange={(e) => setUseTrackingId(e.target.checked)}
                    disabled={isExporting}
                    className="h-4 w-4 rounded border-border-medium bg-surface accent-accent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <span>Track for YouTube Studio sync (ID filenames)</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={writeMetadata}
                    onChange={(e) => setWriteMetadata(e.target.checked)}
                    disabled={isExporting}
                    className="h-4 w-4 rounded border-border-medium bg-surface accent-accent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <span>
                    Generate companion metadata file (.txt) with description and
                    tags
                  </span>
                </label>
              </div>

              {/* Preview of renamed titles */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs font-semibold text-text-secondary">
                    {useTrackingId ? "Export Files Preview" : "Renamed Files Preview"}
                  </span>
                  <span className="text-xs text-text-muted tabular-nums">
                    {selectedVideos.length} {selectedVideos.length === 1 ? "item" : "items"}
                  </span>
                </div>
                {hasEligibleVideos ? (
                  <div className="border border-border-subtle rounded-lg bg-surface/60 max-h-48 overflow-y-auto overflow-x-hidden divide-y divide-border-subtle custom-scrollbar">
                    {selectedVideos.map((v) => {
                      const resolvedTitle = resolveDisplayTitle(
                        v,
                        profiles,
                        titleSeparator,
                      );
                      const ext = v.name.includes(".")
                        ? v.name.slice(v.name.lastIndexOf("."))
                        : ".mp4";
                      const gameSuffix = v.game?.trim()
                        ? ` \u2013 ${sanitizeExportFilename(v.game.trim())}`
                        : "";
                      const exportFilename = useTrackingId
                        ? `AH\u2013XXXXXXXX${gameSuffix}${ext}`
                        : `${sanitizeExportFilename(resolvedTitle)}${ext}`;
                      return (
                        <div
                          key={v.path}
                          className="p-2.5 flex flex-col gap-0.5 text-xs min-w-0 hover:bg-card/70 transition-colors duration-150 motion-reduce:transition-none"
                        >
                          <div className="flex items-center gap-1.5 text-text-primary font-medium min-w-0">
                            <ArrowRight
                              size={14}
                              className="text-accent shrink-0"
                              aria-hidden="true"
                            />
                            <span
                              className="truncate font-mono text-xs min-w-0"
                              title={exportFilename}
                            >
                              {exportFilename}
                            </span>
                          </div>
                          {useTrackingId && (
                            <div
                              className="text-xs text-text-secondary truncate pl-5"
                              title={resolvedTitle}
                            >
                              YouTube title: {resolvedTitle}
                            </div>
                          )}
                          <div
                            className="text-xs text-text-muted truncate pl-5"
                            title={v.name}
                          >
                            Source: {v.name}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="border border-border-subtle rounded-lg bg-surface/40 p-6 text-center space-y-1">
                    <p className="text-xs font-medium text-text-primary m-0">
                      No videos selected for export
                    </p>
                    <p className="text-xs text-text-muted m-0">
                      Select one or more recordings from the library to export.
                    </p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3 border-t border-border-subtle bg-surface/60 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
          {exportResult ? (
            <div className="flex items-center gap-2">
              <Tooltip label="Open destination folder in File Explorer">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleOpenFolder(destinationFolder)}
                >
                  <FolderOpen size={16} aria-hidden="true" />
                  Open Folder
                </button>
              </Tooltip>
              <button
                type="button"
                className="btn btn-primary btn-sm min-w-[80px]"
                onClick={onClose}
              >
                Done
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onClose}
                disabled={isExporting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm min-w-[120px] tabular-nums"
                onClick={handleStartExport}
                disabled={isExporting || loadingFolder || !hasEligibleVideos}
              >
                {isExporting
                  ? "Exporting..."
                  : `Export ${selectedVideos.length} Videos`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
