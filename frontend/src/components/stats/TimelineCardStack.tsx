import { useCallback, useEffect, useRef, useState } from "react";
import { StintGame } from "../../utils/gameTimeline";
import { useSteamGameData } from "../../hooks/useSteamGameData";
import { getGameColor } from "../../utils/tagColors";
import { Tooltip } from "../ui/Tooltip";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function readPrefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function usePrefersReducedMotion(): boolean {
  const [prefersReduced, setPrefersReduced] = useState<boolean>(
    readPrefersReducedMotion,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReduced(event.matches);
    };
    mq.addEventListener?.("change", handleChange);
    return () => {
      mq.removeEventListener?.("change", handleChange);
    };
  }, []);

  return prefersReduced;
}

export interface TimelineCardStackProps {
  readonly games: readonly StintGame[];
  readonly activeIndex: number;
  readonly isSelected: boolean;
  readonly onBringToFront: (index: number) => void;
}

interface StackLayerProps {
  readonly game: StintGame;
  readonly posterUrl: string;
  readonly depth: number; // 0 = front, 1 = first behind, 2 = second behind
  readonly isSelected: boolean;
  readonly isPromoting?: boolean;
  readonly onClick: () => void;
}

function GamePosterLoader({
  gameName,
  onResolve,
}: {
  readonly gameName: string;
  readonly onResolve: (gameName: string, posterUrl: string) => void;
}) {
  const { posterUrl } = useSteamGameData(gameName);

  useEffect(() => {
    if (posterUrl) {
      onResolve(gameName, posterUrl);
    }
  }, [gameName, posterUrl, onResolve]);

  return null;
}

function CardArtwork({
  gameName,
  posterUrl,
  alt,
  mutedText = false,
}: {
  readonly gameName: string;
  readonly posterUrl: string;
  readonly alt: string;
  readonly mutedText?: boolean;
}) {
  if (posterUrl) {
    return (
      <img
        src={posterUrl}
        alt={alt}
        className="w-full h-full object-cover"
        loading="lazy"
      />
    );
  }

  return (
    <div
      className={`w-full h-full flex flex-col items-center justify-center p-2 text-center gap-1 ${
        mutedText ? "bg-surface/80" : "bg-surface/90"
      }`}
    >
      <span
        className={`text-xs font-bold ${
          mutedText ? "text-text-muted line-clamp-2" : "text-text-primary line-clamp-3"
        }`}
      >
        {gameName}
      </span>
    </div>
  );
}

function ExitingCardLayer({
  game,
  posterUrl,
}: {
  readonly game: StintGame;
  readonly posterUrl: string;
}) {
  return (
    <div
      aria-hidden="true"
      data-testid="timeline-exiting-card"
      className="absolute inset-0 w-28 h-40 sm:w-36 sm:h-52 rounded-xl border border-border-subtle overflow-hidden shadow-xs bg-surface pointer-events-none timeline-card-tuck"
    >
      <CardArtwork gameName={game.game} posterUrl={posterUrl} alt="" />
    </div>
  );
}

function StackLayer({
  game,
  posterUrl,
  depth,
  isSelected,
  isPromoting = false,
  onClick,
}: StackLayerProps) {
  const isFront = depth === 0;
  const gameColor = getGameColor(game.game);

  if (isFront) {
    return (
      <div
        data-testid="timeline-front-card"
        className={`relative w-28 h-40 sm:w-36 sm:h-52 rounded-xl border overflow-hidden shadow-xs z-10 transition-transform duration-150 motion-reduce:transition-none bg-surface ${
          isPromoting ? "timeline-card-promote" : ""
        } ${
          isSelected
            ? ""
            : "border-border-subtle group-hover:border-border-medium group-hover:scale-102 motion-reduce:group-hover:scale-100"
        }`}
        style={
          isSelected
            ? {
                borderColor: gameColor,
                outline: `2px solid ${gameColor}`,
                outlineOffset: "1px",
              }
            : undefined
        }
      >
        <CardArtwork gameName={game.game} posterUrl={posterUrl} alt={game.game} />
      </div>
    );
  }

  const offsetClasses =
    depth === 1
      ? "translate-x-2 -translate-y-2 rotate-[2.5deg] scale-[0.96] z-[5] opacity-85 hover:opacity-100 hover:translate-x-2.5 hover:-translate-y-3 hover:rotate-[3.5deg] hover:border-accent"
      : "translate-x-3.5 -translate-y-3.5 rotate-[5deg] scale-[0.92] z-0 opacity-65 hover:opacity-100 hover:translate-x-4 hover:-translate-y-4 hover:rotate-[6deg] hover:border-accent";

  return (
    <Tooltip label={`Bring ${game.game} to front`}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        aria-label={`Bring ${game.game} to front`}
        className={`absolute inset-0 w-28 h-40 sm:w-36 sm:h-52 rounded-xl border border-border-subtle overflow-hidden shadow-xs cursor-pointer bg-surface transition-all duration-150 motion-reduce:transition-none focus-visible:opacity-100 focus-visible:z-20 focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${offsetClasses}`}
      >
        <CardArtwork
          gameName={game.game}
          posterUrl={posterUrl}
          alt=""
          mutedText
        />
      </button>
    </Tooltip>
  );
}

const TUCK_ANIMATION_MS = 450;

export function TimelineCardStack({
  games,
  activeIndex,
  isSelected,
  onBringToFront,
}: TimelineCardStackProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const safeActiveIndex =
    activeIndex >= 0 && activeIndex < games.length ? activeIndex : 0;
  const prevIndexRef = useRef(safeActiveIndex);
  const [exitingIndex, setExitingIndex] = useState<number | null>(null);
  const [posterByGame, setPosterByGame] = useState<Record<string, string>>({});

  const handleResolvePoster = useCallback((gameName: string, url: string) => {
    setPosterByGame((prev) =>
      prev[gameName] === url ? prev : { ...prev, [gameName]: url },
    );
  }, []);

  useEffect(() => {
    if (prefersReducedMotion) {
      setExitingIndex(null);
      prevIndexRef.current = safeActiveIndex;
      return;
    }

    if (prevIndexRef.current !== safeActiveIndex && games.length > 1) {
      setExitingIndex(prevIndexRef.current);
      prevIndexRef.current = safeActiveIndex;

      const timerId = window.setTimeout(() => {
        setExitingIndex(null);
      }, TUCK_ANIMATION_MS);

      return () => {
        window.clearTimeout(timerId);
      };
    }

    prevIndexRef.current = safeActiveIndex;
  }, [safeActiveIndex, games.length, prefersReducedMotion]);

  if (games.length === 0) return null;

  const frontGame = games[safeActiveIndex] || games[0];
  const exitingGame =
    exitingIndex !== null && exitingIndex !== safeActiveIndex
      ? games[exitingIndex]
      : undefined;

  // Up to 2 secondary games behind (capped at 3 total visible layers)
  const rearGames: { game: StintGame; originalIndex: number }[] = [];
  for (let i = 1; i < Math.min(games.length, 3); i++) {
    const idx = (safeActiveIndex + i) % games.length;
    const g = games[idx];
    if (g) {
      rearGames.push({ game: g, originalIndex: idx });
    }
  }

  return (
    <div className="relative w-28 h-40 sm:w-36 sm:h-52 mb-1.5 flex items-center justify-center">
      {games.map((g, idx) => (
        <GamePosterLoader
          key={`poster-loader-${g.game}-${idx}`}
          gameName={g.game}
          onResolve={handleResolvePoster}
        />
      ))}

      {/* Render rear layers first (from deepest to closest) */}
      {rearGames
        .slice()
        .reverse()
        .map((item, revIdx) => {
          const depth = rearGames.length - revIdx;
          return (
            <StackLayer
              key={`${item.game.game}_${item.originalIndex}`}
              game={item.game}
              posterUrl={posterByGame[item.game.game] ?? ""}
              depth={depth}
              isSelected={false}
              onClick={() => onBringToFront(item.originalIndex)}
            />
          );
        })}

      {/* Render front layer */}
      <StackLayer
        key={`front-${frontGame.game}-${safeActiveIndex}`}
        game={frontGame}
        posterUrl={posterByGame[frontGame.game] ?? ""}
        depth={0}
        isSelected={isSelected}
        isPromoting={exitingGame !== undefined}
        onClick={() => onBringToFront(safeActiveIndex)}
      />

      {/* Render exiting front card tucking behind */}
      {exitingGame && (
        <ExitingCardLayer
          key={`exiting-${exitingGame.game}-${exitingIndex}`}
          game={exitingGame}
          posterUrl={posterByGame[exitingGame.game] ?? ""}
        />
      )}
    </div>
  );
}
