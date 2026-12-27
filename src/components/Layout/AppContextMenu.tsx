import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { textMenuActions, type MenuAction } from "../../lib/contextMenu";
import { computeContextMenuPosition } from "../../lib/textFormat";
import { formatZoomPercent, MAX_ZOOM, MIN_ZOOM, type ZoomAction } from "../../lib/zoom";

interface Props {
  actions: MenuAction[];
  zoom?: number;
  onZoom?: (action: ZoomAction) => void;
}

interface Request {
  x: number;
  y: number;
  keyboard: boolean;
  opener: Element | null;
  editing: MenuAction[];
  modal: boolean;
}

export function AppContextMenu({ actions, zoom, onZoom }: Props) {
  const [request, setRequest] = useState<Request | null>(null);
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    // Bubble after React's note, file, terminal and screenshot handlers.
    const open = (event: MouseEvent) => {
      const target = event.target;
      if (event.defaultPrevented || !(target instanceof Element)) return;
      event.preventDefault();
      if (target.closest('[role="menu"]')) return;
      // WebView2 reports -1 for the menu key and Shift+F10.
      const keyboard = event.button <= 0;
      const anchor =
        keyboard && !event.clientX && !event.clientY ? target.getBoundingClientRect() : null;
      setError("");
      setRequest({
        x: anchor ? anchor.left + 12 : event.clientX,
        y: anchor ? anchor.top + 20 : event.clientY,
        keyboard,
        opener: document.activeElement,
        editing: textMenuActions(target),
        modal: Boolean(document.querySelector('[aria-modal="true"], dialog[open]')),
      });
    };
    document.addEventListener("contextmenu", open);
    return () => document.removeEventListener("contextmenu", open);
  }, []);

  const restoreFocus = () => {
    const opener = request?.opener;
    if (opener instanceof HTMLElement && panel.current?.contains(document.activeElement)) {
      opener.focus({ preventScroll: true });
    }
  };

  useLayoutEffect(() => {
    const menu = panel.current;
    if (!request || !menu) return;
    if (menu.showPopover && !menu.matches(":popover-open")) menu.showPopover();
    const { left, top } = computeContextMenuPosition(
      request.x,
      request.y,
      menu.offsetWidth,
      menu.offsetHeight,
      innerWidth,
      innerHeight,
    );
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    const items = Array.from(menu.querySelectorAll("button"));
    if (request.keyboard) items[0]?.focus();

    const close = () => setRequest(null);
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node)) close();
    };
    const keydown = (event: KeyboardEvent) => {
      const index = items.findIndex((item) => item === document.activeElement);
      let next: number | undefined;
      switch (event.key) {
        case "ArrowDown":
          next = (index + 1) % items.length;
          break;
        case "ArrowUp":
          next = index <= 0 ? items.length - 1 : index - 1;
          break;
        case "Home":
          next = 0;
          break;
        case "End":
          next = items.length - 1;
          break;
        case "Escape":
          restoreFocus();
          close();
          break;
        case "Enter":
        case " ":
          items[index]?.click();
          break;
        default:
          restoreFocus();
          close();
          return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (next !== undefined) items[next].focus();
    };
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [request, error]);

  if (!request) return null;
  const view: MenuAction[] = [];
  if (zoom !== undefined && onZoom) {
    if (zoom < MAX_ZOOM)
      view.push({ label: "Zoom in", icon: ZoomIn, shortcut: "Ctrl++", run: () => onZoom("in") });
    if (zoom > MIN_ZOOM)
      view.push({ label: "Zoom out", icon: ZoomOut, shortcut: "Ctrl+-", run: () => onZoom("out") });
    view.push({
      label: `Reset zoom (${formatZoomPercent(zoom)})`,
      icon: RotateCcw,
      shortcut: "Ctrl+0",
      run: () => onZoom("reset"),
    });
  }
  const groups = [request.editing, request.modal ? [] : actions, view].filter(
    (group) => group.length,
  );
  if (!groups.length) return null;

  const run = async (action: MenuAction) => {
    restoreFocus();
    try {
      await action.run();
      setRequest((current) => (current === request ? null : current));
    } catch {
      setError(`${action.label} failed. Try ${action.shortcut ?? "again"}.`);
    }
  };

  return (
    <div
      ref={panel}
      popover="manual"
      className="tree-menu app-context-menu"
      role="menu"
      aria-label="Luremo actions"
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {groups.map((group) => (
        <div role="group" key={group[0].label}>
          {group.map((action) => (
            <button
              key={action.label}
              className="tree-menu-item"
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => void run(action)}
            >
              <action.icon size={14} aria-hidden />
              {action.label}
              {action.shortcut && <kbd>{action.shortcut}</kbd>}
            </button>
          ))}
        </div>
      ))}
      {error && <div role="alert">{error}</div>}
    </div>
  );
}
