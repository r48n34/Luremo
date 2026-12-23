import { memo, useEffect, useRef, useState } from "react";
import { Terminal, type IBufferLine, type ILink } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  ChevronDown,
  Maximize2,
  Minimize2,
  Plus,
  Square,
  SquareTerminal,
  X,
} from "lucide-react";
import { findTerminalFileLinks, normalizeRelativeLinkPath } from "../../lib/terminalLinks";
import { getXtermTheme, resolveTerminalFontFamily } from "../../lib/terminalTheme";
import {
  defaultPlatformShell,
  findTerminalUrls,
  isTerminalCopyShortcut,
  isTerminalLinkClick,
} from "../../lib/workbench";
import { api } from "../../lib/tauri";
import type { ThemeMode } from "../../types";

interface WrappedRowSlice {
  y: number;
  charStart: number;
  charEnd: number;
  line: IBufferLine;
}

function offsetToBufferPos(
  rows: WrappedRowSlice[],
  charOffset: number,
  isEnd: boolean,
): { x: number; y: number } {
  const target = isEnd ? Math.max(0, charOffset - 1) : charOffset;
  const entry =
    rows.find((r) => target >= r.charStart && target < r.charEnd) ?? rows[rows.length - 1];
  const localIndex = Math.max(0, target - entry.charStart);
  let consumed = 0;
  for (let col = 0; col < entry.line.length; col += 1) {
    const cell = entry.line.getCell(col);
    const width = cell?.getWidth() ?? 1;
    if (width === 0) continue;
    const chars = cell?.getChars() || " ";
    const nextConsumed = consumed + chars.length;
    if (localIndex < nextConsumed) {
      return { x: col + (isEnd ? width : 1), y: entry.y };
    }
    consumed = nextConsumed;
  }
  return { x: localIndex + 1, y: entry.y };
}

interface EditorTermTab {
  id: string;
  label: string;
}

interface TermPaneProps {
  root: string;
  theme: ThemeMode;
  active: boolean;
  onRegisterPty: (ptyId: string | null) => void;
  onOpenFileLink: (relPath: string, line: number, col?: number) => void;
}

const EditorTermPane = memo(function EditorTermPane({
  root,
  theme,
  active,
  onRegisterPty,
  onOpenFileLink,
}: TermPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const ptyIdRef = useRef("");
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const linkCbRef = useRef(onOpenFileLink);
  linkCbRef.current = onOpenFileLink;
  const registerRef = useRef(onRegisterPty);
  registerRef.current = onRegisterPty;

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = getXtermTheme(theme);
    }
  }, [theme]);

  useEffect(() => {
    if (!active) return;
    requestAnimationFrame(() => {
      const el = hostRef.current;
      if (el && el.clientWidth > 40 && el.clientHeight > 40) {
        fitRef.current?.fit();
      }
      termRef.current?.focus();
    });
  }, [active]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let disposed = false;
    let ended = false;
    let pending = "";

    const term = new Terminal({
      cursorBlink: true,
      scrollback: 5000,
      fontSize: 13,
      fontFamily: resolveTerminalFontFamily(),
      theme: getXtermTheme(themeRef.current),
      linkHandler: {
        activate: (event, text) => {
          if (!isTerminalLinkClick(event)) return;
          event.preventDefault();
          event.stopPropagation();
          void api.openExternalUrl(text).catch(() => undefined);
        },
      },
    });
    termRef.current = term;

    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    term.loadAddon(new SearchAddon());

    const readWrappedLine = (bufferLineNumber: number) => {
      const buffer = term.buffer.active;
      const lineIndex = bufferLineNumber - 1;
      if (!buffer.getLine(lineIndex)) return null;
      let startLine = lineIndex;
      while (startLine > 0 && buffer.getLine(startLine)?.isWrapped) startLine -= 1;
      let endLine = lineIndex;
      while (endLine + 1 < buffer.length && buffer.getLine(endLine + 1)?.isWrapped) endLine += 1;
      const parts: string[] = [];
      const rows: WrappedRowSlice[] = [];
      let offset = 0;
      for (let i = startLine; i <= endLine; i += 1) {
        const row = buffer.getLine(i);
        if (!row) continue;
        const text = row.translateToString(i === endLine);
        parts.push(text);
        rows.push({ y: i + 1, charStart: offset, charEnd: offset + text.length, line: row });
        offset += text.length;
      }
      return { text: parts.join(""), rows };
    };

    const urlLinkProvider = term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const wrapped = readWrappedLine(bufferLineNumber);
        if (!wrapped) return callback(undefined);
        const matches = findTerminalUrls(wrapped.text);
        if (!matches.length) return callback(undefined);
        callback(
          matches.map(({ url, start, end }) => ({
            range: {
              start: offsetToBufferPos(wrapped.rows, start, false),
              end: offsetToBufferPos(wrapped.rows, end, true),
            },
            text: url,
            decorations: { pointerCursor: true, underline: true },
            activate: (event, text) => {
              if (!isTerminalLinkClick(event)) return;
              event.preventDefault();
              event.stopPropagation();
              void api.openExternalUrl(text).catch(() => undefined);
            },
          })),
        );
      },
    });

    const fileLinkProvider = term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const wrapped = readWrappedLine(bufferLineNumber);
        if (!wrapped) return callback(undefined);
        const matches = findTerminalFileLinks(wrapped.text);
        if (!matches.length) return callback(undefined);
        const links: ILink[] = [];
        for (const match of matches) {
          const relPath = normalizeRelativeLinkPath(root, match.path);
          if (!relPath) continue;
          links.push({
            range: {
              start: offsetToBufferPos(wrapped.rows, match.start, false),
              end: offsetToBufferPos(wrapped.rows, match.end, true),
            },
            text: match.raw,
            decorations: { pointerCursor: true, underline: true },
            activate: (event) => {
              if (!isTerminalLinkClick(event)) return;
              event.preventDefault();
              event.stopPropagation();
              linkCbRef.current(relPath, match.line, match.col);
            },
          });
        }
        callback(links.length > 0 ? links : undefined);
      },
    });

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

    term.open(el);
    const resize = () => {
      if (el.clientWidth > 40 && el.clientHeight > 40) fit.fit();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    const send = (data: string) => {
      if (ptyIdRef.current) {
        void invoke("terminal_input", { id: ptyIdRef.current, data }).catch(() => undefined);
      }
    };

    term.onData((data) => {
      if (ptyIdRef.current) send(data);
      else if (!disposed && !ended) pending += data;
    });
    term.onResize(({ cols, rows }) => {
      if (ptyIdRef.current) {
        void invoke("resize_terminal", { id: ptyIdRef.current, cols, rows }).catch(() => undefined);
      }
    });

    const output = new Channel<ArrayBuffer>();
    output.onmessage = (data) => {
      if (!disposed) term.write(new Uint8Array(data));
    };
    const exit = new Channel<number>();
    exit.onmessage = (code) => {
      if (disposed) return;
      ptyIdRef.current = "";
      registerRef.current(null);
      ended = true;
      term.options.disableStdin = true;
      term.writeln(`\r\n[process exited with code ${code}]`);
    };

    const timer = window.setTimeout(async () => {
      resize();
      try {
        const key = await invoke<string>("start_terminal", {
          pane: {
            cwd: root,
            root,
            shell: defaultPlatformShell(),
            command: "",
            env: {},
            steps: [],
            executionMode: "sequential",
          },
          job: false,
          cols: term.cols || 80,
          rows: term.rows || 14,
          output,
          exit,
        });
        if (disposed) {
          void invoke("close_terminal", { id: key }).catch(() => undefined);
          return;
        }
        ptyIdRef.current = key;
        registerRef.current(key);
        if (pending) {
          send(pending);
          pending = "";
        }
        if (el.clientWidth > 40) term.focus();
      } catch (err) {
        if (!disposed) term.writeln(String(err));
        ended = true;
      }
    }, 0);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      urlLinkProvider.dispose();
      fileLinkProvider.dispose();
      observer.disconnect();
      fitRef.current = null;
      termRef.current = null;
      term.dispose();
      if (ptyIdRef.current) {
        const closingId = ptyIdRef.current;
        ptyIdRef.current = "";
        registerRef.current(null);
        void invoke("close_terminal", { id: closingId }).catch(() => undefined);
      }
    };
  }, [root]);

  return (
    <div
      ref={hostRef}
      className="ce-term-host"
      hidden={!active}
      onKeyDown={(e) => {
        if (!((e.ctrlKey || e.metaKey) && (e.key === "`" || e.key.toLowerCase() === "p" || e.key.toLowerCase() === "b"))) {
          e.stopPropagation();
        }
      }}
    />
  );
});

interface CodeEditorTerminalProps {
  root: string;
  theme: ThemeMode;
  maximized: boolean;
  onToggleMaximize: () => void;
  onClosePanel: () => void;
  onOpenFileLink: (relPath: string, line: number, col?: number) => void;
}

export function CodeEditorTerminal({
  root,
  theme,
  maximized,
  onToggleMaximize,
  onClosePanel,
  onOpenFileLink,
}: CodeEditorTerminalProps) {
  const counterRef = useRef(1);
  const [tabs, setTabs] = useState<EditorTermTab[]>(() => [{ id: crypto.randomUUID(), label: "Terminal" }]);
  const [activeId, setActiveId] = useState<string>(() => tabs[0].id);
  const ptyIdsRef = useRef<Map<string, string>>(new Map());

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
    const ptyId = ptyIdsRef.current.get(id);
    if (ptyId) {
      ptyIdsRef.current.delete(id);
      void invoke("close_terminal", { id: ptyId }).catch(() => undefined);
    }
    const next = tabs.filter((t) => t.id !== id);
    if (next.length === 0) {
      onClosePanel();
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
              onClick={() => setActiveId(tab.id)}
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
            onClick={() => {
              const ptyId = ptyIdsRef.current.get(activeId);
              if (ptyId) void invoke("terminal_input", { id: ptyId, data: "\x03" }).catch(() => undefined);
            }}
          >
            <Square size={11} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title={maximized ? "Restore panel size" : "Maximize terminal panel"}
            aria-label={maximized ? "Restore terminal panel" : "Maximize terminal panel"}
            onClick={onToggleMaximize}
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
            active={tab.id === activeId}
            onRegisterPty={(ptyId) => {
              if (ptyId) ptyIdsRef.current.set(tab.id, ptyId);
              else ptyIdsRef.current.delete(tab.id);
            }}
            onOpenFileLink={onOpenFileLink}
          />
        ))}
      </div>
    </section>
  );
}
