import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

const HOVER_DELAY_MS = 350;
const VIEWPORT_PADDING_PX = 8;
const TRIGGER_GAP_PX = 8;

export interface TooltipProps {
  readonly label: string;
  readonly children: React.ReactElement;
}

interface TriggerChildProps {
  readonly "aria-describedby"?: string;
  readonly title?: string;
  readonly onFocus?: (event: React.FocusEvent<HTMLElement>) => void;
  readonly onBlur?: (event: React.FocusEvent<HTMLElement>) => void;
  readonly onPointerEnter?: (event: React.PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave?: (event: React.PointerEvent<HTMLElement>) => void;
}

type TriggerElement = React.ReactElement<TriggerChildProps> & {
  readonly ref?: React.Ref<HTMLElement>;
};

interface TooltipPosition {
  readonly top: number;
  readonly left: number;
}

function assignRef(ref: React.Ref<HTMLElement> | undefined, node: HTMLElement | null): void {
  if (typeof ref === "function") {
    ref(node);
  } else if (ref && "current" in ref) {
    (ref as React.MutableRefObject<HTMLElement | null>).current = node;
  }
}

function mergeDescribedBy(existing: string | undefined, tooltipId: string): string {
  const parts = (existing ?? "").split(/\s+/).filter(Boolean);
  if (!parts.includes(tooltipId)) {
    parts.push(tooltipId);
  }
  return parts.join(" ");
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function computeTooltipPosition(
  triggerRect: DOMRect,
  tooltipRect: DOMRect,
  viewportWidth: number,
  viewportHeight: number,
): TooltipPosition {
  const centeredLeft = triggerRect.left + (triggerRect.width - tooltipRect.width) / 2;
  const maxLeft = viewportWidth - tooltipRect.width - VIEWPORT_PADDING_PX;
  const left = clamp(centeredLeft, VIEWPORT_PADDING_PX, maxLeft);

  const aboveTop = triggerRect.top - tooltipRect.height - TRIGGER_GAP_PX;
  const belowTop = triggerRect.bottom + TRIGGER_GAP_PX;
  const preferredTop = aboveTop >= VIEWPORT_PADDING_PX ? aboveTop : belowTop;
  const maxTop = viewportHeight - tooltipRect.height - VIEWPORT_PADDING_PX;
  const top = clamp(preferredTop, VIEWPORT_PADDING_PX, maxTop);

  return { top, left };
}

export function Tooltip({ label, children }: TooltipProps): React.JSX.Element {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<TooltipPosition>({
    top: VIEWPORT_PADDING_PX,
    left: VIEWPORT_PADDING_PX,
  });

  const triggerRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearHoverTimer();
    setOpen(false);
  }, [clearHoverTimer]);

  const showImmediately = useCallback(() => {
    clearHoverTimer();
    setOpen(true);
  }, [clearHoverTimer]);

  const scheduleShow = useCallback(() => {
    clearHoverTimer();
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      setOpen(true);
    }, HOVER_DELAY_MS);
  }, [clearHoverTimer]);

  useEffect(() => {
    return () => {
      clearHoverTimer();
    };
  }, [clearHoverTimer]);

  useEffect(() => {
    if (!open) return;
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        hide();
      }
    };
    document.addEventListener("keydown", handleDocumentKeyDown);
    return () => {
      document.removeEventListener("keydown", handleDocumentKeyDown);
    };
  }, [open, hide]);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const tooltipEl = tooltipRef.current;
    if (!triggerEl || !tooltipEl) return;
    setPosition(
      computeTooltipPosition(
        triggerEl.getBoundingClientRect(),
        tooltipEl.getBoundingClientRect(),
        window.innerWidth,
        window.innerHeight,
      ),
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, label, updatePosition]);

  const child = React.Children.only(children) as TriggerElement;
  const childRef = child.ref;

  const setMergedRef = useCallback(
    (node: HTMLElement | null) => {
      triggerRef.current = node;
      assignRef(childRef, node);
    },
    [childRef],
  );

  const describedBy = open
    ? mergeDescribedBy(child.props["aria-describedby"], tooltipId)
    : child.props["aria-describedby"];

  const triggerProps: TriggerChildProps & { ref: React.RefCallback<HTMLElement> } = {
    ref: setMergedRef,
    title: undefined,
    "aria-describedby": describedBy,
    onPointerEnter: (event) => {
      child.props.onPointerEnter?.(event);
      scheduleShow();
    },
    onPointerLeave: (event) => {
      child.props.onPointerLeave?.(event);
      hide();
    },
    onFocus: (event) => {
      child.props.onFocus?.(event);
      showImmediately();
    },
    onBlur: (event) => {
      child.props.onBlur?.(event);
      hide();
    },
  };

  const trigger = React.cloneElement(child, triggerProps);

  const portal = open
    ? createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              position: "fixed",
              top: `${position.top}px`,
              left: `${position.left}px`,
            }}
            className="z-[1000] pointer-events-none max-w-xs break-words rounded-sm border border-border-subtle bg-elevated px-2 py-1 text-xs leading-snug text-text-primary shadow-sm transition-opacity duration-150 motion-reduce:transition-none"
          >
            {label}
          </div>,
        document.body,
      )
    : null;

  return (
    <>
      {trigger}
      {portal}
    </>
  );
}
