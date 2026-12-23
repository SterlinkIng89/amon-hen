import { useState, useEffect, useCallback, useMemo } from "react";
import {
  AlertCircle,
  BarChart3,
  Eye,
  FileText,
  Play,
  RefreshCw,
  Star,
  ThumbsUp,
  Video,
} from "lucide-react";
import { GetChannelAnalytics } from "../../../wailsjs/go/backend/App";
import ContributionHeatmap from "./ContributionHeatmap";
import type { DailyCount } from "./ContributionHeatmap";
import { extractTitleDate } from "../../utils/videoUtils";
import {
  HistoricalVideo,
  parseDurationToHours,
  resolveSessionGameName,
  aggregateDailyActivity,
  DailyActivityItem,
} from "../../utils/gameStats";

// ── Types matching the Go structs ───────────────────────────────────────────

interface TopVideo {
  id: string;
  title: string;
  thumbnailUrl: string;
  viewCount: number;
  likeCount: number;
  duration: string;
  privacy: string;
}

interface MonthlyCount {
  month: string;
  count: number;
}

interface ChannelAnalyticsData {
  totalVideos: number;
  totalViews: number;
  totalLikes: number;
  totalPlaylists: number;
  avgViewsPerVideo: number;
  avgLikesPerVideo: number;
  likeRatio: number;
  publicCount: number;
  unlistedCount: number;
  privateCount: number;
  topVideos: TopVideo[];
  uploadTrend: MonthlyCount[];
  dailyTrend: DailyCount[];
  titleDailyTrend: DailyCount[];
  allHistoricalVideos?: HistoricalVideo[];
}

// ── Formatting helpers ──────────────────────────────────────────────────────

function formatNum(n: number): string {
  if (n >= 1_000_000)
    return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  return n.toLocaleString();
}

// ── Sub-components ──────────────────────────────────────────────────────────

/** Animated number that counts up from 0 to value on mount */
function CountUp({
  value,
  format,
}: {
  value: number;
  format?: (n: number) => string;
}) {
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setDisplay(value);
      return;
    }

    let rafId = 0;
    const duration = 300;
    const startTime = performance.now();
    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(value * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return <>{format ? format(display) : formatNum(display)}</>;
}

/** Single KPI stat card */
function StatCard({
  label,
  value,
  sub,
  icon,
  accent = false,
  raw,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ReactNode;
  accent?: boolean;
  raw?: number;
}) {
  return (
    <div
      className={`flex flex-col gap-2 p-4 rounded-xl border transition-colors duration-150 motion-reduce:transition-none group min-w-0 ${
        accent
          ? "bg-accent/10 border-accent/30 hover:border-accent/45"
          : "bg-elevated/40 border-border-subtle hover:border-border-medium"
      }`}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span
          className={`text-xs font-semibold truncate ${accent ? "text-accent" : "text-text-secondary"}`}
        >
          {label}
        </span>
        <span
          className={`shrink-0 ${accent ? "text-accent" : "text-text-muted"} opacity-80 group-hover:opacity-100 transition-opacity duration-150 motion-reduce:transition-none`}
        >
          {icon}
        </span>
      </div>
      <div className="flex items-baseline gap-2 min-w-0">
        <span
          className={`text-2xl font-bold tabular-nums tracking-tight truncate ${accent ? "text-accent" : "text-text-primary"}`}
        >
          {raw !== undefined ? <CountUp value={raw} /> : value}
        </span>
      </div>
      {sub && (
        <span className="text-xs text-text-muted font-medium tabular-nums truncate">
          {sub}
        </span>
      )}
    </div>
  );
}

/** Sparkline bar chart for upload trend */
function UploadSparkline({ data }: { data: MonthlyCount[] }) {
  if (!data || data.length === 0) return null;
  const max = Math.max(...data.map((d) => d.count), 1);

  return (
    <div className="flex flex-col gap-2 min-w-0">
      <span className="text-xs font-semibold text-text-secondary">
        Upload trend - last 12 months
      </span>
      <div className="flex items-end gap-1 h-20 min-w-0">
        {data.map((d) => {
          const pct = (d.count / max) * 100;
          const shortMonth = d.month.slice(5); // "MM"
          return (
            <div
              key={d.month}
              className="group/bar flex-1 min-w-0 flex flex-col items-center gap-1 relative h-full justify-end"
            >
              {/* Tooltip */}
              <div className="absolute bottom-full mb-1.5 left-1/2 -translate-x-1/2 pointer-events-none opacity-0 group-hover/bar:opacity-100 transition-opacity duration-150 motion-reduce:transition-none z-10">
                <div className="bg-elevated border border-border-medium rounded-md px-2 py-1 whitespace-nowrap shadow-sm">
                  <span className="text-xs font-semibold text-text-primary tabular-nums">
                    {d.count}
                  </span>
                  <span className="text-xs text-text-muted ml-1.5 tabular-nums">
                    {d.month}
                  </span>
                </div>
              </div>
              <div
                className="w-full rounded-t-sm transition-colors duration-150 motion-reduce:transition-none bg-accent/50 group-hover/bar:bg-accent"
                style={{
                  height: `${Math.max(pct, 4)}%`,
                }}
              />
              <span className="text-xs text-text-muted tabular-nums leading-none">
                {shortMonth}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Privacy distribution mini-donut using SVG */
function PrivacyDonut({
  pub,
  unl,
  priv,
  total,
}: {
  pub: number;
  unl: number;
  priv: number;
  total: number;
}) {
  if (total === 0) return null;

  const segments = [
    { label: "Public", count: pub, color: "#4ade80" },
    { label: "Unlisted", count: unl, color: "#f97316" },
    { label: "Private", count: priv, color: "#71717a" },
  ].filter((s) => s.count > 0);

  // Build SVG arc segments
  const R = 28;
  const cx = 36;
  const cy = 36;
  const circumference = 2 * Math.PI * R;

  let cumulativePct = 0;
  const arcSegments = segments.map((seg) => {
    const pct = seg.count / total;
    const dashArray = `${pct * circumference} ${circumference}`;
    const offset = circumference * (1 - cumulativePct);
    cumulativePct += pct;
    return { ...seg, dashArray, offset };
  });

  return (
    <div className="flex items-center gap-4">
      <svg
        width="72"
        height="72"
        viewBox="0 0 72 72"
        className="shrink-0 -rotate-90"
      >
        {arcSegments.map((seg) => (
          <circle
            key={seg.label}
            cx={cx}
            cy={cy}
            r={R}
            fill="none"
            stroke={seg.color}
            strokeWidth="10"
            strokeDasharray={seg.dashArray}
            strokeDashoffset={seg.offset}
            strokeLinecap="butt"
          />
        ))}
        {/* Inner hole */}
        <circle cx={cx} cy={cy} r={21} className="fill-elevated" />
      </svg>
      <div className="flex flex-col gap-1.5 flex-1 min-w-0">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center gap-2 min-w-0">
            <div
              className="w-2.5 h-2.5 rounded-sm shrink-0"
              style={{ background: seg.color }}
              aria-hidden="true"
            />
            <span className="text-xs text-text-secondary font-medium truncate">
              {seg.label}
            </span>
            <span className="text-xs font-semibold text-text-primary tabular-nums ml-auto shrink-0">
              {seg.count}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Top video row */
function TopVideoRow({
  video,
  rank,
  maxViews,
}: {
  video: TopVideo;
  rank: number;
  maxViews: number;
}) {
  const pct = maxViews > 0 ? (video.viewCount / maxViews) * 100 : 0;
  const privacyColors: Record<string, string> = {
    public: "text-success",
    unlisted: "text-accent",
    private: "text-text-muted",
  };
  const privColor =
    privacyColors[video.privacy?.toLowerCase()] ?? "text-text-muted";

  return (
    <div className="group flex items-center gap-3 py-2 border-b border-border-subtle/50 last:border-0 hover:bg-elevated/40 rounded-lg px-2 -mx-2 transition-colors duration-150 motion-reduce:transition-none min-w-0">
      {/* Rank */}
      <span
        className={`text-xs font-bold tabular-nums w-5 text-center shrink-0 ${
          rank === 1
            ? "text-warning"
            : rank === 2
              ? "text-text-secondary"
              : rank === 3
                ? "text-accent"
                : "text-text-muted"
        }`}
      >
        {rank}
      </span>

      {/* Thumbnail */}
      <div className="w-14 h-8 rounded overflow-hidden shrink-0 bg-base border border-border-subtle/50">
        {video.thumbnailUrl ? (
          <img
            src={video.thumbnailUrl}
            alt={video.title}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-elevated flex items-center justify-center">
            <Play size={14} className="text-text-muted" aria-hidden="true" />
          </div>
        )}
      </div>

      {/* Title + bar */}
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <span className="text-xs font-semibold text-text-primary truncate leading-tight">
          {video.title}
        </span>
        <div className="w-full h-[3px] bg-elevated rounded-full overflow-hidden">
          <div
            className="h-full rounded-full bg-accent/70 group-hover:bg-accent transition-colors duration-150 motion-reduce:transition-none"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Stats */}
      <div className="flex flex-col items-end gap-0.5 shrink-0">
        <span className="text-xs font-semibold text-text-primary tabular-nums">
          {formatNum(video.viewCount)}
        </span>
        <span className={`text-xs font-medium capitalize ${privColor}`}>
          {video.privacy || "-"}
        </span>
      </div>
    </div>
  );
}

// ── Main Component ──────────────────────────────────────────────────────────

interface ChannelAnalyticsProps {
  /** Trigger re-fetch when this changes (e.g. after a sync) */
  refreshKey?: number;
  onDateFilter?: (date: string) => void;
  heatmapOnly?: boolean;
  /** Words to exclude from the heatmap (filters by video title) */
  excludeWords?: string[];
}

export default function ChannelAnalytics({
  refreshKey = 0,
  onDateFilter,
  heatmapOnly = false,
  excludeWords = [],
}: ChannelAnalyticsProps) {
  const [data, setData] = useState<ChannelAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [heatmapSource, setHeatmapSource] = useState<"upload" | "title">(
    "title",
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await GetChannelAnalytics();
      setData(res as unknown as ChannelAnalyticsData);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Failed to load analytics";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const heatmapStats = useMemo<DailyCount[]>(() => {
    if (!data?.allHistoricalVideos || data.allHistoricalVideos.length === 0) {
      return heatmapSource === "upload"
        ? (data?.dailyTrend ?? [])
        : (data?.titleDailyTrend ?? []);
    }

    const lowerWords = excludeWords.map((w) => w.toLowerCase());
    const notExcluded = (title: string) =>
      lowerWords.length === 0 ||
      !lowerWords.some((w) => title.toLowerCase().includes(w));

    const items: DailyActivityItem[] = [];
    for (const v of data.allHistoricalVideos) {
      const title = v.title ?? "";
      if (!notExcluded(title)) continue;
      const uploadDate = v.published?.substring(0, 10) || "";
      const dateKey =
        heatmapSource === "title"
          ? extractTitleDate(title) || uploadDate
          : uploadDate;
      if (!dateKey) continue;
      items.push({
        date: dateKey,
        game: resolveSessionGameName(title, v.gameTag),
        hours: parseDurationToHours(v.duration),
      });
    }

    return aggregateDailyActivity(items);
  }, [
    excludeWords,
    data?.allHistoricalVideos,
    data?.dailyTrend,
    data?.titleDailyTrend,
    heatmapSource,
  ]);

  // ── Skeleton ──────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="py-5 animate-pulse motion-reduce:animate-none min-w-0">
        {!heatmapOnly && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-24 rounded-xl bg-elevated/50 border border-border-subtle"
              />
            ))}
          </div>
        )}
        <div className="h-48 rounded-xl bg-elevated/50 border border-border-subtle" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="flex flex-col items-center justify-center gap-3 my-5 py-10 px-6 rounded-xl border border-destructive/30 bg-destructive/10 text-destructive text-center"
      >
        <div className="flex items-center gap-2 text-sm font-medium">
          <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
        <button
          type="button"
          onClick={load}
          className="btn btn-sm btn-secondary"
        >
          <RefreshCw size={14} aria-hidden="true" />
          Retry
        </button>
      </div>
    );
  }

  if (!data || data.totalVideos === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 my-5 py-14 px-6 rounded-xl border border-border-subtle bg-elevated/30 text-center">
        <BarChart3 size={24} className="text-text-muted" aria-hidden="true" />
        <p className="text-sm font-semibold text-text-primary">
          No analytics data yet
        </p>
        <p className="text-xs text-text-muted max-w-xs">
          Sync your channel first to view metrics and activity.
        </p>
      </div>
    );
  }

  const maxViews = data.topVideos?.[0]?.viewCount ?? 1;

  return (
    <div className="flex flex-col gap-5 py-5 animate-fadeIn motion-reduce:animate-none min-w-0">
      {/* ── Row 1: KPI Cards ─────────────────────────────────────────────── */}
      {!heatmapOnly && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard
            label="Total views"
            value={formatNum(data.totalViews)}
            raw={data.totalViews}
            sub={`Avg ${formatNum(Math.round(data.avgViewsPerVideo))} / video`}
            accent
            icon={<Eye size={14} aria-hidden="true" />}
          />
          <StatCard
            label="Total likes"
            value={formatNum(data.totalLikes)}
            raw={data.totalLikes}
            sub={`${data.likeRatio.toFixed(2)}% like ratio`}
            icon={<ThumbsUp size={14} aria-hidden="true" />}
          />
          <StatCard
            label="Videos"
            value={data.totalVideos}
            raw={data.totalVideos}
            sub={`${data.totalPlaylists} playlist${data.totalPlaylists !== 1 ? "s" : ""}`}
            icon={<Video size={14} aria-hidden="true" />}
          />
          <StatCard
            label="Avg likes / video"
            value={formatNum(Math.round(data.avgLikesPerVideo))}
            raw={Math.round(data.avgLikesPerVideo)}
            sub={`${data.publicCount} public - ${data.unlistedCount} unlisted - ${data.privateCount} private`}
            icon={<FileText size={14} aria-hidden="true" />}
          />
        </div>
      )}

      {/* ── Row 2: Contribution Heatmap ─────────────────────────────────────────────── */}
      {(data.dailyTrend?.length > 0 || data.titleDailyTrend?.length > 0) && (
        <div className="bg-elevated/30 border border-border-subtle rounded-xl p-4 flex flex-col gap-4 min-w-0">
          <ContributionHeatmap
            stats={heatmapStats}
            label={heatmapSource === "upload" ? "upload" : "recording"}
            metricSource={heatmapSource}
            onMetricChange={setHeatmapSource}
            onDateClick={onDateFilter}
          />
        </div>
      )}

      {/* ── Row 3: Top Videos + Side panels ─────────────────────────────── */}
      {!heatmapOnly && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] xl:grid-cols-[minmax(0,1fr)_minmax(320px,420px)] gap-4 min-w-0">
          <div className="bg-elevated/30 border border-border-subtle rounded-xl p-4 flex flex-col gap-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-text-secondary">
                Top videos by views
              </span>
              <Star size={14} className="text-text-muted shrink-0" aria-hidden="true" />
            </div>
            {(data.topVideos ?? []).length === 0 ? (
              <p className="text-xs text-text-muted py-4">
                No videos available yet.
              </p>
            ) : (
              <div className="flex flex-col">
                {(data.topVideos ?? []).map((v, i) => (
                  <TopVideoRow
                    key={v.id}
                    video={v}
                    rank={i + 1}
                    maxViews={maxViews}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Right column: Privacy breakdown + Trend */}
          <div className="flex flex-col gap-4 min-w-0">
            {/* Privacy donut */}
            <div className="bg-elevated/30 border border-border-subtle rounded-xl p-4 flex flex-col gap-3 min-w-0">
              <span className="text-xs font-semibold text-text-secondary">
                Privacy distribution
              </span>
              <PrivacyDonut
                pub={data.publicCount}
                unl={data.unlistedCount}
                priv={data.privateCount}
                total={data.totalVideos}
              />
            </div>

            {/* Upload trend sparkline */}
            {data.uploadTrend && data.uploadTrend.length > 0 && (
              <div className="bg-elevated/30 border border-border-subtle rounded-xl p-4 min-w-0">
                <UploadSparkline data={data.uploadTrend} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
