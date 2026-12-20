import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { AppWindow, Plus, Trash2, RefreshCw, ArrowUpRight, KeyRound } from "lucide-react";
import type { Workbench } from "../../lib/workbench";

export function Apps({ work }: { work: Workbench }) {
  const [catalog, set] = useState<[string, string][]>([]);
  const [query, search] = useState("");
  const [error, fail] = useState("");
  useEffect(() => {
    invoke<[string, string][]>("installed_apps")
      .then(set)
      .catch((e) => fail(String(e)));
  }, []);
  function add(name: string, path: string) {
    work.setApps((prev) => [
      { id: crypto.randomUUID(), name, path },
      ...prev.filter((a) => a.path !== path),
    ]);
  }
  async function browse() {
    try {
      const path = await open({
        title: "Select application or shortcut",
        filters: [{ name: "Applications", extensions: ["exe", "lnk", "appref-ms", "app"] }],
      });
      if (path)
        add(
          path
            .split(/[\\/]/)
            .pop()!
            .replace(/\.[^.]+$/, ""),
          path,
        );
    } catch (e) {
      fail(String(e));
    }
  }
  const searchTerm = query.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(searchTerm);
  const pinned = new Set(work.apps.map((a) => a.path));
  const available = catalog.filter(([name, path]) => matches(name) && !pinned.has(path));
  return (
    <div className="tools panel-scroll">
      <div className="tool-page">
        <header>
          <div>
            <h1>Applications</h1>
            <p>Pin shortcuts here and launch them from Quick Command.</p>
          </div>
          <button className="aui-btn aui-btn-primary" onClick={browse}>
            <Plus size={15} />
            Browse
          </button>
        </header>
        <input
          type="search"
          placeholder="Search apps and shortcuts"
          aria-label="Search applications"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {error && <p role="alert">{error}</p>}
        {!!work.apps.length && (
          <>
            <h2>Pinned</h2>
            <div className="tool-grid">
              {work.apps
                .filter((a) => matches(a.name))
                .map((a) => (
                  <div key={a.id} className="tool-card tool-row">
                    <button
                      className="app-launch grow"
                      title={a.path}
                      onClick={() => work.launch(a)}
                    >
                      <AppWindow size={18} />
                      <strong>{a.name}</strong>
                      <ArrowUpRight size={14} />
                    </button>
                    <button
                      className="aui-icon-btn"
                      title="Unpin shortcut"
                      onClick={() => work.setApps((prev) => prev.filter((x) => x.id !== a.id))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
            </div>
          </>
        )}
        <h2>Available on this device</h2>
        <div className="tool-grid">
          {!available.length && query && (
            <p>No available apps match your search. Browse to add a file.</p>
          )}
          {available.map(([name, path]) => (
            <button
              className="tool-card app-launch"
              key={path}
              title={path}
              onClick={() => add(name, path)}
            >
              <Plus size={16} />
              <strong>{name}</strong>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

type Stats = {
  cpu: number;
  gpu: number | null;
  used: number;
  total: number;
  cores: number;
  up: number;
  down: number;
  uptime: number;
  disks: { name: string; total: number; free: number }[];
};
const gb = (n: number) => (n / 1073741824).toFixed(1) + " GiB";
const speed = (n: number) =>
  n >= 1048576 ? (n / 1048576).toFixed(2) + " MiB/s" : (n / 1024).toFixed(1) + " KiB/s";
function Meter({ value }: { value: number }) {
  return (
    <div className="tool-meter">
      <div
        style={{
          width: Math.min(100, Math.max(0, value)) + "%",
          background: value > 90 ? "var(--aui-warning)" : undefined,
        }}
      />
    </div>
  );
}
export function Monitor() {
  const [samples, set] = useState<Stats[]>([]);
  const [error, fail] = useState("");
  const [paused, pause] = useState(false);
  useEffect(() => {
    if (paused) return;
    let active = true,
      timer: number;
    async function poll() {
      if (!document.hidden)
        try {
          const s = await invoke<Stats>("machine_stats");
          if (active) {
            set((prev) => [...prev.slice(-39), s]);
            fail("");
          }
        } catch (e) {
          if (active) fail(String(e));
        }
      if (active) timer = window.setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [paused]);
  const s = samples.at(-1);
  return (
    <div className="tools panel-scroll">
      <div className="tool-page">
        <header>
          <div>
            <h1>System monitor</h1>
            <p>
              {s
                ? s.cores +
                  " logical CPUs · " +
                  Math.floor(s.uptime / 3600) +
                  "h " +
                  Math.floor((s.uptime % 3600) / 60) +
                  "m uptime"
                : "Reading counters…"}{" "}
              · 2s samples
            </p>
          </div>
          <button className="aui-btn" onClick={() => pause(!paused)}>
            {paused ? "Resume" : "Pause"}
          </button>
        </header>
        {error && <p role="alert">{error}</p>}
        {s && (
          <>
            <div className="tool-grid stats">
              {(["cpu", "gpu", "used", "down", "up"] as const).map((key, i) => {
                const values = samples.map((x) =>
                  key === "used" ? (x.used / x.total) * 100 : (x[key] ?? 0),
                );
                const scale = i < 3 ? 100 : Math.max(1, ...values);
                return (
                  <div className="tool-card" key={key}>
                    <h2>
                      {["CPU", "GPU · busiest engine", "Memory", "Network ↓", "Network ↑"][i]}
                    </h2>
                    <b>
                      {s[key] === null
                        ? "Unavailable"
                        : i >= 3
                          ? speed(s[key] ?? 0)
                          : values.at(-1)!.toFixed(1) + "%"}
                    </b>
                    {s[key] !== null && values.length === 1 && (
                      <Meter value={(values[0] / scale) * 100} />
                    )}
                    {s[key] !== null && values.length > 1 && (
                      <svg viewBox="0 0 200 44" preserveAspectRatio="none" aria-hidden="true">
                        <polyline
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          points={values
                            .map(
                              (v, j) =>
                                (j * 200) / (values.length - 1) + "," + (42 - (v / scale) * 40),
                            )
                            .join(" ")}
                        />
                      </svg>
                    )}
                    {key === "used" && (
                      <small>
                        {gb(s.used)} of {gb(s.total)}
                      </small>
                    )}
                  </div>
                );
              })}
            </div>
            <h2>Storage</h2>
            <div className="tool-grid">
              {s.disks
                .filter((d) => d.total > 0)
                .map((d) => (
                  <div key={d.name} className="tool-card">
                    <strong>{d.name}</strong>
                    <Meter value={100 * (1 - d.free / d.total)} />
                    <small>
                      {gb(d.free)} free of {gb(d.total)}
                    </small>
                  </div>
                ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const providers = [
  ["codex", "Codex", "Signed-in Codex CLI"],
  ["agy", "Antigravity", "Signed-in agy CLI"],
  ["go", "OpenCode Go", "Go subscription API key"],
  ["claude", "Claude", "Anthropic organization admin key"],
  ["command", "Command Code", "Command Code API key"],
  ["openai", "OpenAI API", "Organization admin key"],
  ["router", "OpenRouter", "OpenRouter API key"],
];
type Metric = { label: string; value: number; unit: string; reset: string | number | null };
function Provider({ item, connected }: { item: string[]; connected: boolean }) {
  const [provider, title, hint] = item;
  const cli = provider === "codex" || provider === "agy";
  const [saved, save] = useState(connected);
  const [editing, edit] = useState(false);
  const [key, setKey] = useState("");
  const [data, set] = useState<Metric[]>([]);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [updated, stamp] = useState("");
  async function refresh(change?: string | null) {
    wait(true);
    fail("");
    try {
      if (change !== undefined) {
        await invoke("set_usage_key", { provider, key: change });
        save(change !== null);
        setKey("");
        edit(false);
        set([]);
        stamp("");
        if (change === null) return;
      }
      set(await invoke<Metric[]>("read_usage", { provider }));
      stamp(new Date().toLocaleTimeString());
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="tool-card">
      <div className="tool-row">
        <strong className="grow">{title}</strong>
        {(cli || saved) && (
          <button className="aui-btn aui-btn-sm" disabled={busy} onClick={() => refresh()}>
            <RefreshCw size={13} className={busy ? "spin" : ""} />
            Check
          </button>
        )}
        {!cli && (
          <button
            title={saved ? "Change key" : "Add key"}
            disabled={busy}
            className="aui-btn aui-btn-sm"
            onClick={() => {
              setKey("");
              edit(!editing);
            }}
          >
            <KeyRound size={13} />
            {editing ? "Cancel" : saved ? "Key" : "Connect"}
          </button>
        )}
      </div>
      <small>{hint}</small>
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void refresh(key);
          }}
        >
          <input
            type="password"
            autoComplete="off"
            placeholder={hint}
            aria-label={hint}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <div className="tool-row">
            <button className="aui-btn aui-btn-primary" disabled={!key.trim() || busy}>
              Save & check
            </button>
            {saved && (
              <button
                type="button"
                className="aui-btn"
                disabled={busy}
                onClick={() => refresh(null)}
              >
                Remove key
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {data.map((m, i) => (
        <div key={i}>
          <div className="tool-row">
            <span className="grow">{m.label}</span>
            <strong>
              {m.value.toLocaleString(undefined, { maximumFractionDigits: 3 })} {m.unit}
              {m.unit === "%" ? " used" : ""}
            </strong>
          </div>
          {m.unit === "%" && <Meter value={m.value} />}
          {m.reset && (
            <small>
              Resets{" "}
              {new Date(typeof m.reset === "number" ? m.reset * 1000 : m.reset).toLocaleString()}
            </small>
          )}
        </div>
      ))}
      {updated && <small>Checked {updated}</small>}
    </div>
  );
}
export function Usage() {
  const [keys, set] = useState<string[] | null>(null);
  const [error, fail] = useState("");
  useEffect(() => {
    invoke<string[]>("usage_keys")
      .then(set)
      .catch((e) => fail(String(e)));
  }, []);
  return (
    <div className="tools panel-scroll">
      <div className="tool-page">
        <header>
          <div>
            <h1>AI usage</h1>
            <p>
              Keys stay in your OS credential store, outside GitHub sync. Check queries only the
              selected provider or its local CLI.
            </p>
          </div>
        </header>
        {error && <p role="alert">{error}</p>}
        <div className="tool-grid providers">
          {keys &&
            providers.map((item) => (
              <Provider key={item[0]} item={item} connected={keys.includes(item[0])} />
            ))}
        </div>
      </div>
    </div>
  );
}
