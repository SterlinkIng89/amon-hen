import { useSteamGameData } from "../../hooks/useSteamGameData";
import { formatPlaytimeHoursMinutes } from "../../utils/videoUtils";
import { getGameColor } from "../../utils/tagColors";

export interface GameListItem {
  readonly game: string;
  readonly hours: number;
}

export interface TopGamesListProps {
  readonly games: readonly GameListItem[];
  readonly selectedGameName: string | null;
  readonly onSelectGame: (game: string) => void;
  readonly maxHours: number;
  readonly listTitle: string;
}

interface GameRowItemProps {
  readonly game: string;
  readonly rank: number;
  readonly hours: number;
  readonly isSelected: boolean;
  readonly maxHours: number;
  readonly color: string;
  readonly onSelect: (game: string) => void;
}

function GameRowItem({
  game,
  rank,
  hours,
  isSelected,
  maxHours,
  color,
  onSelect,
}: GameRowItemProps) {
  const { headerUrl, heroUrl, posterUrl } = useSteamGameData(game);
  const bannerUrl = headerUrl || heroUrl || posterUrl;
  const progressPct = maxHours > 0 ? Math.min((hours / maxHours) * 100, 100) : 0;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      onClick={() => onSelect(game)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(game);
        }
      }}
      className={`group flex items-center gap-3 w-full py-1.5 px-2 rounded-lg cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        isSelected
          ? "bg-card border border-border-medium"
          : "hover:bg-card/60 border border-transparent"
      }`}
    >
      {/* Framed Wide Capsule Banner (Steam 460x215 aspect ratio) */}
      <div className="relative w-24 sm:w-28 aspect-[460/215] rounded-md overflow-hidden bg-surface shrink-0 border border-border-subtle group-hover:border-border-medium transition-colors duration-150 motion-reduce:transition-none">
        {bannerUrl ? (
          <img
            src={bannerUrl}
            alt=""
            className="w-full h-full object-cover object-center"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-surface/80">
            <span
              className="text-xs font-bold"
              style={{ color }}
            >
              {game.slice(0, 3)}
            </span>
          </div>
        )}
      </div>

      {/* Right Column: Rank + Name + Hours on top row, colored progress bar underneath */}
      <div className="flex flex-col gap-1.5 min-w-0 flex-1">
        {/* Rank + Name on left, Hours on right */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span
              data-testid={`game-rank-${rank}`}
              className={`text-xs font-semibold tabular-nums shrink-0 ${
                isSelected ? "text-accent" : "text-text-secondary"
              }`}
            >
              #{rank}
            </span>
            <span
              className={`text-xs font-semibold truncate min-w-0 ${
                isSelected
                  ? "text-text-primary"
                  : "text-text-secondary group-hover:text-text-primary"
              }`}
              title={game}
            >
              {game}
            </span>
          </div>

          <span
            className={`text-xs font-semibold tabular-nums shrink-0 whitespace-nowrap ${
              isSelected
                ? "text-text-primary"
                : "text-text-secondary group-hover:text-text-primary"
            }`}
          >
            {formatPlaytimeHoursMinutes(hours)}
          </span>
        </div>

        {/* Thin progress bar underneath spanning full width */}
        <div className="h-[2px] w-full bg-elevated rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-200 motion-reduce:transition-none ease-out"
            style={{
              width: `${progressPct}%`,
              backgroundColor: color,
            }}
          />
        </div>
      </div>
    </div>
  );
}

function computeCompetitionRanks(games: readonly GameListItem[]): number[] {
  const ranks: number[] = [];
  for (let i = 0; i < games.length; i += 1) {
    if (i > 0 && games[i].hours === games[i - 1].hours) {
      ranks.push(ranks[i - 1]);
    } else {
      ranks.push(i + 1);
    }
  }
  return ranks;
}

export function TopGamesList({
  games,
  selectedGameName,
  onSelectGame,
  maxHours,
  listTitle,
}: TopGamesListProps) {
  const ranks = computeCompetitionRanks(games);

  return (
    <div className="flex flex-col gap-2.5 w-full min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-text-secondary truncate">
          {listTitle}
        </h3>
        {games.length > 0 && (
          <span className="text-xs font-medium text-text-secondary tabular-nums shrink-0 whitespace-nowrap">
            {games.length} {games.length === 1 ? "game" : "games"}
          </span>
        )}
      </div>

      {games.length === 0 ? (
        <div className="py-8 flex flex-col items-center justify-center gap-1 text-text-secondary border border-dashed border-border-subtle rounded-lg">
          <p className="text-xs">No playtime recorded</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1 pr-1">
          {games.map((g, idx) => (
            <GameRowItem
              key={g.game}
              game={g.game}
              rank={ranks[idx]}
              hours={g.hours}
              isSelected={g.game === selectedGameName}
              maxHours={maxHours}
              color={getGameColor(g.game)}
              onSelect={onSelectGame}
            />
          ))}
        </div>
      )}
    </div>
  );
}
