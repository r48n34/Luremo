import { useState } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import {
  Check,
  ChevronDown,
  FileText,
  FolderGit2,
  HardDrive,
  Lock,
  Music2,
  Pin,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  SquareTerminal,
} from 'lucide-react';
import { PILL_SHAPES, PILL_STYLES, type PillShapeId } from '~/data/luremo';

export function NotesBentoVisual() {
  return (
    <div className="visual-notes-scene">
      <div className="mini-app-frame mini-notes-frame">
        <div className="mini-tab-row">
          <span className="mini-tab is-active">
            <FileText size={11} aria-hidden="true" />
            <span>architecture.md</span>
          </span>
          <span className="mini-mode-pills" aria-hidden="true">
            <span>Edit</span>
            <span className="is-on">Split</span>
            <span>Preview</span>
          </span>
        </div>

        <div className="mini-notes-split">
          <div className="mini-md-col">
            <div className="mini-md-h"># Desktop Pill</div>
            <div>
              Linked <span className="mini-wiki">[[pill-styles]]</span>
            </div>
            <div className="mini-md-muted">- [x] Dock to taskbar</div>
            <div className="mini-md-muted">- [ ] Sync to GitHub</div>
          </div>
          <div className="mini-preview-col">
            <div className="mini-preview-h">Desktop Pill</div>
            <div className="mini-check is-done">
              <span className="mdp-box">
                <Check size={8} strokeWidth={3} aria-hidden="true" />
              </span>
              <span>Dock to taskbar</span>
            </div>
            <div className="mini-check">
              <span className="mdp-box" aria-hidden="true" />
              <span>Sync to GitHub</span>
            </div>
          </div>
        </div>
      </div>

      {/* Overlapping Quick Scratchpad (matching ScratchpadWindow.tsx) */}
      <div className="mini-scratchpad-card">
        <div className="mini-scratch-head">
          <span className="mini-scratch-title">
            <Pin size={11} aria-hidden="true" />
            <span>Quick Scratchpad</span>
          </span>
          <kbd className="luremo-kbd">Ctrl+Shift+Space</kbd>
        </div>
        <p className="mini-scratch-text">
          Live draft sync across windows · Export PDF, TXT, or DOCX.
        </p>
      </div>
    </div>
  );
}

export function DevWorkspaceBentoVisual() {
  return (
    <div className="visual-dev-scene">
      <div className="mini-app-frame mini-code-frame">
        <div className="mini-tab-row">
          <span className="mini-tab is-active">src/App.tsx</span>
          <span className="mini-tab">pill.css</span>
          <span className="mini-code-meta">Split · Outline</span>
        </div>

        <div className="mini-code-body">
          <div className="mini-file-tree" aria-hidden="true">
            <span className="is-active">App.tsx</span>
            <span>TopBar.tsx</span>
            <span>PillSurface.tsx</span>
            <span>SyncPanel.tsx</span>
          </div>
          <div className="mini-code-lines" aria-hidden="true">
            <div>
              <span className="ln">41</span>
              <span className="kw">export function</span> App() {'{'}
            </div>
            <div>
              <span className="ln">42</span>
              {'  '}
              <span className="kw">const</span> [view, setView] = useState(
              <span className="str">&apos;notes&apos;</span>);
            </div>
            <div>
              <span className="ln">43</span>
              {'  '}
              <span className="kw">return</span> &lt;<span className="tag">ActivityRibbon</span>{' '}
              /&gt;;
            </div>
            <div>
              <span className="ln">44</span>
              {'}'}
            </div>
          </div>
        </div>

        <div className="mini-integrated-term">
          <div className="mini-term-head">
            <SquareTerminal size={11} aria-hidden="true" />
            <span>Integrated Terminal</span>
            <span className="mini-snippet-row" aria-hidden="true">
              <span>dev</span>
              <span>build</span>
              <span>test</span>
            </span>
          </div>
          <div className="mini-term-out">
            <span className="term-prompt">$</span> bun run tauri dev ·{' '}
            <span className="term-link">src/main.tsx:42</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DesktopPillShowcase() {
  const [selectedPillId, setSelectedPillId] = useState(PILL_STYLES[0].id);
  const [selectedShape, setSelectedShape] = useState<PillShapeId>('capsule');

  const style = PILL_STYLES.find((p) => p.id === selectedPillId) ?? PILL_STYLES[0];

  return (
    <div className="pill-showcase-stage">
      <div className="pill-showcase-controls">
        <Menu shadow="md" width={248} position="bottom-start" offset={6} withinPortal>
          <Menu.Target>
            <UnstyledButton type="button" className="pill-control-btn">
              <SlidersHorizontal size={13} aria-hidden="true" />
              <span>{style.label}</span>
              <ChevronDown size={13} aria-hidden="true" />
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown className="pill-menu-dropdown">
            {PILL_STYLES.map((opt) => (
              <Menu.Item
                key={opt.id}
                onClick={() => setSelectedPillId(opt.id)}
                className={`pill-menu-item${opt.id === selectedPillId ? ' is-selected' : ''}`}
              >
                <span className="pill-menu-option">
                  <span>{opt.label}</span>
                  <span className="pill-menu-option-desc">{opt.description}</span>
                </span>
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>

        <fieldset className="pill-shape-tabs">
          <legend className="visually-hidden">Desktop Pill shape</legend>
          {PILL_SHAPES.map((shape) => (
            <button
              key={shape.id}
              type="button"
              className={`pill-shape-btn${selectedShape === shape.id ? ' is-active' : ''}`}
              aria-pressed={selectedShape === shape.id}
              onClick={() => setSelectedShape(shape.id)}
            >
              {shape.label}
            </button>
          ))}
        </fieldset>
      </div>

      {/* Hover quick card preview (matching PillHoverCarousel.tsx) */}
      <div
        className="pill-hover-card"
        style={{
          background: style.bg,
          borderColor: style.border,
          color: style.text,
        }}
      >
        <div className="pill-hover-media">
          <span
            className="pill-hover-art"
            style={{ background: `linear-gradient(135deg, ${style.accent}44, transparent)` }}
            aria-hidden="true"
          >
            <Music2 size={13} style={{ color: style.accent }} />
          </span>
          <span className="pill-hover-track">
            <strong>Sunday Morning</strong>
            <span style={{ color: style.muted }}>Now Playing · Spotify</span>
          </span>
        </div>
        <div className="pill-hover-divider" style={{ backgroundColor: style.divider }} />
        <div className="pill-hover-top-apps">
          <div className="pill-hover-top-row">
            <span className="pill-hover-top-label">
              <span style={{ color: style.cpu }}>CPU</span>
              <span>Chrome</span>
            </span>
            <span style={{ color: style.muted }}>18.4%</span>
          </div>
          <div className="pill-hover-top-row">
            <span className="pill-hover-top-label">
              <span style={{ color: style.ram }}>RAM</span>
              <span>Code</span>
            </span>
            <span style={{ color: style.muted }}>2.6 GiB</span>
          </div>
        </div>
        <div className="pill-hover-divider" style={{ backgroundColor: style.divider }} />
        <div className="pill-hover-pins">
          <span className="pill-pin-chip" style={{ borderColor: style.divider }}>
            <FileText size={10} aria-hidden="true" />
            <span>Sprint Notes.md</span>
          </span>
          <span className="pill-pin-chip" style={{ borderColor: style.divider }}>
            <RefreshCw size={10} aria-hidden="true" />
            <span>Synced</span>
          </span>
        </div>
      </div>

      {/* Real PillSurface replica (matching PillSurface.tsx & pill.css) */}
      <div
        className={`real-pill-bar is-shape-${selectedShape}`}
        style={
          selectedShape === 'split'
            ? { color: style.text }
            : {
                background: style.bg,
                borderColor: style.border,
                color: style.text,
              }
        }
      >
        {selectedShape !== 'split' && (
          <span
            className="rp-status-dot"
            style={{ backgroundColor: style.accent }}
            aria-hidden="true"
          />
        )}
        <span
          className="rp-segment rp-clock-seg"
          style={
            selectedShape === 'split'
              ? { background: style.bg, borderColor: style.border }
              : undefined
          }
        >
          <strong className="rp-clock">13:45</strong>
        </span>

        {selectedShape !== 'split' && (
          <span className="rp-div" style={{ backgroundColor: style.divider }} aria-hidden="true" />
        )}

        <span
          className="rp-segment rp-media-seg"
          style={
            selectedShape === 'split'
              ? { background: style.bg, borderColor: style.border }
              : undefined
          }
        >
          <span className="rp-eq" aria-hidden="true">
            <span style={{ background: style.accent, height: '48%' }} />
            <span style={{ background: style.accent, height: '90%' }} />
            <span style={{ background: style.accent, height: '62%' }} />
          </span>
          <span className="rp-song">Sunday</span>
        </span>

        {selectedShape !== 'split' && (
          <span className="rp-div" style={{ backgroundColor: style.divider }} aria-hidden="true" />
        )}

        {/* Stacked CPU / GPU pair */}
        <span
          className="rp-segment rp-stack"
          style={
            selectedShape === 'split'
              ? { background: style.bg, borderColor: style.border }
              : undefined
          }
        >
          <span className="rp-metric">
            <span className="rp-lbl" style={{ color: style.cpu }}>
              CPU
            </span>
            <span className="rp-val">18%</span>
            <span className="rp-bar-track" style={{ background: style.meterTrack }}>
              <span className="rp-bar-fill" style={{ width: '18%', background: style.cpu }} />
            </span>
          </span>
          <span className="rp-metric">
            <span className="rp-lbl" style={{ color: style.gpu }}>
              GPU
            </span>
            <span className="rp-val">9%</span>
            <span className="rp-bar-track" style={{ background: style.meterTrack }}>
              <span className="rp-bar-fill" style={{ width: '9%', background: style.gpu }} />
            </span>
          </span>
        </span>

        {/* Stacked RAM / Upload pair */}
        <span
          className="rp-segment rp-stack"
          style={
            selectedShape === 'split'
              ? { background: style.bg, borderColor: style.border }
              : undefined
          }
        >
          <span className="rp-metric">
            <span className="rp-lbl" style={{ color: style.ram }}>
              RAM
            </span>
            <span className="rp-val">42%</span>
            <span className="rp-bar-track" style={{ background: style.meterTrack }}>
              <span className="rp-bar-fill" style={{ width: '42%', background: style.ram }} />
            </span>
          </span>
          <span className="rp-metric">
            <span className="rp-lbl" style={{ color: style.net }}>
              ↑
            </span>
            <span className="rp-val">240K/s</span>
          </span>
        </span>

        {/* Download block */}
        <span
          className="rp-segment rp-down"
          style={
            selectedShape === 'split'
              ? { background: style.bg, borderColor: style.border }
              : undefined
          }
        >
          <span className="rp-lbl" style={{ color: style.net }}>
            Download
          </span>
          <strong className="rp-val-lg">1.2 MB/s</strong>
        </span>
      </div>

      {/* Subtle simulated Windows taskbar edge */}
      <div className="pill-taskbar-edge" aria-hidden="true">
        <span>3 UI designs · 6 shapes · 7 animations · Top CPU &amp; RAM apps</span>
      </div>
    </div>
  );
}

export function GitHubSyncVisual() {
  return (
    <div className="sync-visual-stage">
      <div className="sync-visual-card">
        <div className="sync-vis-top">
          <span className="sync-repo-badge">
            <FolderGit2 size={14} aria-hidden="true" />
            <span>user/luremo-sync</span>
          </span>
          <span className="sync-state-ok">
            <Check size={11} aria-hidden="true" />
            Synced
          </span>
        </div>

        <div className="sync-flow-nodes">
          <div className="sync-flow-node">
            <span className="sync-node-icon" aria-hidden="true">
              <HardDrive size={14} />
            </span>
            <div>
              <strong>Local Vault</strong>
              <span>Plain .md files on disk</span>
            </div>
          </div>

          <div className="sync-flow-connector" aria-hidden="true">
            <span className="sync-connector-line" />
            <RefreshCw size={12} />
            <span className="sync-connector-line" />
          </div>

          <div className="sync-flow-node is-accent">
            <span className="sync-node-icon" aria-hidden="true">
              <Lock size={14} />
            </span>
            <div>
              <strong>Private GitHub Repo</strong>
              <span>Branch main · 1-click setup</span>
            </div>
          </div>
        </div>

        <div className="sync-vis-badges">
          <span className="sync-vis-chip">
            <ShieldCheck size={12} aria-hidden="true" />
            <span>Per-OS desktop prefs</span>
          </span>
          <span className="sync-vis-chip">
            <Lock size={12} aria-hidden="true" />
            <span>PAT in OS Keychain</span>
          </span>
        </div>
      </div>
    </div>
  );
}
