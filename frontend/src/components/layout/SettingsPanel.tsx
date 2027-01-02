import { useState, useEffect, useRef } from "react";
import { Settings2, X } from "lucide-react";
import {
  IsYouTubeAuthed,
  LoadConfig,
  GetYouTubeChannelInfo,
  GetAutoLaunch,
  GetWatchFolderEnabled,
  GetDefaultExportFolder,
  GetAllGameTags,
  GetSteamGridDBAPIKey,
} from "../../../wailsjs/go/backend/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { GameProfile } from "../../types";
import { useRecentTags } from "../../hooks/useRecentTags";
import { useAppStore } from "../../store/useAppStore";
import { Tooltip } from "../ui/Tooltip";
import { SettingsGeneralTab } from "./SettingsGeneralTab";
import {
  SettingsAccountsTab,
  YouTubeChannel,
} from "./SettingsAccountsTab";
import { SettingsGamesTab } from "./SettingsGamesTab";

export interface SettingsPanelProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onOpenTagManagement?: () => void;
  readonly onOpenDevLogs?: () => void;
}

type SettingsTab = "general" | "accounts" | "games";

const SETTINGS_TABS: readonly {
  readonly id: SettingsTab;
  readonly label: string;
}[] = [
  { id: "general", label: "General" },
  { id: "accounts", label: "Accounts" },
  { id: "games", label: "Games & Titles" },
];

export default function SettingsPanel({
  open,
  onClose,
  onOpenTagManagement,
  onOpenDevLogs,
}: SettingsPanelProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("general");
  const tabRefs = useRef<Record<SettingsTab, HTMLButtonElement | null>>({
    general: null,
    accounts: null,
    games: null,
  });
  const [authed, setAuthed] = useState(false);
  const [credsLoaded, setCredsLoaded] = useState(true);
  const [channel, setChannel] = useState<YouTubeChannel | null>(null);

  // Steam Auth state
  const [steamApiKey, setSteamApiKey] = useState("");
  const [steamId, setSteamId] = useState("");

  // SteamGridDB API key state
  const [steamGridDbApiKey, setSteamGridDbApiKey] = useState("");
  const [savedSteamGridDbApiKey, setSavedSteamGridDbApiKey] = useState("");

  // App & Formatting state
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [watchFolder, setWatchFolder] = useState(false);
  const [titleSeparator, setTitleSeparator] = useState(" - ");
  const [defaultExportFolder, setDefaultExportFolder] = useState("");

  // Game Profiles state
  const [gameProfiles, setGameProfiles] = useState<Record<string, GameProfile>>({});
  const [allTags, setAllTags] = useState<string[]>([]);
  const { suggestions: recentTagSuggestions } = useRecentTags();

  useEffect(() => {
    if (!open) return;
    IsYouTubeAuthed()
      .then(async (isAuthed) => {
        setAuthed(isAuthed);
        if (isAuthed) {
          try {
            const info = await GetYouTubeChannelInfo();
            setChannel(info);
          } catch (e) {
            console.error("Failed to get channel info:", e);
          }
        }
      })
      .catch(() => {});

    LoadConfig()
      .then((cfg) => {
        setCredsLoaded(!!cfg.youtube_client_id);
        setGameProfiles(cfg.game_profiles || {});
        setTitleSeparator(cfg.title_separator || " - ");
        if (cfg.default_video_description !== undefined) {
          useAppStore
            .getState()
            .setDefaultVideoDescription(cfg.default_video_description);
        }
        if (cfg.steam_api_key) setSteamApiKey(cfg.steam_api_key);
        if (cfg.steam_id) setSteamId(cfg.steam_id);
      })
      .catch(() => setCredsLoaded(false));

    GetDefaultExportFolder()
      .then(setDefaultExportFolder)
      .catch(() => {});

    GetAutoLaunch()
      .then(setAutoLaunch)
      .catch(() => {});

    GetWatchFolderEnabled()
      .then(setWatchFolder)
      .catch(() => {});

    GetAllGameTags()
      .then(setAllTags)
      .catch(() => {});

    GetSteamGridDBAPIKey()
      .then((key) => {
        setSteamGridDbApiKey(key);
        setSavedSteamGridDbApiKey(key);
      })
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    const unsub = EventsOn("youtube:auth-complete", async () => {
      setAuthed(true);
      try {
        const info = await GetYouTubeChannelInfo();
        setChannel(info);
      } catch {}
    });
    return () => {
      unsub();
    };
  }, []);

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % SETTINGS_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex =
        (currentIndex - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = SETTINGS_TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = SETTINGS_TABS[nextIndex];
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 bg-black/60 z-40"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Settings"
        aria-hidden={!open}
        className={`fixed top-0 right-0 h-full w-[clamp(380px,28vw,560px)] max-w-[90vw] min-w-0 bg-surface border-l border-border-subtle z-50 transform transition-transform duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none flex flex-col ${open ? "translate-x-0 visible" : "translate-x-full invisible pointer-events-none"}`}
      >
        <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border-subtle shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Settings2
              size={18}
              aria-hidden="true"
              className="text-accent shrink-0"
            />
            <h2 className="text-base font-semibold text-text-primary truncate leading-tight">
              Settings
            </h2>
          </div>
          <Tooltip label="Close settings">
            <button
              type="button"
              className="btn btn-ghost btn-sm !w-8 !h-8 !p-0"
              onClick={onClose}
              aria-label="Close settings"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </Tooltip>
        </header>

        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex border-b border-border-subtle shrink-0 px-5 pt-2 gap-4 overflow-x-auto"
        >
          {SETTINGS_TABS.map((tab, index) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`settings-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`settings-tabpanel-${tab.id}`}
                tabIndex={isActive ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`pb-2.5 px-0.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors duration-150 motion-reduce:transition-none border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface rounded-t-sm ${
                  isActive
                    ? "border-accent text-text-primary"
                    : "border-transparent text-text-secondary hover:text-text-primary"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          id={`settings-tabpanel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`settings-tab-${activeTab}`}
          tabIndex={0}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-5 pb-6 flex flex-col gap-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {activeTab === "general" && (
            <SettingsGeneralTab
              titleSeparator={titleSeparator}
              setTitleSeparator={setTitleSeparator}
              autoLaunch={autoLaunch}
              setAutoLaunch={setAutoLaunch}
              watchFolder={watchFolder}
              setWatchFolder={setWatchFolder}
              defaultExportFolder={defaultExportFolder}
              setDefaultExportFolder={setDefaultExportFolder}
            />
          )}

          {activeTab === "accounts" && (
            <SettingsAccountsTab
              credsLoaded={credsLoaded}
              authed={authed}
              channel={channel}
              steamId={steamId}
              steamApiKey={steamApiKey}
              onAuthDisconnect={() => {
                setAuthed(false);
                setChannel(null);
              }}
              onSteamConnected={(id) => setSteamId(id)}
              onSteamDisconnected={() => {
                setSteamApiKey("");
                setSteamId("");
              }}
              onSteamApiKeyChange={setSteamApiKey}
              steamGridDbApiKey={steamGridDbApiKey}
              savedSteamGridDbApiKey={savedSteamGridDbApiKey}
              onSteamGridDbApiKeyChange={setSteamGridDbApiKey}
              onSteamGridDbApiKeySaved={(key) => {
                setSteamGridDbApiKey(key);
                setSavedSteamGridDbApiKey(key);
              }}
              onOpenDevLogs={onOpenDevLogs}
            />
          )}

          {activeTab === "games" && (
            <SettingsGamesTab
              gameProfiles={gameProfiles}
              setGameProfiles={setGameProfiles}
              titleSeparator={titleSeparator}
              onOpenTagManagement={onOpenTagManagement}
              allTags={allTags}
              recentTagSuggestions={recentTagSuggestions}
            />
          )}
        </div>
      </aside>
    </>
  );
}
