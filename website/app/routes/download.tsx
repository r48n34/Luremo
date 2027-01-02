import { useState } from 'react';
import { CopyButton, Tabs } from '@mantine/core';
import { Check, Copy, Download, ExternalLink, Lock, ShieldCheck, Terminal } from 'lucide-react';
import { Link } from 'react-router';
import { GitHubMark } from '~/components/BrandMark';
import {
  BUILD_COMMANDS,
  buildBreadcrumbJsonLd,
  buildPageMeta,
  PLATFORM_SPECS,
  SITE,
} from '~/data/luremo';

export function meta() {
  const description =
    'Download free Luremo installers for Windows 10 and Windows 11 from GitHub Releases, or build natively from source on macOS and Windows with Rust and Bun.';

  return buildPageMeta({
    title: 'Download Luremo for Windows & macOS | Free Developer Workspace',
    description,
    path: '/download',
    keywords: [
      'download Luremo',
      'Luremo Windows installer',
      'Luremo macOS installer',
      'free developer workspace download',
      'local-first notes app Windows',
    ],
    jsonLd: [
      buildBreadcrumbJsonLd([
        { name: 'Home', path: '/' },
        { name: 'Download', path: '/download' },
      ]),
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Download Luremo for Windows & macOS',
        url: `${SITE.url}/download`,
        description,
      },
    ],
  });
}

export default function DownloadPage() {
  const [activeTab, setActiveTab] = useState<string | null>('windows');

  return (
    <div className="subpage-flow">
      <section className="section-container subpage-hero">
        <p className="subpage-eyebrow">
          Windows 10/11 &amp; macOS · Free MIT License · v{SITE.version}
        </p>
        <h1 className="subpage-title">Download Luremo</h1>
        <p className="subpage-subtitle">
          Get official Windows installers from GitHub Releases, or build directly from source on
          Windows or macOS.
        </p>
      </section>

      <section className="section-container section-band-tight">
        <div className="download-panel">
          <Tabs
            value={activeTab}
            onChange={setActiveTab}
            classNames={{
              list: 'luremo-tabs-list',
              tab: 'luremo-tab',
              panel: 'luremo-tab-panel',
            }}
          >
            <Tabs.List aria-label="Choose your platform">
              <Tabs.Tab value="windows">Windows</Tabs.Tab>
              <Tabs.Tab value="macos">macOS</Tabs.Tab>
              <Tabs.Tab value="source">
                <span className="tab-inline-label">
                  <Terminal size={15} aria-hidden="true" />
                  <span>Build from source</span>
                </span>
              </Tabs.Tab>
            </Tabs.List>

            {PLATFORM_SPECS.map((platform) => (
              <Tabs.Panel key={platform.id} value={platform.id}>
                <div className="platform-grid">
                  <div className="platform-main">
                    <h2 className="platform-heading">{platform.headline}</h2>
                    <p className="platform-desc">{platform.note}</p>
                    <div className="platform-actions">
                      {platform.id === 'macos' ? (
                        <>
                          <a
                            href={SITE.releasesUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-primary"
                          >
                            <Download size={16} aria-hidden="true" />
                            <span>{platform.ctaLabel}</span>
                          </a>
                          <Link to="/docs/installation#macos" className="btn-secondary">
                            <span>macOS install guide</span>
                          </Link>
                        </>
                      ) : (
                        <>
                          <a
                            href={SITE.releasesUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-primary"
                          >
                            <Download size={16} aria-hidden="true" />
                            <span>{platform.ctaLabel}</span>
                          </a>
                          <a
                            href={SITE.githubUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-secondary"
                          >
                            <GitHubMark size={16} />
                            <span>Source repository</span>
                          </a>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="platform-reqs">
                    <h3 className="reqs-title">What to expect</h3>
                    <ul className="reqs-list">
                      {platform.requirements.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    <p className="reqs-hint">{platform.buildHint}</p>
                  </div>
                </div>
              </Tabs.Panel>
            ))}

            <Tabs.Panel value="source">
              <div className="source-panel">
                <div className="source-header">
                  <div>
                    <h2 className="platform-heading">Build locally with Tauri and Rust</h2>
                    <p className="platform-desc">
                      Requires stable Rust (with MSVC Build Tools on Windows) and Bun or Node.js.
                    </p>
                  </div>
                  <CopyButton value={BUILD_COMMANDS}>
                    {({ copied, copy }) => (
                      <button type="button" onClick={copy} className="btn-secondary copy-cmd-btn">
                        {copied ? (
                          <Check size={15} aria-hidden="true" />
                        ) : (
                          <Copy size={15} aria-hidden="true" />
                        )}
                        <span>{copied ? 'Copied' : 'Copy commands'}</span>
                      </button>
                    )}
                  </CopyButton>
                </div>

                <pre className="code-block">
                  <code>{BUILD_COMMANDS}</code>
                </pre>
              </div>
            </Tabs.Panel>
          </Tabs>
        </div>
      </section>

      <section className="section-container section-band">
        <div className="split-bento">
          <article className="split-bento-pane compact-pane">
            <ShieldCheck size={22} className="pane-icon" aria-hidden="true" />
            <h2 className="bento-heading">Local by default</h2>
            <p className="bento-text">
              Keep Markdown notes on disk, organize project terminals, review Git changes, inspect
              ports, and capture screenshots or silent recordings.
            </p>
          </article>

          <article className="split-bento-pane compact-pane">
            <Lock size={22} className="pane-icon" aria-hidden="true" />
            <h2 className="bento-heading">Transparent source on GitHub</h2>
            <p className="bento-text">
              Review every release, report bugs, or track upcoming updates directly in the
              repository. Optional GitHub sync tokens stay in your OS credential store.
            </p>
            <a
              href={SITE.releasesUrl}
              target="_blank"
              rel="noreferrer"
              className="text-link-action"
            >
              <span>Browse release notes</span>
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          </article>
        </div>
      </section>
    </div>
  );
}
