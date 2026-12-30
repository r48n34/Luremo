import {
  Activity,
  AppWindow,
  ArrowRight,
  Bookmark,
  Camera,
  Check,
  Cloud,
  Code2,
  Copy,
  Crosshair,
  Download,
  FileText,
  FolderGit2,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Keyboard,
  Laptop,
  Lock,
  Mic,
  Monitor,
  Music,
  Music2,
  Palette,
  PanelLeft,
  Pencil,
  Pin,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  Trash2,
  Wrench,
} from 'lucide-react';

export type DocVisualId =
  | 'workspace-shell'
  | 'installation-flow'
  | 'quick-start-search'
  | 'notes-scratchpad'
  | 'terminals-editor'
  | 'screenshots-controls'
  | 'desktop-pill-controls'
  | 'system-monitor-overview'
  | 'tools-hub-map'
  | 'settings-overview'
  | 'github-sync-controls'
  | 'github-create-repo'
  | 'github-create-token'
  | 'luremo-connect-token'
  | 'luremo-link-repo'
  | 'shortcuts-map'
  | 'privacy-boundaries';

function PinBadge({ n }: { n: number }) {
  return (
    <span className="dv-pin" aria-hidden="true">
      {n}
    </span>
  );
}

function WorkspaceShellVisual() {
  return (
    <div className="dv-window">
      <div className="dv-topbar">
        <span className="dv-brand">
          <span className="dv-lr">LR</span>
          <span>Luremo</span>
        </span>
        <span className="dv-search-pill">
          <PinBadge n={1} />
          <Search size={11} aria-hidden="true" />
          <span>Search notes, commands…</span>
          <kbd>Ctrl+K</kbd>
        </span>
        <span className="dv-win-dots" aria-hidden="true">
          ─ □ ×
        </span>
      </div>

      <div className="dv-body">
        <div className="dv-ribbon">
          <PinBadge n={2} />
          <span className="dv-r-icon is-active" title="Notes Vault">
            <FileText size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon" title="Applications">
            <AppWindow size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon" title="Bookmarks">
            <Bookmark size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon" title="Terminals">
            <SquareTerminal size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon" title="System monitor">
            <Activity size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon" title="Screenshots">
            <Camera size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon" title="Tools">
            <Wrench size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-spacer" />
          <PinBadge n={4} />
          <span className="dv-r-icon" title="Settings">
            <Settings size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon is-sync" title="GitHub Sync">
            <RefreshCw size={13} aria-hidden="true" />
          </span>
        </div>

        <div className="dv-sidebar">
          <div className="dv-sec-label">NOTES VAULT</div>
          <div className="dv-row is-active">welcome.md</div>
          <div className="dv-row">architecture.md</div>
          <div className="dv-row is-muted">▾ Travel</div>
          <div className="dv-row is-muted">▾ Daily</div>
        </div>

        <div className="dv-main">
          <div className="dv-tabbar">
            <span className="dv-tab is-active">welcome.md</span>
            <span className="dv-tab-badge">
              <PinBadge n={3} />
              Edit · Split · Preview
            </span>
          </div>
          <div className="dv-split">
            <div className="dv-pane-code">
              <div className="dv-accent"># My Workspace</div>
              <div>
                Link <span className="dv-ok">[[desktop-pill]]</span>
              </div>
              <div className="dv-muted">- [x] Local .md files</div>
            </div>
            <div className="dv-pane-preview">
              <strong>My Workspace</strong>
              <span className="dv-chip">desktop-pill</span>
              <span className="dv-muted">✓ Local .md files</span>
            </div>
          </div>
        </div>
      </div>

      <div className="dv-statusbar">
        <span className="dv-status-left">
          <PinBadge n={5} />
          <span>
            CPU <strong>18%</strong> · GPU <strong>9%</strong> · RAM <strong>42%</strong>
          </span>
          <span className="dv-muted">Windows · Saved</span>
        </span>
        <span className="dv-status-ok">
          <Cloud size={11} aria-hidden="true" />
          <span>Synced</span>
        </span>
      </div>
    </div>
  );
}

function InstallationFlowVisual() {
  return (
    <div className="dv-flow-grid">
      <div className="dv-step-card">
        <div className="dv-step-top">
          <PinBadge n={1} />
          <Download size={16} aria-hidden="true" className="dv-step-icon" />
        </div>
        <strong>Get Luremo</strong>
        <p>Download .msi / .exe on Windows, or build on macOS from source.</p>
        <div className="dv-pill-row">
          <span>Windows 10/11</span>
          <span>macOS</span>
          <span>Rust + Bun</span>
        </div>
      </div>

      <span className="dv-flow-arrow" aria-hidden="true">
        <ArrowRight size={16} />
      </span>

      <div className="dv-step-card">
        <div className="dv-step-top">
          <PinBadge n={2} />
          <FolderOpen size={16} aria-hidden="true" className="dv-step-icon" />
        </div>
        <strong>Pick Your Vault</strong>
        <p>Point Luremo at an existing Markdown folder (or Obsidian vault) on first launch.</p>
        <div className="dv-pill-row">
          <span>.md / .mdx</span>
          <span>Local disk</span>
        </div>
      </div>

      <span className="dv-flow-arrow" aria-hidden="true">
        <ArrowRight size={16} />
      </span>

      <div className="dv-step-card">
        <div className="dv-step-top">
          <PinBadge n={3} />
          <Settings size={16} aria-hidden="true" className="dv-step-icon" />
        </div>
        <strong>Optional Extras</strong>
        <p>Turn on Launch at login, Desktop Pill, Explorer context menu, or GitHub Sync.</p>
        <div className="dv-pill-row">
          <span>Tray mode</span>
          <span>Auto-updates</span>
        </div>
      </div>
    </div>
  );
}

function QuickStartSearchVisual() {
  return (
    <div className="dv-palette-card">
      <div className="dv-palette-input">
        <Search size={14} aria-hidden="true" />
        <span>&gt; switch theme or run command…</span>
        <kbd>Ctrl+K</kbd>
      </div>

      <div className="dv-prefix-strip">
        <div className="dv-prefix-chip is-active">
          <code>#</code>
          <span>Notes</span>
        </div>
        <div className="dv-prefix-chip">
          <code>@</code>
          <span>Files</span>
        </div>
        <div className="dv-prefix-chip">
          <code>=</code>
          <span>Utilities</span>
        </div>
        <div className="dv-prefix-chip">
          <code>&gt;</code>
          <span>Commands</span>
        </div>
        <div className="dv-prefix-chip">
          <code>!</code>
          <span>Shell</span>
        </div>
      </div>

      <div className="dv-palette-results">
        <div className="dv-palette-row is-active">
          <FileText size={13} aria-hidden="true" />
          <span># architecture.md</span>
          <span className="dv-row-meta">Notes Vault</span>
        </div>
        <div className="dv-palette-row">
          <Code2 size={13} aria-hidden="true" />
          <span>@ src/components/Pill/PillSurface.tsx</span>
          <span className="dv-row-meta">Project file</span>
        </div>
        <div className="dv-palette-row">
          <Wrench size={13} aria-hidden="true" />
          <span>= JSON Format · JWT Decode · Clipboard</span>
          <span className="dv-row-meta">Dev utilities</span>
        </div>
      </div>
    </div>
  );
}

function NotesScratchpadVisual() {
  return (
    <div className="dv-notes-layout">
      <div className="dv-window">
        <div className="dv-body is-compact">
          <div className="dv-sidebar">
            <div className="dv-sec-label">
              <PinBadge n={1} /> VAULT
            </div>
            <div className="dv-row is-active">welcome.md</div>
            <div className="dv-row">ideas.md</div>
            <div className="dv-row is-muted">▾ Daily</div>
          </div>
          <div className="dv-main">
            <div className="dv-tabbar">
              <span className="dv-tab is-active">
                <PinBadge n={2} /> welcome.md
              </span>
              <span className="dv-tab-badge">
                <PinBadge n={3} /> Edit | Split | Preview
              </span>
            </div>
            <div className="dv-split">
              <div className="dv-pane-code">
                <div className="dv-accent"># Project Plan</div>
                <div>
                  See <span className="dv-ok">[[ideas]]</span>
                </div>
                <div className="dv-muted">- [x] Auto-saved</div>
              </div>
              <div className="dv-pane-preview">
                <strong>Project Plan</strong>
                <span className="dv-chip">ideas</span>
                <span className="dv-muted">
                  <Check size={10} aria-hidden="true" /> Auto-saved
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="dv-scratch-panel">
        <div className="dv-scratch-head">
          <span className="dv-scratch-title">
            <PinBadge n={4} />
            <Pin size={12} aria-hidden="true" />
            <span>Quick Scratchpad</span>
          </span>
          <kbd>Ctrl+Shift+Space</kbd>
        </div>
        <p className="dv-scratch-body">
          Floating always-on-top draft window. Works even while Luremo is minimized to the tray.
        </p>
        <div className="dv-scratch-actions">
          <span>Copy</span>
          <span>Clean up</span>
          <span>Clear</span>
          <span className="is-primary">Save to Vault</span>
        </div>
      </div>
    </div>
  );
}

function TerminalsEditorVisual() {
  return (
    <div className="dv-window">
      <div className="dv-body is-compact">
        <div className="dv-sidebar">
          <div className="dv-sec-label">
            <PinBadge n={1} /> GROUPS
          </div>
          <div className="dv-row is-active">luremo-app</div>
          <div className="dv-row">api-server</div>
          <div className="dv-row is-muted">docs-site</div>
          <div className="dv-mini-launcher">
            <PinBadge n={2} />
            <span>VS Code · Cursor</span>
          </div>
        </div>
        <div className="dv-main">
          <div className="dv-tabbar">
            <span className="dv-tab is-active">luremo-app · Code Editor</span>
            <span className="dv-tab-badge">Split Ctrl+\</span>
          </div>
          <div className="dv-split">
            <div className="dv-pane-code">
              <div className="dv-muted">41 export function App()</div>
              <div>
                42 <span className="dv-accent">const</span> view = &apos;notes&apos;
              </div>
              <div className="dv-muted">43 return &lt;Shell /&gt;</div>
            </div>
            <div className="dv-pane-code is-term">
              <div>
                <span className="dv-accent">PS&gt;</span> bun run tauri dev
              </div>
              <div className="dv-ok">ready in 214 ms</div>
              <div>
                <PinBadge n={3} /> <span className="dv-link-text">src/App.tsx:84</span>
              </div>
            </div>
          </div>
          <div className="dv-snippets">
            <PinBadge n={4} />
            <span className="dv-muted">Snippets:</span>
            <code>dev</code>
            <code>build</code>
            <code>cargo test</code>
            <span className="dv-local-tag">Local only</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ScreenshotsControlsVisual() {
  return (
    <div className="dv-window">
      <div className="dv-shot-bar">
        <div className="dv-shot-tabs">
          <PinBadge n={1} />
          <span className="is-active">History</span>
          <span>Capture</span>
          <span>Destinations</span>
          <span>Hotkeys</span>
        </div>
        <span className="dv-hotkey-pill">
          <Camera size={12} aria-hidden="true" />
          <span>Ctrl+Alt+S</span>
        </span>
      </div>

      <div className="dv-shot-canvas">
        <div className="dv-shot-region">
          <div className="dv-shot-meta">
            <PinBadge n={2} />
            <Crosshair size={12} aria-hidden="true" />
            <span>Region 1280 × 720 · Window snap + Pixel magnifier</span>
          </div>

          <div className="dv-toast">
            <span className="dv-toast-thumb">
              <ImageIcon size={14} aria-hidden="true" />
            </span>
            <span className="dv-toast-info">
              <strong>screenshot_2026-12-29.png</strong>
              <span>Duration: 3s / 5s / 8s / 12s / Stay</span>
            </span>
            <div className="dv-toast-btns">
              <PinBadge n={3} />
              <span>
                <Copy size={10} aria-hidden="true" /> Copy
              </span>
              <span>
                <Pin size={10} aria-hidden="true" /> Pin
              </span>
              <span>
                <Pencil size={10} aria-hidden="true" /> Edit
              </span>
              <span>
                <QrCode size={10} aria-hidden="true" /> QR
              </span>
              <span>
                <Trash2 size={10} aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function DesktopPillControlsVisual() {
  return (
    <div className="dv-pill-guide">
      <div className="dv-pill-preview-row">
        <div className="dv-pill-sample">
          <span className="dv-p-dot" aria-hidden="true" />
          <strong className="dv-p-clock">13:45</strong>
          <span className="dv-p-div" />
          <span className="dv-p-media">
            <Music2 size={12} aria-hidden="true" /> Sunday
          </span>
          <span className="dv-p-div" />
          <span className="dv-p-stack">
            <span className="is-cpu">CPU 18%</span>
            <span className="is-gpu">GPU 9%</span>
          </span>
          <span className="dv-p-stack">
            <span className="is-ram">RAM 42%</span>
            <span className="is-net">↑ 240K/s</span>
          </span>
          <span className="dv-p-stack">
            <span className="is-net">Download</span>
            <strong>1.2 MB/s</strong>
          </span>
        </div>
      </div>

      <div className="dv-pill-meta-grid">
        <div className="dv-pill-box">
          <div className="dv-box-title">
            <PinBadge n={1} /> 3 UI Designs &amp; 6 Shapes
          </div>
          <div className="dv-shape-chips">
            <span className="is-capsule">Capsule</span>
            <span className="is-rounded">Rounded</span>
            <span className="is-squircle">Squircle</span>
            <span className="is-sharp">Sharp</span>
            <span className="is-chamfer">Chamfer</span>
            <span className="is-split">Split</span>
          </div>
          <span className="dv-mini-note">
            Obsidian Instrument · Liquid Glass · Adaptive Minimal
          </span>
        </div>

        <div className="dv-pill-box">
          <div className="dv-box-title">
            <PinBadge n={2} /> 9 Dock Presets
          </div>
          <div className="dv-dock-grid">
            <span>TL</span>
            <span>TC</span>
            <span>TR</span>
            <span>L</span>
            <span className="is-active">Tray</span>
            <span>R</span>
            <span>BL</span>
            <span>BC</span>
            <span>BR</span>
          </div>
        </div>

        <div className="dv-pill-box">
          <div className="dv-box-title">
            <PinBadge n={3} /> Controls
          </div>
          <ul className="dv-mini-list">
            <li>Drag anywhere &amp; lock</li>
            <li>Hover for Top CPU &amp; RAM apps</li>
            <li>Double-click to open app</li>
            <li>Right-click for actions</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function SystemMonitorVisual() {
  const rows = [
    { rank: '01', name: 'Google Chrome', meta: '×16', value: '4.2 GiB', pct: 76 },
    { rank: '02', name: 'Code', meta: '×9', value: '2.6 GiB', pct: 48 },
    { rank: '03', name: 'Discord', meta: '×6', value: '920 MiB', pct: 22 },
  ];

  return (
    <div
      className="dv-mon-guide"
      aria-label="System Monitor overview cards, Top 5 consumers, and row inspector"
    >
      <div className="dv-mon-cards">
        <div className="dv-mon-kpi is-selected">
          <span className="dv-mon-k">
            <PinBadge n={1} /> MEMORY
          </span>
          <strong>12.0 GiB</strong>
          <span className="dv-mon-sub">of 32.0 GiB</span>
        </div>
        <div className="dv-mon-kpi">
          <span className="dv-mon-k">CPU</span>
          <strong>38.0%</strong>
          <span className="dv-mon-sub">16 cores</span>
        </div>
        <div className="dv-mon-kpi">
          <span className="dv-mon-k">GPU</span>
          <strong>24.0%</strong>
          <span className="dv-mon-sub">PDH / IOAccel</span>
        </div>
        <div className="dv-mon-kpi">
          <span className="dv-mon-k">NET</span>
          <strong>1.2 MiB/s</strong>
          <span className="dv-mon-sub">↑ 240 KiB/s</span>
        </div>
      </div>

      <div className="dv-mon-table-box">
        <div className="dv-mon-table-head">
          <span>
            <PinBadge n={2} /> MEMORY · TOP 5 APPS
          </span>
          <span className="dv-mon-pill-hint">View · Group by Process · Health Checks</span>
        </div>
        {rows.map((row) => (
          <div key={row.rank} className="dv-mon-row">
            <span className="dv-mon-rank">{row.rank}</span>
            <span className="dv-mon-name">
              {row.name} <small>{row.meta}</small>
            </span>
            <span className="dv-mon-bar" aria-hidden="true">
              <span style={{ width: `${row.pct}%` }} />
            </span>
            <strong className="dv-mon-val">{row.value}</strong>
          </div>
        ))}
      </div>

      <div className="dv-mon-foot">
        <PinBadge n={3} />
        <span>
          Click any row to open the inspector (PID, process count, CPU, GPU, memory &amp; uptime).
        </span>
      </div>
    </div>
  );
}

function ToolsHubMapVisual() {
  const categories = [
    {
      name: 'Images',
      icon: ImageIcon,
      tools: ['File Converter', 'Image Editor', 'Image Optimizer & EXIF', 'GIF Studio'],
    },
    {
      name: 'PDF',
      icon: FileText,
      tools: ['PDF Studio'],
    },
    {
      name: 'Everyday',
      icon: Sparkles,
      tools: ['Color Studio', 'Archive Studio (.lenc)', 'QR Studio'],
    },
    {
      name: 'Audio & video',
      icon: Music,
      tools: ['Audio Extractor', 'Sound Recorder'],
    },
    {
      name: 'Developer',
      icon: Globe,
      tools: ['Local API Client', 'Quick Utilities & Clipboard'],
    },
  ];

  return (
    <div className="dv-tools-map">
      <div className="dv-tools-drop">
        <PinBadge n={1} />
        <Wrench size={13} aria-hidden="true" />
        <span>
          Drop any image, PDF, archive, or video directly onto Tools — Luremo opens the matching
          offline tool automatically.
        </span>
      </div>
      <div className="dv-tools-cols">
        {categories.map((cat) => {
          const Icon = cat.icon;
          return (
            <div key={cat.name} className="dv-tool-group">
              <div className="dv-tool-group-head">
                <Icon size={13} aria-hidden="true" />
                <span>{cat.name}</span>
              </div>
              {cat.tools.map((t) => (
                <div key={t} className="dv-tool-pill">
                  {t}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <div className="dv-tools-foot">
        <PinBadge n={2} />
        <span>
          <Mic size={11} aria-hidden="true" /> Pure Rust local processing · Press <kbd>Ctrl+K</kbd>{' '}
          then type <code>=</code> for Dev utilities &amp; Clipboard.
        </span>
      </div>
    </div>
  );
}

function SettingsOverviewVisual() {
  return (
    <div className="dv-window">
      <div className="dv-body is-compact">
        <div className="dv-sidebar dv-settings-nav">
          <div className="dv-sec-label">
            <PinBadge n={1} /> SETTINGS
          </div>
          <div className="dv-row is-active">
            <Palette size={12} aria-hidden="true" /> Appearance
          </div>
          <div className="dv-row">
            <Download size={12} aria-hidden="true" /> Updates
          </div>
          <div className="dv-row">
            <PanelLeft size={12} aria-hidden="true" /> Left Menu
          </div>
          <div className="dv-row">
            <Activity size={12} aria-hidden="true" /> Desktop Pill
          </div>
          <div className="dv-row">
            <Laptop size={12} aria-hidden="true" /> Workspace &amp; OS
          </div>
          <div className="dv-row">
            <RefreshCw size={12} aria-hidden="true" /> GitHub Sync
          </div>
        </div>

        <div className="dv-main dv-settings-body">
          <div className="dv-setting-row">
            <div>
              <strong>36 Themes, Editor &amp; Border Radius</strong>
              <span>Dark, Light, Nord, Dracula · Sharp / Subtle / Default / Rounded</span>
            </div>
            <span className="dv-scope is-sync">
              <PinBadge n={2} /> Syncs
            </span>
          </div>

          <div className="dv-setting-row">
            <div>
              <strong>Desktop Pill, Opacity, Backdrop &amp; Zoom</strong>
              <span>Synced per OS (Windows, macOS, Linux) · coords local</span>
            </div>
            <span className="dv-scope is-sync">Per-OS</span>
          </div>

          <div className="dv-setting-row">
            <div>
              <strong>Wallpaper File, Close Behavior &amp; Startup</strong>
              <span>Background image file · Close to tray · Explorer menu</span>
            </div>
            <span className="dv-scope is-local">
              <PinBadge n={3} /> Local
            </span>
          </div>

          <div className="dv-setting-row">
            <div>
              <strong>Clipboard Secret Handling</strong>
              <span>Auto-skip or mask detected sensitive text</span>
            </div>
            <span className="dv-scope is-local">Local</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function GitHubSyncControlsVisual() {
  return (
    <div className="dv-sync-layout">
      <div className="dv-sync-steps">
        <div className="dv-sync-step">
          <PinBadge n={1} />
          <FolderGit2 size={15} aria-hidden="true" className="dv-step-icon" />
          <strong>Create Private Repo</strong>
          <span>github.com/new · Private</span>
        </div>
        <ArrowRight size={14} aria-hidden="true" className="dv-sync-arrow" />
        <div className="dv-sync-step">
          <PinBadge n={2} />
          <KeyRound size={15} aria-hidden="true" className="dv-step-icon" />
          <strong>Fine-Grained Token</strong>
          <span>1 repo · Contents: R/W</span>
        </div>
        <ArrowRight size={14} aria-hidden="true" className="dv-sync-arrow" />
        <div className="dv-sync-step is-highlight">
          <PinBadge n={3} />
          <Lock size={15} aria-hidden="true" className="dv-step-icon" />
          <strong>Connect &amp; Link Repo</strong>
          <span>Paste github_pat_… · Sync</span>
        </div>
      </div>

      <div className="dv-sync-policy">
        <span className="dv-policy-label">
          <PinBadge n={4} />
          <ShieldCheck size={13} aria-hidden="true" />
          <span>Conflict policy:</span>
        </span>
        <span className="dv-policy-chip is-active">Ask on conflict (default)</span>
        <span className="dv-policy-chip">Always use local</span>
        <span className="dv-policy-chip">Always use cloud</span>
      </div>
    </div>
  );
}

function GitHubCreateRepoVisual() {
  return (
    <div className="dv-gh-browser">
      <div className="dv-gh-bar">
        <span className="dv-gh-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span className="dv-gh-url">
          <Lock size={10} aria-hidden="true" />
          github.com/new
        </span>
      </div>

      <div className="dv-gh-body">
        <div className="dv-gh-heading">Create a new repository</div>
        <div className="dv-gh-row-inline">
          <div className="dv-gh-field">
            <span className="dv-gh-label">Owner *</span>
            <div className="dv-gh-input">your-user</div>
          </div>
          <span className="dv-gh-slash">/</span>
          <div className="dv-gh-field is-grow">
            <span className="dv-gh-label">
              Repository name * <PinBadge n={1} />
            </span>
            <div className="dv-gh-input is-valid">
              <span>luremo-notes</span>
              <span className="dv-gh-ok-badge">
                <Check size={10} aria-hidden="true" /> Available
              </span>
            </div>
          </div>
        </div>

        <div className="dv-gh-radios">
          <div className="dv-gh-radio">
            <span className="dv-gh-dot" aria-hidden="true" />
            <div>
              <strong>Public</strong>
              <span>Anyone on the internet can see this repository.</span>
            </div>
          </div>
          <div className="dv-gh-radio is-selected">
            <span className="dv-gh-dot is-on" aria-hidden="true" />
            <div>
              <strong>
                <Lock size={11} aria-hidden="true" /> Private <PinBadge n={2} />
              </strong>
              <span>Only you can see and commit to your notes &amp; settings.</span>
            </div>
          </div>
        </div>

        <div className="dv-gh-actions">
          <span className="dv-gh-btn-green">
            Create repository <PinBadge n={3} />
          </span>
        </div>
      </div>
    </div>
  );
}

function GitHubCreateTokenVisual() {
  return (
    <div className="dv-gh-browser">
      <div className="dv-gh-bar">
        <span className="dv-gh-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span className="dv-gh-url">
          <Lock size={10} aria-hidden="true" />
          github.com/settings/personal-access-tokens/new
        </span>
      </div>

      <div className="dv-gh-body">
        <div className="dv-gh-heading">New fine-grained personal access token</div>

        <div className="dv-gh-row-inline">
          <div className="dv-gh-field is-grow">
            <span className="dv-gh-label">
              Token name * <PinBadge n={1} />
            </span>
            <div className="dv-gh-input">Luremo Notes Sync</div>
          </div>
          <div className="dv-gh-field">
            <span className="dv-gh-label">Expiration</span>
            <div className="dv-gh-input">90 days ▾</div>
          </div>
        </div>

        <div className="dv-gh-section">
          <span className="dv-gh-label">
            Repository access <PinBadge n={2} />
          </span>
          <div className="dv-gh-radio-sm">
            <span className="dv-gh-dot" aria-hidden="true" /> Public Repositories (read-only)
          </div>
          <div className="dv-gh-radio-sm">
            <span className="dv-gh-dot" aria-hidden="true" /> All repositories
          </div>
          <div className="dv-gh-radio-sm is-selected">
            <span className="dv-gh-dot is-on" aria-hidden="true" />
            <strong>Only select repositories</strong>
            <span className="dv-gh-repo-chip">
              <Lock size={10} aria-hidden="true" /> your-user/luremo-notes
            </span>
          </div>
        </div>

        <div className="dv-gh-section">
          <span className="dv-gh-label">
            Permissions → Repository permissions <PinBadge n={3} />
          </span>
          <div className="dv-gh-perm-row is-highlight">
            <div>
              <strong>Contents</strong>
              <span>Repository contents, commits, branches, and notes</span>
            </div>
            <span className="dv-gh-select">Read and write ▾</span>
          </div>
          <div className="dv-gh-perm-row">
            <div>
              <strong>Metadata</strong>
              <span>Mandatory for all fine-grained tokens</span>
            </div>
            <span className="dv-gh-select is-muted">Read-only</span>
          </div>
        </div>

        <div className="dv-gh-token-out">
          <span className="dv-gh-btn-green">Generate token</span>
          <div className="dv-gh-token-box">
            <PinBadge n={4} />
            <code>github_pat_11ABC••••••••••••</code>
            <span className="dv-gh-copy-chip">
              <Copy size={10} aria-hidden="true" /> Copy
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function LuremoConnectTokenVisual() {
  return (
    <div className="dv-window">
      <div className="dv-body is-compact">
        <div className="dv-ribbon">
          <span className="dv-r-icon" title="Notes Vault">
            <FileText size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon" title="Terminals">
            <SquareTerminal size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-icon" title="Tools">
            <Wrench size={13} aria-hidden="true" />
          </span>
          <span className="dv-r-spacer" />
          <span className="dv-r-icon" title="Settings">
            <Settings size={13} aria-hidden="true" />
          </span>
          <PinBadge n={1} />
          <span className="dv-r-icon is-active" title="GitHub Sync">
            <RefreshCw size={13} aria-hidden="true" />
          </span>
        </div>

        <div className="dv-main dv-sync-screen">
          <div className="dv-sync-card-head">
            <div>
              <strong>Step 1 · Sign in to GitHub</strong>
              <span>Paste your fine-grained token — saved in your OS credential store.</span>
            </div>
            <span className="dv-scope is-sync">Secure</span>
          </div>

          <div className="dv-sync-input-row">
            <div className="dv-sync-field">
              <PinBadge n={2} />
              <code>github_pat_••••••••••••••••••••</code>
            </div>
            <span className="dv-sync-btn-primary">
              Connect <PinBadge n={3} />
            </span>
          </div>

          <div className="dv-sync-detected">
            <ShieldCheck size={12} aria-hidden="true" />
            <span>
              Fine-grained token detected. Make sure Repository access is limited to only your notes
              repository.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function LuremoLinkRepoVisual() {
  return (
    <div className="dv-window">
      <div className="dv-main dv-sync-screen">
        <div className="dv-sync-acct">
          <span className="dv-sync-avatar" aria-hidden="true">
            Y
          </span>
          <div className="dv-sync-acct-info">
            <strong>@your-user</strong>
            <span className="dv-sync-ok-badge">Connected</span>
          </div>
          <span className="dv-sync-btn-primary is-sm">
            <RefreshCw size={11} aria-hidden="true" /> Sync Now <PinBadge n={3} />
          </span>
        </div>

        <div className="dv-sync-repo-list">
          <div className="dv-sync-repo-head">
            <strong>Connect Existing Repo</strong>
            <span className="dv-muted">Use this option for single-repo fine-grained tokens</span>
          </div>
          <div className="dv-sync-repo-item is-selected">
            <div className="dv-sync-repo-name">
              <Lock size={12} aria-hidden="true" />
              <strong>your-user/luremo-notes</strong>
              <span className="dv-gh-repo-chip">Private · main</span>
            </div>
            <span className="dv-sync-btn-primary is-sm">
              Connect <PinBadge n={1} />
            </span>
          </div>
        </div>

        <div className="dv-sync-policy-bar">
          <span className="dv-policy-label">
            <PinBadge n={2} />
            <ShieldCheck size={12} aria-hidden="true" />
            Conflict policy:
          </span>
          <span className="dv-policy-chip is-active">Ask on conflict</span>
          <span className="dv-policy-chip">Always use local</span>
          <span className="dv-policy-chip">Always use cloud</span>
          <kbd className="dv-sync-kbd">Ctrl+Shift+S</kbd>
        </div>
      </div>
    </div>
  );
}

function ShortcutsMapVisual() {
  return (
    <div className="dv-shortcuts-grid">
      <div className="dv-sc-card">
        <div className="dv-sc-head">
          <Keyboard size={14} aria-hidden="true" />
          <span>Anywhere on PC</span>
        </div>
        <div className="dv-sc-row">
          <kbd>Ctrl+Shift+Space</kbd>
          <span>Quick Scratchpad</span>
        </div>
        <div className="dv-sc-row">
          <kbd>Ctrl+Alt+S</kbd>
          <span>Region Screenshot</span>
        </div>
      </div>

      <div className="dv-sc-card">
        <div className="dv-sc-head">
          <Monitor size={14} aria-hidden="true" />
          <span>Main Window</span>
        </div>
        <div className="dv-sc-row">
          <kbd>Ctrl+K</kbd>
          <span>Quick Search</span>
        </div>
        <div className="dv-sc-row">
          <kbd>Ctrl+E</kbd>
          <span>Edit / Split / Preview</span>
        </div>
        <div className="dv-sc-row">
          <kbd>Ctrl+`</kbd>
          <span>Notes ↔ Terminals</span>
        </div>
      </div>

      <div className="dv-sc-card">
        <div className="dv-sc-head">
          <Code2 size={14} aria-hidden="true" />
          <span>Code Editor</span>
        </div>
        <div className="dv-sc-row">
          <kbd>Ctrl+P</kbd>
          <span>Jump to file:line</span>
        </div>
        <div className="dv-sc-row">
          <kbd>Ctrl+\</kbd>
          <span>Split pane</span>
        </div>
        <div className="dv-sc-row">
          <kbd>Ctrl+Shift+F</kbd>
          <span>Search folder</span>
        </div>
      </div>
    </div>
  );
}

function PrivacyBoundariesVisual() {
  return (
    <div className="dv-privacy-grid">
      <div className="dv-priv-card is-ok">
        <div className="dv-priv-head">
          <HardDrive size={14} aria-hidden="true" />
          <strong>Local Only (Never Synced)</strong>
        </div>
        <ul>
          <li>Vault path &amp; open tab lists</li>
          <li>Wallpaper file &amp; pill coords</li>
          <li>Clipboard History (RAM only)</li>
          <li>Terminal snippets</li>
        </ul>
      </div>

      <div className="dv-priv-card is-secure">
        <div className="dv-priv-head">
          <KeyRound size={14} aria-hidden="true" />
          <strong>OS Credential Store</strong>
        </div>
        <ul>
          <li>GitHub Personal Access Token</li>
          <li>Local API Client secrets</li>
          <li>Windows Credential Manager</li>
          <li>macOS Keychain</li>
        </ul>
      </div>

      <div className="dv-priv-card is-sync">
        <div className="dv-priv-head">
          <SlidersHorizontal size={14} aria-hidden="true" />
          <strong>Optional Private Repo</strong>
        </div>
        <ul>
          <li>Markdown notes (.md / .mdx)</li>
          <li>Saved bookmarks</li>
          <li>Theme, editor &amp; restore tabs</li>
          <li>Per-OS desktop preferences</li>
        </ul>
      </div>
    </div>
  );
}

export function DocVisual({ id }: { id: DocVisualId }) {
  switch (id) {
    case 'workspace-shell':
      return <WorkspaceShellVisual />;
    case 'installation-flow':
      return <InstallationFlowVisual />;
    case 'quick-start-search':
      return <QuickStartSearchVisual />;
    case 'notes-scratchpad':
      return <NotesScratchpadVisual />;
    case 'terminals-editor':
      return <TerminalsEditorVisual />;
    case 'screenshots-controls':
      return <ScreenshotsControlsVisual />;
    case 'desktop-pill-controls':
      return <DesktopPillControlsVisual />;
    case 'system-monitor-overview':
      return <SystemMonitorVisual />;
    case 'tools-hub-map':
      return <ToolsHubMapVisual />;
    case 'settings-overview':
      return <SettingsOverviewVisual />;
    case 'github-sync-controls':
      return <GitHubSyncControlsVisual />;
    case 'github-create-repo':
      return <GitHubCreateRepoVisual />;
    case 'github-create-token':
      return <GitHubCreateTokenVisual />;
    case 'luremo-connect-token':
      return <LuremoConnectTokenVisual />;
    case 'luremo-link-repo':
      return <LuremoLinkRepoVisual />;
    case 'shortcuts-map':
      return <ShortcutsMapVisual />;
    case 'privacy-boundaries':
      return <PrivacyBoundariesVisual />;
  }
}
