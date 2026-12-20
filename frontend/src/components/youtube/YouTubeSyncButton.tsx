import { useState, useEffect, useRef, useCallback } from "react";
import { ChevronDown, History, RefreshCw } from "lucide-react";
import {
  SyncRecentVideos,
  SyncChannelData,
} from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { Tooltip } from "../ui/Tooltip";

export interface YouTubeSyncButtonProps {
  readonly onSyncComplete?: () => void;
  readonly className?: string;
}

interface SyncProgressPayload {
  readonly count?: number;
  readonly total?: number;
  readonly stage?: string;
  readonly message?: string;
}

type SyncStateTone = "idle" | "syncing" | "success" | "error";

export default function YouTubeSyncButton({
  onSyncComplete,
  className = "",
}: YouTubeSyncButtonProps) {
  const [isSyncing, setIsSyncing] = useState(false);
  const [activeSyncType, setActiveSyncType] = useState<"light" | "full" | null>(
    null,
  );
  const [syncStatus, setSyncStatus] = useState("");
  const [syncTone, setSyncTone] = useState<SyncStateTone>("idle");
  const [showSyncMenu, setShowSyncMenu] = useState(false);
  const syncMenuRef = useRef<HTMLDivElement>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearStatusTimer = useCallback(() => {
    if (statusTimerRef.current !== null) {
      clearTimeout(statusTimerRef.current);
      statusTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearStatusTimer();
  }, [clearStatusTimer]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        syncMenuRef.current &&
        !syncMenuRef.current.contains(e.target as Node)
      ) {
        setShowSyncMenu(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowSyncMenu(false);
      }
    };
    if (!showSyncMenu) return;
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showSyncMenu]);

  useEffect(() => {
    const unsub1 = EventsOn(
      "youtube:sync-progress",
      (data: string | SyncProgressPayload) => {
        clearStatusTimer();
        setIsSyncing(true);
        setSyncTone("syncing");
        if (typeof data === "string") {
          setSyncStatus(data);
        } else if (data && typeof data === "object") {
          if (
            data.stage &&
            data.count !== undefined &&
            data.total !== undefined
          ) {
            setSyncStatus(
              `Syncing: ${data.stage} (${data.count}/${data.total})`,
            );
          } else if (data.stage) {
            setSyncStatus(data.stage);
          } else if (data.message) {
            setSyncStatus(data.message);
          } else {
            setSyncStatus("Syncing...");
          }
        }
      },
    );

    const unsub2 = EventsOn("youtube:sync-done", () => {
      clearStatusTimer();
      setIsSyncing(false);
      setActiveSyncType(null);
      setSyncTone("success");
      setSyncStatus("Sync complete!");
      statusTimerRef.current = setTimeout(() => {
        setSyncStatus("");
        setSyncTone("idle");
        statusTimerRef.current = null;
      }, 3000);
      onSyncComplete?.();
    });

    const unsub3 = EventsOn("youtube:done", () => {
      clearStatusTimer();
      setIsSyncing(false);
      setActiveSyncType(null);
      onSyncComplete?.();
    });

    return () => {
      unsub1();
      unsub2();
      unsub3();
    };
  }, [onSyncComplete, clearStatusTimer]);

  const runSync = useCallback(
    async (
      type: "light" | "full",
      statusLabel: string,
      syncFn: () => Promise<unknown>,
      errorLabel: string,
    ) => {
      if (isSyncing) return;
      clearStatusTimer();
      setShowSyncMenu(false);
      setIsSyncing(true);
      setActiveSyncType(type);
      setSyncTone("syncing");
      setSyncStatus(statusLabel);
      try {
        await syncFn();
      } catch (e) {
        console.error(errorLabel, e);
        setSyncTone("error");
        setSyncStatus("Sync failed");
        statusTimerRef.current = setTimeout(() => {
          setSyncStatus("");
          setSyncTone("idle");
          statusTimerRef.current = null;
        }, 3000);
      } finally {
        setIsSyncing(false);
        setActiveSyncType(null);
      }
    },
    [isSyncing, clearStatusTimer],
  );

  const handleSyncLight = () =>
    runSync(
      "light",
      "Quick sync - last 20 videos...",
      () => SyncRecentVideos(20),
      "Light sync failed:",
    );

  const handleSyncFull = () =>
    runSync(
      "full",
      "Full sync - fetching entire channel...",
      () => SyncChannelData(),
      "Full sync failed:",
    );

  const syncTooltipLabel = isSyncing
    ? activeSyncType === "full"
      ? "Full sync in progress..."
      : "Light sync in progress..."
    : "Light sync - fetch recent 20 videos";

  const statusToneClass =
    syncTone === "syncing"
      ? "text-accent"
      : syncTone === "error"
        ? "text-destructive"
        : "text-success";

  return (
    <div className={`flex items-center gap-2 shrink-0 ${className}`}>
      {syncStatus && (
        <span
          role={syncTone === "error" ? "alert" : "status"}
          aria-live="polite"
          className={`text-xs font-medium tabular-nums ${statusToneClass} max-w-[200px] truncate`}
        >
          {syncStatus}
        </span>
      )}

      <div ref={syncMenuRef} className="relative flex items-center">
        <Tooltip label={syncTooltipLabel}>
          <button
            type="button"
            onClick={handleSyncLight}
            disabled={isSyncing}
            className={`btn btn-sm rounded-r-none border-r-0 ${
              isSyncing
                ? "bg-accent/15 border-accent/40 text-accent"
                : "btn-secondary"
            }`}
          >
            <RefreshCw
              size={14}
              aria-hidden="true"
              className={
                isSyncing
                  ? "animate-spin motion-reduce:animate-none"
                  : undefined
              }
            />
            <span>
              {isSyncing && activeSyncType === "full" ? "Full" : "Light"}
            </span>
          </button>
        </Tooltip>

        <Tooltip label="More sync options">
          <button
            type="button"
            onClick={() => setShowSyncMenu((v) => !v)}
            disabled={isSyncing}
            aria-label="More sync options"
            aria-haspopup="menu"
            aria-expanded={showSyncMenu}
            className={`btn btn-sm rounded-l-none px-1.5 ${
              isSyncing
                ? "bg-accent/15 border-accent/40 text-accent"
                : "btn-secondary"
            }`}
          >
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        </Tooltip>

        {showSyncMenu && (
          <div
            role="menu"
            className="absolute right-0 top-full mt-1.5 z-50 min-w-[210px] bg-surface border border-border-subtle rounded-lg shadow-sm overflow-hidden"
          >
            <button
              type="button"
              role="menuitem"
              onClick={handleSyncLight}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-elevated transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:bg-elevated focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <div className="w-7 h-7 rounded-[6px] bg-accent/15 text-accent flex items-center justify-center shrink-0">
                <RefreshCw size={16} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-text-primary leading-tight">
                  Light sync
                </p>
                <p className="text-xs text-text-muted leading-tight mt-0.5">
                  Recent 20 videos only
                </p>
              </div>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={handleSyncFull}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-elevated transition-colors duration-150 motion-reduce:transition-none border-t border-border-subtle focus-visible:outline-none focus-visible:bg-elevated focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <div className="w-7 h-7 rounded-[6px] bg-info/15 text-info flex items-center justify-center shrink-0">
                <History size={16} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-text-primary leading-tight">
                  Full sync
                </p>
                <p className="text-xs text-text-muted leading-tight mt-0.5">
                  Entire channel history
                </p>
              </div>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
