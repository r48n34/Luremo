import { EditorContextMenu, type EditorMenuRequest } from "./EditorContextMenu";
import { FindBar } from "./FindBar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Bold,
  CheckSquare,
  ChevronDown,
  Code,
  ExternalLink,
  FilePlus,
  Heading2,
  Highlighter,
  Italic,
  Link2,
  List,
  MoveHorizontal,
  Plus,
  Quote,
  Save,
  Strikethrough,
} from "lucide-react";
import { listEdit } from "../../lib/listEditing";
import { MarkdownPreview } from "./MarkdownPreview";
import { tokenizeMarkdown } from "../../lib/mdHighlight";
import { isMdxPath } from "../../lib/noteFormat";
import { resolveJumpSelectionRange } from "../../lib/noteSearch";
import {
  applyCodeBlockFormat,
  applyInlineFormat,
  applyLineBlock,
  applyLinkFormat,
  clearInlineFormatting,
  transformTextCase,
  type InlineFormatKind,
  type LineBlockKind,
  type TextCaseMode,
  type TextEditResult,
} from "../../lib/textFormat";
import { useLocal } from "../../lib/workbench";
import type { EditorMode, NoteJumpRequest, OpenTab } from "../../types";

interface NoteEditorProps {
  tab: OpenTab | null;
  editorMode: EditorMode;
  fontSize: number;
  pendingJump?: NoteJumpRequest | null;
  onJumpHandled?: (id: number) => void;
  onChangeContent: (path: string, content: string) => void;
  onSaveNow: (path: string) => void;
  onCloseWindow?: () => void;
  onWikilinkClick: (target: string) => void;
  onExternalLinkClick: (url: string) => void;
  onRevealInOs: (path: string) => void;
  onCreateFirstNote: () => void;
  onOpenCommandPalette: () => void;
}

const SPLIT_MIN = 0.2;
const SPLIT_MAX = 0.8;
const SPLIT_DEFAULT = 0.5;

function clampSplitRatio(value: number): number {
  if (!Number.isFinite(value)) return SPLIT_DEFAULT;
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, value));
}

type ProseWidth = "narrow" | "standard" | "wide";

const PROSE_WIDTH_ORDER: ProseWidth[] = ["narrow", "standard", "wide"];
const PROSE_WIDTH_LABELS: Record<ProseWidth, string> = {
  narrow: "Narrow reading width (64ch)",
  standard: "Standard reading width (74ch)",
  wide: "Wide reading width (full)",
};

interface InsertVariant {
  id: string;
  label: string;
  group: "Markdown" | "Blocks" | "MDX";
  before: string;
  after?: string;
}

const INSERT_VARIANTS: readonly InsertVariant[] = [
  { id: "h1", label: "Heading 1 (#)", group: "Markdown", before: "# " },
  { id: "h2", label: "Heading 2 (##)", group: "Markdown", before: "## " },
  { id: "h3", label: "Heading 3 (###)", group: "Markdown", before: "### " },
  { id: "mark", label: "Highlight (==)", group: "Markdown", before: "==", after: "==" },
  { id: "ol", label: "Numbered list", group: "Markdown", before: "1. " },
  { id: "codeblock", label: "Code block", group: "Blocks", before: "```ts\n", after: "\n```" },
  {
    id: "table",
    label: "Table (3×2)",
    group: "Blocks",
    before:
      "| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |\n| Cell | Cell | Cell |\n",
  },
  { id: "hr", label: "Divider (---)", group: "Blocks", before: "\n---\n\n" },
  { id: "link", label: "External link", group: "Blocks", before: "[", after: "](https://)" },
  { id: "image", label: "Image", group: "Blocks", before: "![", after: "](url)" },
  {
    id: "callout-info",
    label: "Callout · Info",
    group: "MDX",
    before: '<Callout type="info" title="Info">\n',
    after: "\n</Callout>\n",
  },
  {
    id: "callout-tip",
    label: "Callout · Tip",
    group: "MDX",
    before: '<Callout type="tip" title="Tip">\n',
    after: "\n</Callout>\n",
  },
  {
    id: "callout-warn",
    label: "Callout · Warning",
    group: "MDX",
    before: '<Callout type="warning" title="Warning">\n',
    after: "\n</Callout>\n",
  },
  {
    id: "details",
    label: "Collapsible <Details>",
    group: "MDX",
    before: '<Details title="Details">\n',
    after: "\n</Details>\n",
  },
  { id: "badge", label: "Status <Badge />", group: "MDX", before: '<Badge label="New" />' },
  {
    id: "frontmatter",
    label: "YAML Frontmatter",
    group: "MDX",
    before: "---\ntitle: Note\ntags: notes\n---\n\n",
  },
];

export function NoteEditor({
  tab,
  editorMode,
  fontSize,
  pendingJump,
  onJumpHandled,
  onChangeContent,
  onSaveNow,
  onCloseWindow,
  onWikilinkClick,
  onExternalLinkClick,
  onRevealInOs,
  onCreateFirstNote,
  onOpenCommandPalette,
}: NoteEditorProps) {
  const [finding, find] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<EditorMenuRequest | null>(null);
  const [ctxSelection, setCtxSelection] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });
  const ctxSeqRef = useRef(0);
  const [highlightEnabled, setHighlightEnabled] = useLocal("editorHighlight", true);
  const [proseWidth, setProseWidth] = useLocal<ProseWidth>("editorProseWidth", "standard");
  const safeProseWidth: ProseWidth = PROSE_WIDTH_ORDER.includes(proseWidth)
    ? proseWidth
    : "standard";
  const [storedSplitRatio, setSplitRatio] = useLocal("editorSplitRatio", SPLIT_DEFAULT);
  const splitRatio = clampSplitRatio(storedSplitRatio);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const panesRef = useRef<HTMLDivElement | null>(null);
  const insertMenuRef = useRef<HTMLDivElement | null>(null);
  const dragRatioRef = useRef(splitRatio);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);

  const closeCtxMenu = useCallback(() => {
    setCtxMenu(null);
  }, []);

  useEffect(() => {
    setCtxMenu(null);
  }, [tab?.path, editorMode]);

  useEffect(() => {
    if (!pendingJump || !tab || tab.path !== pendingJump.path) return;
    if (editorMode === "preview") {
      onJumpHandled?.(pendingJump.id);
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    const range = resolveJumpSelectionRange(
      tab.content,
      pendingJump.line,
      pendingJump.query,
      pendingJump.matchCase,
    );
    const raf = requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(range.start, range.end);
      // Force browser scroll-to-caret cleanly even for far-away lines
      el.blur();
      el.focus();
      onJumpHandled?.(pendingJump.id);
    });
    return () => cancelAnimationFrame(raf);
  }, [editorMode, onJumpHandled, pendingJump, tab]);

  useEffect(() => {
    if (!insertOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (insertMenuRef.current?.contains(target) || target?.closest(".editor-insert-btn")) return;
      setInsertOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setInsertOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [insertOpen]);

  useEffect(() => {
    dragRatioRef.current = splitRatio;
  }, [splitRatio]);

  const applySplitRatio = (ratio: number) => {
    const clamped = clampSplitRatio(ratio);
    dragRatioRef.current = clamped;
    panesRef.current?.style.setProperty("--editor-split-ratio", String(clamped));
    return clamped;
  };

  const handleSplitterPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !panesRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRatioRef.current = splitRatio;
    setIsDraggingSplit(true);
  };

  const handleSplitterPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit || !panesRef.current) return;
    const rect = panesRef.current.getBoundingClientRect();
    if (rect.width > 0) {
      applySplitRatio((e.clientX - rect.left) / rect.width);
    }
  };

  const finishSplitterDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDraggingSplit(false);
    setSplitRatio(clampSplitRatio(dragRatioRef.current));
  };

  const handleSplitterKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.05 : 0.02;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = splitRatio - step;
    else if (e.key === "ArrowRight") next = splitRatio + step;
    else if (e.key === "Home") next = SPLIT_MIN;
    else if (e.key === "End") next = SPLIT_MAX;
    else if (e.key === "Enter" || e.key === "0") next = SPLIT_DEFAULT;
    if (next === null) return;
    e.preventDefault();
    const clamped = applySplitRatio(next);
    setSplitRatio(clamped);
  };

  const highlightTokens = useMemo(
    () =>
      highlightEnabled && editorMode !== "preview" && tab ? tokenizeMarkdown(tab.content) : [],
    [highlightEnabled, editorMode, tab?.content],
  );

  useEffect(() => {
    const el = textareaRef.current;
    const pre = highlightRef.current;
    if (el && pre) {
      pre.scrollTop = el.scrollTop;
      pre.scrollLeft = el.scrollLeft;
    }
  }, [tab?.path, editorMode, highlightEnabled]);

  if (!tab) {
    return (
      <div className="empty-state">
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: "var(--aui-inset)",
            border: "1px solid var(--aui-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--aui-accent)",
          }}
        >
          <FilePlus size={20} />
        </div>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "var(--aui-ink)" }}>
          No note open
        </h2>
        <p style={{ margin: 0, maxWidth: 340, fontSize: 13 }}>
          Select a note from the sidebar, create a new Markdown note, or press{" "}
          <span className="aui-kbd">Ctrl+K</span> to jump anywhere.
        </p>
        <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
          <button type="button" className="aui-btn aui-btn-primary" onClick={onCreateFirstNote}>
            <FilePlus size={14} />
            New Note
          </button>
          <button type="button" className="aui-btn" onClick={onOpenCommandPalette}>
            Quick Command
          </button>
        </div>
      </div>
    );
  }

  const isDirty = tab.content !== tab.savedContent;

  const insertWrap = (before: string, after = "") => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = el.value.slice(start, end);
    el.focus();
    insertText(el, before + selected + after);
    const cursor = start + before.length + selected.length;
    el.setSelectionRange(cursor, cursor);
  };

  function insertText(el: HTMLTextAreaElement, text: string) {
    // WebView's native edit command preserves the textarea undo history.
    if (!document.execCommand(text ? "insertText" : "delete", false, text)) {
      el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
      onChangeContent(tab!.path, el.value);
    }
  }

  const applyEdit = (edit: TextEditResult) => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(edit.replaceStart, edit.replaceEnd);
    insertText(el, edit.insert);
    el.setSelectionRange(edit.selectStart, edit.selectEnd);
    setCtxSelection({ start: edit.selectStart, end: edit.selectEnd });
  };

  const handleTextareaContextMenu = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) {
      // Let the window menu handle a caret without a selection.
      setCtxMenu(null);
      return;
    }
    e.preventDefault();
    const viaKeyboard = e.button === 0 && e.clientX === 0 && e.clientY === 0;
    const rect = el.getBoundingClientRect();
    const x = viaKeyboard ? rect.left + Math.min(120, rect.width / 3) : e.clientX;
    const y = viaKeyboard ? rect.top + Math.min(120, rect.height / 3) : e.clientY;
    ctxSeqRef.current += 1;
    setCtxSelection({ start, end });
    setCtxMenu({ x, y, viaKeyboard, seq: ctxSeqRef.current });
  };

  const handleToggleInline = (kind: InlineFormatKind) => {
    const el = textareaRef.current;
    if (!el) return;
    applyEdit(applyInlineFormat(el.value, el.selectionStart, el.selectionEnd, kind));
  };

  const handleClearFormatting = () => {
    const el = textareaRef.current;
    if (!el) return;
    applyEdit(clearInlineFormatting(el.value, el.selectionStart, el.selectionEnd));
  };

  const handleToggleLineBlock = (kind: LineBlockKind) => {
    const el = textareaRef.current;
    if (!el) return;
    applyEdit(applyLineBlock(el.value, el.selectionStart, el.selectionEnd, kind));
  };

  const handleInsertLink = () => {
    const el = textareaRef.current;
    if (!el) return;
    applyEdit(applyLinkFormat(el.value, el.selectionStart, el.selectionEnd));
  };

  const handleToggleCodeBlock = () => {
    const el = textareaRef.current;
    if (!el) return;
    applyEdit(applyCodeBlockFormat(el.value, el.selectionStart, el.selectionEnd));
  };

  const handleTransformCase = (mode: TextCaseMode) => {
    const el = textareaRef.current;
    if (!el) return;
    applyEdit(transformTextCase(el.value, el.selectionStart, el.selectionEnd, mode));
  };

  const handleCopySelection = async (): Promise<boolean> => {
    const el = textareaRef.current;
    if (!el) return false;
    const selected = el.value.slice(el.selectionStart, el.selectionEnd);
    if (!selected) return false;
    try {
      await navigator.clipboard.writeText(selected);
      el.focus();
      return true;
    } catch {
      el.focus();
      return document.execCommand("copy");
    }
  };

  const handleCutSelection = async (): Promise<boolean> => {
    const el = textareaRef.current;
    if (!el) return false;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = el.value.slice(start, end);
    if (!selected) return false;
    let copied = false;
    try {
      await navigator.clipboard.writeText(selected);
      copied = true;
    } catch {
      if (!el.isConnected || textareaRef.current !== el) return false;
      el.focus();
      copied = document.execCommand("copy");
    }
    if (!copied || !el.isConnected || textareaRef.current !== el) return false;
    el.focus();
    el.setSelectionRange(start, end);
    insertText(el, "");
    return true;
  };

  const handlePasteClipboard = async (): Promise<boolean> => {
    const el = textareaRef.current;
    if (!el) return false;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    try {
      const clip = await navigator.clipboard.readText();
      if (!el.isConnected || textareaRef.current !== el) return false;
      el.focus();
      el.setSelectionRange(start, end);
      insertText(el, clip);
      return true;
    } catch {
      if (!el.isConnected || textareaRef.current !== el) return false;
      el.focus();
      return document.execCommand("paste");
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.altKey) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && event.shiftKey) {
      if (key === "x") {
        event.preventDefault();
        insertWrap("~~", "~~");
        return;
      }
      if (key === "h") {
        event.preventDefault();
        insertWrap("==", "==");
        return;
      }
      if (key === "k") {
        event.preventDefault();
        insertWrap("```\n", "\n```");
        return;
      }
      return;
    }
    if (mod && key === "i") {
      event.preventDefault();
      insertWrap("*", "*");
      return;
    }
    const el = event.currentTarget;
    if (key !== "enter" || el.selectionStart !== el.selectionEnd) return;
    const cursor = el.selectionStart;
    const edit = listEdit(el.value, cursor, mod);
    if (!edit) return;
    event.preventDefault();
    el.setSelectionRange(edit.start, edit.end);
    insertText(el, edit.insert);
    if (mod) el.setSelectionRange(cursor, cursor);
  };

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const anchor = target.closest("a");
    if (!anchor) return;
    const wiki = anchor.getAttribute("data-wikilink");
    if (wiki) {
      e.preventDefault();
      onWikilinkClick(wiki);
      return;
    }
    const href = anchor.getAttribute("href");
    if (href) {
      e.preventDefault();
      if (/^https?:\/\//i.test(href)) {
        onExternalLinkClick(href);
      }
    }
  };

  return (
    <div
      className="editor-shell"
      onKeyDown={(e) => {
        if (editorMode !== "preview" && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          find(true);
          requestAnimationFrame(() => {
            textareaRef.current
              ?.closest(".editor-shell")
              ?.querySelector<HTMLInputElement>(".find-bar input")
              ?.focus();
          });
        } else if (e.key === "Escape" && finding && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          find(false);
          textareaRef.current?.focus();
        }
      }}
    >
      <div className="editor-toolbar">
        <div className="editor-breadcrumb" title={tab.path}>
          <span>{tab.path}</span>
          {isMdxPath(tab.path) && <span className="tree-ext-tag">MDX</span>}
        </div>

        <div className="editor-format-bar">
          {editorMode !== "preview" && (
            <>
              <button
                className="aui-icon-btn"
                title="Find and replace (Ctrl+F)"
                onClick={() => find(!finding)}
              >
                <Search size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Heading 2"
                onClick={() => insertWrap("## ")}
              >
                <Heading2 size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Bold"
                onClick={() => insertWrap("**", "**")}
              >
                <Bold size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Italic (Ctrl+I)"
                onClick={() => insertWrap("*", "*")}
              >
                <Italic size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Strikethrough (Ctrl+Shift+X)"
                onClick={() => insertWrap("~~", "~~")}
              >
                <Strikethrough size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Inline Code"
                onClick={() => insertWrap("`", "`")}
              >
                <Code size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Blockquote"
                onClick={() => insertWrap("> ")}
              >
                <Quote size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Bullet list"
                onClick={() => insertWrap("- ")}
              >
                <List size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Task item (Ctrl+Enter to toggle)"
                onClick={() => insertWrap("- [ ] ")}
              >
                <CheckSquare size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="WikiLink"
                onClick={() => insertWrap("[[", "]]")}
              >
                <Link2 size={14} />
              </button>
              <div className="editor-insert-wrap">
                <button
                  type="button"
                  className={`aui-btn aui-btn-sm editor-insert-btn ${insertOpen ? "is-active-tool" : ""}`}
                  title="Insert Markdown or MDX block"
                  aria-haspopup="menu"
                  aria-expanded={insertOpen}
                  onClick={() => setInsertOpen((o) => !o)}
                >
                  <Plus size={12} />
                  <span>Insert</span>
                  <ChevronDown size={11} />
                </button>
                {insertOpen && (
                  <div ref={insertMenuRef} className="editor-insert-menu" role="menu">
                    {(["Markdown", "Blocks", "MDX"] as const).map((group) => (
                      <div key={group} className="editor-insert-group">
                        <div className="editor-insert-heading">{group}</div>
                        {INSERT_VARIANTS.filter((v) => v.group === group).map((variant) => (
                          <button
                            key={variant.id}
                            type="button"
                            role="menuitem"
                            className="tree-menu-item"
                            onClick={() => {
                              setInsertOpen(false);
                              insertWrap(variant.before, variant.after ?? "");
                            }}
                          >
                            <span>{variant.label}</span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                className={`aui-icon-btn ${highlightEnabled ? "is-active-tool" : ""}`}
                aria-pressed={highlightEnabled}
                title={
                  highlightEnabled ? "Disable syntax highlighting" : "Enable syntax highlighting"
                }
                onClick={() => setHighlightEnabled((v) => !v)}
              >
                <Highlighter size={14} />
              </button>
            </>
          )}
          {editorMode !== "edit" && (
            <button
              type="button"
              className="aui-icon-btn"
              title={PROSE_WIDTH_LABELS[safeProseWidth]}
              aria-label={PROSE_WIDTH_LABELS[safeProseWidth]}
              onClick={() =>
                setProseWidth(
                  PROSE_WIDTH_ORDER[
                    (PROSE_WIDTH_ORDER.indexOf(safeProseWidth) + 1) % PROSE_WIDTH_ORDER.length
                  ],
                )
              }
            >
              <MoveHorizontal size={14} />
            </button>
          )}
          <button
            type="button"
            className="aui-icon-btn"
            title="Reveal file in Explorer / Finder"
            onClick={() => onRevealInOs(tab.path)}
          >
            <ExternalLink size={14} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="Save now (Ctrl+S)"
            onClick={() => onSaveNow(tab.path)}
            style={isDirty ? { color: "var(--aui-accent)" } : undefined}
          >
            <Save size={14} />
          </button>
        </div>
      </div>

      {finding && editorMode !== "preview" && (
        <FindBar
          key={tab.path}
          editor={textareaRef}
          content={tab.content}
          close={() => {
            find(false);
            textareaRef.current?.focus();
          }}
          insert={insertText}
        />
      )}
      <div
        ref={panesRef}
        className={`editor-panes ${editorMode === "split" ? "is-split" : ""} ${isDraggingSplit ? "is-resizing" : ""}`}
        style={{ "--editor-split-ratio": splitRatio } as React.CSSProperties}
      >
        {editorMode !== "preview" && (
          <div className="editor-write-pane">
            {highlightEnabled && (
              <pre
                ref={highlightRef}
                className="editor-highlight"
                style={{ fontSize }}
                aria-hidden="true"
              >
                {highlightTokens.map((tok, i) =>
                  tok.kind === "plain" ? (
                    tok.text
                  ) : (
                    <span key={i} className={`md-tok-${tok.kind}`}>
                      {tok.text}
                    </span>
                  ),
                )}
                {"\n"}
              </pre>
            )}
            <textarea
              key={tab.path}
              aria-label="Markdown editor"
              onKeyDown={handleKeyDown}
              onContextMenu={handleTextareaContextMenu}
              onScroll={(e) => {
                const pre = highlightRef.current;
                if (pre) {
                  pre.scrollTop = e.currentTarget.scrollTop;
                  pre.scrollLeft = e.currentTarget.scrollLeft;
                }
              }}
              ref={textareaRef}
              className={`editor-textarea ${highlightEnabled ? "has-highlight" : ""}`}
              style={{ fontSize }}
              spellCheck={false}
              value={tab.content}
              onChange={(e) => onChangeContent(tab.path, e.target.value)}
              placeholder="Write in Markdown or MDX (<Callout>, <Details>, [[Note Name]])..."
            />
          </div>
        )}

        {editorMode === "split" && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize editor and preview panes"
            aria-valuemin={Math.round(SPLIT_MIN * 100)}
            aria-valuemax={Math.round(SPLIT_MAX * 100)}
            aria-valuenow={Math.round(splitRatio * 100)}
            title="Drag to resize panes (double-click to reset)"
            className={`editor-splitter ${isDraggingSplit ? "is-dragging" : ""}`}
            onPointerDown={handleSplitterPointerDown}
            onPointerMove={handleSplitterPointerMove}
            onPointerUp={finishSplitterDrag}
            onPointerCancel={finishSplitterDrag}
            onDoubleClick={() => {
              const reset = applySplitRatio(SPLIT_DEFAULT);
              setSplitRatio(reset);
            }}
            onKeyDown={handleSplitterKeyDown}
          />
        )}

        {editorMode !== "edit" && (
          <div className="editor-preview-pane" onClick={handlePreviewClick}>
            <MarkdownPreview
              key={tab.path + (tab.content.length >= 16_384 ? ":long" : ":short")}
              content={tab.content}
              width={safeProseWidth}
              fontSize={fontSize}
              editing={editorMode === "split"}
            />
          </div>
        )}
      </div>

      {editorMode !== "preview" && (
        <EditorContextMenu
          request={ctxMenu}
          content={tab.content}
          selectionStart={ctxSelection.start}
          selectionEnd={ctxSelection.end}
          onClose={closeCtxMenu}
          onCloseWindow={onCloseWindow}
          onToggleInline={handleToggleInline}
          onClearFormatting={handleClearFormatting}
          onToggleLineBlock={handleToggleLineBlock}
          onInsertLink={handleInsertLink}
          onToggleCodeBlock={handleToggleCodeBlock}
          onTransformCase={handleTransformCase}
          onCut={handleCutSelection}
          onCopy={handleCopySelection}
          onPaste={handlePasteClipboard}
        />
      )}
    </div>
  );
}
