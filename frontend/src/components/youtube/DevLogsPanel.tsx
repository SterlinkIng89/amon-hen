import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { AlertCircle, Gauge, RefreshCw, Terminal, X } from "lucide-react";
import { GetAPILogs } from "../../../wailsjs/go/backend/App";
import { useToast } from "../ui/ToastContainer";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";
import { useQuotaStatus } from "../../hooks/useQuotaStatus";
import {
  formatCountdown,
  formatResetClock,
  uploadsRemaining,
  UPLOAD_BASE_COST,
} from "../../utils/quotaStatus";
import {
  filterLogsByTimeScope,
  computeOperationSummary,
  filterAPILogs,
  groupLogsWithBursts,
  APILogEntry,
  LogTimeScope,
  LogFilterTier,
} from "../../utils/devLogsUtils";
import DevLogsKpiStrip from "./DevLogsKpiStrip";
import DevLogsFilterBar from "./DevLogsFilterBar";
import DevLogsTable from "./DevLogsTable";

const DAILY_LIMIT = 10000;

export function QuotaBadge() {
  const { status, msUntilReset } = useQuotaStatus();
  const warnedRef = useRef<Set<number>>(new Set());
  const { addToast } = useToast();

  useEffect(() => {
    if (!status) return;
    const pct = (status.used / status.limit) * 100;
    if (pct >= 90 && !warnedRef.current.has(90)) {
      warnedRef.current.add(90);
      addToast(
        `Critical: ${status.used.toLocaleString()} / ${status.limit.toLocaleString()} YouTube API quota units used today (${pct.toFixed(0)}%). Uploads may start failing.`,
        "error",
      );
    } else if (pct >= 70 && !warnedRef.current.has(70)) {
      warnedRef.current.add(70);
      addToast(
        `Heads up: ${pct.toFixed(0)}% of your daily YouTube API quota has been used (${status.used.toLocaleString()} / ${status.limit.toLocaleString()} units).`,
        "warning",
      );
    }
  }, [status, addToast]);

  if (!status) return null;

  const pct = Math.min((status.used / status.limit) * 100, 100);
  const exhausted = pct >= 100 || status.remaining <= 0;
  const danger = !exhausted && pct > 80;
  const warn = !exhausted && !danger && pct > 50;

  const toneClass = exhausted || danger
    ? "border-destructive/40 bg-destructive/10 text-destructive"
    : warn
      ? "border-warning/40 bg-warning/10 text-warning"
      : "border-info/40 bg-elevated text-info";

  const cueLabel = exhausted ? "Exhausted" : danger ? "Low" : warn ? "High" : null;

  const countdownText = formatCountdown(msUntilReset);
  const resetClockText = formatResetClock(status.resetsAt);
  const tooltipText = `YouTube API quota: ${status.used.toLocaleString()} / ${status.limit.toLocaleString()} units used - ${status.remaining.toLocaleString()} remaining - Resets in ${countdownText} (${resetClockText} local)`;

  return (
    <Tooltip label={tooltipText}>
      <div
        role="status"
        tabIndex={0}
        aria-label={`YouTube API quota: ${status.used.toLocaleString()} of ${status.limit.toLocaleString()} units used${cueLabel ? ` - ${cueLabel}` : ""} - Resets in ${countdownText}`}
        className={`inline-flex h-8 max-w-full shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-medium tabular-nums select-none transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base motion-reduce:transition-none ${toneClass}`}
      >
        <Gauge size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
        <span className="font-mono font-semibold whitespace-nowrap">
          {status.used.toLocaleString()}
        </span>
        <span className="hidden xl:inline text-text-secondary whitespace-nowrap">
          / {status.limit.toLocaleString()}
        </span>
        {cueLabel && (
          <span className="font-semibold whitespace-nowrap">
            - {cueLabel}
          </span>
        )}
        <span className="text-text-secondary whitespace-nowrap">
          - {countdownText}
        </span>
      </div>
    </Tooltip>
  );
}

export interface DevLogsPanelProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export default function DevLogsPanel({ open, onClose }: DevLogsPanelProps) {
  const [logs, setLogs] = useState<APILogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scope, setScope] = useState<LogTimeScope>("today");
  const [tier, setTier] = useState<LogFilterTier>("all");
  const [selectedOp, setSelectedOp] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [groupBursts, setGroupBursts] = useState(true);
  const [expandedBursts, setExpandedBursts] = useState<Set<string>>(new Set());
  const [expandedErrors, setExpandedErrors] = useState<Set<number>>(new Set());
  const [copiedErrorId, setCopiedErrorId] = useState<number | null>(null);

  const { status, msUntilReset, refresh: refreshQuota } = useQuotaStatus();

  const toggleBurst = useCallback((id: string) => {
    setExpandedBursts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const toggleError = useCallback((id: number) => {
    setExpandedErrors((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleCopyError = useCallback((id: number, text: string) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
      setCopiedErrorId(id);
      setTimeout(() => setCopiedErrorId(null), 2000);
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const l = await GetAPILogs(200);
      setLogs(l ?? []);
      refreshQuota();
    } catch {
      setLoadError("Unable to load API logs right now.");
    } finally {
      setLoading(false);
    }
  }, [refreshQuota]);

  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !autoRefresh) return;
    const timer = setInterval(() => {
      refresh();
    }, 10000);
    return () => clearInterval(timer);
  }, [open, autoRefresh, refresh]);

  const resetsAt = status?.resetsAt ?? 0;
  const scopedLogs = useMemo(
    () => filterLogsByTimeScope(logs, scope, resetsAt),
    [logs, scope, resetsAt],
  );
  const opSummaries = useMemo(
    () => computeOperationSummary(scopedLogs),
    [scopedLogs],
  );
  const filteredLogs = useMemo(
    () => filterAPILogs(scopedLogs, { tier, selectedOp, searchQuery }),
    [scopedLogs, tier, selectedOp, searchQuery],
  );
  const displayItems = useMemo(
    () => groupLogsWithBursts(filteredLogs, groupBursts),
    [filteredLogs, groupBursts],
  );

  const quotaUsed = status?.used ?? 0;
  const quotaLimit = status?.limit ?? DAILY_LIMIT;
  const quotaRemaining = status?.remaining ?? Math.max(0, quotaLimit - quotaUsed);
  const remainingUploads = uploadsRemaining(quotaRemaining, UPLOAD_BASE_COST);
  const usedPct = Math.min((quotaUsed / quotaLimit) * 100, 100);
  const barColor = usedPct > 80 ? "#f87171" : usedPct > 50 ? "#fbbf24" : "#60a5fa";
  const countdownText = formatCountdown(msUntilReset);
  const resetClockText = status?.resetsAt ? formatResetClock(status.resetsAt) : "Midnight";

  const allCount = useMemo(
    () => filterAPILogs(scopedLogs, { tier: "all", selectedOp, searchQuery: "" }).length,
    [scopedLogs, selectedOp],
  );
  const writesCount = useMemo(
    () => filterAPILogs(scopedLogs, { tier: "writes", selectedOp, searchQuery: "" }).length,
    [scopedLogs, selectedOp],
  );
  const readsCount = useMemo(
    () => filterAPILogs(scopedLogs, { tier: "reads", selectedOp, searchQuery: "" }).length,
    [scopedLogs, selectedOp],
  );
  const errorsCount = useMemo(
    () => filterAPILogs(scopedLogs, { tier: "errors", selectedOp, searchQuery: "" }).length,
    [scopedLogs, selectedOp],
  );
  const filteredTotalCost = useMemo(
    () => filteredLogs.reduce((acc, l) => acc + (l.success ? l.quotaCost : 0), 0),
    [filteredLogs],
  );

  if (!open) return null;

  return (
    <div
      className="desktop-frame fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 py-4 backdrop-blur-sm sm:py-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dev-logs-panel-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100vh-2rem)] w-[clamp(960px,80vw,1680px)] min-w-0 max-w-full flex-col overflow-hidden rounded-lg border border-border-medium bg-surface shadow-sm sm:max-h-[calc(100vh-3rem)]"
      >
        {/* Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-base px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Terminal
              size={iconSizes.navigation}
              aria-hidden="true"
              className="shrink-0 text-info"
            />
            <h2
              id="dev-logs-panel-title"
              className="truncate text-sm font-semibold tracking-tight text-text-primary"
            >
              YouTube API Dev Logs
            </h2>
            <span className="shrink-0 rounded-sm border border-info/35 bg-info/15 px-2 py-0.5 text-xs font-medium text-info">
              Dev
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-pressed={autoRefresh}
              onClick={() => setAutoRefresh(!autoRefresh)}
              className={`btn btn-sm whitespace-nowrap ${
                autoRefresh
                  ? "border-success/40 bg-success/15 text-success hover:enabled:bg-success/25 aria-pressed:border-success/40 aria-pressed:bg-success/15"
                  : "btn-secondary"
              }`}
            >
              {autoRefresh ? "Auto-refresh: 10s" : "Auto-refresh: Off"}
            </button>
            <Tooltip label="Refresh API logs and quota status">
              <button
                type="button"
                onClick={refresh}
                disabled={loading}
                className="btn btn-sm btn-secondary whitespace-nowrap"
              >
                <RefreshCw
                  size={iconSizes.action}
                  aria-hidden="true"
                  className={loading ? "animate-spin motion-reduce:animate-none" : ""}
                />
                <span>{loading ? "Loading..." : "Refresh"}</span>
              </button>
            </Tooltip>
            <Tooltip label="Close (Esc)">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close API logs"
                className="btn btn-sm btn-ghost w-7 px-0"
              >
                <X size={iconSizes.action} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </header>

        {/* Unavailable / Error notices */}
        {loadError && (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <AlertCircle size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
              <span>{loadError}</span>
            </span>
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              className="btn btn-sm btn-danger"
            >
              Retry
            </button>
          </div>
        )}

        {!status && (
          <div
            role="status"
            className="flex shrink-0 items-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs text-warning"
          >
            <AlertCircle size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
            <span>Quota status is currently unavailable. Showing fallback daily limit.</span>
          </div>
        )}

        {/* 3-Card Quota KPI Strip */}
        <DevLogsKpiStrip
          quotaUsed={quotaUsed}
          quotaLimit={quotaLimit}
          quotaRemaining={quotaRemaining}
          remainingUploads={remainingUploads}
          usedPct={usedPct}
          barColor={barColor}
          countdownText={countdownText}
          resetClockText={resetClockText}
          opSummaries={opSummaries}
        />

        {/* Scope, Pills, Tabs and Search Bar */}
        <DevLogsFilterBar
          scope={scope}
          onScopeChange={setScope}
          tier={tier}
          onTierChange={setTier}
          selectedOp={selectedOp}
          onSelectedOpChange={setSelectedOp}
          groupBursts={groupBursts}
          onGroupBurstsChange={setGroupBursts}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          opSummaries={opSummaries}
          allCount={allCount}
          writesCount={writesCount}
          readsCount={readsCount}
          errorsCount={errorsCount}
          totalShownCount={filteredLogs.length}
          totalScopeCount={scopedLogs.length}
          totalCostInView={filteredTotalCost}
        />

        {/* Log table */}
        <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 text-xs">
          <DevLogsTable
            displayItems={displayItems}
            expandedBursts={expandedBursts}
            onToggleBurst={toggleBurst}
            expandedErrors={expandedErrors}
            onToggleError={toggleError}
            copiedErrorId={copiedErrorId}
            onCopyError={handleCopyError}
          />
        </div>
      </div>
    </div>
  );
}
