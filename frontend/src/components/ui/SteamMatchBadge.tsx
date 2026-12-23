import { FC } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { iconSizes } from "./iconSizes";
import { Tooltip } from "./Tooltip";

export interface SteamMatchBadgeProps {
  readonly appId: string | null;
  readonly gameTitle?: string;
  readonly isLoading: boolean;
  readonly onOpenSelector: () => void;
}

export const SteamMatchBadge: FC<SteamMatchBadgeProps> = ({
  appId,
  gameTitle,
  isLoading,
  onOpenSelector,
}) => {
  const matchLabel = gameTitle ? `${gameTitle} (AppID ${appId})` : `AppID ${appId}`;

  return (
    <div className="flex flex-wrap items-center gap-2 min-w-0">
      {isLoading ? (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-elevated text-text-secondary border border-border-subtle">
          <Loader2
            size={iconSizes.metadata}
            className="animate-spin motion-reduce:animate-none shrink-0"
            aria-hidden="true"
          />
          <span>Checking Steam match...</span>
        </span>
      ) : appId ? (
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-info/10 text-info border border-info/30 max-w-full sm:max-w-md min-w-0">
          <svg
            width={iconSizes.metadata}
            height={iconSizes.metadata}
            viewBox="0 0 24 24"
            fill="currentColor"
            className="shrink-0"
            aria-hidden="true"
          >
            <path d="M12 2a10 10 0 0 0-10 10c0 4.42 2.87 8.17 6.84 9.5l2.6-3.77A3.48 3.48 0 0 1 11 16.5c0-.98.4-1.87 1.05-2.51L10.3 11.2A5.5 5.5 0 0 1 12 11c3.04 0 5.5 2.46 5.5 5.5 0 2.22-1.32 4.13-3.21 4.97l2.67 3.87A10 10 0 0 0 22 12a10 10 0 0 0-10-10z" />
          </svg>
          <span className="truncate tabular-nums">Steam matched: {matchLabel}</span>
        </div>
      ) : (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-warning/10 text-warning border border-warning/30">
          <AlertCircle
            size={iconSizes.metadata}
            className="shrink-0"
            aria-hidden="true"
          />
          <span>No Steam match found</span>
        </span>
      )}
      <Tooltip label="Search or change Steam game binding">
        <button
          type="button"
          onClick={onOpenSelector}
          disabled={isLoading}
          className="btn btn-sm btn-secondary shrink-0"
        >
          {appId ? "Change" : "Link Steam game"}
        </button>
      </Tooltip>
    </div>
  );
};
