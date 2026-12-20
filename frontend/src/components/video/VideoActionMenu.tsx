import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const MENU_VIEWPORT_PADDING_PX = 8;
const MENU_ANCHOR_GAP_PX = 4;

export interface VideoActionMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon: React.ReactNode;
  readonly destructive?: boolean;
  readonly onSelect: () => void;
}

export type VideoActionMenuAnchor =
  | { readonly open: false }
  | {
      readonly open: true;
      readonly anchorX: number;
      readonly anchorY: number;
      readonly fromPointer: boolean;
    };

export interface VideoActionMenuProps {
  readonly id: string;
  readonly anchor: VideoActionMenuAnchor;
  readonly items: readonly VideoActionMenuItem[];
  readonly triggerRef: React.RefObject<HTMLElement | null>;
  readonly onClose: (restoreFocus: boolean) => void;
}

function clampCoord(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function computeMenuPosition(
  anchor: Extract<VideoActionMenuAnchor, { open: true }>,
  menuRect: DOMRect,
  viewportWidth: number,
  viewportHeight: number,
): { top: number; left: number } {
  const maxLeft = viewportWidth - menuRect.width - MENU_VIEWPORT_PADDING_PX;
  const maxTop = viewportHeight - menuRect.height - MENU_VIEWPORT_PADDING_PX;

  let preferredLeft: number;
  let preferredTop: number;

  if (anchor.fromPointer) {
    preferredLeft =
      anchor.anchorX + menuRect.width + MENU_VIEWPORT_PADDING_PX > viewportWidth
        ? anchor.anchorX - menuRect.width
        : anchor.anchorX;
    preferredTop =
      anchor.anchorY + menuRect.height + MENU_VIEWPORT_PADDING_PX > viewportHeight
        ? anchor.anchorY - menuRect.height
        : anchor.anchorY;
  } else {
    preferredLeft = anchor.anchorX - menuRect.width;
    preferredTop = anchor.anchorY + MENU_ANCHOR_GAP_PX;
    if (preferredTop + menuRect.height + MENU_VIEWPORT_PADDING_PX > viewportHeight) {
      preferredTop = anchor.anchorY - menuRect.height - MENU_ANCHOR_GAP_PX;
    }
  }

  return {
    left: clampCoord(preferredLeft, MENU_VIEWPORT_PADDING_PX, maxLeft),
    top: clampCoord(preferredTop, MENU_VIEWPORT_PADDING_PX, maxTop),
  };
}

export function VideoActionMenu({
  id,
  anchor,
  items,
  triggerRef,
  onClose,
}: VideoActionMenuProps): React.JSX.Element | null {
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [position, setPosition] = useState<{ top: number; left: number }>({
    top: MENU_VIEWPORT_PADDING_PX,
    left: MENU_VIEWPORT_PADDING_PX,
  });

  itemRefs.current.length = items.length;

  useLayoutEffect(() => {
    if (!anchor.open) return;
    const updatePosition = () => {
      const menuEl = menuRef.current;
      if (!menuEl) return;
      setPosition(
        computeMenuPosition(
          anchor,
          menuEl.getBoundingClientRect(),
          window.innerWidth,
          window.innerHeight,
        ),
      );
    };
    updatePosition();
    itemRefs.current[0]?.focus();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [anchor]);

  useEffect(() => {
    if (!anchor.open) return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (menuRef.current?.contains(target) || triggerRef.current?.contains(target))
      ) {
        return;
      }
      onClose(false);
    };
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleDocumentKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleDocumentKeyDown);
    };
  }, [anchor.open, onClose, triggerRef]);

  if (!anchor.open || items.length === 0) return null;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = itemRefs.current.filter(
      (el): el is HTMLButtonElement => el !== null,
    );
    if (buttons.length === 0) return;
    const currentIndex = buttons.findIndex((el) => el === document.activeElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      buttons[currentIndex >= 0 ? (currentIndex + 1) % buttons.length : 0]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      buttons[
        currentIndex >= 0
          ? (currentIndex - 1 + buttons.length) % buttons.length
          : buttons.length - 1
      ]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      e.stopPropagation();
      buttons[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      e.stopPropagation();
      buttons[buttons.length - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
    } else if (e.key === "Tab") {
      onClose(false);
    }
  };

  const firstDestructiveIndex = items.findIndex((item) => item.destructive);

  return createPortal(
    <div
      ref={menuRef}
      id={id}
      role="menu"
      aria-label="Video actions"
      onKeyDown={handleKeyDown}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{
        position: "fixed",
        top: `${position.top}px`,
        left: `${position.left}px`,
      }}
      className="z-[1000] min-w-[184px] max-w-[260px] rounded-lg border border-border-subtle bg-elevated p-1 shadow-sm text-text-primary"
    >
      {items.map((item, idx) => (
        <React.Fragment key={item.id}>
          {idx === firstDestructiveIndex && idx > 0 && (
            <div role="separator" className="my-1 border-t border-border-subtle" />
          )}
          <button
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            type="button"
            role="menuitem"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onClose(false);
              item.onSelect();
            }}
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer ${
              item.destructive
                ? "text-destructive hover:bg-destructive/15 focus-visible:bg-destructive/15"
                : "text-text-primary hover:bg-card focus-visible:bg-card"
            }`}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
          </button>
        </React.Fragment>
      ))}
    </div>,
    document.body,
  );
}
