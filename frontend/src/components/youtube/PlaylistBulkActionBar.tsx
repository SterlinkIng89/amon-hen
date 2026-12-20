import { useState, useRef, useEffect } from "react";
import { ChevronDown, Eye, Globe, Link2, Loader2, Lock, X } from "lucide-react";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

interface Props {
  selectedCount: number;
  isUpdating?: boolean;
  onClearSelection: () => void;
  onUpdateVisibility: (privacy: "public" | "unlisted" | "private") => void;
}

const VISIBILITY_OPTIONS: ReadonlyArray<{
  readonly value: "public" | "unlisted" | "private";
  readonly label: string;
  readonly description: string;
  readonly iconClassName: string;
  readonly hoverClassName: string;
  readonly icon: React.ReactNode;
}> = [
  {
    value: "public",
    label: "Public",
    description: "Anyone can search and view",
    iconClassName: "bg-success/10 text-success",
    hoverClassName: "hover:bg-success/15 hover:text-success focus-visible:bg-success/15 focus-visible:text-success",
    icon: <Globe size={iconSizes.metadata} aria-hidden="true" />,
  },
  {
    value: "unlisted",
    label: "Unlisted",
    description: "Anyone with the link can view",
    iconClassName: "bg-info/10 text-info",
    hoverClassName: "hover:bg-info/15 hover:text-info focus-visible:bg-info/15 focus-visible:text-info",
    icon: <Link2 size={iconSizes.metadata} aria-hidden="true" />,
  },
  {
    value: "private",
    label: "Private",
    description: "Only you can view",
    iconClassName: "bg-warning/10 text-warning",
    hoverClassName: "hover:bg-warning/15 hover:text-warning focus-visible:bg-warning/15 focus-visible:text-warning",
    icon: <Lock size={iconSizes.metadata} aria-hidden="true" />,
  },
];

export default function PlaylistBulkActionBar({
  selectedCount,
  isUpdating = false,
  onClearSelection,
  onUpdateVisibility,
}: Props) {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  if (selectedCount === 0) return null;

  return (
    <div
      role="region"
      aria-label="Bulk playlist actions"
      className="absolute bottom-4 left-1/2 -translate-x-1/2 z-[100] max-w-[calc(100%-2rem)] animate-slideUp motion-reduce:animate-none select-none"
    >
      <div className="bg-elevated/95 backdrop-blur-md border border-border-medium rounded-xl shadow-sm px-3.5 py-2 flex items-center gap-3 flex-wrap sm:flex-nowrap">
        {/* Selection Info */}
        <div className="flex items-center gap-2 pl-0.5 min-w-0">
          <span className="inline-flex items-center justify-center bg-accent/15 text-accent border border-accent/35 text-xs font-semibold px-2 py-0.5 rounded-md tabular-nums">
            {selectedCount}
          </span>
          <span className="text-xs font-medium text-text-primary whitespace-nowrap">
            {selectedCount === 1 ? "playlist selected" : "playlists selected"}
          </span>
        </div>

        <div className="h-4 w-px bg-border-medium shrink-0" aria-hidden="true" />

        {/* Action: Change Visibility */}
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            aria-haspopup="menu"
            aria-expanded={isDropdownOpen && !isUpdating}
            onClick={() => setIsDropdownOpen((prev) => !prev)}
            disabled={isUpdating}
          >
            {isUpdating ? (
              <>
                <Loader2
                  size={iconSizes.metadata}
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>Updating...</span>
              </>
            ) : (
              <>
                <Eye size={iconSizes.metadata} aria-hidden="true" />
                <span>Set Visibility</span>
                <ChevronDown size={iconSizes.metadata} aria-hidden="true" />
              </>
            )}
          </button>

          {isDropdownOpen && !isUpdating && (
            <div
              role="menu"
              aria-label="Playlist visibility options"
              className="absolute bottom-full left-0 mb-2 w-60 bg-elevated border border-border-medium rounded-xl shadow-sm z-50 overflow-hidden animate-fadeIn motion-reduce:animate-none p-1"
            >
              {VISIBILITY_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitem"
                  className={`w-full text-left px-3 py-2 text-xs font-medium text-text-primary rounded-lg transition-colors duration-150 motion-reduce:transition-none flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${option.hoverClassName}`}
                  onClick={() => {
                    setIsDropdownOpen(false);
                    onUpdateVisibility(option.value);
                  }}
                >
                  <span
                    className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${option.iconClassName}`}
                  >
                    {option.icon}
                  </span>
                  <span className="flex flex-col min-w-0">
                    <span className="font-medium leading-tight">
                      {option.label}
                    </span>
                    <span className="text-xs text-text-muted leading-snug">
                      {option.description}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Clear Selection */}
        <Tooltip label="Clear selection">
          <button
            type="button"
            className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-transparent text-text-muted hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 disabled:pointer-events-none shrink-0"
            onClick={onClearSelection}
            disabled={isUpdating}
            aria-label="Clear selection"
          >
            <X size={iconSizes.action} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
