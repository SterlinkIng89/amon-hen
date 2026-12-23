import { GameProfile, VideoFile } from "../types";
import { hasUnfilledPlaceholders } from "./videoUtils";

export interface LibraryFilterCriteria {
  readonly activeFolders: readonly string[];
  readonly tagFilter: string;
  readonly gameProfiles: Record<string, GameProfile>;
  readonly filterUploaded: boolean;
  readonly favoritesOnly: boolean;
  readonly favorites: ReadonlySet<string>;
  readonly suggestionsOnly?: boolean;
  readonly suggestionPaths?: ReadonlySet<string>;
  readonly searchQuery: string;
  readonly dateFrom: string;
  readonly dateTo: string;
  readonly excludeWords: readonly string[];
}

function matchesTagFilter(
  video: VideoFile,
  tagFilter: string,
  profiles: Record<string, GameProfile>,
): boolean {
  if (!tagFilter) return true;
  if (tagFilter === "__untagged__") {
    return !video.game || video.game.trim() === "";
  }
  if (tagFilter === "__placeholders__") {
    return hasUnfilledPlaceholders(
      video,
      video.game ? profiles[video.game] : undefined,
    );
  }
  return video.game === tagFilter;
}

export function filterLibraryVideos(
  videos: VideoFile[],
  criteria: LibraryFilterCriteria,
): VideoFile[] {
  const {
    activeFolders,
    tagFilter,
    gameProfiles,
    filterUploaded,
    favoritesOnly,
    favorites,
    suggestionsOnly = false,
    suggestionPaths,
    searchQuery,
    dateFrom,
    dateTo,
    excludeWords,
  } = criteria;

  const lowerSearch = searchQuery.toLowerCase();
  const lowerExcludeWords = excludeWords.map((w) => w.toLowerCase());

  return videos.filter((v) => {
    if (activeFolders.length > 0 && !activeFolders.includes(v.folder)) {
      return false;
    }
    if (tagFilter && !matchesTagFilter(v, tagFilter, gameProfiles)) {
      return false;
    }
    if (filterUploaded && v.youtubeId) {
      return false;
    }
    if (favoritesOnly && !favorites.has(v.path)) {
      return false;
    }
    if (suggestionsOnly && !(suggestionPaths?.has(v.path) ?? false)) {
      return false;
    }
    if (lowerSearch) {
      const matchesSearch =
        v.name.toLowerCase().includes(lowerSearch) ||
        Boolean(v.game && v.game.toLowerCase().includes(lowerSearch)) ||
        Boolean(v.event && v.event.toLowerCase().includes(lowerSearch)) ||
        Boolean(v.gameMode && v.gameMode.toLowerCase().includes(lowerSearch)) ||
        Boolean(
          v.customVars &&
            Object.values(v.customVars).some((val) =>
              val.toLowerCase().includes(lowerSearch),
            ),
        );
      if (!matchesSearch) return false;
    }
    if (dateFrom || dateTo) {
      const d = new Date(v.modTime * 1000).toISOString().substring(0, 10);
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
    }
    if (lowerExcludeWords.length > 0) {
      const haystack = [v.name, v.game || "", v.event || "", v.gameMode || ""]
        .join(" ")
        .toLowerCase();
      if (lowerExcludeWords.some((w) => haystack.includes(w))) {
        return false;
      }
    }
    return true;
  });
}
