import { useMemo, useRef } from "react";
import {
  Bold,
  CheckSquare,
  Code,
  ExternalLink,
  FilePlus,
  Heading2,
  Italic,
  Link2,
  Save,
} from "lucide-react";
import { renderMarkdown } from "../../lib/markdown";
import type { EditorMode, OpenTab } from "../../types";

interface NoteEditorProps {
  tab: OpenTab | null;
  editorMode: EditorMode;
  fontSize: number;
  onChangeContent: (path: string, content: string) => void;
  onSaveNow: (path: string) => void;
  onWikilinkClick: (target: string) => void;
  onExternalLinkClick: (url: string) => void;
  onRevealInOs: (path: string) => void;
  onCreateFirstNote: () => void;
  onOpenCommandPalette: () => void;
}

export function NoteEditor({
  tab,
  editorMode,
  fontSize,
  onChangeContent,
  onSaveNow,
  onWikilinkClick,
  onExternalLinkClick,
  onRevealInOs,
  onCreateFirstNote,
  onOpenCommandPalette,
}: NoteEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const previewHtml = useMemo(() => {
    if (!tab || editorMode === "edit") return "";
    return renderMarkdown(tab.content);
  }, [tab, editorMode]);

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
          <button
            type="button"
            className="aui-btn aui-btn-primary"
            onClick={onCreateFirstNote}
          >
            <FilePlus size={14} />
            New Note
          </button>
          <button
            type="button"
            className="aui-btn"
            onClick={onOpenCommandPalette}
          >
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
    const selected = tab.content.slice(start, end);
    const updated =
      tab.content.slice(0, start) +
      before +
      selected +
      after +
      tab.content.slice(end);
    onChangeContent(tab.path, updated);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + before.length + selected.length;
      el.setSelectionRange(cursor, cursor);
    });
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
    if (href && /^https?:\/\//i.test(href)) {
      e.preventDefault();
      onExternalLinkClick(href);
    }
  };

  return (
    <div className="editor-shell">
      <div className="editor-toolbar">
        <div className="editor-breadcrumb" title={tab.path}>
          <span>{tab.path}</span>
        </div>

        <div className="editor-format-bar">
          {editorMode !== "preview" && (
            <>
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
                title="Italic"
                onClick={() => insertWrap("*", "*")}
              >
                <Italic size={14} />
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
                title="Task Item"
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
            </>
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

      <div className={`editor-panes ${editorMode === "split" ? "is-split" : ""}`}>
        {editorMode !== "preview" && (
          <div className="editor-write-pane">
            <textarea
              ref={textareaRef}
              className="editor-textarea"
              style={{ fontSize }}
              spellCheck={false}
              value={tab.content}
              onChange={(e) => onChangeContent(tab.path, e.target.value)}
              placeholder="Write in Markdown... Use [[Note Name]] to link notes."
            />
          </div>
        )}

        {editorMode !== "edit" && (
          <div className="editor-preview-pane" onClick={handlePreviewClick}>
            <article
              className="md-prose"
              style={{ fontSize }}
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
