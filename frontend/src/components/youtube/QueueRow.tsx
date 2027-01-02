import { useId, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  GripVertical,
  Loader2,
  PauseCircle,
  Pencil,
  Play,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { QueueItem } from "./UploadQueue";
import VideoPill from "../video/VideoPill";
import { Tooltip } from "../ui/Tooltip";
import { VideoFile } from "../../types";
import { formatSize } from "../../utils/videoUtils";

interface StatusMeta {
  readonly label: string;
  readonly badgeClassName: string;
  readonly rowClassName: string;
  readonly thumbOpacity: number;
  readonly icon: React.ReactNode;
}

function getStatusMeta(status: QueueItem["status"]): StatusMeta {
  switch (status) {
    case "uploading":
      return {
        label: "Uploading",
        badgeClassName: "text-accent bg-accent/10 border-accent/30",
        rowClassName: "border-accent/30 bg-accent/5",
        thumbOpacity: 0.08,
        icon: (
          <Loader2
            size={14}
            className="text-accent animate-spin motion-reduce:animate-none shrink-0"
            aria-hidden="true"
          />
        ),
      };
    case "processing":
      return {
        label: "Processing",
        badgeClassName: "text-info bg-info/10 border-info/30",
        rowClassName: "border-info/30 bg-info/5",
        thumbOpacity: 0.06,
        icon: (
          <Loader2
            size={14}
            className="text-info animate-spin motion-reduce:animate-none shrink-0"
            aria-hidden="true"
          />
        ),
      };
    case "done":
      return {
        label: "Done",
        badgeClassName: "text-success bg-success/10 border-success/30",
        rowClassName: "border-success/30 bg-success/5",
        thumbOpacity: 0.05,
        icon: (
          <CheckCircle2
            size={14}
            className="text-success shrink-0"
            aria-hidden="true"
          />
        ),
      };
    case "error":
      return {
        label: "Failed",
        badgeClassName:
          "text-destructive bg-destructive/10 border-destructive/30",
        rowClassName: "border-destructive/30 bg-destructive/5",
        thumbOpacity: 0.06,
        icon: (
          <AlertCircle
            size={14}
            className="text-destructive shrink-0"
            aria-hidden="true"
          />
        ),
      };
    case "interrupted":
      return {
        label: "Interrupted",
        badgeClassName: "text-warning bg-warning/10 border-warning/30",
        rowClassName: "border-warning/30 bg-warning/5",
        thumbOpacity: 0.08,
        icon: (
          <PauseCircle
            size={14}
            className="text-warning shrink-0"
            aria-hidden="true"
          />
        ),
      };
    case "pending":
      return {
        label: "Pending",
        badgeClassName:
          "text-text-secondary bg-elevated border-border-subtle",
        rowClassName: "border-border-subtle bg-elevated hover:border-border-medium",
        thumbOpacity: 0.06,
        icon: (
          <Clock
            size={14}
            className="text-text-muted shrink-0"
            aria-hidden="true"
          />
        ),
      };
  }
}

function formatEta(bytesRemaining: number, speed: number): string {
  if (!speed || speed <= 0) return "";
  const secs = bytesRemaining / speed;
  if (secs < 60) return `~${Math.round(secs)}s left`;
  if (secs < 3600) return `~${Math.round(secs / 60)}m left`;
  return `~${(secs / 3600).toFixed(1)}h left`;
}

function formatDuration(ms: number): string {
  const totalSecs = Math.round(ms / 1000);
  if (totalSecs < 60) return `${totalSecs}s`;
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

interface EditFormProps {
  item: QueueItem;
  onSave: (patch: Partial<QueueItem>) => void;
  onCancel: () => void;
}

function EditForm({ item, onSave, onCancel }: EditFormProps) {
  const formId = useId();
  const titleId = `${formId}-title`;
  const descriptionId = `${formId}-description`;
  const privacyLabelId = `${formId}-privacy`;

  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description);
  const [privacy, setPrivacy] = useState<"public" | "unlisted" | "private">(
    item.privacy,
  );

  return (
    <div className="relative z-10 flex flex-col gap-3 mt-1 p-3 w-full min-w-0 bg-surface rounded-lg border border-border-subtle animate-fadeIn motion-reduce:animate-none">
      <div className="flex flex-col gap-1 min-w-0">
        <label
          htmlFor={titleId}
          className="text-xs font-medium text-text-secondary"
        >
          Title
        </label>
        <input
          id={titleId}
          className="control w-full min-w-0"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={100}
          autoFocus
        />
      </div>
      <div className="flex flex-col gap-1 min-w-0">
        <label
          htmlFor={descriptionId}
          className="text-xs font-medium text-text-secondary"
        >
          Description
        </label>
        <textarea
          id={descriptionId}
          className="w-full min-w-0 bg-elevated border border-border-subtle rounded-[6px] px-3 py-2 text-xs text-text-primary outline-none transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:border-accent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring resize-y min-h-[72px]"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <span
          id={privacyLabelId}
          className="text-xs font-medium text-text-secondary"
        >
          Privacy
        </span>
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-labelledby={privacyLabelId}
        >
          {(["public", "unlisted", "private"] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={privacy === p}
              onClick={() => setPrivacy(p)}
              className={`btn btn-sm motion-reduce:transition-none ${
                privacy === p
                  ? "bg-accent/15 text-accent border-accent/40 hover:enabled:bg-accent/20"
                  : "bg-elevated border-border-subtle text-text-secondary hover:enabled:text-text-primary hover:enabled:border-border-medium"
              }`}
            >
              {p.charAt(0).toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          className="btn btn-secondary btn-sm motion-reduce:transition-none"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm motion-reduce:transition-none"
          onClick={() =>
            onSave({ title: title.trim() || item.title, description, privacy })
          }
          disabled={!title.trim()}
        >
          Save
        </button>
      </div>
    </div>
  );
}

interface RowActionsProps {
  readonly item: QueueItem;
  readonly editingId: string | null;
  readonly onEdit: (id: string | null) => void;
  readonly onRemove: (id: string) => void;
  readonly onRetry: (id: string) => void;
  readonly onCancel: (id: string, path: string) => void;
  readonly onResume?: (id: string, path: string) => void;
  readonly onDiscard?: (id: string, path: string) => void;
}

function RowActions({
  item,
  editingId,
  onEdit,
  onRemove,
  onRetry,
  onCancel,
  onResume,
  onDiscard,
}: RowActionsProps) {
  if (item.status === "interrupted") {
    return (
      <div className="flex items-center gap-2">
        <Tooltip label="Resume upload">
          <button
            type="button"
            className="btn btn-primary btn-sm motion-reduce:transition-none"
            aria-label="Resume upload"
            onClick={(e) => {
              e.stopPropagation();
              onResume?.(item.id, item.videoPath);
            }}
          >
            <Play size={14} aria-hidden="true" />
            <span>Resume</span>
          </button>
        </Tooltip>
        <span
          className="h-4 w-px bg-border-subtle shrink-0"
          aria-hidden="true"
        />
        <Tooltip label="Discard saved session">
          <button
            type="button"
            className="btn btn-danger btn-sm motion-reduce:transition-none"
            aria-label="Discard session"
            onClick={(e) => {
              e.stopPropagation();
              onDiscard?.(item.id, item.videoPath);
            }}
          >
            <Trash2 size={14} aria-hidden="true" />
            <span>Discard</span>
          </button>
        </Tooltip>
      </div>
    );
  }

  if (item.status === "pending") {
    return (
      <>
        <Tooltip label="Edit metadata">
          <button
            type="button"
            className="btn btn-secondary btn-sm px-2 motion-reduce:transition-none"
            aria-label="Edit metadata"
            aria-expanded={editingId === item.id}
            onClick={() => onEdit(editingId === item.id ? null : item.id)}
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
        </Tooltip>
        <Tooltip label="Remove from queue">
          <button
            type="button"
            className="btn btn-secondary btn-sm px-2 text-text-secondary hover:enabled:text-destructive hover:enabled:border-destructive/40 motion-reduce:transition-none"
            aria-label="Remove item"
            onClick={() => onRemove(item.id)}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </Tooltip>
      </>
    );
  }

  if (item.status === "uploading" || item.status === "processing") {
    return (
      <Tooltip label="Cancel upload">
        <button
          type="button"
          className="btn btn-danger btn-sm px-2 motion-reduce:transition-none"
          aria-label="Cancel upload"
          onClick={() => onCancel(item.id, item.videoPath)}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </Tooltip>
    );
  }

  if (item.status === "error") {
    return (
      <>
        <Tooltip label="Retry upload">
          <button
            type="button"
            className="btn btn-secondary btn-sm px-2 motion-reduce:transition-none"
            aria-label="Retry upload"
            onClick={() => onRetry(item.id)}
          >
            <RotateCcw size={16} aria-hidden="true" />
          </button>
        </Tooltip>
        <Tooltip label="Remove from queue">
          <button
            type="button"
            className="btn btn-danger btn-sm px-2 motion-reduce:transition-none"
            aria-label="Remove item"
            onClick={() => onRemove(item.id)}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </Tooltip>
      </>
    );
  }

  return (
    <Tooltip label="Remove from queue">
      <button
        type="button"
        className="btn btn-secondary btn-sm px-2 text-text-secondary hover:enabled:text-destructive hover:enabled:border-destructive/40 motion-reduce:transition-none"
        aria-label="Remove item"
        onClick={() => onRemove(item.id)}
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

export interface QueueRowProps {
  item: QueueItem;
  index: number;
  total: number;
  pendingPosition?: number;
  isNext?: boolean;
  editingId: string | null;
  draggingId: string | null;
  dragOverId: string | null;
  onEdit: (id: string | null) => void;
  onSaveEdit: (id: string, patch: Partial<QueueItem>) => void;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  onCancel: (id: string, path: string) => void;
  onResume?: (id: string, path: string) => void;
  onDiscard?: (id: string, path: string) => void;
  onMoveUp: (i: number) => void;
  onMoveDown: (i: number) => void;
  onDragStart: (id: string) => void;
  onDragOver: (id: string) => void;
  onDrop: () => void;
  onDragEnd: () => void;
}

export function QueueRow({
  item,
  index,
  total,
  pendingPosition,
  isNext = false,
  editingId,
  draggingId,
  dragOverId,
  onEdit,
  onSaveEdit,
  onRemove,
  onRetry,
  onCancel,
  onResume,
  onDiscard,
  onMoveUp,
  onMoveDown,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: QueueRowProps) {
  const [thumbBase64, setThumbBase64] = useState<string | null>(null);
  const isDragging = draggingId === item.id;
  const isDragOver = dragOverId === item.id && draggingId !== item.id;
  const isPending = item.status === "pending";
  const statusMeta = getStatusMeta(item.status);
  const progressValue = Math.max(0, Math.min(100, item.progress ?? 0));

  const videoFile: VideoFile = {
    name: item.videoName,
    path: item.videoPath,
    size: item.size || 0,
    modTime: 0,
    folder: "",
    game: item.gameTag || "",
    youtubeTitle: item.title,
    youtubeId: item.status === "done" ? "done" : undefined,
  };

  const bytesRemaining = item.size
    ? item.size * (1 - progressValue / 100)
    : 0;
  const eta =
    item.status === "uploading" && item.uploadSpeed
      ? formatEta(bytesRemaining, item.uploadSpeed)
      : "";

  const rowSurfaceClass = isDragging
    ? "opacity-40 border-accent/40 bg-accent/10"
    : isDragOver
      ? "border-accent/60 bg-accent/15"
      : statusMeta.rowClassName;

  return (
    <div
      draggable={isPending}
      onDragStart={() => onDragStart(item.id)}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver(item.id);
      }}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={`relative overflow-hidden flex flex-col gap-2 p-3 rounded-xl border transition-[color,background-color,border-color,opacity] duration-150 motion-reduce:transition-none ${rowSurfaceClass}`}
    >
      {thumbBase64 && (
        <div
          className="absolute inset-0 bg-cover bg-center blur-[12px] saturate-[1.2] pointer-events-none transition-opacity duration-200 motion-reduce:transition-none"
          style={{
            backgroundImage: `url(${thumbBase64})`,
            opacity: statusMeta.thumbOpacity,
          }}
        />
      )}

      <div className="relative z-10 grid grid-cols-[1.5rem_minmax(0,1fr)_auto] md:grid-cols-[1.5rem_minmax(0,1fr)_12rem_12rem] gap-x-3 gap-y-2 items-center group/row min-w-0">
        {/* Left: reorder controls for pending, status icon otherwise */}
        {isPending ? (
          <div className="flex flex-col items-center justify-center gap-0.5 shrink-0">
            <Tooltip label="Move up">
              <button
                type="button"
                aria-label={`Move ${item.title} up`}
                disabled={index <= 0}
                onClick={() => onMoveUp(index)}
                className="inline-flex items-center justify-center w-6 h-5 rounded text-text-muted hover:text-text-primary hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 disabled:pointer-events-none transition-colors duration-150 motion-reduce:transition-none cursor-pointer"
              >
                <ChevronUp size={14} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip label="Drag to reorder">
              <span
                className="flex items-center justify-center w-6 h-5 cursor-grab active:cursor-grabbing text-text-muted hover:text-text-primary transition-colors duration-150 motion-reduce:transition-none"
                aria-hidden="true"
              >
                <GripVertical size={16} />
              </span>
            </Tooltip>
            <Tooltip label="Move down">
              <button
                type="button"
                aria-label={`Move ${item.title} down`}
                disabled={index >= total - 1}
                onClick={() => onMoveDown(index)}
                className="inline-flex items-center justify-center w-6 h-5 rounded text-text-muted hover:text-text-primary hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 disabled:pointer-events-none transition-colors duration-150 motion-reduce:transition-none cursor-pointer"
              >
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        ) : (
          <div className="w-6 h-6 rounded-md flex items-center justify-center shrink-0">
            {statusMeta.icon}
          </div>
        )}

        {/* Center: video pill (truncates cleanly without obscuring actions) */}
        <div className="relative min-w-0 overflow-hidden">
          <VideoPill
            video={videoFile}
            viewMode="list"
            compact={true}
            uploadProgress={
              item.status === "uploading" || item.status === "interrupted"
                ? progressValue
                : undefined
            }
            uploadSpeed={
              item.status === "uploading" ? item.uploadSpeed : undefined
            }
            readOnlyThumbnail={true}
            onThumbLoaded={setThumbBase64}
          />
        </div>

        {/* Right: bounded metrics + status badge track and reserved actions track */}
        <div className="flex flex-col items-end justify-center gap-2 shrink-0 md:contents">
          {/* State label (non-color indicator) + progress metrics */}
          <div
            data-testid="queue-row-metrics"
            className="flex flex-col items-end justify-center gap-1 min-w-0 md:w-full"
          >
            <div className="flex items-center justify-end gap-1.5 flex-wrap">
              {isPending && pendingPosition !== undefined && (
                <span
                  data-testid="queue-row-order"
                  className="inline-flex items-center rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-xs font-medium text-text-secondary tabular-nums whitespace-nowrap"
                >
                  #{pendingPosition}
                </span>
              )}
              {isPending && isNext && (
                <span className="inline-flex items-center rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent whitespace-nowrap">
                  Next
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusMeta.badgeClassName}`}
              >
                {statusMeta.label}
              </span>
            </div>
            {item.status === "uploading" && progressValue < 100 && (
              <div className="flex items-center justify-end gap-1.5 flex-wrap text-xs tabular-nums whitespace-nowrap">
                {item.uploadSpeed && item.uploadSpeed > 0 && (
                  <span className="font-medium text-accent">
                    {formatSize(item.uploadSpeed)}/s
                  </span>
                )}
                {eta && <span className="text-text-secondary">{eta}</span>}
                <span className="font-semibold text-accent">
                  {Math.round(progressValue)}%
                </span>
              </div>
            )}
            {item.status === "uploading" && progressValue >= 100 && (
              <div className="flex items-center justify-end gap-1.5 text-xs tabular-nums whitespace-nowrap">
                <span className="font-semibold text-accent">100%</span>
                <span className="text-text-secondary">Processing...</span>
              </div>
            )}
            {item.status === "interrupted" && (
              <span className="text-xs font-semibold text-warning tabular-nums whitespace-nowrap">
                {Math.round(progressValue)}%
              </span>
            )}
            {item.status === "done" && item.startedAt && item.completedAt && (
              <span className="text-xs text-text-secondary tabular-nums whitespace-nowrap">
                Uploaded in {formatDuration(item.completedAt - item.startedAt)}
              </span>
            )}
          </div>

          {/* Action buttons */}
          <div
            data-testid="queue-row-actions"
            className="flex items-center justify-end gap-1.5 min-w-0 md:w-full"
          >
            {item.status === "done" && item.url && (
              <Tooltip label="Open uploaded video">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm text-success border-success/30 hover:enabled:bg-success/10 motion-reduce:transition-none"
                  onClick={(e) => e.stopPropagation()}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  <span>View</span>
                </a>
              </Tooltip>
            )}

            <RowActions
              item={item}
              editingId={editingId}
              onEdit={onEdit}
              onRemove={onRemove}
              onRetry={onRetry}
              onCancel={onCancel}
              onResume={onResume}
              onDiscard={onDiscard}
            />
          </div>
        </div>
      </div>

      {/* Inline error message (keeps video title and actions readable) */}
      {item.status === "error" && item.error && (
        <div
          role="alert"
          className="relative z-10 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
        >
          <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span className="break-words min-w-0">{item.error}</span>
        </div>
      )}

      {/* Inline edit form */}
      {editingId === item.id && isPending && (
        <EditForm
          item={item}
          onSave={(patch) => onSaveEdit(item.id, patch)}
          onCancel={() => onEdit(null)}
        />
      )}
    </div>
  );
}
