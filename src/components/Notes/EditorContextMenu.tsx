import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Bold,
  CheckSquare,
  ClipboardPaste,
  Code,
  Copy,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  List,
  Quote,
  RemoveFormatting,
  Scissors,
  Strikethrough,
  Underline,
  Waypoints,
  X,
} from "lucide-react";
import {
  computeContextMenuPosition,
  getActiveInlineFormats,
  type InlineFormatKind,
  type LineBlockKind,
  type TextCaseMode,
} from "../../lib/textFormat";

export interface EditorMenuRequest {
  x: number;
  y: number;
  viaKeyboard: boolean;
  seq: number;
}

interface EditorContextMenuProps {
  request: EditorMenuRequest | null;
  content: string;
  selectionStart: number;
  selectionEnd: number;
  onClose: () => void;
  onCloseWindow?: () => void;
  onToggleInline: (kind: InlineFormatKind) => void;
  onClearFormatting: () => void;
  onToggleLineBlock: (kind: LineBlockKind) => void;
  onInsertLink: () => void;
  onToggleCodeBlock: () => void;
  onTransformCase: (mode: TextCaseMode) => void;
  onCut: () => Promise<boolean>;
  onCopy: () => Promise<boolean>;
  onPaste: () => Promise<boolean>;
}

const SUPPORTS_POPOVER =
  typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");

const SUPPORTS_FOCUSGROUP =
  typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;

export function EditorContextMenu({
  request,
  content,
  selectionStart,
  selectionEnd,
  onClose,
  onCloseWindow,
  onToggleInline,
  onClearFormatting,
  onToggleLineBlock,
  onInsertLink,
  onToggleCodeBlock,
  onTransformCase,
  onCut,
  onCopy,
  onPaste,
}: EditorContextMenuProps) {
  const menuId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  const announce = (msg: string) => {
    if (statusRef.current) {
      statusRef.current.textContent = msg;
    }
  };

  const active = useMemo(
    () => (request ? getActiveInlineFormats(content, selectionStart, selectionEnd) : null),
    [content, request, selectionEnd, selectionStart],
  );

  // Show/hide native popover and sync dismissal back to React state.
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;

    if (request) {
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
        const first = el.querySelector<HTMLButtonElement>("button:not([disabled])");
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
  }, [request]);

  // Listen to native popover toggle event to detect Escape / light-dismiss.
  useEffect(() => {
    const el = panelRef.current;
    if (!el || !SUPPORTS_POPOVER) return;
    const onToggle = (e: Event) => {
      const toggleEvent = e as ToggleEvent;
      if (toggleEvent.newState === "closed") {
        onClose();
      }
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, [onClose]);

  // Fallback dismissal for environments without native Popover API or when textarea stays focused.
  useEffect(() => {
    if (!request) return;
    const onPointerDown = (e: MouseEvent) => {
      if (e.button === 2) return; // Handled by contextmenu event
      if (panelRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onScrollOrResize = (event: Event) => {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      onClose();
    };

    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [request, onClose]);

  // Clamp floating panel within viewport bounds once measured.
  useLayoutEffect(() => {
    if (!request || !panelRef.current) {
      setCoords(null);
      return;
    }
    const rect = panelRef.current.getBoundingClientRect();
    const next = computeContextMenuPosition(
      request.x,
      request.y,
      rect.width || 244,
      rect.height || 310,
      window.innerWidth,
      window.innerHeight,
    );
    setCoords(next);
  }, [request]);

  // Roving tabindex arrow-key fallback for toolbar rows when native focusgroup is unsupported.
  const handleToolbarFocusIn = (e: React.FocusEvent<HTMLDivElement>) => {
    if (SUPPORTS_FOCUSGROUP) return;
    const bar = e.currentTarget;
    const items = Array.from(bar.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
    const target = e.target;
    if (!(target instanceof HTMLButtonElement) || !items.includes(target)) return;
    items.forEach((b) => {
      b.tabIndex = b === target ? 0 : -1;
    });
  };

  const handleToolbarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (SUPPORTS_FOCUSGROUP) return;
    const bar = e.currentTarget;
    const items = Array.from(bar.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    const rtl = getComputedStyle(bar).direction === "rtl";
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + (rtl ? -1 : 1) + items.length) % items.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx + (rtl ? 1 : -1) + items.length) % items.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = items.length - 1;
    if (nextIdx === -1) return;
    e.preventDefault();
    items.forEach((b, i) => {
      b.tabIndex = i === nextIdx ? 0 : -1;
    });
    items[nextIdx].focus();
  };

  // Keep textarea focused and selection visually highlighted during mouse clicks.
  const keepSelection = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const isVisible = Boolean(request);
  const selectedLength = isVisible ? Math.max(0, selectionEnd - selectionStart) : 0;
  const wordCount = useMemo(() => {
    if (!isVisible || selectedLength === 0) return 0;
    const trimmed = content.slice(selectionStart, selectionEnd).trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [content, isVisible, selectedLength, selectionEnd, selectionStart]);

  const inlineButtons: {
    kind: InlineFormatKind;
    label: string;
    title: string;
    icon: React.ReactNode;
    accent?: "highlight";
  }[] = !isVisible
    ? []
    : [
    { kind: "bold", label: "Bold", title: "Bold (**text**)", icon: <Bold size={14} /> },
    {
      kind: "italic",
      label: "Italic",
      title: "Italic (*text*, Ctrl+I)",
      icon: <Italic size={14} />,
    },
    {
      kind: "underline",
      label: "Underline",
      title: "Underline (<u>text</u>)",
      icon: <Underline size={14} />,
    },
    {
      kind: "strike",
      label: "Strikethrough",
      title: "Strikethrough (~~text~~, Ctrl+Shift+X)",
      icon: <Strikethrough size={14} />,
    },
    {
      kind: "highlight",
      label: "Highlight",
      title: "Highlight (==text==, Ctrl+Shift+H)",
      icon: <Highlighter size={14} />,
      accent: "highlight",
    },
    { kind: "code", label: "Inline code", title: "Inline code (`text`)", icon: <Code size={14} /> },
  ];

  const blockButtons: {
    kind: LineBlockKind;
    label: string;
    title: string;
    icon: React.ReactNode;
  }[] = !isVisible
    ? []
    : [
    { kind: "h1", label: "Heading 1", title: "Heading 1 (#)", icon: <Heading1 size={14} /> },
    { kind: "h2", label: "Heading 2", title: "Heading 2 (##)", icon: <Heading2 size={14} /> },
    { kind: "h3", label: "Heading 3", title: "Heading 3 (###)", icon: <Heading3 size={14} /> },
    { kind: "quote", label: "Blockquote", title: "Blockquote (>)", icon: <Quote size={14} /> },
    { kind: "bullet", label: "Bullet list", title: "Bullet list (-)", icon: <List size={14} /> },
    {
      kind: "task",
      label: "Task item",
      title: "Task item (- [ ])",
      icon: <CheckSquare size={14} />,
    },
  ];

  return (
    <>
      <div
        id={menuId}
        ref={panelRef}
        {...({ popover: "auto" } as Record<string, string>)}
        className={`editor-ctx-panel ${isVisible ? "is-open" : ""}`}
        aria-label="Text formatting and actions"
        style={
          coords
            ? { left: coords.left, top: coords.top }
            : request
              ? { left: request.x, top: request.y, visibility: "hidden" }
              : undefined
        }
        onContextMenu={(e) => e.preventDefault()}
      >
        {isVisible && (
          <>
            {/* Primary Word-style inline text effects strip */}
            <div
              role="toolbar"
              {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
              aria-label="Text effects"
              className="editor-ctx-strip"
              onFocus={handleToolbarFocusIn}
              onKeyDown={handleToolbarKeyDown}
            >
              <div role="group" aria-label="Style effects" className="editor-ctx-group">
                {inlineButtons.map((btn, idx) => (
                  <button
                    key={btn.kind}
                    type="button"
                    tabIndex={!SUPPORTS_FOCUSGROUP && idx > 0 ? -1 : 0}
                    className={`editor-ctx-tool ${btn.accent === "highlight" ? "is-highlight" : ""}`}
                    aria-label={btn.label}
                    aria-pressed={Boolean(active?.[btn.kind])}
                    title={btn.title}
                    onMouseDown={keepSelection}
                    onClick={() => {
                      onToggleInline(btn.kind);
                      announce(`${btn.label} ${active?.[btn.kind] ? "off" : "on"}`);
                    }}
                  >
                    {btn.icon}
                  </button>
                ))}
              </div>
              <span role="separator" aria-orientation="vertical" className="editor-ctx-vsep" />
              <button
                type="button"
                tabIndex={!SUPPORTS_FOCUSGROUP ? -1 : 0}
                className="editor-ctx-tool"
                aria-label="Clear formatting"
                title="Clear inline formatting"
                onMouseDown={keepSelection}
                onClick={() => {
                  onClearFormatting();
                  announce("Formatting cleared");
                }}
              >
                <RemoveFormatting size={14} />
              </button>
            </div>

            {/* Block & Heading quick strip */}
            <div
              role="toolbar"
              {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
              aria-label="Headings and blocks"
              className="editor-ctx-strip is-secondary"
              onFocus={handleToolbarFocusIn}
              onKeyDown={handleToolbarKeyDown}
            >
              <div role="group" aria-label="Headings" className="editor-ctx-group">
                {blockButtons.slice(0, 3).map((btn, idx) => (
                  <button
                    key={btn.kind}
                    type="button"
                    tabIndex={!SUPPORTS_FOCUSGROUP && idx > 0 ? -1 : 0}
                    className="editor-ctx-tool"
                    aria-label={btn.label}
                    title={btn.title}
                    onMouseDown={keepSelection}
                    onClick={() => {
                      onToggleLineBlock(btn.kind);
                      announce(`Applied ${btn.label}`);
                    }}
                  >
                    {btn.icon}
                  </button>
                ))}
              </div>
              <span role="separator" aria-orientation="vertical" className="editor-ctx-vsep" />
              <div role="group" aria-label="Blocks and lists" className="editor-ctx-group">
                {blockButtons.slice(3).map((btn) => (
                  <button
                    key={btn.kind}
                    type="button"
                    tabIndex={!SUPPORTS_FOCUSGROUP ? -1 : 0}
                    className="editor-ctx-tool"
                    aria-label={btn.label}
                    title={btn.title}
                    onMouseDown={keepSelection}
                    onClick={() => {
                      onToggleLineBlock(btn.kind);
                      announce(`Applied ${btn.label}`);
                    }}
                  >
                    {btn.icon}
                  </button>
                ))}
              </div>
            </div>

            <div role="separator" className="editor-ctx-hsep" />

            {/* Change case quick row */}
            <div className="editor-ctx-case-row" role="group" aria-label="Change text case">
              <span className="editor-ctx-case-label">Case</span>
              <div className="editor-ctx-case-btns">
                {(
                  [
                    { mode: "upper", label: "UPPERCASE", glyph: "AA" },
                    { mode: "lower", label: "lowercase", glyph: "aa" },
                    { mode: "title", label: "Title Case", glyph: "Aa" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.mode}
                    type="button"
                    className="editor-ctx-case-btn"
                    aria-label={`Convert to ${item.label}`}
                    title={`Convert to ${item.label}`}
                    onMouseDown={keepSelection}
                    onClick={() => {
                      onTransformCase(item.mode);
                      announce(`Converted to ${item.label}`);
                    }}
                  >
                    {item.glyph}
                  </button>
                ))}
              </div>
            </div>

            <div role="separator" className="editor-ctx-hsep" />

            {/* Links & Code Block actions */}
            <div role="menu" aria-label="Insert and edit actions" className="editor-ctx-menu">
              <button
                type="button"
                role="menuitem"
                className="tree-menu-item editor-ctx-item"
                onMouseDown={keepSelection}
                onClick={() => {
                  onInsertLink();
                  onClose();
                }}
              >
                <Link2 size={13} />
                <span>Link</span>
                <span className="editor-ctx-hint">[text](url)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tree-menu-item editor-ctx-item"
                onMouseDown={keepSelection}
                onClick={() => {
                  onToggleInline("wikilink");
                  onClose();
                }}
              >
                <Waypoints size={13} />
                <span>{active?.wikilink ? "Remove WikiLink" : "WikiLink"}</span>
                <span className="editor-ctx-hint">[[note]]</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tree-menu-item editor-ctx-item"
                onMouseDown={keepSelection}
                onClick={() => {
                  onToggleCodeBlock();
                  onClose();
                }}
              >
                <FileCode2 size={13} />
                <span>Code Block</span>
                <span className="editor-ctx-hint">Ctrl+Shift+K</span>
              </button>

              <div role="separator" className="editor-ctx-hsep" />

              <button
                type="button"
                role="menuitem"
                className="tree-menu-item editor-ctx-item"
                onMouseDown={keepSelection}
                onClick={() => {
                  void onCut().then((ok) => announce(ok ? "Text cut" : "Cut failed"));
                  onClose();
                }}
              >
                <Scissors size={13} />
                <span>Cut</span>
                <span className="editor-ctx-hint">Ctrl+X</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tree-menu-item editor-ctx-item"
                onMouseDown={keepSelection}
                onClick={() => {
                  void onCopy().then((ok) => announce(ok ? "Text copied" : "Copy failed"));
                  onClose();
                }}
              >
                <Copy size={13} />
                <span>Copy</span>
                <span className="editor-ctx-hint">Ctrl+C</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tree-menu-item editor-ctx-item"
                onMouseDown={keepSelection}
                onClick={() => {
                  void onPaste().then((ok) => announce(ok ? "Text pasted" : "Paste failed"));
                  onClose();
                }}
              >
                <ClipboardPaste size={13} />
                <span>Paste</span>
                <span className="editor-ctx-hint">Ctrl+V</span>
              </button>
              {onCloseWindow && (
                <>
                  <div role="separator" className="editor-ctx-hsep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="tree-menu-item editor-ctx-item"
                    onMouseDown={keepSelection}
                    onClick={() => {
                      onClose();
                      onCloseWindow();
                    }}
                  >
                    <X size={13} />
                    <span>Close</span>
                  </button>
                </>
              )}
            </div>

            {wordCount > 0 && (
              <div className="editor-ctx-footer">
                {wordCount} {wordCount === 1 ? "word" : "words"} · {selectedLength} chars selected
              </div>
            )}
          </>
        )}
      </div>
      <p ref={statusRef} role="status" className="sr-only" />
    </>
  );
}
