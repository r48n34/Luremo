import { memo, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Terminal, type ILink } from "@xterm/xterm";
import { connectTerminal } from "../../lib/terminalSession";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import {
  ChevronDown,
  ChevronUp,
  Code,
  Columns2,
  FolderOpen,
  Pin,
  Plus,
  Search,
  Square,
  SquareTerminal,
  X,
} from "lucide-react";
import type { Look } from "../../lib/appearance";
import { openTerminalUrl, registerTerminalLinks } from "../../lib/terminalLinkProvider";
import { getXtermTheme, resolveTerminalFontFamily } from "../../lib/terminalTheme";
import { snippetInput, useTerminalSnippets } from "../../lib/terminalSnippets";
import {
  blankPane,
  isTerminalCopyShortcut,
  pathBaseName,
  type Session,
  type SessionPane,
  type Workbench,
} from "../../lib/workbench";
import type { ThemeMode } from "../../types";
import { TermIcon, termColorHex } from "./ProfileMetaControls";
import { TerminalSnippetsBar } from "./TerminalSnippetsBar";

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

const LINK_HINT =
  typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent)
    ? "Cmd+click to follow link"
    : "Ctrl+click to follow link";

const FILE_LINK_HINT =
  typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent)
    ? "Cmd+click to preview file"
    : "Ctrl+click to preview file";

type OpenFileLink = (root: string, relPath: string, line: number, col?: number) => void;

interface ScreenProps {
  pane: SessionPane;
  job: boolean;
  theme: ThemeMode;
  fontFamily: string;
  onEnd: (code: number) => void;
  selected: boolean;
  onTarget: (term: Terminal | null) => void;
  openFileLinkRef: RefObject<OpenFileLink | undefined>;
}

const Screen = memo(function Screen({
  pane,
  job,
  theme,
  fontFamily,
  onEnd,
  selected,
  onTarget,
  openFileLinkRef,
}: ScreenProps) {
  const host = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<ReturnType<typeof connectTerminal> | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [code, setCode] = useState<number | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [searchMissed, setSearchMissed] = useState(false);
  const end = useRef(onEnd);
  end.current = onEnd;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const fontRef = useRef(fontFamily);
  fontRef.current = fontFamily;

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = getXtermTheme(theme);
    }
  }, [theme]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.fontFamily = fontFamily;
      sessionRef.current?.resize();
    }
  }, [fontFamily]);

  const runFind = useCallback(
    (direction: "next" | "prev", queryOverride?: string) => {
      const addon = searchAddonRef.current;
      const q = queryOverride !== undefined ? queryOverride : searchQuery;
      if (!addon || !q) {
        setSearchMissed(false);
        return;
      }
      const opts = {
        caseSensitive: matchCase,
        regex: useRegex,
        incremental: queryOverride !== undefined,
      };
      try {
        const found = direction === "next" ? addon.findNext(q, opts) : addon.findPrevious(q, opts);
        setSearchMissed(!found);
      } catch {
        setSearchMissed(true);
      }
    },
    [matchCase, searchQuery, useRegex],
  );

  useEffect(() => {
    if (!searchOpen) return;
    if (searchQuery) runFind("next", searchQuery);
    else termRef.current?.clearSelection();
  }, [runFind, searchOpen, searchQuery]);

  useEffect(() => {
    const el = host.current!;
    let disposed = false;
    let hoveredLink: ILink | null = null;
    let tooltip: HTMLDivElement | null = null;
    const showTooltip = (event: MouseEvent, text = LINK_HINT) => {
      const root = term.element;
      if (!root) return;
      if (!tooltip) {
        tooltip = document.createElement("div");
        tooltip.className = "xterm-hover terminal-link-tooltip";
        root.appendChild(tooltip);
      }
      tooltip.textContent = text;
      tooltip.hidden = false;
      const rect = root.getBoundingClientRect();
      const tipW = tooltip.offsetWidth || 160;
      const tipH = tooltip.offsetHeight || 24;
      const left = Math.min(
        Math.max(4, event.clientX - rect.left + 8),
        Math.max(4, rect.width - tipW - 4),
      );
      const aboveTop = event.clientY - rect.top - tipH - 8;
      const top =
        aboveTop >= 4
          ? aboveTop
          : Math.min(event.clientY - rect.top + 16, Math.max(4, rect.height - tipH - 4));
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
    };
    const hideTooltip = () => {
      if (tooltip) tooltip.hidden = true;
      hoveredLink = null;
      window.removeEventListener("keydown", onModifierChange);
      window.removeEventListener("keyup", onModifierChange);
      window.removeEventListener("blur", onWindowBlur);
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
    const term = new Terminal({
      cursorBlink: true,
      scrollback: 5000,
      fontSize: 14,
      fontFamily: fontRef.current,
      theme: getXtermTheme(themeRef.current),
      linkHandler: {
        activate: openTerminalUrl,
        hover: (event) => showTooltip(event, LINK_HINT),
        leave: () => hideTooltip(),
      },
    });
    termRef.current = term;
    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    searchAddonRef.current = searchAddon;
    const root = pane.root || pane.cwd;
    const linkProvider = registerTerminalLinks(
      term,
      root,
      pane.cwd,
      (path, line, col) => openFileLinkRef.current?.(root, path, line, col),
      {
        hover(event, link, location) {
          hoveredLink = link;
          window.addEventListener("keydown", onModifierChange);
          window.addEventListener("keyup", onModifierChange);
          window.addEventListener("blur", onWindowBlur);
          syncModifierCursor(event.ctrlKey || event.metaKey);
          showTooltip(event, location ? `${FILE_LINK_HINT} (${location})` : LINK_HINT);
        },
        leave: hideTooltip,
      },
    );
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
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "f") {
        if (e.type === "keydown") {
          e.preventDefault();
          setSearchOpen(true);
          searchInputRef.current?.select();
        }
        return false;
      }
      if (isTerminalCopyShortcut(e)) {
        if (e.type === "keydown") {
          e.preventDefault();
          if (!e.repeat) copySelection();
        }
        return false;
      }
      return true;
    });
    const session = connectTerminal(term, el, pane, job, (status) => {
      setCode(status);
      end.current(status);
    });
    sessionRef.current = session;
    return () => {
      disposed = true;
      hideTooltip();
      tooltip?.remove();
      tooltip = null;
      linkProvider.dispose();
      searchAddonRef.current = null;
      termRef.current = null;
      sessionRef.current = null;
      session.dispose();
    };
  }, [pane, job]);

  useEffect(() => {
    if (!selected) return;
    onTarget(code === null ? termRef.current : null);
    return () => onTarget(null);
  }, [selected, code, onTarget]);

  useEffect(() => {
    if (!selected) return;
    if (searchOpen) {
      searchInputRef.current?.select();
    } else {
      searchAddonRef.current?.clearDecorations();
      termRef.current?.focus();
    }
  }, [selected, searchOpen]);

  const accentHex = termColorHex(pane.color);
  return (
    <div className="screen">
      <header style={accentHex ? { borderTop: `2px solid ${accentHex}` } : undefined}>
        <TermIcon name={pane.icon} size={13} color={pane.color} />
        <strong>{pane.name}</strong>
        <small title={pane.cwd}>{pane.cwd}</small>
        <button
          type="button"
          className={`aui-icon-btn term-pane-search-btn ${searchOpen ? "is-active" : ""}`}
          title="Search terminal output (Ctrl+F)"
          aria-label="Search terminal output"
          onClick={() => setSearchOpen((v) => !v)}
        >
          <Search size={12} />
        </button>
        {code === null ? (
          <button
            className="aui-btn aui-btn-sm"
            onClick={() => {
              termRef.current?.input("\x03");
              termRef.current?.focus();
            }}
            title="Send Ctrl+C"
          >
            <Square size={11} /> Interrupt
          </button>
        ) : (
          <span>Exit {code}</span>
        )}
      </header>
      <div className="screen-body">
        {searchOpen && (
          <div className="term-search-bar" role="search" aria-label="Search terminal scrollback">
            <input
              ref={searchInputRef}
              className={`term-search-input ${searchMissed && searchQuery ? "is-miss" : ""}`}
              placeholder="Find in terminal…"
              value={searchQuery}
              onChange={(e) => {
                const v = e.target.value;
                setSearchQuery(v);
                if (!v) setSearchMissed(false);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSearchOpen(false);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  runFind(e.shiftKey ? "prev" : "next");
                }
              }}
            />
            <button
              type="button"
              className={`term-search-flag ${matchCase ? "is-on" : ""}`}
              title="Match case"
              aria-pressed={matchCase}
              onClick={() => setMatchCase((v) => !v)}
            >
              Aa
            </button>
            <button
              type="button"
              className={`term-search-flag ${useRegex ? "is-on" : ""}`}
              title="Use regular expression"
              aria-pressed={useRegex}
              onClick={() => setUseRegex((v) => !v)}
            >
              .*
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              title="Previous match (Shift+Enter)"
              aria-label="Previous match"
              onClick={() => runFind("prev")}
            >
              <ChevronUp size={13} />
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              title="Next match (Enter)"
              aria-label="Next match"
              onClick={() => runFind("next")}
            >
              <ChevronDown size={13} />
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              title="Close search (Esc)"
              aria-label="Close terminal search"
              onClick={() => setSearchOpen(false)}
            >
              <X size={13} />
            </button>
          </div>
        )}
        <div
          className="screen-host"
          ref={host}
          onKeyDown={(e) => {
            if (!((e.ctrlKey || e.metaKey) && e.key === "`")) e.stopPropagation();
          }}
        />
      </div>
    </div>
  );
});

const Group = memo(function Group({
  session,
  theme,
  fontFamily,
  finish,
  active,
  target,
  onTarget,
  openFileLinkRef,
  onSessionComplete,
}: {
  session: Session;
  theme: ThemeMode;
  fontFamily: string;
  finish: Workbench["finish"];
  active: boolean;
  target: Terminal | null;
  onTarget: (term: Terminal | null) => void;
  openFileLinkRef: RefObject<OpenFileLink | undefined>;
  onSessionComplete?: (session: Session, code: number, durationMs: number) => void;
}) {
  const [tab, setTab] = useState(0);
  const [split, setSplit] = useState(session.split);
  const completed = useRef(0);
  const firstFailure = useRef(0);
  const startedAtRef = useRef(session.startedAt ?? Date.now());
  const handleEnd = useCallback(
    (status: number) => {
      firstFailure.current ||= status;
      if (++completed.current !== session.panes.length) return;
      const code = firstFailure.current;
      finish(session.id, session.jobId, code);
      onSessionComplete?.(session, code, Math.max(0, Date.now() - startedAtRef.current));
    },
    [finish, onSessionComplete, session],
  );
  return (
    <>
      {session.panes.length > 1 && (
        <div className="tool-row">
          {session.panes.map((p, i) => (
            <button
              className={"aui-btn aui-btn-sm " + (!split && i === tab ? "aui-btn-primary" : "")}
              key={i}
              onClick={() => {
                if (i === tab) target?.focus();
                setTab(i);
                setSplit(false);
              }}
            >
              {p.name}
            </button>
          ))}
          <button
            className="aui-btn aui-btn-sm"
            onClick={() => {
              setSplit(true);
              target?.focus();
            }}
          >
            <Columns2 size={14} /> Split
          </button>
        </div>
      )}
      <div
        className="screen-grid"
        style={{ gridTemplateColumns: split && session.panes.length > 1 ? "1fr 1fr" : "1fr" }}
      >
        {session.panes.map((p, i) => (
          <div
            key={i}
            hidden={!split && i !== tab}
            onMouseDown={() => setTab(i)}
            onFocusCapture={() => setTab(i)}
          >
            <Screen
              pane={p}
              job={!!session.jobId}
              theme={theme}
              fontFamily={fontFamily}
              selected={active && i === tab}
              onTarget={onTarget}
              openFileLinkRef={openFileLinkRef}
              onEnd={handleEnd}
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
  theme = "dark",
  look,
  onCloseSession,
  onOpenFileLink,
  onSessionComplete,
}: {
  work: Workbench;
  visible: boolean;
  theme?: ThemeMode;
  look?: Look;
  onCloseSession?: (session: Session) => void;
  onOpenFileLink?: OpenFileLink;
  onSessionComplete?: (session: Session, code: number, durationMs: number) => void;
}) {
  const {
    active,
    setActive,
    sessions,
    setSessions,
    finish,
    profiles,
    selectedRoot,
    startOnRoot,
    start,
  } = work;
  const openFileLinkRef = useRef(onOpenFileLink);
  openFileLinkRef.current = onOpenFileLink;
  const { snippets, setSnippets } = useTerminalSnippets();
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [snippetsPos, setSnippetsPos] = useState<{ top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const snippetsWrapRef = useRef<HTMLDivElement | null>(null);
  const [target, setTarget] = useState<Terminal | null>(null);
  const activeSession = sessions.find((s) => s.id === active);
  const targetRoot = activeSession?.root || selectedRoot || "";

  useEffect(() => {
    setMenuPos(null);
    setSnippetsPos(null);
  }, [active, visible]);

  useEffect(() => {
    if (!snippetsPos) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (snippetsWrapRef.current?.contains(target) || target?.closest(".console-snippets-btn")) {
        return;
      }
      setSnippetsPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSnippetsPos(null);
        target?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [snippetsPos, target]);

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
        target?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuPos, target]);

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
    setSnippetsPos(null);
    setMenuPos((prev) => (prev ? null : { top: rect.bottom + 4, left }));
  };

  const toggleSnippetsMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const popoverWidth = 330;
    const left = Math.min(
      Math.max(8, rect.right - popoverWidth),
      window.innerWidth - popoverWidth - 8,
    );
    const maxTop = Math.max(8, window.innerHeight - 160);
    const top = Math.min(rect.bottom + 6, maxTop);
    setMenuPos(null);
    setSnippetsPos((prev) => (prev ? null : { top, left }));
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
              <button
                onClick={() => {
                  if (s.id === active) target?.focus();
                  else setActive(s.id);
                }}
                title={s.root || undefined}
              >
                <span className={`term-status-dot ${s.ended ? "is-ended" : "is-running"}`} />
                {s.name}
              </button>
              <button title="Close session" onClick={() => close(s)}>
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className={`aui-btn aui-btn-sm console-snippets-btn ${snippetsPos ? "aui-btn-primary" : ""}`}
          title="Command snippets (local only)"
          aria-expanded={Boolean(snippetsPos)}
          onClick={toggleSnippetsMenu}
        >
          <Code size={13} />
          Snippets
        </button>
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
      {snippetsPos && (
        <div
          ref={snippetsWrapRef}
          className="term-snippets-floating"
          style={{ top: snippetsPos.top, left: snippetsPos.left }}
        >
          <TerminalSnippetsBar
            root={targetRoot}
            snippets={snippets}
            onChangeSnippets={setSnippets}
            canExecute={Boolean(target)}
            onExecute={(command, autoRun) => {
              target?.input(snippetInput(command, autoRun));
            }}
            onClose={() => {
              setSnippetsPos(null);
              target?.focus();
            }}
          />
        </div>
      )}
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
          <Group
            session={s}
            theme={theme}
            fontFamily={resolveTerminalFontFamily(look)}
            finish={finish}
            active={visible && active === s.id}
            target={active === s.id ? target : null}
            onTarget={setTarget}
            openFileLinkRef={openFileLinkRef}
            onSessionComplete={onSessionComplete}
          />
        </div>
      ))}
    </div>
  );
}
