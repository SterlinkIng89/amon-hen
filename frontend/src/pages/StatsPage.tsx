import { useState } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import ErrorBoundary from "../components/ui/ErrorBoundary";
import MostPlayedGames from "../components/stats/MostPlayedGames";
import LocalRecordingActivity from "../components/stats/LocalRecordingActivity";
import YouTubeSyncButton from "../components/youtube/YouTubeSyncButton";
import { useAdvancedFilters } from "../components/ui/AdvancedFilters";

export default function StatsPage() {
  const filters = useAdvancedFilters();
  const [globalYear, setGlobalYear] = useState<string>("All");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-base">
      {/* ── Scroll container owns gutter so sticky header and body align ──── */}
      <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden custom-scrollbar [scrollbar-gutter:stable]">
        <header className="shrink-0 border-b border-border-subtle bg-surface/50 backdrop-blur-md sticky top-0 z-20">
          <div className="desktop-frame flex items-center justify-between gap-3 h-14">
            <div className="flex items-center gap-2.5 min-w-0">
              <ChartNoAxesCombined
                size={18}
                aria-hidden="true"
                className="text-accent shrink-0"
              />
              <h1 className="text-sm font-semibold text-text-primary tracking-tight truncate">
                Stats
              </h1>
            </div>
            <YouTubeSyncButton />
          </div>
        </header>

        <div className="desktop-frame flex flex-col gap-5 py-5">
          <ErrorBoundary area="Stats Analytics">
            <LocalRecordingActivity
              filters={filters}
              selectedYear={globalYear}
              onYearChange={setGlobalYear}
              selectedDate={selectedDate}
              onDateSelect={setSelectedDate}
            />
          </ErrorBoundary>

          <ErrorBoundary area="Most Played Games">
            <MostPlayedGames
              filters={filters}
              globalYear={globalYear}
              selectedDate={selectedDate}
            />
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
