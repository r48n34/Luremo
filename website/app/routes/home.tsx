import { useState } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import {
  Camera,
  ChevronDown,
  Code2,
  Download,
  FileText,
  Lock,
  Plus,
  SlidersHorizontal,
  Terminal,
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
import { FeatureComparison } from '~/components/FeatureComparison';
import { HeroWorkspacePreview } from '~/components/HeroWorkspacePreview';
import { PILL_STYLES, SITE } from '~/data/luremo';

export function meta() {
  return [
    { title: 'Luremo | Your calm, fast desktop workspace' },
    {
      name: 'description',
      content:
        'Obsidian-like markdown notes synced to private GitHub, multi-pane quick terminals, a built-in code editor, region screenshots, and floating system pills in one lightweight desktop app.',
    },
  ];
}

const CORE_HIGHLIGHTS = [
  {
    id: 'screenshots',
    label: 'Capture',
    title: 'Screenshots',
    description:
      'Press Ctrl+Alt+S to capture any screen region with a pixel magnifier and window snapping. Pop-up toast to copy, pin on screen, annotate, blur sensitive text, or browse your capture history.',
  },
  {
    id: 'code-editor',
    label: 'Editor',
    title: 'Built-in code editor',
    description:
      'Open any project folder or scratch tab with horizontal/vertical split panes, file tree, project-wide search, symbol outline, find-and-replace, and an integrated terminal.',
  },
  {
    id: 'terminals',
    label: 'Terminal',
    title: 'Quick terminals',
    description:
      'Multi-pane terminal sessions organized into custom groups with clickable file:line links, local command snippets, and one-click launchers for IDEs and AI coding CLIs.',
  },
  {
    id: 'extras',
    label: 'Extras',
    title: 'Additional offline tools',
    description:
      'Beyond the core workspace, Luremo also packs PDF Studio, File Converter, Image Editor, QR Studio, Audio Extractor, Sound Recorder, Clipboard History, Bookmarks, and 22 themes.',
  },
] as const;

export default function HomePage() {
  const [selectedPillId, setSelectedPillId] = useState(PILL_STYLES[0].id);
  const [activeHighlightId, setActiveHighlightId] = useState<string>(CORE_HIGHLIGHTS[0].id);

  const selectedPill = PILL_STYLES.find((p) => p.id === selectedPillId) ?? PILL_STYLES[0];
  const selectedHighlight =
    CORE_HIGHLIGHTS.find((h) => h.id === activeHighlightId) ?? CORE_HIGHLIGHTS[0];

  return (
    <div className="home-flow">
      {/* 1. Hero (centered stage + dual actions + floating app window) */}
      <section className="hero-section">
        <div className="section-container hero-content">
          <h1 className="hero-title">
            Your calm, fast
            <br />
            developer workspace
          </h1>
          <p className="hero-subtitle">
            Obsidian-like notes synced with GitHub, quick terminals, a built-in code editor,
            screenshots, and floating system pills.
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
                  <span>Notes Vault + GitHub Sync</span>
                </div>
                <p className="mock-note-bubble">
                  Linked <span className="text-accent-link">[[system-pills]]</span> and synced
                  straight to your private GitHub repository.
                </p>
              </div>
            </div>
            <div className="bento-copy">
              <h2 className="bento-heading">Obsidian-like notes with GitHub</h2>
              <p className="bento-text">
                Plain local markdown files with wikilinks, Edit/Split/Preview views, floating note
                tabs, a global Quick Scratchpad, and private GitHub backup with conflict safety.
              </p>
            </div>
          </article>

          <article className="split-bento-pane">
            <div className="bento-visual-box">
              <div className="mock-stack-card">
                <div className="mock-stack-header">
                  <Terminal size={14} aria-hidden="true" />
                  <span>Dev Workspace</span>
                </div>
                <div className="mock-stack-body">
                  <div className="mock-stack-row">
                    <span className="mock-tool-glyph">
                      <Terminal size={16} aria-hidden="true" />
                    </span>
                    <div className="mock-stack-row-text">
                      <span className="mock-row-title">Quick Terminals</span>
                      <span className="mock-row-sub">Multi-pane groups &amp; snippets</span>
                    </div>
                    <Link
                      to="/download"
                      className="mock-row-action"
                      aria-label="Download Luremo for Quick Terminals"
                    >
                      <Plus size={15} aria-hidden="true" />
                    </Link>
                  </div>

                  <div className="mock-stack-divider" />

                  <div className="mock-stack-row">
                    <span className="mock-tool-glyph">
                      <Code2 size={16} aria-hidden="true" />
                    </span>
                    <div className="mock-stack-row-text">
                      <span className="mock-row-title">Code Editor</span>
                      <span className="mock-row-sub">Split view, search &amp; shell</span>
                    </div>
                    <Link
                      to="/download"
                      className="mock-row-action"
                      aria-label="Download Luremo for Code Editor"
                    >
                      <Plus size={15} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
                <div className="prism-edge-glow" aria-hidden="true" />
              </div>
            </div>
            <div className="bento-copy">
              <h2 className="bento-heading">Quick terminal and code editor</h2>
              <p className="bento-text">
                Jump between notes and multi-pane terminals with Ctrl+`, edit local folders in split
                panes, and keep scratch tabs one keystroke away.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* 3. Feature and pricing comparison */}
      <FeatureComparison />

      {/* 4. Asymmetric feature pair */}
      <section id="sync" className="section-container section-band">
        <h2 className="section-heading">Built for speed and quiet focus</h2>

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
                    <Menu.Dropdown className="pill-menu-dropdown">
                      {PILL_STYLES.map((styleOpt) => (
                        <Menu.Item
                          key={styleOpt.id}
                          onClick={() => setSelectedPillId(styleOpt.id)}
                          className={`pill-menu-item${styleOpt.id === selectedPillId ? ' is-selected' : ''}`}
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
              <h3 className="asymmetric-title">Floating system pills</h3>
              <p className="asymmetric-desc">
                Dock live CPU, GPU, memory, network speed, clock, weather, AI usage, and Now Playing
                lyrics anywhere on screen in 16 styles and 6 shapes.
              </p>
            </div>
          </article>

          <article className="asymmetric-item">
            <div className="art-tile art-tile-narrow">
              <TwilightMapBackdrop />
            </div>

            <div className="asymmetric-caption">
              <h3 className="asymmetric-title">Private GitHub sync</h3>
              <p className="asymmetric-desc">
                Back up and sync your markdown vault, bookmarks, and preferences directly to your
                own private GitHub repository with conflict prompts.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* 5. Staircase core capabilities + extras block */}
      <section className="section-container section-band">
        <div className="staircase-card">
          <div className="staircase-copy">
            <h2 className="section-heading">Capture fast, keep extras handy</h2>
            <p className="staircase-desc">
              <strong>{selectedHighlight.title}:</strong> {selectedHighlight.description}
            </p>
            <div className="staircase-links">
              <Link to="/tools" className="text-link-action">
                See additional built-in tools &amp; shortcuts
              </Link>
              <span className="privacy-note-inline">
                <Lock size={14} aria-hidden="true" />
                <span>Tokens and API keys stay in your OS credential store</span>
              </span>
            </div>
          </div>

          <fieldset className="staircase-grid">
            <legend className="visually-hidden">Core features and extras</legend>
            <div className="stair-spacer" aria-hidden="true" />
            <div className="stair-spacer" aria-hidden="true" />
            <button
              type="button"
              className={`stair-tile${activeHighlightId === 'screenshots' ? ' is-selected' : ''}`}
              onClick={() => setActiveHighlightId('screenshots')}
              aria-pressed={activeHighlightId === 'screenshots'}
            >
              <Camera size={20} aria-hidden="true" />
              <span>Capture</span>
            </button>

            <div className="stair-spacer" aria-hidden="true" />
            <button
              type="button"
              className={`stair-tile${activeHighlightId === 'code-editor' ? ' is-selected' : ''}`}
              onClick={() => setActiveHighlightId('code-editor')}
              aria-pressed={activeHighlightId === 'code-editor'}
            >
              <Code2 size={20} aria-hidden="true" />
              <span>Editor</span>
            </button>
            <button
              type="button"
              className={`stair-tile${activeHighlightId === 'terminals' ? ' is-selected' : ''}`}
              onClick={() => setActiveHighlightId('terminals')}
              aria-pressed={activeHighlightId === 'terminals'}
            >
              <Terminal size={20} aria-hidden="true" />
              <span>Terminal</span>
            </button>

            <button
              type="button"
              className={`stair-tile${activeHighlightId === 'extras' ? ' is-selected' : ''}`}
              onClick={() => setActiveHighlightId('extras')}
              aria-pressed={activeHighlightId === 'extras'}
            >
              <Wrench size={20} aria-hidden="true" />
              <span>Extras</span>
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

      {/* 6. Bottom wireframe CTA card */}
      <section className="section-container section-band cta-band">
        <div className="cta-card">
          <div className="cta-copy">
            <h2 className="section-heading">Write, build, and capture locally</h2>
            <p className="cta-desc">
              Download Luremo for Windows or macOS, or explore the source and build instructions on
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
