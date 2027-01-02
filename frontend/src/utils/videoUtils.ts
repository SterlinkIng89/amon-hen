import {
  VideoFile,
  VideoGroup,
  GameProfile,
  YTVideo,
  VideoGroupYT,
  LibraryGroupMode,
  ChannelGroupMode,
} from "../types";

const STANDARD_VARS = ["game", "date", "episode", "event", "gamemode"];

export function formatSize(b: number) {
  return b >= 1073741824
    ? (b / 1073741824).toFixed(2) + " GB"
    : (b / 1048576).toFixed(2) + " MB";
}

export function formatName(n: string) {
  return n.replace(/\.[^/.]+$/, "");
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  if (h > 0) {
    return `${h}:${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
  }
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

/**
 * Parses and formats a raw duration string or number (ISO 8601 like PT1H23M45S,
 * raw seconds "3600", or formatted "1:23:45") into a readable duration string.
 */
export function formatVideoDuration(raw?: string | number | null): string {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw === "number") {
    if (isNaN(raw) || raw < 0) return "";
    return formatDuration(raw);
  }
  const str = raw.trim();
  if (!str) return "";

  // ISO 8601 duration: PT#H#M#S
  const isoMatch = str.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (isoMatch && (isoMatch[1] || isoMatch[2] || isoMatch[3])) {
    const h = parseInt(isoMatch[1] || "0", 10);
    const m = parseInt(isoMatch[2] || "0", 10);
    const s = parseInt(isoMatch[3] || "0", 10);
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
    }
    return `${m}:${s.toString().padStart(2, "0")}`;
  }

  // Already formatted string like "1:23:45" or "12:34"
  if (/^\d+:\d{2}(:\d{2})?$/.test(str)) {
    return str;
  }

  // Numeric seconds string like "3600" or "120.5"
  const sec = parseFloat(str);
  if (!isNaN(sec) && sec >= 0) {
    return formatDuration(sec);
  }

  return "";
}

/**
 * Extracts a concise display time (e.g. "14:30") from an ISO 8601 timestamp string.
 */
export function formatPublishedTime(isoDate?: string | null): string {
  if (!isoDate) return "";
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}


export function formatTimeWithSubseconds(sec: number): string {
  const clamped = Math.max(0, sec);
  const totalTenths = Math.round(clamped * 10);
  const ms = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}.${ms}`;
  }
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}.${ms}`;
}

export function computeInitialClipRange(
  anchorTime: number,
  totalDuration: number,
): { inPoint: number; outPoint: number } {
  const safeDuration = Math.max(totalDuration, 0.1);
  if (safeDuration <= 30) {
    return { inPoint: 0, outPoint: safeDuration };
  }

  let inP = Math.max(0, anchorTime - 15);
  let outP = Math.min(safeDuration, anchorTime + 15);

  if (inP === 0) {
    outP = Math.min(safeDuration, 30);
  } else if (outP === safeDuration) {
    inP = Math.max(0, safeDuration - 30);
  }

  return { inPoint: inP, outPoint: outP };
}

export function computeDefaultClipTitle(videoName: string, gameTag?: string): string {
  const base = formatName(videoName);
  const tag = gameTag?.trim();
  if (tag) {
    return `${tag} - ${base} - Clip`;
  }
  return `${base} - Clip`;
}

export function extractDatePart(filename: string, modTime?: number): string {
  const stem = filename.replace(/\.[^/.]+$/, "");

  // 1. OBS Pattern (YYYY-MM-DD)
  const obsPattern = /(?:^|_|-|\s)(\d{4})-(\d{2})-(\d{2})(?:_|-|\s|$)/;
  const obsMatch = stem.match(obsPattern);

  // 2. US/EU Pattern (MM-DD-YYYY or DD-MM-YYYY)
  const usPattern = /(?:^|_|-|\s)(\d{1,2})-(\d{1,2})-(\d{4})(?:_|-|\s|$)/;
  const usMatch = stem.match(usPattern);

  if (obsMatch) {
    const [, year, month, day] = obsMatch;
    return `${parseInt(day)}/${month.padStart(2, "0")}/${year.slice(-2)}`;
  } else if (usMatch) {
    const [, p1, p2, year] = usMatch;
    let day = p2;
    let month = p1;
    if (parseInt(p1) > 12) {
      day = p1;
      month = p2;
    }
    return `${parseInt(day)}/${month.padStart(2, "0")}/${year.slice(-2)}`;
  } else {
    const d = modTime ? new Date(modTime) : new Date();
    return `${d.getDate()}/${(d.getMonth() + 1).toString().padStart(2, "0")}/${d.getFullYear().toString().slice(-2)}`;
  }
}

export function resolveVideoContentType(
  durationSecs?: number | null,
  explicitType?: string,
): "vod" | "clip" | undefined {
  if (explicitType === "clip" || explicitType === "vod") {
    return explicitType;
  }
  if (durationSecs !== undefined && durationSecs !== null && durationSecs > 0) {
    return durationSecs < 120 ? "clip" : "vod";
  }
  return undefined;
}

export function generateYouTubeTitle(
  filename: string,
  game?: string,
  episode?: number,
  profile?: GameProfile,
  event?: string,
  gameMode?: string,
  customVars?: Record<string, string>,
  modTime?: number,
  titleSeparator?: string,
  contentType?: "vod" | "clip",
): string {
  const datePart = extractDatePart(filename, modTime);
  const sep = titleSeparator || " — ";

  if (!game) return datePart;

  if (profile && profile.type === "multiplayer") {
    let template = profile.titleTemplate || "{event} - {gamemode} - {date}";
    let res = template.replace(/\{game\}/gi, game);
    res = res.replace(/\{event\}/gi, event || "Title");
    res = res.replace(/\{gamemode\}/gi, gameMode || "Mode");
    res = res.replace(/\{date\}/gi, datePart);
    res = res.replace(/\{episode\}/gi, (episode || 0).toString());

    const detectedCustomVars = extractCustomVars(template);
    detectedCustomVars.forEach((k) => {
      const v = customVars?.[k];
      const val = v || k.charAt(0).toUpperCase() + k.slice(1);
      res = res.replace(new RegExp(`\\{${k}\\}`, "gi"), val);
    });

    // Cleanup multiple adjacent hyphens or spaces resulting from empty variables
    res = res.replace(/(?:\s*-\s*){2,}/g, " - ");
    res = res.replace(/^\s*-\s*/, "");
    res = res.replace(/\s*-\s*$/, "");

    return res;
  }

  if (contentType === "clip") {
    let clipTitle = event?.trim() || "";
    if (!clipTitle) {
      const stem = filename.replace(/\.[^/.]+$/, "");
      const cleanStem = stem
        .replace(/(?:^|_|-|\s)\d{4}-\d{2}-\d{2}(?:_|-|\s|$)/, "")
        .replace(/^[_\-\s]+|[_\-\s]+$/g, "");
      clipTitle = cleanStem || "Clip";
    }
    return `${game}${sep}${datePart}${sep}${clipTitle}`;
  }

  const epSuffix = episode && episode > 0 ? `${sep}${episode}` : "";

  return `${game}${sep}${datePart}${epSuffix}`;
}

export function resolveDisplayTitle(
  video: VideoFile,
  profiles?: Record<string, GameProfile>,
  titleSeparator?: string,
): string {
  if (video.youtubeTitle && video.youtubeTitle.trim() !== "") {
    return video.youtubeTitle;
  }
  const profile = video.game && profiles ? profiles[video.game] : undefined;
  const contentType = resolveVideoContentType(
    video.durationSecs,
    video.contentType,
  );
  return generateYouTubeTitle(
    video.name,
    video.game,
    video.episode,
    profile,
    video.event,
    video.gameMode,
    video.customVars,
    video.modTime,
    titleSeparator,
    contentType,
  );
}

export function computeExpectedLocalTitle(
  video: VideoFile,
  profiles?: Record<string, GameProfile>,
  titleSeparator?: string,
): string {
  const profile = video.game && profiles ? profiles[video.game] : undefined;
  const contentType = resolveVideoContentType(
    video.durationSecs,
    video.contentType,
  );
  return generateYouTubeTitle(
    video.name,
    video.game,
    video.episode,
    profile,
    video.event,
    video.gameMode,
    video.customVars,
    video.modTime,
    titleSeparator,
    contentType,
  );
}

/**
 * Transforms characters forbidden on Windows/macOS/Linux filesystems and ASCII hyphens
 * into YouTube-safe Unicode equivalents so drag-and-drop uploads preserve slashes, colons,
 * separators, and single spacing. Mirrors backend `sanitizeFilename`.
 */
export function sanitizeExportFilename(name: string): string {
  const cleaned = name
    .replace(/[/\\]/g, "\u2215")
    .replace(/:/g, "\u2236")
    .replace(/\|/g, "\u2223")
    .replace(/"/g, "''")
    .replace(/-/g, "\u2013")
    // eslint-disable-next-line no-control-regex
    .replace(/[*?<>\r\n\t\x00-\x1f]/g, "")
    .replace(/\u2013+/g, "\u2013")
    .replace(/\s+/g, " ")
    .replace(/^[ .\u2013]+|[ .\u2013]+$/g, "");
  return cleaned || "video";
}

export function normalizeTitleForComparison(title?: string): string {
  if (!title) return "";
  return title
    .trim()
    .replace(/[\u2215\u2044\uff0f]/g, "/")
    .replace(/[\u2236\uff1a]/g, ":")
    .replace(/\s*[—–\-|\u2223\uff5c]\s*/g, " - ");
}

export function titlesMatch(a?: string, b?: string): boolean {
  return normalizeTitleForComparison(a) === normalizeTitleForComparison(b);
}

export function isVideoTitleMismatched(
  video: VideoFile,
  profiles?: Record<string, GameProfile>,
): boolean {
  if (!video.youtubeId || !video.remoteYouTubeTitle) return false;
  const expected = computeExpectedLocalTitle(video, profiles);
  return Boolean(expected && !titlesMatch(video.remoteYouTubeTitle, expected));
}

export function toLocalDateKey(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function formatGroupLabel(k: string) {
  const today = toLocalDateKey(Date.now());
  const yesterday = toLocalDateKey(Date.now() - 86400000);
  if (k === today) return "Today";
  if (k === yesterday) return "Yesterday";
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function groupByDay(videos: VideoFile[]): VideoGroup[] {
  // Preserve caller's order — do NOT re-sort here.
  const map = new Map<string, VideoFile[]>();
  for (const v of videos) {
    const k = toLocalDateKey(v.modTime);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(v);
  }
  return Array.from(map.entries()).map(([dateKey, vs]) => ({
    dateKey,
    label: formatGroupLabel(dateKey),
    videos: vs,
  }));
}

/** Returns a human-readable label for a folder path. */
export function folderLabel(f: string): string {
  const normalized = f.replace(/[/\\]+$/, "");
  if (/^[a-zA-Z]:$/.test(normalized)) return normalized + "\\";
  const parts = normalized.split(/[/\\]/);
  const last = parts[parts.length - 1];
  return last || normalized;
}

export function groupVideos(
  videos: VideoFile[],
  mode: LibraryGroupMode,
  queuedPaths?: ReadonlySet<string>,
): VideoGroup[] {
  if (mode === "none") {
    return [];
  }
  if (mode === "date") {
    return groupByDay(videos);
  }
  if (mode === "game") {
    const map = new Map<string, VideoFile[]>();
    for (const v of videos) {
      const key = v.game?.trim() || "Untagged";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(v);
    }
    return Array.from(map.entries()).map(([key, vs]) => ({
      dateKey: `game:${key}`,
      label: key,
      videos: vs,
    }));
  }
  if (mode === "status") {
    const pendingVideos: VideoFile[] = [];
    const queuedVideos: VideoFile[] = [];
    const uploadedVideos: VideoFile[] = [];

    for (const v of videos) {
      if (Boolean(v.youtubeId)) {
        uploadedVideos.push(v);
      } else if (queuedPaths?.has(v.path)) {
        queuedVideos.push(v);
      } else {
        pendingVideos.push(v);
      }
    }

    const groups: VideoGroup[] = [];
    if (pendingVideos.length > 0) {
      groups.push({
        dateKey: "status:pending",
        label: "Pending Upload",
        videos: pendingVideos,
      });
    }
    if (queuedVideos.length > 0) {
      groups.push({
        dateKey: "status:queued",
        label: "Queued",
        videos: queuedVideos,
      });
    }
    if (uploadedVideos.length > 0) {
      groups.push({
        dateKey: "status:uploaded",
        label: "Uploaded to YouTube",
        videos: uploadedVideos,
      });
    }
    return groups;
  }
  if (mode === "folder") {
    const map = new Map<string, VideoFile[]>();
    for (const v of videos) {
      const key = v.folder;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(v);
    }
    return Array.from(map.entries()).map(([key, vs]) => ({
      dateKey: `folder:${key}`,
      label: folderLabel(key),
      videos: vs,
    }));
  }
  return [];
}

// extractTitleDate attempts to parse a recording date from a video title.
// Returns a zero-padded "YYYY-MM-DD" string, or "" if no date is found.
// Priority: ISO (YYYY-MM-DD) → compact (YYYYMMDD) → space (YYYY MM DD) → DD/MM/YY
export function extractTitleDate(title: string): string {
  // 1. Explicit ISO: YYYY-MM-DD
  const isoMatch = title.match(/\b(\d{4})[-./](\d{1,2})[-./](\d{1,2})\b/);
  if (isoMatch) {
    const [, y, mo, d] = isoMatch;
    const yi = parseInt(y),
      moi = parseInt(mo),
      di = parseInt(d);
    if (
      yi >= 2000 &&
      yi <= 2099 &&
      moi >= 1 &&
      moi <= 12 &&
      di >= 1 &&
      di <= 31
    ) {
      return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
    }
  }

  // 2. Compact YYYYMMDD (8 consecutive digits at word boundary)
  const compactMatch = title.match(/\b(\d{4})(\d{2})(\d{2})\b/);
  if (compactMatch) {
    const [, y, mo, d] = compactMatch;
    const yi = parseInt(y),
      moi = parseInt(mo),
      di = parseInt(d);
    if (
      yi >= 2000 &&
      yi <= 2099 &&
      moi >= 1 &&
      moi <= 12 &&
      di >= 1 &&
      di <= 31
    ) {
      return `${y}-${mo}-${d}`;
    }
  }

  // 3. Space-separated YYYY MM DD
  const spaceMatch = title.match(/\b(\d{4})\s+(\d{1,2})\s+(\d{1,2})\b/);
  if (spaceMatch) {
    const [, y, mo, d] = spaceMatch;
    const yi = parseInt(y),
      moi = parseInt(mo),
      di = parseInt(d);
    if (
      yi >= 2000 &&
      yi <= 2099 &&
      moi >= 1 &&
      moi <= 12 &&
      di >= 1 &&
      di <= 31
    ) {
      return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
    }
  }

  // 4. DD/MM/YY or DD/MM/YYYY with various separators
  // Use matchAll to try all occurrences — skip any where the "day" is 4 digits (that's a year)
  const dmyRe = /\b(\d{1,2})[/／∕⁄.\-](\d{1,2})[/／∕⁄.\-](\d{2,4})\b/g;
  for (const m of title.matchAll(dmyRe)) {
    const [, part1, part2, part3] = m;
    if (part1.length === 4) continue; // skip YYYY-first false matches
    const day = part1,
      month = part2;
    const year = part3.length === 2 ? `20${part3}` : part3;
    const yi = parseInt(year),
      moi = parseInt(month),
      di = parseInt(day);
    if (
      yi >= 2000 &&
      yi <= 2099 &&
      moi >= 1 &&
      moi <= 12 &&
      di >= 1 &&
      di <= 31
    ) {
      return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    }
  }

  return "";
}

export function groupByDayYT(
  videos: YTVideo[],
  sortMode: string,
): VideoGroupYT[] {
  const map = new Map<string, YTVideo[]>();
  for (const v of videos) {
    let k = "";
    if (sortMode === "title_date") {
      const parsed = extractTitleDate(v.title);
      k =
        parsed !== ""
          ? parsed
          : toLocalDateKey(new Date(v.publishedAt).getTime());
    } else {
      k = toLocalDateKey(new Date(v.publishedAt).getTime());
    }

    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(v);
  }
  // formatGroupLabel expects YYYY-MM-DD
  return Array.from(map.entries()).map(([dateKey, vs]) => ({
    dateKey,
    label: formatGroupLabel(dateKey),
    videos: vs,
  }));
}

export function extractGamePrefixFromTitle(title?: string): string {
  if (!title) return "";
  const match = title.match(/^(.+?)(\s+[—–\-|\u2223]\s+.*)$/);
  if (match && extractTitleDate(match[1]) === "") {
    return match[1].trim();
  }
  return "";
}

interface GroupTarget {
  key: string;
  label: string;
}

function groupEntriesBy<T>(
  items: T[],
  prefix: string,
  resolveGroup: (item: T) => GroupTarget,
): { dateKey: string; label: string; videos: T[] }[] {
  const map = new Map<string, { label: string; videos: T[] }>();
  for (const item of items) {
    const { key, label } = resolveGroup(item);
    let entry = map.get(key);
    if (!entry) {
      entry = { label, videos: [] };
      map.set(key, entry);
    }
    entry.videos.push(item);
  }
  return Array.from(map.entries()).map(([key, { label, videos }]) => ({
    dateKey: `${prefix}:${key}`,
    label,
    videos,
  }));
}

const PRIVACY_DISPLAY_NAMES: Record<string, string> = {
  public: "Public",
  unlisted: "Unlisted",
  private: "Private",
};

const MONETIZATION_DISPLAY_NAMES: Record<string, string> = {
  monetized: "Monetized",
  limited: "Limited",
  demonetized: "Demonetized",
};

export function groupVideosYT(
  videos: YTVideo[],
  groupMode: ChannelGroupMode,
  sortMode: string,
): VideoGroupYT[] {
  if (groupMode === "none") {
    return [];
  }
  if (groupMode === "date") {
    return groupByDayYT(videos, sortMode);
  }
  if (groupMode === "playlist") {
    return groupEntriesBy(videos, "playlist", (v) => {
      const label = v.playlistTitle?.trim() || "No Playlist";
      return { key: label, label };
    });
  }
  if (groupMode === "game") {
    return groupEntriesBy(videos, "game", (v) => {
      const label =
        v.gameTag?.trim() || extractGamePrefixFromTitle(v.title) || "Untagged";
      return { key: label, label };
    });
  }
  if (groupMode === "privacy") {
    return groupEntriesBy(videos, "privacy", (v) => {
      const raw = (v.privacy || "public").toLowerCase();
      const label =
        PRIVACY_DISPLAY_NAMES[raw] ||
        raw.charAt(0).toUpperCase() + raw.slice(1);
      return { key: raw, label };
    });
  }
  if (groupMode === "status") {
    return groupEntriesBy(videos, "status", (v) => {
      const raw = (v.monetizationStatus || "monetized").toLowerCase();
      const label =
        MONETIZATION_DISPLAY_NAMES[raw] ||
        raw.charAt(0).toUpperCase() + raw.slice(1);
      return { key: raw, label };
    });
  }
  return [];
}

export function extractCustomVars(template: string): string[] {
  if (!template) return [];
  const matches = [...template.matchAll(/\{([^}]+)\}/g)];
  return Array.from(new Set(matches.map((m) => m[1].toLowerCase()))).filter(
    (v) => !STANDARD_VARS.includes(v),
  );
}

export function extractOrderedInputVars(template: string): string[] {
  if (!template) return [];
  const matches = [...template.matchAll(/\{([^}]+)\}/g)];
  const allVars = matches.map((m) => m[1].toLowerCase());
  return Array.from(new Set(allVars)).filter(
    (v) => v !== "game" && v !== "date" && v !== "episode",
  );
}

export interface TitleSegment {
  text: string;
  isPlaceholder?: boolean;
  isGameTag?: boolean;
  varName?: string;
}

export interface TitleSegmentsResult {
  fullTitle: string;
  segments: TitleSegment[];
  hasPlaceholders: boolean;
}

export function getVideoTitleSegments(
  video: YTVideo | VideoFile,
  profile?: GameProfile,
): TitleSegmentsResult {
  // If YouTube video, check for game tag prefix
  if (!("path" in video)) {
    const ytVideo = video as YTVideo;
    const fullTitle = ytVideo.title || "";

    if (ytVideo.gameTag && fullTitle.startsWith(ytVideo.gameTag)) {
      const rest = fullTitle.slice(ytVideo.gameTag.length);
      const segments: TitleSegment[] = [
        { text: ytVideo.gameTag, isGameTag: true, isPlaceholder: false },
      ];
      if (rest.length > 0) {
        segments.push({ text: rest, isPlaceholder: false });
      }
      return {
        fullTitle,
        segments,
        hasPlaceholders: false,
      };
    }

    const match = fullTitle.match(/^(.+?)(\s+[—\-]\s+.*)$/);
    if (match && extractTitleDate(match[1]) === "") {
      return {
        fullTitle,
        segments: [
          { text: match[1], isGameTag: true, isPlaceholder: false },
          { text: match[2], isPlaceholder: false },
        ],
        hasPlaceholders: false,
      };
    }

    return {
      fullTitle,
      segments: [{ text: fullTitle, isPlaceholder: false }],
      hasPlaceholders: false,
    };
  }

  const localVideo = video as VideoFile;
  const isMultiplayer = profile && profile.type === "multiplayer";

  if (isMultiplayer) {
    const template = profile.titleTemplate || "{event} - {gamemode} - {date}";
    const datePart = extractDatePart(localVideo.name, localVideo.modTime);
    const customVars = localVideo.customVars || {};
    const segments: TitleSegment[] = [];

    const regex = /\{([^}]+)\}/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(template)) !== null) {
      const matchIndex = match.index;
      if (matchIndex > lastIndex) {
        const literalText = template.slice(lastIndex, matchIndex);
        segments.push({ text: literalText, isPlaceholder: false });
      }

      const varRaw = match[1];
      const varKey = varRaw.toLowerCase();

      if (varKey === "game") {
        const gameName = localVideo.game || "";
        segments.push({
          text: gameName,
          isGameTag: Boolean(gameName),
          isPlaceholder: false,
        });
      } else if (varKey === "date") {
        segments.push({ text: datePart, isPlaceholder: false });
      } else if (varKey === "episode") {
        const epVal = (localVideo.episode || 0).toString();
        segments.push({ text: epVal, isPlaceholder: false });
      } else if (varKey === "event") {
        if (localVideo.event && localVideo.event.trim() !== "") {
          segments.push({
            text: localVideo.event.trim(),
            isPlaceholder: false,
          });
        } else {
          segments.push({
            text: "Title",
            isPlaceholder: true,
            varName: "event",
          });
        }
      } else if (varKey === "gamemode" || varKey === "game_mode") {
        if (localVideo.gameMode && localVideo.gameMode.trim() !== "") {
          segments.push({
            text: localVideo.gameMode.trim(),
            isPlaceholder: false,
          });
        } else {
          segments.push({
            text: "Mode",
            isPlaceholder: true,
            varName: "gamemode",
          });
        }
      } else {
        // Custom variable
        const customVal = customVars[varKey] ?? customVars[varRaw];
        if (customVal && customVal.trim() !== "") {
          segments.push({ text: customVal.trim(), isPlaceholder: false });
        } else {
          const fallback = varKey.charAt(0).toUpperCase() + varKey.slice(1);
          segments.push({
            text: fallback,
            isPlaceholder: true,
            varName: varKey,
          });
        }
      }

      lastIndex = regex.lastIndex;
    }

    if (lastIndex < template.length) {
      segments.push({ text: template.slice(lastIndex), isPlaceholder: false });
    }

    const fullTitle = segments.map((s) => s.text).join("");
    const hasPlaceholders = segments.some((s) => s.isPlaceholder === true);

    return {
      fullTitle,
      segments,
      hasPlaceholders,
    };
  }

  // Not multiplayer profile
  if (localVideo.youtubeTitle) {
    const rawTitle = localVideo.youtubeTitle;
    const rawRegex = /\{([^}]+)\}/g;
    if (rawRegex.test(rawTitle)) {
      rawRegex.lastIndex = 0;
      const segments: TitleSegment[] = [];
      let lastIndex = 0;
      let match: RegExpExecArray | null;

      while ((match = rawRegex.exec(rawTitle)) !== null) {
        if (match.index > lastIndex) {
          segments.push({
            text: rawTitle.slice(lastIndex, match.index),
            isPlaceholder: false,
          });
        }
        segments.push({
          text: match[0],
          isPlaceholder: true,
          varName: match[1].toLowerCase(),
        });
        lastIndex = rawRegex.lastIndex;
      }
      if (lastIndex < rawTitle.length) {
        segments.push({
          text: rawTitle.slice(lastIndex),
          isPlaceholder: false,
        });
      }
      return {
        fullTitle: rawTitle,
        segments,
        hasPlaceholders: true,
      };
    }

    // Regular manual youtubeTitle
    if (localVideo.game && rawTitle.startsWith(localVideo.game)) {
      return {
        fullTitle: rawTitle,
        segments: [
          { text: localVideo.game, isGameTag: true, isPlaceholder: false },
          {
            text: rawTitle.slice(localVideo.game.length),
            isPlaceholder: false,
          },
        ],
        hasPlaceholders: false,
      };
    }

    return {
      fullTitle: rawTitle,
      segments: [{ text: rawTitle, isPlaceholder: false }],
      hasPlaceholders: false,
    };
  }

  // Default singleplayer title: Game — DD/MM/YY — Ep#
  const datePart = extractDatePart(localVideo.name, localVideo.modTime);
  const epSuffix =
    localVideo.episode && localVideo.episode > 0
      ? ` — ${localVideo.episode}`
      : "";

  if (localVideo.game) {
    const fullTitle = `${localVideo.game} — ${datePart}${epSuffix}`;
    return {
      fullTitle,
      segments: [
        { text: localVideo.game, isGameTag: true, isPlaceholder: false },
        { text: ` — ${datePart}${epSuffix}`, isPlaceholder: false },
      ],
      hasPlaceholders: false,
    };
  }

  const fullTitle = `${datePart}${epSuffix}`;
  return {
    fullTitle,
    segments: [{ text: fullTitle, isPlaceholder: false }],
    hasPlaceholders: false,
  };
}

export function hasUnfilledPlaceholders(
  video: VideoFile | YTVideo,
  profile?: GameProfile,
): boolean {
  return getVideoTitleSegments(video, profile).hasPlaceholders;
}

export function formatPlaytimeHoursMinutes(decimalHours: number): string {
  if (!decimalHours || isNaN(decimalHours) || decimalHours <= 0) {
    return "0m";
  }
  const totalMinutes = Math.round(decimalHours * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0 && minutes === 0) return "<1m";
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes.toString().padStart(2, "0")}m`;
}

/**
 * Extracts an episode number from a video title or filename if present.
 * Matches trailing patterns like " - 14", " — 14", or "#14" as well as
 * segmented suffixes like " - 28 - End and Credits", while ignoring dates like "12/10/26".
 */
export function extractEpisodeFromTitle(title?: string): number {
  if (!title) return 0;
  const match =
    title.match(/(?:[—–\-|\u2223]\s*|#)(\d+)(?![\d/\u2215])(?:\s*|$)/) ??
    title.match(/(?:[—–\-|\u2223]\s*|#)(\d+)(?![\d/\u2215])\s+[—–\-|\u2223]\s+.+$/);
  if (!match) return 0;
  const parsed = parseInt(match[1], 10);
  return isNaN(parsed) ? 0 : parsed;
}

/**
 * Resolves the effective episode number by checking:
 * 1. Explicit user input if non-empty and > 0
 * 2. Pre-assigned video episode if > 0
 * 3. Title fallback parsing
 */
export function resolveVideoEpisode(
  explicitEpisode?: number | string | null,
  videoEpisode?: number | null,
  title?: string,
): number {
  if (explicitEpisode !== "" && explicitEpisode !== null && explicitEpisode !== undefined) {
    const num = Number(explicitEpisode);
    if (!isNaN(num) && num > 0) return num;
  }
  if (typeof videoEpisode === "number" && videoEpisode > 0) {
    return videoEpisode;
  }
  return extractEpisodeFromTitle(title);
}

