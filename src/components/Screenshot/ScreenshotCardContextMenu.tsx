import {
  CheckSquare,
  Copy,
  Crop,
  Eye,
  FolderOpen,
  Link,
  Pencil,
  Pin,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { computeContextMenuPosition } from "../../lib/textFormat";
import type { ScreenshotHistoryItem } from "../../types";

export interface ScreenshotCardMenuRequest {
  itemId: string;
  x: number;
  y: number;
  viaKeyboard: boolean;
  seq: number;
}

interface ScreenshotCardContextMenuProps {
  request: ScreenshotCardMenuRequest | null;
  item: ScreenshotHistoryItem | null;
  selectMode?: boolean;
  isSelected?: boolean;
  openerRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onPreview: (item: ScreenshotHistoryItem) => void;
  onToggleSelect?: (item: ScreenshotHistoryItem) => void;
  onToggleFavorite: (item: ScreenshotHistoryItem) => void;
  onPinToScreen: (item: ScreenshotHistoryItem) => void;
  onEditImage?: (filePath: string) => void;
  onCopyImage: (item: ScreenshotHistoryItem) => void;
  onCopyBeautified?: (item: ScreenshotHistoryItem) => void;
  onCopyPath: (item: ScreenshotHistoryItem) => void;
  onReveal: (item: ScreenshotHistoryItem) => void;
  onRename: (item: ScreenshotHistoryItem) => void;
  onDelete: (item: ScreenshotHistoryItem, deleteFile: boolean) => void;
}

const SUPPORTS_POPOVER =
  typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");

export function ScreenshotCardContextMenu({
  request,
  item,
  selectMode = false,
  isSelected = false,
  openerRef,
  onClose,
  onPreview,
  onToggleSelect,
  onToggleFavorite,
  onPinToScreen,
  onEditImage,
  onCopyImage,
  onCopyBeautified,
  onCopyPath,
  onReveal,
  onRename,
  onDelete,
}: ScreenshotCardContextMenuProps) {
  const menuId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const isOpen = Boolean(request && item);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  // Show/hide native popover in the top layer so the menu never clips inside scroll containers.
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;

    if (isOpen && request) {
      if (SUPPORTS_POPOVER && typeof el.showPopover === "function") {
        try {
          if (!el.matches(":popover-open")) {
            el.showPopover();
          }
        } catch {
          // Ignore if already open or detached.
        }
      }
      if (request.viaKeyboard) {
        const first = el.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])');
        first?.focus();
      }
    } else if (SUPPORTS_POPOVER && typeof el.hidePopover === "function") {
      try {
        if (el.matches(":popover-open")) {
          el.hidePopover();
        }
      } catch {
        // Ignore if already closed.
      }
    }
  }, [isOpen, request]);

  // Sync native popover light-dismiss / Escape close back to React state.
  useEffect(() => {
    const el = panelRef.current;
    if (!el || !SUPPORTS_POPOVER) return;
    const onToggle = (e: Event) => {
      const toggleEvent = e as ToggleEvent;
      if (toggleEvent.newState === "closed" && isOpenRef.current) {
        onClose();
      }
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, [onClose]);

  // Fallback dismissal for outside clicks, Escape, scroll, resize, and window blur.
  useEffect(() => {
    if (!isOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 2) return; // Right-click is handled by contextmenu.
      if (panelRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        const opener = openerRef?.current;
        onClose();
        if (opener && opener.isConnected) {
          requestAnimationFrame(() => opener.focus());
        }
      }
    };
    const onDismiss = () => onClose();

    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("blur", onDismiss);
    window.addEventListener("scroll", onDismiss, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("blur", onDismiss);
      window.removeEventListener("scroll", onDismiss, true);
    };
  }, [isOpen, onClose, openerRef]);

  // Clamp floating panel within viewport bounds once measured.
  useLayoutEffect(() => {
    if (!isOpen || !request || !panelRef.current) {
      setCoords(null);
      return;
    }
    const rect = panelRef.current.getBoundingClientRect();
    const next = computeContextMenuPosition(
      request.x,
      request.y,
      rect.width || 220,
      rect.height || 290,
      window.innerWidth,
      window.innerHeight,
    );
    setCoords(next);
  }, [isOpen, request]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'),
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIdx = -1;
    if (e.key === "ArrowDown") nextIdx = idx < 0 ? 0 : (idx + 1) % items.length;
    else if (e.key === "ArrowUp") nextIdx = idx <= 0 ? items.length - 1 : idx - 1;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = items.length - 1;
    if (nextIdx === -1) return;
    e.preventDefault();
    items[nextIdx].focus();
  };

  const runAction = (fn: () => void) => {
    onClose();
    fn();
  };

  const hasFile = Boolean(item?.filePath && item.fileExists);

  return (
    <div
      id={menuId}
      ref={panelRef}
      {...({ popover: "auto" } as Record<string, string>)}
      className={`ss-ctx-menu ${isOpen ? "is-open" : ""}`}
      role="menu"
      aria-label={item ? `Actions for ${item.fileName}` : "Screenshot actions"}
      style={
        coords
          ? { left: coords.left, top: coords.top }
          : request && item
            ? { left: request.x, top: request.y, visibility: "hidden" }
            : undefined
      }
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {item && (
        <>
          <div className="ss-ctx-header" title={item.fileName}>
            {item.fileName}
          </div>

          <button
            type="button"
            role="menuitem"
            className="tree-menu-item ss-ctx-item"
            onClick={() => runAction(() => onPreview(item))}
          >
            <Eye size={13} aria-hidden="true" />
            <span>Preview</span>
          </button>

          {selectMode && onToggleSelect && (
            <button
              type="button"
              role="menuitem"
              className="tree-menu-item ss-ctx-item"
              onClick={() => runAction(() => onToggleSelect(item))}
            >
              <CheckSquare size={13} aria-hidden="true" />
              <span>{isSelected ? "Deselect" : "Select"}</span>
            </button>
          )}

          <div role="separator" className="ss-ctx-sep" />

          <button
            type="button"
            role="menuitem"
            className="tree-menu-item ss-ctx-item"
            onClick={() => runAction(() => onToggleFavorite(item))}
          >
            <Star
              size={13}
              aria-hidden="true"
              className={item.pinned ? "ss-ctx-star-active" : undefined}
              fill={item.pinned ? "currentColor" : "none"}
            />
            <span>{item.pinned ? "Remove favorite" : "Favorite"}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="tree-menu-item ss-ctx-item"
            onClick={() => runAction(() => onPinToScreen(item))}
          >
            <Pin size={13} aria-hidden="true" />
            <span>Pin to screen</span>
          </button>

          {hasFile && onEditImage && (
            <button
              type="button"
              role="menuitem"
              className="tree-menu-item ss-ctx-item"
              onClick={() => runAction(() => onEditImage(item.filePath!))}
            >
              <Crop size={13} aria-hidden="true" />
              <span>Edit image</span>
            </button>
          )}

          {hasFile && (
            <>
              <div role="separator" className="ss-ctx-sep" />

              <button
                type="button"
                role="menuitem"
                className="tree-menu-item ss-ctx-item"
                onClick={() => runAction(() => onCopyImage(item))}
              >
                <Copy size={13} aria-hidden="true" />
                <span>Copy image</span>
              </button>

              {onCopyBeautified && (
                <button
                  type="button"
                  role="menuitem"
                  className="tree-menu-item ss-ctx-item"
                  onClick={() => runAction(() => onCopyBeautified(item))}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>Copy beautified</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                className="tree-menu-item ss-ctx-item"
                onClick={() => runAction(() => onCopyPath(item))}
              >
                <Link size={13} aria-hidden="true" />
                <span>Copy file path</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="tree-menu-item ss-ctx-item"
                onClick={() => runAction(() => onReveal(item))}
              >
                <FolderOpen size={13} aria-hidden="true" />
                <span>Reveal in folder</span>
              </button>
            </>
          )}

          <div role="separator" className="ss-ctx-sep" />

          <button
            type="button"
            role="menuitem"
            className="tree-menu-item ss-ctx-item"
            onClick={() => runAction(() => onRename(item))}
          >
            <Pencil size={13} aria-hidden="true" />
            <span>Rename</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="tree-menu-item ss-ctx-item danger"
            onClick={() => runAction(() => onDelete(item, false))}
          >
            <Trash2 size={13} aria-hidden="true" />
            <span>Remove from history</span>
          </button>
        </>
      )}
    </div>
  );
}
