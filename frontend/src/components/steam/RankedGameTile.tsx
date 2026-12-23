import React, { useMemo, useState } from "react";
import { useSteamGameData } from "../../hooks/useSteamGameData";

export interface RankedGameTileProps {
  readonly name: string;
  readonly appid?: number | null;
  readonly alt?: string;
  readonly className?: string;
  readonly children?: React.ReactNode;
}

/**
 * Extracts compact initials from a game title for neutral fallback tiles.
 */
export function getGameInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    return "?";
  }

  const words = trimmed
    .split(/\s+/)
    .map((word) => word.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, ""))
    .filter(Boolean);

  if (words.length === 0) {
    return trimmed.slice(0, 2);
  }

  if (words.length === 1) {
    return words[0].slice(0, 2);
  }

  return `${words[0][0]}${words[1][0]}`;
}

/**
 * Poster-only (2:3) game tile that resolves artwork via `useSteamGameData`
 * (poster -> header -> hero) and shows initials only after all sources fail.
 */
export function RankedGameTile({
  name,
  appid = null,
  alt,
  className = "",
  children,
}: RankedGameTileProps): React.JSX.Element {
  const { posterUrl, headerUrl, heroUrl, isLoading } = useSteamGameData(
    name,
    appid
  );
  const [failedSrcs, setFailedSrcs] = useState<Readonly<Record<string, boolean>>>(
    {}
  );

  const scopeKey = `${name}\0${appid ?? ""}`;

  const candidates = useMemo(() => {
    const unique: string[] = [];
    for (const raw of [posterUrl, headerUrl, heroUrl]) {
      const trimmed = raw?.trim();
      if (trimmed && !unique.includes(trimmed)) {
        unique.push(trimmed);
      }
    }
    return unique;
  }, [posterUrl, headerUrl, heroUrl]);

  const activeSrc =
    candidates.find((src) => !failedSrcs[`${scopeKey}\0${src}`]) ?? null;

  const initials = getGameInitials(name);
  const tileClassName = [
    "relative w-full aspect-[2/3] overflow-hidden rounded-lg border border-border-subtle bg-surface select-none",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div data-testid="ranked-game-tile" className={tileClassName}>
      {isLoading ? (
        <div
          data-testid="ranked-game-tile-loading"
          aria-busy="true"
          aria-label={`Loading artwork for ${name}`}
          className="absolute inset-0 w-full h-full animate-pulse motion-reduce:animate-none bg-elevated/80"
        />
      ) : activeSrc ? (
        <img
          src={activeSrc}
          alt={alt ?? name}
          loading="lazy"
          className="absolute inset-0 block w-full h-full object-cover"
          onError={() => {
            setFailedSrcs((prev) => ({
              ...prev,
              [`${scopeKey}\0${activeSrc}`]: true,
            }));
          }}
        />
      ) : (
        <div
          data-testid="ranked-game-tile-fallback"
          aria-label={`${name} (missing artwork)`}
          className="absolute inset-0 w-full h-full flex items-center justify-center bg-elevated text-text-muted px-1 text-center"
        >
          <span className="text-sm font-semibold tracking-tight leading-none">
            {initials}
          </span>
        </div>
      )}
      {children}
    </div>
  );
}
