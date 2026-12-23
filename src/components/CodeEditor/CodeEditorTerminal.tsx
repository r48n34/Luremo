import { memo, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { connectTerminal } from "../../lib/terminalSession";
import "@xterm/xterm/css/xterm.css";
import { ChevronDown, Maximize2, Minimize2, Plus, Square, SquareTerminal, X } from "lucide-react";
import { openTerminalUrl, registerTerminalLinks } from "../../lib/terminalLinkProvider";
import { getXtermTheme, resolveTerminalFontFamily } from "../../lib/terminalTheme";
import { blankPane, isTerminalCopyShortcut } from "../../lib/workbench";
import type { ThemeMode } from "../../types";

interface EditorTermTab {
  id: string;
  label: string;
}

interface TermPaneProps {
  root: string;
  theme: ThemeMode;
  active: boolean;
  onTarget: (term: Terminal | null) => void;
  onOpenFileLink: (relPath: string, line: number, col?: number) => void;
}

const EditorTermPane = memo(function EditorTermPane({
  root,
  theme,
  active,
  onTarget,
  onOpenFileLink,
}: TermPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const [ended, setEnded] = useState(false);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const linkCbRef = useRef(onOpenFileLink);
  linkCbRef.current = onOpenFileLink;

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = getXtermTheme(theme);
    }
  }, [theme]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    setEnded(false);
    const term = new Terminal({
      cursorBlink: true,
      scrollback: 5000,
      fontSize: 13,
      fontFamily: resolveTerminalFontFamily(),
      theme: getXtermTheme(themeRef.current),
      linkHandler: { activate: openTerminalUrl },
    });
    termRef.current = term;

    const linkProvider = registerTerminalLinks(term, root, root, (path, line, col) =>
      linkCbRef.current(path, line, col),
    );

    term.attachCustomKeyEventHandler((e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "`") return false;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") return false;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") return false;
      if (isTerminalCopyShortcut(e)) {
        if (e.type === "keydown" && !e.repeat && term.hasSelection()) {
          e.preventDefault();
          const sel = term.getSelection();
          if (sel) void navigator.clipboard?.writeText(sel).catch(() => undefined);
        }
        return false;
      }
      return true;
    });

    const session = connectTerminal(term, el, { ...blankPane(root), root }, false, (code) => {
      setEnded(true);
      term.writeln(`\r\n[process exited with code ${code}]`);
    });
    return () => {
      linkProvider.dispose();
      termRef.current = null;
      session.dispose();
    };
  }, [root]);

  useEffect(() => {
    if (!active) return;
    onTarget(ended ? null : termRef.current);
    return () => onTarget(null);
  }, [active, ended, onTarget, root]);

  useEffect(() => {
    if (active) termRef.current?.focus();
  }, [active, root]);

  return (
    <div
      ref={hostRef}
      className="ce-term-host"
      hidden={!active}
      onKeyDown={(e) => {
        if (!(
          (e.ctrlKey || e.metaKey) &&
          (e.key === "`" || e.key.toLowerCase() === "p" || e.key.toLowerCase() === "b")
        )) {
          e.stopPropagation();
        }
      }}
    />
  );
});

interface CodeEditorTerminalProps {
  root: string;
  theme: ThemeMode;
  visible: boolean;
  maximized: boolean;
  onToggleMaximize: () => void;
  onClosePanel: () => void;
  onCloseLastTab: () => void;
  onOpenFileLink: (relPath: string, line: number, col?: number) => void;
}

export function CodeEditorTerminal({
  root,
  theme,
  visible,
  maximized,
  onToggleMaximize,
  onClosePanel,
  onCloseLastTab,
  onOpenFileLink,
}: CodeEditorTerminalProps) {
  const counterRef = useRef(1);
  const [tabs, setTabs] = useState<EditorTermTab[]>(() => [
    { id: crypto.randomUUID(), label: "Terminal" },
  ]);
  const [activeId, setActiveId] = useState<string>(() => tabs[0].id);
  const [target, setTarget] = useState<Terminal | null>(null);

  const addTab = () => {
    counterRef.current += 1;
    const next: EditorTermTab = {
      id: crypto.randomUUID(),
      label: `Terminal ${counterRef.current}`,
    };
    setTabs((prev) => [...prev, next]);
    setActiveId(next.id);
  };

  const closeTab = (id: string) => {
    const next = tabs.filter((t) => t.id !== id);
    if (next.length === 0) {
      onCloseLastTab();
      return;
    }
    setTabs(next);
    if (activeId === id) {
      setActiveId(next[next.length - 1].id);
    }
  };

  return (
    <section className="ce-term-panel" aria-label="Integrated terminal">
      <header className="ce-term-header">
        <div className="ce-term-tabs" role="tablist" aria-label="Terminal tabs">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={`ce-term-tab ${tab.id === activeId ? "is-active" : ""}`}
              role="tab"
              aria-selected={tab.id === activeId}
              onClick={() => {
                if (tab.id === activeId) target?.focus();
                else setActiveId(tab.id);
              }}
            >
              <SquareTerminal size={12} />
              <span>{tab.label}</span>
              <button
                type="button"
                className="ce-term-tab-close"
                aria-label={`Close ${tab.label}`}
                title="Close terminal"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
              >
                <X size={11} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="aui-icon-btn ce-term-add-btn"
            title="New terminal"
            aria-label="New terminal"
            onClick={addTab}
          >
            <Plus size={13} />
          </button>
        </div>
        <div className="ce-term-actions">
          <button
            type="button"
            className="aui-icon-btn"
            title="Interrupt active terminal (Ctrl+C)"
            aria-label="Interrupt active terminal"
            disabled={!target}
            onClick={() => {
              target?.input("\x03");
              target?.focus();
            }}
          >
            <Square size={11} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title={maximized ? "Restore panel size" : "Maximize terminal panel"}
            aria-label={maximized ? "Restore terminal panel" : "Maximize terminal panel"}
            onClick={() => {
              onToggleMaximize();
              target?.focus();
            }}
          >
            {maximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="Hide terminal (Ctrl+`)"
            aria-label="Hide terminal"
            onClick={onClosePanel}
          >
            <ChevronDown size={13} />
          </button>
        </div>
      </header>
      <div className="ce-term-body">
        {tabs.map((tab) => (
          <EditorTermPane
            key={tab.id}
            root={root}
            theme={theme}
            active={visible && tab.id === activeId}
            onTarget={setTarget}
            onOpenFileLink={onOpenFileLink}
          />
        ))}
      </div>
    </section>
  );
}
