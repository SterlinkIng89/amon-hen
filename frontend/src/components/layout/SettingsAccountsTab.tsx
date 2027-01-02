import { useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  FolderOpen,
  KeyRound,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Unplug,
} from "lucide-react";
import {
  StartYouTubeAuth,
  SyncChannelData,
  InvalidateYouTubeClient,
  SyncSteamData,
  SaveSteamAPIKey,
  LoginSteam,
  DisconnectSteam,
  SaveSteamGridDBAPIKey,
  GetCacheDir,
  ImportYouTubeJSON,
  OpenFolderInExplorer,
} from "../../../wailsjs/go/backend/App";
import { BrowserOpenURL } from "../../../wailsjs/runtime/runtime";
import { Tooltip } from "../ui/Tooltip";

export interface YouTubeChannel {
  id: string;
  title: string;
  thumbnail: string;
}

export interface SettingsAccountsTabProps {
  readonly credsLoaded: boolean;
  readonly authed: boolean;
  readonly channel: YouTubeChannel | null;
  readonly steamId: string;
  readonly steamApiKey: string;
  readonly steamGridDbApiKey: string;
  readonly savedSteamGridDbApiKey: string;
  readonly onAuthDisconnect: () => void;
  readonly onSteamConnected: (id: string) => void;
  readonly onSteamDisconnected: () => void;
  readonly onSteamApiKeyChange: (key: string) => void;
  readonly onSteamGridDbApiKeyChange: (key: string) => void;
  readonly onSteamGridDbApiKeySaved: (key: string) => void;
  readonly onOpenDevLogs?: () => void;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function YouTubeMark({ className = "shrink-0" }: { readonly className?: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M21.8 8s-.2-1.4-.8-2c-.8-.8-1.6-.8-2-.9C16.8 5 12 5 12 5s-4.8 0-7 .1c-.4.1-1.3.1-2 .9-.6.6-.8 2-.8 2S2 9.6 2 11.2v1.5c0 1.6.2 3.2.2 3.2s.2 1.4.8 2c.8.8 1.8.8 2.2.8C6.8 19 12 19 12 19s4.8 0 7-.2c.4-.1 1.3-.1 2-.8.6-.6.8-2 .8-2s.2-1.6.2-3.2v-1.5C22 9.6 21.8 8 21.8 8zM9.8 14.5V9l5.4 2.8-5.4 2.7z" />
    </svg>
  );
}

type SaveKeyState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved" }
  | { status: "cleared" }
  | { status: "error"; message: string };

function ConnectionBadge({
  connected,
  connectedLabel = "Connected",
  disconnectedLabel = "Disconnected",
}: {
  readonly connected: boolean;
  readonly connectedLabel?: string;
  readonly disconnectedLabel?: string;
}) {
  return (
    <span
      className={`shrink-0 rounded-sm border px-2 py-0.5 text-xs font-medium ${
        connected
          ? "bg-success/15 text-success border-success/30"
          : "bg-elevated text-text-secondary border-border-subtle"
      }`}
    >
      {connected ? connectedLabel : disconnectedLabel}
    </span>
  );
}

function SectionError({ message }: { readonly message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      <AlertCircle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words">{message}</span>
    </div>
  );
}

export function SettingsAccountsTab({
  credsLoaded,
  authed,
  channel,
  steamId,
  steamApiKey,
  steamGridDbApiKey,
  savedSteamGridDbApiKey,
  onAuthDisconnect,
  onSteamConnected,
  onSteamDisconnected,
  onSteamApiKeyChange,
  onSteamGridDbApiKeyChange,
  onSteamGridDbApiKeySaved,
  onOpenDevLogs,
}: SettingsAccountsTabProps) {
  const [connecting, setConnecting] = useState(false);
  const [ytSyncing, setYtSyncing] = useState(false);
  const [steamConnecting, setSteamConnecting] = useState(false);
  const [steamSyncing, setSteamSyncing] = useState(false);
  const [editingSteamKey, setEditingSteamKey] = useState(false);
  const [showSteamKey, setShowSteamKey] = useState(false);
  const [showSteamGridDbKey, setShowSteamGridDbKey] = useState(false);
  const [sgdbState, setSgdbState] = useState<SaveKeyState>({ status: "idle" });
  const [importingJson, setImportingJson] = useState(false);
  const [ytError, setYtError] = useState("");
  const [steamError, setSteamError] = useState("");
  const [systemError, setSystemError] = useState("");

  const handleConnect = async () => {
    setConnecting(true);
    setYtError("");
    try {
      await StartYouTubeAuth();
    } catch (e: unknown) {
      setYtError(toErrorMessage(e));
      setConnecting(false);
    }
  };

  const handleSteamConnect = async () => {
    const trimmedKey = steamApiKey.trim();
    if (!trimmedKey) {
      setSteamError("Please enter a Steam Web API Key first");
      return;
    }
    setSteamConnecting(true);
    setSteamError("");
    try {
      await SaveSteamAPIKey(trimmedKey);
      const id = await LoginSteam();
      onSteamConnected(id);
      setEditingSteamKey(false);
    } catch (e: unknown) {
      setSteamError(toErrorMessage(e));
    } finally {
      setSteamConnecting(false);
    }
  };

  const handleSteamDisconnect = async () => {
    setSteamError("");
    try {
      await DisconnectSteam();
      onSteamDisconnected();
      setEditingSteamKey(false);
    } catch (e: unknown) {
      setSteamError(toErrorMessage(e));
    }
  };

  const handleSaveSteamGridDBKey = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    const trimmedKey = steamGridDbApiKey.trim();
    setSgdbState({ status: "saving" });
    try {
      await SaveSteamGridDBAPIKey(trimmedKey);
      onSteamGridDbApiKeySaved(trimmedKey);
      setSgdbState({ status: trimmedKey ? "saved" : "cleared" });
    } catch (e: unknown) {
      setSgdbState({ status: "error", message: toErrorMessage(e) });
    }
  };

  return (
    <>
      {/* YouTube Account Section */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
          <div className="text-xs font-semibold text-text-primary flex items-center gap-2 min-w-0">
            <YouTubeMark className="text-[#ff4444] shrink-0" />
            <span className="truncate">YouTube Account</span>
          </div>
          <ConnectionBadge connected={authed} />
        </div>

        {!credsLoaded && (
          <div
            role="alert"
            className="flex items-center gap-2 p-3 bg-destructive/10 border border-destructive/30 rounded-md text-destructive text-xs"
          >
            <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 break-words">
              App credentials missing in .env
            </span>
          </div>
        )}

        {authed ? (
          <div className="flex flex-col gap-3 p-3.5 bg-elevated border border-border-subtle rounded-lg">
            <div className="flex items-center gap-2.5 min-w-0">
              <CheckCircle2
                size={16}
                aria-hidden="true"
                className="text-success shrink-0"
              />
              {channel?.thumbnail && (
                <img
                  src={channel.thumbnail}
                  alt={channel.title}
                  className="w-8 h-8 rounded-full object-cover shrink-0 border border-border-subtle"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-xs text-text-primary break-words leading-snug">
                  {channel?.title || "YouTube Connected"}
                </p>
                <p className="text-xs text-text-secondary leading-snug mt-0.5">
                  Your YouTube account is linked.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border-subtle">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={ytSyncing}
                onClick={async () => {
                  setYtSyncing(true);
                  setYtError("");
                  try {
                    await SyncChannelData();
                  } catch (e: unknown) {
                    setYtError(toErrorMessage(e));
                  } finally {
                    setYtSyncing(false);
                  }
                }}
              >
                {ytSyncing ? (
                  <Loader2
                    size={14}
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none shrink-0"
                  />
                ) : (
                  <RefreshCw size={14} aria-hidden="true" className="shrink-0" />
                )}
                <span>{ytSyncing ? "Syncing..." : "Sync"}</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleConnect}
                disabled={connecting}
              >
                {connecting && (
                  <Loader2
                    size={14}
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none shrink-0"
                  />
                )}
                <span>
                  {connecting ? "Opening browser..." : "Switch account"}
                </span>
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm ml-auto"
                onClick={async () => {
                  setYtError("");
                  try {
                    await InvalidateYouTubeClient();
                    onAuthDisconnect();
                  } catch (e: unknown) {
                    setYtError(toErrorMessage(e));
                  }
                }}
              >
                <Unplug size={14} aria-hidden="true" className="shrink-0" />
                <span>Disconnect</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 p-3.5 bg-elevated border border-border-subtle rounded-lg items-start">
            <p className="text-xs text-text-secondary leading-relaxed">
              Connect your YouTube account to upload videos directly from Amon Hen.
            </p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleConnect}
              disabled={connecting}
            >
              {connecting ? (
                <Loader2
                  size={16}
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none shrink-0"
                />
              ) : (
                <YouTubeMark />
              )}
              <span>
                {connecting ? "Waiting for browser..." : "Sign in with Google"}
              </span>
            </button>
          </div>
        )}

        <SectionError message={ytError} />
      </section>

      {/* Steam Account Section */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
          <div className="text-xs font-semibold text-text-primary flex items-center gap-2 min-w-0">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="#66c0f4"
              aria-hidden="true"
              className="shrink-0"
            >
              <path d="M12 2a10 10 0 0 0-10 10c0 4.7 3.3 8.7 7.7 9.7l2.8-4a2.5 2.5 0 0 1-.5-1.5 2.5 2.5 0 0 1 2.5-2.5c.3 0 .7.1 1 .2l2.7-3.9a3.5 3.5 0 1 1 3.8 5.7l-3.9 2.7c.1.3.2.7.2 1a2.5 2.5 0 0 1-2.5 2.5 2.5 2.5 0 0 1-1.5-.5l-4 2.8A10 10 0 1 0 12 2z" />
            </svg>
            <span className="truncate">Steam Account</span>
          </div>
          <ConnectionBadge connected={Boolean(steamId)} />
        </div>

        {steamId && !editingSteamKey ? (
          <div className="flex flex-col gap-3 p-3.5 bg-elevated border border-border-subtle rounded-lg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2
                  size={16}
                  aria-hidden="true"
                  className="text-success shrink-0"
                />
                <span className="text-xs font-semibold text-text-primary">
                  Steam Connected
                </span>
              </div>
              <span className="text-xs font-mono text-text-secondary tabular-nums break-all">
                {steamId}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border-subtle">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setSteamError("");
                  setEditingSteamKey(true);
                }}
              >
                <KeyRound size={14} aria-hidden="true" className="shrink-0" />
                <span>Edit API Key</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={steamSyncing}
                onClick={async () => {
                  setSteamSyncing(true);
                  setSteamError("");
                  try {
                    await SyncSteamData();
                  } catch (e: unknown) {
                    setSteamError(toErrorMessage(e));
                  } finally {
                    setSteamSyncing(false);
                  }
                }}
              >
                {steamSyncing ? (
                  <Loader2
                    size={14}
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none shrink-0"
                  />
                ) : (
                  <RefreshCw size={14} aria-hidden="true" className="shrink-0" />
                )}
                <span>{steamSyncing ? "Syncing..." : "Sync Steam"}</span>
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm ml-auto"
                onClick={handleSteamDisconnect}
              >
                <Unplug size={14} aria-hidden="true" className="shrink-0" />
                <span>Disconnect Steam</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 p-3.5 bg-elevated border border-border-subtle rounded-lg items-start">
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="steam-api-key-input"
                className="text-xs font-medium text-text-primary"
              >
                Steam Web API Key
              </label>
              <Tooltip label="Open Steam API key registration page in browser">
                <button
                  type="button"
                  onClick={() =>
                    BrowserOpenURL("https://steamcommunity.com/dev/apikey")
                  }
                  className="text-xs text-accent hover:underline inline-flex items-center gap-1 cursor-pointer rounded-sm transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>Get Steam Web API Key</span>
                  <ExternalLink
                    size={14}
                    aria-hidden="true"
                    className="shrink-0"
                  />
                </button>
              </Tooltip>
            </div>

            <div className="relative w-full">
              <input
                id="steam-api-key-input"
                type={showSteamKey ? "text" : "password"}
                autoComplete="off"
                className="control w-full min-w-0 pr-9 font-mono"
                placeholder="Steam Web API Key"
                value={steamApiKey}
                onChange={(e) => onSteamApiKeyChange(e.target.value)}
              />
              <Tooltip label={showSteamKey ? "Hide API key" : "Show API key"}>
                <button
                  type="button"
                  aria-label="Toggle API key visibility"
                  aria-pressed={showSteamKey}
                  onClick={() => setShowSteamKey((prev) => !prev)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-6 h-6 rounded-sm text-text-muted hover:text-text-primary cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showSteamKey ? (
                    <EyeOff size={16} aria-hidden="true" />
                  ) : (
                    <Eye size={16} aria-hidden="true" />
                  )}
                </button>
              </Tooltip>
            </div>

            <p className="text-xs text-text-secondary leading-relaxed">
              Stored locally on this device to sync your Steam library.
            </p>

            <div className="w-full flex flex-wrap items-center justify-end gap-2">
              {editingSteamKey && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setSteamError("");
                    setEditingSteamKey(false);
                  }}
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleSteamConnect}
                disabled={steamConnecting}
              >
                {steamConnecting && (
                  <Loader2
                    size={16}
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none shrink-0"
                  />
                )}
                <span>
                  {steamConnecting
                    ? "Waiting for login..."
                    : editingSteamKey
                      ? "Save Key"
                      : "Connect with Steam"}
                </span>
              </button>
            </div>
          </div>
        )}

        <SectionError message={steamError} />
      </section>

      {/* SteamGridDB Section */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
          <div className="text-xs font-semibold text-text-primary flex items-center gap-2 min-w-0">
            <KeyRound
              size={16}
              aria-hidden="true"
              className="text-text-muted shrink-0"
            />
            <span className="truncate">SteamGridDB</span>
          </div>
          <ConnectionBadge
            connected={Boolean(savedSteamGridDbApiKey)}
            connectedLabel="Saved"
            disconnectedLabel="Not set"
          />
        </div>

        <div className="flex flex-col gap-3 p-3.5 bg-elevated border border-border-subtle rounded-lg">
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="steamgriddb-api-key-input"
              className="text-xs font-medium text-text-primary"
            >
              SteamGridDB API Key
            </label>
            <Tooltip label="Open SteamGridDB API preferences page in browser">
              <button
                type="button"
                onClick={() =>
                  BrowserOpenURL(
                    "https://www.steamgriddb.com/profile/preferences/api",
                  )
                }
                className="text-xs text-accent hover:underline inline-flex items-center gap-1 cursor-pointer rounded-sm transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span>Get SteamGridDB API Key</span>
                <ExternalLink
                  size={14}
                  aria-hidden="true"
                  className="shrink-0"
                />
              </button>
            </Tooltip>
          </div>

          <form
            onSubmit={handleSaveSteamGridDBKey}
            className="flex w-full items-center gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <input
                id="steamgriddb-api-key-input"
                type={showSteamGridDbKey ? "text" : "password"}
                autoComplete="off"
                className="control w-full min-w-0 pr-9 font-mono"
                placeholder="SteamGridDB API Key"
                value={steamGridDbApiKey}
                onChange={(e) => {
                  onSteamGridDbApiKeyChange(e.target.value);
                  if (sgdbState.status !== "idle") {
                    setSgdbState({ status: "idle" });
                  }
                }}
              />
              <Tooltip
                label={showSteamGridDbKey ? "Hide API key" : "Show API key"}
              >
                <button
                  type="button"
                  aria-label="Toggle SteamGridDB API key visibility"
                  aria-pressed={showSteamGridDbKey}
                  onClick={() => setShowSteamGridDbKey((prev) => !prev)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-6 h-6 rounded-sm text-text-muted hover:text-text-primary cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showSteamGridDbKey ? (
                    <EyeOff size={16} aria-hidden="true" />
                  ) : (
                    <Eye size={16} aria-hidden="true" />
                  )}
                </button>
              </Tooltip>
            </div>
            <button
              type="submit"
              className="btn btn-primary btn-sm shrink-0"
              disabled={sgdbState.status === "saving"}
            >
              {sgdbState.status === "saving" && (
                <Loader2
                  size={14}
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none shrink-0"
                />
              )}
              <span>{sgdbState.status === "saving" ? "Saving..." : "Save"}</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-text-secondary leading-relaxed">
              Stored locally on this device to search game artwork.
            </p>
            {(sgdbState.status === "saved" || sgdbState.status === "cleared") && (
              <span
                role="status"
                className="inline-flex items-center gap-1 text-xs font-medium text-success shrink-0"
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>
                  {sgdbState.status === "saved" ? "API key saved" : "API key cleared"}
                </span>
              </span>
            )}
          </div>
        </div>

        <SectionError
          message={sgdbState.status === "error" ? sgdbState.message : ""}
        />
      </section>

      {/* System & Diagnostics Section */}
      <section className="flex flex-col gap-3">
        <div className="text-xs font-semibold text-text-primary flex items-center gap-2 border-b border-border-subtle pb-2">
          <SlidersHorizontal
            size={16}
            aria-hidden="true"
            className="text-text-muted shrink-0"
          />
          <span>System & Diagnostics</span>
        </div>

        <div className="flex flex-col bg-elevated border border-border-subtle rounded-lg divide-y divide-border-subtle">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
            <div className="min-w-[min(100%,180px)] flex-1">
              <p className="text-xs font-medium text-text-primary">
                Cache Folder
              </p>
              <p className="text-xs text-text-secondary mt-0.5 leading-relaxed">
                Open the local Amon Hen media and metadata cache folder
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={async () => {
                setSystemError("");
                try {
                  const dir = await GetCacheDir();
                  if (dir) await OpenFolderInExplorer(dir);
                } catch (e: unknown) {
                  setSystemError(toErrorMessage(e));
                }
              }}
            >
              <FolderOpen size={14} aria-hidden="true" className="shrink-0" />
              <span>Open Cache Folder</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
            <div className="min-w-[min(100%,180px)] flex-1">
              <p className="text-xs font-medium text-text-primary">
                Import YouTube Backup
              </p>
              <p className="text-xs text-text-secondary mt-0.5 leading-relaxed">
                Import channel data from a YouTube Takeout or export JSON file
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={importingJson}
              onClick={async () => {
                setImportingJson(true);
                setSystemError("");
                try {
                  await ImportYouTubeJSON();
                } catch (e: unknown) {
                  setSystemError(toErrorMessage(e));
                } finally {
                  setImportingJson(false);
                }
              }}
            >
              {importingJson ? (
                <Loader2
                  size={14}
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none shrink-0"
                />
              ) : (
                <FileUp size={14} aria-hidden="true" className="shrink-0" />
              )}
              <span>
                {importingJson ? "Importing..." : "Import YouTube JSON"}
              </span>
            </button>
          </div>

          {onOpenDevLogs && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
              <div className="min-w-[min(100%,180px)] flex-1">
                <p className="text-xs font-medium text-text-primary">
                  API Quota & Dev Logs
                </p>
                <p className="text-xs text-text-secondary mt-0.5 leading-relaxed">
                  Monitor YouTube API usage, quota limits, and system logs
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onOpenDevLogs}
              >
                <Activity size={14} aria-hidden="true" className="shrink-0" />
                <span>API Quota & Logs</span>
              </button>
            </div>
          )}
        </div>

        <SectionError message={systemError} />
      </section>
    </>
  );
}
