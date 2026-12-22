import { useState } from "react";
import {
  Check,
  ChevronDown,
  FolderOpen,
  Keyboard,
  Link2,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { OpenFolderInExplorer } from "../../../wailsjs/go/backend/App";
import { cyclePlaybackSpeed } from "../../utils/playerKeys";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

interface YouTubeTransportBarProps {
  readonly videoId: string;
  readonly videoTitle: string;
  readonly localFile?: string;
  readonly isWide: boolean;
  readonly isInfoExpanded: boolean;
  readonly playbackRate: number;
  readonly onPlaybackRateChange: (rate: number) => void;
  readonly onPrev: (() => void) | null;
  readonly onNext: (() => void) | null;
  readonly onToggleInfoExpanded: () => void;
}

const SHORTCUT_ITEMS: ReadonlyArray<{
  readonly label: string;
  readonly keys: ReadonlyArray<string>;
  readonly separator?: string;
  readonly hint?: string;
}> = [
  { label: "Seek", keys: ["←", "→"], hint: "5s" },
  { label: "Fine seek", keys: ["Alt", "← / →"], separator: "+", hint: "1s" },
  { label: "Seek 10s", keys: ["J", "L"] },
  { label: "Next / Previous", keys: ["Shift", "← / →"], separator: "+" },
  { label: "Next / Previous", keys: ["[", "]"] },
  { label: "Play / Pause", keys: ["Space"] },
  { label: "Mute / Unmute", keys: ["M"] },
  { label: "Playback speed", keys: ["<", ">"], separator: "/" },
];

function getParentDirectory(path: string): string {
  const parent = path.replace(/[\\/][^\\/]+$/, "");
  return parent || path;
}

export default function YouTubeTransportBar({
  videoId,
  videoTitle,
  localFile,
  isWide,
  isInfoExpanded,
  playbackRate,
  onPlaybackRateChange,
  onPrev,
  onNext,
  onToggleInfoExpanded,
}: YouTubeTransportBarProps) {
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const handleCycleSpeed = () => {
    const next = cyclePlaybackSpeed(playbackRate);
    onPlaybackRateChange(next > 2 ? 0.5 : next);
  };

  const handleOpenFolder = () => {
    if (localFile) {
      OpenFolderInExplorer(getParentDirectory(localFile)).catch(console.error);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(`https://youtu.be/${videoId}`);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch (err) {
      console.error("Failed to copy YouTube link:", err);
    }
  };

  return (
    <div
      className={`flex items-center gap-3 px-4 py-2.5 bg-surface border-t border-border-subtle shrink-0 z-10 relative w-full min-w-0 max-w-full ${
        isWide ? "justify-center" : "justify-between"
      }`}
    >
      {!isWide && (
        <div className="flex-1 flex items-center gap-2 min-w-0 overflow-hidden">
          <span
            className="font-medium text-sm text-text-primary truncate"
            title={videoTitle}
          >
            {videoTitle}
          </span>
        </div>
      )}

      <div className="flex items-center gap-2 min-w-0 max-w-full flex-wrap justify-center">
        <div
          className="relative"
          onMouseEnter={() => setShowShortcutsHelp(true)}
          onMouseLeave={() => setShowShortcutsHelp(false)}
          onFocus={() => setShowShortcutsHelp(true)}
          onBlur={(e) => {
            if (
              !(e.relatedTarget instanceof Node) ||
              !e.currentTarget.contains(e.relatedTarget)
            ) {
              setShowShortcutsHelp(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setShowShortcutsHelp(false);
            }
          }}
        >
          <button
            type="button"
            className={`btn btn-sm px-2.5 ${
              showShortcutsHelp
                ? "bg-card text-text-primary border-border-medium"
                : "btn-ghost"
            }`}
            onClick={() => setShowShortcutsHelp((prev) => !prev)}
            title="Keyboard shortcuts"
            aria-label="Keyboard shortcuts"
            aria-expanded={showShortcutsHelp}
          >
            <Keyboard size={iconSizes.navigation} aria-hidden="true" />
          </button>

          {showShortcutsHelp && (
            <div
              className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-72 rounded-md bg-elevated border border-border-subtle shadow-sm p-3 text-text-primary z-50 pointer-events-auto"
              role="tooltip"
            >
              <div className="font-semibold text-xs text-text-primary pb-2 mb-2 border-b border-border-subtle">
                Keyboard shortcuts
              </div>
              <div className="space-y-1.5 text-xs">
                {SHORTCUT_ITEMS.map((item, idx) => (
                  <div
                    key={`${item.label}-${idx}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-text-secondary">{item.label}</span>
                    <div className="flex items-center gap-1 shrink-0 tabular-nums">
                      {item.keys.map((k, kIdx) => (
                        <span key={k} className="inline-flex items-center gap-1">
                          {kIdx > 0 && item.separator && (
                            <span className="text-text-muted text-xs">
                              {item.separator}
                            </span>
                          )}
                          <kbd className="px-1.5 py-0.5 rounded-sm bg-card text-text-primary font-mono text-xs border border-border-subtle">
                            {k}
                          </kbd>
                        </span>
                      ))}
                      {item.hint && (
                        <span className="text-text-muted text-xs">{item.hint}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <Tooltip label="Playback speed (< / >)">
          <button
            type="button"
            aria-label="Playback speed"
            className={`btn btn-sm px-2.5 tabular-nums font-semibold ${
              playbackRate !== 1
                ? "bg-accent/15 text-accent border-accent/35 hover:bg-accent/20"
                : "btn-ghost"
            }`}
            onClick={handleCycleSpeed}
          >
            {playbackRate}x
          </button>
        </Tooltip>

        <Tooltip label="Previous (Shift+←)">
          <button
            type="button"
            className="btn btn-sm btn-secondary px-3 gap-1.5"
            onClick={onPrev ?? undefined}
            disabled={!onPrev}
            aria-label="Previous"
          >
            <SkipBack size={iconSizes.action} aria-hidden="true" />
            <span>Previous</span>
          </button>
        </Tooltip>

        <Tooltip label="Next (Shift+→)">
          <button
            type="button"
            className="btn btn-sm btn-secondary px-3 gap-1.5"
            onClick={onNext ?? undefined}
            disabled={!onNext}
            aria-label="Next"
          >
            <span>Next</span>
            <SkipForward size={iconSizes.action} aria-hidden="true" />
          </button>
        </Tooltip>

        <Tooltip label="Copy YouTube link">
          <button
            type="button"
            className={`btn btn-sm px-3 gap-1.5 ${
              copiedLink ? "btn-success" : "btn-ghost"
            }`}
            onClick={handleCopyLink}
            aria-label="Copy YouTube link"
          >
            {copiedLink ? (
              <>
                <Check size={iconSizes.metadata} aria-hidden="true" />
                <span>Copied!</span>
              </>
            ) : (
              <>
                <Link2 size={iconSizes.metadata} aria-hidden="true" />
                <span>Copy Link</span>
              </>
            )}
          </button>
        </Tooltip>

        {localFile && (
          <Tooltip label="Open file folder">
            <button
              type="button"
              className="btn btn-sm btn-ghost px-3 gap-1.5"
              onClick={handleOpenFolder}
              aria-label="Open file folder"
            >
              <FolderOpen size={iconSizes.metadata} aria-hidden="true" />
              <span>Open Folder</span>
            </button>
          </Tooltip>
        )}
      </div>

      {!isWide && (
        <div className="flex-1 flex justify-end shrink-0">
          <button
            type="button"
            className="btn btn-sm btn-secondary px-3 gap-1.5"
            onClick={onToggleInfoExpanded}
            aria-label={isInfoExpanded ? "Hide Details" : "Show Details"}
            aria-expanded={isInfoExpanded}
          >
            <span>{isInfoExpanded ? "Hide Details" : "Show Details"}</span>
            <ChevronDown
              size={iconSizes.action}
              aria-hidden="true"
              className={`transition-transform duration-150 motion-reduce:transition-none ${
                isInfoExpanded ? "rotate-180" : ""
              }`}
            />
          </button>
        </div>
      )}
    </div>
  );
}
