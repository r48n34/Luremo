import { useState } from 'react';
import { SegmentedControl } from '@mantine/core';
import { ArrowUp, Camera, FileText, FolderOpen, Search, Terminal } from 'lucide-react';
import { BrandMark } from './BrandMark';

type PreviewTab = 'search' | 'notes' | 'capture';

export function HeroWorkspacePreview() {
  const [tab, setTab] = useState<PreviewTab>('search');

  return (
    <div className="hero-window-wrap">
      <div className="hero-window">
        <div className="hero-window-top">
          <div className="window-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <SegmentedControl
            size="xs"
            withItemsBorders={false}
            value={tab}
            onChange={(value) => setTab(value as PreviewTab)}
            data={[
              { label: 'Quick Search', value: 'search' },
              { label: 'Notes', value: 'notes' },
              { label: 'Capture', value: 'capture' },
            ]}
            className="window-segmented"
            aria-label="Preview Luremo workspace views"
          />
        </div>

        <div className="hero-window-body">
          <div className="hero-window-brand">
            <BrandMark size={24} />
            <span className="hero-window-title">Luremo</span>
          </div>
          <p className="hero-window-subtitle">Your calm desktop workspace, ready offline</p>

          {tab === 'search' && (
            <div className="preview-stage">
              <div className="preview-bubble-user">
                <span className="preview-code">#release-checklist</span>
                <span>Find notes, tools, or commands in one keystroke.</span>
              </div>
              <div className="preview-results">
                <div className="preview-result-row is-highlighted">
                  <FileText size={15} aria-hidden="true" />
                  <span>release-checklist.md</span>
                  <span className="preview-row-meta">Notes Vault</span>
                </div>
                <div className="preview-result-row">
                  <FolderOpen size={15} aria-hidden="true" />
                  <span>PDF Studio: Merge &amp; Split</span>
                  <span className="preview-row-meta">Offline tool</span>
                </div>
                <div className="preview-result-row">
                  <Terminal size={15} aria-hidden="true" />
                  <span>Open code editor</span>
                  <span className="preview-row-meta">Command</span>
                </div>
              </div>
            </div>
          )}

          {tab === 'notes' && (
            <div className="preview-stage">
              <div className="preview-note-sheet">
                <p className="preview-note-heading">Weekly plan.md</p>
                <p className="preview-note-line">
                  Draft release notes and link{' '}
                  <span className="preview-wikilink">[[desktop-pill]]</span> styles before Friday.
                </p>
                <p className="preview-note-line">
                  Saved as plain markdown inside your own folder. Auto-saves while you type.
                </p>
              </div>
              <div className="preview-note-meta">
                <span>Split view</span>
                <span>Local disk</span>
                <span>Ctrl+Shift+Space scratchpad</span>
              </div>
            </div>
          )}

          {tab === 'capture' && (
            <div className="preview-stage">
              <div className="preview-capture-frame">
                <div className="preview-capture-selection">
                  <Camera size={16} aria-hidden="true" />
                  <span>Region selected with magnifier</span>
                </div>
              </div>
              <div className="preview-note-meta">
                <span>Copy image</span>
                <span>Pin on screen</span>
                <span>Scan QR code</span>
              </div>
            </div>
          )}

          <div className="hero-window-input" aria-hidden="true">
            <Search size={15} className="hero-input-icon" />
            <span className="hero-input-placeholder">Jump to notes, tools, or commands</span>
            <kbd className="hero-kbd">Ctrl+K</kbd>
            <span className="hero-send-circle">
              <ArrowUp size={14} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
