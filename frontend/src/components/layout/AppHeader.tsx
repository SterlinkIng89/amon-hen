import React, { useEffect, useRef, useState } from "react";
import {
  ChartNoAxesCombined,
  CloudUpload,
  FolderPlus,
  HardDrive,
  LibraryBig,
  RefreshCw,
  Settings2,
  SquareTerminal,
} from "lucide-react";
import { ViewMode } from "../../types";
import { formatSize } from "../../utils/videoUtils";
import { iconSizes } from "../ui/iconSizes";
import { Tooltip } from "../ui/Tooltip";
import { QuotaBadge } from "../youtube/DevLogsPanel";

interface AppHeaderProps {
  view: ViewMode;
  foldersCount: number;
  scanning: boolean;
  queueCount: number; // total active (pending + uploading)
  uploadingCount: number; // currently uploading
  uploadProgress: number; // 0-100 global upload progress (shown as mini arc when away from queue)
  queueAddedAt: number; // timestamp — changes whenever an item is added (triggers badge ticker)
  queueDoneAt: number; // timestamp — changes whenever an item finishes (triggers downward ticker)
  ytAuthed: boolean;
  reclaimableBytes?: number;
  onSetView: (view: ViewMode) => void;
  onRescan: () => void;
  onOpenCleanup?: () => void;
  onOpenSettings: () => void;
  onAddFolder: () => void;
  onOpenDevLogs: () => void;
}

type TickPhase = "out" | "in" | "out-down" | "in-down" | null;

const TICKER_ANIMATIONS: Record<Exclude<TickPhase, null>, string> = {
  out: "badgeNumOut 0.16s ease forwards",
  in: "badgeNumIn 0.16s ease forwards",
  "out-down": "badgeNumOutDown 0.16s ease forwards",
  "in-down": "badgeNumInDown 0.16s ease forwards",
};

function getTickerColor(content: string | number, hasUploading: boolean): string | undefined {
  if (typeof content !== "string") return undefined;
  if (content === "✓") return "#10b981";
  if (content.startsWith("+")) return hasUploading ? "#a7f3d0" : "#10b981";
  return undefined;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export default function AppHeader({
  view,
  foldersCount,
  scanning,
  queueCount,
  uploadingCount,
  uploadProgress,
  queueAddedAt,
  queueDoneAt,
  ytAuthed,
  reclaimableBytes = 0,
  onSetView,
  onRescan,
  onOpenCleanup,
  onOpenSettings,
  onAddFolder,
  onOpenDevLogs,
}: AppHeaderProps) {
  const isLibrary = view === "grid" || view === "player";

  // ── Badge ticker (slot-machine: old ↑ | +N ↓ | +N ↑ | new ↓) ──────────────────
  // tickerContent: what's rendered inside the badge right now
  // tickerPhase: which CSS animation to play on the inner span
  const [tickerContent, setTickerContent] = useState<string | number>(
    queueCount,
  );
  const [tickerPhase, setTickerPhase] = useState<TickPhase>(null);
  const [tickerKey, setTickerKey] = useState(0); // force remount to replay animation
  const prevAddedAt = useRef(queueAddedAt);
  const prevDoneAt = useRef(queueDoneAt);
  const prevCountRef = useRef(queueCount);

  // Keep ticker in sync when idle (skip when an add/done transition is pending this commit)
  useEffect(() => {
    const hasPendingTransition =
      (queueAddedAt !== 0 && queueAddedAt !== prevAddedAt.current) ||
      (queueDoneAt !== 0 && queueDoneAt !== prevDoneAt.current);
    if (tickerPhase === null && !hasPendingTransition) {
      setTickerContent(queueCount);
      prevCountRef.current = queueCount;
    }
  }, [queueCount, tickerPhase, queueAddedAt, queueDoneAt]);

  useEffect(() => {
    if (queueAddedAt === 0 || queueAddedAt === prevAddedAt.current) return;
    prevAddedAt.current = queueAddedAt;

    if (prefersReducedMotion()) {
      prevCountRef.current = queueCount;
      setTickerContent(queueCount);
      setTickerPhase(null);
      return;
    }

    const oldCount = prevCountRef.current;
    const newCount = queueCount;
    const delta = Math.max(newCount - oldCount, 1);
    const deltaStr = `+${delta}`;

    const bump = (content: string | number, phase: TickPhase) => {
      setTickerContent(content);
      setTickerPhase(phase);
      setTickerKey((k) => k + 1);
    };

    // 1 — old exits up
    bump(oldCount, "out");

    // 2 — delta enters from below
    const t1 = setTimeout(() => bump(deltaStr, "in"), 160);
    // 3 — delta exits up
    const t2 = setTimeout(() => bump(deltaStr, "out"), 380);
    // 4 — new count enters from below
    const t3 = setTimeout(() => {
      prevCountRef.current = newCount;
      bump(newCount, "in");
    }, 540);
    // 5 — stable
    const t4 = setTimeout(() => setTickerPhase(null), 740);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
    };
  }, [queueAddedAt, queueCount]);

  // Downward ticker when an item finishes
  useEffect(() => {
    if (queueDoneAt === 0 || queueDoneAt === prevDoneAt.current) return;
    prevDoneAt.current = queueDoneAt;

    if (prefersReducedMotion()) {
      prevCountRef.current = queueCount;
      setTickerContent(queueCount);
      setTickerPhase(null);
      return;
    }

    const oldCount = prevCountRef.current;
    const newCount = queueCount;

    const bump = (content: string | number, phase: TickPhase) => {
      setTickerContent(content);
      setTickerPhase(phase);
      setTickerKey((k) => k + 1);
    };

    const checkmark = "✓";

    // 1 — old exits down
    bump(oldCount, "out-down");

    // 2 — checkmark enters from above
    const t1 = setTimeout(() => bump(checkmark, "in-down"), 160);
    // 3 — checkmark exits down (holds longer)
    const t2 = setTimeout(() => bump(checkmark, "out-down"), 600);
    // 4 — new count enters from above
    const t3 = setTimeout(() => {
      prevCountRef.current = newCount;
      bump(newCount, "in-down");
    }, 760);
    // 5 — stable
    const t4 = setTimeout(() => setTickerPhase(null), 960);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
    };
  }, [queueDoneAt, queueCount]);

  const isQueueView = view === "queue";
  const hasUploading = uploadingCount > 0;
  const clampedProgress = Math.min(Math.max(uploadProgress, 0), 100);
  const showQueueBadge = queueCount > 0 || tickerPhase !== null;
  const navTabBase =
    "relative text-sm font-bold tracking-tight transition-colors duration-150 motion-reduce:transition-none h-full px-2 border-b-2 flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
  const navTabActive = "text-text-primary border-accent";
  const navTabInactive =
    "text-text-secondary border-transparent hover:text-text-primary";

  return (
    <header className="desktop-frame flex items-center justify-between h-header shrink-0 bg-surface border-b border-border-subtle gap-4 z-10 overflow-hidden">
      <nav
        aria-label="Primary navigation"
        className="flex items-center gap-4 lg:gap-6 min-w-0 h-full border-r border-border-subtle pr-4 overflow-x-auto overflow-y-hidden custom-scrollbar"
      >
        <button
          type="button"
          aria-current={isLibrary ? "page" : undefined}
          className={`${navTabBase} ${isLibrary ? navTabActive : navTabInactive}`}
          onClick={() => onSetView("grid")}
        >
          <LibraryBig
            size={iconSizes.navigation}
            aria-hidden="true"
            className={`shrink-0 ${isLibrary ? "text-accent" : ""}`}
          />
          <span>Library</span>
        </button>
        {ytAuthed && (
          <button
            type="button"
            aria-current={view === "channel" ? "page" : undefined}
            className={`${navTabBase} ${view === "channel" ? navTabActive : navTabInactive}`}
            onClick={() => onSetView("channel")}
          >
            <svg
              width={iconSizes.navigation}
              height={iconSizes.navigation}
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className={`shrink-0 ${view === "channel" ? "text-accent" : ""}`}
            >
              <path d="M21.58 7.19c-.23-.86-.91-1.54-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42c-.86.23-1.54.91-1.77 1.77C2 8.75 2 12 2 12s0 3.25.42 4.81c.23.86.91 1.54 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42c.86-.23 1.54-.91 1.77-1.77C22 15.25 22 12 22 12s0-3.25-.42-4.81zM10 15V9l5.2 3-5.2 3z" />
            </svg>
            <span>Channel</span>
          </button>
        )}
        {ytAuthed && (
          <button
            type="button"
            aria-current={view === "stats" ? "page" : undefined}
            className={`${navTabBase} ${view === "stats" ? navTabActive : navTabInactive}`}
            onClick={() => onSetView("stats")}
          >
            <ChartNoAxesCombined
              size={iconSizes.navigation}
              aria-hidden="true"
              className={`shrink-0 ${view === "stats" ? "text-accent" : ""}`}
            />
            <span>YT Stats</span>
          </button>
        )}
        <button
          type="button"
          aria-current={view === "steam" ? "page" : undefined}
          className={`${navTabBase} ${view === "steam" ? navTabActive : navTabInactive}`}
          onClick={() => onSetView("steam")}
        >
          <svg
            width={iconSizes.navigation}
            height={iconSizes.navigation}
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
            className={`shrink-0 ${view === "steam" ? "text-accent" : ""}`}
          >
            <path d="M11.979 0C5.353 0 0 5.373 0 12c0 6.628 5.353 12 11.979 12 6.628 0 12-5.372 12-12 0-6.627-5.372-12-12-12zm6.604 17.581c-.244-.122-1.396-.612-1.396-.612l-.93-1.425c.37-.123.69-.328.947-.6.284-.301.442-.693.442-1.1s-.158-.799-.442-1.1c-.283-.301-.663-.468-1.077-.468-.415 0-.794.167-1.078.468-.283.301-.442.699-.442 1.1s.159.799.442 1.1c.219.232.502.413.82.528l.942 1.455c-.201.096-.423.167-.659.206-.689.117-1.42-.034-1.956-.376l-1.98 1.054c.148.431.137.904-.038 1.332-.239.585-.71.996-1.309 1.144-.6.148-1.229.006-1.722-.387-.492-.393-.787-.976-.816-1.611-.029-.635.211-1.246.66-1.685.45-.439 1.066-.644 1.687-.56l3.32-3.155c-.006-.064-.01-.129-.01-.194 0-1.258.989-2.284 2.203-2.284 1.215 0 2.203 1.026 2.203 2.284 0 .914-.51 1.7-1.245 2.067l.951 1.455c.677.309 1.305.808 1.83 1.463l-1.408.86z" />
          </svg>
          <span>Steam</span>
        </button>

        {ytAuthed && (
          <div className="relative h-full flex items-center shrink-0">
            <button
              type="button"
              aria-current={isQueueView ? "page" : undefined}
              className={`${navTabBase} overflow-hidden ${isQueueView ? navTabActive : `${navTabInactive} hover:bg-elevated/30`}`}
              onClick={() => onSetView("queue")}
            >
              {/* Dynamic Fill Background */}
              {hasUploading && !isQueueView && (
                <div
                  data-testid="queue-progress-fill"
                  className="absolute left-0 top-0 bottom-0 bg-accent/15 transition-all duration-300 motion-reduce:transition-none pointer-events-none"
                  style={{ width: `${clampedProgress}%` }}
                />
              )}

              <div className="relative z-10 flex items-center gap-1.5 shrink-0">
                <CloudUpload
                  size={iconSizes.navigation}
                  aria-hidden="true"
                  className={`shrink-0 ${isQueueView ? "text-accent" : ""}`}
                />
                <span>Queue</span>
              </div>

              {/* Badge with slot-machine ticker (expands cleanly for multi-digit counts) */}
              {showQueueBadge && (
                <span
                  data-testid="queue-count-badge"
                  className={`relative z-10 inline-flex items-center justify-center overflow-hidden shrink-0 min-w-[26px] h-[20px] px-1.5 rounded-full text-xs font-bold leading-none tabular-nums transition-colors duration-150 motion-reduce:transition-none ml-0.5 ${
                    hasUploading
                      ? "bg-accent text-accent-foreground"
                      : "bg-accent/20 text-accent border border-accent/40"
                  }`}
                >
                  <span
                    key={tickerKey}
                    style={{
                      display: "block",
                      lineHeight: 1,
                      color: getTickerColor(tickerContent, hasUploading),
                      transition: "color 0.15s ease",
                      animation: tickerPhase
                        ? TICKER_ANIMATIONS[tickerPhase]
                        : "none",
                    }}
                  >
                    {tickerPhase === null ? queueCount : tickerContent}
                  </span>
                </span>
              )}
            </button>
          </div>
        )}
      </nav>

      <div className="flex items-center gap-[7px] shrink-0 justify-end">
        {foldersCount > 0 && !scanning && (
          <button
            type="button"
            className="btn btn-ghost whitespace-nowrap"
            onClick={onRescan}
          >
            <RefreshCw size={iconSizes.action} aria-hidden="true" />
            <span>Rescan</span>
          </button>
        )}
        {reclaimableBytes > 0 && onOpenCleanup && (
          <Tooltip label="Clean up already-uploaded local recordings to reclaim disk space">
            <button
              type="button"
              className="btn btn-ghost tabular-nums whitespace-nowrap"
              onClick={onOpenCleanup}
            >
              <HardDrive size={iconSizes.action} aria-hidden="true" />
              <span>Clean Up - {formatSize(reclaimableBytes)}</span>
            </button>
          </Tooltip>
        )}
        {ytAuthed && <QuotaBadge />}
        {ytAuthed && (
          <Tooltip label="Dev: API call logs">
            <button
              type="button"
              className="btn btn-ghost opacity-60 hover:opacity-100"
              onClick={onOpenDevLogs}
              aria-label="API call logs"
            >
              <SquareTerminal size={iconSizes.action} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
        <Tooltip
          label={ytAuthed ? "Settings - YouTube connected" : "Settings"}
        >
          <button
            type="button"
            className="btn btn-ghost relative"
            onClick={onOpenSettings}
            aria-label={ytAuthed ? "Settings (YouTube connected)" : "Settings"}
          >
            <Settings2 size={iconSizes.action} aria-hidden="true" />
            {ytAuthed && (
              <span
                aria-hidden="true"
                className="absolute top-[5px] right-[5px] w-1.5 h-1.5 bg-success rounded-full"
              />
            )}
          </button>
        </Tooltip>
        <button
          type="button"
          className="btn btn-primary whitespace-nowrap"
          onClick={onAddFolder}
          disabled={scanning}
        >
          <FolderPlus size={iconSizes.action} aria-hidden="true" />
          <span>{scanning ? "Scanning..." : "Add Folder"}</span>
        </button>
      </div>
    </header>
  );
}
