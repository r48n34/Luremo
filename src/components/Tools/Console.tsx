import { memo, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Square, X, Columns2 } from "lucide-react";
import type { Pane, Session, Workbench } from "../../lib/workbench";

const Screen = memo(function Screen({
  pane,
  job,
  onEnd,
}: {
  pane: Pane;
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
    });
    term.attachCustomKeyEventHandler((e) => !((e.ctrlKey || e.metaKey) && e.key === "`"));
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
      if (id.current) void invoke("resize_terminal", { id: id.current, cols, rows });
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
          pane,
          job,
          cols: term.cols,
          rows: term.rows,
          output,
          exit,
        });
        if (disposed) {
          void invoke("close_terminal", { id: key });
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
        term.writeln(String(e));
        done(1);
      }
    }, 0);
    return () => {
      disposed = true;
      clearTimeout(timer);
      observer.disconnect();
      term.dispose();
      if (id.current) void invoke("close_terminal", { id: id.current });
      id.current = "";
    };
  }, [pane, job]);
  return (
    <div className="screen">
      <header>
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
          if (e.key !== "`") e.stopPropagation();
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

export default function Console({ work, visible }: { work: Workbench; visible: boolean }) {
  const { active, setActive, sessions, setSessions, finish } = work;
  function close(s: Session) {
    if (!s.ended && !window.confirm("Close this session and stop its terminals?")) return;
    if (!s.ended) finish(s.id, s.jobId, -1);
    setSessions((prev) => prev.filter((x) => x.id !== s.id));
    if (active === s.id) setActive("");
  }
  return (
    <div className="console" hidden={!visible}>
      <div className="session-strip">
        <button className="aui-btn aui-btn-sm" onClick={() => setActive("")}>
          Profiles
        </button>
        {sessions.map((s) => (
          <div key={s.id} className={"session-tab " + (s.id === active ? "selected" : "")}>
            <button onClick={() => setActive(s.id)}>
              {s.ended ? "○" : "●"} {s.name}
            </button>
            <button title="Close session" onClick={() => close(s)}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      {sessions.map((s) => (
        <div className="session" key={s.id} hidden={active !== s.id}>
          <Group session={s} finish={finish} />
        </div>
      ))}
    </div>
  );
}
