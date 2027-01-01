import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { iconSizes } from "../iconSizes";
import type {
  StudioPublishAction,
  ThumbnailPublishFooterProps,
} from "./studioTypes";

const ACTION_BUTTON_BASE =
  "min-h-8 px-3 py-1.5 inline-flex items-center justify-center gap-1.5 rounded border text-xs font-medium leading-none transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-base disabled:opacity-40 disabled:cursor-not-allowed max-w-full whitespace-nowrap";

const ACTION_VARIANT_STYLES: Record<StudioPublishAction["variant"], string> = {
  primary:
    "border-transparent bg-accent text-accent-foreground hover:enabled:bg-accent-hover",
  secondary:
    "border-border-subtle bg-elevated text-text-primary hover:enabled:bg-card-hover hover:enabled:border-border-medium",
};

const STATUS_META = {
  error: {
    role: "alert",
    className: "border-destructive/40 bg-destructive/15 text-destructive",
    Icon: AlertCircle,
  },
  success: {
    role: "status",
    className: "border-success/30 bg-success/15 text-success",
    Icon: CheckCircle2,
  },
} as const;

export default function ThumbnailPublishFooter({
  actions,
  hint,
  status = null,
}: ThumbnailPublishFooterProps) {
  const statusMeta = status ? STATUS_META[status.type] : null;

  return (
    <footer className="flex flex-col gap-2 w-full min-w-0 border-t border-border-subtle bg-card/60 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <p className="m-0 min-w-0 flex-1 basis-48 text-xs leading-snug text-text-secondary break-words">
          {hint}
        </p>

        {actions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {actions.map((action) => {
              const isBusy = Boolean(action.busy);
              const isDisabled = Boolean(action.disabled || isBusy);
              const label = isBusy ? (action.busyLabel ?? action.label) : action.label;

              return (
                <button
                  key={action.id}
                  type="button"
                  disabled={isDisabled}
                  aria-busy={isBusy || undefined}
                  onClick={() => {
                    void action.onClick();
                  }}
                  className={`${ACTION_BUTTON_BASE} ${ACTION_VARIANT_STYLES[action.variant]}`}
                >
                  {isBusy && (
                    <Loader2
                      size={iconSizes.metadata}
                      className="shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {status && statusMeta && (
        <p
          role={statusMeta.role}
          className={`m-0 flex items-start gap-2 rounded border px-2.5 py-1.5 text-xs leading-snug min-w-0 ${statusMeta.className}`}
        >
          <statusMeta.Icon
            size={iconSizes.metadata}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <span className="min-w-0 break-words">{status.message}</span>
        </p>
      )}
    </footer>
  );
}
