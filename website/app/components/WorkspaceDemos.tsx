import { useState } from 'react';
import { Check, GitBranch, Network, Pause, Play, Video } from 'lucide-react';

export function GitPreview() {
  const [staged, setStaged] = useState(false);
  return (
    <div className="luremo-single-view workspace-demo">
      <div className="luremo-shot-header">
        <strong>
          <GitBranch size={15} /> luremo-app / main
        </strong>
        <span aria-live="polite">1 changed file · {staged ? 1 : 0} staged</span>
      </div>
      <div className="demo-panel">
        <header>
          <strong>src/App.tsx</strong>
          <span>+1 &nbsp; −1</span>
        </header>
        <header>
          <code>@@ -8,3 +8,3 @@</code>
          <button type="button" aria-pressed={staged} onClick={() => setStaged(!staged)}>
            {staged && <Check size={13} />} {staged ? 'Unstage hunk' : 'Stage hunk'}
          </button>
        </header>
        <code className="demo-line">{'  const defaults = {'}</code>
        <code className="demo-line is-removed">- theme: 'light',</code>
        <code className="demo-line is-added">+ theme: 'dark',</code>
        <code className="demo-line">{'  };'}</code>
      </div>
      <span>Terminals → Git · Sample repository</span>
    </div>
  );
}

const listeners = [
  { port: 5173, app: 'node', pid: 8420, command: 'node vite --port 5173' },
  { port: 5432, app: 'postgres', pid: 3108, command: 'postgres -D ./data' },
  { port: 8080, app: 'python', pid: 6120, command: 'python -m http.server 8080' },
];

export function PortsPreview() {
  const [selected, setSelected] = useState(listeners[0]);
  return (
    <div className="luremo-single-view workspace-demo">
      <div className="luremo-shot-header">
        <strong>
          <Network size={15} /> Listening ports
        </strong>
        <span>Dev &amp; DBs · 3</span>
      </div>
      <div className="demo-panel">
        <header className="demo-port">
          <span>Port</span>
          <span>Process</span>
          <span>PID</span>
        </header>
        {listeners.map((item) => (
          <button
            key={item.port}
            className="demo-port"
            type="button"
            aria-pressed={selected === item}
            onClick={() => setSelected(item)}
          >
            <code>:{item.port}</code>
            <strong>{item.app}</strong>
            <code>{item.pid}</code>
          </button>
        ))}
      </div>
      <div aria-live="polite" className="luremo-vault-hint">
        <strong>TCP · 127.0.0.1:{selected.port}</strong>
        <code>{selected.command}</code>
      </div>
      <span>System Monitor → Ports · Sample processes</span>
    </div>
  );
}

export function RecorderPreview() {
  const [paused, setPaused] = useState(false);
  return (
    <div className="luremo-shot-stage workspace-demo">
      <div className="shot-selection-box">
        <strong>
          <Video size={15} /> Screen Recorder
        </strong>
        <span>1280 × 720 · WebM · 24 fps</span>
        <div className="demo-record-bar">
          <span aria-live="polite">{paused ? 'Paused' : 'Recording'}</span>
          <button type="button" onClick={() => setPaused(!paused)}>
            {paused ? <Play size={13} /> : <Pause size={13} />}
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
        <span>Preview only. This page never records your screen.</span>
      </div>
    </div>
  );
}
