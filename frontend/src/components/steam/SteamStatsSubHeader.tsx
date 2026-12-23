import React from "react";
import { BarChart3, History, RefreshCw, Trophy } from "lucide-react";
import { Tooltip } from "../ui/Tooltip";
import { iconSizes } from "../ui/iconSizes";

export type SteamPageTab = "insights" | "backlog" | "rankings";

export interface SteamStatsSubHeaderProps {
  readonly tab: SteamPageTab;
  readonly queuedCount: number;
  readonly ratedCount: number;
  readonly syncing: boolean;
  readonly syncProgress: string;
  readonly hideUtilities: boolean;
  readonly onSelectTab: (tab: SteamPageTab) => void;
  readonly onToggleUtilities: () => void;
  readonly onSync: () => void;
}

export function SteamLogo({ className }: { readonly className?: string }): React.JSX.Element {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M11.979 0C5.353 0 0 5.373 0 12c0 6.628 5.353 12 11.979 12 6.628 0 12-5.372 12-12 0-6.627-5.372-12-12-12zm6.604 17.581c-.244-.122-1.396-.612-1.396-.612l-.93-1.425c.37-.123.69-.328.947-.6.284-.301.442-.693.442-1.1s-.158-.799-.442-1.1c-.283-.301-.663-.468-1.077-.468-.415 0-.794.167-1.078.468-.283.301-.442.699-.442 1.1s.159.799.442 1.1c.219.232.502.413.82.528l.942 1.455c-.201.096-.423.167-.659.206-.689.117-1.42-.034-1.956-.376l-1.98 1.054c.148.431.137.904-.038 1.332-.239.585-.71.996-1.309 1.144-.6.148-1.229.006-1.722-.387-.492-.393-.787-.976-.816-1.611-.029-.635.211-1.246.66-1.685.45-.439 1.066-.644 1.687-.56l3.32-3.155c-.006-.064-.01-.129-.01-.194 0-1.258.989-2.284 2.203-2.284 1.215 0 2.203 1.026 2.203 2.284 0 .914-.51 1.7-1.245 2.067l.951 1.455c.677.309 1.305.808 1.83 1.463l-1.408.86zM9.988 18.06c-.347.086-.711.003-1-.228-.288-.231-.462-.572-.479-.944-.017-.373.123-.732.385-.989.262-.257.624-.378.971-.329s.642.345.811.687c.168.343.161.75-.02 1.085-.181.336-.505.577-.868.665-.038.009-.076.014-.113.018-.285.034-.572-.008-.887-1.065zm2.753-3.66l-3.32 3.155c.006.064.01.129.01.194 0 1.258-.989 2.284-2.203 2.284-.047 0-.094-.001-.141-.004l-2.029-4.225c.191-.123.411-.214.654-.268.689-.117 1.42.034 1.956.376l1.98-1.054c-.148-.431-.137-.904.038-1.332.239-.585.71-.996 1.309-1.144.6-.148 1.229-.006 1.722.387.492.393.787-.976.816 1.611.029.635-.211 1.246-.66 1.685-.45.439-1.066.644-1.687.56l-2.029-4.225c.191-.123.411-.214.654-.268z" />
    </svg>
  );
}

export function SteamStatsSubHeader({
  tab,
  queuedCount,
  ratedCount,
  syncing,
  syncProgress,
  hideUtilities,
  onSelectTab,
  onToggleUtilities,
  onSync,
}: SteamStatsSubHeaderProps): React.JSX.Element {
  const utilitiesTooltip = hideUtilities
    ? "Utilities hidden (Wallpaper Engine, Soundpad)"
    : "Utilities shown in stats and lists";

  const tabClass = (isActive: boolean): string =>
    `inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-[5px] border whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
      isActive
        ? "border-border-accent bg-accent-dim text-accent"
        : "border-transparent text-text-secondary hover:bg-elevated hover:text-text-primary"
    }`;

  return (
    <header className="shrink-0 border-b border-border-subtle bg-surface/95 sticky top-0 z-20">
      <div className="desktop-frame flex flex-wrap items-center justify-between gap-2 py-2.5 min-h-14">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <SteamLogo className="w-5 h-5 text-accent shrink-0" />
            <h1 className="text-sm font-semibold tracking-tight text-text-primary whitespace-nowrap">
              Steam
            </h1>
          </div>

          <nav
            aria-label="Steam View Navigation"
            className="flex items-center gap-1 p-0.5 rounded-[6px] bg-base border border-border-subtle overflow-x-auto max-w-full"
          >
            <button
              type="button"
              data-testid="steam-tab-insights"
              aria-current={tab === "insights" ? "page" : undefined}
              onClick={() => onSelectTab("insights")}
              className={tabClass(tab === "insights")}
            >
              <BarChart3 size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
              <span>Insights</span>
            </button>
            <button
              type="button"
              data-testid="steam-tab-backlog"
              aria-current={tab === "backlog" ? "page" : undefined}
              onClick={() => onSelectTab("backlog")}
              className={tabClass(tab === "backlog")}
            >
              <History size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
              <span>Play journal</span>
              {queuedCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-sm text-xs font-semibold leading-none bg-accent-dim text-accent tabular-nums">
                  {queuedCount}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="steam-tab-rankings"
              aria-current={tab === "rankings" ? "page" : undefined}
              onClick={() => onSelectTab("rankings")}
              className={tabClass(tab === "rankings")}
            >
              <Trophy size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
              <span>Personal rankings</span>
              {ratedCount > 0 && (
                <span
                  data-testid="steam-rankings-global-badge"
                  aria-label={`Global: ${ratedCount}`}
                  className="px-1.5 py-0.5 rounded-sm text-xs font-semibold leading-none bg-warning/15 text-warning tabular-nums"
                >
                  Global {ratedCount}
                </span>
              )}
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-2 min-w-0 max-w-full shrink-0">
          {syncing && (
            <Tooltip label={syncProgress || "Syncing library..."}>
              <span
                role="status"
                aria-live="polite"
                className="text-xs text-text-secondary truncate max-w-[180px] xl:max-w-[260px]"
              >
                {syncProgress || "Syncing library..."}
              </span>
            </Tooltip>
          )}
          <Tooltip label={utilitiesTooltip}>
            <button
              type="button"
              data-testid="steam-hide-utilities-toggle"
              aria-pressed={hideUtilities}
              onClick={onToggleUtilities}
              className={`btn btn-sm whitespace-nowrap ${
                hideUtilities
                  ? "border-border-accent bg-accent-dim text-accent hover:enabled:bg-accent/20 aria-pressed:border-border-accent aria-pressed:bg-accent-dim"
                  : "btn-secondary"
              }`}
            >
              <span>Hide utilities</span>
            </button>
          </Tooltip>
          <Tooltip label="Sync Steam library and playtime">
            <button
              type="button"
              data-testid="steam-sync-btn"
              onClick={onSync}
              disabled={syncing}
              className="btn btn-sm btn-primary whitespace-nowrap"
            >
              <RefreshCw
                size={iconSizes.action}
                aria-hidden="true"
                className={syncing ? "shrink-0 animate-spin motion-reduce:animate-none" : "shrink-0"}
              />
              <span>{syncing ? "Syncing..." : "Sync library"}</span>
            </button>
          </Tooltip>
        </div>
      </div>
    </header>
  );
}
