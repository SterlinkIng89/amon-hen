import { Calendar, Check, ChevronDown, Minus } from "lucide-react";
import { VideoGroupYT } from "../../types";
import { Tooltip } from "../ui/Tooltip";

export interface ChannelGroupHeaderProps {
  readonly group: VideoGroupYT;
  readonly allSelected: boolean;
  readonly partiallySelected: boolean;
  readonly collapsed: boolean;
  readonly onToggleSelectGroup: () => void;
  readonly onToggleCollapse: () => void;
}

export default function ChannelGroupHeader({
  group,
  allSelected,
  partiallySelected,
  collapsed,
  onToggleSelectGroup,
  onToggleCollapse,
}: ChannelGroupHeaderProps) {
  const totalViews = group.videos.reduce(
    (sum, v) => sum + (v.viewCount || 0),
    0,
  );
  const videoCount = group.videos.length;
  const selectLabel = allSelected ? "Deselect group" : "Select group";
  const collapseLabel = collapsed ? "Expand group" : "Collapse group";

  return (
    <div
      data-testid="channel-group-header"
      className="flex items-center gap-2.5 mb-4 w-full min-w-0 box-border"
    >
      <Tooltip label={selectLabel}>
        <button
          type="button"
          onClick={onToggleSelectGroup}
          aria-pressed={allSelected}
          aria-label={`Select all videos in ${group.label}`}
          className={`w-5 h-5 rounded-[5px] border flex items-center justify-center transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base ${
            allSelected || partiallySelected
              ? "bg-accent/15 border-accent/60 text-accent hover:bg-accent/20"
              : "bg-elevated border-border-subtle text-transparent hover:border-border-medium"
          }`}
        >
          {allSelected ? (
            <Check size={14} strokeWidth={2.5} aria-hidden="true" />
          ) : partiallySelected ? (
            <Minus size={14} strokeWidth={2.5} aria-hidden="true" />
          ) : null}
        </button>
      </Tooltip>

      <div className="flex items-center gap-2 bg-elevated border border-border-subtle rounded-[6px] px-2.5 h-7 min-w-0 max-w-full">
        <Calendar
          size={14}
          className="text-accent shrink-0"
          aria-hidden="true"
        />
        <span className="font-semibold text-text-primary text-xs leading-none truncate">
          {group.label}
        </span>
      </div>

      <span className="inline-flex items-center h-7 text-xs text-text-secondary font-medium tabular-nums bg-elevated border border-border-subtle px-2.5 rounded-[6px] shrink-0">
        {videoCount} video{videoCount !== 1 ? "s" : ""}
      </span>

      <span className="inline-flex items-center h-7 text-xs text-text-secondary font-medium tabular-nums bg-elevated border border-border-subtle px-2.5 rounded-[6px] shrink-0">
        {totalViews.toLocaleString()} views
      </span>

      <Tooltip label={collapseLabel}>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
          aria-label={
            collapsed ? `Expand ${group.label}` : `Collapse ${group.label}`
          }
          className="btn btn-sm btn-ghost w-7 px-0 shrink-0"
        >
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`transition-transform duration-150 motion-reduce:transition-none ${
              collapsed ? "-rotate-90" : "rotate-0"
            }`}
          />
        </button>
      </Tooltip>

      <div
        className="hidden sm:block flex-1 h-px min-w-4 bg-border-subtle/60"
        aria-hidden="true"
      />
    </div>
  );
}
