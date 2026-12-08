import type { BacklogStatus, SteamGameInsight } from "../../utils/steamInsightsUtils";

export type PlayLogStatusFilter = "all" | BacklogStatus;
export type RecordingFilter = "all" | "recorded" | "unrecorded";
export type PlayLogSortMode = "status" | "hours" | "videos" | "name";

export interface PlayLogStatusMeta {
  readonly value: BacklogStatus;
  readonly label: string;
  readonly badgeClass: string;
  readonly sortWeight: number;
}

export const PLAY_LOG_STATUS_META: readonly PlayLogStatusMeta[] = [
  {
    value: "playing",
    label: "Playing",
    badgeClass: "bg-accent/15 text-accent border-accent/25",
    sortWeight: 0,
  },
  {
    value: "played",
    label: "Played",
    badgeClass: "bg-sky-500/15 text-sky-400 border-sky-500/25",
    sortWeight: 1,
  },
  {
    value: "completed",
    label: "Completed",
    badgeClass: "bg-emerald-500/15 text-emerald-400 border-emerald-500/25",
    sortWeight: 2,
  },
  {
    value: "up_next",
    label: "Up next",
    badgeClass: "bg-amber-500/15 text-amber-400 border-amber-500/25",
    sortWeight: 3,
  },
  {
    value: "on_hold",
    label: "On hold",
    badgeClass: "bg-zinc-500/15 text-zinc-300 border-zinc-500/25",
    sortWeight: 4,
  },
  {
    value: "dropped",
    label: "Dropped",
    badgeClass: "bg-red-500/15 text-red-400 border-red-500/25",
    sortWeight: 5,
  },
  {
    value: "candidate",
    label: "Candidate",
    badgeClass: "bg-elevated text-foreground-muted border-border-subtle",
    sortWeight: 6,
  },
];

const STATUS_META_BY_VALUE = new Map<BacklogStatus, PlayLogStatusMeta>(
  PLAY_LOG_STATUS_META.map((item) => [item.value, item]),
);

export const RECORDABLE_PLAY_LOG_STATUSES = new Set<BacklogStatus>([
  "playing",
  "played",
  "completed",
  "on_hold",
  "dropped",
]);

export function getPlayLogStatusMeta(status: BacklogStatus): PlayLogStatusMeta {
  return STATUS_META_BY_VALUE.get(status) ?? PLAY_LOG_STATUS_META[PLAY_LOG_STATUS_META.length - 1];
}

export function matchesRecordingFilter(
  ytVideosCount: number,
  filter: RecordingFilter,
): boolean {
  if (filter === "recorded") {
    return ytVideosCount > 0;
  }
  if (filter === "unrecorded") {
    return ytVideosCount <= 0;
  }
  return true;
}

export function formatPlayHours(hours: number): string {
  return hours % 1 === 0 ? `${hours}h` : `${hours.toFixed(1)}h`;
}

export function formatRecordingSummary(videosCount: number, recordedHours: number): string {
  const videoLabel = videosCount === 1 ? "1 video" : `${videosCount} videos`;
  if (recordedHours > 0) {
    return `${videoLabel} · ${formatPlayHours(recordedHours)}`;
  }
  return videoLabel;
}

export function getNotesPreview(notes: string | undefined): string {
  if (!notes) {
    return "";
  }
  const firstNonEmptyLine = notes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstNonEmptyLine ?? "";
}

export function getPlayLogErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  return "Failed to save play log changes";
}

export type LoggedSteamGame = SteamGameInsight & { readonly backlogStatus: BacklogStatus };

export function sortPlayLogGames(
  games: readonly LoggedSteamGame[],
  sortBy: PlayLogSortMode,
): LoggedSteamGame[] {
  return games.slice().sort((a, b) => {
    switch (sortBy) {
      case "hours":
        return b.playtimeHours - a.playtimeHours || a.name.localeCompare(b.name);
      case "videos":
        return (
          b.ytVideosCount - a.ytVideosCount ||
          b.ytRecordedHours - a.ytRecordedHours ||
          a.name.localeCompare(b.name)
        );
      case "name":
        return a.name.localeCompare(b.name);
      case "status": {
        const weightDiff =
          getPlayLogStatusMeta(a.backlogStatus).sortWeight -
          getPlayLogStatusMeta(b.backlogStatus).sortWeight;
        if (weightDiff !== 0) {
          return weightDiff;
        }
        const rankA = a.backlogRank ?? Number.MAX_SAFE_INTEGER;
        const rankB = b.backlogRank ?? Number.MAX_SAFE_INTEGER;
        return rankA !== rankB ? rankA - rankB : a.name.localeCompare(b.name);
      }
    }
  });
}
