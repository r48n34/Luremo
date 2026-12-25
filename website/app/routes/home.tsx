import { useState } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import {
  ChevronDown,
  Download,
  FileText,
  Image as ImageIcon,
  Lock,
  Mic,
  Music,
  Plus,
  QrCode,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { Link } from 'react-router';
import {
  CtaWireframe,
  HeroAtmosphere,
  LandscapeBackdrop,
  TwilightMapBackdrop,
} from '~/components/Artwork';
import { GitHubMark } from '~/components/BrandMark';
import { HeroWorkspacePreview } from '~/components/HeroWorkspacePreview';
import { BUILT_IN_TOOLS, PILL_STYLES, SITE } from '~/data/luremo';

export function meta() {
  return [
    { title: 'Luremo | Your calm, fast desktop workspace' },
    {
      name: 'description',
      content:
        'One lightweight offline desktop app for markdown notes, screenshots, PDF and media tools, live PC stats, a floating Desktop Pill, and optional private GitHub backup.',
    },
  ];
}

const TOOL_TILES = [
  { id: 'pdf-studio', label: 'PDF Studio', icon: FileText },
  { id: 'image-editor', label: 'Image Editor', icon: ImageIcon },
  { id: 'qr-studio', label: 'QR Studio', icon: QrCode },
  { id: 'audio-extractor', label: 'Audio Extractor', icon: Music },
  { id: 'sound-recorder', label: 'Sound Recorder', icon: Mic },
  { id: 'quick-utilities', label: 'Quick Utilities', icon: Wrench },
] as const;

export default function HomePage() {
  const [selectedPillId, setSelectedPillId] = useState(PILL_STYLES[0].id);
  const [activeToolId, setActiveToolId] = useState<string>(BUILT_IN_TOOLS[2].id);

  const selectedPill = PILL_STYLES.find((p) => p.id === selectedPillId) ?? PILL_STYLES[0];
  const selectedTool = BUILT_IN_TOOLS.find((t) => t.id === activeToolId) ?? BUILT_IN_TOOLS[0];

  return (
    <div className="home-flow">
      {/* 1. Hero (centered obsidian stage + dual actions + floating app window) */}
      <section className="hero-section">
        <div className="section-container hero-content">
          <h1 className="hero-title">
            Your calm, fast
            <br />
            desktop workspace
          </h1>
          <p className="hero-subtitle">
            Notes, screenshots, offline PDF and media tools, and a floating Desktop Pill in one
            lightweight window.
          </p>
          <div className="hero-actions">
            <Link to="/download" className="btn-primary">
              <Download size={16} aria-hidden="true" />
              <span>Download</span>
            </Link>
            <a href={SITE.githubUrl} target="_blank" rel="noreferrer" className="btn-secondary">
              <GitHubMark size={16} />
              <span>View on GitHub</span>
            </a>
          </div>
        </div>

        <div className="hero-stage-outer">
          <HeroAtmosphere />
          <div className="section-container hero-stage-inner">
            <HeroWorkspacePreview />
          </div>
        </div>
      </section>

      {/* 2. Two-column split bento with hairline vertical divider */}
      <section id="features" className="section-container section-band">
        <div className="split-bento">
          <article className="split-bento-pane">
            <div className="bento-visual-box">
              <div className="mock-note-card">
                <div className="mock-note-author">
                  <FileText size={15} aria-hidden="true" />
                  <span>Quick Scratchpad</span>
                </div>
                <p className="mock-note-bubble">
                  Linked <span className="text-accent-link">[[roadmap-notes]]</span> and auto-saved
                  straight to your local vault.
                </p>
              </div>
            </div>
            <div className="bento-copy">
              <h2 className="bento-heading">Notes and scratchpad</h2>
              <p className="bento-text">
                Plain markdown files saved on your computer with Edit, Split, and Preview views,
                wikilinks, and a global floating scratchpad.
              </p>
            </div>
          </article>

          <article className="split-bento-pane">
            <div className="bento-visual-box">
              <div className="mock-stack-card">
                <div className="mock-stack-header">
                  <Sparkles size={14} aria-hidden="true" />
                  <span>Local Tools</span>
                </div>
                <div className="mock-stack-body">
                  <div className="mock-stack-row">
                    <span className="mock-tool-glyph">
                      <ImageIcon size={16} aria-hidden="true" />
                    </span>
                    <div className="mock-stack-row-text">
                      <span className="mock-row-title">Image Editor</span>
                      <span className="mock-row-sub">Crop, annotate, blur, export</span>
                    </div>
                    <Link to="/tools" className="mock-row-action" aria-label="Explore Image Editor">
                      <Plus size={15} aria-hidden="true" />
                    </Link>
                  </div>

                  <div className="mock-stack-divider" />

                  <div className="mock-stack-row">
                    <span className="mock-tool-glyph">
                      <FileText size={16} aria-hidden="true" />
                    </span>
                    <div className="mock-stack-row-text">
                      <span className="mock-row-title">PDF Studio</span>
                      <span className="mock-row-sub">Merge, split, rotate, optimize</span>
                    </div>
                    <Link to="/tools" className="mock-row-action" aria-label="Explore PDF Studio">
                      <Plus size={15} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
                <div className="prism-edge-glow" aria-hidden="true" />
              </div>
            </div>
            <div className="bento-copy">
              <h2 className="bento-heading">Offline media and PDF tools</h2>
              <p className="bento-text">
                Convert images, edit PDFs, generate QR codes, and extract audio directly on your PC
                with zero uploads or extra installs.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* 3. Asymmetric painterly feature showcase */}
      <section className="section-container section-band">
        <h2 className="section-heading">Built for calm everyday focus</h2>

        <div className="asymmetric-grid">
          <article className="asymmetric-item">
            <div className="art-tile art-tile-wide">
              <LandscapeBackdrop />
              <div className="art-tile-overlay">
                <div
                  className="floating-pill-demo"
                  style={{
                    background: selectedPill.bg,
                    borderColor: selectedPill.border,
                    color: selectedPill.text,
                  }}
                >
                  <span className="pill-demo-readout">
                    <strong>17:20</strong>
                    <span style={{ color: selectedPill.muted }}>CPU 12%</span>
                    <span style={{ color: selectedPill.muted }}>RAM 41%</span>
                  </span>
                  <Menu shadow="md" width={180} position="bottom-start" offset={8} withinPortal>
                    <Menu.Target>
                      <UnstyledButton
                        type="button"
                        className="pill-style-trigger"
                        style={{ color: selectedPill.text }}
                      >
                        <SlidersHorizontal size={13} aria-hidden="true" />
                        <span>{selectedPill.label}</span>
                        <ChevronDown size={13} aria-hidden="true" />
                      </UnstyledButton>
                    </Menu.Target>
                    <Menu.Dropdown
                      style={{
                        backgroundColor: '#121217',
                        borderColor: 'rgba(255,255,255,0.12)',
                      }}
                    >
                      {PILL_STYLES.map((styleOpt) => (
                        <Menu.Item
                          key={styleOpt.id}
                          onClick={() => setSelectedPillId(styleOpt.id)}
                          style={{
                            color: styleOpt.id === selectedPillId ? '#8ea8ff' : '#e4e4e9',
                            fontSize: '0.875rem',
                          }}
                        >
                          {styleOpt.label}
                        </Menu.Item>
                      ))}
                    </Menu.Dropdown>
                  </Menu>
                </div>
              </div>
            </div>

            <div className="asymmetric-caption">
              <h3 className="asymmetric-title">Floating Desktop Pill</h3>
              <p className="asymmetric-desc">
                Keep clock, weather, live PC stats, AI usage, and media controls docked anywhere in
                16 styles and 6 shapes.
              </p>
            </div>
          </article>

          <article className="asymmetric-item">
            <div className="art-tile art-tile-narrow">
              <TwilightMapBackdrop />
            </div>

            <div className="asymmetric-caption">
              <h3 className="asymmetric-title">Private GitHub backup</h3>
              <p className="asymmetric-desc">
                Optionally sync notes, bookmarks, and preferences to a private repository on your
                own GitHub account.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* 4. Staircase integration / tools block */}
      <section id="privacy" className="section-container section-band">
        <div className="staircase-card">
          <div className="staircase-copy">
            <h2 className="section-heading">Seven tools, zero uploads</h2>
            <p className="staircase-desc">
              {selectedTool.name}: {selectedTool.summary} Everything runs locally, and sensitive
              items like Clipboard History and terminal snippets stay on your machine.
            </p>
            <div className="staircase-links">
              <Link to="/tools" className="text-link-action">
                Explore all built-in tools
              </Link>
              <span className="privacy-note-inline">
                <Lock size={14} aria-hidden="true" />
                <span>Keys stored in Windows Credential Manager or macOS Keychain</span>
              </span>
            </div>
          </div>

          <fieldset className="staircase-grid">
            <legend className="visually-hidden">Built-in local tools</legend>
            <div className="stair-spacer" aria-hidden="true" />
            <div className="stair-spacer" aria-hidden="true" />
            <button
              type="button"
              className={`stair-tile${activeToolId === TOOL_TILES[0].id ? ' is-selected' : ''}`}
              onClick={() => setActiveToolId(TOOL_TILES[0].id)}
              aria-pressed={activeToolId === TOOL_TILES[0].id}
            >
              <FileText size={20} aria-hidden="true" />
              <span>PDF</span>
            </button>

            <div className="stair-spacer" aria-hidden="true" />
            <button
              type="button"
              className={`stair-tile${activeToolId === TOOL_TILES[1].id ? ' is-selected' : ''}`}
              onClick={() => setActiveToolId(TOOL_TILES[1].id)}
              aria-pressed={activeToolId === TOOL_TILES[1].id}
            >
              <ImageIcon size={20} aria-hidden="true" />
              <span>Image</span>
            </button>
            <button
              type="button"
              className={`stair-tile${activeToolId === TOOL_TILES[2].id ? ' is-selected' : ''}`}
              onClick={() => setActiveToolId(TOOL_TILES[2].id)}
              aria-pressed={activeToolId === TOOL_TILES[2].id}
            >
              <QrCode size={20} aria-hidden="true" />
              <span>QR</span>
            </button>

            <button
              type="button"
              className={`stair-tile${activeToolId === TOOL_TILES[3].id ? ' is-selected' : ''}`}
              onClick={() => setActiveToolId(TOOL_TILES[3].id)}
              aria-pressed={activeToolId === TOOL_TILES[3].id}
            >
              <Music size={20} aria-hidden="true" />
              <span>Audio</span>
            </button>
            <a
              href={SITE.githubUrl}
              target="_blank"
              rel="noreferrer"
              className="stair-tile stair-tile-wide"
            >
              <GitHubMark size={20} />
              <span>GitHub Sync</span>
            </a>
          </fieldset>
        </div>
      </section>

      {/* 5. Bottom wireframe CTA card */}
      <section className="section-container section-band cta-band">
        <div className="cta-card">
          <div className="cta-copy">
            <h2 className="section-heading">Calm, fast, and yours</h2>
            <p className="cta-desc">
              Download Luremo for Windows or macOS, or inspect and build the source code yourself on
              GitHub.
            </p>
            <Link to="/download" className="btn-primary">
              Download Luremo
            </Link>
          </div>
          <CtaWireframe />
        </div>
      </section>
    </div>
  );
}
