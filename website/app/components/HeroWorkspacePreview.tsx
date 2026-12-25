import { useState } from 'react';
import { SegmentedControl } from '@mantine/core';
import { ArrowUp, Camera, FileText, FolderOpen, Search, Terminal } from 'lucide-react';
import { BrandMark } from './BrandMark';

type PreviewTab = 'notes' | 'terminal' | 'capture';

export function HeroWorkspacePreview() {
  const [tab, setTab] = useState<PreviewTab>('notes');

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
              { label: 'Notes', value: 'notes' },
              { label: 'Terminal', value: 'terminal' },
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
          <p className="hero-window-subtitle">Notes, terminal, code, capture, and system pills</p>

          {tab === 'notes' && (
            <div className="preview-stage">
              <div className="preview-note-sheet">
                <p className="preview-note-heading">architecture.md</p>
                <p className="preview-note-line">
                  Connected <span className="preview-wikilink">[[terminal-profiles]]</span> and{' '}
                  <span className="preview-wikilink">[[desktop-pill]]</span> inside a local folder.
                </p>
                <p className="preview-note-line">
                  Auto-saved as plain markdown and synced to your private GitHub repository.
                </p>
              </div>
              <div className="preview-note-meta">
                <span>Edit, Split, Preview</span>
                <span>GitHub synced</span>
                <span>Ctrl+Shift+Space scratchpad</span>
              </div>
            </div>
          )}

          {tab === 'terminal' && (
            <div className="preview-stage">
              <div className="preview-results">
                <div className="preview-result-row is-highlighted">
                  <Terminal size={15} aria-hidden="true" />
                  <span>bun run tauri dev</span>
                  <span className="preview-row-meta">Split pane</span>
                </div>
                <div className="preview-result-row">
                  <FolderOpen size={15} aria-hidden="true" />
                  <span>src/components/Workspace.tsx:84</span>
                  <span className="preview-row-meta">Code Editor</span>
                </div>
                <div className="preview-result-row">
                  <FileText size={15} aria-hidden="true" />
                  <span>Quick snippets and AI CLIs</span>
                  <span className="preview-row-meta">Local only</span>
                </div>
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
                <span>Annotate or blur</span>
              </div>
            </div>
          )}

          <div className="hero-window-input" aria-hidden="true">
            <Search size={15} className="hero-input-icon" />
            <span className="hero-input-placeholder">Search #notes, @files, or !commands</span>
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
