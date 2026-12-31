import { useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  GitBranch,
  Network,
  Video,
  Code2,
  Download,
  Lock,
  Terminal,
  Wrench,
} from 'lucide-react';
import { Link } from 'react-router';
import {
  DesktopPillShowcase,
  DevWorkspaceBentoVisual,
  GitHubSyncVisual,
  NotesBentoVisual,
} from '~/components/AppFeatureVisuals';
import { CtaWireframe, HeroAtmosphere } from '~/components/Artwork';
import { GitHubMark } from '~/components/BrandMark';
import { FeatureComparison } from '~/components/FeatureComparison';
import { HeroWorkspacePreview } from '~/components/HeroWorkspacePreview';
import { buildPageMeta, SITE, WORKSPACE_GUIDES } from '~/data/luremo';

export function meta() {
  const description =
    'Luremo brings Markdown notes, a Git panel, nested terminal groups, screen recording, a ports inspector, and 12 offline tools into one free desktop workspace.';

  return buildPageMeta({
    title: 'Luremo — Local-First Developer Workspace & Offline Tools',
    description,
    path: '/',
    keywords: [
      'Luremo',
      'local-first developer workspace',
      'markdown notes github sync',
      'obsidian alternative',
      'quick terminal desktop app',
      'built-in code editor',
      'offline pdf tools',
      'offline image optimizer',
      'desktop system monitor pill',
      'tauri rust desktop app',
    ],
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: SITE.name,
        url: `${SITE.url}/`,
        description,
      },
      {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: SITE.name,
        alternateName: 'Luremo Desktop Workspace',
        description,
        url: `${SITE.url}/`,
        downloadUrl: SITE.releasesUrl,
        installUrl: `${SITE.url}/download`,
        screenshot: `${SITE.url}/og-image.png`,
        softwareVersion: SITE.version,
        operatingSystem: 'Windows 10, Windows 11, macOS',
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory: 'ProductivityApplication',
        license: 'https://opensource.org/licenses/MIT',
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        featureList: [
          'Local-first Obsidian-like Markdown notes with private GitHub sync',
          ...WORKSPACE_GUIDES.map((guide) => guide.title),
          'Multi-pane terminals with clickable file:line links and AI CLI launchers',
          'Built-in split-pane code editor with file tree and project search',
          'Region screenshots with magnifier, window snapping, and pin-to-screen',
          'Floating Desktop Pill with live CPU, GPU, RAM, network, and Now Playing',
          '12 pure-Rust offline built-in tools for PDF, images, GIFs, audio, QR, color, and REST APIs',
        ],
      },
    ],
  });
}

const [recorder, git, ports, subgroups] = WORKSPACE_GUIDES;
const CORE_HIGHLIGHTS = [
  { ...recorder, label: 'Recorder', icon: Video },
  { ...git, label: 'Git', icon: GitBranch },
  { ...ports, label: 'Ports', icon: Network },
  { ...subgroups, label: 'Terminals', icon: Terminal },
  {
    title: 'Code editor',
    label: 'Editor',
    icon: Code2,
    path: '/docs/terminals-and-editor#code-editor',
    summary:
      'Open a project folder, search across files, and edit in split panes with an integrated terminal.',
  },
  {
    title: '12 offline tools',
    label: 'Tools',
    icon: Wrench,
    path: '/docs/built-in-tools',
    summary:
      'Merge PDFs, compress images, create GIFs, or test a local API without leaving the workspace.',
  },
];

export default function HomePage() {
  const [selectedHighlight, setSelectedHighlight] = useState(CORE_HIGHLIGHTS[0]);

  return (
    <div className="home-flow">
      {/* 1. Hero (centered stage + dual actions + interactive real Luremo desktop shell) */}
      <section className="hero-section">
        <div className="section-container hero-content">
          <Link to="/download" className="hero-eyebrow">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <span>Local-first Rust app · Beta v{SITE.version} · Free MIT License</span>
          </Link>
          <h1 className="hero-title">
            Your calm, fast
            <br />
            developer workspace
          </h1>
          <p className="hero-subtitle">
            Write Markdown notes, organize terminals by project, review Git changes, and record your
            screen. Check local ports and run 12 offline tools from the same workspace.
          </p>
          <div className="hero-actions">
            <Link to="/download" className="btn-primary">
              <Download size={16} aria-hidden="true" />
              <span>Download</span>
            </Link>
            <Link to="/docs" className="btn-secondary">
              <BookOpen size={16} aria-hidden="true" />
              <span>Read the docs</span>
            </Link>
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
              <NotesBentoVisual />
            </div>
            <div className="bento-copy">
              <h2 className="bento-heading">Obsidian-like notes with GitHub</h2>
              <p className="bento-text">
                Plain local markdown files with wikilinks, Edit/Split/Preview views, live draft sync
                across floating windows, tab restore, PDF/TXT/DOCX export, a global Quick
                Scratchpad, and private GitHub backup.
              </p>
            </div>
          </article>

          <article className="split-bento-pane">
            <div className="bento-visual-box">
              <DevWorkspaceBentoVisual />
            </div>
            <div className="bento-copy">
              <h2 className="bento-heading">Terminals, Git, and code</h2>
              <p className="bento-text">
                Group directories by project, launch a split terminal, then open the Git panel to
                review a diff and stage just the lines you want.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* 3. Feature and pricing comparison */}
      <FeatureComparison />

      {/* 4. Asymmetric feature pair: Real Desktop Pill + GitHub Sync card */}
      <section id="sync" className="section-container section-band">
        <h2 className="section-heading">Built for speed and quiet focus</h2>

        <div className="asymmetric-grid">
          <article className="asymmetric-item">
            <div className="art-tile art-tile-wide">
              <DesktopPillShowcase />
            </div>

            <div className="asymmetric-caption">
              <h3 className="asymmetric-title">Floating system pills</h3>
              <p className="asymmetric-desc">
                Dock live CPU, GPU, memory, top apps, network speed, clock, and Now Playing anywhere
                on screen in 3 refined UI designs, 6 shapes, and 7 ambient animations.
              </p>
            </div>
          </article>

          <article className="asymmetric-item">
            <div className="art-tile art-tile-narrow">
              <GitHubSyncVisual />
            </div>

            <div className="asymmetric-caption">
              <h3 className="asymmetric-title">Private GitHub sync</h3>
              <p className="asymmetric-desc">
                Back up and sync your markdown vault, bookmarks, and per-OS desktop preferences to
                your own private GitHub repository with conflict prompts and commit restore.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* 5. Staircase core capabilities + extras block */}
      <section className="section-container section-band">
        <div className="staircase-card">
          <div className="staircase-copy">
            <h2 className="section-heading">Explore the workspace</h2>
            <p className="staircase-desc" aria-live="polite">
              <strong>{selectedHighlight.title}</strong> — {selectedHighlight.summary}
            </p>
            <div className="staircase-links">
              <Link to="/tools" className="text-link-action">
                See all 12 built-in tools &amp; shortcuts
              </Link>
              <Link to={selectedHighlight.path} className="text-link-action">
                Read the {selectedHighlight.title} guide{' '}
                <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
              <span className="privacy-note-inline">
                <Lock size={14} aria-hidden="true" />
                <span>Tokens and API keys stay in your OS credential store</span>
              </span>
            </div>
          </div>

          <fieldset className="staircase-grid">
            <legend className="visually-hidden">Core features and extras</legend>
            {CORE_HIGHLIGHTS.map((item) => (
              <button
                key={item.path}
                type="button"
                className={`stair-tile${selectedHighlight === item ? ' is-selected' : ''}`}
                onClick={() => setSelectedHighlight(item)}
                aria-pressed={selectedHighlight === item}
              >
                <item.icon size={20} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
            <Link to="/docs/github-sync" className="stair-tile stair-tile-wide">
              <GitHubMark size={20} />
              <span>GitHub Sync</span>
            </Link>
          </fieldset>
        </div>
      </section>

      {/* 6. Bottom wireframe CTA card */}
      <section className="section-container section-band cta-band">
        <div className="cta-card">
          <div className="cta-copy">
            <h2 className="section-heading">Write, build, and capture locally</h2>
            <p className="cta-desc">
              Download Luremo for Windows, build on macOS from source, follow the quickstart guide,
              or explore the source on GitHub.
            </p>
            <div className="hero-actions" style={{ marginTop: '0.25rem' }}>
              <Link to="/download" className="btn-primary">
                Download Luremo
              </Link>
              <Link to="/docs/installation" className="btn-secondary">
                Installation guide
              </Link>
            </div>
          </div>
          <CtaWireframe />
        </div>
      </section>

      {/* 7. Beta & independent developer notice */}
      <section
        aria-labelledby="indie-beta-heading"
        className="section-container section-band indie-beta-band"
      >
        <div className="indie-beta-grid">
          <div className="indie-beta-lead">
            <h2 id="indie-beta-heading" className="section-heading">
              In beta, built independently
            </h2>
            <p className="indie-beta-summary">
              Thank you for trying Luremo early. Sorry for any rough edges or slower responses you
              run into along the way.
            </p>
            <a href={SITE.issuesUrl} target="_blank" rel="noreferrer" className="indie-beta-action">
              <GitHubMark size={15} />
              <span>Report an issue on GitHub</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>

          <div className="indie-beta-notes">
            <div className="indie-beta-note">
              <h3 className="indie-beta-note-title">Beta software</h3>
              <p className="indie-beta-note-text">
                Luremo is currently in beta and still actively evolving. You may encounter
                occasional bugs, unfinished corners, or changes between releases. I am sorry for any
                inconvenience this causes, and please keep backups of important files while using
                early builds.
              </p>
            </div>

            <div className="indie-beta-note">
              <h3 className="indie-beta-note-title">Solo independent developer</h3>
              <p className="indie-beta-note-text">
                This software is currently built and maintained by one independent developer.
                Because of that, updates, new features, and bug fixes will take relatively longer to
                arrive. I am sorry for the wait when you report a problem or request a change, and I
                truly appreciate your patience.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
