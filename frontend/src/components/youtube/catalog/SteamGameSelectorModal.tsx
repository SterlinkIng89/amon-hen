import { FC, useState, useEffect, useCallback, useId, useRef } from "react";
import { AlertCircle, Loader2, Search, X } from "lucide-react";
import { backend } from "../../../../wailsjs/go/models";
import { SearchSteamGames, SetSteamAppID } from "../../../../wailsjs/go/backend/App";
import { Tooltip } from "../../ui/Tooltip";

export interface SteamGameSelectorModalProps {
  readonly isOpen: boolean;
  readonly tag: string;
  readonly currentAppId: string | null;
  readonly currentGameTitle?: string;
  readonly onSelectAppId: (appId: string | null) => void;
  readonly onClose: () => void;
}

export const SteamGameSelectorModal: FC<SteamGameSelectorModalProps> = ({
  isOpen,
  tag,
  currentAppId,
  currentGameTitle,
  onSelectAppId,
  onClose,
}) => {
  const [searchQuery, setSearchQuery] = useState(tag);
  const [customAppId, setCustomAppId] = useState("");
  const [results, setResults] = useState<readonly backend.SteamSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchRetryKey, setSearchRetryKey] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const searchInputId = useId();
  const customInputId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Reset search query to tag when opened
  useEffect(() => {
    if (isOpen) {
      setSearchQuery(tag);
      setCustomAppId(currentAppId ?? "");
      setSearchError(null);
      setErrorMsg(null);
    }
  }, [isOpen, tag, currentAppId]);

  // Move focus into modal on open and restore on close
  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    searchInputRef.current?.focus();
    return () => {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    };
  }, [isOpen]);

  // Debounced search
  useEffect(() => {
    if (!isOpen) return;
    const query = searchQuery.trim();
    if (!query) {
      setResults([]);
      setSearchError(null);
      setIsLoading(false);
      return;
    }

    let active = true;
    setIsLoading(true);
    setSearchError(null);

    const timer = setTimeout(() => {
      SearchSteamGames(query)
        .then((items) => {
          if (active) {
            setResults(items || []);
            setSearchError(null);
            setIsLoading(false);
          }
        })
        .catch(() => {
          if (active) {
            setResults([]);
            setSearchError("Failed to search Steam games. Check your connection and try again.");
            setIsLoading(false);
          }
        });
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [isOpen, searchQuery, searchRetryKey]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    [onClose]
  );

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, handleKeyDown]);

  const handleSelectGame = async (appId: string) => {
    setIsSaving(true);
    setErrorMsg(null);
    try {
      await SetSteamAppID(tag, appId);
      onSelectAppId(appId);
      onClose();
    } catch {
      setErrorMsg("Failed to save Steam AppID binding.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyCustomAppId = async () => {
    const trimmed = customAppId.trim();
    if (!trimmed) return;
    if (!/^\d+$/.test(trimmed)) {
      setErrorMsg("AppID must contain digits only.");
      return;
    }
    await handleSelectGame(trimmed);
  };

  const handleUnlink = async () => {
    setIsSaving(true);
    setErrorMsg(null);
    try {
      await SetSteamAppID(tag, "");
      onSelectAppId(null);
      onClose();
    } catch {
      setErrorMsg("Failed to unlink Steam AppID.");
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const trimmedQuery = searchQuery.trim();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="steam-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 motion-reduce:animate-none"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-lg bg-surface border border-border-medium rounded-xl shadow-sm flex flex-col max-h-[85vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border-subtle bg-elevated/40">
          <div className="min-w-0">
            <h3 id="steam-modal-title" className="text-sm font-semibold text-text-primary truncate">
              Link Steam Game for &ldquo;{tag}&rdquo;
            </h3>
            <p className="text-xs text-text-secondary mt-0.5">
              Select the correct Steam title or provide an exact Steam AppID.
            </p>
          </div>
          <Tooltip label="Close dialog">
            <button
              type="button"
              onClick={onClose}
              className="btn btn-sm btn-ghost shrink-0 px-1.5"
              aria-label="Close dialog"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1 custom-scrollbar">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive"
            >
              <AlertCircle size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
              <span className="break-words">{errorMsg}</span>
            </div>
          )}

          {/* Current match state */}
          <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-elevated/40 border border-border-subtle">
            <div className="space-y-0.5 min-w-0">
              <span className="text-xs font-medium text-text-secondary">Currently Matched</span>
              <div className="text-xs font-semibold text-text-primary truncate">
                {currentAppId ? (
                  <span>
                    {currentGameTitle ? `${currentGameTitle} ` : ""}
                    <span className="font-mono tabular-nums text-text-secondary font-normal">
                      (AppID {currentAppId})
                    </span>
                  </span>
                ) : (
                  <span className="text-text-secondary font-normal">No Steam match linked</span>
                )}
              </div>
            </div>
            {currentAppId && (
              <button
                type="button"
                onClick={handleUnlink}
                disabled={isSaving}
                className="btn btn-sm btn-danger shrink-0"
              >
                Unlink
              </button>
            )}
          </div>

          {/* Search Steam games */}
          <div className="space-y-1.5">
            <label htmlFor={searchInputId} className="text-xs font-medium text-text-secondary">
              Search Steam store &amp; local library
            </label>
            <div className="relative group">
              <Search
                size={14}
                aria-hidden="true"
                className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary group-focus-within:text-accent transition-colors duration-150 motion-reduce:transition-none pointer-events-none"
              />
              <input
                ref={searchInputRef}
                id={searchInputId}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search game title..."
                className="w-full h-9 bg-elevated border border-border-subtle rounded-[6px] pl-9 pr-9 text-xs text-text-primary placeholder:text-text-muted outline-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring transition-[color,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none"
              />
              {isLoading && (
                <div className="absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary">
                  <Loader2
                    size={14}
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Search results list */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-text-secondary">Search Results</span>
              {!isLoading && !searchError && trimmedQuery && (
                <span className="text-xs font-mono tabular-nums text-text-secondary">
                  {results.length} {results.length === 1 ? "result" : "results"}
                </span>
              )}
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
              {isLoading ? (
                <div role="status" aria-label="Searching Steam games" className="space-y-1.5">
                  <span className="sr-only">Searching Steam games...</span>
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-border-subtle bg-elevated/30 animate-pulse motion-reduce:animate-none"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-16 h-8 rounded-md bg-card shrink-0" />
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="h-3 w-2/3 rounded bg-card" />
                          <div className="h-3 w-1/3 rounded bg-card" />
                        </div>
                      </div>
                      <div className="h-7 w-16 rounded-[6px] bg-card shrink-0" />
                    </div>
                  ))}
                </div>
              ) : searchError ? (
                <div
                  role="alert"
                  className="p-3.5 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive space-y-2.5"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
                    <span className="break-words">{searchError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSearchRetryKey((k) => k + 1)}
                    className="btn btn-sm btn-secondary"
                  >
                    Retry search
                  </button>
                </div>
              ) : !trimmedQuery ? (
                <div className="text-xs text-text-secondary text-center py-6 bg-elevated/20 rounded-lg border border-dashed border-border-subtle">
                  Enter a game title to search Steam.
                </div>
              ) : results.length === 0 ? (
                <div className="text-xs text-text-secondary text-center py-6 bg-elevated/20 rounded-lg border border-dashed border-border-subtle">
                  No games found for &ldquo;{trimmedQuery}&rdquo;.
                </div>
              ) : (
                results.map((item) => {
                  const isCurrent = item.appId === currentAppId;
                  return (
                    <div
                      key={item.appId}
                      className={`flex items-center justify-between gap-3 p-2.5 rounded-lg border transition-colors duration-150 motion-reduce:transition-none ${
                        isCurrent
                          ? "bg-accent/15 border-accent/40"
                          : "bg-elevated/30 border-border-subtle hover:bg-elevated/70 hover:border-border-medium"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {item.headerUrl ? (
                          <img
                            src={item.headerUrl}
                            alt={item.name}
                            className="w-16 h-8 object-cover rounded-md bg-elevated shrink-0 border border-border-subtle"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-16 h-8 rounded-md bg-elevated shrink-0 border border-border-subtle flex items-center justify-center text-xs text-text-secondary">
                            Steam
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-text-primary truncate">
                            {item.name}
                          </div>
                          <div className="text-xs font-mono tabular-nums text-text-secondary">
                            AppID: {item.appId}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0">
                        {isCurrent ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-[6px] text-xs font-medium bg-accent/15 text-accent border border-accent/30">
                            Selected
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSelectGame(item.appId)}
                            disabled={isSaving}
                            className="btn btn-sm btn-primary"
                          >
                            Select
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Manual AppID override */}
          <div className="pt-3 border-t border-border-subtle space-y-1.5">
            <label htmlFor={customInputId} className="text-xs font-medium text-text-secondary">
              Or specify Steam AppID directly
            </label>
            <div className="flex gap-2">
              <input
                id={customInputId}
                type="text"
                value={customAppId}
                onChange={(e) => setCustomAppId(e.target.value)}
                placeholder="e.g. 3830"
                className="flex-1 min-w-0 h-8 bg-elevated border border-border-subtle rounded-[6px] px-3 text-xs text-text-primary placeholder:text-text-muted outline-none hover:border-border-medium focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring font-mono tabular-nums transition-[color,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none"
              />
              <button
                type="button"
                onClick={handleApplyCustomAppId}
                disabled={!customAppId.trim() || isSaving}
                className="btn btn-sm btn-secondary shrink-0 h-8"
              >
                Apply AppID
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-border-subtle bg-elevated/40 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-sm btn-secondary"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
