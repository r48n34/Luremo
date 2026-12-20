import { useId, useState } from "react";
import { Clock3, FolderOpen, Play, Plus, SquareTerminal, Trash2, Pencil } from "lucide-react";
import { api } from "../../lib/tauri";
import { blankPane, type Pane, type Profile, type Workbench, type Job } from "../../lib/workbench";

type Props = { work: Workbench; folders: string[]; vault: string };
function PaneFields({
  pane,
  folders,
  change,
}: {
  pane: Pane;
  folders: string[];
  change: (pane: Pane) => void;
}) {
  const list = useId();
  const patch = (data: Partial<Pane>) => change({ ...pane, ...data });
  return (
    <div className="pane-fields">
      <div className="tool-row">
        <label>
          Tab name
          <input required value={pane.name} onChange={(e) => patch({ name: e.target.value })} />
        </label>
        <label>
          Shell
          <select value={pane.shell} onChange={(e) => patch({ shell: e.target.value })}>
            {(navigator.userAgent.includes("Windows")
              ? ["powershell", "pwsh", "cmd"]
              : ["bash", "zsh"]
            ).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Working directory
        <div className="tool-row">
          <input
            required
            list={list}
            value={pane.cwd}
            onChange={(e) => patch({ cwd: e.target.value })}
          />
          <button
            type="button"
            className="aui-btn"
            title="Choose folder"
            onClick={async () => {
              const cwd = await api.pickFolder("Working directory");
              if (cwd) patch({ cwd });
            }}
          >
            <FolderOpen size={15} />
          </button>
        </div>
      </label>
      <datalist id={list}>
        {folders.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <label>
        Commands · one per line
        <textarea
          rows={3}
          spellCheck={false}
          value={pane.command}
          onChange={(e) => patch({ command: e.target.value })}
          placeholder={"bun install\nbun run dev"}
        />
      </label>
    </div>
  );
}
export function Projects({ work, folders, vault }: Props) {
  const { start, profiles, setProfiles } = work;
  const [draft, set] = useState<Profile | null>(null);
  const fresh = (): Profile => ({
    id: crypto.randomUUID(),
    name: "Project",
    split: true,
    panes: [blankPane(folders[0] || vault)],
  });
  return (
    <div className="tools panel-scroll">
      <div className="tool-page">
        <header>
          <div>
            <h1>Terminals</h1>
            <p>Start a saved layout, or type !command in Quick Command to choose a project.</p>
          </div>
          <button className="aui-btn aui-btn-primary" onClick={() => set(fresh())}>
            <Plus size={15} />
            New profile
          </button>
        </header>
        {draft && (
          <form
            className="tool-card"
            onSubmit={(e) => {
              e.preventDefault();
              setProfiles((prev) => [draft, ...prev.filter((p) => p.id !== draft.id)]);
              set(null);
            }}
          >
            <div className="tool-row">
              <label>
                Profile name
                <input
                  required
                  value={draft.name}
                  onChange={(e) => set({ ...draft, name: e.target.value })}
                />
              </label>
              <label>
                Layout
                <select
                  value={draft.split ? "Split" : "Tabs"}
                  onChange={(e) => set({ ...draft, split: e.target.value === "Split" })}
                >
                  <option>Split</option>
                  <option>Tabs</option>
                </select>
              </label>
            </div>
            {draft.panes.map((p, i) => (
              <section key={i}>
                <div className="tool-row">
                  <strong>Terminal {i + 1}</strong>
                  {draft.panes.length > 1 && (
                    <button
                      type="button"
                      className="aui-icon-btn"
                      title="Remove pane"
                      onClick={() =>
                        set({ ...draft, panes: draft.panes.filter((_, n) => n !== i) })
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                <PaneFields
                  pane={p}
                  folders={folders}
                  change={(updated) =>
                    set({ ...draft, panes: draft.panes.map((x, n) => (n === i ? updated : x)) })
                  }
                />
              </section>
            ))}
            <div className="tool-row">
              <button
                type="button"
                className="aui-btn"
                disabled={draft.panes.length >= 4}
                onClick={() =>
                  set({
                    ...draft,
                    panes: [
                      ...draft.panes,
                      {
                        ...blankPane(draft.panes[0].cwd),
                        name: "Shell " + (draft.panes.length + 1),
                      },
                    ],
                  })
                }
              >
                Add terminal
              </button>
              <button type="button" className="aui-btn" onClick={() => set(null)}>
                Cancel
              </button>
              <button className="aui-btn aui-btn-primary">Save profile</button>
            </div>
          </form>
        )}
        {profiles.length > 0 && <h2>Saved profiles</h2>}
        {profiles.map((p) => (
          <div className="tool-card tool-row" key={p.id}>
            <SquareTerminal size={20} />
            <div className="grow">
              <strong>{p.name}</strong>
              <small>
                {p.panes.map((t) => t.name).join(" · ")} · {p.split ? "Split" : "Tabs"}
              </small>
            </div>
            <button className="aui-icon-btn" title="Edit profile" onClick={() => set(p)}>
              <Pencil size={14} />
            </button>
            <button
              className="aui-icon-btn"
              title="Remove profile"
              onClick={() => {
                if (confirm("Delete profile " + p.name + "?"))
                  setProfiles((prev) => prev.filter((x) => x.id !== p.id));
              }}
            >
              <Trash2 size={14} />
            </button>
            <button className="aui-btn" onClick={() => start(p)}>
              <Play size={14} />
              Start
            </button>
          </div>
        ))}
        <h2>Quick shell</h2>
        <div className="tool-grid">
          {Array.from(new Set([...folders, vault]))
            .filter(Boolean)
            .map((f) => (
              <button
                className="tool-card quick-shell"
                key={f}
                title={f}
                onClick={() =>
                  start({ ...fresh(), name: f.split(/[\\/]/).pop() || f, panes: [blankPane(f)] })
                }
              >
                <SquareTerminal size={18} />
                <strong>{f.split(/[\\/]/).pop() || f}</strong>
                <small>{f}</small>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

function dateField(value: number) {
  const d = new Date(value);
  return new Date(value - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function Jobs({ work, folders, vault }: Props) {
  const { jobs, setJobs, sessions, run } = work;
  const [job, set] = useState<Job | null>(null);
  return (
    <div className="tools panel-scroll">
      <div className="tool-page">
        <header>
          <div>
            <h1>Scheduled jobs</h1>
            <p>
              Runs locally while Dev-RBox is open, including in the tray. Missed runs resume once on
              launch.
            </p>
          </div>
          <button
            className="aui-btn aui-btn-primary"
            onClick={() =>
              set({
                id: crypto.randomUUID(),
                pane: blankPane(folders[0] || vault),
                mode: "once",
                next: Math.floor(Date.now() / 60000) * 60000 + 300000,
                minutes: 30,
                enabled: true,
                name: "",
              })
            }
          >
            <Plus size={15} />
            New job
          </button>
        </header>
        {job && (
          <form
            className="tool-card"
            onSubmit={(e) => {
              e.preventDefault();
              setJobs((prev) => [
                { ...job, enabled: true },
                ...prev.filter((j) => j.id !== job.id),
              ]);
              set(null);
            }}
          >
            <label>
              Job name
              <input
                required
                value={job.name}
                onChange={(e) => set({ ...job, name: e.target.value })}
              />
            </label>
            <PaneFields
              folders={folders}
              pane={job.pane}
              change={(pane) => set({ ...job, pane })}
            />
            <div className="tool-row">
              <label>
                First run · local time
                <input
                  required
                  type="datetime-local"
                  value={job.next ? dateField(job.next) : ""}
                  onChange={(e) => set({ ...job, next: Date.parse(e.target.value) })}
                />
              </label>
              <label>
                Repeat
                <select
                  value={job.mode}
                  onChange={(e) => set({ ...job, mode: e.target.value as Job["mode"] })}
                >
                  <option value="once">Once</option>
                  <option value="daily">Daily</option>
                  <option value="interval">Interval</option>
                </select>
              </label>
              {job.mode === "interval" && (
                <label>
                  Minutes
                  <input
                    type="number"
                    required
                    min="1"
                    value={job.minutes}
                    onChange={(e) => set({ ...job, minutes: Number(e.target.value) })}
                  />
                </label>
              )}
            </div>
            <p>
              Enter trusted commands only. A past start time will run immediately. Job output
              appears in Terminals.
            </p>
            <div className="tool-row">
              <button type="button" className="aui-btn" onClick={() => set(null)}>
                Cancel
              </button>
              <button className="aui-btn aui-btn-primary" disabled={!job.pane.command.trim()}>
                Save and enable
              </button>
            </div>
          </form>
        )}
        {!jobs.length && !job && (
          <div className="tool-card">
            <Clock3 />
            <h2>No jobs scheduled</h2>
            <p>Schedule a build, test suite or project script. Overlapping runs are skipped.</p>
          </div>
        )}
        {jobs.map((j) => {
          const session = sessions.find((s) => s.jobId === j.id);
          const running = session && !session.ended;
          return (
            <div className="tool-card" key={j.id}>
              <div className="tool-row">
                <Clock3 size={18} />
                <strong className="grow">{j.name}</strong>
                <button
                  className="aui-btn"
                  onClick={() =>
                    setJobs((prev) =>
                      prev.map((x) => (x.id === j.id ? { ...x, enabled: !x.enabled } : x)),
                    )
                  }
                >
                  {j.enabled ? "Pause" : "Enable"}
                </button>
                {session && (
                  <button className="aui-btn" onClick={() => work.showOutput(session.id)}>
                    Output
                  </button>
                )}
                <button className="aui-btn" disabled={running} onClick={() => run(j)}>
                  <Play size={14} />
                  Run now
                </button>
                <button
                  className="aui-icon-btn"
                  title="Edit"
                  disabled={running}
                  onClick={() => set(j)}
                >
                  <Pencil size={14} />
                </button>
                <button
                  className="aui-icon-btn"
                  title="Delete"
                  disabled={running}
                  onClick={() => {
                    if (confirm("Remove job " + j.name + "?"))
                      setJobs((prev) => prev.filter((x) => x.id !== j.id));
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <code>{j.pane.command}</code>
              <small>{j.pane.cwd}</small>
              <small>
                {j.mode === "interval" ? "Every " + j.minutes + " min" : j.mode} ·{" "}
                {j.enabled ? "Next " + new Date(j.next).toLocaleString() : "Disabled"} ·{" "}
                {j.last === "Running" && !running ? "Interrupted" : j.last || "Never run"}
              </small>
            </div>
          );
        })}
      </div>
    </div>
  );
}
