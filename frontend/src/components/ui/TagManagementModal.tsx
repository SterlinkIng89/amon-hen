import React, { useState, useMemo, useEffect, useId } from "react";
import { Gamepad2, Search, X, Plus } from "lucide-react";
import { useTagConfigs } from "../../hooks/useTagConfigs";
import { useRecentTags } from "../../hooks/useRecentTags";
import { Tooltip } from "./Tooltip";
import TagPlaylistEditor from "./TagPlaylistEditor";

export interface TagManagementModalProps {
  readonly onClose: () => void;
}

const TagManagementModal = React.memo(function TagManagementModal({
  onClose,
}: TagManagementModalProps) {
  const headingId = useId();
  const { allTags, configs, legacyPlaylists, isLoading, reload } = useTagConfigs();
  const { suggestions: recentTags } = useRecentTags();

  const [selectedTag, setSelectedTag] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Ordered list prioritizing recent tags, followed by all library tags
  const orderedTags = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];

    for (const t of recentTags) {
      if (t && !seen.has(t)) {
        seen.add(t);
        list.push(t);
      }
    }

    for (const t of allTags) {
      if (t && !seen.has(t)) {
        seen.add(t);
        list.push(t);
      }
    }

    return list;
  }, [recentTags, allTags]);

  const filteredTags = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return orderedTags;
    return orderedTags.filter((t) => t.toLowerCase().includes(q));
  }, [orderedTags, searchQuery]);

  // Automatically select the first available tag if none is selected
  useEffect(() => {
    if (!selectedTag && orderedTags.length > 0) {
      setSelectedTag(orderedTags[0]);
    }
  }, [selectedTag, orderedTags]);

  // Handle escape key to close modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handleCreateNewTag = (tagName: string) => {
    const clean = tagName.trim();
    if (!clean) return;
    setSelectedTag(clean);
    setSearchQuery("");
  };

  const trimmedQuery = searchQuery.trim();

  return (
    <div
      className="fixed inset-0 z-50 desktop-frame flex items-center justify-center bg-black/60 backdrop-blur-sm py-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="bg-surface border border-border-subtle rounded-xl shadow-sm w-[92vw] xl:w-[84vw] 2xl:w-[76vw] max-w-[1600px] ultra:w-[min(92vw,2400px)] ultra:max-w-[2400px] h-[86vh] min-h-[min(560px,92vh)] max-h-[92vh] flex flex-col overflow-hidden transition-opacity duration-150 motion-reduce:transition-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-border-subtle shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-accent/15 border border-accent/30 flex items-center justify-center text-accent shrink-0">
              <Gamepad2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id={headingId}
                className="text-base font-bold text-text-primary m-0 leading-tight truncate"
              >
                Tag Settings & Playlists
              </h2>
              <p className="text-xs text-text-muted m-0 tabular-nums">
                {orderedTags.length === 1
                  ? "1 tag available"
                  : `${orderedTags.length} tags available`}
              </p>
            </div>
          </div>

          <Tooltip label="Close dialog">
            <button
              type="button"
              className="btn btn-ghost btn-sm px-1.5 shrink-0 motion-reduce:transition-none"
              onClick={onClose}
              aria-label="Close modal"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Modal Body - 2 Columns */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Left Column: Tag List */}
          <aside
            aria-label="Tags list"
            className="w-64 border-r border-border-subtle flex flex-col bg-elevated/30 shrink-0 min-h-0"
          >
            <div className="p-3 border-b border-border-subtle shrink-0">
              <div className="relative flex items-center">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 text-text-muted pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  placeholder="Search tags..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="control w-full pl-8 pr-8 text-xs"
                  aria-label="Search tags"
                />
                {searchQuery && (
                  <Tooltip label="Clear search">
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-1.5 p-1 rounded text-text-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-150 motion-reduce:transition-none cursor-pointer"
                      aria-label="Clear tag search"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                )}
              </div>
              {trimmedQuery && (
                <p
                  className="text-xs text-text-muted mt-1.5 mb-0 tabular-nums"
                  aria-live="polite"
                >
                  {filteredTags.length === 1
                    ? "1 match"
                    : `${filteredTags.length} matches`}
                </p>
              )}
            </div>

            {/* List of tags */}
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2 space-y-1">
              {isLoading ? (
                <div className="p-2 space-y-1.5" aria-busy="true" aria-label="Loading tags">
                  <div className="h-9 rounded-md bg-card animate-pulse" />
                  <div className="h-9 rounded-md bg-card animate-pulse" />
                  <div className="h-9 rounded-md bg-card animate-pulse" />
                </div>
              ) : filteredTags.length === 0 ? (
                <div className="p-4 flex flex-col items-center gap-2 text-center">
                  <Gamepad2 className="w-5 h-5 text-text-muted" aria-hidden="true" />
                  <span className="text-xs text-text-muted">
                    {trimmedQuery
                      ? `No tags matching "${trimmedQuery}".`
                      : "No tags found."}
                  </span>
                  {trimmedQuery && (
                    <button
                      type="button"
                      onClick={() => handleCreateNewTag(searchQuery)}
                      className="btn btn-secondary btn-sm max-w-full"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">Add "{trimmedQuery}"</span>
                    </button>
                  )}
                </div>
              ) : (
                filteredTags.map((t) => {
                  const isSelected = selectedTag === t;
                  const cfg = configs[t];
                  const hasVod =
                    Boolean(cfg?.vod_playlist_id && cfg.vod_playlist_id !== "none") ||
                    Boolean(legacyPlaylists[t] && legacyPlaylists[t] !== "none");
                  const hasClip = Boolean(cfg?.clip_playlist_id && cfg.clip_playlist_id !== "none");
                  const hasThumb = Boolean(cfg?.thumbnail_config?.enabled);

                  return (
                    <button
                      key={t}
                      type="button"
                      data-testid={`tag-item-${t}`}
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => setSelectedTag(t)}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors duration-150 motion-reduce:transition-none flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        isSelected
                          ? "bg-accent/15 text-text-primary font-medium border border-accent/30"
                          : "text-text-secondary hover:text-text-primary hover:bg-card border border-transparent"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Gamepad2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isSelected ? "text-accent" : "text-text-muted"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{t}</span>
                      </span>
                      {(hasThumb || hasClip || hasVod) && (
                        <div className="flex items-center gap-1 shrink-0">
                          {hasThumb && (
                            <Tooltip label="Thumbnail automated">
                              <span className="text-xs leading-none px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-medium">
                                Thumb
                              </span>
                            </Tooltip>
                          )}
                          {hasClip && (
                            <Tooltip label="Clip playlist configured">
                              <span className="text-xs leading-none px-1.5 py-0.5 rounded bg-blue-400/15 text-blue-300 font-medium">
                                Clip
                              </span>
                            </Tooltip>
                          )}
                          {hasVod && (
                            <Tooltip label="VOD playlist configured">
                              <span className="text-xs leading-none px-1.5 py-0.5 rounded bg-accent/15 text-accent font-medium">
                                VOD
                              </span>
                            </Tooltip>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Column: Tag Settings Editor */}
          <div className="flex-1 min-w-0 min-h-0 overflow-y-auto custom-scrollbar p-6 bg-surface">
            {selectedTag ? (
              <TagPlaylistEditor
                key={selectedTag}
                tag={selectedTag}
                onSaved={() => reload()}
                showCancel={false}
              />
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 text-text-muted">
                <Gamepad2 className="w-6 h-6 text-text-muted mb-3" aria-hidden="true" />
                <p className="text-sm font-medium text-text-secondary m-0">
                  No tag selected
                </p>
                <p className="text-xs text-text-muted mt-1 mb-0">
                  Choose a tag from the left column to configure its settings.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

export default TagManagementModal;
