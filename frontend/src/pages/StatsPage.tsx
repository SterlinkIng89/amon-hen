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
    <div className="flex-1 flex flex-col overflow-hidden bg-base">
      {/* ── Sticky sub-header ─────────────────────────────────────────────── */}
      <header className="flex items-center justify-between gap-3 px-5 h-14 shrink-0 border-b border-border-subtle bg-surface/50 backdrop-blur-md sticky top-0 z-20">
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
      </header>

      {/* ── Full-page analytics ───────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-0">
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
  );
}
