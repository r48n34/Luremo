import { memo, useEffect, useRef, useState } from "react";
import { Terminal, type IBufferLine, type ILink } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Columns2, FolderOpen, Pin, Plus, Square, SquareTerminal, X } from "lucide-react";
import { api } from "../../lib/tauri";
import {
  blankPane,
  findTerminalUrls,
  isTerminalCopyShortcut,
  isTerminalLinkClick,
  pathBaseName,
  toTerminalPayload,
  type Session,
  type SessionPane,
  type Workbench,
} from "../../lib/workbench";
import { TermIcon, termColorHex } from "./ProfileMetaControls";

function copyTextFallback(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    return document.execCommand("copy");
  } finally {
    ta.remove();
  }
}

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

const LINK_HINT =
  typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent)
    ? "Cmd+click to follow link"
    : "Ctrl+click to follow link";

const Screen = memo(function Screen({
  pane,
  job,
  onEnd,
}: {
  pane: SessionPane;
  job: boolean;
  onEnd: (code: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const id = useRef("");
  const [code, setCode] = useState<number | null>(null);
  const end = useRef(onEnd);
  end.current = onEnd;
  const send = (data: string) => {
    if (id.current) void invoke("terminal_input", { id: id.current, data }).catch(() => {});
  };
  useEffect(() => {
    const el = host.current!;
    let disposed = false;
    let ended = false;
    let hoveredLink: ILink | null = null;
    let tooltip: HTMLDivElement | null = null;
    const openLink = (event: MouseEvent, url: string) => {
      if (!isTerminalLinkClick(event)) return;
      event.preventDefault();
      event.stopPropagation();
      void api.openExternalUrl(url).catch(() => undefined);
    };
    const showTooltip = (event: MouseEvent) => {
      const root = term.element;
      if (!root) return;
      if (!tooltip) {
        tooltip = document.createElement("div");
        tooltip.className = "xterm-hover terminal-link-tooltip";
        tooltip.textContent = LINK_HINT;
        root.appendChild(tooltip);
      }
      tooltip.hidden = false;
      const rect = root.getBoundingClientRect();
      const tipW = tooltip.offsetWidth || 160;
      const tipH = tooltip.offsetHeight || 24;
      const left = Math.min(Math.max(4, event.clientX - rect.left + 8), Math.max(4, rect.width - tipW - 4));
      const aboveTop = event.clientY - rect.top - tipH - 8;
      const top = aboveTop >= 4 ? aboveTop : Math.min(event.clientY - rect.top + 16, Math.max(4, rect.height - tipH - 4));
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
    };
    const hideTooltip = () => {
      if (tooltip) tooltip.hidden = true;
      hoveredLink = null;
    };
    const syncModifierCursor = (ctrlOrMeta: boolean) => {
      if (hoveredLink?.decorations) {
        hoveredLink.decorations.pointerCursor = ctrlOrMeta;
      }
    };
    const onModifierChange = (e: KeyboardEvent) => {
      if (hoveredLink) syncModifierCursor(e.ctrlKey || e.metaKey);
    };
    const onWindowBlur = () => syncModifierCursor(false);
    window.addEventListener("keydown", onModifierChange);
    window.addEventListener("keyup", onModifierChange);
    window.addEventListener("blur", onWindowBlur);
    const term = new Terminal({
      cursorBlink: true,
      scrollback: 4000,
      fontSize: 14,
      fontFamily: '"Cascadia Mono",Consolas,monospace',
      theme: {
        background: "#10141d",
        foreground: "#e4eaf4",
        cursor: "#77d6b8",
        selectionBackground: "#334665",
      },
      linkHandler: {
        activate: (event, text) => openLink(event, text),
        hover: (event) => showTooltip(event),
        leave: () => hideTooltip(),
      },
    });
    const linkProvider = term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const buffer = term.buffer.active;
        const lineIndex = bufferLineNumber - 1;
        if (!buffer.getLine(lineIndex)) {
          callback(undefined);
          return;
        }
        let startLine = lineIndex;
        while (startLine > 0 && buffer.getLine(startLine)?.isWrapped) {
          startLine -= 1;
        }
        let endLine = lineIndex;
        while (endLine + 1 < buffer.length && buffer.getLine(endLine + 1)?.isWrapped) {
          endLine += 1;
        }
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
        const matches = findTerminalUrls(parts.join(""));
        if (matches.length === 0) {
          callback(undefined);
          return;
        }
        callback(
          matches.map(({ url, start, end }) => {
            const link: ILink = {
              range: {
                start: offsetToBufferPos(rows, start, false),
                end: offsetToBufferPos(rows, end, true),
              },
              text: url,
              decorations: { pointerCursor: false, underline: true },
              activate: (event, text) => openLink(event, text),
              hover: (event) => {
                hoveredLink = link;
                syncModifierCursor(event.ctrlKey || event.metaKey);
                showTooltip(event);
              },
              leave: () => hideTooltip(),
            };
            return link;
          }),
        );
      },
    });
    const copySelection = () => {
      if (!term.hasSelection()) return;
      const text = term.getSelection();
      if (!text) return;
      const fallback = () => {
        copyTextFallback(text);
        if (!disposed) term.focus();
      };
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text).catch(fallback);
      } else {
        fallback();
      }
    };
    term.attachCustomKeyEventHandler((e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "`") return false;
      if (isTerminalCopyShortcut(e)) {
        if (e.type === "keydown") {
          e.preventDefault();
          if (!e.repeat) copySelection();
        }
        return false;
      }
      return true;
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    const resize = () => {
      if (el.clientWidth > 40 && el.clientHeight > 40) fit.fit();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    let pending = "";
    term.onData((data) => {
      if (id.current) send(data);
      else if (!disposed && !ended) pending += data;
    });
    term.onResize(({ cols, rows }) => {
      if (id.current) {
        void invoke("resize_terminal", { id: id.current, cols, rows }).catch(() => undefined);
      }
    });
    const output = new Channel<ArrayBuffer>();
    output.onmessage = (data) => {
      if (!disposed) term.write(new Uint8Array(data));
    };
    const exit = new Channel<number>();
    const done = (status: number) => {
      if (disposed) return;
      id.current = "";
      ended = true;
      term.options.disableStdin = true;
      setCode(status);
      end.current(status);
    };
    exit.onmessage = done;
    // Defer process creation until React has committed the pane.
    const timer = window.setTimeout(async () => {
      resize();
      try {
        const key = await invoke<string>("start_terminal", {
          pane: toTerminalPayload(pane),
          job,
          cols: term.cols,
          rows: term.rows,
          output,
          exit,
        });
        if (disposed) {
          void invoke("close_terminal", { id: key }).catch(() => undefined);
          return;
        }
        if (ended) return;
        id.current = key;
        if (pending) {
          send(pending);
          pending = "";
        }
        if (el.clientWidth) term.focus();
      } catch (e) {
        if (disposed) return;
        term.writeln(String(e));
        done(1);
      }
    }, 0);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("keydown", onModifierChange);
      window.removeEventListener("keyup", onModifierChange);
      window.removeEventListener("blur", onWindowBlur);
      tooltip?.remove();
      tooltip = null;
      linkProvider.dispose();
      observer.disconnect();
      term.dispose();
      if (id.current) void invoke("close_terminal", { id: id.current }).catch(() => undefined);
      id.current = "";
    };
  }, [pane, job]);
  const accentHex = termColorHex(pane.color);
  return (
    <div className="screen">
      <header style={accentHex ? { borderTop: `2px solid ${accentHex}` } : undefined}>
        <TermIcon name={pane.icon} size={13} color={pane.color} />
        <strong>{pane.name}</strong>
        <small title={pane.cwd}>{pane.cwd}</small>
        {code === null ? (
          <button className="aui-btn aui-btn-sm" onClick={() => send("\x03")} title="Send Ctrl+C">
            <Square size={11} /> Interrupt
          </button>
        ) : (
          <span>Exit {code}</span>
        )}
      </header>
      <div
        className="screen-host"
        ref={host}
        onKeyDown={(e) => {
          if (!((e.ctrlKey || e.metaKey) && e.key === "`")) e.stopPropagation();
        }}
      />
    </div>
  );
});

const Group = memo(function Group({
  session,
  finish,
}: {
  session: Session;
  finish: Workbench["finish"];
}) {
  const [tab, setTab] = useState(0);
  const [split, setSplit] = useState(session.split);
  const completed = useRef(0);
  return (
    <>
      {session.panes.length > 1 && (
        <div className="tool-row">
          {session.panes.map((p, i) => (
            <button
              className={"aui-btn aui-btn-sm " + (!split && i === tab ? "aui-btn-primary" : "")}
              key={i}
              onClick={() => {
                setTab(i);
                setSplit(false);
              }}
            >
              {p.name}
            </button>
          ))}
          <button className="aui-btn aui-btn-sm" onClick={() => setSplit(true)}>
            <Columns2 size={14} /> Split
          </button>
        </div>
      )}
      <div
        className="screen-grid"
        style={{ gridTemplateColumns: split && session.panes.length > 1 ? "1fr 1fr" : "1fr" }}
      >
        {session.panes.map((p, i) => (
          <div key={i} hidden={!split && i !== tab}>
            <Screen
              pane={p}
              job={!!session.jobId}
              onEnd={(code) => {
                if (++completed.current === session.panes.length)
                  finish(session.id, session.jobId, code);
              }}
            />
          </div>
        ))}
      </div>
    </>
  );
});

export default function Console({
  work,
  visible,
  onCloseSession,
}: {
  work: Workbench;
  visible: boolean;
  onCloseSession?: (session: Session) => void;
}) {
  const { active, setActive, sessions, setSessions, finish, profiles, selectedRoot, startOnRoot, start } =
    work;
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const activeSession = sessions.find((s) => s.id === active);
  const targetRoot = (!activeSession?.jobId && activeSession?.root) || selectedRoot || "";

  useEffect(() => {
    if (!menuPos) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current?.contains(target) || target?.closest(".console-run-menu-btn")) return;
      setMenuPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuPos(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuPos]);

  function close(s: Session) {
    if (onCloseSession) {
      onCloseSession(s);
      return;
    }
    if (!s.ended && !window.confirm("Close this session and stop its terminals?")) return;
    if (!s.ended) finish(s.id, s.jobId, -1);
    setSessions((prev) => prev.filter((x) => x.id !== s.id));
    if (active === s.id) setActive("");
  }

  const toggleRunMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!targetRoot) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 224;
    const left = Math.min(Math.max(8, rect.right - menuWidth), window.innerWidth - menuWidth - 8);
    setMenuPos((prev) => (prev ? null : { top: rect.bottom + 4, left }));
  };

  return (
    <div className="console" hidden={!visible}>
      <div className="session-strip">
        <button className="aui-btn aui-btn-sm" onClick={() => setActive("")}>
          Profiles
        </button>
        {targetRoot && (
          <span className="session-root-chip" title={targetRoot}>
            <FolderOpen size={12} />
            {pathBaseName(targetRoot)}
          </span>
        )}
        <div className="session-tabs-scroll">
          {sessions.map((s) => (
            <div key={s.id} className={"session-tab " + (s.id === active ? "selected" : "")}>
              <button onClick={() => setActive(s.id)} title={s.root || undefined}>
                <span className={`term-status-dot ${s.ended ? "is-ended" : "is-running"}`} />
                {s.name}
              </button>
              <button title="Close session" onClick={() => close(s)}>
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
        {targetRoot && (
          <button
            type="button"
            className="aui-btn aui-btn-sm console-run-menu-btn"
            title={`Run another profile in ${targetRoot}`}
            onClick={toggleRunMenu}
          >
            <Plus size={13} />
            Run
          </button>
        )}
      </div>
      {menuPos && targetRoot && (
        <div
          ref={menuRef}
          className="term-menu-popover"
          role="menu"
          style={{ top: menuPos.top, left: menuPos.left }}
        >
          <div className="term-menu-header" title={targetRoot}>
            Run in {pathBaseName(targetRoot)}
          </div>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => {
              start({
                id: crypto.randomUUID(),
                name: pathBaseName(targetRoot) || targetRoot,
                split: false,
                root: targetRoot,
                panes: [blankPane(targetRoot)],
              });
              setMenuPos(null);
            }}
          >
            <SquareTerminal size={14} />
            <span className="term-menu-item-body">
              <strong>Quick shell</strong>
              <small>Blank terminal at root</small>
            </span>
          </button>
          {profiles.length > 0 && <div className="term-menu-divider" />}
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              className="term-menu-item"
              role="menuitem"
              onClick={() => {
                startOnRoot(p, targetRoot);
                setMenuPos(null);
              }}
            >
              <TermIcon name={p.icon} size={14} color={p.color} />
              <span className="term-menu-item-body">
                <strong>{p.name}</strong>
                <small>
                  {p.description ||
                    `${p.panes.map((t) => t.name).join(" · ")} · ${p.split ? "Split" : "Tabs"}`}
                </small>
              </span>
              {p.pinned && <Pin size={11} className="term-menu-pin" aria-label="Pinned" />}
            </button>
          ))}
        </div>
      )}
      {sessions.map((s) => (
        <div className="session" key={s.id} hidden={active !== s.id}>
          <Group session={s} finish={finish} />
        </div>
      ))}
    </div>
  );
}
