import { Channel, invoke } from "@tauri-apps/api/core";
import { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { toTerminalPayload, type SessionPane } from "./workbench";

export function connectTerminal(
  term: Terminal,
  host: HTMLElement,
  pane: SessionPane,
  job: boolean,
  onEnd: (code: number) => void,
) {
  let disposed = false;
  let ended = false;
  let id = "";
  let pending = "";
  let writing = false;

  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);
  const resize = () => {
    if (!disposed && host.clientWidth > 40 && host.clientHeight > 40) fit.fit();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);

  // Keep one IPC write in flight and combine input that arrives while it is pending.
  const flush = async () => {
    if (writing) return;
    writing = true;
    try {
      while (id && pending) {
        const data = pending;
        pending = "";
        await invoke("terminal_input", { id, data });
      }
    } catch (error) {
      pending = "";
      if (id) term.writeln("\r\n[Terminal input failed: " + String(error) + "]");
    } finally {
      writing = false;
    }
  };
  term.onData((data) => {
    if (disposed || ended) return;
    pending += data;
    if (id) void flush();
  });
  // During a drag only the latest dimensions matter. Keep PTY resizes ordered.
  let resizing = false;
  const syncSize = async () => {
    if (resizing || !id) return;
    resizing = true;
    try {
      while (id) {
        const { cols, rows } = term;
        await invoke("resize_terminal", { id, cols, rows }).catch(() => undefined);
        if (cols === term.cols && rows === term.rows) break;
      }
    } finally {
      resizing = false;
    }
  };
  term.onResize(syncSize);

  const close = (key: string) => {
    void invoke("close_terminal", { id: key }).catch(() => undefined);
  };
  const done = (code: number) => {
    if (disposed || ended) return;
    ended = true;
    id = "";
    pending = "";
    term.options.disableStdin = true;
    onEnd(code);
  };

  // Defer channels as well as the process so a cancelled mount allocates neither.
  const timer = window.setTimeout(async () => {
    try {
      resize();
      const { cols, rows } = term;
      const key = await invoke<string>("start_terminal", {
        pane: toTerminalPayload(pane),
        job,
        cols,
        rows,
        output: new Channel<ArrayBuffer>((data) => {
          if (!disposed) term.write(new Uint8Array(data));
        }),
        exit: new Channel<number>(done),
      });
      if (ended) return;
      if (disposed) {
        close(key);
        return;
      }
      id = key;
      if (cols !== term.cols || rows !== term.rows) void syncSize();
      void flush();
    } catch (error) {
      if (disposed || ended) return;
      term.writeln(String(error));
      done(1);
    }
  }, 0);

  return {
    resize,
    dispose() {
      disposed = true;
      window.clearTimeout(timer);
      observer.disconnect();
      term.dispose();
      if (id) close(id);
      id = "";
      pending = "";
    },
  };
}
