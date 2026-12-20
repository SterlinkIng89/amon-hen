import React from "react";
import { useLayoutMode } from "../../hooks/useLayoutMode";

export interface SteamPageShellProps {
  readonly children: React.ReactNode;
  readonly className?: string;
  readonly contentClassName?: string;
}

function joinClasses(...parts: readonly (string | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * Shared responsive shell for Steam Stats tabs.
 * Keeps standard (<= 1920px) layouts fluid with consistent padding and expands
 * the max width cleanly on ultrawide (>= 2200px) viewports.
 */
export function SteamPageShell({
  children,
  className,
  contentClassName,
}: SteamPageShellProps): React.JSX.Element {
  const layoutMode = useLayoutMode();

  return (
    <div
      data-layout-mode={layoutMode}
      className={joinClasses(
        "flex-1 min-h-0 min-w-0 flex flex-col overflow-y-auto overflow-x-hidden custom-scrollbar",
        className,
      )}
    >
      <div
        className={joinClasses(
          "w-full min-w-0 max-w-[1920px] ultra:max-w-[2600px] mx-auto p-5 flex-1 flex flex-col",
          contentClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
