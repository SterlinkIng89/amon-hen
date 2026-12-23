import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  clampCoord,
  getActiveViewportBounds,
  subscribeOverlayPositionUpdates,
  type ViewportBounds,
} from "../ui/overlayPosition";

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
      readonly offsetX?: number;
      readonly offsetY?: number;
    };

export interface VideoActionMenuProps {
  readonly id: string;
  readonly anchor: VideoActionMenuAnchor;
  readonly items: readonly VideoActionMenuItem[];
  readonly triggerRef: React.RefObject<HTMLElement | null>;
  readonly cardRef?: React.RefObject<HTMLElement | null>;
  readonly onClose: (restoreFocus: boolean) => void;
}

interface MenuAnchorCoords {
  readonly anchorX: number;
  readonly anchorY: number;
  readonly anchorTop: number;
  readonly anchorLeft: number;
  readonly fromPointer: boolean;
}

function resolveMenuAnchorCoords(
  anchor: Extract<VideoActionMenuAnchor, { open: true }>,
  anchorEl: HTMLElement | null | undefined,
): MenuAnchorCoords {
  if (!anchor.fromPointer && anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    return {
      anchorX: rect.right,
      anchorY: rect.bottom,
      anchorTop: rect.top,
      anchorLeft: rect.left,
      fromPointer: false,
    };
  }
  if (
    anchor.fromPointer &&
    anchorEl &&
    anchor.offsetX !== undefined &&
    anchor.offsetY !== undefined
  ) {
    const rect = anchorEl.getBoundingClientRect();
    const x = rect.left + anchor.offsetX;
    const y = rect.top + anchor.offsetY;
    return {
      anchorX: x,
      anchorY: y,
      anchorTop: y,
      anchorLeft: x,
      fromPointer: true,
    };
  }
  return {
    anchorX: anchor.anchorX,
    anchorY: anchor.anchorY,
    anchorTop: anchor.anchorY,
    anchorLeft: anchor.anchorX,
    fromPointer: anchor.fromPointer,
  };
}

function computeMenuPosition(
  coords: MenuAnchorCoords,
  menuRect: DOMRect,
  viewport: ViewportBounds,
): { top: number; left: number } {
  const minLeft = viewport.left + MENU_VIEWPORT_PADDING_PX;
  const maxLeft = viewport.right - menuRect.width - MENU_VIEWPORT_PADDING_PX;
  const minTop = viewport.top + MENU_VIEWPORT_PADDING_PX;
  const maxTop = viewport.bottom - menuRect.height - MENU_VIEWPORT_PADDING_PX;

  let preferredLeft: number;
  let preferredTop: number;

  if (coords.fromPointer) {
    preferredLeft =
      coords.anchorX + menuRect.width + MENU_VIEWPORT_PADDING_PX > viewport.right
        ? coords.anchorX - menuRect.width
        : coords.anchorX;
    preferredTop =
      coords.anchorY + menuRect.height + MENU_VIEWPORT_PADDING_PX > viewport.bottom
        ? coords.anchorY - menuRect.height
        : coords.anchorY;
  } else {
    preferredLeft = coords.anchorX - menuRect.width;
    if (preferredLeft < minLeft) {
      preferredLeft = coords.anchorLeft;
    }
    preferredTop = coords.anchorY + MENU_ANCHOR_GAP_PX;
    if (preferredTop > maxTop) {
      preferredTop = coords.anchorTop - menuRect.height - MENU_ANCHOR_GAP_PX;
    }
  }

  return {
    left: clampCoord(preferredLeft, minLeft, maxLeft),
    top: clampCoord(preferredTop, minTop, maxTop),
  };
}

export function VideoActionMenu({
  id,
  anchor,
  items,
  triggerRef,
  cardRef,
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
    const anchorEl = anchor.fromPointer
      ? (cardRef?.current ?? triggerRef.current)
      : (triggerRef.current ?? cardRef?.current);

    const updatePosition = () => {
      const menuEl = menuRef.current;
      if (anchorEl && !anchorEl.isConnected) {
        onClose(false);
        return;
      }
      if (!menuEl) return;

      const coords = resolveMenuAnchorCoords(anchor, anchorEl);
      const next = computeMenuPosition(
        coords,
        menuEl.getBoundingClientRect(),
        getActiveViewportBounds(),
      );
      setPosition((prev) =>
        prev.top === next.top && prev.left === next.left ? prev : next,
      );
    };

    updatePosition();
    itemRefs.current[0]?.focus();
    const unsubscribe = subscribeOverlayPositionUpdates(updatePosition, [
      anchorEl,
      menuRef.current,
    ]);

    let mutationObserver: MutationObserver | null = null;
    if (anchorEl && typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver(() => {
        if (!anchorEl.isConnected) {
          onClose(false);
        }
      });
      mutationObserver.observe(document.body, { childList: true, subtree: true });
    }

    return () => {
      unsubscribe();
      mutationObserver?.disconnect();
    };
  }, [anchor, cardRef, onClose, triggerRef]);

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
