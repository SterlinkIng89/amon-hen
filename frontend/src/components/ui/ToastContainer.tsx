import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { Tooltip } from "./Tooltip";

export type ToastType = "info" | "warning" | "error" | "success";

interface Toast {
  readonly id: string;
  readonly message: string;
  readonly type: ToastType;
}

interface ToastContextValue {
  addToast: (message: string, type?: ToastType) => void;
}

export const ToastContext = createContext<ToastContextValue>({
  addToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

// ─── Individual toast item ────────────────────────────────────────────────────

interface ToastTone {
  readonly tintClass: string;
  readonly borderClass: string;
  readonly iconClass: string;
  readonly role: "status" | "alert";
  readonly ariaLive: "polite" | "assertive";
  readonly statusLabel: string;
  readonly Icon: typeof Info;
}

const TOAST_TONES: Record<ToastType, ToastTone> = {
  info: {
    tintClass: "bg-info/10",
    borderClass: "border-info/40",
    iconClass: "text-info",
    role: "status",
    ariaLive: "polite",
    statusLabel: "Info",
    Icon: Info,
  },
  success: {
    tintClass: "bg-success/10",
    borderClass: "border-success/40",
    iconClass: "text-success",
    role: "status",
    ariaLive: "polite",
    statusLabel: "Success",
    Icon: CheckCircle2,
  },
  warning: {
    tintClass: "bg-warning/10",
    borderClass: "border-warning/40",
    iconClass: "text-warning",
    role: "alert",
    ariaLive: "assertive",
    statusLabel: "Warning",
    Icon: AlertTriangle,
  },
  error: {
    tintClass: "bg-destructive/10",
    borderClass: "border-destructive/40",
    iconClass: "text-destructive",
    role: "alert",
    ariaLive: "assertive",
    statusLabel: "Error",
    Icon: XCircle,
  },
};

function ToastItem({
  toast,
  onRemove,
}: {
  readonly toast: Toast;
  readonly onRemove: () => void;
}) {
  const tone = TOAST_TONES[toast.type];
  const { Icon } = tone;
  const [visible, setVisible] = useState(false);

  // Animate in
  useEffect(() => {
    const t = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(t);
  }, []);

  return (
    <div
      role={tone.role}
      aria-live={tone.ariaLive}
      aria-atomic="true"
      data-toast-type={toast.type}
      className={`w-full shrink-0 overflow-hidden rounded-md border bg-elevated shadow-sm transition-[opacity,transform] duration-150 ease-out motion-reduce:transform-none motion-reduce:transition-none ${tone.borderClass} ${
        visible ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"
      }`}
    >
      <div className={`flex items-start gap-2.5 px-3 py-2.5 ${tone.tintClass}`}>
        <Icon
          size={16}
          aria-hidden="true"
          className={`mt-0.5 shrink-0 ${tone.iconClass}`}
        />
        <div className="min-w-0 flex-1">
          <span className="sr-only">{tone.statusLabel}: </span>
          <p className="break-words text-xs font-medium leading-relaxed text-text-primary">
            {toast.message}
          </p>
        </div>
        <Tooltip label="Dismiss notification">
          <button
            type="button"
            onClick={onRemove}
            aria-label="Dismiss notification"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-text-secondary transition-colors duration-150 hover:bg-card hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-elevated motion-reduce:transition-none"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

// ─── Container rendered in the top-right client area ──────────────────────────

function ToastStack({
  toasts,
  onRemove,
}: {
  readonly toasts: readonly Toast[];
  readonly onRemove: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-label="Notifications"
      className="custom-scrollbar pointer-events-auto fixed right-[var(--desktop-gutter)] top-[var(--desktop-gutter)] z-[9999] flex max-h-[calc(100%-var(--desktop-gutter)*2)] w-[min(340px,calc(100%-var(--desktop-gutter)*2))] flex-col items-end gap-2 overflow-y-auto"
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onRemove={() => onRemove(t.id)} />
      ))}
    </div>
  );
}

// ─── Provider (wrap the app at root level) ────────────────────────────────────

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const t = timers.current.get(id);
    if (t) {
      clearTimeout(t);
      timers.current.delete(id);
    }
  }, []);

  const addToast = useCallback(
    (message: string, type: ToastType = "info") => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev, { id, message, type }]);
      const t = setTimeout(() => removeToast(id), 6000);
      timers.current.set(id, t);
    },
    [removeToast],
  );

  return (
    <ToastContext.Provider value={{ addToast }}>
      {children}
      <ToastStack toasts={toasts} onRemove={removeToast} />
    </ToastContext.Provider>
  );
}
