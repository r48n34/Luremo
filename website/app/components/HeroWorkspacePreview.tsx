import { useState } from 'react';
import {
  Activity,
  AppWindow,
  Archive,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  Cloud,
  Code2,
  Copy,
  Crosshair,
  FileText,
  Folder,
  FolderGit2,
  GitBranch,
  Video,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Lock,
  Menu,
  Minus,
  Monitor,
  Music,
  Pencil,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquareTerminal,
  Wrench,
  X,
} from 'lucide-react';

import { GitPreview, PortsPreview, RecorderPreview } from './WorkspaceDemos';

type ShellView = 'notes' | 'terminal' | 'git' | 'ports' | 'screenshot' | 'tools' | 'sync';
type EditorViewMode = 'edit' | 'split' | 'preview';

const RIBBON_TABS: {
  id: ShellView;
  label: string;
  icon: typeof FileText;
}[] = [
  { id: 'notes', label: 'Notes', icon: FileText },
  { id: 'terminal', label: 'Terminals', icon: SquareTerminal },
  { id: 'git', label: 'Git', icon: GitBranch },
  { id: 'ports', label: 'Ports', icon: Activity },
  { id: 'screenshot', label: 'Capture', icon: Camera },
  { id: 'tools', label: 'Tools', icon: Wrench },
  { id: 'sync', label: 'GitHub Sync', icon: RefreshCw },
];

const HERO_TOOLS = [
  {
    name: 'PDF Studio',
    category: 'PDF',
    formats: 'PDF · PNG · TXT',
    summary: 'Merge, split, organize, sign, watermark, compress & lock offline.',
    icon: FileText,
  },
  {
    name: 'Image Optimizer',
    category: 'Images',
    formats: 'PNG · JPEG · WebP',
    summary: 'Quantize palettes, hit target KB limits & scrub GPS/EXIF metadata.',
    icon: SlidersHorizontal,
  },
  {
    name: 'Color Studio',
    category: 'Everyday',
    formats: 'HEX · OKLCH · WCAG',
    summary: 'Screen eyedropper, contrast checker, Tailwind tokens & palettes.',
    icon: Sparkles,
  },
  {
    name: 'Archive Studio',
    category: 'Everyday',
    formats: 'ZIP · TAR.GZ · .LENC',
    summary: 'Browse archives and encrypt files with AES-256-GCM + Argon2id.',
    icon: Archive,
  },
  {
    name: 'QR Studio',
    category: 'Everyday',
    formats: 'SVG · PNG',
    summary: 'Custom Wi-Fi/vCard/batch QR codes and screen/camera scanner.',
    icon: QrCode,
  },
  {
    name: 'Local API Client',
    category: 'Developer',
    formats: 'HTTP · REST · cURL',
    summary: 'Zero-CORS Rust requests with local collections & OS keyring secrets.',
    icon: Globe,
  },
  {
    name: 'Audio Extractor',
    category: 'Audio',
    formats: 'MP4 · MOV → MP3 · FLAC',
    summary: 'Pure-Rust audio extraction and conversion with zero FFmpeg install.',
    icon: Music,
  },
];

export function HeroWorkspacePreview() {
  const [view, setView] = useState<ShellView>('notes');
  const [recording, setRecording] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [editorMode, setEditorMode] = useState<EditorViewMode>('split');
  const [toolCat, setToolCat] = useState<string>('All');

  const visibleTools =
    toolCat === 'All' ? HERO_TOOLS : HERO_TOOLS.filter((tool) => tool.category === toolCat);

  const statusByView: Record<ShellView, string> = {
    notes: '24 words · 10 lines · Saved',
    terminal: '2 panes · luremo-app',
    git: 'luremo-app · main',
    ports: '3 listening ports',
    screenshot: recording ? '1280 × 720 · WebM' : 'Region: 1280 × 720 · PNG',
    tools: '12 offline tools · Pure Rust',
    sync: 'main · Last sync 2m ago',
  };
  const statusNoteText = statusByView[view];

  return (
    <div className="hero-app-wrap">
      {/* Compact mobile view switcher */}
      <div className="hero-mobile-switcher" role="tablist" aria-label="Preview Luremo views">
        {RIBBON_TABS.map(({ id: tabId, label }, idx, list) => {
          return (
            <button
              key={tabId}
              id={`hero-tab-${tabId}`}
              type="button"
              role="tab"
              aria-selected={view === tabId}
              aria-controls="hero-preview-panel"
              tabIndex={view === tabId ? 0 : -1}
              className={`hero-mobile-tab${view === tabId ? ' is-active' : ''}`}
              onClick={() => setView(tabId)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  const next = list[(idx + 1) % list.length].id;
                  setView(next);
                  document.getElementById(`hero-tab-${next}`)?.focus();
                } else if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  const prev = list[(idx - 1 + list.length) % list.length].id;
                  setView(prev);
                  document.getElementById(`hero-tab-${prev}`)?.focus();
                }
              }}
            >
              {tabId === 'sync' ? 'Sync' : label}
            </button>
          );
        })}
      </div>

      <section
        id="hero-preview-panel"
        className="luremo-shell"
        aria-label="Interactive Luremo desktop application preview"
      >
        {/* 1. Top Command Center Bar (matching TopBar.tsx & AppMenu.tsx) */}
        <div className="luremo-topbar">
          <div className="luremo-topbar-left">
            <span className="luremo-brand-btn">
              <span className="luremo-lr-mark" aria-hidden="true">
                LR
              </span>
              <span className="luremo-topbar-name">Luremo</span>
            </span>
          </div>

          <div className="luremo-search-pill">
            <Search size={12} aria-hidden="true" className="luremo-search-icon" />
            <span className="luremo-search-text">Search notes, commands…</span>
            <kbd className="luremo-kbd">Ctrl+K</kbd>
          </div>

          <div className="luremo-topbar-right">
            <span className="luremo-menu-glyph" aria-hidden="true">
              <Menu size={14} />
            </span>
            <div className="luremo-win-controls" aria-hidden="true">
              <span className="luremo-win-btn">
                <Minus size={11} />
              </span>
              <span className="luremo-win-btn">
                <Square size={9} />
              </span>
              <span className="luremo-win-btn is-close">
                <X size={11} />
              </span>
            </div>
          </div>
        </div>

        {/* 2. Main 3-zone body: Activity Ribbon + Content */}
        <div className="luremo-body">
          {/* Left Activity Ribbon (matching ActivityRibbon.tsx default 7 + bottom Settings & Sync) */}
          <div className="luremo-ribbon">
            <button
              type="button"
              className={`luremo-ribbon-btn${view === 'notes' ? ' is-active' : ''}`}
              aria-pressed={view === 'notes'}
              title="Notes Vault"
              aria-label="Preview Notes Vault"
              onClick={() => setView('notes')}
            >
              <FileText size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <span className="luremo-ribbon-btn is-passive" aria-hidden="true" title="Applications">
              <AppWindow size={16} strokeWidth={1.75} />
            </span>
            <span className="luremo-ribbon-btn is-passive" aria-hidden="true" title="Bookmarks">
              <Bookmark size={16} strokeWidth={1.75} />
            </span>

            <button
              type="button"
              className={`luremo-ribbon-btn${view === 'terminal' ? ' is-active' : ''}`}
              aria-pressed={view === 'terminal'}
              title="Terminals"
              aria-label="Preview Terminals"
              onClick={() => setView('terminal')}
            >
              <SquareTerminal size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={`luremo-ribbon-btn${view === 'ports' ? ' is-active' : ''}`}
              aria-pressed={view === 'ports'}
              title="System Monitor"
              aria-label="Preview Ports Inspector"
              onClick={() => setView('ports')}
            >
              <Activity size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={`luremo-ribbon-btn${view === 'screenshot' ? ' is-active' : ''}`}
              aria-pressed={view === 'screenshot'}
              title="Screenshots"
              aria-label="Preview Screenshots"
              onClick={() => setView('screenshot')}
            >
              <Camera size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={`luremo-ribbon-btn${view === 'tools' ? ' is-active' : ''}`}
              aria-pressed={view === 'tools'}
              title="Tools"
              aria-label="Preview Built-in Tools"
              onClick={() => setView('tools')}
            >
              <Wrench size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <div className="luremo-ribbon-spacer" />

            <span className="luremo-ribbon-btn is-passive" aria-hidden="true" title="Settings">
              <Settings size={16} strokeWidth={1.75} />
            </span>

            <button
              type="button"
              className={`luremo-ribbon-btn${view === 'sync' ? ' is-active' : ''}`}
              aria-pressed={view === 'sync'}
              title="GitHub Sync"
              aria-label="Preview GitHub Sync"
              onClick={() => setView('sync')}
            >
              <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />
              <span className="luremo-ribbon-dot" aria-hidden="true" />
            </button>
          </div>

          {/* Active workspace view */}
          <div className="luremo-workspace">
            {view === 'notes' && (
              <div className="luremo-split-view">
                {/* Vault sidebar */}
                <div className="luremo-sidebar">
                  <div className="luremo-sidebar-head">
                    <span>NOTES VAULT</span>
                    <span className="luremo-sidebar-icons" aria-hidden="true">
                      <Plus size={12} />
                      <Search size={11} />
                    </span>
                  </div>
                  <div className="luremo-tree">
                    <div className="luremo-tree-item is-active">
                      <FileText size={13} aria-hidden="true" />
                      <span>welcome.md</span>
                    </div>
                    <div className="luremo-tree-item">
                      <FileText size={13} aria-hidden="true" />
                      <span>architecture.md</span>
                    </div>
                    <div className="luremo-tree-item">
                      <FileText size={13} aria-hidden="true" />
                      <span>desktop-pill.md</span>
                    </div>
                    <div className="luremo-tree-folder">
                      <ChevronDown size={12} aria-hidden="true" />
                      <FolderOpen size={13} aria-hidden="true" />
                      <span>Travel</span>
                    </div>
                    <div className="luremo-tree-item is-nested">
                      <FileText size={12} aria-hidden="true" />
                      <span>tokyo-checklist.md</span>
                    </div>
                    <div className="luremo-tree-folder">
                      <ChevronDown size={12} aria-hidden="true" />
                      <Folder size={13} aria-hidden="true" />
                      <span>Daily</span>
                    </div>
                    <div className="luremo-tree-item is-nested">
                      <FileText size={12} aria-hidden="true" />
                      <span>today.md</span>
                    </div>
                  </div>
                  <div className="luremo-vault-hint">
                    <strong>Plain .md on disk</strong>
                    <span>Drag any tab out to float</span>
                  </div>
                </div>

                {/* Main notes area */}
                <div className="luremo-main-pane">
                  <div className="luremo-tabbar">
                    <div className="luremo-tabs">
                      <span className="luremo-tab is-active">
                        <span>welcome.md</span>
                        <X size={11} aria-hidden="true" />
                      </span>
                      <span className="luremo-tab">
                        <span>architecture.md</span>
                      </span>
                    </div>

                    <fieldset className="luremo-mode-switch">
                      <legend className="visually-hidden">Markdown view mode</legend>
                      {(['edit', 'split', 'preview'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className={`luremo-mode-btn${editorMode === mode ? ' is-active' : ''}`}
                          aria-pressed={editorMode === mode}
                          onClick={() => setEditorMode(mode)}
                        >
                          {mode[0].toUpperCase() + mode.slice(1)}
                        </button>
                      ))}
                    </fieldset>
                  </div>

                  <div className={`luremo-editor-grid is-${editorMode}`}>
                    {editorMode !== 'preview' && (
                      <div className="luremo-md-source">
                        <p className="md-h"># My Workspace</p>
                        <p className="md-plain">Simple notes saved right on my PC.</p>
                        <p className="md-plain">
                          Link thoughts like <span className="md-wiki">[[desktop-pill]]</span>
                        </p>
                        <p className="md-h is-spaced">## This Week</p>
                        <p className="md-task">
                          <span className="md-sym">- [x]</span> Set up local vault folder
                        </p>
                        <p className="md-task">
                          <span className="md-sym">- [x]</span> Connect private GitHub sync
                        </p>
                        <p className="md-task">
                          <span className="md-sym">- [ ]</span> Pin favorite tools &amp; apps
                        </p>
                        <p className="md-quote">
                          &gt; Tip: Press Ctrl+Shift+Space anytime for the floating Quick
                          Scratchpad.
                        </p>
                      </div>
                    )}

                    {editorMode !== 'edit' && (
                      <div className="luremo-md-preview">
                        <p className="mdp-h1">My Workspace</p>
                        <p className="mdp-p">Simple notes saved right on my PC.</p>
                        <p className="mdp-p">
                          Link thoughts like <span className="mdp-chip">desktop-pill</span>
                        </p>
                        <p className="mdp-h2">This Week</p>
                        <div className="mdp-check is-done">
                          <span className="mdp-box">
                            <Check size={9} strokeWidth={3} aria-hidden="true" />
                          </span>
                          <span>Set up local vault folder</span>
                        </div>
                        <div className="mdp-check is-done">
                          <span className="mdp-box">
                            <Check size={9} strokeWidth={3} aria-hidden="true" />
                          </span>
                          <span>Connect private GitHub sync</span>
                        </div>
                        <div className="mdp-check">
                          <span className="mdp-box" aria-hidden="true" />
                          <span>Pin favorite tools &amp; apps</span>
                        </div>
                        <div className="mdp-callout">
                          Tip: Press <strong>Ctrl+Shift+Space</strong> anytime for the floating
                          Quick Scratchpad.
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {view === 'terminal' && (
              <div className="luremo-split-view">
                <div className="luremo-sidebar">
                  <div className="luremo-sidebar-head">
                    <span>TERMINALS</span>
                    <span className="luremo-sidebar-icons" aria-hidden="true">
                      <Plus size={12} />
                    </span>
                  </div>
                  <div className="luremo-tree">
                    <div className="luremo-tree-folder">
                      <ChevronDown size={12} aria-hidden="true" />
                      <span>Pinned</span>
                    </div>
                    <div className="luremo-tree-item is-active is-nested">
                      <SquareTerminal size={12} aria-hidden="true" />
                      <span>luremo-app</span>
                    </div>
                    <div className="luremo-tree-item is-nested">
                      <Code2 size={12} aria-hidden="true" />
                      <span>api-server</span>
                    </div>
                    <div className="luremo-tree-folder">
                      <ChevronDown size={12} aria-hidden="true" />
                      <span>Projects</span>
                    </div>
                    <button
                      type="button"
                      className="luremo-tree-btn luremo-tree-item is-nested"
                      aria-expanded={expanded}
                      onClick={() => setExpanded(!expanded)}
                    >
                      <ChevronDown
                        size={12}
                        aria-hidden="true"
                        style={{ transform: expanded ? undefined : 'rotate(-90deg)' }}
                      />{' '}
                      Websites
                    </button>
                    {expanded && (
                      <div className="luremo-tree-item demo-directory">
                        <Folder size={12} aria-hidden="true" />
                        <span>docs-site</span>
                      </div>
                    )}
                  </div>
                  <div className="luremo-vault-hint">
                    <strong>IDE &amp; AI CLI Launchers</strong>
                    <span>VS Code · Cursor · Codex · Claude</span>
                  </div>
                </div>

                <div className="luremo-main-pane luremo-term-main">
                  <button
                    type="button"
                    className="luremo-tree-btn luremo-tree-item demo-mobile-group"
                    aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}
                  >
                    <ChevronDown
                      size={12}
                      aria-hidden="true"
                      style={{ transform: expanded ? undefined : 'rotate(-90deg)' }}
                    />{' '}
                    Projects / Websites
                    {expanded && <span> / docs-site</span>}
                  </button>
                  <div className="luremo-tabbar">
                    <div className="luremo-tabs">
                      <span className="luremo-tab is-active">
                        <SquareTerminal size={12} aria-hidden="true" />
                        <span>luremo-app · split</span>
                      </span>
                      <span className="luremo-tab">
                        <span>api-server</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      className="luremo-tabbar-pill demo-open-git"
                      onClick={() => setView('git')}
                    >
                      <GitBranch size={12} /> Git
                    </button>
                  </div>

                  <div className="luremo-term-split">
                    <div className="luremo-term-pane">
                      <div className="term-line">
                        <span className="term-prompt">PS luremo-app&gt;</span> bun run tauri dev
                      </div>
                      <div className="term-line is-muted">
                        VITE v6.2.0 ready in <span className="term-ok">214 ms</span>
                      </div>
                      <div className="term-line is-muted">
                        ➜ Entry: <span className="term-link">src/App.tsx:84</span>
                      </div>
                      <div className="term-line is-muted">Running `target/debug/luremo.exe`</div>
                      <div className="term-line is-ok">Finished `dev` profile in 4.18s</div>
                    </div>

                    <div className="luremo-term-pane">
                      <div className="term-line">
                        <span className="term-prompt">PS luremo-app&gt;</span> git status -sb
                      </div>
                      <div className="term-line is-muted">## main...origin/main</div>
                      <div className="term-line is-accent">
                        {' '}
                        M src/components/Pill/PillSurface.tsx
                      </div>
                      <div className="term-line is-accent"> M website/app/routes/home.tsx</div>
                      <div className="term-line">
                        <span className="term-prompt">PS luremo-app&gt;</span>{' '}
                        <span className="term-cursor" aria-hidden="true" />
                      </div>
                    </div>
                  </div>

                  <div className="luremo-snippets-bar">
                    <span className="snippet-label">Snippets</span>
                    <span className="snippet-chip">dev</span>
                    <span className="snippet-chip">build</span>
                    <span className="snippet-chip">cargo test</span>
                    <span className="snippet-chip">git status</span>
                    <span className="snippet-note">Local only</span>
                  </div>
                </div>
              </div>
            )}

            {view === 'git' && <GitPreview />}
            {view === 'ports' && <PortsPreview />}
            {view === 'screenshot' && (
              <div className="luremo-single-view">
                <div className="luremo-shot-header">
                  <div className="luremo-shot-tabs">
                    <button
                      type="button"
                      className={`luremo-shot-tab${!recording ? ' is-active' : ''}`}
                      aria-pressed={!recording}
                      onClick={() => setRecording(false)}
                    >
                      Screenshots
                    </button>
                    <button
                      type="button"
                      className={`luremo-shot-tab${recording ? ' is-active' : ''}`}
                      aria-pressed={recording}
                      onClick={() => setRecording(true)}
                    >
                      Screen Recorder
                    </button>
                  </div>
                  <span className="luremo-shot-hotkey">
                    {recording ? (
                      <Video size={12} aria-hidden="true" />
                    ) : (
                      <Camera size={12} aria-hidden="true" />
                    )}
                    <span>{recording ? 'Record region' : 'Capture region'}</span>
                    <kbd className="luremo-kbd">{recording ? 'Ctrl+Alt+R' : 'Ctrl+Alt+S'}</kbd>
                  </span>
                </div>

                {recording ? (
                  <RecorderPreview />
                ) : (
                  <div className="luremo-shot-grid">
                    <div className="luremo-shot-stage">
                      <div className="shot-selection-box">
                        <span className="shot-badge">
                          <Crosshair size={12} aria-hidden="true" />
                          <span>1280 × 720 · Window snap</span>
                        </span>
                        <div className="shot-toast-preview">
                          <span className="shot-toast-thumb">
                            <ImageIcon size={14} aria-hidden="true" />
                          </span>
                          <span className="shot-toast-meta">
                            <strong>screenshot_2026-12-29.png</strong>
                            <span>Saved to Pictures/Luremo</span>
                          </span>
                          <span className="shot-toast-actions" aria-hidden="true">
                            <span className="shot-toast-btn">
                              <Copy size={11} />
                              Copy
                            </span>
                            <span className="shot-toast-btn">
                              <Pin size={11} />
                              Pin
                            </span>
                            <span className="shot-toast-btn">
                              <Pencil size={11} />
                              Edit
                            </span>
                            <span className="shot-toast-btn">
                              <QrCode size={11} />
                              QR
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="luremo-shot-history">
                      <div className="shot-hist-card">
                        <div className="shot-hist-thumb is-one" aria-hidden="true" />
                        <span>hero-layout.png</span>
                      </div>
                      <div className="shot-hist-card">
                        <div className="shot-hist-thumb is-two" aria-hidden="true" />
                        <span>pill-obsidian.png</span>
                      </div>
                      <div className="shot-hist-card">
                        <div className="shot-hist-thumb is-three" aria-hidden="true" />
                        <span>qr-wifi-card.png</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {view === 'tools' && (
              <div className="luremo-split-view">
                <div className="luremo-sidebar">
                  <div className="luremo-sidebar-head">
                    <span>TOOLS HUB</span>
                  </div>
                  <div className="luremo-tree">
                    {['All', 'Images', 'PDF', 'Audio', 'Everyday', 'Developer'].map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={`luremo-tree-item luremo-tree-btn${toolCat === cat ? ' is-active' : ''}`}
                        onClick={() => setToolCat(cat)}
                      >
                        <span>{cat}</span>
                      </button>
                    ))}
                  </div>
                  <div className="luremo-vault-hint">
                    <strong>Drop any file here</strong>
                    <span>Zero cloud uploads</span>
                  </div>
                </div>

                <div className="luremo-main-pane luremo-tools-pane">
                  <div className="luremo-tools-head">
                    <strong>{toolCat === 'All' ? 'All offline tools' : toolCat}</strong>
                    <span className="luremo-tools-badge">Pure Rust · Local</span>
                  </div>
                  <div className="luremo-tools-grid">
                    {visibleTools.map((tool) => {
                      const Icon = tool.icon;
                      return (
                        <div key={tool.name} className="luremo-tool-card">
                          <div className="luremo-tool-card-top">
                            <span className="luremo-tool-icon" aria-hidden="true">
                              <Icon size={14} />
                            </span>
                            <span className="luremo-tool-formats">{tool.formats}</span>
                          </div>
                          <strong>{tool.name}</strong>
                          <p>{tool.summary}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {view === 'sync' && (
              <div className="luremo-single-view luremo-sync-view">
                <div className="sync-hero-card">
                  <div className="sync-hero-top">
                    <span className="sync-repo-badge">
                      <FolderGit2 size={15} aria-hidden="true" />
                      <span>your-user/luremo-sync</span>
                      <span className="sync-private-tag">
                        <Lock size={10} aria-hidden="true" />
                        Private
                      </span>
                    </span>
                    <span className="sync-state-ok">
                      <Check size={12} aria-hidden="true" />
                      Synced · main
                    </span>
                  </div>

                  <div className="sync-stats-row">
                    <div className="sync-stat-box">
                      <span>Conflict mode</span>
                      <strong>Ask on conflict</strong>
                    </div>
                    <div className="sync-stat-box">
                      <span>Auth storage</span>
                      <strong>OS Keychain (PAT)</strong>
                    </div>
                    <div className="sync-stat-box">
                      <span>Synced items</span>
                      <strong>Notes · Bookmarks · Prefs</strong>
                    </div>
                  </div>
                </div>

                <div className="sync-history-list">
                  <div className="sync-history-title">Recent backup history</div>
                  <div className="sync-commit-row">
                    <span className="sync-commit-dot" aria-hidden="true" />
                    <span className="sync-commit-msg">Update architecture.md and bookmarks</span>
                    <span className="sync-commit-time">2m ago</span>
                  </div>
                  <div className="sync-commit-row">
                    <span className="sync-commit-dot" aria-hidden="true" />
                    <span className="sync-commit-msg">Add tokyo-checklist.md</span>
                    <span className="sync-commit-time">1h ago</span>
                  </div>
                  <div className="sync-commit-row">
                    <span className="sync-commit-dot" aria-hidden="true" />
                    <span className="sync-commit-msg">Sync appearance preferences</span>
                    <span className="sync-commit-time">Yesterday</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 3. Bottom Status Bar (matching StatusBar.tsx) */}
        <div className="luremo-statusbar">
          <div className="luremo-status-left">
            <span className="luremo-status-mon">
              <Activity size={11} aria-hidden="true" className="luremo-status-mon-icon" />
              <span>
                CPU <strong>18%</strong>
              </span>
              <span className="luremo-hide-xs">
                GPU <strong>9%</strong>
              </span>
              <span>
                RAM <strong>42%</strong>
              </span>
              <span className="luremo-hide-sm">
                ↓ <strong>1.2M/s</strong> ↑ <strong>240K/s</strong>
              </span>
            </span>
            <span className="luremo-status-sep luremo-hide-sm" aria-hidden="true" />
            <span className="luremo-status-os luremo-hide-sm">
              <Monitor size={11} aria-hidden="true" />
              Windows
            </span>
            <span className="luremo-status-note luremo-hide-md">{statusNoteText}</span>
          </div>

          <button
            type="button"
            className="luremo-status-sync"
            onClick={() => setView('sync')}
            title="Preview GitHub Sync"
          >
            <Cloud size={11} aria-hidden="true" />
            <span>luremo-sync</span>
          </button>
        </div>
      </section>

      {/* Subtle caption listing interactive views */}
      <div className="hero-view-hints">
        {RIBBON_TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              className={`hero-hint-btn${view === tab.id ? ' is-active' : ''}`}
              aria-pressed={view === tab.id}
              onClick={() => setView(tab.id)}
            >
              <Icon size={13} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
