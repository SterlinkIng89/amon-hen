import { FC, useState } from "react";
import { AlertCircle, AlertTriangle } from "lucide-react";
import type { NormalizerRow, NormalizerRowStatus } from "../../../hooks/usePlaylistNormalizer";
import type { GameProfile, YTVideo } from "../../../types";
import { cleanThumbnailUrl } from "../../../utils/thumbnailGenerator";
import {
  normalizeDateValue,
  type ExtractedTitleFields,
} from "../../../utils/titleNormalizer";
import { extractCustomVars } from "../../../utils/videoUtils";
import FieldInput from "../../ui/FieldInput";
import { Tooltip } from "../../ui/Tooltip";

function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

const STATUS_DISPLAY: Record<
  NormalizerRowStatus,
  { readonly label: string; readonly className: string; readonly title?: string }
> = {
  ready: {
    label: "Ready",
    className: "bg-accent/15 text-accent border-accent/30",
  },
  needs_review: {
    label: "Needs review",
    className: "bg-warning/10 text-warning border-warning/30",
  },
  already_normalized: {
    label: "Normalized",
    className: "bg-elevated text-text-secondary border-border-subtle",
    title: "Already normalized",
  },
  synced: {
    label: "Synced",
    className: "bg-success/10 text-success border-success/30",
  },
};

export interface PlaylistNormalizerRowProps {
  readonly row: NormalizerRow;
  readonly activeProfile?: GameProfile;
  readonly isBatchRunning: boolean;
  readonly onUpdateField: (
    videoId: string,
    patch: Partial<ExtractedTitleFields> & { customVar?: { key: string; value: string } },
  ) => void;
  readonly onWatchVideo: (video: YTVideo) => void;
  readonly onSaveDraft: (videoId: string) => void;
  readonly onSyncRow: (videoId: string) => void;
}

export const PlaylistNormalizerRow: FC<PlaylistNormalizerRowProps> = ({
  row,
  activeProfile,
  isBatchRunning,
  onUpdateField,
  onWatchVideo,
  onSaveDraft,
  onSyncRow,
}) => {
  const [isBrokenThumb, setIsBrokenThumb] = useState(false);

  const { video, fields, proposedTitle, missingFields, status, isDirty, isSyncing, syncError } =
    row;
  const missingSet = new Set(missingFields.map((f) => f.toLowerCase()));
  const isMultiplayer = activeProfile?.type === "multiplayer";
  const template = activeProfile?.titleTemplate || "";
  const customVarNames = isMultiplayer ? extractCustomVars(template) : [];
  const showsEpisodeInMultiplayer = isMultiplayer && /\{episode\}/i.test(template);
  const disabled = isBatchRunning || isSyncing;

  const statusMeta = STATUS_DISPLAY[status];
  const statusBadge = (
    <span
      tabIndex={statusMeta.title ? 0 : undefined}
      className={cn(
        "inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap",
        statusMeta.title && "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        statusMeta.className,
      )}
    >
      {isSyncing ? "Syncing..." : statusMeta.label}
    </span>
  );
  const canSync =
    !disabled &&
    status !== "already_normalized" &&
    status !== "synced" &&
    status !== "needs_review" &&
    Boolean(proposedTitle.trim());

  const inputBaseClass =
    "w-full bg-elevated border rounded-sm px-2 py-1 text-xs text-text-primary placeholder:text-text-muted outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40";

  const handleEpisodeChange = (raw: string) => {
    if (!raw) {
      onUpdateField(video.id, { episode: "" });
      return;
    }
    const parsed = parseInt(raw, 10);
    onUpdateField(video.id, {
      episode: !isNaN(parsed) && parsed > 0 ? parsed : "",
    });
  };

  const dateField = (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-text-secondary">Date</span>
      <FieldInput
        fieldKey="date"
        value={fields.date}
        onChange={(val) => onUpdateField(video.id, { date: val, dateSource: "manual" })}
        onBlur={() => {
          const normalized = normalizeDateValue(fields.date);
          if (normalized !== fields.date) {
            onUpdateField(video.id, { date: normalized, dateSource: "manual" });
          }
        }}
        placeholder="DD/MM/YY"
        disabled={disabled}
        className={cn(
          inputBaseClass,
          "tabular-nums",
          missingSet.has("date") ? "border-warning/70" : "border-border-subtle",
        )}
      />
    </div>
  );

  const eventField = (placeholder: string, spanFull = false) => (
    <div className={cn("flex flex-col gap-0.5", spanFull && "sm:col-span-2")}>
      <span className="text-xs text-text-secondary">Event</span>
      <FieldInput
        fieldKey="event"
        value={fields.event}
        onChange={(val) => onUpdateField(video.id, { event: val })}
        placeholder={placeholder}
        disabled={disabled}
        className={cn(
          inputBaseClass,
          missingSet.has("event") ? "border-warning/70" : "border-border-subtle",
        )}
      />
    </div>
  );

  const episodeField = (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-text-secondary">Episode</span>
      <input
        type="number"
        min={1}
        aria-label={`Episode for ${video.title}`}
        value={fields.episode}
        onChange={(e) => handleEpisodeChange(e.target.value)}
        placeholder="Ep"
        disabled={disabled}
        className={cn(
          inputBaseClass,
          "font-mono tabular-nums",
          missingSet.has("episode") ? "border-warning/70" : "border-border-subtle",
        )}
      />
    </div>
  );

  return (
    <tr
      data-testid={`normalizer-row-${video.id}`}
      className={cn(
        "hover:bg-elevated/40 transition-colors duration-150 motion-reduce:transition-none align-top",
        status === "needs_review" && "bg-warning/5",
        syncError && "bg-destructive/10",
      )}
    >
      {/* Thumbnail */}
      <td className="py-2.5 px-3 w-24 min-w-24">
        <div className="relative w-20 aspect-video rounded overflow-hidden border border-border-subtle bg-black/40 shrink-0">
          {video.thumbnailUrl && !isBrokenThumb ? (
            <img
              src={cleanThumbnailUrl(video.thumbnailUrl)}
              alt=""
              className="w-full h-full object-cover"
              loading="lazy"
              onError={() => setIsBrokenThumb(true)}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-xs text-text-secondary font-mono">
              No img
            </div>
          )}
        </div>
      </td>

      {/* Original Title */}
      <td className="py-2.5 px-3 min-w-[180px] max-w-[260px]">
        <div
          tabIndex={0}
          className="text-xs font-medium text-text-primary break-words rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {video.title}
        </div>
        <Tooltip label={video.id}>
          <div
            tabIndex={0}
            className="text-xs text-text-secondary font-mono mt-0.5 truncate rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {video.id}
          </div>
        </Tooltip>
      </td>

      {/* Inline Editable Fields */}
      <td className="py-2.5 px-3 min-w-[320px]">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {isMultiplayer ? (
            <>
              {customVarNames.map((varName) => {
                const isMissing = missingSet.has(varName.toLowerCase());
                return (
                  <div key={varName} className="flex flex-col gap-0.5">
                    <span className="text-xs text-text-secondary capitalize">{varName}</span>
                    <FieldInput
                      fieldKey={varName}
                      value={fields.customVars[varName] ?? ""}
                      onChange={(val) =>
                        onUpdateField(video.id, { customVar: { key: varName, value: val } })
                      }
                      placeholder={varName}
                      disabled={disabled}
                      className={cn(
                        inputBaseClass,
                        isMissing ? "border-warning/70" : "border-border-subtle",
                      )}
                    />
                  </div>
                );
              })}

              {eventField("Event")}

              <div className="flex flex-col gap-0.5">
                <span className="text-xs text-text-secondary">Game mode</span>
                <FieldInput
                  fieldKey="gamemode"
                  value={fields.gameMode}
                  onChange={(val) => onUpdateField(video.id, { gameMode: val })}
                  placeholder="Mode"
                  disabled={disabled}
                  className={cn(
                    inputBaseClass,
                    missingSet.has("gamemode") ? "border-warning/70" : "border-border-subtle",
                  )}
                />
              </div>

              {dateField}
              {showsEpisodeInMultiplayer && episodeField}
            </>
          ) : (
            <>
              {dateField}
              {episodeField}
              {eventField("Event or clip title", true)}
            </>
          )}
        </div>
      </td>

      {/* Proposed Title Preview */}
      <td className="py-2.5 px-3 min-w-[200px] max-w-[280px]">
        <div
          tabIndex={0}
          className="text-xs text-text-primary font-medium break-words rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {proposedTitle || <span className="text-text-secondary">—</span>}
        </div>
        {missingFields.length > 0 && (
          <div className="flex items-center gap-1 text-xs text-warning mt-1">
            <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />
            <span className="break-words">Missing: {missingFields.join(", ")}</span>
          </div>
        )}
        {syncError && (
          <div role="alert" className="flex items-start gap-1 text-xs text-destructive mt-1 break-words">
            <AlertCircle size={14} aria-hidden="true" className="shrink-0 mt-0.5" />
            <span>{syncError}</span>
          </div>
        )}
      </td>

      {/* Status */}
      <td className="py-2.5 px-3 w-36 min-w-36 text-center">
        {statusMeta.title ? <Tooltip label={statusMeta.title}>{statusBadge}</Tooltip> : statusBadge}
      </td>

      {/* Actions */}
      <td className="py-2.5 px-3 w-52 min-w-52 text-right">
        <div className="inline-flex items-center justify-end gap-1.5 shrink-0">
          <Tooltip label="Open video player">
            <button
              type="button"
              onClick={() => onWatchVideo(video)}
              aria-label={`Watch ${video.title}`}
              className="btn btn-secondary btn-sm motion-reduce:transition-none"
            >
              Watch
            </button>
          </Tooltip>
          <Tooltip label="Save draft locally">
            <button
              type="button"
              onClick={() => onSaveDraft(video.id)}
              disabled={!isDirty || disabled}
              aria-label={`Save draft for ${video.title}`}
              className="btn btn-secondary btn-sm motion-reduce:transition-none"
            >
              Save
            </button>
          </Tooltip>
          <Tooltip label="Sync title to YouTube">
            <button
              type="button"
              onClick={() => onSyncRow(video.id)}
              disabled={!canSync}
              aria-label={`Sync ${video.title}`}
              className="btn btn-primary btn-sm motion-reduce:transition-none"
            >
              Sync
            </button>
          </Tooltip>
        </div>
      </td>
    </tr>
  );
};
